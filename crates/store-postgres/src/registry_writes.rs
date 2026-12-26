//! Transaction bodies shared by direct entry and human-approved AI proposals.
//! The caller controls the transaction. These functions never commit independently.
use super::*;

pub(super) async fn assign(
    tx: &mut sqlx::Transaction<'_, Postgres>,
    assignments: &[ProjectAnimalAssignment],
    audit: &AuditContext,
    origin: Option<&ToolRun>,
) -> StoreResult<()> {
    if assignments.is_empty() || assignments.len() > 100 {
        return Err(StoreError::Validation(
            "project animal assignment batch must contain 1-100 items".to_owned(),
        ));
    }
    let first = &assignments[0];
    if assignments.iter().any(|assignment| {
        assignment.lab_id != first.lab_id
            || assignment.project_id != first.project_id
            || assignment.meta.deleted_at.is_some()
            || assignment.meta.revision != 1
    }) {
        return Err(StoreError::Validation(
            "project animal assignments must be one new lab/project batch".to_owned(),
        ));
    }
    if audit.actor.actor_type == ActorType::Human
        && assignments
            .iter()
            .any(|assignment| assignment.assigned_by != audit.actor.user_id)
    {
        return Err(StoreError::Validation(
            "assignment actor must match the human audit actor".to_owned(),
        ));
    }

    let project_lab: Uuid =
        sqlx::query_scalar("SELECT lab_id FROM projects WHERE id = $1 AND deleted_at IS NULL")
            .bind(first.project_id)
            .fetch_optional(&mut **tx)
            .await
            .map_err(map_sqlx)?
            .ok_or(StoreError::NotFound {
                entity: "project",
                id: first.project_id,
            })?;
    if project_lab != first.lab_id {
        return Err(StoreError::Validation(
            "project animal assignment belongs to a different lab".to_owned(),
        ));
    }
    for assignment in assignments {
        ensure_animal_in_lab(tx, assignment.animal_id, first.lab_id).await?;
    }
    for assignment in assignments {
        sqlx::query("INSERT INTO project_animal_assignments (id, lab_id, project_id, animal_id, assigned_by, reason, created_at, updated_at, deleted_at, revision) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)")
            .bind(assignment.id)
            .bind(assignment.lab_id)
            .bind(assignment.project_id)
            .bind(assignment.animal_id)
            .bind(assignment.assigned_by)
            .bind(&assignment.reason)
            .bind(assignment.meta.created_at)
            .bind(assignment.meta.updated_at)
            .bind(assignment.meta.deleted_at)
            .bind(assignment.meta.revision)
            .execute(&mut **tx)
            .await
            .map_err(map_sqlx)?;
        write_audit(
            tx,
            assignment.lab_id,
            Some(assignment.project_id),
            EntityType::ProjectAnimalAssignment,
            assignment.id,
            AuditAction::Create,
            audit,
            None,
            Some(snapshot(assignment)?),
        )
        .await?;
        insert_provenance(
            tx,
            &Provenance::from_audit(
                assignment.lab_id,
                Some(assignment.project_id),
                EntityType::ProjectAnimalAssignment,
                assignment.id,
                audit,
                assignment.meta.created_at,
            )
            .with_ai_origin(origin),
        )
        .await?;
    }
    Ok(())
}

pub(super) async fn register(
    tx: &mut sqlx::Transaction<'_, Postgres>,
    animal: &Animal,
    genotyping_records: &[GenotypingRecord],
    audit: &AuditContext,
    origin: Option<&ToolRun>,
) -> StoreResult<()> {
    validate_animal_cage(tx, animal).await?;
    insert_animal(tx, animal).await?;
    write_audit(
        tx,
        animal.lab_id,
        None,
        EntityType::Animal,
        animal.id,
        AuditAction::Create,
        audit,
        None,
        Some(snapshot(animal)?),
    )
    .await?;
    let mut events = vec![AnimalEvent::new(
        animal.lab_id,
        animal.id,
        AnimalEventKind::Registered,
        animal.meta.created_at,
        animal.meta.created_at,
    )];
    if let Some(birth_date) = animal.birth_date {
        events.push(AnimalEvent::new(
            animal.lab_id,
            animal.id,
            AnimalEventKind::Born { birth_date },
            animal.meta.created_at,
            animal.meta.created_at,
        ));
    }
    if let Some(cage_id) = animal.current_cage_id {
        events.push(AnimalEvent::new(
            animal.lab_id,
            animal.id,
            AnimalEventKind::Transferred {
                from_cage_id: None,
                to_cage_id: Some(cage_id),
            },
            animal.meta.created_at,
            animal.meta.created_at,
        ));
    }
    for event in &mut events {
        event.recorded_by = audit.actor.user_id;
        event.project_id = origin.and_then(|tool| tool.project_id);
        insert_animal_event(tx, event).await?;
        write_audit(
            tx,
            event.lab_id,
            event.project_id,
            EntityType::AnimalEvent,
            event.id,
            AuditAction::Create,
            audit,
            None,
            Some(snapshot(event)?),
        )
        .await?;
    }
    let provenance = Provenance::from_audit(
        animal.lab_id,
        None,
        EntityType::Animal,
        animal.id,
        audit,
        animal.meta.created_at,
    )
    .with_ai_origin(origin);
    insert_provenance(tx, &provenance).await?;
    let mut definition_ids = BTreeSet::new();
    for record in genotyping_records {
        record
            .validate()
            .map_err(|error| StoreError::Validation(error.to_string()))?;
        if record.lab_id != animal.lab_id
            || record.animal_id != animal.id
            || record.supersedes_record_id.is_some()
            || record.is_voided()
            || record.meta.deleted_at.is_some()
            || !definition_ids.insert(record.genotype_definition_id)
        {
            return Err(StoreError::Validation(
                "initial genotyping record has incompatible identity or lifecycle fields"
                    .to_owned(),
            ));
        }
        let definition_lab = active_lab_id_for(
            tx,
            "genotype_definitions",
            "genotype_definition",
            record.genotype_definition_id,
        )
        .await?;
        if definition_lab != animal.lab_id {
            return Err(StoreError::Validation(
                "initial genotyping record definition belongs to another lab".to_owned(),
            ));
        }
        if let Some(project_id) = record.project_id {
            ensure_project_in_lab(tx, project_id, animal.lab_id).await?;
        }
        sqlx::query(
            "INSERT INTO genotyping_records (id, lab_id, project_id, animal_id, genotype_definition_id, state, assessed_at, method, notes, supersedes_record_id, voided_at, void_reason, created_at, updated_at, deleted_at, revision) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16)",
        )
        .bind(record.id)
        .bind(record.lab_id)
        .bind(record.project_id)
        .bind(record.animal_id)
        .bind(record.genotype_definition_id)
        .bind(encode(&record.state)?)
        .bind(record.assessed_at)
        .bind(&record.method)
        .bind(&record.notes)
        .bind(record.supersedes_record_id)
        .bind(record.voided_at)
        .bind(&record.void_reason)
        .bind(record.meta.created_at)
        .bind(record.meta.updated_at)
        .bind(record.meta.deleted_at)
        .bind(record.meta.revision)
        .execute(&mut **tx)
        .await
        .map_err(map_sqlx)?;
        write_audit(
            tx,
            record.lab_id,
            record.project_id,
            EntityType::GenotypingRecord,
            record.id,
            AuditAction::Create,
            audit,
            None,
            Some(snapshot(record)?),
        )
        .await?;
        let provenance = Provenance::from_audit(
            record.lab_id,
            record.project_id,
            EntityType::GenotypingRecord,
            record.id,
            audit,
            record.meta.created_at,
        )
        .with_ai_origin(origin);
        insert_provenance(tx, &provenance).await?;
        let mut event = AnimalEvent::new(
            record.lab_id,
            record.animal_id,
            AnimalEventKind::GenotypingRecorded {
                record_id: record.id,
                genotype_definition_id: record.genotype_definition_id,
                state: record.state,
            },
            record.assessed_at.unwrap_or(record.meta.created_at),
            record.meta.created_at,
        );
        event.project_id = record.project_id;
        event.recorded_by = audit.actor.user_id;
        append_derived_animal_event(tx, &event, audit).await?;
    }
    Ok(())
}

pub(super) async fn experiment(
    tx: &mut sqlx::Transaction<'_, Postgres>,
    experiment: &Experiment,
    audit: &AuditContext,
) -> StoreResult<()> {
    ensure_project_in_lab(tx, experiment.project_id, experiment.lab_id).await?;
    if let Some(template_id) = experiment.template_version_id {
        ensure_published_template_in_lab(tx, template_id, experiment.lab_id).await?;
    }
    let mut q = QueryBuilder::<Postgres>::new(
        "INSERT INTO experiments (id, lab_id, project_id, template_version_id, name, description, status, starts_at, ends_at, created_at, updated_at, deleted_at, revision) VALUES (",
    );
    q.push_bind(experiment.id)
        .push(", ")
        .push_bind(experiment.lab_id)
        .push(", ")
        .push_bind(experiment.project_id)
        .push(", ")
        .push_bind(experiment.template_version_id)
        .push(", ")
        .push_bind(&experiment.name)
        .push(", ")
        .push_bind(&experiment.description)
        .push(", ")
        .push_bind(encode(&experiment.status)?)
        .push(", ")
        .push_bind(experiment.starts_at)
        .push(", ")
        .push_bind(experiment.ends_at)
        .push(", ")
        .push_bind(experiment.meta.created_at)
        .push(", ")
        .push_bind(experiment.meta.updated_at)
        .push(", ")
        .push_bind(experiment.meta.deleted_at)
        .push(", ")
        .push_bind(experiment.meta.revision)
        .push(")");
    q.build().execute(&mut **tx).await.map_err(map_sqlx)?;
    write_audit(
        tx,
        experiment.lab_id,
        Some(experiment.project_id),
        EntityType::Experiment,
        experiment.id,
        AuditAction::Create,
        audit,
        None,
        Some(snapshot(experiment)?),
    )
    .await?;
    Ok(())
}

pub(super) async fn pair(
    tx: &mut sqlx::Transaction<'_, Postgres>,
    pair: &BreedingPair,
    audit: &AuditContext,
    origin: Option<&ToolRun>,
) -> StoreResult<()> {
    let mut validated = pair.clone();
    validated
        .replace_members(pair.members.clone())
        .map_err(|error| StoreError::Validation(error.to_string()))?;
    if pair.status != BreedingPairStatus::Active || pair.ended_at.is_some() {
        return Err(StoreError::Validation(
            "new breeding pair must be active".to_owned(),
        ));
    }
    let colony_lab = active_lab_id_for(tx, "colonies", "colony", pair.colony_id).await?;
    if colony_lab != pair.lab_id {
        return Err(StoreError::Validation(
            "breeding pair colony belongs to a different lab".to_owned(),
        ));
    }
    sqlx::query(
        "INSERT INTO breeding_pairs (id, lab_id, colony_id, name, status, started_at, ended_at, created_at, updated_at, deleted_at, revision) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)",
    )
    .bind(pair.id)
    .bind(pair.lab_id)
    .bind(pair.colony_id)
    .bind(&pair.name)
    .bind(encode(&pair.status)?)
    .bind(pair.started_at)
    .bind(pair.ended_at)
    .bind(pair.meta.created_at)
    .bind(pair.meta.updated_at)
    .bind(pair.meta.deleted_at)
    .bind(pair.meta.revision)
    .execute(&mut **tx)
    .await
    .map_err(map_sqlx)?;
    for member in &pair.members {
        sqlx::query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))")
            .bind(member.animal_id.to_string())
            .execute(&mut **tx)
            .await
            .map_err(map_sqlx)?;
        let animal_row =
            sqlx::query("SELECT lab_id, sex FROM animals WHERE id = $1 AND deleted_at IS NULL")
                .bind(member.animal_id)
                .fetch_optional(&mut **tx)
                .await
                .map_err(map_sqlx)?
                .ok_or(StoreError::NotFound {
                    entity: "animal",
                    id: member.animal_id,
                })?;
        let animal_lab: Uuid = animal_row.try_get("lab_id").map_err(map_sqlx)?;
        if animal_lab != pair.lab_id {
            return Err(StoreError::Validation(
                "breeding pair animal belongs to a different lab".to_owned(),
            ));
        }
        let sex: Sex = decode(animal_row.try_get("sex").map_err(map_sqlx)?)?;
        if !matches!(
            (member.role, sex),
            (BreedingMemberRole::Male, Sex::Male) | (BreedingMemberRole::Female, Sex::Female)
        ) {
            return Err(StoreError::Validation(
                "breeding pair member role does not match animal sex".to_owned(),
            ));
        }
        let active_memberships: i64 = sqlx::query_scalar(
            "SELECT COUNT(*) FROM breeding_pair_members bpm JOIN breeding_pairs bp ON bp.id = bpm.breeding_pair_id WHERE bpm.animal_id = $1 AND bpm.left_at IS NULL AND bpm.deleted_at IS NULL AND bp.status = $2 AND bp.deleted_at IS NULL",
        )
        .bind(member.animal_id)
        .bind(encode(&BreedingPairStatus::Active)?)
        .fetch_one(&mut **tx)
        .await
        .map_err(map_sqlx)?;
        if active_memberships > 0 {
            return Err(StoreError::Conflict(
                "animal already belongs to an active breeding pair".to_owned(),
            ));
        }
        sqlx::query(
            "INSERT INTO breeding_pair_members (id, breeding_pair_id, animal_id, role, joined_at, left_at, created_at, updated_at, deleted_at, revision) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)",
        )
        .bind(member.id)
        .bind(member.breeding_pair_id)
        .bind(member.animal_id)
        .bind(encode(&member.role)?)
        .bind(member.joined_at)
        .bind(member.left_at)
        .bind(member.meta.created_at)
        .bind(member.meta.updated_at)
        .bind(member.meta.deleted_at)
        .bind(member.meta.revision)
        .execute(&mut **tx)
        .await
        .map_err(map_sqlx)?;
        write_audit(
            tx,
            pair.lab_id,
            None,
            EntityType::BreedingPairMember,
            member.id,
            AuditAction::Create,
            audit,
            None,
            Some(snapshot(member)?),
        )
        .await?;
        let provenance = Provenance::from_audit(
            pair.lab_id,
            None,
            EntityType::BreedingPairMember,
            member.id,
            audit,
            member.meta.created_at,
        )
        .with_ai_origin(origin);
        insert_provenance(tx, &provenance).await?;
    }
    write_audit(
        tx,
        pair.lab_id,
        None,
        EntityType::BreedingPair,
        pair.id,
        AuditAction::Create,
        audit,
        None,
        Some(snapshot(pair)?),
    )
    .await?;
    let provenance = Provenance::from_audit(
        pair.lab_id,
        None,
        EntityType::BreedingPair,
        pair.id,
        audit,
        pair.meta.created_at,
    )
    .with_ai_origin(origin);
    insert_provenance(tx, &provenance).await?;
    Ok(())
}
