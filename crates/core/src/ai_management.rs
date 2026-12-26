//! Narrow, reviewable animal-management operations. The provider never submits
//! this structure. The read-only executor builds it from verified domain rows.
use crate::{
    ActorType, Animal, AnimalStatus, Approval, ApprovalDecision, AuditContext, BreedingPair,
    BreedingPairStatus, EntityType, Experiment, ExperimentStatus, IdentifierScope, RecordMeta,
    StoreError, StoreResult, ToolRun, ToolRunStatus,
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeSet;
use uuid::Uuid;

pub const MAX_AI_PAIR_FEMALES: usize = 8;
pub const MAX_AI_ANIMAL_NOTE_CHARS: usize = 2000;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ManagementAnimal {
    pub id: Uuid,
    pub display_id: String,
    pub revision: i64,
}

impl From<&Animal> for ManagementAnimal {
    fn from(animal: &Animal) -> Self {
        Self {
            id: animal.id,
            display_id: animal.display_id.clone(),
            revision: animal.meta.revision,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct ManagementTemplate {
    pub id: Uuid,
    pub name: String,
    pub version: i32,
    pub revision: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "operation", rename_all = "snake_case", deny_unknown_fields)]
pub enum AiManagementAction {
    RegisterAnimal {
        animal: Animal,
    },
    AnimalNote {
        event_id: Uuid,
        animal: ManagementAnimal,
        body: String,
    },
    CreateExperiment {
        experiment: Experiment,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        template: Option<ManagementTemplate>,
    },
    CreateBreedingPair {
        pair: BreedingPair,
        colony_name: String,
        colony_revision: i64,
        animals: Vec<ManagementAnimal>,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct AiManagementApplication {
    pub lab_id: Uuid,
    pub project_id: Uuid,
    pub project_name: String,
    pub expected_project_revision: i64,
    pub action: AiManagementAction,
}

impl AiManagementApplication {
    pub fn entity(&self) -> (EntityType, Uuid) {
        match &self.action {
            AiManagementAction::RegisterAnimal { animal } => (EntityType::Animal, animal.id),
            AiManagementAction::AnimalNote { event_id, .. } => (EntityType::AnimalEvent, *event_id),
            AiManagementAction::CreateExperiment { experiment, .. } => {
                (EntityType::Experiment, experiment.id)
            }
            AiManagementAction::CreateBreedingPair { pair, .. } => {
                (EntityType::BreedingPair, pair.id)
            }
        }
    }

    pub fn tool_name(&self) -> &'static str {
        match &self.action {
            AiManagementAction::RegisterAnimal { .. } => "animal_registration_draft",
            AiManagementAction::AnimalNote { .. } => "animal_note_draft",
            AiManagementAction::CreateExperiment { .. } => "experiment_draft",
            AiManagementAction::CreateBreedingPair { .. } => "breeding_pair_draft",
        }
    }

    pub fn referenced_animals(&self) -> &[ManagementAnimal] {
        match &self.action {
            AiManagementAction::AnimalNote { animal, .. } => std::slice::from_ref(animal),
            AiManagementAction::CreateBreedingPair { animals, .. } => animals,
            _ => &[],
        }
    }

    pub fn validate_for_apply(
        &self,
        tool: &ToolRun,
        approval: &Approval,
        audit: &AuditContext,
    ) -> StoreResult<()> {
        let initial = |meta: &RecordMeta| {
            meta.revision == 1 && meta.deleted_at.is_none() && meta.updated_at == meta.created_at
        };
        let valid_action = match &self.action {
            AiManagementAction::RegisterAnimal { animal } => {
                animal.lab_id == self.lab_id
                    && animal.identifier_scope
                        == (IdentifierScope::Project {
                            project_id: self.project_id,
                        })
                    && animal.current_status == AnimalStatus::Alive
                    && animal.current_cage_id.is_none()
                    && animal.legacy_id.is_none()
                    && animal.death_date.is_none()
                    && animal.species == "Mus musculus"
                    && !animal.display_id.trim().is_empty()
                    && initial(&animal.meta)
            }
            AiManagementAction::AnimalNote { body, .. } => {
                !body.trim().is_empty() && body.chars().count() <= MAX_AI_ANIMAL_NOTE_CHARS
            }
            AiManagementAction::CreateExperiment {
                experiment,
                template,
            } => {
                experiment.lab_id == self.lab_id
                    && experiment.project_id == self.project_id
                    && experiment.status == ExperimentStatus::Draft
                    && experiment.ends_at.is_none()
                    && experiment.template_version_id == template.as_ref().map(|row| row.id)
                    && template.as_ref().is_none_or(|row| {
                        !row.id.is_nil()
                            && !row.name.trim().is_empty()
                            && row.revision > 0
                            && row.version > 0
                    })
                    && experiment
                        .description
                        .as_deref()
                        .is_some_and(|text| !text.trim().is_empty())
                    && !experiment.name.trim().is_empty()
                    && initial(&experiment.meta)
            }
            AiManagementAction::CreateBreedingPair {
                pair,
                colony_revision,
                colony_name,
                animals,
            } => {
                let ids = animals
                    .iter()
                    .map(|animal| animal.id)
                    .collect::<BTreeSet<_>>();
                pair.lab_id == self.lab_id
                    && *colony_revision > 0
                    && !colony_name.trim().is_empty()
                    && !pair.name.trim().is_empty()
                    && !pair.colony_id.is_nil()
                    && pair.status == BreedingPairStatus::Active
                    && pair.ended_at.is_none()
                    && initial(&pair.meta)
                    && (2..=MAX_AI_PAIR_FEMALES + 1).contains(&animals.len())
                    && ids.len() == animals.len()
                    && pair.members.len() == animals.len()
                    && pair.members.iter().all(|member| {
                        ids.contains(&member.animal_id)
                            && member.joined_at == pair.started_at
                            && initial(&member.meta)
                    })
                    && pair.clone().replace_members(pair.members.clone()).is_ok()
            }
        };
        let signed = !matches!(
            self.action,
            AiManagementAction::CreateExperiment { .. }
                | AiManagementAction::CreateBreedingPair { .. }
        ) || approval
            .reason
            .as_ref()
            .is_some_and(|reason| !reason.trim().is_empty());
        if !valid_action
            || !signed
            || self.entity().1.is_nil()
            || self.lab_id.is_nil()
            || self.project_id.is_nil()
            || self.expected_project_revision < 1
            || self.project_name.trim().is_empty()
            || self.referenced_animals().iter().any(|animal| {
                animal.id.is_nil() || animal.revision < 1 || animal.display_id.trim().is_empty()
            })
            || tool.lab_id != self.lab_id
            || tool.project_id != Some(self.project_id)
            || tool.tool_name != self.tool_name()
            || tool.status != ToolRunStatus::Completed
            || tool.conversation_id.is_none()
            || approval.tool_run_id != tool.id
            || approval.decision != ApprovalDecision::Approved
            || approval.decided_at.is_none()
            || approval.decided_by != Some(tool.user_id)
            || audit.actor.actor_type != ActorType::Human
            || audit.actor.user_id != Some(tool.user_id)
            || approval.requested_diff.pointer("/draft/payload") != Some(&serde_json::json!(self))
        {
            return Err(StoreError::Validation(
                "invalid approved management draft".to_owned(),
            ));
        }
        Ok(())
    }
}
