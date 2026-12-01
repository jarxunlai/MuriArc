//! Model-visible projections for verified data workflows. Callers retain responsibility for
//! reading the pending object and authorizing the Job, project, owner and conversation.
use chrono::{DateTime, Duration, Utc};
use muriarc_core::{EntityType, Job, JobStatus};
use muriarc_data::{
    AiSourceImportValidationError, AnimalImportPreviewResponse, ArtifactKind, ArtifactMetadata,
    DataError,
};
use serde_json::{Value, json};
use uuid::Uuid;

use crate::data_tools::rejected;
use crate::{
    AiExportArtifactView, Citation, DomainToolOutput, DraftKind, FieldChange,
    ImportCommitDraftPayload, ImportDraftPreviewSummary, ProposalActor, ToolExecutionError,
    ToolName, WriteDraft,
};

const IMPORT_PREVIEW_TTL: Duration = Duration::hours(24);

pub fn ensure_pending_and_fresh(job: &Job, now: DateTime<Utc>) -> Result<(), ToolExecutionError> {
    if job.status != JobStatus::AwaitingConfirmation || job.cancellation_requested {
        return Err(rejected("import_not_awaiting_confirmation"));
    }
    if job.meta.created_at > now || now >= job.meta.created_at + IMPORT_PREVIEW_TTL {
        return Err(rejected("import_preview_expired"));
    }
    Ok(())
}

/// Never serialize the pending object wholesale: expose only the model-facing fields.
pub fn import_preview(job: &Job, response: AnimalImportPreviewResponse) -> (String, Value) {
    let preview_hash = response.preview_hash;
    let issue_count = response.issues.len();
    let preview_row_count = response.preview_rows.len();
    let issues = response
        .issues
        .into_iter()
        .take(ImportDraftPreviewSummary::MAX_PREVIEW_ISSUES)
        .collect::<Vec<_>>();
    (
        preview_hash.clone(),
        json!({
            "job_id": job.id,
            "job_revision": job.meta.revision,
            "project_id": job.project_id,
            "import_kind": response.import_kind,
            "experiment_id": response.experiment_id,
            "file_name": response.file_name,
            "sheet_name": response.sheet_name,
            "headers": response.headers,
            "mapping": response.mapping,
            "preview_hash": preview_hash,
            "total_rows": response.total_rows,
            "accepted_rows": response.accepted_rows,
            "preview_rows": response.preview_rows,
            "preview_rows_truncated": response.accepted_rows > preview_row_count,
            "can_confirm": response.can_confirm,
            "issue_count": issue_count,
            "issues": issues,
            "issues_truncated": issue_count > ImportDraftPreviewSummary::MAX_PREVIEW_ISSUES,
            "expires_at": job.meta.created_at + IMPORT_PREVIEW_TTL,
        }),
    )
}

pub fn import_commit_draft(
    job: &Job,
    (preview_hash, preview): (String, Value),
    requested_hash: &str,
    user_id: Uuid,
    tool_run_id: Uuid,
) -> Result<DomainToolOutput, ToolExecutionError> {
    if !preview_hash.eq_ignore_ascii_case(requested_hash.trim()) {
        return Err(rejected("import_preview_hash_conflict"));
    }
    if preview.get("can_confirm").and_then(Value::as_bool) != Some(true) {
        return Err(rejected("import_preview_blocked"));
    }
    let preview_summary = ImportDraftPreviewSummary::from_public_preview(&preview)?;
    if Some(preview_summary.project_id) != job.project_id {
        return Err(rejected("invalid_import_preview"));
    }

    let now = Utc::now();
    let expires_at = job.meta.created_at + IMPORT_PREVIEW_TTL;
    let payload = ImportCommitDraftPayload {
        operation: ImportCommitDraftPayload::OPERATION.to_owned(),
        job_id: job.id,
        preview_hash: preview_hash.clone(),
        expected_revision: job.meta.revision,
        preview: preview_summary,
    };
    let draft = WriteDraft::new(
        DraftKind::BulkImport,
        ToolName::ImportCommitDraft,
        ProposalActor::Ai {
            user_id,
            tool_run_id,
        },
        job.project_id,
        vec![FieldChange {
            path: format!("/data/imports/{}", job.id),
            before: Some(json!({
                "status": "awaiting_confirmation",
                "revision": job.meta.revision,
                "preview_hash": preview_hash,
            })),
            after: Some(json!({"status": "completed"})),
        }],
        serde_json::to_value(payload).map_err(|_| rejected("invalid_import_binding"))?,
        now,
        expires_at,
    )
    .map_err(|_| rejected("invalid_import_draft"))?;
    Ok(DomainToolOutput::write_draft(
        draft,
        vec![Citation::new(
            EntityType::Job,
            job.id,
            Some(job.meta.revision),
        )],
    ))
}

pub fn source_validation_error(error: AiSourceImportValidationError) -> ToolExecutionError {
    match error {
        AiSourceImportValidationError::SourceUnavailable
        | AiSourceImportValidationError::ScopeMismatch => {
            rejected("source_import_source_unavailable")
        }
        AiSourceImportValidationError::InvalidAttachment => {
            rejected("source_import_invalid_material")
        }
        AiSourceImportValidationError::UnsupportedFile => rejected("source_import_invalid_file"),
    }
}

/// A source import also persists a Job failure. Neither channel gets raw storage detail.
pub fn source_import_failure(error: &DataError) -> (&'static str, ToolExecutionError) {
    let code = match error {
        DataError::InvalidFileName
        | DataError::EmptyUpload
        | DataError::UnsupportedUpload(_)
        | DataError::UploadTooLarge(_)
        | DataError::Import(_)
        | DataError::Directory(_)
        | DataError::ChecksumMismatch(_)
        | DataError::CorruptState(_) => "source_import_invalid_file",
        DataError::NotFound
        | DataError::ScopeMismatch
        | DataError::PreviewHasErrors
        | DataError::Plan(_)
        | DataError::Conflict(_) => "source_import_conflict",
        DataError::ArtifactTooLarge(_)
        | DataError::Attachment(_)
        | DataError::Store(_)
        | DataError::Snapshot(_)
        | DataError::Json(_)
        | DataError::Io(_) => return ("storage_error", ToolExecutionError::Unavailable),
    };
    (code, rejected(code))
}

pub fn export_output(
    project_id: Uuid,
    project_revision: i64,
    job: &Job,
    artifact: ArtifactMetadata,
) -> Result<DomainToolOutput, ToolExecutionError> {
    if artifact.job_id != job.id
        || artifact.kind != ArtifactKind::Export
        || job.project_id != Some(project_id)
        || job.status != JobStatus::Completed
    {
        return Err(ToolExecutionError::Unavailable);
    }
    // Keep model-visible output transport-neutral. The human UI can resolve the
    // ordinary artifact download action from the stable job identifier.
    Ok(DomainToolOutput::read(
        json!({
            "job_id": job.id,
            "project_id": project_id,
            "status": job.status,
            "artifact": AiExportArtifactView {
                kind: "export".to_owned(),
                file_name: artifact.file_name,
                media_type: artifact.media_type,
                size_bytes: artifact.size_bytes,
                created_at: artifact.created_at,
            },
        }),
        vec![
            Citation::new(EntityType::Project, project_id, Some(project_revision)),
            Citation::new(EntityType::Job, job.id, Some(job.meta.revision)),
        ],
    ))
}

/// Ordinary Job reads/confirmation deliberately have different errors than source intake.
pub fn job_data_error(error: DataError) -> ToolExecutionError {
    match error {
        DataError::NotFound | DataError::ScopeMismatch => rejected("import_job_not_found"),
        DataError::Conflict(_) | DataError::Store(muriarc_core::StoreError::Conflict(_)) => {
            rejected("import_conflict")
        }
        DataError::Store(muriarc_core::StoreError::NotFound { .. }) => {
            rejected("import_job_not_found")
        }
        DataError::PreviewHasErrors | DataError::Plan(_) => rejected("import_preview_blocked"),
        _ => ToolExecutionError::Unavailable,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use muriarc_core::{JobKind, RecordMeta};

    fn import_job() -> Job {
        Job {
            id: Uuid::new_v4(),
            lab_id: Uuid::new_v4(),
            created_by: Uuid::new_v4(),
            project_id: Some(Uuid::new_v4()),
            kind: JobKind::Import,
            status: JobStatus::AwaitingConfirmation,
            idempotency_key: "private-key".into(),
            progress_current: 2,
            progress_total: Some(3),
            result: Some(json!({"private_binding": 7})),
            error_report: None,
            cancellation_requested: false,
            meta: RecordMeta::new(Utc::now()),
        }
    }

    fn response(job: &Job, issues: usize) -> AnimalImportPreviewResponse {
        serde_json::from_value(json!({
            "jobId": job.id, "importKind": "measurement", "experimentId": Uuid::new_v4(),
            "fileName": "measurements.csv", "sheetName": "Sheet1", "headers": ["weight"],
            "mapping": {"columns": {}}, "previewHash": "a".repeat(64),
            "totalRows": 0, "acceptedRows": 0, "previewRows": [], "canConfirm": true,
            "issues": vec![json!({"row": null, "field": null, "severity": "warning", "code": "warn", "message": "example"}); issues],
        })).unwrap()
    }

    #[test]
    fn freshness_is_utc_half_open_and_cancellation_takes_precedence() {
        let mut job = import_job();
        let start = job.meta.created_at;
        for (now, expected) in [
            (
                start - Duration::seconds(1),
                Err(rejected("import_preview_expired")),
            ),
            (start, Ok(())),
            (
                start + Duration::hours(24) - Duration::nanoseconds(1),
                Ok(()),
            ),
            (
                start + Duration::hours(24),
                Err(rejected("import_preview_expired")),
            ),
        ] {
            assert_eq!(ensure_pending_and_fresh(&job, now), expected);
        }
        job.cancellation_requested = true;
        assert_eq!(
            ensure_pending_and_fresh(&job, start + Duration::hours(25)),
            Err(rejected("import_not_awaiting_confirmation"))
        );
    }

    #[test]
    fn visible_preview_has_exact_keys_and_bounded_issues() {
        let job = import_job();
        let mut input = response(&job, 51);
        input.accepted_rows = 34;
        let (_, data) = import_preview(&job, input);
        let keys: std::collections::BTreeSet<_> = data
            .as_object()
            .unwrap()
            .keys()
            .map(String::as_str)
            .collect();
        assert_eq!(
            keys,
            [
                "job_id",
                "job_revision",
                "project_id",
                "import_kind",
                "experiment_id",
                "file_name",
                "sheet_name",
                "headers",
                "mapping",
                "preview_hash",
                "total_rows",
                "accepted_rows",
                "preview_rows",
                "preview_rows_truncated",
                "can_confirm",
                "issue_count",
                "issues",
                "issues_truncated",
                "expires_at"
            ]
            .into_iter()
            .collect()
        );
        assert_eq!(
            data["expires_at"],
            json!(job.meta.created_at + Duration::hours(24))
        );
        assert_eq!(data["issues"].as_array().unwrap().len(), 50);
        assert_eq!(data["issue_count"], 51);
        assert_eq!(data["issues_truncated"], true);
        assert_eq!(data["preview_rows_truncated"], true);
    }

    #[test]
    fn draft_binds_displayed_preview_and_uses_job_not_request_time_for_expiry() {
        let job = import_job();
        let preview = import_preview(&job, response(&job, 0));
        let tool_run = Uuid::new_v4();
        assert_eq!(
            import_commit_draft(
                &job,
                preview.clone(),
                &"f".repeat(64),
                job.created_by,
                tool_run
            ),
            Err(rejected("import_preview_hash_conflict"))
        );
        let DomainToolOutput::WriteDraft { draft, citations } =
            import_commit_draft(&job, preview, &"A".repeat(64), job.created_by, tool_run).unwrap()
        else {
            panic!("expected a draft")
        };
        assert_eq!(
            draft.expires_at(),
            job.meta.created_at + Duration::hours(24)
        );
        assert_eq!(draft.payload()["job_id"], json!(job.id));
        assert_eq!(draft.payload()["expected_revision"], job.meta.revision);
        assert_eq!(draft.project_id(), job.project_id);
        assert_eq!(
            citations,
            [Citation::new(
                EntityType::Job,
                job.id,
                Some(job.meta.revision)
            )]
        );
    }

    #[test]
    fn export_omits_private_storage_metadata_and_rejects_another_job() {
        let mut job = import_job();
        job.kind = JobKind::Export;
        job.status = JobStatus::Completed;
        let project = job.project_id.unwrap();
        let artifact = ArtifactMetadata {
            schema_version: 1,
            job_id: job.id,
            kind: ArtifactKind::Export,
            file_name: "animals.csv".into(),
            media_type: "text/csv".into(),
            size_bytes: 17,
            sha256: "private".into(),
            created_at: job.meta.created_at,
        };
        let DomainToolOutput::Read { data, .. } =
            export_output(project, 2, &job, artifact.clone()).unwrap()
        else {
            panic!("expected a read")
        };
        assert_eq!(
            data,
            json!({
                "job_id": job.id, "project_id": project, "status": "completed",
                "artifact": {"kind": "export", "file_name":"animals.csv", "media_type":"text/csv",
                "size_bytes":17, "created_at":job.meta.created_at}
            })
        );
        job.id = Uuid::new_v4();
        assert_eq!(
            export_output(project, 2, &job, artifact),
            Err(ToolExecutionError::Unavailable)
        );
    }

    #[test]
    fn source_and_job_errors_keep_distinct_codes_without_private_strings() {
        assert_eq!(
            source_import_failure(&DataError::InvalidFileName),
            (
                "source_import_invalid_file",
                rejected("source_import_invalid_file")
            )
        );
        assert_eq!(
            source_import_failure(&DataError::ScopeMismatch),
            ("source_import_conflict", rejected("source_import_conflict"))
        );
        assert_eq!(
            source_import_failure(&DataError::Attachment("private".into())),
            ("storage_error", ToolExecutionError::Unavailable)
        );
        assert_eq!(
            source_validation_error(AiSourceImportValidationError::ScopeMismatch),
            rejected("source_import_source_unavailable")
        );
        assert_eq!(
            job_data_error(DataError::ScopeMismatch),
            rejected("import_job_not_found")
        );
    }
}
