use std::collections::{BTreeMap, BTreeSet};

use async_trait::async_trait;
use muriarc_core::ai_store_validation::{
    validate_ai_turn_records, validate_approval, validate_autonomy_grant, validate_conversation,
    validate_initial_conversation_autonomy, validate_message, validate_tool_run,
};
use muriarc_core::{
    AiAutonomyGrant, AiConversation, AiConversationArchiveFilter, AiConversationFilter,
    AiConversationMessage, AiConversationUpdate, AiExperimentGroupingApplication,
    AiManagementAction, AiManagementApplication, AiOperationStore, AnimalEvent, AnimalEventKind,
    AnimalStatus, Approval, ApprovalDecision, AuditAction, AuditContext, EntityType,
    ExperimentStatus, Measurement, Participation, ProjectAnimalAssignment, ProjectStatus,
    Provenance, ProvenanceSource, RecordStatus, StoreError, StoreResult, ToolRun, ToolRunStatus,
    ai_source_ref_safe_audit_snapshot,
};
use serde_json::Value;
use sqlx::{Row, Sqlite, sqlite::SqliteRow};
use uuid::Uuid;

use super::{
    SqliteStore, append_derived_animal_event_tx, encode, insert_measurement_tx,
    insert_participation_with_snapshot, insert_provenance_tx, map_sqlx, meta, optional_uuid,
    snapshot, uuid, write_audit,
};

const CONVERSATION_COLUMNS: &str = "id, lab_id, project_id, user_id, title, model_profile_id, model_profile_version, legacy_read_only, pinned_at, archived_at, created_at, updated_at, deleted_at, revision";
const MESSAGE_COLUMNS: &str = "id, conversation_id, lab_id, project_id, user_id, sequence, role, content, response_json, source_refs_json, created_at, updated_at, deleted_at, revision";
const TOOL_RUN_COLUMNS: &str = "id, conversation_id, lab_id, project_id, user_id, tool_name, input_json, output_json, status, source, started_at, completed_at, error, created_at, updated_at, deleted_at, revision";
const APPROVAL_COLUMNS: &str = "id, tool_run_id, requested_diff_json, decision, decided_by, decided_at, reason, created_at, updated_at, deleted_at, revision";
const AUTONOMY_GRANT_COLUMNS: &str = "id, conversation_id, lab_id, project_id, user_id, session_id, mode, allowed_categories_json, batch_limit, step_up_verified_at, last_used_at, expires_at, revoked_at, created_at, updated_at, deleted_at, revision";

fn parse_json(value: &str) -> StoreResult<Value> {
    serde_json::from_str(value).map_err(|error| StoreError::Serialization(error.to_string()))
}

fn conversation_from_row(row: &SqliteRow) -> StoreResult<AiConversation> {
    Ok(AiConversation {
        id: uuid(row.try_get("id").map_err(map_sqlx)?)?,
        lab_id: uuid(row.try_get("lab_id").map_err(map_sqlx)?)?,
        project_id: optional_uuid(row.try_get("project_id").map_err(map_sqlx)?)?,
        user_id: uuid(row.try_get("user_id").map_err(map_sqlx)?)?,
        title: row.try_get("title").map_err(map_sqlx)?,
        model_profile: match (
            optional_uuid(row.try_get("model_profile_id").map_err(map_sqlx)?)?,
            row.try_get::<Option<i64>, _>("model_profile_version")
                .map_err(map_sqlx)?,
        ) {
            (Some(profile_id), Some(profile_version)) => {
                Some(muriarc_core::AiModelProfileBinding {
                    profile_id,
                    profile_version,
                })
            }
            (None, None) => None,
            _ => {
                return Err(StoreError::Serialization(
                    "incomplete AI conversation model binding".to_owned(),
                ));
            }
        },
        legacy_read_only: row
            .try_get::<i64, _>("legacy_read_only")
            .map_err(map_sqlx)?
            != 0,
        pinned_at: row.try_get("pinned_at").map_err(map_sqlx)?,
        archived_at: row.try_get("archived_at").map_err(map_sqlx)?,
        meta: meta(row)?,
    })
}

fn message_from_row(row: &SqliteRow) -> StoreResult<AiConversationMessage> {
    let message = AiConversationMessage {
        id: uuid(row.try_get("id").map_err(map_sqlx)?)?,
        conversation_id: uuid(row.try_get("conversation_id").map_err(map_sqlx)?)?,
        lab_id: uuid(row.try_get("lab_id").map_err(map_sqlx)?)?,
        project_id: optional_uuid(row.try_get("project_id").map_err(map_sqlx)?)?,
        user_id: uuid(row.try_get("user_id").map_err(map_sqlx)?)?,
        sequence: row.try_get("sequence").map_err(map_sqlx)?,
        role: super::decode(row.try_get("role").map_err(map_sqlx)?)?,
        content: row.try_get("content").map_err(map_sqlx)?,
        response: row
            .try_get::<Option<String>, _>("response_json")
            .map_err(map_sqlx)?
            .as_deref()
            .map(parse_json)
            .transpose()?,
        source_refs: serde_json::from_str(
            row.try_get::<String, _>("source_refs_json")
                .map_err(map_sqlx)?
                .as_str(),
        )
        .map_err(|error| StoreError::Serialization(error.to_string()))?,
        meta: meta(row)?,
    };
    validate_message(&message)?;
    Ok(message)
}

fn tool_run_from_row(row: &SqliteRow) -> StoreResult<ToolRun> {
    Ok(ToolRun {
        id: uuid(row.try_get("id").map_err(map_sqlx)?)?,
        conversation_id: optional_uuid(row.try_get("conversation_id").map_err(map_sqlx)?)?,
        lab_id: uuid(row.try_get("lab_id").map_err(map_sqlx)?)?,
        project_id: optional_uuid(row.try_get("project_id").map_err(map_sqlx)?)?,
        user_id: uuid(row.try_get("user_id").map_err(map_sqlx)?)?,
        tool_name: row.try_get("tool_name").map_err(map_sqlx)?,
        input: parse_json(row.try_get("input_json").map_err(map_sqlx)?)?,
        output: row
            .try_get::<Option<String>, _>("output_json")
            .map_err(map_sqlx)?
            .as_deref()
            .map(parse_json)
            .transpose()?,
        status: super::decode(row.try_get("status").map_err(map_sqlx)?)?,
        source: super::decode(row.try_get("source").map_err(map_sqlx)?)?,
        started_at: row.try_get("started_at").map_err(map_sqlx)?,
        completed_at: row.try_get("completed_at").map_err(map_sqlx)?,
        error: row.try_get("error").map_err(map_sqlx)?,
        meta: meta(row)?,
    })
}

fn approval_from_row(row: &SqliteRow) -> StoreResult<Approval> {
    Ok(Approval {
        id: uuid(row.try_get("id").map_err(map_sqlx)?)?,
        tool_run_id: uuid(row.try_get("tool_run_id").map_err(map_sqlx)?)?,
        requested_diff: parse_json(row.try_get("requested_diff_json").map_err(map_sqlx)?)?,
        decision: super::decode(row.try_get("decision").map_err(map_sqlx)?)?,
        decided_by: optional_uuid(row.try_get("decided_by").map_err(map_sqlx)?)?,
        decided_at: row.try_get("decided_at").map_err(map_sqlx)?,
        reason: row.try_get("reason").map_err(map_sqlx)?,
        meta: meta(row)?,
    })
}

fn autonomy_grant_from_row(row: &SqliteRow) -> StoreResult<AiAutonomyGrant> {
    Ok(AiAutonomyGrant {
        id: uuid(row.try_get("id").map_err(map_sqlx)?)?,
        conversation_id: uuid(row.try_get("conversation_id").map_err(map_sqlx)?)?,
        lab_id: uuid(row.try_get("lab_id").map_err(map_sqlx)?)?,
        project_id: optional_uuid(row.try_get("project_id").map_err(map_sqlx)?)?,
        user_id: uuid(row.try_get("user_id").map_err(map_sqlx)?)?,
        session_id: optional_uuid(row.try_get("session_id").map_err(map_sqlx)?)?,
        mode: super::decode(row.try_get("mode").map_err(map_sqlx)?)?,
        allowed_categories: serde_json::from_str(
            row.try_get::<String, _>("allowed_categories_json")
                .map_err(map_sqlx)?
                .as_str(),
        )
        .map_err(|error| StoreError::Serialization(error.to_string()))?,
        batch_limit: row.try_get::<i64, _>("batch_limit").map_err(map_sqlx)? as u32,
        step_up_verified_at: row.try_get("step_up_verified_at").map_err(map_sqlx)?,
        last_used_at: row.try_get("last_used_at").map_err(map_sqlx)?,
        expires_at: row.try_get("expires_at").map_err(map_sqlx)?,
        revoked_at: row.try_get("revoked_at").map_err(map_sqlx)?,
        meta: meta(row)?,
    })
}

async fn validate_conversation_references_tx(
    tx: &mut sqlx::Transaction<'_, Sqlite>,
    conversation: &AiConversation,
) -> StoreResult<()> {
    if let Some(project_id) = conversation.project_id {
        let project_lab: String =
            sqlx::query_scalar("SELECT lab_id FROM projects WHERE id = ? AND deleted_at IS NULL")
                .bind(project_id.to_string())
                .fetch_optional(&mut **tx)
                .await
                .map_err(map_sqlx)?
                .ok_or(StoreError::NotFound {
                    entity: "project",
                    id: project_id,
                })?;
        if uuid(&project_lab)? != conversation.lab_id {
            return Err(StoreError::Validation(
                "AI conversation project belongs to another lab".to_owned(),
            ));
        }
    }
    let binding = conversation.model_profile.ok_or_else(|| {
        StoreError::Validation(
            "new AI conversations require an immutable model profile binding".to_owned(),
        )
    })?;
    let owner: Option<(String, String, Option<String>)> = sqlx::query_as(
        "SELECT p.lab_id, p.user_id, p.archived_at
         FROM ai_model_profiles p
         JOIN ai_model_profile_versions v
           ON v.profile_id = p.id AND v.version = ?
         WHERE p.id = ? AND p.deleted_at IS NULL",
    )
    .bind(binding.profile_version)
    .bind(binding.profile_id.to_string())
    .fetch_optional(&mut **tx)
    .await
    .map_err(map_sqlx)?;
    let Some((lab_id, user_id, archived_at)) = owner else {
        return Err(StoreError::Validation(
            "AI conversation model profile version does not exist".to_owned(),
        ));
    };
    if uuid(&lab_id)? != conversation.lab_id
        || uuid(&user_id)? != conversation.user_id
        || archived_at.is_some()
    {
        return Err(StoreError::Validation(
            "AI conversation model profile is unavailable to this user".to_owned(),
        ));
    }
    Ok(())
}

async fn insert_conversation_tx(
    tx: &mut sqlx::Transaction<'_, Sqlite>,
    conversation: &AiConversation,
) -> StoreResult<()> {
    sqlx::query("INSERT INTO ai_conversations (id, lab_id, project_id, user_id, title, model_profile_id, model_profile_version, legacy_read_only, pinned_at, archived_at, created_at, updated_at, deleted_at, revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(conversation.id.to_string())
        .bind(conversation.lab_id.to_string())
        .bind(conversation.project_id.map(|id| id.to_string()))
        .bind(conversation.user_id.to_string())
        .bind(&conversation.title)
        .bind(conversation.model_profile.map(|binding| binding.profile_id.to_string()))
        .bind(conversation.model_profile.map(|binding| binding.profile_version))
        .bind(conversation.legacy_read_only)
        .bind(conversation.pinned_at)
        .bind(conversation.archived_at)
        .bind(conversation.meta.created_at)
        .bind(conversation.meta.updated_at)
        .bind(conversation.meta.deleted_at)
        .bind(conversation.meta.revision)
        .execute(&mut **tx)
        .await
        .map_err(map_sqlx)?;
    Ok(())
}

async fn insert_autonomy_grant_tx(
    tx: &mut sqlx::Transaction<'_, Sqlite>,
    grant: &AiAutonomyGrant,
) -> StoreResult<()> {
    let categories = serde_json::to_string(&grant.allowed_categories)
        .map_err(|error| StoreError::Serialization(error.to_string()))?;
    sqlx::query("INSERT INTO ai_autonomy_grants (id, conversation_id, lab_id, project_id, user_id, session_id, mode, allowed_categories_json, batch_limit, step_up_verified_at, last_used_at, expires_at, revoked_at, created_at, updated_at, deleted_at, revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(grant.id.to_string())
        .bind(grant.conversation_id.to_string())
        .bind(grant.lab_id.to_string())
        .bind(grant.project_id.map(|id| id.to_string()))
        .bind(grant.user_id.to_string())
        .bind(grant.session_id.map(|id| id.to_string()))
        .bind(encode(&grant.mode)?)
        .bind(categories)
        .bind(i64::from(grant.batch_limit))
        .bind(grant.step_up_verified_at)
        .bind(grant.last_used_at)
        .bind(grant.expires_at)
        .bind(grant.revoked_at)
        .bind(grant.meta.created_at)
        .bind(grant.meta.updated_at)
        .bind(grant.meta.deleted_at)
        .bind(grant.meta.revision)
        .execute(&mut **tx)
        .await
        .map_err(map_sqlx)?;
    Ok(())
}

async fn insert_message_tx(
    tx: &mut sqlx::Transaction<'_, Sqlite>,
    value: &AiConversationMessage,
    audit: &AuditContext,
) -> StoreResult<()> {
    sqlx::query("INSERT INTO ai_conversation_messages (id, conversation_id, lab_id, project_id, user_id, sequence, role, content, response_json, source_refs_json, created_at, updated_at, deleted_at, revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(value.id.to_string())
        .bind(value.conversation_id.to_string())
        .bind(value.lab_id.to_string())
        .bind(value.project_id.map(|id| id.to_string()))
        .bind(value.user_id.to_string())
        .bind(value.sequence)
        .bind(encode(&value.role)?)
        .bind(&value.content)
        .bind(value.response.as_ref().map(Value::to_string))
        .bind(encode(&value.source_refs)?)
        .bind(value.meta.created_at)
        .bind(value.meta.updated_at)
        .bind(value.meta.deleted_at)
        .bind(value.meta.revision)
        .execute(&mut **tx)
        .await
        .map_err(map_sqlx)?;
    write_audit(
        tx,
        value.lab_id,
        value.project_id,
        EntityType::AiConversationMessage,
        value.id,
        AuditAction::Create,
        audit,
        None,
        Some(
            ai_source_ref_safe_audit_snapshot(value)
                .map_err(|error| StoreError::Serialization(error.to_string()))?,
        ),
    )
    .await
}

async fn insert_tool_run_tx(
    tx: &mut sqlx::Transaction<'_, Sqlite>,
    tool_run: &ToolRun,
    audit: &AuditContext,
) -> StoreResult<()> {
    validate_tool_run(tool_run)?;
    sqlx::query("INSERT INTO ai_tool_runs (id, conversation_id, lab_id, project_id, user_id, tool_name, input_json, output_json, status, source, started_at, completed_at, error, created_at, updated_at, deleted_at, revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(tool_run.id.to_string())
        .bind(tool_run.conversation_id.map(|id| id.to_string()))
        .bind(tool_run.lab_id.to_string())
        .bind(tool_run.project_id.map(|id| id.to_string()))
        .bind(tool_run.user_id.to_string())
        .bind(&tool_run.tool_name)
        .bind(tool_run.input.to_string())
        .bind(tool_run.output.as_ref().map(Value::to_string))
        .bind(encode(&tool_run.status)?)
        .bind(encode(&tool_run.source)?)
        .bind(tool_run.started_at)
        .bind(tool_run.completed_at)
        .bind(&tool_run.error)
        .bind(tool_run.meta.created_at)
        .bind(tool_run.meta.updated_at)
        .bind(tool_run.meta.deleted_at)
        .bind(tool_run.meta.revision)
        .execute(&mut **tx)
        .await
        .map_err(map_sqlx)?;
    write_audit(
        tx,
        tool_run.lab_id,
        tool_run.project_id,
        EntityType::ToolRun,
        tool_run.id,
        AuditAction::Create,
        audit,
        None,
        Some(
            ai_source_ref_safe_audit_snapshot(tool_run)
                .map_err(|error| StoreError::Serialization(error.to_string()))?,
        ),
    )
    .await
}

async fn insert_approval_tx(
    tx: &mut sqlx::Transaction<'_, Sqlite>,
    approval: &Approval,
    tool_run: &ToolRun,
    audit: &AuditContext,
) -> StoreResult<()> {
    validate_approval(approval)?;
    if approval.tool_run_id != tool_run.id
        || tool_run.status != ToolRunStatus::AwaitingApproval
        || approval.decision != ApprovalDecision::Pending
    {
        return Err(StoreError::Validation(
            "only an awaiting AI tool run can request approval".to_owned(),
        ));
    }
    sqlx::query("INSERT INTO ai_approvals (id, tool_run_id, requested_diff_json, decision, decided_by, decided_at, reason, created_at, updated_at, deleted_at, revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(approval.id.to_string())
        .bind(approval.tool_run_id.to_string())
        .bind(approval.requested_diff.to_string())
        .bind(encode(&approval.decision)?)
        .bind(approval.decided_by.map(|id| id.to_string()))
        .bind(approval.decided_at)
        .bind(&approval.reason)
        .bind(approval.meta.created_at)
        .bind(approval.meta.updated_at)
        .bind(approval.meta.deleted_at)
        .bind(approval.meta.revision)
        .execute(&mut **tx)
        .await
        .map_err(map_sqlx)?;
    write_audit(
        tx,
        tool_run.lab_id,
        tool_run.project_id,
        EntityType::Approval,
        approval.id,
        AuditAction::Create,
        audit,
        None,
        Some(snapshot(approval)?),
    )
    .await
}

async fn conversation_in_tx(
    tx: &mut sqlx::Transaction<'_, Sqlite>,
    id: Uuid,
) -> StoreResult<AiConversation> {
    let row = sqlx::query(&format!(
        "SELECT {CONVERSATION_COLUMNS} FROM ai_conversations WHERE id = ? AND deleted_at IS NULL"
    ))
    .bind(id.to_string())
    .fetch_optional(&mut **tx)
    .await
    .map_err(map_sqlx)?
    .ok_or(StoreError::NotFound {
        entity: "ai_conversation",
        id,
    })?;
    conversation_from_row(&row)
}

async fn ensure_conversation_model_available(
    tx: &mut sqlx::Transaction<'_, Sqlite>,
    conversation: &AiConversation,
) -> StoreResult<()> {
    if conversation.legacy_read_only {
        return Err(StoreError::Conflict(
            "legacy AI conversation is read-only".to_owned(),
        ));
    }
    let Some(binding) = conversation.model_profile else {
        return Err(StoreError::Conflict(
            "AI conversation model profile is unavailable".to_owned(),
        ));
    };
    let profile_id: Option<String> = sqlx::query_scalar(
        "SELECT p.id
         FROM ai_model_profiles p
         JOIN ai_model_profile_versions v
           ON v.profile_id = p.id AND v.version = ?
         WHERE p.id = ?
           AND p.lab_id = ?
           AND p.user_id = ?
           AND p.archived_at IS NULL
           AND p.deleted_at IS NULL",
    )
    .bind(binding.profile_version)
    .bind(binding.profile_id.to_string())
    .bind(conversation.lab_id.to_string())
    .bind(conversation.user_id.to_string())
    .fetch_optional(&mut **tx)
    .await
    .map_err(map_sqlx)?;
    if profile_id.is_none() {
        return Err(StoreError::Conflict(
            "AI conversation model profile is unavailable".to_owned(),
        ));
    }
    Ok(())
}

async fn ensure_conversation_writable(
    tx: &mut sqlx::Transaction<'_, Sqlite>,
    conversation: &AiConversation,
) -> StoreResult<()> {
    if conversation.archived_at.is_some() {
        return Err(StoreError::Conflict(
            "archived AI conversation is read-only".to_owned(),
        ));
    }
    ensure_conversation_model_available(tx, conversation).await
}

async fn ensure_tool_conversation(
    tx: &mut sqlx::Transaction<'_, Sqlite>,
    tool_run: &ToolRun,
    require_writable: bool,
) -> StoreResult<()> {
    let Some(conversation_id) = tool_run.conversation_id else {
        return Ok(());
    };
    let conversation = conversation_in_tx(tx, conversation_id).await?;
    if conversation.lab_id != tool_run.lab_id
        || conversation.user_id != tool_run.user_id
        || conversation.project_id != tool_run.project_id
    {
        return Err(StoreError::Validation(
            "AI tool run scope differs from its conversation".to_owned(),
        ));
    }
    if require_writable {
        ensure_conversation_writable(tx, &conversation).await?;
    }
    Ok(())
}

async fn tool_run_in_tx(tx: &mut sqlx::Transaction<'_, Sqlite>, id: Uuid) -> StoreResult<ToolRun> {
    let row = sqlx::query(&format!(
        "SELECT {TOOL_RUN_COLUMNS} FROM ai_tool_runs WHERE id = ? AND deleted_at IS NULL"
    ))
    .bind(id.to_string())
    .fetch_optional(&mut **tx)
    .await
    .map_err(map_sqlx)?
    .ok_or(StoreError::NotFound {
        entity: "ai_tool_run",
        id,
    })?;
    tool_run_from_row(&row)
}

async fn approval_in_tx(tx: &mut sqlx::Transaction<'_, Sqlite>, id: Uuid) -> StoreResult<Approval> {
    let row = sqlx::query(&format!(
        "SELECT {APPROVAL_COLUMNS} FROM ai_approvals WHERE id = ? AND deleted_at IS NULL"
    ))
    .bind(id.to_string())
    .fetch_optional(&mut **tx)
    .await
    .map_err(map_sqlx)?
    .ok_or(StoreError::NotFound {
        entity: "ai_approval",
        id,
    })?;
    approval_from_row(&row)
}

pub(crate) async fn update_resolution_tx(
    tx: &mut sqlx::Transaction<'_, Sqlite>,
    tool_run: &ToolRun,
    expected_tool_revision: i64,
    approval: &Approval,
    expected_approval_revision: i64,
    audit: &AuditContext,
) -> StoreResult<()> {
    validate_tool_run(tool_run)?;
    validate_approval(approval)?;
    if tool_run.meta.revision != expected_tool_revision + 1
        || approval.meta.revision != expected_approval_revision + 1
    {
        return Err(StoreError::Validation(
            "AI operation revision must advance exactly once".to_owned(),
        ));
    }
    let before_tool = tool_run_in_tx(tx, tool_run.id).await?;
    let before_approval = approval_in_tx(tx, approval.id).await?;
    ensure_tool_conversation(
        tx,
        &before_tool,
        approval.decision != ApprovalDecision::Rejected,
    )
    .await?;
    if before_tool.meta.revision != expected_tool_revision
        || before_approval.meta.revision != expected_approval_revision
        || before_approval.tool_run_id != before_tool.id
        || approval.tool_run_id != tool_run.id
        || before_tool.conversation_id != tool_run.conversation_id
        || before_tool.lab_id != tool_run.lab_id
        || before_tool.project_id != tool_run.project_id
        || before_tool.user_id != tool_run.user_id
        || before_tool.tool_name != tool_run.tool_name
        || before_tool.status != ToolRunStatus::AwaitingApproval
        || before_approval.decision != ApprovalDecision::Pending
    {
        return Err(StoreError::Conflict(
            "AI draft changed before the decision was applied".to_owned(),
        ));
    }
    if audit.actor.user_id != approval.decided_by {
        return Err(StoreError::Validation(
            "AI approval must be attributed to the deciding human".to_owned(),
        ));
    }
    let output_json = tool_run.output.as_ref().map(Value::to_string);
    let updated_tool = sqlx::query("UPDATE ai_tool_runs SET output_json = ?, status = ?, completed_at = ?, error = ?, updated_at = ?, deleted_at = ?, revision = ? WHERE id = ? AND revision = ? AND deleted_at IS NULL")
        .bind(output_json)
        .bind(encode(&tool_run.status)?)
        .bind(tool_run.completed_at)
        .bind(&tool_run.error)
        .bind(tool_run.meta.updated_at)
        .bind(tool_run.meta.deleted_at)
        .bind(tool_run.meta.revision)
        .bind(tool_run.id.to_string())
        .bind(expected_tool_revision)
        .execute(&mut **tx)
        .await
        .map_err(map_sqlx)?;
    let updated_approval = sqlx::query("UPDATE ai_approvals SET requested_diff_json = ?, decision = ?, decided_by = ?, decided_at = ?, reason = ?, updated_at = ?, deleted_at = ?, revision = ? WHERE id = ? AND revision = ? AND deleted_at IS NULL")
        .bind(approval.requested_diff.to_string())
        .bind(encode(&approval.decision)?)
        .bind(approval.decided_by.map(|id| id.to_string()))
        .bind(approval.decided_at)
        .bind(&approval.reason)
        .bind(approval.meta.updated_at)
        .bind(approval.meta.deleted_at)
        .bind(approval.meta.revision)
        .bind(approval.id.to_string())
        .bind(expected_approval_revision)
        .execute(&mut **tx)
        .await
        .map_err(map_sqlx)?;
    if updated_tool.rows_affected() != 1 || updated_approval.rows_affected() != 1 {
        return Err(StoreError::Conflict(
            "AI draft revision changed during decision".to_owned(),
        ));
    }
    write_audit(
        tx,
        tool_run.lab_id,
        tool_run.project_id,
        EntityType::ToolRun,
        tool_run.id,
        AuditAction::Update,
        audit,
        Some(
            ai_source_ref_safe_audit_snapshot(&before_tool)
                .map_err(|error| StoreError::Serialization(error.to_string()))?,
        ),
        Some(
            ai_source_ref_safe_audit_snapshot(tool_run)
                .map_err(|error| StoreError::Serialization(error.to_string()))?,
        ),
    )
    .await?;
    write_audit(
        tx,
        tool_run.lab_id,
        tool_run.project_id,
        EntityType::Approval,
        approval.id,
        AuditAction::Update,
        audit,
        Some(snapshot(&before_approval)?),
        Some(snapshot(approval)?),
    )
    .await
}

pub(crate) async fn validate_resolution_replay_tx(
    tx: &mut sqlx::Transaction<'_, Sqlite>,
    tool_run: &ToolRun,
    approval: &Approval,
) -> StoreResult<()> {
    validate_tool_run(tool_run)?;
    validate_approval(approval)?;
    let stored_tool_run = tool_run_in_tx(tx, tool_run.id).await?;
    let stored_approval = approval_in_tx(tx, approval.id).await?;
    if stored_tool_run != *tool_run || stored_approval != *approval {
        return Err(StoreError::Conflict(
            "AI import resolution does not match the completed replay".to_owned(),
        ));
    }
    Ok(())
}

#[async_trait]
impl AiOperationStore for SqliteStore {
    async fn create_ai_conversation(
        &self,
        conversation: &AiConversation,
        audit: &AuditContext,
    ) -> StoreResult<()> {
        validate_conversation(conversation)?;
        let mut tx = self.pool.begin().await.map_err(map_sqlx)?;
        validate_conversation_references_tx(&mut tx, conversation).await?;
        insert_conversation_tx(&mut tx, conversation).await?;
        write_audit(
            &mut tx,
            conversation.lab_id,
            conversation.project_id,
            EntityType::AiConversation,
            conversation.id,
            AuditAction::Create,
            audit,
            None,
            Some(snapshot(conversation)?),
        )
        .await?;
        tx.commit().await.map_err(map_sqlx)
    }

    async fn create_ai_conversation_with_autonomy(
        &self,
        conversation: &AiConversation,
        grant: &AiAutonomyGrant,
        audit: &AuditContext,
    ) -> StoreResult<()> {
        validate_initial_conversation_autonomy(conversation, grant, audit)?;
        let mut tx = self.pool.begin().await.map_err(map_sqlx)?;
        validate_conversation_references_tx(&mut tx, conversation).await?;
        insert_conversation_tx(&mut tx, conversation).await?;
        insert_autonomy_grant_tx(&mut tx, grant).await?;
        write_audit(
            &mut tx,
            conversation.lab_id,
            conversation.project_id,
            EntityType::AiConversation,
            conversation.id,
            AuditAction::Create,
            audit,
            None,
            Some(snapshot(conversation)?),
        )
        .await?;
        write_audit(
            &mut tx,
            grant.lab_id,
            grant.project_id,
            EntityType::AiAutonomyGrant,
            grant.id,
            AuditAction::Create,
            audit,
            None,
            Some(snapshot(grant)?),
        )
        .await?;
        tx.commit().await.map_err(map_sqlx)
    }

    async fn get_ai_conversation(&self, id: Uuid) -> StoreResult<AiConversation> {
        let row = sqlx::query(&format!("SELECT {CONVERSATION_COLUMNS} FROM ai_conversations WHERE id = ? AND deleted_at IS NULL"))
            .bind(id.to_string()).fetch_optional(&self.pool).await.map_err(map_sqlx)?
            .ok_or(StoreError::NotFound { entity: "ai_conversation", id })?;
        conversation_from_row(&row)
    }

    async fn list_ai_conversations(
        &self,
        filter: &AiConversationFilter,
        offset: u32,
        limit: u32,
    ) -> StoreResult<Vec<AiConversation>> {
        if limit == 0 || limit > 100 || offset > 100_000 {
            return Err(StoreError::Validation(
                "AI conversation page is outside the allowed range".to_owned(),
            ));
        }
        let title_query = filter
            .title_query
            .as_deref()
            .map(str::trim)
            .filter(|query| !query.is_empty());
        if title_query
            .is_some_and(|query| query.chars().count() > 256 || query.chars().any(char::is_control))
        {
            return Err(StoreError::Validation(
                "AI conversation title query must contain at most 256 characters".to_owned(),
            ));
        }
        let mut query = sqlx::QueryBuilder::<Sqlite>::new(format!(
            "SELECT {CONVERSATION_COLUMNS} FROM ai_conversations WHERE lab_id = "
        ));
        query
            .push_bind(filter.lab_id.to_string())
            .push(" AND user_id = ")
            .push_bind(filter.user_id.to_string())
            .push(" AND deleted_at IS NULL");
        if let Some(project_id) = filter.project_id {
            query
                .push(" AND project_id = ")
                .push_bind(project_id.to_string());
        }
        if let Some(ids) = &filter.visible_project_ids {
            query
                .push(" AND (project_id IS NULL OR project_id IN (SELECT value FROM json_each(")
                .push_bind(sqlx::types::Json(ids))
                .push(")))");
        }
        if let Some(title_query) = title_query {
            query
                .push(" AND instr(lower(title), lower(")
                .push_bind(title_query)
                .push(")) > 0");
        }
        match filter.archive {
            AiConversationArchiveFilter::Active => {
                query.push(" AND archived_at IS NULL");
            }
            AiConversationArchiveFilter::Archived => {
                query.push(" AND archived_at IS NOT NULL");
            }
            AiConversationArchiveFilter::All => {}
        }
        query.push(" ORDER BY ");
        if filter.pinned_first {
            query.push("(pinned_at IS NULL) ASC, pinned_at DESC, ");
        }
        query
            .push("updated_at DESC, id DESC LIMIT ")
            .push_bind(i64::from(limit))
            .push(" OFFSET ")
            .push_bind(i64::from(offset));
        let rows = query
            .build()
            .fetch_all(&self.pool)
            .await
            .map_err(map_sqlx)?;
        rows.iter().map(conversation_from_row).collect()
    }

    async fn update_ai_conversation(
        &self,
        update: &AiConversationUpdate,
        audit: &AuditContext,
    ) -> StoreResult<AiConversation> {
        if update.id.is_nil() || update.expected_revision <= 0 {
            return Err(StoreError::Validation(
                "invalid AI conversation update".to_owned(),
            ));
        }
        let mut tx = self.pool.begin().await.map_err(map_sqlx)?;
        let before = conversation_in_tx(&mut tx, update.id).await?;
        if audit.actor.user_id != Some(before.user_id) {
            return Err(StoreError::Validation(
                "AI conversation update actor must match its owner".to_owned(),
            ));
        }
        if before.meta.revision != update.expected_revision {
            return Err(StoreError::Conflict(
                "AI conversation changed before the update was applied".to_owned(),
            ));
        }
        let mut updated = before.clone();
        updated
            .apply_change(&update.change, update.updated_at)
            .map_err(|error| StoreError::Validation(error.to_string()))?;
        let result = sqlx::query(
            "UPDATE ai_conversations SET title = ?, pinned_at = ?, archived_at = ?, updated_at = ?, revision = ? WHERE id = ? AND revision = ? AND deleted_at IS NULL",
        )
        .bind(&updated.title)
        .bind(updated.pinned_at)
        .bind(updated.archived_at)
        .bind(updated.meta.updated_at)
        .bind(updated.meta.revision)
        .bind(updated.id.to_string())
        .bind(update.expected_revision)
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx)?;
        if result.rows_affected() != 1 {
            return Err(StoreError::Conflict(
                "AI conversation revision changed during update".to_owned(),
            ));
        }
        write_audit(
            &mut tx,
            updated.lab_id,
            updated.project_id,
            EntityType::AiConversation,
            updated.id,
            if matches!(&update.change, muriarc_core::AiConversationChange::Archive) {
                AuditAction::Archive
            } else {
                AuditAction::Update
            },
            audit,
            Some(snapshot(&before)?),
            Some(snapshot(&updated)?),
        )
        .await?;
        tx.commit().await.map_err(map_sqlx)?;
        Ok(updated)
    }

    async fn append_ai_turn_records(
        &self,
        user_message: &AiConversationMessage,
        assistant_message: &AiConversationMessage,
        tool_runs: &[ToolRun],
        approvals: &[Approval],
        expected_last_sequence: i64,
        audit: &AuditContext,
    ) -> StoreResult<AiConversation> {
        validate_ai_turn_records(
            user_message,
            assistant_message,
            tool_runs,
            approvals,
            expected_last_sequence,
            audit,
        )?;

        let mut tx = self.pool.begin().await.map_err(map_sqlx)?;
        let before = conversation_in_tx(&mut tx, user_message.conversation_id).await?;
        ensure_conversation_writable(&mut tx, &before).await?;
        if before.lab_id != user_message.lab_id
            || before.project_id != user_message.project_id
            || before.user_id != user_message.user_id
        {
            return Err(StoreError::Validation(
                "AI message scope differs from its conversation".to_owned(),
            ));
        }
        let actual_last: i64 = sqlx::query_scalar(
            "SELECT coalesce(max(sequence), 0) FROM ai_conversation_messages WHERE conversation_id = ? AND deleted_at IS NULL",
        )
        .bind(before.id.to_string())
        .fetch_one(&mut *tx)
        .await
        .map_err(map_sqlx)?;
        if actual_last != expected_last_sequence {
            return Err(StoreError::Conflict(
                "AI conversation changed before the turn was saved".to_owned(),
            ));
        }
        if user_message.sequence != actual_last + 1 {
            return Err(StoreError::Validation(
                "AI turn messages must immediately follow the saved conversation".to_owned(),
            ));
        }

        for tool_run in tool_runs {
            insert_tool_run_tx(&mut tx, tool_run, audit).await?;
        }
        for approval in approvals {
            let tool_run = tool_runs
                .iter()
                .find(|tool_run| tool_run.id == approval.tool_run_id)
                .ok_or_else(|| {
                    StoreError::Validation(
                        "AI turn approval references an unknown tool run".to_owned(),
                    )
                })?;
            insert_approval_tx(&mut tx, approval, tool_run, audit).await?;
        }
        insert_message_tx(&mut tx, user_message, audit).await?;
        insert_message_tx(&mut tx, assistant_message, audit).await?;
        let mut updated = before.clone();
        updated.meta.touch(assistant_message.meta.created_at);
        let result = sqlx::query("UPDATE ai_conversations SET updated_at = ?, revision = ? WHERE id = ? AND revision = ? AND deleted_at IS NULL")
            .bind(updated.meta.updated_at)
            .bind(updated.meta.revision)
            .bind(updated.id.to_string())
            .bind(before.meta.revision)
            .execute(&mut *tx)
            .await
            .map_err(map_sqlx)?;
        if result.rows_affected() != 1 {
            return Err(StoreError::Conflict(
                "AI conversation revision changed during turn persistence".to_owned(),
            ));
        }
        write_audit(
            &mut tx,
            updated.lab_id,
            updated.project_id,
            EntityType::AiConversation,
            updated.id,
            AuditAction::Update,
            audit,
            Some(snapshot(&before)?),
            Some(snapshot(&updated)?),
        )
        .await?;
        tx.commit().await.map_err(map_sqlx)?;
        Ok(updated)
    }

    async fn append_ai_turn_messages(
        &self,
        user_message: &AiConversationMessage,
        assistant_message: &AiConversationMessage,
        expected_last_sequence: i64,
        audit: &AuditContext,
    ) -> StoreResult<AiConversation> {
        self.append_ai_turn_records(
            user_message,
            assistant_message,
            &[],
            &[],
            expected_last_sequence,
            audit,
        )
        .await
    }

    async fn list_ai_messages_before(
        &self,
        conversation_id: Uuid,
        before_sequence: Option<i64>,
        limit: u32,
    ) -> StoreResult<Vec<AiConversationMessage>> {
        if limit == 0 || limit > 200 || before_sequence.is_some_and(|seq| seq < 1) {
            return Err(StoreError::Validation(
                "invalid AI message cursor or page size".to_owned(),
            ));
        }
        let mut rows = sqlx::query(&format!(
            "SELECT {MESSAGE_COLUMNS} FROM ai_conversation_messages WHERE conversation_id = ? AND deleted_at IS NULL AND sequence < ? ORDER BY sequence DESC LIMIT ?"
        ))
        .bind(conversation_id.to_string())
        .bind(before_sequence.unwrap_or(i64::MAX))
        .bind(i64::from(limit))
        .fetch_all(&self.pool)
        .await
        .map_err(map_sqlx)?;
        rows.reverse();
        rows.iter().map(message_from_row).collect()
    }

    async fn ai_prompt_history(
        &self,
        conversation: &AiConversation,
        turns: u32,
    ) -> StoreResult<Vec<muriarc_core::AiHistoryEntry>> {
        if turns > 100 {
            return Err(StoreError::Validation(
                "history limit exceeds 100 turns".to_owned(),
            ));
        }
        let text = if turns == 0 {
            "'' AS content"
        } else {
            "content"
        };
        let rows = sqlx::query(&format!(
            "SELECT sequence, role, {text} FROM ai_conversation_messages
             WHERE conversation_id = ? AND lab_id = ? AND user_id = ?
               AND project_id IS ? AND deleted_at IS NULL
             ORDER BY sequence DESC LIMIT ?"
        ))
        .bind(conversation.id.to_string())
        .bind(conversation.lab_id.to_string())
        .bind(conversation.user_id.to_string())
        .bind(conversation.project_id.map(|id| id.to_string()))
        .bind(i64::from(turns.max(1)) * 2)
        .fetch_all(&self.pool)
        .await
        .map_err(map_sqlx)?;
        rows.iter()
            .rev()
            .map(|row| {
                Ok(muriarc_core::AiHistoryEntry {
                    sequence: row.try_get("sequence").map_err(map_sqlx)?,
                    role: super::decode(row.try_get("role").map_err(map_sqlx)?)?,
                    content: row.try_get("content").map_err(map_sqlx)?,
                })
            })
            .collect()
    }

    async fn get_ai_autonomy_grant(
        &self,
        conversation_id: Uuid,
    ) -> StoreResult<Option<AiAutonomyGrant>> {
        let row = sqlx::query(&format!(
            "SELECT {AUTONOMY_GRANT_COLUMNS} FROM ai_autonomy_grants WHERE conversation_id = ? AND deleted_at IS NULL"
        ))
        .bind(conversation_id.to_string())
        .fetch_optional(&self.pool)
        .await
        .map_err(map_sqlx)?;
        row.as_ref().map(autonomy_grant_from_row).transpose()
    }

    async fn save_ai_autonomy_grant(
        &self,
        grant: &AiAutonomyGrant,
        expected_revision: Option<i64>,
        audit: &AuditContext,
    ) -> StoreResult<()> {
        validate_autonomy_grant(grant)?;
        if audit.actor.user_id != Some(grant.user_id) {
            return Err(StoreError::Validation(
                "AI autonomy grant actor must match its owner".to_owned(),
            ));
        }
        let mut tx = self.pool.begin().await.map_err(map_sqlx)?;
        let conversation = conversation_in_tx(&mut tx, grant.conversation_id).await?;
        ensure_conversation_writable(&mut tx, &conversation).await?;
        if conversation.lab_id != grant.lab_id
            || conversation.project_id != grant.project_id
            || conversation.user_id != grant.user_id
        {
            return Err(StoreError::Validation(
                "AI autonomy grant scope differs from its conversation".to_owned(),
            ));
        }
        let before_row = sqlx::query(&format!(
            "SELECT {AUTONOMY_GRANT_COLUMNS} FROM ai_autonomy_grants WHERE conversation_id = ? AND deleted_at IS NULL"
        ))
        .bind(grant.conversation_id.to_string())
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_sqlx)?;
        let before = before_row
            .as_ref()
            .map(autonomy_grant_from_row)
            .transpose()?;
        if before.as_ref().map(|value| value.meta.revision) != expected_revision
            || expected_revision.is_some_and(|revision| grant.meta.revision != revision + 1)
            || (expected_revision.is_none() && grant.meta.revision != 1)
            || before.as_ref().is_some_and(|value| value.id != grant.id)
        {
            return Err(StoreError::Conflict(
                "AI autonomy grant revision changed".to_owned(),
            ));
        }
        let categories = serde_json::to_string(&grant.allowed_categories)
            .map_err(|error| StoreError::Serialization(error.to_string()))?;
        if before.is_some() {
            let result = sqlx::query("UPDATE ai_autonomy_grants SET session_id = ?, mode = ?, allowed_categories_json = ?, batch_limit = ?, step_up_verified_at = ?, last_used_at = ?, expires_at = ?, revoked_at = ?, updated_at = ?, deleted_at = ?, revision = ? WHERE id = ? AND revision = ? AND deleted_at IS NULL")
                .bind(grant.session_id.map(|id| id.to_string())).bind(encode(&grant.mode)?).bind(categories)
                .bind(i64::from(grant.batch_limit)).bind(grant.step_up_verified_at).bind(grant.last_used_at)
                .bind(grant.expires_at).bind(grant.revoked_at).bind(grant.meta.updated_at).bind(grant.meta.deleted_at)
                .bind(grant.meta.revision).bind(grant.id.to_string()).bind(expected_revision)
                .execute(&mut *tx).await.map_err(map_sqlx)?;
            if result.rows_affected() != 1 {
                return Err(StoreError::Conflict(
                    "AI autonomy grant revision changed".to_owned(),
                ));
            }
        } else {
            insert_autonomy_grant_tx(&mut tx, grant).await?;
        }
        write_audit(
            &mut tx,
            grant.lab_id,
            grant.project_id,
            EntityType::AiAutonomyGrant,
            grant.id,
            if before.is_some() {
                AuditAction::Update
            } else {
                AuditAction::Create
            },
            audit,
            before.as_ref().map(snapshot).transpose()?,
            Some(snapshot(grant)?),
        )
        .await?;
        tx.commit().await.map_err(map_sqlx)
    }

    async fn create_tool_run(&self, tool_run: &ToolRun, audit: &AuditContext) -> StoreResult<()> {
        validate_tool_run(tool_run)?;
        let mut tx = self.pool.begin().await.map_err(map_sqlx)?;
        ensure_tool_conversation(&mut tx, tool_run, true).await?;
        insert_tool_run_tx(&mut tx, tool_run, audit).await?;
        tx.commit().await.map_err(map_sqlx)
    }

    async fn get_tool_run(&self, id: Uuid) -> StoreResult<ToolRun> {
        let row = sqlx::query(&format!(
            "SELECT {TOOL_RUN_COLUMNS} FROM ai_tool_runs WHERE id = ? AND deleted_at IS NULL"
        ))
        .bind(id.to_string())
        .fetch_optional(&self.pool)
        .await
        .map_err(map_sqlx)?
        .ok_or(StoreError::NotFound {
            entity: "ai_tool_run",
            id,
        })?;
        tool_run_from_row(&row)
    }

    async fn create_approval(&self, approval: &Approval, audit: &AuditContext) -> StoreResult<()> {
        validate_approval(approval)?;
        let mut tx = self.pool.begin().await.map_err(map_sqlx)?;
        let tool_run = tool_run_in_tx(&mut tx, approval.tool_run_id).await?;
        ensure_tool_conversation(&mut tx, &tool_run, true).await?;
        if tool_run.status != ToolRunStatus::AwaitingApproval
            || approval.decision != ApprovalDecision::Pending
        {
            return Err(StoreError::Validation(
                "only an awaiting AI tool run can request approval".to_owned(),
            ));
        }
        insert_approval_tx(&mut tx, approval, &tool_run, audit).await?;
        tx.commit().await.map_err(map_sqlx)
    }

    async fn get_approval(&self, id: Uuid) -> StoreResult<Approval> {
        let row = sqlx::query(&format!(
            "SELECT {APPROVAL_COLUMNS} FROM ai_approvals WHERE id = ? AND deleted_at IS NULL"
        ))
        .bind(id.to_string())
        .fetch_optional(&self.pool)
        .await
        .map_err(map_sqlx)?
        .ok_or(StoreError::NotFound {
            entity: "ai_approval",
            id,
        })?;
        approval_from_row(&row)
    }

    async fn list_approval_records(
        &self,
        filter: &muriarc_core::AiApprovalFilter,
        page: Option<(Uuid, &[Uuid])>,
    ) -> StoreResult<Vec<(Approval, muriarc_core::AiApprovalOrigin)>> {
        if let Some((_, ids)) = page {
            if ids.len() > muriarc_core::MAX_AI_APPROVAL_READ_BATCH {
                return Err(StoreError::Validation("approval page too large".into()));
            }
            if ids.is_empty() {
                return Ok(Vec::new());
            }
        }
        let mut query = sqlx::QueryBuilder::<Sqlite>::new(
            "SELECT a.id, a.tool_run_id, a.requested_diff_json, a.decision, a.decided_by,
                    a.decided_at, a.reason, a.created_at, a.updated_at, a.deleted_at, a.revision,
                    t.lab_id, t.project_id, t.user_id, t.conversation_id, t.tool_name
             FROM ai_approvals a JOIN ai_tool_runs t ON t.id = a.tool_run_id WHERE t.lab_id = ",
        );
        query
            .push_bind(filter.lab_id.to_string())
            .push(" AND t.user_id = ")
            .push_bind(filter.user_id.to_string())
            .push(" AND a.deleted_at IS NULL AND t.deleted_at IS NULL");
        if let Some(project_id) = filter.project_id {
            query
                .push(" AND t.project_id = ")
                .push_bind(project_id.to_string());
        }
        if let Some(decision) = filter.decision {
            query
                .push(" AND a.decision = ")
                .push_bind(encode(&decision)?);
        }
        if let Some((conversation_id, ids)) = page {
            query
                .push(" AND t.conversation_id = ")
                .push_bind(conversation_id.to_string());
            query
                .push(" AND a.id IN (SELECT value FROM json_each(")
                .push_bind(sqlx::types::Json(ids))
                .push("))");
        }
        query.push(" ORDER BY a.created_at DESC, a.id");
        let rows = query
            .build()
            .fetch_all(&self.pool)
            .await
            .map_err(map_sqlx)?;
        rows.iter()
            .map(|row| {
                let approval = approval_from_row(row)?;
                let origin = muriarc_core::AiApprovalOrigin {
                    id: approval.tool_run_id,
                    lab_id: uuid(row.try_get("lab_id").map_err(map_sqlx)?)?,
                    user_id: uuid(row.try_get("user_id").map_err(map_sqlx)?)?,
                    project_id: optional_uuid(row.try_get("project_id").map_err(map_sqlx)?)?,
                    conversation_id: optional_uuid(
                        row.try_get("conversation_id").map_err(map_sqlx)?,
                    )?,
                    tool_name: row.try_get("tool_name").map_err(map_sqlx)?,
                };
                Ok((approval, origin))
            })
            .collect()
    }

    async fn finalize_ai_draft(
        &self,
        tool_run: &ToolRun,
        expected_tool_run_revision: i64,
        approval: &Approval,
        expected_approval_revision: i64,
        audit: &AuditContext,
    ) -> StoreResult<()> {
        let valid_resolution = matches!(
            (approval.decision, tool_run.status),
            (ApprovalDecision::Rejected, ToolRunStatus::Cancelled)
                | (ApprovalDecision::Approved, ToolRunStatus::Completed)
                | (ApprovalDecision::Approved, ToolRunStatus::Failed)
        );
        if !valid_resolution {
            return Err(StoreError::Validation(
                "invalid non-measurement AI draft resolution".to_owned(),
            ));
        }
        let mut tx = self.pool.begin().await.map_err(map_sqlx)?;
        update_resolution_tx(
            &mut tx,
            tool_run,
            expected_tool_run_revision,
            approval,
            expected_approval_revision,
            audit,
        )
        .await?;
        tx.commit().await.map_err(map_sqlx)
    }

    async fn apply_ai_management_draft(
        &self,
        application: &AiManagementApplication,
        tool: &ToolRun,
        expected_tool_revision: i64,
        approval: &Approval,
        expected_approval_revision: i64,
        audit: &AuditContext,
    ) -> StoreResult<()> {
        application.validate_for_apply(tool, approval, audit)?;
        let now = approval
            .decided_at
            .ok_or_else(|| StoreError::Validation("missing human decision time".to_owned()))?;
        let mut tx = self.pool.begin().await.map_err(map_sqlx)?;
        let before_approval = approval_in_tx(&mut tx, approval.id).await?;
        if before_approval.requested_diff.pointer("/draft/payload")
            != approval.requested_diff.pointer("/draft/payload")
            || before_approval.requested_diff.pointer("/draft/changes")
                != approval.requested_diff.pointer("/draft/changes")
        {
            return Err(StoreError::Conflict(
                "reviewed AI proposal changed".to_owned(),
            ));
        }
        // Resolve first inside the same transaction. A replay loses the revision
        // check here, and any domain conflict rolls this decision back as well.
        update_resolution_tx(
            &mut tx,
            tool,
            expected_tool_revision,
            approval,
            expected_approval_revision,
            audit,
        )
        .await?;
        let project: Option<i64> = sqlx::query_scalar(
            "SELECT revision FROM projects WHERE id = ? AND lab_id = ? AND status = ? AND name = ? AND deleted_at IS NULL",
        )
        .bind(application.project_id.to_string()).bind(application.lab_id.to_string())
        .bind(encode(&ProjectStatus::Active)?).bind(&application.project_name)
        .fetch_optional(&mut *tx).await.map_err(map_sqlx)?;
        if project != Some(application.expected_project_revision) {
            return Err(StoreError::Conflict(
                "project changed after review".to_owned(),
            ));
        }
        let mut references = application.referenced_animals().iter().collect::<Vec<_>>();
        references.sort_by_key(|animal| animal.id);
        for expected in references {
            let row = sqlx::query(
                "SELECT a.revision, a.current_status FROM animals a JOIN project_animal_assignments p ON p.animal_id = a.id AND p.lab_id = a.lab_id WHERE a.id = ? AND a.lab_id = ? AND p.project_id = ? AND a.display_id = ? AND a.deleted_at IS NULL AND p.deleted_at IS NULL",
            )
            .bind(expected.id.to_string()).bind(application.lab_id.to_string())
            .bind(application.project_id.to_string()).bind(&expected.display_id)
            .fetch_optional(&mut *tx).await.map_err(map_sqlx)?
            .ok_or_else(|| StoreError::Conflict("animal is no longer assigned to this project".to_owned()))?;
            let revision: i64 = row.try_get("revision").map_err(map_sqlx)?;
            let status: AnimalStatus =
                super::decode(row.try_get("current_status").map_err(map_sqlx)?)?;
            if revision != expected.revision
                || (matches!(
                    application.action,
                    AiManagementAction::CreateBreedingPair { .. }
                ) && status != AnimalStatus::Alive)
            {
                return Err(StoreError::Conflict(
                    "animal changed after review".to_owned(),
                ));
            }
        }
        let origin = Some(tool);
        match &application.action {
            AiManagementAction::RegisterAnimal { animal } => {
                super::registry_writes::register(&mut tx, animal, &[], audit, origin).await?;
                let assignment = ProjectAnimalAssignment::new(
                    application.lab_id,
                    application.project_id,
                    animal.id,
                    audit.actor.user_id,
                    None,
                    now,
                );
                super::registry_writes::assign(&mut tx, &[assignment], audit, origin).await?;
            }
            AiManagementAction::AnimalNote {
                event_id,
                animal,
                body,
            } => {
                let mut event = AnimalEvent::new(
                    application.lab_id,
                    animal.id,
                    AnimalEventKind::Note { body: body.clone() },
                    now,
                    now,
                );
                event.id = *event_id;
                event.project_id = Some(application.project_id);
                event.recorded_by = audit.actor.user_id;
                append_derived_animal_event_tx(&mut tx, &event, audit).await?;
            }
            AiManagementAction::CreateExperiment {
                experiment,
                template,
            } => {
                if let Some(version) = template {
                    let revision: Option<i64> = sqlx::query_scalar(
                        "SELECT revision FROM experiment_template_versions
                         WHERE id = ? AND lab_id = ? AND name = ? AND version = ?
                           AND status = 'published' AND deleted_at IS NULL",
                    )
                    .bind(version.id.to_string())
                    .bind(application.lab_id.to_string())
                    .bind(&version.name)
                    .bind(version.version)
                    .fetch_optional(&mut *tx)
                    .await
                    .map_err(map_sqlx)?;
                    if revision != Some(version.revision) {
                        return Err(StoreError::Conflict(
                            "published template changed after review".to_owned(),
                        ));
                    }
                }
                super::registry_writes::experiment(&mut tx, experiment, audit).await?;
            }
            AiManagementAction::CreateBreedingPair {
                pair,
                colony_name,
                colony_revision,
                ..
            } => {
                let revision: Option<i64> = sqlx::query_scalar(
                    "SELECT revision FROM colonies WHERE id = ? AND lab_id = ? AND name = ? AND deleted_at IS NULL",
                )
                .bind(pair.colony_id.to_string()).bind(application.lab_id.to_string()).bind(colony_name)
                .fetch_optional(&mut *tx).await.map_err(map_sqlx)?;
                if revision != Some(*colony_revision) {
                    return Err(StoreError::Conflict(
                        "colony changed after review".to_owned(),
                    ));
                }
                super::registry_writes::pair(&mut tx, pair, audit, origin).await?;
            }
        }
        // Registration and breeding already record provenance for each row.
        if matches!(
            application.action,
            AiManagementAction::CreateExperiment { .. } | AiManagementAction::AnimalNote { .. }
        ) {
            let (kind, id) = application.entity();
            let origin = Provenance::from_audit(
                application.lab_id,
                Some(application.project_id),
                kind,
                id,
                audit,
                now,
            )
            .with_ai_origin(origin);
            insert_provenance_tx(&mut tx, &origin).await?;
        }
        tx.commit().await.map_err(map_sqlx)
    }

    async fn apply_ai_measurement_draft(
        &self,
        measurement: &Measurement,
        expected_animal_revision: i64,
        tool_run: &ToolRun,
        expected_tool_run_revision: i64,
        approval: &Approval,
        expected_approval_revision: i64,
        audit: &AuditContext,
    ) -> StoreResult<()> {
        if approval.decision != ApprovalDecision::Approved
            || tool_run.status != ToolRunStatus::Completed
            || measurement.status != RecordStatus::Draft
            || measurement.signed_by.is_some()
            || measurement.signed_at.is_some()
            || tool_run.lab_id != measurement.lab_id
            || tool_run.project_id != Some(measurement.project_id)
        {
            return Err(StoreError::Validation(
                "invalid approved AI measurement draft".to_owned(),
            ));
        }
        let mut tx = self.pool.begin().await.map_err(map_sqlx)?;
        let actual_animal_revision: i64 = sqlx::query_scalar(
            "SELECT revision FROM animals WHERE id = ? AND lab_id = ? AND deleted_at IS NULL",
        )
        .bind(measurement.animal_id.to_string())
        .bind(measurement.lab_id.to_string())
        .fetch_optional(&mut *tx)
        .await
        .map_err(map_sqlx)?
        .ok_or(StoreError::NotFound {
            entity: "animal",
            id: measurement.animal_id,
        })?;
        if actual_animal_revision != expected_animal_revision {
            return Err(StoreError::Conflict(
                "animal revision changed after AI draft creation".to_owned(),
            ));
        }
        update_resolution_tx(
            &mut tx,
            tool_run,
            expected_tool_run_revision,
            approval,
            expected_approval_revision,
            audit,
        )
        .await?;
        insert_measurement_tx(&mut tx, measurement, audit, AuditAction::Create).await?;
        let mut provenance = Provenance::from_audit(
            measurement.lab_id,
            Some(measurement.project_id),
            EntityType::Measurement,
            measurement.id,
            audit,
            measurement.meta.created_at,
        );
        provenance.source = ProvenanceSource::Ai;
        provenance.tool_run_id = Some(tool_run.id);
        provenance.provider = tool_run.output.as_ref().and_then(|value| {
            value
                .pointer("/provider_id")
                .and_then(serde_json::Value::as_str)
                .map(str::to_owned)
        });
        provenance.model = tool_run.output.as_ref().and_then(|value| {
            value
                .pointer("/model")
                .and_then(serde_json::Value::as_str)
                .map(str::to_owned)
        });
        provenance.confidence = tool_run.output.as_ref().and_then(|value| {
            value
                .pointer("/confidence")
                .and_then(serde_json::Value::as_f64)
        });
        insert_provenance_tx(&mut tx, &provenance).await?;
        let mut event = AnimalEvent::new(
            measurement.lab_id,
            measurement.animal_id,
            AnimalEventKind::MeasurementRecorded {
                measurement_id: measurement.id,
            },
            measurement.measured_at,
            measurement.meta.created_at,
        );
        event.project_id = Some(measurement.project_id);
        event.recorded_by = audit.actor.user_id;
        append_derived_animal_event_tx(&mut tx, &event, audit).await?;
        tx.commit().await.map_err(map_sqlx)
    }

    async fn apply_ai_experiment_grouping_draft(
        &self,
        application: &AiExperimentGroupingApplication,
        tool_run: &ToolRun,
        expected_tool_run_revision: i64,
        approval: &Approval,
        expected_approval_revision: i64,
        audit: &AuditContext,
    ) -> StoreResult<Vec<Participation>> {
        application.validate_for_apply(tool_run, approval)?;
        let mut tx = self.pool.begin().await.map_err(map_sqlx)?;

        let project_locked = sqlx::query(
            "UPDATE projects SET updated_at = updated_at WHERE id = ? AND lab_id = ? AND status = ? AND revision = ? AND deleted_at IS NULL",
        )
        .bind(application.project_id.to_string())
        .bind(application.lab_id.to_string())
        .bind(encode(&ProjectStatus::Active)?)
        .bind(application.expected_project_revision)
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx)?;
        if project_locked.rows_affected() != 1 {
            return Err(StoreError::Conflict(
                "project changed after experiment grouping draft creation".to_owned(),
            ));
        }
        let experiment_locked = sqlx::query(
            "UPDATE experiments SET updated_at = updated_at WHERE id = ? AND lab_id = ? AND project_id = ? AND status IN (?, ?) AND revision = ? AND deleted_at IS NULL",
        )
        .bind(application.experiment_id.to_string())
        .bind(application.lab_id.to_string())
        .bind(application.project_id.to_string())
        .bind(encode(&ExperimentStatus::Draft)?)
        .bind(encode(&ExperimentStatus::Active)?)
        .bind(application.expected_experiment_revision)
        .execute(&mut *tx)
        .await
        .map_err(map_sqlx)?;
        if experiment_locked.rows_affected() != 1 {
            return Err(StoreError::Conflict(
                "experiment changed after grouping draft creation".to_owned(),
            ));
        }
        let grouped_animal_ids = application
            .participations
            .iter()
            .map(|participation| participation.animal_id)
            .collect::<BTreeSet<_>>();
        for expected in &application.expected_animal_revisions {
            let animal_locked = sqlx::query(
                "UPDATE animals SET updated_at = updated_at WHERE id = ? AND lab_id = ? AND revision = ? AND deleted_at IS NULL",
            )
            .bind(expected.animal_id.to_string())
            .bind(application.lab_id.to_string())
            .bind(expected.expected_revision)
            .execute(&mut *tx)
            .await
            .map_err(map_sqlx)?;
            if animal_locked.rows_affected() != 1 {
                return Err(StoreError::Conflict(
                    "animal revision changed after experiment grouping draft creation".to_owned(),
                ));
            }
            let assigned: i64 = sqlx::query_scalar(
                "SELECT COUNT(*) FROM project_animal_assignments WHERE project_id = ? AND animal_id = ? AND deleted_at IS NULL",
            )
            .bind(application.project_id.to_string())
            .bind(expected.animal_id.to_string())
            .fetch_one(&mut *tx)
            .await
            .map_err(map_sqlx)?;
            if assigned != 1 {
                return Err(StoreError::Conflict(
                    "animal is no longer assigned to the grouping project".to_owned(),
                ));
            }
            if grouped_animal_ids.contains(&expected.animal_id) {
                let enrolled: i64 = sqlx::query_scalar(
                    "SELECT COUNT(*) FROM experiment_participations WHERE experiment_id = ? AND animal_id = ? AND deleted_at IS NULL",
                )
                .bind(application.experiment_id.to_string())
                .bind(expected.animal_id.to_string())
                .fetch_one(&mut *tx)
                .await
                .map_err(map_sqlx)?;
                if enrolled != 0 {
                    return Err(StoreError::Conflict(
                        "animal already participates in the grouping experiment".to_owned(),
                    ));
                }
            }
        }
        if !application.expected_latest_weights.is_empty() {
            let mut query = sqlx::QueryBuilder::<Sqlite>::new(
                "SELECT animal_id, measurement_id, revision FROM (SELECT m.animal_id, m.id AS measurement_id, m.revision, ROW_NUMBER() OVER (PARTITION BY m.animal_id ORDER BY m.measured_at DESC, m.id DESC) AS row_number FROM measurements m WHERE m.deleted_at IS NULL AND m.value_number IS NOT NULL AND lower(m.measurement_key) IN ('weight', 'body_weight') AND m.project_id = ",
            );
            query
                .push_bind(application.project_id.to_string())
                .push(" AND m.animal_id IN (");
            {
                let mut separated = query.separated(", ");
                for expected in &application.expected_latest_weights {
                    separated.push_bind(expected.animal_id.to_string());
                }
                separated.push_unseparated(") ) ranked WHERE row_number = 1");
            }
            let actual = query
                .build()
                .fetch_all(&mut *tx)
                .await
                .map_err(map_sqlx)?
                .into_iter()
                .map(|row| {
                    Ok((
                        uuid(row.try_get("animal_id").map_err(map_sqlx)?)?,
                        (
                            uuid(row.try_get("measurement_id").map_err(map_sqlx)?)?,
                            row.try_get::<i64, _>("revision").map_err(map_sqlx)?,
                        ),
                    ))
                })
                .collect::<StoreResult<BTreeMap<_, _>>>()?;
            let expected = application
                .expected_latest_weights
                .iter()
                .filter_map(|value| {
                    value
                        .measurement_id
                        .zip(value.expected_revision)
                        .map(|snapshot| (value.animal_id, snapshot))
                })
                .collect::<BTreeMap<_, _>>();
            if actual != expected {
                return Err(StoreError::Conflict(
                    "latest weight changed after experiment grouping draft creation".to_owned(),
                ));
            }
        }

        update_resolution_tx(
            &mut tx,
            tool_run,
            expected_tool_run_revision,
            approval,
            expected_approval_revision,
            audit,
        )
        .await?;

        for cohort in &application.cohorts {
            sqlx::query(
                "INSERT INTO cohorts (id, experiment_id, name, description, created_at, updated_at, deleted_at, revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(cohort.id.to_string())
            .bind(cohort.experiment_id.to_string())
            .bind(&cohort.name)
            .bind(&cohort.description)
            .bind(cohort.meta.created_at)
            .bind(cohort.meta.updated_at)
            .bind(cohort.meta.deleted_at)
            .bind(cohort.meta.revision)
            .execute(&mut *tx)
            .await
            .map_err(map_sqlx)?;
            write_audit(
                &mut tx,
                application.lab_id,
                Some(application.project_id),
                EntityType::Cohort,
                cohort.id,
                AuditAction::Create,
                audit,
                None,
                Some(snapshot(cohort)?),
            )
            .await?;
            insert_provenance_tx(
                &mut tx,
                &application.provenance_for(
                    EntityType::Cohort,
                    cohort.id,
                    tool_run,
                    audit,
                    cohort.meta.created_at,
                ),
            )
            .await?;
        }

        let mut applied = Vec::with_capacity(application.participations.len());
        for proposed in &application.participations {
            let participation = insert_participation_with_snapshot(&mut tx, proposed).await?;
            write_audit(
                &mut tx,
                application.lab_id,
                Some(application.project_id),
                EntityType::Participation,
                participation.id,
                AuditAction::Create,
                audit,
                None,
                Some(snapshot(&participation)?),
            )
            .await?;
            insert_provenance_tx(
                &mut tx,
                &application.provenance_for(
                    EntityType::Participation,
                    participation.id,
                    tool_run,
                    audit,
                    participation.meta.created_at,
                ),
            )
            .await?;
            let mut event = AnimalEvent::new(
                application.lab_id,
                participation.animal_id,
                AnimalEventKind::ExperimentEnrolled {
                    participation_id: participation.id,
                },
                participation.enrolled_at,
                participation.meta.created_at,
            );
            event.project_id = Some(application.project_id);
            event.recorded_by = audit.actor.user_id;
            append_derived_animal_event_tx(&mut tx, &event, audit).await?;
            applied.push(participation);
        }
        tx.commit().await.map_err(map_sqlx)?;
        Ok(applied)
    }
}
