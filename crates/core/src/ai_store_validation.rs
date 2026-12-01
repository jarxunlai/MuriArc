//! Database-independent preconditions for the AI operation Store contract.
//! Adapters call these before or inside the existing transaction; checks that
//! depend on persisted ownership, revisions, or uniqueness stay in that transaction.

use crate::{
    ActorType, AiAutonomyGrant, AiAutonomyMode, AiConversation, AiConversationMessage,
    AiConversationMessageRole, Approval, ApprovalDecision, AuditContext, RecordMeta, StoreError,
    StoreResult, ToolRun, ToolRunStatus, WriteSource,
};
use std::collections::BTreeSet;

const MAX_AI_TURN_TOOL_RUNS: usize = 128;

pub fn validate_conversation(value: &AiConversation) -> StoreResult<()> {
    if value.id.is_nil()
        || value.lab_id.is_nil()
        || value.user_id.is_nil()
        || value.project_id.is_some_and(|id| id.is_nil())
        || value.title.trim().is_empty()
        || value.title.chars().count() > 256
        || value.title.chars().any(char::is_control)
        || value
            .model_profile
            .is_none_or(|binding| binding.profile_id.is_nil() || binding.profile_version <= 0)
        || value.legacy_read_only
    {
        return Err(StoreError::Validation(
            "new AI conversations require a valid immutable model profile binding and a 1-256 character title"
                .to_owned(),
        ));
    }
    Ok(())
}

pub fn validate_autonomy_grant(value: &AiAutonomyGrant) -> StoreResult<()> {
    let mode_metadata_is_valid = match value.mode {
        AiAutonomyMode::Full => {
            value.session_id.is_some_and(|id| !id.is_nil())
                && value.step_up_verified_at.is_some()
                && value.expires_at.is_some()
        }
        AiAutonomyMode::Ask | AiAutonomyMode::Auto => {
            value.session_id.is_none()
                && value.step_up_verified_at.is_none()
                && value.expires_at.is_none()
        }
    };
    if value.id.is_nil()
        || value.conversation_id.is_nil()
        || value.lab_id.is_nil()
        || value.user_id.is_nil()
        || value.allowed_categories.is_empty()
        || value.batch_limit != value.mode.batch_limit()
        || value.batch_limit > 100
        || !mode_metadata_is_valid
    {
        return Err(StoreError::Validation(
            "invalid AI autonomy grant".to_owned(),
        ));
    }
    Ok(())
}

pub fn validate_initial_conversation_autonomy(
    conversation: &AiConversation,
    grant: &AiAutonomyGrant,
    audit: &AuditContext,
) -> StoreResult<()> {
    validate_conversation(conversation)?;
    validate_autonomy_grant(grant)?;
    if conversation.meta.revision != 1
        || conversation.meta.deleted_at.is_some()
        || grant.meta.revision != 1
        || grant.meta.deleted_at.is_some()
        || grant.revoked_at.is_some()
        || grant.conversation_id != conversation.id
        || grant.lab_id != conversation.lab_id
        || grant.project_id != conversation.project_id
        || grant.user_id != conversation.user_id
    {
        return Err(StoreError::Validation(
            "initial AI autonomy grant must match its new conversation scope and owner".to_owned(),
        ));
    }
    if audit.actor.user_id != Some(conversation.user_id) {
        return Err(StoreError::Validation(
            "AI conversation audit actor must match its owner".to_owned(),
        ));
    }
    Ok(())
}

pub fn validate_message(value: &AiConversationMessage) -> StoreResult<()> {
    value
        .validate()
        .map_err(|error| StoreError::Validation(error.to_string()))
}

pub fn validate_tool_run(value: &ToolRun) -> StoreResult<()> {
    if value.tool_name.trim().is_empty()
        || value.tool_name.len() > 64
        || value.error.as_ref().is_some_and(|error| error.len() > 1024)
    {
        return Err(StoreError::Validation("invalid AI tool run".to_owned()));
    }
    Ok(())
}

pub fn validate_approval(value: &Approval) -> StoreResult<()> {
    let decision_state_valid = match value.decision {
        ApprovalDecision::Pending => value.decided_by.is_none() && value.decided_at.is_none(),
        ApprovalDecision::Approved | ApprovalDecision::Rejected => {
            value.decided_by.is_some() && value.decided_at.is_some()
        }
    };
    if !decision_state_valid
        || value
            .reason
            .as_ref()
            .is_some_and(|reason| reason.len() > 1024)
    {
        return Err(StoreError::Validation(
            "invalid AI approval state".to_owned(),
        ));
    }
    Ok(())
}

fn has_initial_meta(meta: &RecordMeta) -> bool {
    meta.revision == 1 && meta.deleted_at.is_none() && meta.created_at == meta.updated_at
}

pub fn validate_ai_turn_records(
    user_message: &AiConversationMessage,
    assistant_message: &AiConversationMessage,
    tool_runs: &[ToolRun],
    approvals: &[Approval],
    expected_last_sequence: i64,
    audit: &AuditContext,
) -> StoreResult<()> {
    validate_message(user_message)?;
    validate_message(assistant_message)?;
    if expected_last_sequence < 0
        || user_message.role != AiConversationMessageRole::User
        || assistant_message.role != AiConversationMessageRole::Assistant
        || assistant_message.sequence != user_message.sequence.checked_add(1).unwrap_or(i64::MIN)
        || user_message.id == assistant_message.id
        || user_message.conversation_id != assistant_message.conversation_id
        || user_message.lab_id != assistant_message.lab_id
        || user_message.project_id != assistant_message.project_id
        || user_message.user_id != assistant_message.user_id
        || !has_initial_meta(&user_message.meta)
        || !has_initial_meta(&assistant_message.meta)
        || audit.actor.actor_type != ActorType::Ai
        || audit.actor.user_id != Some(user_message.user_id)
        || audit.source != WriteSource::Ai
    {
        return Err(StoreError::Validation(
            "AI turn messages must be one contiguous owner-scoped user/assistant pair".to_owned(),
        ));
    }
    if tool_runs.len() > MAX_AI_TURN_TOOL_RUNS
        || approvals.len() > MAX_AI_TURN_TOOL_RUNS
        || approvals.len() > tool_runs.len()
    {
        return Err(StoreError::Validation(
            "AI turn contains too many tool or approval records".to_owned(),
        ));
    }

    let mut tool_ids = BTreeSet::new();
    let mut awaiting_tool_ids = BTreeSet::new();
    for tool_run in tool_runs {
        validate_tool_run(tool_run)?;
        let timestamps_valid = tool_run.started_at.is_some()
            && tool_run
                .started_at
                .zip(tool_run.completed_at)
                .is_none_or(|(started_at, completed_at)| completed_at >= started_at);
        let state_valid = tool_run.output.is_some()
            && tool_run.source == WriteSource::Ai
            && match tool_run.status {
                ToolRunStatus::AwaitingApproval => {
                    tool_run.completed_at.is_none() && tool_run.error.is_none()
                }
                ToolRunStatus::Completed => {
                    tool_run.completed_at.is_some() && tool_run.error.is_none()
                }
                ToolRunStatus::Pending
                | ToolRunStatus::Running
                | ToolRunStatus::Failed
                | ToolRunStatus::Cancelled => false,
            };
        if tool_run.id.is_nil()
            || tool_run.conversation_id != Some(user_message.conversation_id)
            || tool_run.lab_id != user_message.lab_id
            || tool_run.project_id != user_message.project_id
            || tool_run.user_id != user_message.user_id
            || !has_initial_meta(&tool_run.meta)
            || !timestamps_valid
            || !state_valid
            || !tool_ids.insert(tool_run.id)
        {
            return Err(StoreError::Validation(
                "invalid or duplicate AI turn tool run".to_owned(),
            ));
        }
        if tool_run.status == ToolRunStatus::AwaitingApproval {
            awaiting_tool_ids.insert(tool_run.id);
        }
    }

    let mut approval_ids = BTreeSet::new();
    let mut approval_tool_ids = BTreeSet::new();
    for approval in approvals {
        validate_approval(approval)?;
        if approval.id.is_nil()
            || approval.tool_run_id.is_nil()
            || approval.decision != ApprovalDecision::Pending
            || !has_initial_meta(&approval.meta)
            || !approval_ids.insert(approval.id)
            || !tool_ids.contains(&approval.tool_run_id)
            || !approval_tool_ids.insert(approval.tool_run_id)
        {
            return Err(StoreError::Validation(
                "invalid or duplicate AI turn approval".to_owned(),
            ));
        }
    }
    if approval_tool_ids != awaiting_tool_ids {
        return Err(StoreError::Validation(
            "every awaiting AI tool run must have exactly one approval".to_owned(),
        ));
    }
    Ok(())
}
