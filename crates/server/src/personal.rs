//! Personal-only bootstrap and change notices. A notice carries no record data.
//! Receivers read through the usual authenticated, scope-checked endpoints.
use std::{
    convert::Infallible,
    net::{Ipv4Addr, SocketAddr},
    time::Duration,
};

use axum::{
    extract::{Request, State},
    http::{HeaderMap, HeaderValue},
    middleware::Next,
    response::{
        Response, Sse,
        sse::{Event, KeepAlive},
    },
};
use futures_util::{Stream, stream};
use serde::Serialize;
use tokio::sync::watch;
use uuid::Uuid;

use crate::{ApiError, AppState, AuthPrincipal, EnvironmentRootConfig};

const HOST: &str = "127.0.0.23:18723";
const ORIGIN: &str = "http://127.0.0.23:18723";

#[derive(Clone, Copy, Default, Serialize)]
struct Notice {
    revision: u64,
    source: Option<Uuid>,
    topic: &'static str,
}

pub struct WindowsPersonal {
    pub(crate) owner: EnvironmentRootConfig,
    same_user: fn(SocketAddr, SocketAddr) -> bool,
    changes: watch::Sender<Option<Notice>>,
}

impl WindowsPersonal {
    pub const ADDRESS: SocketAddr =
        SocketAddr::new(std::net::IpAddr::V4(Ipv4Addr::new(127, 0, 0, 23)), 18723);

    pub fn new(
        owner: EnvironmentRootConfig,
        same_user: fn(SocketAddr, SocketAddr) -> bool,
    ) -> Self {
        Self {
            owner,
            same_user,
            changes: watch::channel(Some(Notice::default())).0,
        }
    }

    pub(crate) fn is_owner(&self, principal: &AuthPrincipal) -> bool {
        principal.lab_id == self.owner.lab_id
            && principal.user_id == self.owner.user_id
            && principal.is_environment_root()
    }

    pub(crate) async fn verify_entry(
        &self,
        headers: &HeaderMap,
        peer: SocketAddr,
    ) -> Result<(), ApiError> {
        if !peer.ip().is_loopback()
            || !trusted_origin(headers)
            || !single(headers, "origin", ORIGIN)
            || !single(headers, "sec-fetch-site", "same-origin")
            || !single(headers, "x-muriarc-personal", "open")
            || headers.contains_key("authorization")
        {
            return Err(ApiError::forbidden());
        }
        let check = self.same_user;
        if !tokio::task::spawn_blocking(move || check(peer, Self::ADDRESS))
            .await
            .unwrap_or(false)
        {
            return Err(ApiError::forbidden());
        }
        Ok(())
    }

    pub(crate) fn saved(&self, path: &str, source: Option<Uuid>) {
        let path = path.strip_prefix("/api/v1").unwrap_or(path);
        let topic = match path.trim_start_matches('/').split('/').next() {
            Some("auth" | "personal") => return,
            Some("admin") if path.starts_with("/admin/ai") => "ai",
            Some("cages" | "animals") => "registry",
            Some("attachments" | "library") => "attachments",
            Some("projects" | "admin") => "projects",
            Some("ai") => "ai",
            _ => "records",
        };
        self.changes.send_if_modified(|slot| {
            let Some(notice) = slot else { return false };
            notice.revision = notice.revision.wrapping_add(1);
            notice.source = source;
            notice.topic = topic;
            true
        });
    }

    pub fn shutdown(&self) {
        self.changes.send_replace(None);
    }
}

fn single(headers: &HeaderMap, name: &str, expected: &str) -> bool {
    let mut values = headers.get_all(name).iter();
    values.next().is_some_and(|value| value == expected) && values.next().is_none()
}

fn trusted_origin(headers: &HeaderMap) -> bool {
    single(headers, "host", HOST)
        && (!headers.contains_key("origin") || single(headers, "origin", ORIGIN))
        && !headers
            .keys()
            .any(|name| name == "forwarded" || name.as_str().starts_with("x-forwarded-"))
}

pub(crate) async fn local_origin(request: Request, next: Next) -> Result<Response, ApiError> {
    if !trusted_origin(request.headers()) {
        return Err(ApiError::forbidden());
    }
    // Prevent framing the workspace, without weakening or blocking the
    // sandboxed attachment and image previews served by the API.
    let workspace = !request.uri().path().starts_with("/api/");
    let mut response = next.run(request).await;
    if workspace {
        response
            .headers_mut()
            .insert("x-frame-options", HeaderValue::from_static("DENY"));
        response.headers_mut().append(
            "content-security-policy",
            HeaderValue::from_static("frame-ancestors 'none'"),
        );
    }
    Ok(response)
}

pub(crate) fn window_id(headers: &HeaderMap) -> Option<Uuid> {
    headers.get("x-muriarc-window")?.to_str().ok()?.parse().ok()
}

pub(crate) async fn changes(
    State(state): State<AppState>,
) -> Result<Sse<impl Stream<Item = Result<Event, Infallible>>>, ApiError> {
    let runtime = state.personal.as_ref().ok_or_else(ApiError::forbidden)?;
    let receiver = runtime.changes.subscribe();
    // Reconnect periodically to recheck the browser session. Never hold an
    // active response open when the Windows controller asks us to shut down.
    let deadline = tokio::time::Instant::now() + Duration::from_secs(300);
    let events = stream::unfold((receiver, true), move |(mut rx, initial)| async move {
        if !initial {
            tokio::time::timeout_at(deadline, rx.changed())
                .await
                .ok()?
                .ok()?;
        }
        let notice = (*rx.borrow_and_update())?;
        let event = Event::default().json_data(notice).ok()?;
        Some((Ok(event), (rx, false)))
    });
    Ok(Sse::new(events).keep_alive(KeepAlive::new().interval(Duration::from_secs(10))))
}

#[cfg(test)]
mod tests {
    use super::*;
    use muriarc_core::LabRole;

    fn test_runtime() -> WindowsPersonal {
        let owner = EnvironmentRootConfig::new(
            Uuid::new_v4(),
            "Personal",
            Uuid::new_v4(),
            "fixture@example.invalid",
            "Owner",
            Uuid::new_v4().simple().to_string(),
        )
        .unwrap();
        WindowsPersonal::new(owner, |_, _| true)
    }

    fn headers() -> HeaderMap {
        let mut h = HeaderMap::new();
        h.insert("host", HeaderValue::from_static(HOST));
        h.insert("origin", HeaderValue::from_static(ORIGIN));
        h.insert("sec-fetch-site", HeaderValue::from_static("same-origin"));
        h.insert("x-muriarc-personal", HeaderValue::from_static("open"));
        h
    }

    #[tokio::test]
    async fn personal_requires_direct_same_origin_account_and_loopback() {
        let mut runtime = test_runtime();
        let peer = "127.0.0.1:37001".parse().unwrap();
        assert!(runtime.verify_entry(&headers(), peer).await.is_ok());
        assert!(
            runtime
                .verify_entry(&headers(), "192.0.2.1:37001".parse().unwrap())
                .await
                .is_err()
        );
        for key in ["host", "origin", "sec-fetch-site", "x-muriarc-personal"] {
            let mut h = headers();
            h.remove(key);
            assert!(runtime.verify_entry(&h, peer).await.is_err());
            h.insert(key, HeaderValue::from_static("foreign"));
            assert!(runtime.verify_entry(&h, peer).await.is_err());
        }
        for key in [
            "authorization",
            "x-forwarded-for",
            "forwarded",
            "host",
            "origin",
        ] {
            let mut h = headers();
            h.append(key, HeaderValue::from_static("unexpected"));
            assert!(runtime.verify_entry(&h, peer).await.is_err());
        }
        runtime.same_user = |_, _| false;
        assert!(runtime.verify_entry(&headers(), peer).await.is_err());
    }

    #[test]
    fn local_service_and_browser_origins_match() {
        assert_eq!(WindowsPersonal::ADDRESS.to_string(), HOST);
        assert_eq!(format!("http://{HOST}"), ORIGIN);
    }

    #[tokio::test]
    async fn only_the_workspace_disallows_frames_and_preview_sandbox_survives() {
        use axum::{Router, body::Body, middleware, routing::get};
        use tower::ServiceExt;
        let app = Router::new()
            .route("/", get(|| async { "workspace" }))
            .route(
                "/api/v1/attachments/fixture/preview",
                get(|| async {
                    (
                        [("content-security-policy", "sandbox; default-src 'none'")],
                        "preview",
                    )
                }),
            )
            .layer(middleware::from_fn(local_origin));
        let request = |path: &str| {
            Request::builder()
                .uri(path)
                .header("host", HOST)
                .body(Body::empty())
                .unwrap()
        };
        let workspace = app.clone().oneshot(request("/")).await.unwrap();
        assert_eq!(workspace.headers()["x-frame-options"], "DENY");
        let preview = app
            .oneshot(request("/api/v1/attachments/fixture/preview"))
            .await
            .unwrap();
        assert_eq!(
            preview.headers()["content-security-policy"],
            "sandbox; default-src 'none'"
        );
        assert!(!preview.headers().contains_key("x-frame-options"));
    }

    #[test]
    fn requires_the_exact_personal_owner_and_lab() {
        let runtime = test_runtime();
        let principal = |id, lab| AuthPrincipal::human(id, "test", lab, [LabRole::LabAdmin]);
        let user = runtime.owner.user_id;
        let lab = runtime.owner.lab_id;
        assert!(!runtime.is_owner(&principal(user, lab)));
        assert!(runtime.is_owner(&principal(user, lab).with_credential_state(false, true)));
        assert!(
            !runtime.is_owner(&principal(Uuid::new_v4(), lab).with_credential_state(false, true))
        );
        assert!(
            !runtime.is_owner(&principal(user, Uuid::new_v4()).with_credential_state(false, true))
        );
    }

    #[tokio::test]
    async fn notices_are_revisioned_without_payloads_and_close_on_shutdown() {
        let runtime = test_runtime();
        let mut receiver = runtime.changes.subscribe();
        let source = Uuid::new_v4();
        runtime.saved("/auth/logout", Some(source));
        assert!(!receiver.has_changed().unwrap());
        runtime.saved("/api/v1/animals", Some(source));
        runtime.saved("/attachments/upload", None);
        receiver.changed().await.unwrap();
        let current = receiver.borrow_and_update().unwrap();
        assert_eq!(current.revision, 2);
        assert_eq!(current.source, None);
        assert_eq!(current.topic, "attachments");
        runtime.saved("/api/v1/projects/42/animals", Some(source));
        let current = receiver.borrow_and_update().unwrap();
        assert_eq!(current.source, Some(source));
        assert_eq!(current.topic, "projects");
        assert_eq!(
            serde_json::to_value(current)
                .unwrap()
                .as_object()
                .unwrap()
                .len(),
            3
        );
        runtime.shutdown();
        runtime.saved("/experiments", None);
        assert!(receiver.borrow().is_none());
    }
}
