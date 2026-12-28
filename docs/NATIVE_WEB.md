# MuriArc native web preview

> English | [简体中文](NATIVE_WEB_cn.md)

The Windows x64 and Linux packages each include Axum, the responsive Vue client, a controller and synthetic fixture definitions. Use the same browser client on computers, tablets and phones. No container runtime or mobile app is required. If a lab service already exists, use the address and personal account supplied by its administrator.

**Use this unsigned development preview with synthetic data only.** Keep real research records and personal credentials out of it. Keep the application directory, private data directory and Git checkout separate. Installation creates a fresh private PostgreSQL 17 cluster. It never takes over an existing database service.

## See the interface first

Double-click `MuriArc-Preview.html` in the extracted package. Browse cages, animal records and experiments offline with an in-memory sample. Reload to reset edits. This file needs no account, terminal or database. Use the server for shared access and membership management.

## One server for the lab

Install on one host. Give each member the same HTTPS address and an individual account. Start the intranet evaluation with an empty lab and `-SecureCookie` (Linux: `--secure-cookie`). See the private proxy setup below. Use only synthetic records during evaluation.

1. As an administrator, create a project under Experiments. Open Members, choose Invite to register, specify the member’s email and one project, and confirm with your own password.
2. The code appears once. Share it privately with the intended person. No email is sent automatically. Codes are bound to an address and valid for one use within 24 hours. Revoke a lost code in the pending list before replacing it.
3. The member selects invitation registration on the sign-in page, enters the invited email, name, code and a personal password, then signs in. The initial grant is viewer access to that project and its explicitly assigned records.
4. Refresh Members to adjust project roles, add projects, revoke access or suspend an account. Suspension invalidates existing sessions. Existing users do not need to register again.
5. Visitors cannot join without an invitation. Administrators can still create an account with a temporary password and require a change at first login. Invitation registration is available on Private Server deployments with account governance enabled.

## Windows x64

Use PowerShell 7 and Python 3.12 or newer. When invoked from Windows PowerShell 5.1, the launcher delegates to the installed `C:\Program Files\PowerShell\7\pwsh.exe`. The launcher also recognizes an interpreter installed through uv. From the unpacked program directory, the following commands download the pinned [EDB binary archive](https://www.enterprisedb.com/download-postgresql-binaries), verify its size and SHA256, seed standard-v1 data and start the service.

```powershell
.\MuriArc.ps1 install -DownloadPostgres -Demo
.\MuriArc.ps1 show-access
.\MuriArc.ps1 open
```

For existing PostgreSQL 17 tools, substitute `-PgBin 'C:\Program Files\PostgreSQL\17\bin'` for `-DownloadPostgres`. Omit `-Demo` to start with an empty lab. The default data directory is `%LOCALAPPDATA%\MuriArc-Web-Preview`. For a custom location, append `-DataHome 'D:\MuriArc-Test'` to every command. Set two distinct free ports with `-Port` and `-DbPort` on first install.

## Linux

Use a non-root account with a Linux package, Python 3.12 or newer, and PostgreSQL 17 client and server tools. Run from the program directory.

```bash
export MURIARC_NATIVE_HOME="$HOME/.local/share/muriarc-web-preview"
./run.sh install --pg-bin /usr/lib/postgresql/17/bin --demo
./run.sh show-access
./run.sh open
```

Use `./run.sh status` on a headless host. Omit `--demo` for an empty lab. Set `--port` and `--db-port` on first install to change the defaults. Keep the same `MURIARC_NATIVE_HOME` for subsequent commands.

## First evaluation

1. Run `show-access` in a private local console. The command refuses redirection. Default ports are 8787 for the web service and 55487 for PostgreSQL, both on loopback. Fresh labs use `127.0.0.1` and demonstrations use `localhost` in browser links. Choose different ports for each instance and retain the displayed hostnames to keep the two logins separate. Use separate browser profiles for multiple instances of the same kind.
2. Keep the standard synthetic baseline intact. Make manual changes only in its designated sandbox. Use a separate empty installation for global registration, model, import and administrative tests.
3. In an empty lab, open Experiments, create a project, publish a template and create an experiment. Select the project at the top. Use `Ctrl+K` or `Cmd+K` to find animal registration. Choose explicit assignment for project visibility. Continuous entry retains strain and cage and requires confirmation for each animal. Enter `@` followed by an identifier or strain to open a record within the active scope. On a phone, use the search icon and select the animal lookup.
4. Paste a table with column headers into animal registration or measurement import. Use `Ctrl+Enter` or `Cmd+Enter` to validate without writing. Check the experiment, animal, metric, value, unit and timestamp before confirming. Imported measurements remain unsigned drafts. In a worksheet, save and advance skips filled cells and animals that have exited.
5. Open the AI workspace to configure a model in personal settings. Use synthetic data and a local mock for evaluation. Choose the assistant project separately. Cross-project chats are read-only. Registrations and notes require a review, while experiment plans, grouping and breeding pairs require researcher signatures. Verify the template version, included and excluded animals and pair membership. Summaries affect only the model request. Earlier messages remain available.

## Daily operation

Replace `install` with an action below, keeping your data directory setting and omitting other installation options.

| Action | Behavior |
| --- | --- |
| `open` | Start if necessary, check the service and open the default browser |
| `start` | Check package integrity, start and verify database role restrictions, readiness, compressed assets and anonymous access denial |
| `status` | Show web and database state and the address. Exit code 3 indicates the service is not ready |
| `check` | Verify the running service |
| `stop` | Drain HTTP requests, stop this installation's database and retain all data |
| `show-access` | Display the generated login only on a private console |

Keep the original package in place. Ordinary startup disables migration and external tokens. Installation refuses existing data directories. Preserve a failed setup for diagnosis and use another fresh directory. An `install-pending.json` file indicates incomplete initialization. To back up, stop the service and retain the complete data directory with the matching package and PostgreSQL tool version. A business snapshot cannot restore the full instance. Keep configuration, credentials, logs and data private.

## Updating an existing installation

Use a trusted native preview for the same platform with synthetic data. The administrator updates each installation separately. Members keep their original address. Keep a recoverable backup, check the new archive SHA-256 and extract to a new permanent location alongside the original. **Run the update from the new directory with the existing data home.** Never run `install` again against that home.

~~~powershell
.\MuriArc.ps1 update -DataHome 'D:\MuriArc-Test'
~~~

On Linux, keep the same `MURIARC_NATIVE_HOME` and run `./run.sh update` from the new directory. Omit `-DataHome` for the default Windows home. Run once per home, including when several labs share one package.

| Result | Next action |
| --- | --- |
| `Staged` | The original service is untouched. At the next normal shutdown, save work, run `stop` from the old directory, then `start` from the new one. If already stopped, just start from the new directory. Initial adoption includes a normal restart interval. |
| `Updated` | New connections use the replacement while existing requests finish. Keep editing, then save and refresh for the new page. Use the new directory for `check`, `status`, and future starts and stops. |
| Check failed | A failure before publication leaves the original service in place. Keep both packages and the data. Check the path, version, free space and permissions. If verification fails after publication, check status from the new directory. Never force a downgrade or edit the database. |

The only recognized earlier packages are the shipped Windows and Linux team builds from `73cc13e`. They own the browser port directly and need one normal restart. The controller refuses `f9746ad` and unknown packages. Later compatible builds verify the inventory, database, UI, compressed assets and anonymous denial before a local listener switches new connections. The previous worker drains requests. PostgreSQL, sessions, attachments, accounts and the data generation stay in place. Budget space for retained browser assets and memory for both workers during handover.

Online replacement requires the **same application compatibility version, epoch, backend digest, gateway contract and update protocol**. Publishers must preserve compatibility with open pages. The controller never alters tables, resets keys or automatically reverses a published switch. Changes to data identity or schema require a separate maintenance and recovery plan. Docker, managed releases and SQLite Desktop retain their own upgrade paths.

## Automatic GitHub Releases updates

Packages with `update-root.json` enable automatic updates. After the one-time adoption above, keep that program directory and the same URL. The service checks public releases of `jarxunlai/MuriArc` in the background about five seconds after startup, then every 15 to 16.5 minutes. Only newer `native-preview-vX.Y.Z` releases with both matching platform assets are eligible. The native build number advances separately from the database compatibility version. No account, GitHub token, scheduled task or per-release operator action is required on clients. Use `status` for the active build and previous check.

The updater verifies signed metadata and the download before replacing a compatible Server worker and web assets. The launcher, PostgreSQL tools, fixed listener, data, configuration, keys and attachments remain local. Existing pages keep their state. New navigations use the new UI. Network, storage, authentication or compatibility failures before publication leave the existing service running. Failed checks retry with backoff. The watcher exits on stop. Restarts use the last activated build. Create an empty `updates-paused` file in the private data home to suspend future checks. Remove the file to resume on the next poll.

The bootstrap remains a development preview. Verify its source independently. Trust originates in its public root metadata. Keep verified releases and retained browser assets in the private data directory. Packages without root metadata continue to support offline operation.

## Phones and private networks

On a phone, `127.0.0.1` refers to the phone itself. For several devices the administrator must set up a trusted private HTTPS proxy on the server host. Forward the site and API under one origin to the loopback web port, rate-limit sign-in requests and keep the database port private. Install with `-SecureCookie` or `--secure-cookie` and use the proxy's HTTPS address. This flag sets the Secure cookie attribute. It does not create a certificate or a reverse proxy. Keep the preview off the public Internet.

The bundled `nginx-lab.conf.example` can be included inside the Nginx `http` block. It defaults to loopback. Configure the private listen address, DNS name, trusted certificate paths, network allow-list and local backend port together. It rate-limits login and registration and disables proxy caching and response buffering. Use your institution’s certificate and network policies. Verify that approved clients can sign in, other devices are denied, and the database port stays private.

## Building and verifying

Initialize the operator's private external directory once with `python scripts/native_update_release.py init --private-dir <private-directory>`. Send only public `root.json` to build hosts. Never publish the private key. Add `--update-root <public-root.json> --build-version 0.1.0` to the web or personal packager. Keep the same trust root.

Use a compatible source tree to run `python scripts/native_update_release.py prepare --private-dir <private-directory> --version 0.1.1 --bundle <new-program-directory> --output <fresh-directory>`. Repeat `--bundle` to include multiple platforms in one command. Only distribute reviewed, compatible builds. Attach each generated `.zip` and `.tuf.json` pair unchanged to the same GitHub prerelease draft tagged `native-preview-v0.1.1`. Clients detect the release after publication. Never reuse a version. Metadata expires after 90 days. Publish a higher build when needed. The script creates files locally and leaves publication to the owner.

Run `python scripts/check_native_auto.py --bundle <automatic-build> --pg-bin <PG17-bin> --output <fresh-directory>` for two automatic updates using a private copy, independent test root, simulated local Releases endpoint and accelerated polling. The distributed client has no mirror or key override.

Run `python scripts/check_native_update.py --bundle <current-native-package> --pg-bin <PG17-bin> --output <new-directory>` with Chromium installed. A fresh synthetic installation exercises a failed candidate, authenticated reads throughout the switch, an in-flight write, an unsaved form, earlier assets and restart readback. Keep the resulting directory private.

Use `pnpm --dir ui run build:preview` to generate `ui/preview/MuriArc-Preview.html` separately from the server's static assets. With the three Playwright browsers installed, run `pnpm --dir ui run test:preview` for offline navigation and reset checks.

On Linux, use an unprivileged account to run `python3 scripts/check_team_proxy.py --bundle <package> --home <new-directory> --pg-bin <PG17-bin> --nginx <nginx-executable>` with OpenSSL available. It uses only loopback and a temporary test certificate for HTTPS, registration, simultaneous session isolation, request limiting, logout and write denial. It does not change system certificates, DNS or existing Nginx services.

Prepare the Rust and Node toolchains, pnpm 11.5.0 and an external Cargo target as described in the worktree environment guide. Run `python scripts/package_native_web.py --output <new-package-directory>` on each platform. The package inventory detects changed files. Formal distribution requires signing.

With Playwright Chromium installed, run `python scripts/check_native_web.py --bundle <package> --home <new-test-directory> --pg-bin <PostgreSQL-17-bin>` from the same worktree. The suite requires a new directory. It uses generated test accounts and a loopback model mock to verify sign-in, animal registration, import, experiments, draft approval, restart, persistence, invitations, admin provisioning, suspension and audit records. It stops the service and retains the test directory. The default also checks touch navigation on Chromium. With all three Playwright engines installed, add `--mobile-browsers chromium webkit firefox` to exercise record lookup, reload and logout on each engine. The installation checks cover database adoption refusal and cookie attributes. No HTTPS proxy is installed. A busy disk may take several minutes to complete a PostgreSQL checkpoint. The controller waits up to ten minutes before reporting a pending shutdown.

Two optional modes require separate fresh directories and distinct port pairs. After verification, start the same package with the corresponding data directory.

- `--standard` installs standard-v1, signs in and verifies project, cage, animal, experiment and measurement counts against the fixture manifest. The browser permits only reads, sign-in and logout. No assistant is provisioned.
- `--seed-sandbox` starts empty, then uses the web UI to create a synthetic project, a published template, an experiment, four animals, worksheet observations and draft measurements. It restarts the service and reads the records back. This workspace supports manual edits without configuring a model.
