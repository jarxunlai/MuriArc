//! Measures the actual authenticated Axum route, including JSON serialization.
//! Set MURIARC_LOOKUP_ROWS=10000 and run with --nocapture for a scale run.
//! The normal gate uses a small fixture and checks isolation on both stores.
use std::{sync::Arc, time::Instant};

use axum::{
    body::Body,
    http::{Request, StatusCode, header},
};
use chrono::Utc;
use http_body_util::BodyExt;
use muriarc_core::{
    Animal, AuditContext, Lab, MuriArcStore, Project, ProjectAnimalAssignment, ProjectRole, Sex,
    WriteSource,
};
use muriarc_server::{
    AppState, AuthPrincipal, StaticTokenAuthenticator, StoreJobRepository, application_router,
};
use muriarc_store_sqlite::SqliteStore;
use serde_json::Value;
use tower::ServiceExt;
use uuid::Uuid;

#[tokio::test]
async fn scoped_lookup_sqlite() {
    let store = Arc::new(SqliteStore::in_memory().await.unwrap());
    store.migrate().await.unwrap();
    exercise(store, "sqlite").await;
}

#[cfg(feature = "postgres")]
#[tokio::test]
async fn scoped_lookup_postgres() {
    let Some(url) = muriarc_core::test_database::postgres_test_url() else {
        return;
    };
    let store = Arc::new(
        muriarc_store_postgres::PostgresStore::connect(&url)
            .await
            .unwrap(),
    );
    store.migrate().await.unwrap();
    exercise(store, "postgres").await;
}

async fn exercise(store: Arc<dyn MuriArcStore>, backend: &str) {
    let size = std::env::var("MURIARC_LOOKUP_ROWS")
        .map(|raw| raw.parse::<usize>().unwrap())
        .unwrap_or(3);
    assert!((1..=50_000).contains(&size));
    let now = Utc::now();
    let audit = AuditContext::system(WriteSource::Migration);
    let lab = Lab::new("Lookup benchmark", now).unwrap();
    store.create_lab(&lab, &audit).await.unwrap();
    let project = Project::new(lab.id, "Lookup cohort", now).unwrap();
    store.create_project(&project, &audit).await.unwrap();
    let other = Animal::new_mouse(lab.id, "OUTSIDE", Sex::Unknown, now).unwrap();
    store.create_animal(&other, &audit).await.unwrap();
    let mut members = Vec::with_capacity(size);
    for index in 0..size {
        let animal =
            Animal::new_mouse(lab.id, format!("SYN-{index:05}"), Sex::Female, now).unwrap();
        store.create_animal(&animal, &audit).await.unwrap();
        members.push(ProjectAnimalAssignment::new(
            lab.id, project.id, animal.id, None, None, now,
        ));
    }
    for batch in members.chunks(50) {
        store
            .assign_animals_to_project(batch, &audit)
            .await
            .unwrap();
    }
    let viewer = AuthPrincipal::human(Uuid::new_v4(), "Viewer", lab.id, [])
        .with_project_role(project.id, ProjectRole::Viewer);
    let credential = Uuid::new_v4().to_string();
    let auth = StaticTokenAuthenticator::new([(credential.clone(), viewer)]).unwrap();
    let state = AppState::new(
        store.clone(),
        Arc::new(auth),
        Arc::new(StoreJobRepository::new(store)),
    );
    let app = application_router(state, None);
    let request = |id, suffix: &str| {
        Request::builder()
            .uri(format!(
                "/api/v1/animals/{id}{suffix}?project_id={}",
                project.id
            ))
            .header(header::AUTHORIZATION, format!("Bearer {credential}"))
            .body(Body::empty())
            .unwrap()
    };
    for suffix in ["", "/events", "/detail"] {
        let denied = app
            .clone()
            .oneshot(request(other.id, suffix))
            .await
            .unwrap();
        assert_eq!(denied.status(), StatusCode::NOT_FOUND);
    }
    let mut samples = Vec::new();
    let iterations = if size > 100 { 35 } else { 5 };
    for i in 0..iterations {
        let id = members[(i * 1931 + size - 1) % size].animal_id;
        let req = request(id, "");
        let start = Instant::now();
        let response = app.clone().oneshot(req).await.unwrap();
        assert_eq!(response.status(), StatusCode::OK);
        let bytes = response.into_body().collect().await.unwrap().to_bytes();
        let elapsed = start.elapsed();
        let body: Value = serde_json::from_slice(&bytes).unwrap();
        assert_eq!(body["data"]["id"], id.to_string());
        if i >= 4 {
            samples.push(elapsed);
        }
    }
    samples.sort_unstable();
    println!(
        "{backend} rows={size} samples={} p50_us={} p95_us={}",
        samples.len(),
        samples[samples.len() / 2].as_micros(),
        samples[(samples.len() * 95).div_ceil(100) - 1].as_micros(),
    );
}
