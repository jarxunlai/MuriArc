# Security

> English | [简体中文](SECURITY_cn.md)

## Security status

This document describes implemented controls and mandatory deployment boundaries for the `1.0.0 / E0001 / permanent-upgrade` candidate source. It is not a claim that the physical RC or an external security audit has passed.

## Trust boundaries

Treat browser input, uploaded files, REST/MCP clients, model output, Provider responses, reverse-proxy headers, backup media, and update metadata as untrusted until validated by the owning boundary.

Desktop's passwordless local entry is only operator confirmation within a trusted OS account. Server is the account-security edition and requires authenticated, scoped access.

Windows Personal opts into a separate local Server entry. The launcher requires its fixed loopback address, Private profile and disabled external API. The server checks the exact Host and Origin, same-origin browser headers and the Windows user SID and session number of the direct TCP client. An unverifiable client is denied. Ordinary shared servers do not mount this entry. Invitation registration is unavailable in Personal.

During compatible updates the fixed listener gets the client address and port from the browser socket. It passes that tuple over a loopback connection checked against private per-launch values. The worker verifies ownership of the original connection to the fixed address in the Windows TCP table. Forwarding headers are refused. A preflight probe carries no browser identity and cannot sign in. Keep the installation's process control files private.

The server creates or resumes a regular session for the configured owner. The deployment password never goes to the page. Authorization, CSRF, audit, signing and sensitive-action verification still apply. An unlocked Windows session is trusted, so lock the computer when away. Live notices contain only a sequence, category and temporary window identifier. Clients reread records through the same authorized endpoints.

## Server identity and sessions

- Passwords are stored as Argon2id PHC hashes; plaintext passwords and hashes are never returned through administration APIs.
- Session and external-token plaintext is shown only where the protocol requires it. PostgreSQL stores digests, not reusable plaintext.
- Browser sessions use HttpOnly, SameSite cookies and a session-derived CSRF value. Production uses Secure cookies behind HTTPS.
- User, credential, membership, expiration, revocation, suspension, soft deletion, and forced-password-change state are read live, so governance changes take effect immediately.
- Public endpoints must not reveal whether an email exists. Account login backoff is HMAC-keyed and bounded, and is enabled only by the Cloudflare Public profile (`MURIARC_AUTH_RATE_LIMIT_KEY_FILE`). The Private profile has no application-level login throttling and must stay on a trusted network or behind a proxy that rate-limits `POST /api/v1/auth/login`.

`EnvironmentRoot` is declared by deployment configuration and reconciled transactionally. Its password is changed through deployment-secret rotation and restart, not a UI that can expose the existing credential. Root authority does not bypass project/lab data authorization.

## Private project invitations

The Private Server exposes invitation registration when PostgreSQL user governance is configured. The sign-in page checks the runtime capability. Uninvited visitors cannot create accounts. Cloudflare Public, Desktop and offline previews do not expose these endpoints. Limit both `POST /api/v1/auth/login` and `POST /api/v1/auth/register` at the private ingress. Exclude authentication and membership request and response bodies from logs.

- Issuing and revoking an invitation require a lab administrator's current browser session, CSRF and password. Project administrators, external tokens and AI have no invitation authority.
- Each code is bound to the lab, an email and one project. Plaintext is returned once. The database stores the digest. Codes expire in 24 hours. A lab may have up to 500 pending unexpired invitations. Revoke an outstanding invitation for the same email before replacing it.
- Redemption locks and rechecks the invitation, lab, project and issuer account, membership and credential revisions. Revoke and reissue after issuer changes. A single transaction creates a project viewer account, credential, membership and audit entries and consumes the code. Registration does not issue a session.
- Verify the recipient and deliver the code privately. The service sends no email and does not verify mailbox ownership. Expired, consumed, revoked and mismatched invitations return the same anonymous error.

## Authorization

Permissions are evaluated using actor identity, lab role, project role, resource relation, operation, and revision. External tokens can only narrow the human's effective permissions. Disabled external API mode unmounts or rejects bearer access before tool execution.

Project users see only explicitly assigned animals and related research records. Sharing a cage, lab, or attachment store is not sufficient authorization.

## AI Provider secrets

- **Server**: Provider secrets are encrypted per user/profile version with AES-256-GCM and identity-bound associated data. Master-key version rotation must decrypt and re-encrypt all existing ciphertext before activation.
- **Desktop**: API keys remain in the OS keyring; SQLite stores versioned opaque references, never the key.
- A Root, Editor, or Viewer profile cannot read or use another user's Provider configuration.
- API keys, passwords, sessions, CSRF, tokens, private signing keys, and decrypted Provider bodies are excluded from Debug output, Audit, normal logs, snapshots, and UI state.
- If encrypted rows exist, Server refuses to synthesize a replacement Master Key.

## AI execution controls

- No raw SQL, arbitrary URL fetching, arbitrary filesystem access, account/permission mutation, migration, or deployment control is exposed to the model.
- Tool schemas are fixed and bounded. Authorization and scope are checked again at execution time.
- Ask/Auto/Full autonomy never overrides human permission, project scope, researcher signing, reinforced approval, or operation-specific exclusions.
- Model writes become reviewable drafts. Animal transfer/death, deletion, bulk import, user governance, research signing, image evidence approval, and technical-log deletion remain human operations.
- Provider/model failures return stable sanitized diagnostics without echoing credentials, bodies, or internal database errors.

### Project-scoped assistant reviews

Cross-project conversations are read-only. A single-project conversation uses the current person's permissions. External tokens cannot use the new management tools. Changing a model or selecting Auto or Full does not grant additional permissions.

| Proposed action | Required permissions | Review and revalidation |
| --- | --- | --- |
| Register and assign an animal | Write animals and manage project assignments | Project, identifier, sex, strain and birth date. The initial cage is empty |
| Add an animal note | Write animals and read this project | Active assignment, animal revision and note text |
| Create a draft experiment | Write experiments | Researcher signature. An optional template must still be the same published version in the same lab |
| Create cohorts and enroll animals | Write experiments | Researcher signature. The review displays the seed, identifiers in each group and exclusions. Membership, revisions and the projection are checked again |
| Create a breeding pair | Manage breeding in the lab and read this project | Researcher signature. Recheck colony, members, roles, status, assignments and revisions. Mating and birth events require separate records |

Measurement draft access alone does not authorize grouping. Business changes, approval, audit and provenance share a transaction. A conflict rolls back the operation so the reviewer can inspect or reject the original draft. Summaries are request-scoped, carry no approval authority and cannot restore disabled history.

## Uploads, attachments, and private AI assets

File names are plain metadata, never paths or response headers. Uploads enforce independent size, extension, media, structure, pixel/frame, and decompression limits. Images are sanitized before model access. Object keys and hashes are verified before reads/removals; traversal and symbolic-link attacks fail closed.

Private AI images, sources, prompts, candidates, and jobs are owner-scoped. They do not enter project scope or business snapshots until a human creates an approved formal relation.

## Audit, Provenance, and logs

Formal business writes keep actor, source, revision, timestamp, Audit, and relevant Provenance. Audit is not a secret store: transport proofs, key material, private object paths, and sensitive Provider payloads are excluded.

Server technical access logs are separate from formal Audit/Provenance. Retention is count/day bounded and only Environment Root may preview policy changes or manually clean them. Formal Audit and Provenance are not subject to technical-log cleanup.

## Database and upgrade safety

Native development previews use a separate preview trust root. Verify the bootstrap package independently before accepting its pinned public root metadata. GitHub Releases is used for discovery only. The client bounds metadata size, checks Ed25519 signatures, expiration, parent hashes, platform and version through the project's TUF verifier, then verifies the download length, SHA-256, inventory and runtime compatibility. Only M0 workers and web assets with unchanged storage identity can switch. Updates cannot rewrite the installed launcher, verifier, database tools or trust root. Protect the private installation directory and control files. Keep the offline publishing key outside Git and distribution folders. Never upload it. Preview signatures confer no formal release or acceptance status.

Released migration files and checksums are immutable. Server/Desktop ordinary startup performs compatibility checks and does not silently migrate an existing stable database. Schema change, backup, isolated restore, Candidate verification, activation, and Write Lease changes belong to the upgrade control plane.

Database, attachments, data artifacts, configuration, generation manifest, key material, and AI state are one recovery set. Before first target write, a verified source generation may be restored atomically. After first write, automatic downgrade is forbidden; use a forward fix or an explicit operator-confirmed restore.

Never clear production data, hand-edit migration SQL, replace a Master Key, or delete an attachment volume to work around an upgrade failure.

## Network and deployment

- Keep PostgreSQL and internal service ports private.
- Publish the application on loopback by default and terminate TLS at a trusted reverse proxy or the documented Cloudflare Tunnel profile.
- Do not mount the Docker socket into `muriarc-server` or run it as the upgrade/backup authority.
- Enable Secure cookies and exact trusted origins for production.
- External REST/MCP access is disabled by default in the Cloudflare Public Profile and requires explicit host plus Cloudflare service-token controls when enabled.

See [Server deployment](DEPLOYMENT.md) and [Cloudflare Public Profile](CLOUDFLARE_PUBLIC_PROFILE.md).

## Reporting

Do not open a public issue containing real animal data, credentials, logs with identifiers, database/attachment archives, or update signing material. Use a private maintainer channel, provide the affected version and reproducible synthetic steps, and rotate any potentially exposed secret before sharing diagnostics.
