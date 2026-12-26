//! Shared end-to-end domain contract. No remote provider or credential is used.
use std::sync::Arc;

use chrono::{Duration, Utc};
use muriarc_ai::{
    AccessGrant, AiExecutionContext, AiWorkflowError, AiWorkflowService, ApprovalDecision,
    ApprovalRequirement, AssistantConversationStartRequest, AssistantTurnRequest,
    CompletionResponse, DraftDecisionRequest, DraftStatus, ManagementAccess, MockProvider,
    ProviderToolCall, ScopeSet, ToolName, ToolScope, WriteDraftSummary,
};
use muriarc_application::{
    CreateAlleleCommand, CreateBreedingLineCommand, CreateColonyCommand, CreateGeneLocusCommand,
    CreateGenotypeComponentInput, CreateGenotypeDefinitionCommand, create_allele,
    create_breeding_line, create_colony, create_gene_locus, create_genotype_definition,
};
use muriarc_core::*;
use muriarc_store_sqlite::SqliteStore;
use serde_json::{Value, json};
use uuid::Uuid;

#[tokio::test]
async fn sqlite_management_drafts() {
    let store = Arc::new(SqliteStore::in_memory().await.unwrap());
    store.migrate().await.unwrap();
    contract(store).await;
}

#[cfg(feature = "postgres")]
#[tokio::test]
async fn postgres_management_drafts() {
    let Some(url) = muriarc_core::test_database::postgres_test_url() else {
        return;
    };
    let store = Arc::new(
        muriarc_store_postgres::PostgresStore::connect(&url)
            .await
            .unwrap(),
    );
    store.migrate().await.unwrap();
    contract(store).await;
}

struct Fixture {
    workflow: AiWorkflowService,
    context: AiExecutionContext,
    audit: AuditContext,
    model: AiModelProfileBinding,
    conversation: Uuid,
    project: Uuid,
}

impl Fixture {
    async fn new<S: MuriArcStore + AiModelProfileStore + 'static>(store: Arc<S>) -> Self {
        let now = portable_storage_timestamp(Utc::now());
        let bootstrap = AuditContext::system(WriteSource::Migration);
        let lab = Lab::new("Review lab", now).unwrap();
        store.create_lab(&lab, &bootstrap).await.unwrap();
        let project = Project::new(lab.id, "Review project", now).unwrap();
        store.create_project(&project, &bootstrap).await.unwrap();
        let user = User::new(
            lab.id,
            format!("{}@example.test", Uuid::new_v4()),
            "Reviewer",
            now,
        )
        .unwrap();
        store.create_user(&user, &bootstrap).await.unwrap();
        let profile = AiModelProfile {
            id: Uuid::new_v4(),
            lab_id: lab.id,
            user_id: user.id,
            name: "Synthetic model".to_owned(),
            current_version: 1,
            archived_at: None,
            meta: RecordMeta::new(now),
        };
        let version = AiModelProfileVersion {
            profile_id: profile.id,
            version: 1,
            protocol: AiProviderProtocol::OpenaiChatCompletions,
            transport: AiProviderTransport::OpenAiCompatible,
            base_url: "https://provider.example.test/v1".into(),
            normalized_base_url: "https://provider.example.test/v1".into(),
            model_id: "mock".into(),
            supports_vision: false,
            context_window_tokens: 16384,
            max_input_tokens: 8192,
            max_output_tokens: 2048,
            history_token_budget: 4096,
            history_turns: 20,
            temperature: 0.0,
            timeout_ms: 30000,
            created_at: now,
        };
        store
            .create_ai_model_profile(&profile, &version, &bootstrap)
            .await
            .unwrap();
        let model = AiModelProfileBinding {
            profile_id: profile.id,
            profile_version: 1,
        };
        let audit = AuditContext {
            actor: Actor::human(user.id, "Reviewer"),
            source: WriteSource::Web,
            request_id: Some(Uuid::new_v4().to_string()),
            reason: Some("Review".into()),
        };
        let context = AiExecutionContext::new(
            lab.id,
            user.id,
            "Reviewer",
            "synthetic",
            [project.id],
            [],
            true,
            AccessGrant::local_user(ScopeSet::new([ToolScope::Read, ToolScope::WriteDraft])),
        )
        .with_management_access([(
            project.id,
            ManagementAccess {
                register_animals: true,
                annotate_animals: true,
                design_experiments: true,
                manage_breeding: true,
            },
        )]);
        let workflow =
            AiWorkflowService::new(store.clone(), store.clone()).with_model_profiles(store);
        let conversation = workflow
            .start_conversation(
                &context,
                model,
                AssistantConversationStartRequest {
                    project_id: Some(project.id),
                    title: Some("Review".into()),
                    requested_mode: AiAutonomyMode::Ask,
                },
                false,
                &audit,
            )
            .await
            .unwrap()
            .conversation
            .id;
        Self {
            workflow,
            context,
            audit,
            model,
            conversation,
            project: project.id,
        }
    }

    async fn invoke(
        &self,
        tool: ToolName,
        mut args: Value,
    ) -> Result<muriarc_ai::AssistantTurnResponse, AiWorkflowError> {
        args["project_id"] = json!(self.project);
        let provider = MockProvider::new(
            "synthetic",
            "mock",
            [
                Ok(CompletionResponse {
                    id: None,
                    model: None,
                    content: None,
                    usage: None,
                    tool_calls: vec![ProviderToolCall {
                        id: "call_1".into(),
                        name: tool.as_str().to_owned(),
                        arguments: args,
                    }],
                    finish_reason: Some("tool_calls".into()),
                }),
                Ok(CompletionResponse {
                    id: None,
                    model: None,
                    content: Some("Awaiting human review".into()),
                    usage: None,
                    tool_calls: vec![],
                    finish_reason: Some("stop".into()),
                }),
            ],
        );
        let response = self
            .workflow
            .run_turn(
                provider.clone(),
                None,
                &self.context,
                self.model,
                AssistantTurnRequest {
                    conversation_id: self.conversation,
                    project_id: Some(self.project),
                    message: "Prepare a draft for review".into(),
                    source_refs: vec![],
                    image_ids: vec![],
                    vision_model_profile_id: None,
                },
            )
            .await;
        let requests = provider.requests().unwrap();
        assert!(requests[0].tools.iter().any(|t| t.name == tool.as_str()));
        assert!(!requests[0].tools.iter().any(|t| t.name == "mutation_draft"));
        response
    }

    async fn draft(&self, tool: ToolName, args: Value) -> WriteDraftSummary {
        let response = self.invoke(tool, args).await.unwrap();
        assert_eq!(response.drafts.len(), 1);
        let draft = response.drafts.into_iter().next().unwrap();
        assert_eq!(draft.tool, Some(tool));
        assert_eq!(draft.status, DraftStatus::PendingApproval);
        assert_eq!(draft.applied_entity_id, None);
        draft
    }

    async fn approve(&self, draft: &WriteDraftSummary) -> Result<Uuid, AiWorkflowError> {
        let result = self
            .workflow
            .decide_draft(&self.context, draft.id, signature(), &self.audit)
            .await?;
        assert_eq!(result.draft.status, DraftStatus::Applied);
        Ok(result.draft.applied_entity_id.unwrap())
    }
}

async fn review_grouping<S: MuriArcStore + AiModelProfileStore + 'static>(store: Arc<S>) {
    let f = Fixture::new(store.clone()).await;
    let design = f
        .draft(
            ToolName::ExperimentDraft,
            json!({"name":"Study A", "description":"Review synthetic records"}),
        )
        .await;
    let experiment = f.approve(&design).await.unwrap();
    let mut animals = Vec::new();
    for code in ["QA-001", "QA-002"] {
        let row = f
            .draft(
                ToolName::AnimalRegistrationDraft,
                json!({"display_id": code, "sex":"unknown"}),
            )
            .await;
        animals.push(f.approve(&row).await.unwrap());
    }
    let args = json!({"experiment_id":experiment, "seed":u64::MAX,
        "cohort_names":["A","B"], "stratify_by":["sex"]});
    let plan = f
        .draft(ToolName::ExperimentGroupingDraft, args.clone())
        .await;
    assert_eq!(plan.requirement, ApprovalRequirement::ResearcherSignature);
    assert!(store.list_cohorts(experiment).await.unwrap().is_empty());
    let summary = plan
        .changes
        .iter()
        .filter(|change| change.path.starts_with("/cohorts/"))
        .map(|change| change.after.as_ref().unwrap())
        .collect::<Vec<_>>();
    assert_eq!(summary.len(), 2);
    for row in &summary {
        assert_eq!(row["animals"].as_array().unwrap().len(), 1);
    }
    for code in ["QA-001", "QA-002"] {
        assert!(
            summary
                .iter()
                .any(|row| row["animals"][0]["display_id"] == code)
        );
    }
    assert!(
        plan.changes
            .iter()
            .any(|field| field.path == "/seed" && field.after == Some(json!(u64::MAX.to_string())))
    );
    let revoked = f.context.clone().with_management_access([]);
    assert!(matches!(
        f.workflow
            .decide_draft(&revoked, plan.id, signature(), &f.audit)
            .await,
        Err(AiWorkflowError::Forbidden)
    ));
    assert!(store.list_cohorts(experiment).await.unwrap().is_empty());
    assert_eq!(f.approve(&plan).await.unwrap(), experiment);
    assert!(f.approve(&plan).await.is_err());
    let cohorts = store.list_cohorts(experiment).await.unwrap();
    assert_eq!(cohorts.len(), 2);
    let participants = store
        .list_participations(&ParticipationFilter {
            project_id: f.project,
            experiment_id: Some(experiment),
            animal_id: None,
            cohort_id: None,
        })
        .await
        .unwrap();
    assert_eq!(participants.len(), 2);
    for row in summary {
        let cohort = cohorts.iter().find(|c| row["id"] == json!(c.id)).unwrap();
        let enrolled = participants
            .iter()
            .find(|r| r.cohort_id == Some(cohort.id))
            .unwrap();
        assert_eq!(row["animals"][0]["id"], json!(enrolled.animal_id));
        assert!(animals.contains(&enrolled.animal_id));
    }
    assert!(matches!(
        f.invoke(ToolName::ExperimentGroupingDraft, args).await,
        Err(AiWorkflowError::Assistant(muriarc_ai::AssistantError::ToolExecution {
            tool: ToolName::ExperimentGroupingDraft,
            source: muriarc_ai::ToolExecutionError::Rejected { code }
        })) if code == "grouping_candidates_empty"
    ));
}

fn signature() -> DraftDecisionRequest {
    DraftDecisionRequest {
        decision: ApprovalDecision::Approve,
        expected_revision: 1,
        step_up_verified: false,
        statement: Some("Checked synthetic inputs".into()),
    }
}

async fn contract<S: MuriArcStore + AiModelProfileStore + 'static>(store: Arc<S>) {
    review_grouping(store.clone()).await;
    let f = Fixture::new(store.clone()).await;
    let lab_id = f.context.lab_id;
    let scope = Some(f.project);
    let first = f
        .draft(
            ToolName::AnimalRegistrationDraft,
            json!({"display_id":" F-01 ","sex":"female","strain":"S"}),
        )
        .await;
    let animals = AnimalFilter {
        lab_id,
        project_id: scope,
        ..Default::default()
    };
    assert!(store.list_animals(&animals).await.unwrap().is_empty());
    let revoked = f.context.clone().with_management_access([]);
    assert!(matches!(
        f.workflow
            .decide_draft(&revoked, first.id, signature(), &f.audit)
            .await,
        Err(AiWorkflowError::Forbidden)
    ));
    let female = f.approve(&first).await.unwrap();
    assert!(f.approve(&first).await.is_err());
    assert_eq!(
        store
            .get_scoped_animal(lab_id, scope, female)
            .await
            .unwrap()
            .display_id,
        "F-01"
    );
    assert_eq!(store.list_animals(&animals).await.unwrap().len(), 1);
    assert_eq!(store.list_animal_events(female).await.unwrap().len(), 1);
    let pending = f
        .draft(
            ToolName::AnimalNoteDraft,
            json!({"animal_id":female,"body":"Project note"}),
        )
        .await;
    let stale = f
        .draft(
            ToolName::AnimalNoteDraft,
            json!({"animal_id":female,"body":"Stale note"}),
        )
        .await;
    let event = f.approve(&pending).await.unwrap();
    assert!(matches!(
        f.approve(&stale).await,
        Err(AiWorkflowError::Store(StoreError::Conflict(_)))
    ));
    assert_eq!(
        f.workflow
            .get_draft(&f.context, stale.id)
            .await
            .unwrap()
            .status,
        DraftStatus::PendingApproval
    );
    assert_eq!(store.list_animal_events(female).await.unwrap().len(), 2);
    let rejected = f
        .workflow
        .decide_draft(
            &f.context,
            stale.id,
            DraftDecisionRequest {
                decision: ApprovalDecision::Reject,
                statement: None,
                ..signature()
            },
            &f.audit,
        )
        .await
        .unwrap();
    assert_eq!(rejected.draft.status, DraftStatus::Rejected);
    assert_eq!(store.list_animal_events(female).await.unwrap().len(), 2);

    let design = f
        .draft(
            ToolName::ExperimentDraft,
            json!({"name":" Study ","description":"Follow-up schedule"}),
        )
        .await;
    assert_eq!(design.requirement, ApprovalRequirement::ResearcherSignature);
    assert!(
        f.workflow
            .decide_draft(
                &f.context,
                design.id,
                DraftDecisionRequest {
                    statement: None,
                    ..signature()
                },
                &f.audit
            )
            .await
            .is_err()
    );
    let experiment = f.approve(&design).await.unwrap();
    let saved = store.get_experiment(experiment).await.unwrap();
    assert_eq!(
        (saved.name.as_str(), saved.status, saved.project_id),
        ("Study", ExperimentStatus::Draft, f.project)
    );

    assert!(saved.template_version_id.is_none());
    let now = portable_storage_timestamp(Utc::now());
    let mut template =
        ExperimentTemplateVersion::draft(lab_id, "template-for-draft", 3, "Weekly data", now)
            .unwrap();
    template.fields.push(TemplateField {
        key: "weight".into(),
        label: "Weight".into(),
        value_type: FieldValueType::Number,
        unit: Some("g".into()),
        required: false,
        categories: vec![],
        minimum: None,
        maximum: None,
        display_order: 0,
        ai_writable: false,
    });
    store
        .create_template_version(&template, &f.audit)
        .await
        .unwrap();
    let with_template = json!({
        "name":"With a published template","description":"Review only",
        "template_version_id":template.id
    });
    let unpublished = f
        .invoke(ToolName::ExperimentDraft, with_template.clone())
        .await;
    assert!(unpublished.is_err() || unpublished.unwrap().drafts.is_empty());
    let published = store
        .publish_template_version(
            template.id,
            template.meta.revision,
            f.context.user_id,
            now,
            &f.audit,
        )
        .await
        .unwrap();
    let catalog = f
        .invoke(
            ToolName::ExperimentTemplateCatalog,
            json!({"query":"weekly"}),
        )
        .await
        .unwrap();
    assert!(catalog.drafts.is_empty());
    assert!(catalog.citations.iter().any(|row| row.entity_type
        == EntityType::ExperimentTemplateVersion
        && row.entity_id == published.id
        && row.revision == Some(published.meta.revision)));
    let design = f.draft(ToolName::ExperimentDraft, with_template).await;
    assert!(design.changes.iter().any(|field| {
        field.path == "/template"
            && field
                .after
                .as_ref()
                .is_some_and(|v| v["id"] == json!(template.id) && v["version"] == 3)
    }));
    let linked = f.approve(&design).await.unwrap();
    assert_eq!(
        store
            .get_experiment(linked)
            .await
            .unwrap()
            .template_version_id,
        Some(template.id)
    );

    let male = f
        .approve(
            &f.draft(
                ToolName::AnimalRegistrationDraft,
                json!({"display_id":"M-01","sex":"male"}),
            )
            .await,
        )
        .await
        .unwrap();
    let colony = seed_colony(store.as_ref(), lab_id, &f.audit).await;
    let pair = f
        .draft(
            ToolName::BreedingPairDraft,
            json!({
                "colony_id":colony.id, "male_animal_id":male, "female_animal_ids":[female],
                "name":"Pair 1", "started_at": Utc::now() - Duration::hours(1)
            }),
        )
        .await;
    assert_eq!(pair.requirement, ApprovalRequirement::ResearcherSignature);
    assert!(
        store
            .list_breeding_pairs(lab_id, None)
            .await
            .unwrap()
            .is_empty()
    );
    let pair_id = f.approve(&pair).await.unwrap();
    assert_eq!(
        store
            .get_breeding_pair(pair_id)
            .await
            .unwrap()
            .members
            .len(),
        2
    );
    assert!(store.list_mating_events(pair_id).await.unwrap().is_empty());
    for id in [female, male, event, experiment, linked, pair_id] {
        let origins = store
            .list_provenance(&ProvenanceFilter {
                lab_id,
                project_id: scope,
                entity_id: Some(id),
                source: Some(ProvenanceSource::Ai),
                ..Default::default()
            })
            .await
            .unwrap();
        assert_eq!(origins.len(), 1);
        let run = store
            .get_tool_run(origins[0].tool_run_id.unwrap())
            .await
            .unwrap();
        assert_eq!(run.status, ToolRunStatus::Completed);
        assert_eq!(run.user_id, f.context.user_id);
        assert!(
            !store
                .list_audit_entries(&AuditFilter {
                    lab_id,
                    project_id: None,
                    entity_id: Some(id),
                })
                .await
                .unwrap()
                .is_empty()
        );
    }
    // Reloading historical messages must show the current decision in one
    // owner-scoped read, without reviving a pending card or leaking unrelated drafts.
    let history = f
        .workflow
        .get_conversation(&f.context, f.conversation, 100)
        .await
        .unwrap();
    let summaries = history
        .messages
        .iter()
        .filter_map(|message| message.response.as_ref())
        .flat_map(|turn| turn.drafts.iter())
        .collect::<Vec<_>>();
    assert!(summaries.iter().any(|entry| entry.id == first.id
        && entry.status == DraftStatus::Applied
        && entry.applied_entity_id == Some(female)));
    assert!(
        summaries
            .iter()
            .any(|entry| entry.id == stale.id && entry.status == DraftStatus::Rejected)
    );
    let queue = f
        .workflow
        .list_drafts(&f.context, scope, Some(DraftStatus::PendingApproval))
        .await
        .unwrap();
    assert!(queue.is_empty());
    let filter = AiApprovalFilter {
        lab_id,
        user_id: f.context.user_id,
        project_id: scope,
        decision: None,
    };
    let ids = [first.id, stale.id];
    let records = store
        .list_approval_records(&filter, Some((f.conversation, &ids)))
        .await
        .unwrap();
    assert_eq!(records.len(), 2);
    assert!(
        records
            .iter()
            .all(|(approval, origin)| ids.contains(&approval.id)
                && origin.id == approval.tool_run_id)
    );
    for page in [(Uuid::new_v4(), &ids[..]), (f.conversation, &[][..])] {
        assert!(
            store
                .list_approval_records(&filter, Some(page))
                .await
                .unwrap()
                .is_empty()
        );
    }
    assert!(
        store
            .list_approval_records(
                &AiApprovalFilter {
                    user_id: Uuid::new_v4(),
                    ..filter.clone()
                },
                Some((f.conversation, &ids))
            )
            .await
            .unwrap()
            .is_empty()
    );
    let oversized = vec![first.id; MAX_AI_APPROVAL_READ_BATCH + 1];
    assert!(
        store
            .list_approval_records(&filter, Some((f.conversation, &oversized)))
            .await
            .is_err()
    );

    let unavailable = f
        .draft(
            ToolName::AnimalNoteDraft,
            json!({"animal_id":male,"body":"Pending note"}),
        )
        .await;
    let assignment = store
        .list_project_animal_assignments(&ProjectAnimalAssignmentFilter {
            lab_id,
            project_id: scope,
            animal_id: Some(male),
        })
        .await
        .unwrap()
        .pop()
        .unwrap();
    store
        .remove_animals_from_project(
            &[ProjectAnimalAssignmentRemoval {
                assignment_id: assignment.id,
                expected_revision: assignment.meta.revision,
            }],
            Utc::now(),
            &f.audit,
        )
        .await
        .unwrap();
    assert!(f.approve(&unavailable).await.is_err());
    assert_eq!(store.list_animal_events(male).await.unwrap().len(), 1);
    assert_eq!(
        f.workflow
            .get_draft(&f.context, unavailable.id)
            .await
            .unwrap()
            .status,
        DraftStatus::PendingApproval
    );
}

async fn seed_colony(store: &dyn MuriArcStore, lab_id: Uuid, audit: &AuditContext) -> Colony {
    let now = portable_storage_timestamp(Utc::now());
    let locus = create_gene_locus(
        store,
        CreateGeneLocusCommand {
            lab_id,
            symbol: "Synthetic".into(),
            description: None,
            now,
        },
        audit,
    )
    .await
    .unwrap();
    let allele = create_allele(
        store,
        CreateAlleleCommand {
            locus_id: locus.id,
            symbol: "A".into(),
            description: None,
            is_wild_type: true,
            now,
        },
        audit,
    )
    .await
    .unwrap();
    let definition = create_genotype_definition(
        store,
        CreateGenotypeDefinitionCommand {
            lab_id,
            name: "Reference".into(),
            description: None,
            now,
            components: vec![CreateGenotypeComponentInput {
                locus_id: locus.id,
                allele_1_id: allele.id,
                allele_2_id: Some(allele.id),
                mode: GenotypeComponentMode::Diploid,
                display_order: 0,
            }],
        },
        audit,
    )
    .await
    .unwrap();
    let line = create_breeding_line(
        store,
        CreateBreedingLineCommand {
            lab_id,
            name: "Synthetic".into(),
            description: None,
            genotype_definition_ids: vec![definition.id],
            now,
        },
        audit,
    )
    .await
    .unwrap();
    create_colony(
        store,
        CreateColonyCommand {
            lab_id,
            breeding_line_id: line.id,
            name: "Review colony".into(),
            description: None,
            now,
        },
        audit,
    )
    .await
    .unwrap()
}
