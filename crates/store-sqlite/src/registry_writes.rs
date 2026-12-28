//! Transaction bodies shared by direct entry and human-approved AI proposals.
//! The caller controls the transaction. These functions never commit independently.
use super::*;

pub(super) async fn assign(
    tx: &mut sqlx::Transaction<'_, Sqlite>,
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

    let project_lab = required_lab_id(tx, "projects", first.project_id, "project").await?;
    require_same_uuid(project_lab, first.lab_id, "project animal assignment")?;
    for assignment in assignments {
        let animal_lab = required_lab_id(tx, "animals", assignment.animal_id, "animal").await?;
        require_same_uuid(animal_lab, first.lab_id, "project animal assignment")?;
    }
    for assignment in assignments {
        sqlx::query("INSERT INTO project_animal_assignments (id, lab_id, project_id, animal_id, assigned_by, reason, created_at, updated_at, deleted_at, revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
            .bind(assignment.id.to_string())
            .bind(assignment.lab_id.to_string())
            .bind(assignment.project_id.to_string())
            .bind(assignment.animal_id.to_string())
            .bind(assignment.assigned_by.map(|id| id.to_string()))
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
        insert_provenance_tx(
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
    tx: &mut sqlx::Transaction<'_, Sqlite>,
    animal: &Animal,
    genotyping_records: &[GenotypingRecord],
    audit: &AuditContext,
    origin: Option<&ToolRun>,
) -> StoreResult<()> {
    insert_animal_tx(tx, animal, audit, AuditAction::Create).await?;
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
        insert_animal_event_tx(tx, event, audit, AuditAction::Create).await?;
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
    insert_provenance_tx(tx, &provenance).await?;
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
        let definition_lab = sqlx::query_scalar::<_, String>(
            "SELECT lab_id FROM genotype_definitions WHERE id = ? AND deleted_at IS NULL",
        )
        .bind(record.genotype_definition_id.to_string())
        .fetch_optional(&mut **tx)
        .await
        .map_err(map_sqlx)?
        .ok_or(StoreError::NotFound {
            entity: "genotype_definition",
            id: record.genotype_definition_id,
        })?;
        require_same_uuid(
            uuid(&definition_lab)?,
            animal.lab_id,
            "initial genotyping record definition",
        )?;
        if let Some(project_id) = record.project_id {
            let project_lab = required_lab_id(tx, "projects", project_id, "project").await?;
            require_same_uuid(
                project_lab,
                animal.lab_id,
                "initial genotyping record project",
            )?;
        }
        sqlx::query("INSERT INTO genotyping_records (id, lab_id, project_id, animal_id, genotype_definition_id, state, assessed_at, method, notes, supersedes_record_id, voided_at, void_reason, created_at, updated_at, deleted_at, revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
            .bind(record.id.to_string())
            .bind(record.lab_id.to_string())
            .bind(record.project_id.map(|id| id.to_string()))
            .bind(record.animal_id.to_string())
            .bind(record.genotype_definition_id.to_string())
            .bind(encode(&record.state)?)
            .bind(record.assessed_at)
            .bind(&record.method)
            .bind(&record.notes)
            .bind(record.supersedes_record_id.map(|id| id.to_string()))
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
        insert_provenance_tx(tx, &provenance).await?;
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
        append_derived_animal_event_tx(tx, &event, audit).await?;
    }
    Ok(())
}

pub(super) async fn experiment(
    tx: &mut sqlx::Transaction<'_, Sqlite>,
    experiment: &Experiment,
    audit: &AuditContext,
) -> StoreResult<()> {
    validate_experiment_relationships(tx, experiment).await?;
    sqlx::query("INSERT INTO experiments (id, lab_id, project_id, template_version_id, name, description, status, starts_at, ends_at, created_at, updated_at, deleted_at, revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(experiment.id.to_string())
        .bind(experiment.lab_id.to_string())
        .bind(experiment.project_id.to_string())
        .bind(experiment.template_version_id.map(|id| id.to_string()))
        .bind(&experiment.name)
        .bind(&experiment.description)
        .bind(encode(&experiment.status)?)
        .bind(experiment.starts_at)
        .bind(experiment.ends_at)
        .bind(experiment.meta.created_at)
        .bind(experiment.meta.updated_at)
        .bind(experiment.meta.deleted_at)
        .bind(experiment.meta.revision)
        .execute(&mut **tx)
        .await
        .map_err(map_sqlx)?;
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
    tx: &mut sqlx::Transaction<'_, Sqlite>,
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
    let colony_lab = required_lab_id(tx, "colonies", pair.colony_id, "colony").await?;
    require_same_uuid(colony_lab, pair.lab_id, "breeding pair colony")?;
    sqlx::query("INSERT INTO breeding_pairs (id, lab_id, colony_id, name, status, started_at, ended_at, created_at, updated_at, deleted_at, revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .bind(pair.id.to_string()).bind(pair.lab_id.to_string()).bind(pair.colony_id.to_string())
        .bind(&pair.name).bind(encode(&pair.status)?).bind(pair.started_at).bind(pair.ended_at)
        .bind(pair.meta.created_at).bind(pair.meta.updated_at).bind(pair.meta.deleted_at).bind(pair.meta.revision)
        .execute(&mut **tx).await.map_err(map_sqlx)?;
    for member in &pair.members {
        let animal_row =
            sqlx::query("SELECT lab_id, sex FROM animals WHERE id = ? AND deleted_at IS NULL")
                .bind(member.animal_id.to_string())
                .fetch_optional(&mut **tx)
                .await
                .map_err(map_sqlx)?
                .ok_or(StoreError::NotFound {
                    entity: "animal",
                    id: member.animal_id,
                })?;
        let animal_lab = uuid(animal_row.try_get("lab_id").map_err(map_sqlx)?)?;
        require_same_uuid(animal_lab, pair.lab_id, "breeding pair animal")?;
        let sex: Sex = decode(animal_row.try_get("sex").map_err(map_sqlx)?)?;
        if !matches!(
            (member.role, sex),
            (BreedingMemberRole::Male, Sex::Male) | (BreedingMemberRole::Female, Sex::Female)
        ) {
            return Err(StoreError::Validation(
                "breeding pair member role does not match animal sex".to_owned(),
            ));
        }
        let active_memberships: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM breeding_pair_members bpm JOIN breeding_pairs bp ON bp.id = bpm.breeding_pair_id WHERE bpm.animal_id = ? AND bpm.left_at IS NULL AND bpm.deleted_at IS NULL AND bp.status = ? AND bp.deleted_at IS NULL")
            .bind(member.animal_id.to_string()).bind(encode(&BreedingPairStatus::Active)?)
            .fetch_one(&mut **tx).await.map_err(map_sqlx)?;
        if active_memberships > 0 {
            return Err(StoreError::Conflict(
                "animal already belongs to an active breeding pair".to_owned(),
            ));
        }
        sqlx::query("INSERT INTO breeding_pair_members (id, breeding_pair_id, animal_id, role, joined_at, left_at, created_at, updated_at, deleted_at, revision) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
            .bind(member.id.to_string()).bind(member.breeding_pair_id.to_string()).bind(member.animal_id.to_string())
            .bind(encode(&member.role)?).bind(member.joined_at).bind(member.left_at)
            .bind(member.meta.created_at).bind(member.meta.updated_at).bind(member.meta.deleted_at).bind(member.meta.revision)
            .execute(&mut **tx).await.map_err(map_sqlx)?;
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
        insert_provenance_tx(tx, &provenance).await?;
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
    insert_provenance_tx(tx, &provenance).await?;
    Ok(())
}
