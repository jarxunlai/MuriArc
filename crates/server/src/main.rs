use std::{
    env,
    error::Error,
    fs::{self, OpenOptions},
    io::{ErrorKind, Read, Write},
    net::SocketAddr,
    path::{Path, PathBuf},
    sync::Arc,
};

use base64::{Engine as _, engine::general_purpose};
use chrono::Duration;
use muriarc_core::{
    AiModelProfileStore, AiOperationStore, AiScope, LabRole, MuriArcStore,
    PersistentRecoveryInventory, WriteSource,
};
use muriarc_data::{AttachmentFiles, DataFiles, cleanup_expired_ai_conversation_sources};
use muriarc_server::{
    AiMasterKey, AppState, Authenticator, ChainedAuthenticator, DeploymentProfile,
    DeploymentSecurityPolicy, EnvironmentRootConfig, ExternalApiPolicy, LiveBootstrapAuthenticator,
    PostgresAiProviderStore, PostgresAuthBackend, PostgresTechnicalLogService,
    PostgresUserGovernance, RuntimeAccessMode, SessionCookieConfig, StaticTokenAuthenticator,
    StoreJobRepository, application_router, sync_postgres_environment_root,
};
use muriarc_store_postgres::PostgresStore;
use rand::{RngCore, rngs::OsRng};
use tracing_subscriber::EnvFilter;
use uuid::Uuid;
use zeroize::Zeroizing;

mod local_entry;
mod runtime_compatibility;
#[cfg(windows)]
mod windows_owner;

#[tokio::main]
async fn main() -> Result<(), Box<dyn Error>> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("muriarc_server=info,tower_http=info")),
        )
        .init();

    if env::args_os().nth(1).as_deref() == Some(std::ffi::OsStr::new("--native-identity")) {
        println!(
            "{}",
            serde_json::to_string(&PostgresStore::compiled_release_identity())?
        );
        return Ok(());
    }
    let bind_address = env::var("MURIARC_BIND_ADDR")
        .unwrap_or_else(|_| "127.0.0.1:8787".to_owned())
        .parse::<SocketAddr>()?;
    if let Some(value) = env::var_os("MURIARC_LOCAL_ENTRY_ID") {
        let id = value.to_str().ok_or("invalid local entry")?.parse()?;
        local_entry::serve(bind_address, id).await?;
        return Ok(());
    }
    let database_url = required_env("MURIARC_DATABASE_URL")?;
    let server_lab_id = required_env("MURIARC_LAB_ID")?.parse::<Uuid>()?;
    let deployment_security = deployment_security_policy()?;
    let session_cookie = session_cookie_config()?;
    if deployment_security.profile() == DeploymentProfile::CloudflarePublic
        && !session_cookie.secure
    {
        return Err("Cloudflare Public Profile requires secure session cookies".into());
    }

    // Optional local launcher. A fresh, random identifier scopes a graceful
    // shutdown request to one launch. No control endpoint is exposed over HTTP.
    let local_instance = env::var("MURIARC_LOCAL_INSTANCE_ID")
        .ok()
        .map(|id| id.parse::<Uuid>())
        .transpose()?;
    let initialize_only = optional_bool_env("MURIARC_LOCAL_INIT_ONLY", false)?;
    let permit = optional_secret_env("MURIARC_LOCAL_PERMIT")?
        .map(|value| value.parse::<Uuid>())
        .transpose()?;
    let staged = optional_bool_env("MURIARC_LOCAL_STAGED", false)?;
    if (staged && permit.is_none())
        || (permit.is_some() && local_instance.is_none())
        || permit.is_some_and(|value| value.is_nil() || Some(value) == local_instance)
    {
        return Err("invalid native worker settings".into());
    }
    if local_instance.is_some() || initialize_only {
        validate_local_controls(
            bind_address,
            deployment_security.profile(),
            local_instance,
            initialize_only,
            optional_bool_env("MURIARC_PREVIEW_BOOTSTRAP", false)?,
        )?;
    }
    let personal = optional_bool_env("MURIARC_PERSONAL_WINDOWS", false)?;
    if personal
        && (!cfg!(windows)
            || local_instance.is_none()
            || initialize_only
            || bind_address != muriarc_server::WindowsPersonal::ADDRESS
            || deployment_security.external_api().enabled()
            || session_cookie.secure)
    {
        return Err(
            "personal mode requires the Windows launcher and its private local address".into(),
        );
    }
    let data_root = PathBuf::from(required_env("MURIARC_DATA_ROOT")?);
    let stop_request = local_instance.map(|id| data_root.join(format!(".stop-{id}")));
    let attachment_root = PathBuf::from(required_env("MURIARC_ATTACHMENT_ROOT")?);
    let store = Arc::new(PostgresStore::connect(&database_url).await?);
    if initialize_only {
        runtime_compatibility::require_new_local_generation(&store, &data_root, &attachment_root)
            .await?;
    }
    let runtime =
        runtime_compatibility::prepare_server_runtime(store.as_ref(), &data_root, &attachment_root)
            .await?;

    if initialize_only {
        // The one-shot database owner exits before constructing HTTP services.
        // Subsequent invocations use a dedicated DML role with bootstrap off.
        store.pool().close().await;
        return Ok(());
    }
    let root_config =
        environment_root_config(server_lab_id, deployment_security.credential_policy())?;
    // A compatible replacement reuses the existing root, lease and master key.
    // Before the switch it only answers private readiness and static probes.
    if runtime.access_mode == RuntimeAccessMode::ReadWrite && !staged {
        let root_outcome = sync_postgres_environment_root(store.as_ref(), &root_config).await?;
        if root_outcome.changed() {
            tracing::warn!(
                lab_created = root_outcome.lab_created,
                lab_updated = root_outcome.lab_updated,
                user_created = root_outcome.user_created,
                user_updated = root_outcome.user_updated,
                membership_created = root_outcome.membership_created,
                membership_updated = root_outcome.membership_updated,
                credential_created = root_outcome.credential_created,
                credential_updated = root_outcome.credential_updated,
                sessions_revoked = root_outcome.sessions_revoked,
                "environment root configuration was reconciled"
            );
        } else {
            tracing::info!("environment root configuration is already synchronized");
        }
    } else {
        tracing::info!("activation skips Environment Root reconciliation and all startup writes");
    }
    let bootstrap_authenticator = bootstrap_authenticator(&root_config)?;
    let environment_root_user_id = root_config.user_id;
    #[cfg(windows)]
    let personal_runtime = personal.then(|| {
        Arc::new(muriarc_server::WindowsPersonal::new(
            root_config,
            windows_owner::same_user,
        ))
    });
    #[cfg(not(windows))]
    let personal_runtime: Option<Arc<muriarc_server::WindowsPersonal>> = {
        drop(root_config);
        None
    };
    let persistent_auth = Arc::new(PostgresAuthBackend::new_with_policy(
        store.as_ref().clone(),
        store.clone(),
        server_lab_id,
        environment_root_user_id,
        deployment_security.credential_policy(),
        deployment_security.login_identity_hmac_key().copied(),
    )?);
    let authenticators: Vec<Arc<dyn Authenticator>> = vec![
        Arc::new(LiveBootstrapAuthenticator::new(
            bootstrap_authenticator,
            persistent_auth.as_ref().clone(),
        )),
        persistent_auth.clone(),
    ];
    let authenticator = ChainedAuthenticator::new(authenticators);
    let mut state = AppState::new(
        store.clone(),
        Arc::new(authenticator),
        Arc::new(StoreJobRepository::new(store.clone())),
    )
    .with_sessions(persistent_auth, session_cookie)
    .with_deployment_security(deployment_security.clone())
    .with_user_governance(PostgresUserGovernance::new_with_policy(
        store.as_ref().clone(),
        server_lab_id,
        environment_root_user_id,
        deployment_security.credential_policy(),
    ));
    state.personal = personal_runtime.clone();
    if runtime.access_mode == RuntimeAccessMode::ReadWrite {
        state = state.with_technical_logs(Arc::new(PostgresTechnicalLogService::new(
            store.as_ref().clone(),
        )));
    }
    let state = configure_ai(
        state,
        store.clone(),
        &data_root,
        &runtime.recovery_inventory,
        runtime.access_mode == RuntimeAccessMode::ReadWrite && !staged,
    )
    .await?;
    let state = state.with_data_storage(DataFiles::new(data_root), attachment_root.clone());
    let cleanup_store: Arc<dyn MuriArcStore> = store.clone();
    let worker = permit.zip(local_instance);
    let ai_source_cleanup = (runtime.access_mode == RuntimeAccessMode::ReadWrite).then(|| {
        spawn_ai_source_cleanup(
            cleanup_store,
            server_lab_id,
            attachment_root,
            worker.map(|(_, id)| id),
        )
    });
    let ui_dir = env::var_os("MURIARC_UI_DIR").map(PathBuf::from);
    if ui_dir.is_none() {
        tracing::warn!("MURIARC_UI_DIR is not set; shared Web UI will not be served");
    }
    let state = state.with_runtime_compatibility(ui_dir.clone(), runtime.access_mode);
    let listen_on = if worker.is_some() {
        SocketAddr::new(bind_address.ip(), 0)
    } else {
        bind_address
    };
    let listener = tokio::net::TcpListener::bind(listen_on).await?;
    let router = application_router(state, ui_dir);
    if let Some((permit, id)) = worker {
        use axum::serve::ListenerExt;

        local_entry::announce(id, listener.local_addr()?)?;
        let listener = local_entry::Worker::new(listener, permit, id, personal);
        // Axum's TapIo adapter passes Listener::Addr into ConnectInfo even
        // for custom listeners. In personal mode this is the original peer.
        let listener = listener.tap_io(|_| {});
        let service = router.into_make_service_with_connect_info::<SocketAddr>();
        axum::serve(listener, service)
            .with_graceful_shutdown(async move {
                tokio::select! {
                    _ = shutdown_signal(stop_request) => {},
                    _ = local_entry::retired(id) => {},
                }
                if let Some(personal) = personal_runtime {
                    personal.shutdown();
                }
            })
            .await?;
    } else if let Some(personal) = personal_runtime {
        tracing::info!(address = %bind_address, "MuriArc personal service listening");
        let service = router.into_make_service_with_connect_info::<SocketAddr>();
        axum::serve(listener, service)
            .with_graceful_shutdown(async move {
                shutdown_signal(stop_request).await;
                personal.shutdown();
            })
            .await?;
    } else {
        tracing::info!(address = %bind_address, "MuriArc server listening");
        axum::serve(listener, router)
            .with_graceful_shutdown(shutdown_signal(stop_request))
            .await?;
    }
    if let Some(ai_source_cleanup) = ai_source_cleanup {
        stop_cleanup(ai_source_cleanup).await;
    }
    tracing::info!("MuriArc server shutdown completed");
    Ok(())
}

async fn stop_cleanup(task: tokio::task::JoinHandle<()>) {
    task.abort();
    let _ = task.await;
}

fn validate_local_controls(
    bind_address: SocketAddr,
    profile: DeploymentProfile,
    local_instance: Option<Uuid>,
    initialize_only: bool,
    bootstrap: bool,
) -> Result<(), &'static str> {
    if !bind_address.ip().is_loopback() || profile != DeploymentProfile::Private {
        return Err("native local controls require the private loopback profile");
    }
    if initialize_only != bootstrap
        || initialize_only == local_instance.is_some()
        || local_instance.is_some_and(|id| id.is_nil())
    {
        return Err("choose a fresh initialization or a local runtime without bootstrap");
    }
    Ok(())
}

async fn shutdown_signal(stop_request: Option<PathBuf>) {
    tokio::select! {
        _ = process_shutdown_signal() => {},
        _ = local_shutdown_request(stop_request) => {},
    }
    tracing::info!("shutdown requested; draining in-flight requests");
}

async fn local_shutdown_request(stop_request: Option<PathBuf>) {
    let Some(path) = stop_request else {
        return std::future::pending().await;
    };
    loop {
        if tokio::fs::symlink_metadata(&path)
            .await
            .is_ok_and(|metadata| metadata.is_file())
        {
            return;
        }
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    }
}

async fn process_shutdown_signal() {
    #[cfg(unix)]
    {
        let mut terminate =
            tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate())
                .expect("SIGTERM handler must install");
        tokio::select! {
            result = tokio::signal::ctrl_c() => {
                if let Err(error) = result {
                    tracing::error!(error = %error, "Ctrl-C shutdown listener failed");
                }
            }
            _ = terminate.recv() => {}
        }
    }
    #[cfg(not(unix))]
    if let Err(error) = tokio::signal::ctrl_c().await {
        tracing::error!(error = %error, "shutdown listener failed");
    }
}

fn spawn_ai_source_cleanup(
    store: Arc<dyn MuriArcStore>,
    lab_id: Uuid,
    attachment_root: PathBuf,
    worker: Option<Uuid>,
) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        if let Some(id) = worker {
            // Never run a sweep in an unpublished worker. The first tick on
            // a replacement is delayed to avoid overlapping a draining sweep.
            while !local_entry::selected(id).await {
                tokio::time::sleep(std::time::Duration::from_secs(1)).await;
            }
            tokio::time::sleep(std::time::Duration::from_secs(60)).await;
        }
        let files = AttachmentFiles::new(attachment_root);
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(60 * 60));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            // Tokio's first interval tick is immediate. Subsequent bounded
            // sweeps run hourly and never overlap.
            interval.tick().await;
            match cleanup_expired_ai_conversation_sources(
                store.as_ref(),
                &files,
                lab_id,
                chrono::Utc::now(),
                muriarc_core::MAX_AI_CONVERSATION_SOURCE_CLEANUP_BATCH,
                WriteSource::Web,
            )
            .await
            {
                Ok(report) => tracing::info!(
                    inspected = report.inspected,
                    discarded = report.discarded,
                    cleaned = report.cleaned,
                    conflicts = report.conflicts,
                    store_failures = report.store_failures,
                    object_failures = report.object_failures,
                    "completed bounded AI conversation source retention sweep"
                ),
                Err(error) => tracing::warn!(
                    error = %error,
                    "AI conversation source retention sweep could not list candidates"
                ),
            }
        }
    })
}

async fn configure_ai(
    state: AppState,
    store: Arc<PostgresStore>,
    data_root: &Path,
    recovery_inventory: &PersistentRecoveryInventory,
    allow_key_creation: bool,
) -> Result<AppState, Box<dyn Error>> {
    let encoded_key = match optional_secret_env("MURIARC_AI_MASTER_KEY")? {
        Some(value) => Zeroizing::new(value),
        None => {
            let path = env::var_os("MURIARC_AI_MASTER_KEY_FILE")
                .map(PathBuf::from)
                .unwrap_or_else(|| data_root.join("secrets/ai-master-key"));
            Zeroizing::new(load_or_create_ai_master_key_file(
                &path,
                allow_key_creation && recovery_inventory.encrypted_secret_records == 0,
            )?)
        }
    };
    let key_version = optional_positive_i32_env("MURIARC_AI_MASTER_KEY_VERSION", 1)?;
    let master_key = AiMasterKey::from_base64(encoded_key.as_str(), key_version)?;
    let providers = Arc::new(PostgresAiProviderStore::new(
        store.as_ref().clone(),
        master_key,
    ));
    let operations: Arc<dyn AiOperationStore> = store.clone();
    let model_profiles: Arc<dyn AiModelProfileStore> = store;
    tracing::info!(
        key_version,
        "shared AI runtime is enabled with profile-bound encrypted credentials; startup performed no data migration"
    );
    Ok(state.with_ai(operations, model_profiles, providers))
}

fn load_or_create_ai_master_key_file(
    path: &Path,
    allow_create: bool,
) -> Result<String, Box<dyn Error>> {
    match fs::read_to_string(path) {
        Ok(value) => return validated_master_key_file(value),
        Err(error) if error.kind() == ErrorKind::NotFound && allow_create => {}
        Err(error) if error.kind() == ErrorKind::NotFound => {
            return Err(format!(
                "deployment Master Key is missing and current mode forbids generating a replacement: {}",
                path.display()
            )
            .into());
        }
        Err(error) => return Err(error.into()),
    }

    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }

    let mut bytes = [0_u8; 32];
    OsRng.fill_bytes(&mut bytes);
    let encoded = general_purpose::STANDARD.encode(bytes);
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    match options.open(path) {
        Ok(mut file) => {
            file.write_all(encoded.as_bytes())?;
            file.write_all(b"\n")?;
            file.sync_all()?;
            tracing::warn!(
                path = %path.display(),
                "generated the stable deployment AI master key file; protect and back it up"
            );
            Ok(encoded)
        }
        Err(error) if error.kind() == ErrorKind::AlreadyExists => {
            let mut value = String::new();
            OpenOptions::new()
                .read(true)
                .open(path)?
                .read_to_string(&mut value)?;
            validated_master_key_file(value)
        }
        Err(error) => Err(error.into()),
    }
}

fn validated_master_key_file(value: String) -> Result<String, Box<dyn Error>> {
    let value = value.trim().to_owned();
    AiMasterKey::from_base64(&value, 1)?;
    Ok(value)
}

fn bootstrap_authenticator(
    root: &EnvironmentRootConfig,
) -> Result<StaticTokenAuthenticator, Box<dyn Error>> {
    let human_token = optional_secret_env("MURIARC_BOOTSTRAP_TOKEN")?;
    let mcp_token = optional_secret_env("MURIARC_BOOTSTRAP_MCP_TOKEN")?;
    if human_token.is_none() && mcp_token.is_none() {
        tracing::info!(
            "bootstrap bearer preview is disabled; persistent authentication remains available"
        );
        return Ok(StaticTokenAuthenticator::default());
    }

    if human_token.as_ref().is_some_and(|token| token.len() < 32) {
        return Err("MURIARC_BOOTSTRAP_TOKEN must contain at least 32 characters".into());
    }
    if mcp_token.as_ref().is_some_and(|token| token.len() < 32) {
        return Err("MURIARC_BOOTSTRAP_MCP_TOKEN must contain at least 32 characters".into());
    }
    if human_token.is_some() && human_token == mcp_token {
        return Err(
            "MURIARC_BOOTSTRAP_TOKEN and MURIARC_BOOTSTRAP_MCP_TOKEN must be different".into(),
        );
    }

    let lab_id = root.lab_id;
    let user_id = root.user_id;
    let display_name = root.user_display_name.clone();
    let mut entries = Vec::with_capacity(2);
    if let Some(token) = human_token {
        let principal = muriarc_server::AuthPrincipal::human(
            user_id,
            display_name.clone(),
            lab_id,
            [LabRole::LabAdmin],
        )
        .with_source(WriteSource::Api);
        entries.push((token, principal));
    }
    if let Some(token) = mcp_token {
        let principal = muriarc_server::AuthPrincipal::human(
            user_id,
            display_name,
            lab_id,
            [LabRole::LabAdmin],
        )
        .with_ai_scopes([AiScope::Read])
        .with_source(WriteSource::Mcp);
        entries.push((token, principal));
    }

    tracing::warn!(
        "bootstrap authentication is enabled for controlled preview only; replace it with persistent accounts and external tokens before production"
    );
    Ok(StaticTokenAuthenticator::new(entries)?)
}

fn environment_root_config(
    server_lab_id: Uuid,
    credential_policy: muriarc_server::CredentialPolicy,
) -> Result<EnvironmentRootConfig, Box<dyn Error>> {
    EnvironmentRootConfig::new_with_policy(
        server_lab_id,
        required_env("MURIARC_LAB_NAME")?,
        required_env("MURIARC_ROOT_USER_ID")?.parse::<Uuid>()?,
        required_env("MURIARC_ROOT_USER_EMAIL")?,
        required_env("MURIARC_ROOT_USER_NAME")?,
        required_env("MURIARC_ROOT_PASSWORD")?,
        credential_policy,
    )
    .map_err(Into::into)
}

fn deployment_security_policy() -> Result<DeploymentSecurityPolicy, Box<dyn Error>> {
    let profile = match env::var("MURIARC_DEPLOYMENT_PROFILE") {
        Err(env::VarError::NotPresent) => DeploymentProfile::Private,
        Ok(value) if value == "private" => DeploymentProfile::Private,
        Ok(value) if value == "cloudflare-public" => DeploymentProfile::CloudflarePublic,
        Ok(_) => {
            return Err("MURIARC_DEPLOYMENT_PROFILE must be private or cloudflare-public".into());
        }
        Err(error) => return Err(error.into()),
    };
    let external_api = if optional_bool_env("MURIARC_EXTERNAL_API_ENABLED", false)? {
        let hostname = required_env("MURIARC_EXTERNAL_API_HOSTNAME")?;
        let client_id = read_required_secret_file("MURIARC_CF_ACCESS_CLIENT_ID_FILE")?;
        let client_secret = read_required_secret_file("MURIARC_CF_ACCESS_CLIENT_SECRET_FILE")?;
        ExternalApiPolicy::cloudflare_service_token(
            hostname,
            client_id.as_bytes(),
            client_secret.as_bytes(),
        )?
    } else {
        for name in [
            "MURIARC_EXTERNAL_API_HOSTNAME",
            "MURIARC_CF_ACCESS_CLIENT_ID_FILE",
            "MURIARC_CF_ACCESS_CLIENT_SECRET_FILE",
        ] {
            if env::var_os(name).is_some() {
                return Err(format!(
                    "{name} must be unset while MURIARC_EXTERNAL_API_ENABLED is false"
                )
                .into());
            }
        }
        ExternalApiPolicy::disabled()
    };
    match profile {
        DeploymentProfile::Private => Ok(DeploymentSecurityPolicy::private(external_api)),
        DeploymentProfile::CloudflarePublic => {
            let encoded_key = read_required_secret_file("MURIARC_AUTH_RATE_LIMIT_KEY_FILE")?;
            let decoded = general_purpose::STANDARD
                .decode(encoded_key.as_bytes())
                .map_err(|_| "MURIARC_AUTH_RATE_LIMIT_KEY_FILE must contain base64")?;
            let key: [u8; 32] = decoded
                .try_into()
                .map_err(|_| "MURIARC_AUTH_RATE_LIMIT_KEY_FILE must decode to exactly 32 bytes")?;
            Ok(DeploymentSecurityPolicy::cloudflare_public(
                key,
                external_api,
            ))
        }
    }
}

fn read_required_secret_file(name: &'static str) -> Result<Zeroizing<String>, Box<dyn Error>> {
    let path = PathBuf::from(required_env(name)?);
    let value = Zeroizing::new(fs::read_to_string(&path)?);
    let trimmed = value.trim();
    if trimmed.is_empty() || trimmed.chars().any(char::is_control) {
        return Err(format!("secret file declared by {name} is empty or malformed").into());
    }
    Ok(Zeroizing::new(trimmed.to_owned()))
}

fn session_cookie_config() -> Result<SessionCookieConfig, Box<dyn Error>> {
    let secure = optional_bool_env("MURIARC_SESSION_COOKIE_SECURE", true)?;
    let ttl_hours = match env::var("MURIARC_SESSION_TTL_HOURS") {
        Ok(value) => value.parse::<i64>()?,
        Err(env::VarError::NotPresent) => 12,
        Err(error) => return Err(error.into()),
    };
    if !(1..=720).contains(&ttl_hours) {
        return Err("MURIARC_SESSION_TTL_HOURS must be between 1 and 720".into());
    }
    Ok(SessionCookieConfig::new(
        secure,
        Duration::hours(ttl_hours),
    )?)
}

fn optional_bool_env(name: &'static str, default: bool) -> Result<bool, Box<dyn Error>> {
    match env::var(name) {
        Err(env::VarError::NotPresent) => Ok(default),
        Ok(value) if matches!(value.as_str(), "true" | "1") => Ok(true),
        Ok(value) if matches!(value.as_str(), "false" | "0") => Ok(false),
        Err(error) => Err(error.into()),
        Ok(_) => Err(format!("{name} must be true, false, 1, or 0").into()),
    }
}

fn optional_positive_i32_env(name: &'static str, default: i32) -> Result<i32, Box<dyn Error>> {
    let value = match env::var(name) {
        Ok(value) => value.parse::<i32>()?,
        Err(env::VarError::NotPresent) => default,
        Err(error) => return Err(error.into()),
    };
    if value <= 0 {
        return Err(format!("{name} must be a positive integer").into());
    }
    Ok(value)
}

fn optional_secret_env(name: &'static str) -> Result<Option<String>, Box<dyn Error>> {
    match env::var(name) {
        Err(env::VarError::NotPresent) => Ok(None),
        Ok(value) if value.is_empty() => Ok(None),
        Ok(value) => Ok(Some(value)),
        Err(error) => Err(error.into()),
    }
}

fn required_env(name: &'static str) -> Result<String, Box<dyn Error>> {
    env::var(name).map_err(|_| format!("required environment variable {name} is not set").into())
}

#[cfg(test)]
mod ai_runtime_tests {
    use super::*;

    #[test]
    fn local_bootstrap_and_read_write_runtime_cannot_be_combined_or_exposed() {
        let addr = "127.0.0.1:1234".parse().unwrap();
        let public = "0.0.0.0:1234".parse().unwrap();
        let private = DeploymentProfile::Private;
        let instance = Some(Uuid::new_v4());
        assert!(validate_local_controls(addr, private, None, true, true).is_ok());
        assert!(validate_local_controls(addr, private, instance, false, false).is_ok());
        assert!(validate_local_controls(addr, private, Some(Uuid::nil()), false, false).is_err());
        assert!(validate_local_controls(addr, private, None, true, false).is_err());
        assert!(validate_local_controls(addr, private, instance, true, true).is_err());
        assert!(validate_local_controls(addr, private, instance, false, true).is_err());
        assert!(validate_local_controls(public, private, None, true, true).is_err());
        assert!(
            validate_local_controls(
                addr,
                DeploymentProfile::CloudflarePublic,
                instance,
                false,
                false
            )
            .is_err()
        );
    }

    #[tokio::test]
    async fn local_shutdown_requires_the_matching_regular_marker() {
        let home = tempfile::tempdir().unwrap();
        let path = home.path().join(format!(".stop-{}", Uuid::new_v4()));
        let timeout = std::time::Duration::from_millis(15);
        fs::write(home.path().join(".stop-other"), b"").unwrap();
        assert!(
            tokio::time::timeout(timeout, local_shutdown_request(None))
                .await
                .is_err()
        );
        fs::create_dir(&path).unwrap();
        assert!(
            tokio::time::timeout(timeout, local_shutdown_request(Some(path.clone())))
                .await
                .is_err()
        );
        fs::remove_dir(&path).unwrap();
        fs::write(&path, b"").unwrap();
        tokio::time::timeout(
            std::time::Duration::from_secs(2),
            local_shutdown_request(Some(path)),
        )
        .await
        .unwrap();
    }

    #[test]
    fn generated_master_key_is_stable_across_restarts() {
        let directory = tempfile::tempdir().unwrap();
        let path = directory.path().join("secrets/ai-master-key");
        let first = load_or_create_ai_master_key_file(&path, true).unwrap();
        let second = load_or_create_ai_master_key_file(&path, true).unwrap();
        assert_eq!(first, second);
        assert_eq!(general_purpose::STANDARD.decode(first).unwrap().len(), 32);
    }

    #[test]
    fn compose_starts_only_server_and_postgres_without_local_models() {
        let compose = include_str!("../../../docker-compose.yml").to_ascii_lowercase();
        assert!(compose.contains("  db:"));
        assert!(compose.contains("  server:"));
        assert!(!compose.contains("ollama"));
        assert!(!compose.contains("model pull"));
    }
}
