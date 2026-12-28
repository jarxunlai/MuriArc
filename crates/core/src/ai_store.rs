use std::collections::BTreeSet;

use async_trait::async_trait;
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::{
    AiAutonomyGrant, AiConversation, AiConversationMessage, AiModelProfile,
    AiModelProfileSecretRef, AiModelProfileVersion, AiUserModelDefaults, Approval,
    ApprovalDecision, AuditContext, Cohort, EntityType, Measurement, Participation,
    ParticipationStatus, Provenance, ProvenanceSource, StoreError, StoreResult, ToolRun,
    ToolRunStatus,
};

/// Minimal model-facing history. Intentionally excludes attachments, approval
/// payloads, tool traces, model configuration and previously returned JSON.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AiHistoryEntry {
    pub sequence: i64,
    pub role: crate::AiConversationMessageRole,
    pub content: String,
}

/// Shared review limits from grouping preview through approved application.
pub const MIN_GROUPING_COHORTS: usize = 2;
pub const MAX_GROUPING_COHORTS: usize = 20;
pub const MAX_GROUPING_CANDIDATES: usize = 200;

/// Fully normalized application payload for one approved experiment grouping
/// draft. IDs are generated when the draft is created; adapters must recheck
/// every optimistic revision and relationship before inserting any row.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AiExperimentGroupingApplication {
    pub lab_id: Uuid,
    pub project_id: Uuid,
    pub expected_project_revision: i64,
    pub experiment_id: Uuid,
    pub expected_experiment_revision: i64,
    pub input_snapshot_sha256: String,
    pub cohorts: Vec<Cohort>,
    pub participations: Vec<Participation>,
    pub expected_animal_revisions: Vec<AiGroupingAnimalRevision>,
    /// Present when the plan balanced by weight. One entry exists for every
    /// candidate, including animals that had no weight at preview time.
    #[serde(default)]
    pub expected_latest_weights: Vec<AiGroupingLatestWeightRevision>,
}

impl AiExperimentGroupingApplication {
    /// Checks the shape of an approved draft before opening the write transaction.
    /// The adapter must still verify live revisions, ownership, and relationships.
    pub fn validate_for_apply(&self, tool_run: &ToolRun, approval: &Approval) -> StoreResult<()> {
        let cohort_ids = self
            .cohorts
            .iter()
            .map(|cohort| cohort.id)
            .collect::<BTreeSet<_>>();
        let participation_ids = self
            .participations
            .iter()
            .map(|participation| participation.id)
            .collect::<BTreeSet<_>>();
        let animal_ids = self
            .participations
            .iter()
            .map(|participation| participation.animal_id)
            .collect::<BTreeSet<_>>();
        let revision_ids = self
            .expected_animal_revisions
            .iter()
            .map(|value| value.animal_id)
            .collect::<BTreeSet<_>>();
        let weight_ids = self
            .expected_latest_weights
            .iter()
            .map(|value| value.animal_id)
            .collect::<BTreeSet<_>>();
        let valid_hash = self.input_snapshot_sha256.len() == 64
            && self
                .input_snapshot_sha256
                .bytes()
                .all(|byte| byte.is_ascii_hexdigit());
        if approval.decision != ApprovalDecision::Approved
            || tool_run.status != ToolRunStatus::Completed
            || tool_run.tool_name != "experiment_grouping_draft"
            || tool_run.lab_id != self.lab_id
            || tool_run.project_id != Some(self.project_id)
            || self.lab_id.is_nil()
            || self.project_id.is_nil()
            || self.experiment_id.is_nil()
            || self.expected_project_revision <= 0
            || self.expected_experiment_revision <= 0
            || !(MIN_GROUPING_COHORTS..=MAX_GROUPING_COHORTS).contains(&self.cohorts.len())
            || self.participations.is_empty()
            || self.participations.len() > MAX_GROUPING_CANDIDATES
            || self.expected_animal_revisions.len() > MAX_GROUPING_CANDIDATES
            || cohort_ids.len() != self.cohorts.len()
            || participation_ids.len() != self.participations.len()
            || animal_ids.len() != self.participations.len()
            || revision_ids.len() != self.expected_animal_revisions.len()
            || !animal_ids.is_subset(&revision_ids)
            || self.expected_latest_weights.len() > MAX_GROUPING_CANDIDATES
            || weight_ids.len() != self.expected_latest_weights.len()
            || (!weight_ids.is_empty() && weight_ids != revision_ids)
            || !valid_hash
            || self.cohorts.iter().any(|cohort| {
                cohort.experiment_id != self.experiment_id
                    || cohort.meta.revision != 1
                    || cohort.meta.deleted_at.is_some()
                    || cohort.name.trim().is_empty()
            })
            || self.participations.iter().any(|participation| {
                participation.experiment_id != self.experiment_id
                    || participation.status != ParticipationStatus::Enrolled
                    || participation
                        .cohort_id
                        .is_none_or(|id| !cohort_ids.contains(&id))
                    || !participation.genotype_snapshot.is_empty()
                    || participation.meta.revision != 1
                    || participation.meta.deleted_at.is_some()
            })
            || self
                .expected_animal_revisions
                .iter()
                .any(|value| value.animal_id.is_nil() || value.expected_revision <= 0)
            || self.expected_latest_weights.iter().any(|value| {
                value.animal_id.is_nil()
                    || value.measurement_id.is_some() != value.expected_revision.is_some()
                    || value.measurement_id.is_some_and(|id| id.is_nil())
                    || value
                        .expected_revision
                        .is_some_and(|revision| revision <= 0)
            })
        {
            return Err(StoreError::Validation(
                "invalid approved AI experiment grouping draft".to_owned(),
            ));
        }
        Ok(())
    }

    /// Links one scientific record produced by the draft to its approved tool run.
    pub fn provenance_for(
        &self,
        entity_type: EntityType,
        entity_id: Uuid,
        tool_run: &ToolRun,
        audit: &AuditContext,
        recorded_at: DateTime<Utc>,
    ) -> Provenance {
        let mut provenance = Provenance::from_audit(
            self.lab_id,
            Some(self.project_id),
            entity_type,
            entity_id,
            audit,
            recorded_at,
        );
        provenance.source = ProvenanceSource::Ai;
        provenance.tool_run_id = Some(tool_run.id);
        provenance
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct AiGroupingAnimalRevision {
    pub animal_id: Uuid,
    pub expected_revision: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct AiGroupingLatestWeightRevision {
    pub animal_id: Uuid,
    pub measurement_id: Option<Uuid>,
    pub expected_revision: Option<i64>,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AiConversationArchiveFilter {
    #[default]
    Active,
    Archived,
    All,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AiConversationFilter {
    pub lab_id: Uuid,
    pub user_id: Uuid,
    pub project_id: Option<Uuid>,
    /// Optional server-side authorization scope, applied before offset/limit.
    /// An empty scope permits only the owner's lab-wide conversations.
    #[serde(skip)]
    pub visible_project_ids: Option<Vec<Uuid>>,
    pub title_query: Option<String>,
    #[serde(default)]
    pub archive: AiConversationArchiveFilter,
    #[serde(default = "default_pinned_first")]
    pub pinned_first: bool,
}

const fn default_pinned_first() -> bool {
    true
}

impl Default for AiConversationFilter {
    fn default() -> Self {
        Self {
            lab_id: Uuid::nil(),
            user_id: Uuid::nil(),
            project_id: None,
            visible_project_ids: None,
            title_query: None,
            archive: AiConversationArchiveFilter::Active,
            pinned_first: true,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum AiConversationChange {
    Rename { title: String },
    Pin,
    Unpin,
    Archive,
    Unarchive,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct AiConversationUpdate {
    pub id: Uuid,
    pub expected_revision: i64,
    pub change: AiConversationChange,
    pub updated_at: DateTime<Utc>,
}

pub const MAX_AI_APPROVAL_READ_BATCH: usize = 500;

/// Identity fields required for approval reads. Never deserialize tool inputs,
/// outputs or previous model messages to render an approval queue.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct AiApprovalOrigin {
    pub id: Uuid,
    pub lab_id: Uuid,
    pub user_id: Uuid,
    pub project_id: Option<Uuid>,
    pub conversation_id: Option<Uuid>,
    pub tool_name: String,
}

impl From<&ToolRun> for AiApprovalOrigin {
    fn from(tool: &ToolRun) -> Self {
        Self {
            id: tool.id,
            lab_id: tool.lab_id,
            user_id: tool.user_id,
            project_id: tool.project_id,
            conversation_id: tool.conversation_id,
            tool_name: tool.tool_name.clone(),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct AiApprovalFilter {
    pub lab_id: Uuid,
    pub user_id: Uuid,
    pub project_id: Option<Uuid>,
    pub decision: Option<crate::ApprovalDecision>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct AiModelProfileFilter {
    pub lab_id: Uuid,
    pub user_id: Uuid,
    pub include_archived: bool,
}

#[async_trait]
pub trait AiModelProfileStore: Send + Sync {
    /// Creates the editable profile identity and immutable version 1 in one
    /// transaction, together with a redacted audit entry.
    async fn create_ai_model_profile(
        &self,
        profile: &AiModelProfile,
        version: &AiModelProfileVersion,
        audit: &AuditContext,
    ) -> StoreResult<()>;

    async fn get_ai_model_profile(&self, id: Uuid) -> StoreResult<AiModelProfile>;

    async fn list_ai_model_profiles(
        &self,
        filter: &AiModelProfileFilter,
    ) -> StoreResult<Vec<AiModelProfile>>;

    async fn get_ai_model_profile_version(
        &self,
        profile_id: Uuid,
        version: i64,
    ) -> StoreResult<AiModelProfileVersion>;

    /// Appends one immutable version and advances the profile projection using
    /// optimistic revision checking.
    async fn append_ai_model_profile_version(
        &self,
        profile: &AiModelProfile,
        version: &AiModelProfileVersion,
        expected_revision: i64,
        audit: &AuditContext,
    ) -> StoreResult<()>;

    /// Soft-archives one profile and atomically clears any conversation or
    /// vision default that still references it.
    async fn archive_ai_model_profile(
        &self,
        profile: &AiModelProfile,
        expected_revision: i64,
        audit: &AuditContext,
    ) -> StoreResult<()>;

    async fn save_ai_user_model_defaults(
        &self,
        defaults: &AiUserModelDefaults,
        expected_revision: Option<i64>,
        audit: &AuditContext,
    ) -> StoreResult<()>;

    async fn get_ai_user_model_defaults(
        &self,
        user_id: Uuid,
    ) -> StoreResult<Option<AiUserModelDefaults>>;
}

/// Desktop-only metadata boundary for exact immutable profile-version Keyring
/// bindings. Implementations persist only redacted state; secret bytes remain
/// exclusively in the operating-system credential store.
#[async_trait]
pub trait AiModelProfileSecretRefStore: Send + Sync {
    async fn get_ai_model_profile_secret_ref(
        &self,
        profile_id: Uuid,
        profile_version: i64,
    ) -> StoreResult<Option<AiModelProfileSecretRef>>;

    async fn list_ai_model_profile_secret_refs(
        &self,
        profile_id: Uuid,
    ) -> StoreResult<Vec<AiModelProfileSecretRef>>;

    /// Creates or updates one exact-version binding with optimistic revision
    /// checking and writes its redacted audit entry in the same transaction.
    async fn save_ai_model_profile_secret_ref(
        &self,
        value: &AiModelProfileSecretRef,
        expected_revision: Option<i64>,
        audit: &AuditContext,
    ) -> StoreResult<()>;

    /// Atomically marks every existing exact-version binding for one profile
    /// as revoked. Implementations write one redacted audit entry per changed
    /// binding and return all bindings in their final state.
    async fn revoke_ai_model_profile_secret_refs(
        &self,
        profile_id: Uuid,
        revoked_at: DateTime<Utc>,
        audit: &AuditContext,
    ) -> StoreResult<Vec<AiModelProfileSecretRef>>;
}

/// Persistence boundary for AI orchestration records.
///
/// It is separate from the ordinary domain Store so a model-facing executor
/// can remain read-only. Only application services receive this port. Every
/// method writes its audit record in the same transaction as the entity.
#[async_trait]
pub trait AiOperationStore: Send + Sync {
    async fn create_ai_conversation(
        &self,
        conversation: &AiConversation,
        audit: &AuditContext,
    ) -> StoreResult<()>;

    /// Atomically creates one writable, immutable-model-bound conversation
    /// together with its initial conversation-scoped autonomy grant and both
    /// redacted audit entries.
    async fn create_ai_conversation_with_autonomy(
        &self,
        conversation: &AiConversation,
        grant: &AiAutonomyGrant,
        audit: &AuditContext,
    ) -> StoreResult<()>;

    async fn get_ai_conversation(&self, id: Uuid) -> StoreResult<AiConversation>;

    async fn list_ai_conversations(
        &self,
        filter: &AiConversationFilter,
        offset: u32,
        limit: u32,
    ) -> StoreResult<Vec<AiConversation>>;

    /// Applies exactly one user-visible metadata transition using optimistic
    /// revision checking and writes its formal audit row in the same
    /// transaction. Archiving is a reversible state and never hard-deletes
    /// the conversation or its messages.
    async fn update_ai_conversation(
        &self,
        update: &AiConversationUpdate,
        audit: &AuditContext,
    ) -> StoreResult<AiConversation>;

    /// Atomically persists every durable record produced by one assistant
    /// turn: tool traces, pending approvals, the user/assistant message pair,
    /// and the parent conversation revision.
    ///
    /// A stale sequence, invalid approval binding, or any insert/audit failure
    /// rolls back the entire turn so a retry never observes orphan ToolRuns or
    /// approvals without their conversation messages.
    #[allow(clippy::too_many_arguments)]
    async fn append_ai_turn_records(
        &self,
        user_message: &AiConversationMessage,
        assistant_message: &AiConversationMessage,
        tool_runs: &[ToolRun],
        approvals: &[Approval],
        expected_last_sequence: i64,
        audit: &AuditContext,
    ) -> StoreResult<AiConversation>;

    /// Atomically appends exactly one user/assistant pair and advances the
    /// parent conversation revision. `expected_last_sequence` prevents two
    /// concurrent turns from silently interleaving stale histories.
    async fn append_ai_turn_messages(
        &self,
        user_message: &AiConversationMessage,
        assistant_message: &AiConversationMessage,
        expected_last_sequence: i64,
        audit: &AuditContext,
    ) -> StoreResult<AiConversation>;

    /// Returns the newest bounded slice in chronological order.
    async fn list_ai_conversation_messages(
        &self,
        conversation_id: Uuid,
        limit: u32,
    ) -> StoreResult<Vec<AiConversationMessage>> {
        self.list_ai_messages_before(conversation_id, None, limit)
            .await
    }

    /// Exclusive sequence cursor keeps older pages stable across new turns.
    async fn list_ai_messages_before(
        &self,
        conversation_id: Uuid,
        before_sequence: Option<i64>,
        limit: u32,
    ) -> StoreResult<Vec<AiConversationMessage>>;

    /// Only the authorized conversation's newest complete turns, oldest first.
    /// Zero turns reads the last pair's sequence/role only (empty content) so
    /// appending still checks concurrency without loading any prior text.
    async fn ai_prompt_history(
        &self,
        conversation: &AiConversation,
        turns: u32,
    ) -> StoreResult<Vec<AiHistoryEntry>>;

    async fn get_ai_autonomy_grant(
        &self,
        conversation_id: Uuid,
    ) -> StoreResult<Option<AiAutonomyGrant>>;

    /// Creates or replaces the conversation grant with optimistic revision
    /// checking and a formal audit entry in the same transaction.
    async fn save_ai_autonomy_grant(
        &self,
        grant: &AiAutonomyGrant,
        expected_revision: Option<i64>,
        audit: &AuditContext,
    ) -> StoreResult<()>;

    async fn create_tool_run(&self, tool_run: &ToolRun, audit: &AuditContext) -> StoreResult<()>;

    async fn get_tool_run(&self, id: Uuid) -> StoreResult<ToolRun>;

    async fn create_approval(&self, approval: &Approval, audit: &AuditContext) -> StoreResult<()>;

    async fn get_approval(&self, id: Uuid) -> StoreResult<Approval>;

    async fn list_approvals(&self, filter: &AiApprovalFilter) -> StoreResult<Vec<Approval>> {
        Ok(self
            .list_approval_records(filter, None)
            .await?
            .into_iter()
            .map(|(approval, _)| approval)
            .collect())
    }

    /// A conversation page supplies the exact conversation and approval IDs.
    /// An empty slice means no rows. The unpaged form is the owner's review queue.
    async fn list_approval_records(
        &self,
        filter: &AiApprovalFilter,
        page: Option<(Uuid, &[Uuid])>,
    ) -> StoreResult<Vec<(Approval, AiApprovalOrigin)>>;

    /// Atomically records a resolved non-measurement draft and its tool-run
    /// state. Valid projections are rejected/cancelled, approved/completed,
    /// and approved/failed. The failed form records a human-approved operation
    /// that did not apply; its serialized draft must remain Approved rather
    /// than Applied.
    #[allow(clippy::too_many_arguments)]
    async fn finalize_ai_draft(
        &self,
        tool_run: &ToolRun,
        expected_tool_run_revision: i64,
        approval: &Approval,
        expected_approval_revision: i64,
        audit: &AuditContext,
    ) -> StoreResult<()>;

    /// Commit the exact reviewed proposal, its domain records, audit,
    /// provenance and the approval decision together, or write nothing.
    async fn apply_ai_management_draft(
        &self,
        application: &crate::AiManagementApplication,
        tool: &ToolRun,
        expected_tool_revision: i64,
        approval: &Approval,
        expected_approval_revision: i64,
        audit: &AuditContext,
    ) -> StoreResult<()>;

    /// Atomically applies one already human-approved AI measurement draft,
    /// updates the approval/tool-run projections, and writes all audit rows.
    /// The inserted Measurement must remain `draft`; signing is a later,
    /// explicit researcher action through the normal domain use case.
    #[allow(clippy::too_many_arguments)]
    async fn apply_ai_measurement_draft(
        &self,
        measurement: &Measurement,
        expected_animal_revision: i64,
        tool_run: &ToolRun,
        expected_tool_run_revision: i64,
        approval: &Approval,
        expected_approval_revision: i64,
        audit: &AuditContext,
    ) -> StoreResult<()>;

    /// Atomically revalidates and applies one human-signed deterministic
    /// experiment grouping plan. Cohorts, participations with current Genetics
    /// v2 snapshots, animal events, audit/provenance, approval and tool-run
    /// resolution either all commit or all roll back.
    #[allow(clippy::too_many_arguments)]
    async fn apply_ai_experiment_grouping_draft(
        &self,
        application: &AiExperimentGroupingApplication,
        tool_run: &ToolRun,
        expected_tool_run_revision: i64,
        approval: &Approval,
        expected_approval_revision: i64,
        audit: &AuditContext,
    ) -> StoreResult<Vec<Participation>>;
}
