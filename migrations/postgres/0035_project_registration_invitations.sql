-- Server-only identity state. An invitation authorizes precisely one project
-- viewer. Role selection never comes from an unauthenticated request.
CREATE TABLE project_registration_invitations (
    id UUID PRIMARY KEY,
    lab_id UUID NOT NULL REFERENCES labs(id),
    project_id UUID NOT NULL REFERENCES projects(id),
    email TEXT NOT NULL CHECK (octet_length(email) BETWEEN 3 AND 320),
    code_digest BYTEA NOT NULL UNIQUE CHECK (octet_length(code_digest) = 32),
    issued_by UUID NOT NULL REFERENCES users(id),
    issuer_user_revision BIGINT NOT NULL CHECK (issuer_user_revision > 0),
    issuer_membership_id UUID NOT NULL REFERENCES memberships(id),
    issuer_membership_revision BIGINT NOT NULL CHECK (issuer_membership_revision > 0),
    issuer_credential_revision BIGINT NOT NULL CHECK (issuer_credential_revision > 0),
    expires_at TIMESTAMPTZ NOT NULL,
    accepted_by UUID REFERENCES users(id),
    accepted_at TIMESTAMPTZ,
    revoked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL,
    revision BIGINT NOT NULL CHECK (revision > 0),
    CHECK (expires_at > created_at),
    CHECK ((accepted_at IS NULL) = (accepted_by IS NULL)),
    CHECK (accepted_at IS NULL OR (revoked_at IS NULL AND accepted_at < expires_at))
);

CREATE INDEX idx_pending_project_registration
    ON project_registration_invitations(lab_id, email, expires_at)
    WHERE accepted_at IS NULL AND revoked_at IS NULL;

-- The shared installer also protects new identity tables with a Write Lease.
SELECT muriarc_install_write_fences();
