# MuriArc Personal for Windows

> English | [简体中文](PERSONAL_WINDOWS_cn.md)

Open the desktop window and local browser directly under the same Windows account. Both use the same database and attachment store. The other window updates automatically after each successful save.

**Unsigned development preview for synthetic data only.** Use a trusted Windows account. Keep real research data and personal keys out of this build. Keep both ports private.

## First start

1. Use Windows 10 or 11 x64 with .NET Framework 4.8 and the Microsoft Edge WebView2 Runtime. The package includes the database and application programs. No separate Docker, PostgreSQL or Python installation is required. Setup and local record keeping work offline.
2. Verify the ZIP SHA-256, then extract the entire folder to a permanent location on a local fixed drive. Keep the original program path and files after the first start.
3. Double-click MuriArc.exe to enter your personal workspace without entering credentials. The first run creates an empty database.
4. Use the third toolbar button or run MuriArc.exe --browser to open the same instance in your default browser. While the service is running, you can visit http://127.0.0.23:18723/ directly. Keep this exact host.
5. Add a synthetic cage on the desktop and watch it appear in the browser. Repeat in the opposite direction without refreshing.

## Live updates and access

Only saved records are shared. Unsubmitted forms, filters and navigation remain local to each window. Some views defer changes until editing finishes. If both windows edit a record and a revision conflict occurs, review the latest version before resubmitting.

At desktop width the top bar shows connection status. Open pages retry after a disconnect and read fresh data when the service returns. Failed writes are never resubmitted automatically. Start the service from either packaged entry if it is stopped.

Anyone using this unlocked Windows session can enter the workspace. Lock the PC when away. Sensitive actions still require their usual confirmation. For a password check use the leftmost toolbar button or MuriArc.exe --access in a private environment. Never share that console or its contents.

## Shutdown and backups

Closing a window leaves the service available to the other client. Save in both windows and use the rightmost toolbar button or MuriArc.exe --stop to confirm shutdown. Wait for the server and database to stop. Either entry starts the same instance again.

The default data directory is %LOCALAPPDATA%\MuriArc-Personal-Preview . After shutdown back up the entire directory and matching program package privately, including original path information. The directory contains configuration, keys, browser state, database and attachments. Never share it. An export or business snapshot alone is insufficient for recovery.

This is a private Server with PostgreSQL 17 on this PC. The Tauri Desktop SQLite database, other native web deployments and standard demonstrations are separate. There is no automatic adoption of those records. Never overwrite one database with another.

## Troubleshooting

- Start from the extracted program folder if the address is unavailable. Only 127.0.0.23 is used. The web port is 18723 and the database port is 55723. Never forward either port.
- If WebView2 is missing, use the browser entry. If ports are occupied, check for another instance. Do not terminate unidentified processes.
- For non-ASCII program paths the launcher verifies a separate MuriArc-Personal-Tools-* cache next to the data folder. It contains program files only. If the parent folder also has non-ASCII characters or error 17 appears, extract the program to an ASCII path such as D:\MuriArc before first use. Windows must be able to represent the data path in the system code page.
- If setup was interrupted or the package no longer matches, keep the directory and backups. Check free space, write permissions and the original package location. Do not delete configuration or overwrite data to force an upgrade.

## Custom data location

Open PowerShell in the program directory. Choose a new dedicated location and pass the same path to every command. Double-click entries always use the default directory. This option does not move existing data.

~~~powershell
.\MuriArc.exe "--home=D:\MuriArcData"
.\MuriArc.exe --browser "--home=D:\MuriArcData"
.\MuriArc.exe --access "--home=D:\MuriArcData"
.\MuriArc.exe --stop "--home=D:\MuriArcData"
~~~

## Developer build

Use a Windows x64 worktree with Rust, Node, pnpm 11.5.0, Python 3.12+ and an external CARGO_TARGET_DIR. Run Python with scripts/package_personal_windows.py --output D:\Build\MuriArc-Personal --cache D:\Build\Downloads . The output directory must be new. The builder checks pinned SHA-256 values for distribution dependencies. The first build needs network access or a populated download cache. Integrity checks do not replace release signing.

With Playwright Chromium installed, run Python with scripts/check_personal_windows.py --archive D:\Build\MuriArc-Personal.zip --output D:\Build\NewCheck . Use a trusted build from this worktree and a new directory. The test starts the original launcher, then builds a separate debugging window in the verification copy to verify automatic entry, rejection of untrusted origins, live two-way updates, unsaved forms, attachments and recovery after restart. Keep the retained test data private and never distribute the test copy.
