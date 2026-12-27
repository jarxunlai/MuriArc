//! Private lab onboarding. The only invitation grant is read access to one
//! project. Issuance and cancellation use the existing admin session + step-up.
use super::*;
use crate::{generate_secret_token, token_hash};
use chrono::Duration;
use tokio::sync::Semaphore;

const PREFIX: &str = "mri_";
const MAX_PENDING: i64 = 500;
static REGISTRATION_HASHES: Semaphore = Semaphore::const_new(3);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct InvitationSummary {
    pub id: Uuid,
    pub email: String,
    pub project_id: Uuid,
    pub project_name: String,
    pub expires_at: DateTime<Utc>,
    pub revision: i64,
}

// Only the creation response may carry plaintext. Do not derive Debug, Clone
// or use this response as an audit payload.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct IssuedInvitation {
    pub invitation: InvitationSummary,
    pub code: String,
}

pub(crate) struct RegisterWithInvitation {
    pub email: String,
    pub display_name: String,
    pub code: SensitivePassword,
    pub password: SensitivePassword,
}

impl PostgresUserGovernance {
    pub(crate) async fn pending_invitations(
        &self,
        actor: &AuthPrincipal,
        method: AuthenticationMethod,
    ) -> Result<Vec<InvitationSummary>, UserGovernanceError> {
        self.ensure_admin_claim(actor, method)?;
        self.ensure_live_admin_session(actor, method).await?;
        let rows = sqlx::query(
            "SELECT i.id, i.email, i.project_id, p.name, i.expires_at, i.revision
             FROM project_registration_invitations i
             JOIN projects p ON p.id = i.project_id AND p.lab_id = i.lab_id
             WHERE i.lab_id = $1 AND i.accepted_at IS NULL AND i.revoked_at IS NULL
             AND i.expires_at > now() ORDER BY i.created_at DESC, i.id LIMIT $2",
        )
        .bind(self.lab_id)
        .bind(MAX_PENDING)
        .fetch_all(self.postgres.pool())
        .await
        .map_err(database)?;
        Ok(rows
            .into_iter()
            .map(|row| InvitationSummary {
                id: row.get("id"),
                email: row.get("email"),
                project_id: row.get("project_id"),
                project_name: row.get("name"),
                expires_at: row.get("expires_at"),
                revision: row.get("revision"),
            })
            .collect())
    }

    pub(crate) async fn issue_invitation(
        &self,
        context: &AdminMutationContext<'_>,
        email: &str,
        project_id: Uuid,
    ) -> Result<IssuedInvitation, UserGovernanceError> {
        self.ensure_admin_claim(context.actor, context.authentication)?;
        let email = email.trim().to_ascii_lowercase();
        validate_email(&email)?;
        if !email.split_once('@').is_some_and(|(local, host)| {
            !local.is_empty() && !host.is_empty() && !host.contains('@')
        }) {
            return Err(UserGovernanceError::Validation(
                "invalid invitation email".into(),
            ));
        }
        let verified = self.verify_step_up(context).await?;
        let mut tx = self.postgres.pool().begin().await.map_err(database)?;
        self.lock_and_validate_actor(&mut tx, context, &verified)
            .await?;
        let project_name: String = sqlx::query_scalar(
            "SELECT name FROM projects WHERE id = $1 AND lab_id = $2
             AND status = 'active' AND deleted_at IS NULL FOR SHARE",
        )
        .bind(project_id)
        .bind(self.lab_id)
        .fetch_optional(&mut *tx)
        .await
        .map_err(database)?
        .ok_or(UserGovernanceError::NotFound)?;
        let (total, duplicate): (i64, bool) = sqlx::query_as(
            "SELECT count(*), count(*) FILTER (WHERE email = $2) > 0
             FROM project_registration_invitations WHERE lab_id = $1
             AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now()",
        )
        .bind(self.lab_id)
        .bind(&email)
        .fetch_one(&mut *tx)
        .await
        .map_err(database)?;
        if duplicate || total >= MAX_PENDING {
            return Err(UserGovernanceError::Conflict(
                "revoke the existing invitation or free a pending invitation slot".into(),
            ));
        }
        let existing: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM users WHERE lab_id = $1 AND email = $2)",
        )
        .bind(self.lab_id)
        .bind(&email)
        .fetch_one(&mut *tx)
        .await
        .map_err(database)?;
        if existing {
            return Err(UserGovernanceError::Conflict(
                "account already exists".into(),
            ));
        }
        let code = generate_secret_token(PREFIX).map_err(|_| UserGovernanceError::Unavailable)?;
        let now = Utc::now();
        let invitation = InvitationSummary {
            id: Uuid::new_v4(),
            project_id,
            project_name,
            email,
            revision: 1,
            expires_at: now + Duration::hours(24),
        };
        let inserted = sqlx::query(
            "INSERT INTO project_registration_invitations
             (id, lab_id, project_id, email, code_digest, issued_by, issuer_user_revision,
              issuer_membership_id, issuer_membership_revision, issuer_credential_revision,
              created_at, updated_at, expires_at, revision)
             SELECT $1, u.lab_id, $2, $3, $4, u.id, u.revision, m.id, m.revision,
                    c.revision, $5, $5, $6, 1
             FROM users u JOIN user_credentials c ON c.user_id = u.id
             JOIN memberships m ON m.lab_id = u.lab_id AND m.user_id = u.id
             WHERE u.id = $7 AND u.lab_id = $8 AND m.lab_role = 'lab_admin'
             AND m.project_id IS NULL AND m.deleted_at IS NULL AND NOT c.must_change_password",
        )
        .bind(invitation.id)
        .bind(project_id)
        .bind(&invitation.email)
        .bind(token_hash(&code).as_slice())
        .bind(now)
        .bind(invitation.expires_at)
        .bind(context.actor.user_id)
        .bind(self.lab_id)
        .execute(&mut *tx)
        .await
        .map_err(database)?;
        if inserted.rows_affected() != 1 {
            return Err(UserGovernanceError::Forbidden);
        }
        write_audit(
            &mut tx,
            context,
            None,
            "project_invitation",
            invitation.id,
            "create",
            "auth.invitation.issued",
            None,
            Some(
                json!({"project_id": project_id, "role":"viewer", "revision":1,
                "expires_at":invitation.expires_at}),
            ),
            now,
        )
        .await?;
        tx.commit().await.map_err(database)?;
        Ok(IssuedInvitation { invitation, code })
    }

    pub(crate) async fn revoke_invitation(
        &self,
        context: &AdminMutationContext<'_>,
        id: Uuid,
        expected_revision: i64,
    ) -> Result<(), UserGovernanceError> {
        self.ensure_admin_claim(context.actor, context.authentication)?;
        let verified = self.verify_step_up(context).await?;
        let mut tx = self.postgres.pool().begin().await.map_err(database)?;
        self.lock_and_validate_actor(&mut tx, context, &verified)
            .await?;
        let now = Utc::now();
        let updated: Option<Uuid> = sqlx::query_scalar(
            "UPDATE project_registration_invitations SET revoked_at = $1, updated_at = $1,
             revision = revision + 1 WHERE id = $2 AND lab_id = $3 AND revision = $4
             AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > $1 RETURNING project_id",
        ).bind(now).bind(id).bind(self.lab_id).bind(expected_revision)
            .fetch_optional(&mut *tx).await.map_err(database)?;
        let project_id = updated.ok_or_else(|| stale("invitation"))?;
        write_audit(
            &mut tx,
            context,
            None,
            "project_invitation",
            id,
            "update",
            "auth.invitation.revoked",
            Some(json!({"revision": expected_revision})),
            Some(json!({"project_id":project_id, "revoked_at":now,"revision":expected_revision+1})),
            now,
        )
        .await?;
        tx.commit().await.map_err(database)
    }

    pub(crate) async fn register_invited(
        &self,
        request: RegisterWithInvitation,
        metadata: &RequestMetadata,
    ) -> Result<(), UserGovernanceError> {
        let code = request.code.expose().trim();
        if !code.starts_with(PREFIX)
            || code.len() != PREFIX.len() + 43
            || !self.credential_policy.accepts(request.password.expose())
            || request.password.expose() == code
        {
            return Err(UserGovernanceError::NotFound);
        }
        let digest = token_hash(code);
        let email = request.email.trim().to_ascii_lowercase();
        validate_email(&email)?;
        // Do not run expensive password hashing for random registration attempts.
        // This preflight confers no authority. All checks are repeated under lock.
        let live: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM project_registration_invitations
             WHERE code_digest = $1 AND lab_id = $2 AND email = $3
             AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now())",
        )
        .bind(digest.as_slice())
        .bind(self.lab_id)
        .bind(&email)
        .fetch_one(self.postgres.pool())
        .await
        .map_err(database)?;
        if !live {
            return Err(UserGovernanceError::NotFound);
        }
        let permit = REGISTRATION_HASHES
            .try_acquire()
            .map_err(|_| UserGovernanceError::Unavailable)?;
        let policy = self.credential_policy;
        let password_hash = tokio::task::spawn_blocking(move || {
            let _permit = permit;
            hash_password_with_policy(request.password.expose(), policy).map(Zeroizing::new)
        })
        .await
        .map_err(|_| UserGovernanceError::Unavailable)?
        .map_err(|_| UserGovernanceError::Unavailable)?;
        let mut tx = self.postgres.pool().begin().await.map_err(database)?;
        sqlx::query("SELECT pg_advisory_xact_lock($1)")
            .bind(GOVERNANCE_LOCK_ID)
            .execute(&mut *tx)
            .await
            .map_err(database)?;
        // A changed issuer account, credential or grant cannot authorize a new user.
        let (id, project_id): (Uuid, Uuid) = sqlx::query_as(
            "SELECT i.id, i.project_id FROM project_registration_invitations i
             JOIN users u ON u.id = i.issued_by AND u.lab_id = i.lab_id AND u.revision = i.issuer_user_revision
             JOIN memberships m ON m.id = i.issuer_membership_id AND m.lab_id = i.lab_id
                  AND m.user_id = u.id AND m.revision = i.issuer_membership_revision
             JOIN user_credentials c ON c.user_id = u.id AND c.revision = i.issuer_credential_revision
             JOIN projects p ON p.id = i.project_id AND p.lab_id = i.lab_id
             WHERE i.code_digest = $1 AND i.lab_id = $2 AND i.email = $3
               AND i.accepted_at IS NULL AND i.revoked_at IS NULL AND i.expires_at > clock_timestamp()
               AND u.status = 'active' AND u.deleted_at IS NULL AND NOT c.must_change_password
               AND m.project_id IS NULL AND m.lab_role = 'lab_admin' AND m.deleted_at IS NULL
               AND p.status = 'active' AND p.deleted_at IS NULL
             FOR UPDATE OF i FOR SHARE OF u, m, c, p",
        ).bind(digest.as_slice()).bind(self.lab_id).bind(&email)
            .fetch_optional(&mut *tx).await.map_err(database)?.ok_or(UserGovernanceError::NotFound)?;
        let now = Utc::now();
        let user = User::new(self.lab_id, email, request.display_name, now)
            .map_err(|_| UserGovernanceError::NotFound)?;
        let actor = AuthPrincipal::human(user.id, &user.display_name, self.lab_id, []);
        let audit = GovernanceAudit {
            actor: &actor,
            metadata,
        };
        self.insert_account(
            &mut tx,
            audit,
            AccountProvision {
                user,
                password_hash,
                must_change_password: false,
                lab_role: None,
                project_roles: vec![InitialProjectRole {
                    project_id,
                    role: ProjectRole::Viewer,
                }],
            },
        )
        .await?;
        let accepted = sqlx::query(
            "UPDATE project_registration_invitations SET accepted_at = $1, accepted_by = $2,
             updated_at = $1, revision = revision + 1 WHERE id = $3 AND lab_id = $4
             AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > clock_timestamp()",
        )
        .bind(now)
        .bind(actor.user_id)
        .bind(id)
        .bind(self.lab_id)
        .execute(&mut *tx)
        .await
        .map_err(database)?;
        if accepted.rows_affected() != 1 {
            return Err(UserGovernanceError::NotFound);
        }
        write_audit(&mut tx, audit, None, "project_invitation", id, "update",
            "auth.invitation.accepted", Some(json!({"revision":1})),
            Some(json!({"project_id":project_id,"accepted_by":actor.user_id,"role":"viewer","revision":2})), now).await?;
        tx.commit().await.map_err(database)
    }
}
