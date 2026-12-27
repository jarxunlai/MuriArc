#[cfg(feature = "postgres")]
mod admin_users;
mod ai_api;
mod ai_images;
mod ai_sources;
mod animal_details;
mod animals;
mod attachment_files;
mod attachments;
mod audit;
mod auth_api;
mod breeding;
mod cages;
mod data_api;
#[cfg(test)]
mod data_remap_tests;
mod experiments;
mod genetics;
mod genotyping_batches;
mod jobs_api;
mod library;
mod measurements;
mod observations;
mod operations;
mod projects;
mod research;
mod samples;
mod scope;
#[cfg(feature = "postgres")]
mod technical_logs;
#[cfg(test)]
mod tests;
mod validation;

use std::path::PathBuf;

use axum::{
    Json, Router,
    extract::{
        DefaultBodyLimit, FromRequest, FromRequestParts, Path, Query, Request, State,
        rejection::{JsonRejection, PathRejection, QueryRejection},
    },
    http::{HeaderMap, HeaderValue, Method, StatusCode, header::CACHE_CONTROL, request::Parts},
    middleware::{self, Next},
    response::IntoResponse,
    routing::get,
};
use muriarc_application::ApplicationResult;
use muriarc_core::{CompatibilityReport, Permission, StoreResult};
use serde::{Serialize, de::DeserializeOwned};
use tower_http::services::{ServeDir, ServeFile};
use uuid::Uuid;

use crate::{
    ApiError, AppState, AuthPrincipal, RequestMetadata,
    auth::{authenticate_request, require_password_ready},
    jobs::JobRepositoryError,
    mcp,
};

const MAX_API_JSON_BYTES: usize = 1024 * 1024;

#[derive(Debug, Serialize)]
pub(super) struct ItemResponse<T> {
    data: T,
    request_id: String,
}

#[derive(Debug, Serialize)]
pub(super) struct CollectionResponse<T> {
    data: Vec<T>,
    count: usize,
    request_id: String,
}

#[derive(Debug, Serialize)]
struct HealthResponse {
    service: &'static str,
    version: &'static str,
    status: &'static str,
    database: &'static str,
    compatibility: &'static str,
    storage: &'static str,
    ui: &'static str,
}

#[derive(Debug, Serialize)]
struct CompatibilityHealthResponse {
    status: &'static str,
    report: Option<CompatibilityReport>,
    error: Option<String>,
}

pub fn api_router(state: AppState) -> Router {
    base_router(state).fallback(fallback)
}

/// Full shared-server router. API and MCP paths retain their JSON semantics;
/// all other paths may fall back to the Vue entry point for client-side routes.
pub fn application_router(state: AppState, ui_dir: Option<PathBuf>) -> Router {
    #[cfg(feature = "postgres")]
    let personal = state.personal.is_some();
    let router = base_router(state);
    let router = match ui_dir {
        Some(ui_dir) => {
            let index = ServeFile::new(ui_dir.join("index.html"));
            // Compression is opt-in at package time. The service negotiates
            // prebuilt encodings only for public UI files, never API responses.
            let files = ServeDir::new(ui_dir).precompressed_gzip().fallback(index);
            router.fallback_service(
                Router::new()
                    .fallback_service(files)
                    .layer(middleware::from_fn(fresh_web_entry)),
            )
        }
        None => router.fallback(fallback),
    };
    #[cfg(feature = "postgres")]
    if personal {
        return router.layer(middleware::from_fn(crate::personal::local_origin));
    }
    router
}

/// A fresh navigation should pick up the published entry, even when two
/// packages have the same file timestamp. Hashed chunks remain cacheable.
async fn fresh_web_entry(mut request: Request, next: Next) -> axum::response::Response {
    use axum::http::header::{CONTENT_TYPE, IF_MODIFIED_SINCE};

    if !request.uri().path().starts_with("/assets/") {
        request.headers_mut().remove(IF_MODIFIED_SINCE);
    }
    let mut response = next.run(request).await;
    if response
        .headers()
        .get(CONTENT_TYPE)
        .is_some_and(|value| value.as_bytes().starts_with(b"text/html"))
    {
        response
            .headers_mut()
            .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    }
    response
}

fn base_router(state: AppState) -> Router {
    let public = auth_api::public_router(&state).layer(DefaultBodyLimit::max(MAX_API_JSON_BYTES));
    #[cfg(feature = "postgres")]
    let public = if admin_users::registration_available(&state) {
        public.merge(admin_users::registration_router().layer(DefaultBodyLimit::max(8192)))
    } else {
        public
    };
    let ready_json = Router::new()
        .merge(ai_api::router())
        .merge(ai_images::router())
        .merge(ai_sources::router())
        .merge(auth_api::protected_router())
        .merge(audit::router())
        .merge(animals::router())
        .merge(animal_details::router())
        .merge(breeding::router())
        .merge(cages::router())
        .merge(projects::router())
        .merge(experiments::router())
        .merge(genetics::router())
        .merge(genotyping_batches::router())
        .merge(research::router())
        .merge(measurements::router())
        .merge(observations::router())
        .merge(operations::router())
        .merge(samples::router())
        .merge(jobs_api::router())
        .merge(library::router());
    #[cfg(feature = "postgres")]
    let ready_json = ready_json
        .merge(admin_users::router(admin_users::registration_available(
            &state,
        )))
        .merge(technical_logs::router());
    #[cfg(feature = "postgres")]
    let ready_json = if state.personal.is_some() {
        ready_json.route("/personal/changes", get(crate::personal::changes))
    } else {
        ready_json
    };
    let ready = Router::new()
        .merge(ready_json.layer(DefaultBodyLimit::max(MAX_API_JSON_BYTES)))
        .merge(attachments::router())
        .merge(data_api::router())
        .route_layer(middleware::from_fn(require_password_ready));
    let protected = Router::new()
        .merge(auth_api::credential_router().layer(DefaultBodyLimit::max(MAX_API_JSON_BYTES)))
        .merge(ready)
        .route_layer(middleware::from_fn_with_state(
            state.clone(),
            authenticate_request,
        ));

    let api_v1 = Router::new()
        .merge(public)
        .merge(protected)
        // The nested fallback prevents an unknown API path from being served
        // index.html by the SPA fallback.
        .fallback(fallback);
    let api = Router::new()
        .route("/livez", get(livez))
        .route("/readyz", get(readyz))
        .route("/api/v1/health", get(health))
        .route("/api/v1/livez", get(livez))
        .route("/api/v1/readyz", get(readyz))
        .route("/api/v1/compatibility", get(compatibility_health))
        .route("/api/v1/runtime/capabilities", get(runtime_capabilities))
        .nest("/api/v1", api_v1);

    let api = if state.deployment_security.external_api().enabled() {
        api.merge(mcp::router(state.clone()))
    } else {
        api
    };
    api.layer(middleware::from_fn(disable_shared_cache))
        .layer(middleware::from_fn_with_state(
            state.clone(),
            enforce_runtime_access_mode,
        ))
        .with_state(state)
}

async fn runtime_capabilities(
    State(state): State<AppState>,
    headers: HeaderMap,
) -> Json<ItemResponse<crate::RuntimeCapabilities>> {
    let metadata = crate::auth::request_metadata(&headers);
    let capabilities = state.deployment_security.capabilities();
    #[cfg(feature = "postgres")]
    let capabilities = crate::RuntimeCapabilities {
        invitation_registration: admin_users::registration_available(&state),
        ..capabilities
    };
    item(capabilities, &metadata)
}

async fn disable_shared_cache(request: Request, next: Next) -> axum::response::Response {
    let mut response = next.run(request).await;
    if !response.headers().contains_key(CACHE_CONTROL) {
        response
            .headers_mut()
            .insert(CACHE_CONTROL, HeaderValue::from_static("private, no-store"));
    }
    response.headers_mut().insert(
        axum::http::HeaderName::from_static("pragma"),
        HeaderValue::from_static("no-cache"),
    );
    response
}

async fn fallback() -> ApiError {
    ApiError::not_found("API route was not found")
}

async fn health(State(state): State<AppState>) -> impl IntoResponse {
    match readiness(&state).await {
        Ok(_) => (
            StatusCode::OK,
            Json(HealthResponse {
                service: "muriarc-server",
                version: env!("CARGO_PKG_VERSION"),
                status: "ok",
                database: "ok",
                compatibility: "ok",
                storage: "ok",
                ui: "ok",
            }),
        ),
        Err(error) => {
            tracing::error!(error = %error, "health check failed");
            (
                StatusCode::SERVICE_UNAVAILABLE,
                Json(HealthResponse {
                    service: "muriarc-server",
                    version: env!("CARGO_PKG_VERSION"),
                    status: "degraded",
                    database: "unavailable",
                    compatibility: "unavailable",
                    storage: "unavailable",
                    ui: "unavailable",
                }),
            )
        }
    }
}

async fn livez() -> impl IntoResponse {
    (StatusCode::OK, "ok\n")
}

async fn readyz(State(state): State<AppState>) -> impl IntoResponse {
    match readiness(&state).await {
        Ok(_) => (StatusCode::OK, "ready\n"),
        Err(error) => {
            tracing::warn!(error = %error, "readiness check failed");
            (StatusCode::SERVICE_UNAVAILABLE, "not ready\n")
        }
    }
}

async fn compatibility_health(State(state): State<AppState>) -> impl IntoResponse {
    match state.store.compatibility_report().await {
        Ok(report) if runtime_report_is_ready(&state, &report) => (
            StatusCode::OK,
            Json(CompatibilityHealthResponse {
                status: "compatible",
                report: Some(report),
                error: None,
            }),
        ),
        Ok(report) => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(CompatibilityHealthResponse {
                status: "incompatible",
                report: Some(report),
                error: None,
            }),
        ),
        Err(error) => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(CompatibilityHealthResponse {
                status: "unavailable",
                report: None,
                error: Some(error.to_string()),
            }),
        ),
    }
}

async fn readiness(state: &AppState) -> Result<CompatibilityReport, String> {
    if !state.runtime_compatibility_verified {
        return Err("runtime compatibility preflight was not completed".to_owned());
    }
    state
        .store
        .health_check()
        .await
        .map_err(|error| error.to_string())?;
    let report = state
        .store
        .compatibility_report()
        .await
        .map_err(|error| error.to_string())?;
    match state.runtime_access_mode {
        crate::RuntimeAccessMode::ReadWrite => {
            report.require_compatible()?;
        }
        crate::RuntimeAccessMode::ReadOnlyActivation => {
            report.require_read_only_compatible()?;
        }
    }
    if state.data_files.is_none() {
        return Err("data storage is not configured".to_owned());
    }
    let attachment_root = state
        .attachment_root
        .as_ref()
        .ok_or_else(|| "attachment root is not configured".to_owned())?;
    if !tokio::fs::metadata(attachment_root.as_ref())
        .await
        .map_err(|error| error.to_string())?
        .is_dir()
    {
        return Err("attachment root is not a directory".to_owned());
    }
    let ui_root = state
        .ui_root
        .as_ref()
        .ok_or_else(|| "UI asset root is not configured".to_owned())?;
    if !tokio::fs::metadata(ui_root.join("index.html"))
        .await
        .map_err(|error| error.to_string())?
        .is_file()
    {
        return Err("UI index asset is missing".to_owned());
    }
    Ok(report)
}

fn runtime_report_is_ready(state: &AppState, report: &CompatibilityReport) -> bool {
    match state.runtime_access_mode {
        crate::RuntimeAccessMode::ReadWrite => report.is_compatible(),
        crate::RuntimeAccessMode::ReadOnlyActivation => {
            report.require_read_only_compatible().is_ok()
        }
    }
}

async fn enforce_runtime_access_mode(
    State(state): State<AppState>,
    request: Request,
    next: Next,
) -> Result<axum::response::Response, ApiError> {
    if state.runtime_access_mode == crate::RuntimeAccessMode::ReadOnlyActivation
        && !matches!(
            *request.method(),
            Method::GET | Method::HEAD | Method::OPTIONS | Method::TRACE
        )
    {
        return Err(ApiError::new(
            StatusCode::SERVICE_UNAVAILABLE,
            "maintenance_read_only",
            "MuriArc is validating an upgraded generation in read-only maintenance mode",
        ));
    }
    Ok(next.run(request).await)
}

pub(super) fn authorize(
    principal: &AuthPrincipal,
    permission: Permission,
    project_id: Option<Uuid>,
    metadata: &RequestMetadata,
) -> Result<(), ApiError> {
    principal
        .ensure(permission, project_id)
        .map_err(|error| error.with_request_id(metadata.request_id.clone()))
}

pub(super) fn ensure_lab(
    entity_lab_id: Uuid,
    principal: &AuthPrincipal,
    metadata: &RequestMetadata,
) -> Result<(), ApiError> {
    if entity_lab_id == principal.lab_id {
        Ok(())
    } else {
        Err(ApiError::not_found("resource was not found")
            .with_request_id(metadata.request_id.clone()))
    }
}

pub(super) async fn store<T>(
    result: impl std::future::Future<Output = StoreResult<T>>,
    metadata: &RequestMetadata,
) -> Result<T, ApiError> {
    result
        .await
        .map_err(ApiError::from_store)
        .map_err(|error| error.with_request_id(metadata.request_id.clone()))
}

pub(super) async fn application<T>(
    result: impl std::future::Future<Output = ApplicationResult<T>>,
    metadata: &RequestMetadata,
) -> Result<T, ApiError> {
    result
        .await
        .map_err(ApiError::from)
        .map_err(|error| error.with_request_id(metadata.request_id.clone()))
}

pub(super) fn job_error(error: JobRepositoryError, metadata: &RequestMetadata) -> ApiError {
    let error = match error {
        JobRepositoryError::IdempotencyConflict => ApiError::conflict(error.to_string()),
        JobRepositoryError::NotFound(id) => ApiError::not_found(format!("job {id} was not found")),
        JobRepositoryError::Unavailable => ApiError::internal(),
    };
    error.with_request_id(metadata.request_id.clone())
}

pub(super) fn item<T>(data: T, metadata: &RequestMetadata) -> Json<ItemResponse<T>> {
    Json(ItemResponse {
        data,
        request_id: metadata.request_id.clone(),
    })
}

pub(super) fn collection<T>(
    data: Vec<T>,
    metadata: &RequestMetadata,
) -> Json<CollectionResponse<T>> {
    let count = data.len();
    Json(CollectionResponse {
        data,
        count,
        request_id: metadata.request_id.clone(),
    })
}

pub(super) struct ApiJson<T>(pub T);

impl<S, T> FromRequest<S> for ApiJson<T>
where
    S: Send + Sync,
    T: DeserializeOwned,
    Json<T>: FromRequest<S, Rejection = JsonRejection>,
{
    type Rejection = ApiError;

    async fn from_request(request: Request, state: &S) -> Result<Self, Self::Rejection> {
        let request_id = request
            .extensions()
            .get::<RequestMetadata>()
            .map(|metadata| metadata.request_id.clone());
        Json::<T>::from_request(request, state)
            .await
            .map(|Json(value)| Self(value))
            .map_err(|error| {
                let status = error.status();
                extraction_error(status, "invalid_json", error, request_id)
            })
    }
}

pub(super) struct ApiQuery<T>(pub T);

impl<S, T> FromRequestParts<S> for ApiQuery<T>
where
    S: Send + Sync,
    T: DeserializeOwned,
    Query<T>: FromRequestParts<S, Rejection = QueryRejection>,
{
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let request_id = parts
            .extensions
            .get::<RequestMetadata>()
            .map(|metadata| metadata.request_id.clone());
        Query::<T>::from_request_parts(parts, state)
            .await
            .map(|Query(value)| Self(value))
            .map_err(|error| {
                extraction_error(StatusCode::BAD_REQUEST, "invalid_query", error, request_id)
            })
    }
}

pub(super) struct ApiPath<T>(pub T);

impl<S, T> FromRequestParts<S> for ApiPath<T>
where
    S: Send + Sync,
    T: DeserializeOwned + Send,
    Path<T>: FromRequestParts<S, Rejection = PathRejection>,
{
    type Rejection = ApiError;

    async fn from_request_parts(parts: &mut Parts, state: &S) -> Result<Self, Self::Rejection> {
        let request_id = parts
            .extensions
            .get::<RequestMetadata>()
            .map(|metadata| metadata.request_id.clone());
        Path::<T>::from_request_parts(parts, state)
            .await
            .map(|Path(value)| Self(value))
            .map_err(|error| {
                extraction_error(StatusCode::BAD_REQUEST, "invalid_path", error, request_id)
            })
    }
}

fn extraction_error(
    status: StatusCode,
    code: &'static str,
    error: impl std::fmt::Display,
    request_id: Option<String>,
) -> ApiError {
    let mut api_error = ApiError::new(status, code, error.to_string());
    if let Some(request_id) = request_id {
        api_error = api_error.with_request_id(request_id);
    }
    api_error
}
