use super::*;
use chrono::NaiveDate;
use muriarc_application::{
    CreateAnimalCommand, CreateAnimalIdentifierScope, CreateBreedingPairCommand,
    CreateExperimentCommand, prepare_animal, prepare_breeding_pair, prepare_experiment,
};
use muriarc_core::{
    AiManagementAction, AiManagementApplication, BreedingMemberRole, MAX_AI_ANIMAL_NOTE_CHARS,
    MAX_AI_PAIR_FEMALES, ManagementAnimal, ManagementTemplate, Sex, TemplateStatus,
    portable_storage_timestamp,
};

pub(super) const TOOLS: [ToolName; 6] = [
    ToolName::AnimalRegistrationDraft,
    ToolName::AnimalNoteDraft,
    ToolName::ExperimentDraft,
    ToolName::BreedingCatalog,
    ToolName::ExperimentTemplateCatalog,
    ToolName::BreedingPairDraft,
];

/// Resolved independently from measurement access. Constructed only by
/// authenticated transports and narrowed to the conversation's actual project.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct ManagementAccess {
    pub register_animals: bool,
    pub annotate_animals: bool,
    pub design_experiments: bool,
    pub manage_breeding: bool,
}

impl ManagementAccess {
    pub(crate) fn allows(self, tool: ToolName) -> bool {
        match tool {
            ToolName::AnimalRegistrationDraft => self.register_animals,
            ToolName::AnimalNoteDraft => self.annotate_animals,
            ToolName::ExperimentTemplateCatalog | ToolName::ExperimentDraft => {
                self.design_experiments
            }
            ToolName::BreedingCatalog | ToolName::BreedingPairDraft => self.manage_breeding,
            _ => false,
        }
    }
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Registration {
    project_id: Uuid,
    display_id: String,
    sex: Sex,
    strain: Option<String>,
    birth_date: Option<NaiveDate>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Note {
    project_id: Uuid,
    animal_id: Uuid,
    body: String,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Design {
    project_id: Uuid,
    name: String,
    description: String,
    template_version_id: Option<Uuid>,
    starts_at: Option<DateTime<Utc>>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Catalog {
    project_id: Uuid,
    query: Option<String>,
    offset: Option<usize>,
    limit: Option<usize>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Pair {
    project_id: Uuid,
    colony_id: Uuid,
    name: String,
    male_animal_id: Uuid,
    female_animal_ids: Vec<Uuid>,
    started_at: DateTime<Utc>,
}

impl StoreDomainToolExecutor {
    async fn management_project(&self, project_id: Uuid) -> Result<Project, ToolExecutionError> {
        if self.fixed_project_id() != Some(project_id) {
            return Err(rejected("project_forbidden"));
        }
        let project = self.authorize_project(project_id).await?;
        if project.status != ProjectStatus::Active {
            return Err(rejected("project_not_active"));
        }
        Ok(project)
    }

    pub(super) async fn management_tool(
        &self,
        request: DomainToolRequest,
    ) -> Result<DomainToolOutput, ToolExecutionError> {
        if self.access.current_user_id != Some(request.user_id)
            || !self.access.management.allows(request.tool)
        {
            return Err(rejected("management_forbidden"));
        }
        let now = portable_storage_timestamp(Utc::now());
        let lab_id = self.access.lab_id;
        let (project, action) = match request.tool {
            ToolName::AnimalRegistrationDraft => {
                let input: Registration = parse_arguments(request.arguments)?;
                let project = self.management_project(input.project_id).await?;
                if input.birth_date.is_some_and(|day| day > now.date_naive()) {
                    return Err(rejected("invalid_birth_date"));
                }
                let animal = prepare_animal(CreateAnimalCommand {
                    lab_id,
                    identifier_scope: CreateAnimalIdentifierScope::Project(project.id),
                    display_id: input.display_id,
                    sex: input.sex,
                    strain: input.strain,
                    birth_date: input.birth_date,
                    legacy_id: None,
                    initial_cage_id: None,
                    initial_genotyping_records: vec![],
                    now,
                })
                .map_err(|_| rejected("invalid_registration"))?;
                (project, AiManagementAction::RegisterAnimal { animal })
            }
            ToolName::AnimalNoteDraft => {
                let input: Note = parse_arguments(request.arguments)?;
                let project = self.management_project(input.project_id).await?;
                validate_non_empty_text(&input.body, MAX_AI_ANIMAL_NOTE_CHARS, "invalid_note")?;
                let animal = self
                    .store
                    .get_scoped_animal(lab_id, Some(project.id), input.animal_id)
                    .await
                    .map_err(map_store_error)?;
                (
                    project,
                    AiManagementAction::AnimalNote {
                        event_id: Uuid::new_v4(),
                        animal: ManagementAnimal::from(&animal),
                        body: input.body.trim().to_owned(),
                    },
                )
            }
            ToolName::ExperimentDraft => {
                let input: Design = parse_arguments(request.arguments)?;
                let project = self.management_project(input.project_id).await?;
                if input.description.trim().is_empty() {
                    return Err(rejected("invalid_design"));
                }
                let template = if let Some(id) = input.template_version_id {
                    let version = self
                        .store
                        .get_template_version(id)
                        .await
                        .map_err(map_store_error)?;
                    if version.lab_id != lab_id
                        || version.status != TemplateStatus::Published
                        || version.meta.deleted_at.is_some()
                    {
                        return Err(rejected("not_found"));
                    }
                    Some(ManagementTemplate {
                        id,
                        name: version.name,
                        version: version.version,
                        revision: version.meta.revision,
                    })
                } else {
                    None
                };
                let experiment = prepare_experiment(CreateExperimentCommand {
                    lab_id,
                    project_id: project.id,
                    name: input.name,
                    description: Some(input.description),
                    template_version_id: input.template_version_id,
                    starts_at: input.starts_at.map(portable_storage_timestamp),
                    now,
                })
                .map_err(|_| rejected("invalid_design"))?;
                (
                    project,
                    AiManagementAction::CreateExperiment {
                        experiment,
                        template,
                    },
                )
            }
            ToolName::ExperimentTemplateCatalog => {
                let input: Catalog = parse_arguments(request.arguments)?;
                self.management_project(input.project_id).await?;
                let page = checked_page(input.limit, input.offset)?;
                let query = input.query.unwrap_or_default();
                validate_text_length(&query, MAX_SHORT_TEXT_LENGTH, "invalid_query")?;
                let query = query.trim().to_lowercase();
                let mut versions = self
                    .store
                    .list_template_versions(lab_id, None)
                    .await
                    .map_err(map_store_error)?;
                versions.retain(|v| {
                    v.lab_id == lab_id
                        && v.status == TemplateStatus::Published
                        && v.meta.deleted_at.is_none()
                        && v.name.to_lowercase().contains(&query)
                });
                let (versions, page) = paginate(versions, page);
                let citations = versions
                    .iter()
                    .map(|v| {
                        Citation::new(
                            EntityType::ExperimentTemplateVersion,
                            v.id,
                            Some(v.meta.revision),
                        )
                    })
                    .collect();
                let items = versions.into_iter().map(|v| json!({
                    "id":v.id, "name":v.name, "version":v.version, "field_count":v.fields.len()
                })).collect();
                return read_items(items, page, citations);
            }
            ToolName::BreedingCatalog => {
                let input: Catalog = parse_arguments(request.arguments)?;
                self.management_project(input.project_id).await?;
                let page = checked_page(input.limit, input.offset)?;
                let query = input.query.unwrap_or_default();
                validate_text_length(&query, MAX_SHORT_TEXT_LENGTH, "invalid_query")?;
                let query = query.trim().to_lowercase();
                let mut colonies = self
                    .store
                    .list_colonies(lab_id, None)
                    .await
                    .map_err(map_store_error)?;
                colonies.retain(|c| c.lab_id == lab_id && c.name.to_lowercase().contains(&query));
                let (colonies, page) = paginate(colonies, page);
                let citations = colonies
                    .iter()
                    .map(|c| Citation::new(EntityType::Colony, c.id, Some(c.meta.revision)))
                    .collect();
                let items = colonies
                    .into_iter()
                    .map(|c| json!({"id":c.id,"name":c.name}))
                    .collect();
                return read_items(items, page, citations);
            }
            ToolName::BreedingPairDraft => {
                let input: Pair = parse_arguments(request.arguments)?;
                let project = self.management_project(input.project_id).await?;
                if !(1..=MAX_AI_PAIR_FEMALES).contains(&input.female_animal_ids.len())
                    || input.started_at > now
                {
                    return Err(rejected("invalid_pair"));
                }
                let pair = prepare_breeding_pair(CreateBreedingPairCommand {
                    lab_id,
                    colony_id: input.colony_id,
                    name: input.name,
                    male_animal_id: input.male_animal_id,
                    female_animal_ids: input.female_animal_ids,
                    started_at: portable_storage_timestamp(input.started_at),
                    now,
                })
                .map_err(|_| rejected("invalid_pair"))?;
                let colony = self
                    .store
                    .get_colony(pair.colony_id)
                    .await
                    .map_err(map_store_error)?;
                if colony.lab_id != lab_id {
                    return Err(rejected("not_found"));
                }
                let ids: Vec<_> = pair.members.iter().map(|member| member.animal_id).collect();
                let animals = self
                    .store
                    .list_animals_by_ids(lab_id, Some(project.id), &ids)
                    .await
                    .map_err(map_store_error)?;
                if pair.members.iter().any(|member| {
                    !animals.iter().any(|a| {
                        a.id == member.animal_id
                            && a.current_status == AnimalStatus::Alive
                            && matches!(
                                (member.role, a.sex),
                                (BreedingMemberRole::Male, Sex::Male)
                                    | (BreedingMemberRole::Female, Sex::Female)
                            )
                    })
                }) {
                    return Err(rejected("invalid_pair_members"));
                }
                (
                    project,
                    AiManagementAction::CreateBreedingPair {
                        pair,
                        colony_name: colony.name,
                        colony_revision: colony.meta.revision,
                        animals: animals.iter().map(ManagementAnimal::from).collect(),
                    },
                )
            }
            _ => return Err(rejected("unsupported_tool")),
        };

        let application = AiManagementApplication {
            lab_id,
            project_id: project.id,
            project_name: project.name,
            expected_project_revision: project.meta.revision,
            action,
        };
        let mut citations = vec![Citation::new(
            EntityType::Project,
            project.id,
            Some(project.meta.revision),
        )];
        citations.extend(
            application
                .referenced_animals()
                .iter()
                .map(|animal| Citation::new(EntityType::Animal, animal.id, Some(animal.revision))),
        );
        if let AiManagementAction::CreateExperiment {
            template: Some(version),
            ..
        } = &application.action
        {
            citations.push(Citation::new(
                EntityType::ExperimentTemplateVersion,
                version.id,
                Some(version.revision),
            ));
        }
        if let AiManagementAction::CreateBreedingPair {
            pair,
            colony_revision,
            ..
        } = &application.action
        {
            citations.push(Citation::new(
                EntityType::Colony,
                pair.colony_id,
                Some(*colony_revision),
            ));
        }
        let (kind, changes) = management_preview(&application);
        let draft = WriteDraft::new(
            kind,
            request.tool,
            ProposalActor::Ai {
                user_id: request.user_id,
                tool_run_id: request.tool_run_id,
            },
            Some(project.id),
            changes,
            json!(application),
            now,
            now + Duration::hours(24),
        )
        .map_err(|_| rejected("invalid_management_draft"))?;
        Ok(DomainToolOutput::write_draft(draft, citations))
    }
}

/// Deterministic review projection. Recomputed on approval so a stored preview
/// can never authorize a different operation or a hidden field.
pub(crate) fn management_preview(app: &AiManagementApplication) -> (DraftKind, Vec<FieldChange>) {
    let mut changes = Vec::new();
    let mut change = |field: &str, value: Value| {
        changes.push(FieldChange {
            path: format!("/{field}"),
            before: None,
            after: Some(value),
        });
    };
    change(
        "project",
        json!({"name":app.project_name,"id":app.project_id}),
    );
    let kind = match &app.action {
        AiManagementAction::RegisterAnimal { animal } => {
            change("display_id", json!(animal.display_id));
            change("sex", json!(animal.sex));
            if let Some(strain) = &animal.strain {
                change("strain", json!(strain));
            }
            if let Some(birth) = animal.birth_date {
                change("birth_date", json!(birth));
            }
            change("assign_to_project", json!(true));
            DraftKind::OrdinaryWrite
        }
        AiManagementAction::AnimalNote { animal, body, .. } => {
            change("animal", json!(animal));
            change("note", json!(body));
            DraftKind::OrdinaryWrite
        }
        AiManagementAction::CreateExperiment {
            experiment,
            template,
        } => {
            change("name", json!(experiment.name));
            if let Some(version) = template {
                change("template", json!(version));
            }
            change("description", json!(experiment.description));
            if let Some(start) = experiment.starts_at {
                change("starts_at", json!(start));
            }
            DraftKind::ResearchPlan
        }
        AiManagementAction::CreateBreedingPair {
            pair,
            colony_name,
            animals,
            ..
        } => {
            change("name", json!(pair.name));
            change("colony", json!({"name":colony_name,"id":pair.colony_id}));
            for role in [BreedingMemberRole::Male, BreedingMemberRole::Female] {
                let members: Vec<_> = pair
                    .members
                    .iter()
                    .filter(|m| m.role == role)
                    .filter_map(|m| animals.iter().find(|a| a.id == m.animal_id))
                    .collect();
                change(
                    if role == BreedingMemberRole::Male {
                        "male"
                    } else {
                        "females"
                    },
                    json!(members),
                );
            }
            change("started_at", json!(pair.started_at));
            DraftKind::ResearchPlan
        }
    };
    (kind, changes)
}
