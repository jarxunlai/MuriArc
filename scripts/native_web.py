"""Local native MuriArc web controller for unsigned preview bundles (Python 3.12+)."""

from __future__ import annotations

import argparse
import contextlib
import gzip
import hashlib
from http.client import IncompleteRead
import json
import os
from pathlib import Path
import platform
import re
import secrets
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import uuid
import webbrowser
import zipfile

BUNDLE = Path(__file__).resolve().parent
WINDOWS = os.name == "nt"
SUFFIX = ".exe" if WINDOWS else ""
HOST = "127.0.0.1"
PERSONAL_WINDOWS = False
PG_URL = "https://get.enterprisedb.com/postgresql/postgresql-17.12-4-windows-x64-binaries.zip"
PG_BYTES = 386_261_230
PG_SHA256 = "a8cc32b7b87f849fe02f53a07a08f5f3fea1941bd607d347f1454e0502806a08"
PG_OWNER = "muriarc_owner"
PG_APP = "muriarc_web"
DATABASE = "muriarc"
HIDDEN = subprocess.CREATE_NO_WINDOW if WINDOWS else 0


class LocalError(Exception):
    pass


def require(condition, message):
    if not condition:
        raise LocalError(message)


def environment():
    # Never inherit another lab's settings, connection selectors or bootstrap tokens.
    return {k: v for k, v in os.environ.items()
            if not k.upper().startswith(("MURIARC", "PG", "RUST_LOG", "RUST_BACKTRACE"))}


def command(args, *, env=None, data=None, timeout=180, check=True, capture=True):
    result = subprocess.run([str(a) for a in args], env=env or environment(),
                            input=data, stdin=None if data is not None else subprocess.DEVNULL,
                            stdout=subprocess.PIPE if capture else subprocess.DEVNULL,
                            stderr=subprocess.PIPE if capture else subprocess.DEVNULL,
                            creationflags=HIDDEN, timeout=timeout)
    if check and result.returncode:
        # No child output or arguments here. They can include connection details.
        raise LocalError(f"{Path(args[0]).name} failed (exit {result.returncode}). "
                         "Check tool versions, permissions, available ports and storage.")
    return result


def plain(path):
    return not path.is_symlink() and not (WINDOWS and path.is_junction())


def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def verify_bundle():
    require(plain(BUNDLE / "bundle.json"), "Refusing linked manifest.")
    metadata = json.loads((BUNDLE / "bundle.json").read_text(encoding="utf-8"))
    require(metadata["format"] == 1 and metadata["platform"] == sys.platform,
            "Wrong platform or bundle version.")
    require(re.fullmatch(r"[a-f0-9]{40}", metadata["source_commit"]), "Invalid source revision.")
    # Check integrity, not authenticity. This is an unsigned local build.
    files = {}
    for path in BUNDLE.rglob("*"):
        require(plain(path), "Refusing linked bundle content.")
        if path.is_file() and path != BUNDLE / "bundle.json":
            files[path.relative_to(BUNDLE).as_posix()] = digest(path)
    required = {"native_web.py", "ui/index.html", f"bin/muriarc-server{SUFFIX}",
                f"bin/muriarc-standard-fixture{SUFFIX}", "LICENSE", "NOTICE"}
    require(required.issubset(files) and files == metadata["files"],
            "Bundle contents changed. Use an intact package.")
    return metadata


def safe_home(home):
    home = home.expanduser().absolute()
    require(".." not in home.parts and home != Path(home.anchor), "Choose a dedicated data folder.")
    for path in [home, *home.parents]:
        require(plain(path), "Linked data directories are not supported.")
        require(not (path / ".git").exists(), "Use a data folder outside a Git checkout.")
    home = home.resolve()
    require(not home.is_relative_to(BUNDLE) and not BUNDLE.is_relative_to(home),
            "The data folder must be separate from the package.")
    return home


def protect(home):
    if WINDOWS:
        import csv
        user = command(["whoami.exe", "/user", "/fo", "csv", "/nh"])
        sid = next(csv.reader(user.stdout.decode("utf-8", errors="replace").splitlines()))[-1]
        require(re.fullmatch(r"S-\d+(?:-\d+)+", sid), "Cannot determine current user.")
        command(["icacls.exe", home, "/inheritance:r", "/grant:r",
                 f"*{sid}:(OI)(CI)F", "*S-1-5-18:(OI)(CI)F"])
    else:
        home.chmod(0o700)


def download_postgres_archive(stream):
    """Fetch bounded, resumable ranges. Verify every byte before unpacking."""
    chunk_size = 16 * 1024 * 1024
    received = 0
    failures = 0
    attempts = 0
    while received < PG_BYTES:
        attempts += 1
        require(attempts <= 80, "PostgreSQL download repeatedly interrupted. Use --pg-bin.")
        previous = received
        end = min(received + chunk_size, PG_BYTES) - 1
        request = urllib.request.Request(PG_URL, headers={
            "Accept-Encoding": "identity",
            "Range": f"bytes={received}-{end}",
        })
        target = end + 1
        try:
            with urllib.request.urlopen(request, timeout=120) as response:
                require(response.geturl().startswith("https://"), "Refusing a non-HTTPS archive.")
                if response.status == 206:
                    require(response.headers.get("Content-Range") == f"bytes {received}-{end}/{PG_BYTES}",
                            "Invalid PostgreSQL archive range.")
                else:
                    # Origins without byte ranges may return a complete 200.
                    require(response.status == 200, "Unexpected PostgreSQL download response.")
                    stream.seek(0)
                    stream.truncate()
                    target = PG_BYTES
                while block := response.read(1024 * 1024):
                    require(stream.tell() + len(block) <= target, "Unexpected PostgreSQL archive size.")
                    stream.write(block)
        except (OSError, IncompleteRead, urllib.error.URLError):
            pass
        received = stream.seek(0, os.SEEK_END)
        if received <= previous:
            failures += 1
            require(failures <= 4, "PostgreSQL download incomplete. Check your connection or use --pg-bin.")
        else:
            failures = 0
        if received != target:
            print(f"Resuming the PostgreSQL archive at {received // (1024 * 1024)} MiB...")
    stream.seek(0)
    require(hashlib.file_digest(stream, "sha256").hexdigest() == PG_SHA256,
            "PostgreSQL archive checksum mismatch.")
    stream.seek(0)


def database_tools(custom, home, download):
    if download:
        require(WINDOWS and platform.machine().lower() in {"amd64", "x86_64"},
                "The optional PostgreSQL archive is for Windows x64.")
        print("Downloading the pinned PostgreSQL 17 Windows archive...")
        with tempfile.TemporaryFile(dir=home) as stream:
            download_postgres_archive(stream)
            with zipfile.ZipFile(stream) as package:
                for name in package.namelist():
                    if name.startswith(("pgsql/bin/", "pgsql/lib/", "pgsql/share/")):
                        require((home / name).resolve().is_relative_to(home / "pgsql"), "Unsafe archive path.")
                        package.extract(name, home)
        custom = home / "pgsql" / "bin"
    if custom is None:
        candidates = [Path("/usr/lib/postgresql/17/bin")] if not WINDOWS else [
            Path(os.getenv("ProgramFiles", "C:/Program Files")) / "PostgreSQL/17/bin"]
        pg_ctl = shutil.which("pg_ctl")
        if pg_ctl:
            candidates.append(Path(pg_ctl).parent)
        custom = next((p for p in candidates if (p / ("pg_ctl" + SUFFIX)).is_file()), None)
    require(custom is not None, "Set --pg-bin to the PostgreSQL 17 bin folder.")
    folder = custom.resolve(strict=True)
    for name in ["pg_ctl", "initdb", "psql", "postgres"]:
        exe = folder / (name + SUFFIX)
        require(exe.is_file() and re.search(rb"PostgreSQL\) 17(?:\.|\s)", command([exe, "--version"]).stdout),
                "PostgreSQL 17 server and client tools are required.")
    return folder


def available(port):
    require(isinstance(port, int) and 1024 <= port <= 65535, "Use a port from 1024 to 65535.")
    with socket.socket() as probe:
        if WINDOWS:
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        else:
            # Match the server's TCP listener so sockets in TIME_WAIT after a
            # clean shutdown do not look like another live deployment.
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            probe.bind((HOST, port))
        except OSError:
            return False
    return True


@contextlib.contextmanager
def exclusive(home):
    # Lock lifetime follows the controller, not the web server.
    require(plain(home / "control.lock"), "Refusing linked control file.")
    with (home / "control.lock").open("a+b") as stream:
        try:
            if WINDOWS:
                import msvcrt
                stream.seek(0)
                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl
                fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as error:
            raise LocalError("Another controller is using this data folder.") from error
        yield


def http(port, path, headers=None):
    # Never send local traffic through a machine-wide HTTP proxy.
    url = f"http://{HOST}:{port}{path}"
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(urllib.request.Request(url, headers=headers or {}), timeout=4) as response:
        return response.read(), response.headers


def ready(port):
    try:
        health = json.loads(http(port, "/api/v1/health")[0])
        return isinstance(health, dict) and health.get("service") == "muriarc-server" and all(
            health.get(key) == "ok" for key in ("status", "database", "compatibility", "storage", "ui")
        ) and http(port, "/readyz")[0].strip() == b"ready"
    except (OSError, ValueError, urllib.error.URLError):
        return False


def live(pid):
    if not isinstance(pid, int) or pid < 1:
        return False
    if WINDOWS:
        import ctypes
        from ctypes import wintypes
        kernel = ctypes.WinDLL("kernel32", use_last_error=True)
        kernel.OpenProcess.restype = wintypes.HANDLE
        kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
        kernel.CloseHandle.argtypes = [wintypes.HANDLE]
        handle = kernel.OpenProcess(0x00100000, False, pid)
        if not handle:
            if ctypes.get_last_error() == 5:
                raise LocalError("Cannot verify server ownership.")
            return False
        try:
            return kernel.WaitForSingleObject(handle, 0) == 258
        finally:
            kernel.CloseHandle(handle)
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False


def write_json(path, obj):
    tmp = path.with_name(f".{path.name}-{uuid.uuid4().hex}")
    with tmp.open("x", encoding="utf-8") as stream:
        json.dump(obj, stream, ensure_ascii=False)
        stream.flush()
        os.fsync(stream.fileno())
    tmp.replace(path)


class WebLab:
    def __init__(self, home, config):
        self.home = home
        self.cfg = config
        self.pg = Path(config["pg_bin"])
        self.port = config["port"]
        self.db_port = config["db_port"]
        self.data = home / "generation"
        self.cluster = home / "postgres"
        self.instance = home / "instance.json"
        self.server = BUNDLE / "bin" / ("muriarc-server" + SUFFIX)

    def pg_ctl(self, *args, check=True, wait=None):
        # On Windows the background postmaster may inherit pipe handles. Do not
        # let communicate() wait for the database to exit after a successful start.
        options = ["-t", str(wait), "-w"] if wait else []
        return command([self.pg / ("pg_ctl" + SUFFIX), "-D", self.cluster, *options, *args],
                       check=check, timeout=(wait or 30) + 60, capture=False)

    def pg_running(self):
        return self.pg_ctl("status", check=False).returncode == 0

    def sql(self, text, *, database=DATABASE, app=False, native_path=False):
        user = PG_APP if app else PG_OWNER
        # PostgreSQL on Windows returns data_directory in the ANSI code page.
        # Preserve those bytes for this path probe only. Business SQL stays UTF-8.
        windows_path = native_path and WINDOWS
        env = {**environment(), "PGPASSWORD": self.cfg["app_password" if app else "owner_password"],
               "PGCONNECT_TIMEOUT": "5", "PGCLIENTENCODING": "SQL_ASCII" if windows_path else "UTF8"}
        result = command([self.pg / ("psql" + SUFFIX), "-X", "-qAtw", "-v", "ON_ERROR_STOP=1",
                          "-h", HOST, "-p", self.db_port, "-U", user, "-d", database],
                         env=env, data=text.encode("utf-8"))
        return result.stdout.decode("mbcs" if windows_path else "utf-8").strip()

    def verify_schema(self, metadata):
        expected = metadata.get("postgres_migrations")
        require(isinstance(expected, list) and expected and all(type(v) is int and v > 0 for v in expected),
                "Package has no valid PostgreSQL migration list.")
        ledger = self.sql("SELECT version FROM _sqlx_migrations WHERE success ORDER BY version")
        require(ledger.splitlines() == [str(version) for version in expected],
                "The installed migration ledger does not match the package. Rebuild from this worktree.")

    def database_url(self, owner=False):
        user = PG_OWNER if owner else PG_APP
        key = "owner_password" if owner else "app_password"
        return f"postgresql://{user}:{self.cfg[key]}@{HOST}:{self.db_port}/{DATABASE}?sslmode=disable"

    def start_db(self):
        require(self.cluster.is_dir() and plain(self.cluster), "Database folder is missing or linked.")
        if not self.pg_running():
            require(available(self.db_port), "PostgreSQL port is occupied by another instance.")
            self.pg_ctl("-l", self.home / "postgres.log", "start", wait=180)
        location = self.sql("SHOW data_directory", database="postgres", native_path=True)
        require(Path(location).resolve() == self.cluster.resolve(), "Unexpected database instance.")

    def server_env(self, *, bootstrap=False):
        return {
            **environment(),
            "MURIARC_DATABASE_URL": self.database_url(owner=bootstrap),
            "MURIARC_PREVIEW_BOOTSTRAP": str(bootstrap).lower(),
            "MURIARC_LOCAL_INIT_ONLY": str(bootstrap).lower(),
            "MURIARC_DATA_ROOT": str(self.data),
            "MURIARC_ATTACHMENT_ROOT": str(self.data / "attachments"),
            "MURIARC_UI_DIR": str(BUNDLE / "ui"),
            "MURIARC_BIND_ADDR": f"{HOST}:{self.port}",
            **({"MURIARC_PERSONAL_WINDOWS": "1"} if PERSONAL_WINDOWS and not bootstrap else {}),
            "MURIARC_SESSION_COOKIE_SECURE": str(self.cfg.get("secure_cookie", False)).lower(),
            "MURIARC_DEPLOYMENT_PROFILE": "private",
            "MURIARC_EXTERNAL_API_ENABLED": "false",
            "MURIARC_LAB_ID": self.cfg["lab_id"],
            "MURIARC_LAB_NAME": "MuriArc 合成演示" if self.cfg["demo"] else "MuriArc 本地实验室",
            "MURIARC_ROOT_USER_ID": self.cfg["user_id"],
            "MURIARC_ROOT_USER_EMAIL": self.cfg["email"],
            "MURIARC_ROOT_USER_NAME": "实验室管理员",
            "MURIARC_ROOT_PASSWORD": self.cfg["root_password"],
            "RUST_LOG": "warn",
        }

    def initialize(self, metadata):
        owner_file = self.home / "init.pw"
        owner_file.write_text(self.cfg["owner_password"], encoding="ascii")
        try:
            command([self.pg / ("initdb" + SUFFIX), "-D", self.cluster, "-U", PG_OWNER,
                     "--auth=scram-sha-256", "--encoding=UTF8", "--locale=C",
                     f"--pwfile={owner_file}"], timeout=600)
        finally:
            owner_file.unlink(missing_ok=True)
        with (self.cluster / "postgresql.conf").open("a", encoding="utf-8") as settings:
            settings.write(f"\nlisten_addresses = '{HOST}'\nport = {self.db_port}\n")
            settings.write("log_statement = 'none'\nlog_min_error_statement = 'panic'\n")
            if not WINDOWS:
                # All clients use authenticated TCP. No shared /tmp socket.
                settings.write("unix_socket_directories = ''\n")
        self.start_db()
        self.sql(f"CREATE DATABASE {DATABASE};", database="postgres")
        require(self.sql("SELECT count(*) FROM pg_tables WHERE schemaname = 'public'") == "0",
                "The local preview initializer requires an empty database.")
        if self.cfg["demo"]:
            fixture = BUNDLE / "bin" / ("muriarc-standard-fixture" + SUFFIX)
            env = {**environment(), "MURIARC_FIXTURE_DATABASE_URL": self.database_url(owner=True)}
            for action in ["seed-postgres", "verify-postgres"]:
                command([fixture, action, "--fixture", BUNDLE / "standard-v1", "--output", self.data,
                         "--source-commit", metadata["source_commit"]], env=env, timeout=600)
        else:
            command([self.server], env=self.server_env(bootstrap=True), timeout=300)
        require((self.data / "deployment-generation.json").is_file(), "Missing local generation manifest.")
        self.verify_schema(metadata)
        # Only a new, private cluster reaches this point. Secrets go to psql on
        # stdin, never argv or console. The runtime cannot migrate or own tables.
        password = self.cfg["app_password"]
        require(re.fullmatch("[0-9a-f]{64}", password), "Invalid generated credential.")
        self.sql(f"""
            BEGIN;
            CREATE ROLE {PG_APP} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION PASSWORD '{password}';
            REVOKE CREATE ON SCHEMA public FROM PUBLIC;
            REVOKE CREATE, TEMPORARY ON DATABASE {DATABASE} FROM PUBLIC;
            GRANT CONNECT ON DATABASE {DATABASE} TO {PG_APP};
            GRANT USAGE ON SCHEMA public TO {PG_APP};
            GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO {PG_APP};
            GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO {PG_APP};
            REVOKE INSERT, UPDATE, DELETE ON _sqlx_migrations, muriarc_generation_sets,
                muriarc_write_leases, muriarc_deployment_state, muriarc_upgrade_operations FROM {PG_APP};
            GRANT UPDATE (first_write_at, updated_at) ON muriarc_deployment_state TO {PG_APP};
            GRANT UPDATE (first_write_at) ON muriarc_generation_sets TO {PG_APP};
            COMMIT;
        """)
        self.verify_role()

    def verify_role(self):
        require(self.sql("""
            SELECT NOT rolsuper AND NOT rolcreatedb AND NOT rolcreaterole AND NOT rolreplication
              AND NOT has_schema_privilege('public','CREATE')
              AND NOT has_table_privilege('muriarc_write_leases','UPDATE')
              AND NOT has_table_privilege('_sqlx_migrations','INSERT')
              AND has_table_privilege('animals','INSERT')
            FROM pg_roles WHERE rolname = current_user;
        """, app=True) == "t", "Unexpected server role permissions.")

    def running(self):
        if not self.instance.exists():
            return None
        record = json.loads(self.instance.read_text(encoding="utf-8"))
        return record if live(record["pid"]) else None

    def start(self):
        if self.running():
            require(ready(self.port), "Existing web process is not ready. Check status before restarting.")
            return
        require(available(self.port), "The web port is already in use.")
        require(self.data.is_dir() and plain(self.data) and (self.data / "deployment-generation.json").is_file(),
                "Missing or invalid data generation. No automatic reset.")
        self.start_db()
        self.verify_role()
        instance_id = str(uuid.uuid4())
        env = {**self.server_env(), "MURIARC_LOCAL_INSTANCE_ID": instance_id}
        with (self.home / "server.log").open("ab") as log:
            process = subprocess.Popen([self.server], cwd=self.home, env=env,
                                       stdin=subprocess.DEVNULL, stdout=log, stderr=log,
                                       start_new_session=not WINDOWS, creationflags=HIDDEN)
        write_json(self.instance, {"pid": process.pid, "id": instance_id})
        until = time.monotonic() + 90
        while time.monotonic() < until:
            require(process.poll() is None, "Server exited early. Check the private server log.")
            if ready(self.port):
                return
            time.sleep(0.25)
        raise LocalError("Server did not become ready. Check status and the private server log.")

    def stop(self):
        record = self.running()
        if record:
            marker = self.data / (".stop-" + str(uuid.UUID(record["id"])))
            marker.touch(exist_ok=True)
            until = time.monotonic() + 60
            while live(record["pid"]) and time.monotonic() < until:
                time.sleep(0.2)
            require(not live(record["pid"]), "Server is still draining. PostgreSQL was left running.")
            marker.unlink(missing_ok=True)
        self.instance.unlink(missing_ok=True)
        if self.pg_running():
            # The first shutdown after migrations may need to sync hundreds
            # of files on a busy disk. Never bypass the checkpoint or kill it.
            print("Waiting for PostgreSQL to save its checkpoint...", flush=True)
            stopped = self.pg_ctl("-m", "fast", "stop", wait=600, check=False)
            require(stopped.returncode == 0 or not self.pg_running(),
                    "PostgreSQL has not finished shutting down. Check status and the private PostgreSQL log.")

    def status(self):
        database = self.pg_running()
        server = bool(self.running())
        healthy = database and server and ready(self.port)
        mode = "synthetic" if self.cfg["demo"] else "private"
        state = "ready" if healthy else "not ready" if server else "stopped"
        print(f"Web {state} | PostgreSQL {'running' if database else 'stopped'} | {mode} preview")
        if healthy:
            print(self.access_location())
        return healthy

    def access_location(self):
        if self.cfg.get("secure_cookie"):
            return "Use the HTTPS address of your trusted reverse proxy."
        # Cookies are scoped to hosts, not ports. A standard demonstration and
        # a separate scratch lab should not invalidate one another's login.
        host = "localhost" if self.cfg.get("demo") else HOST
        return f"http://{host}:{self.port}/"

    def check(self):
        require(self.status(), "Service is not ready.")
        self.verify_role()
        html, _ = http(self.port, "/")
        require(b"<title>MuriArc</title>" in html, "Wrong web application.")
        script = re.search(rb'src="(/assets/[^"]+\.js)"', html)
        require(script, "Missing production JavaScript entry.")
        asset = script[1].decode()
        data, headers = http(self.port, asset, {"Accept-Encoding": "gzip"})
        require(headers.get("Content-Encoding") == "gzip", "Missing compressed web assets.")
        require(gzip.decompress(data) == (BUNDLE / "ui" / asset.lstrip("/")).read_bytes(),
                "Web asset does not match the installed bundle.")
        try:
            http(self.port, "/api/v1/animals")
        except urllib.error.HTTPError as err:
            require(err.code == 401, "Unexpected authentication status.")
        else:
            raise LocalError("Animal records must require authentication.")
        print("PASS /readyz, database role, web assets, compression and access control")


def install(args, home):
    metadata = verify_bundle()
    require(not home.exists(), "This data folder already exists. Use start or choose a new location.")
    require(args.port != args.db_port and available(args.port) and available(args.db_port),
            "Choose two different available ports.")
    home.mkdir(parents=True, mode=0o700)
    protect(home)
    folder = database_tools(args.pg_bin, home, args.download_postgres)
    config = {
        "version": 1, "bundle": str(BUNDLE), "pg_bin": str(folder), "demo": args.demo,
        "secure_cookie": args.secure_cookie, "bundle_sha256": digest(BUNDLE / "bundle.json"),
        "port": args.port, "db_port": args.db_port,
        "lab_id": "4d555249-4152-4300-0000-000000000001" if args.demo else str(uuid.uuid4()),
        "user_id": "4d555249-4152-4300-0000-000000000002" if args.demo else str(uuid.uuid4()),
        "email": "standard.operator@muriarc.invalid" if args.demo else "owner@muriarc.invalid",
        "root_password": "Ma9!" + secrets.token_urlsafe(24),
        "owner_password": secrets.token_hex(32), "app_password": secrets.token_hex(32),
    }
    lab = WebLab(home, config)
    with exclusive(home):
        pending = home / "install-pending.json"
        write_json(pending, config)
        try:
            lab.initialize(metadata)
            pending.rename(home / "config.json")
            lab.start()
            lab.check()
        except BaseException:
            if (lab.cluster / "PG_VERSION").exists():
                lab.stop()
            raise
    print("Run show-access in a private local console to view the generated login.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["install", "start", "open", "stop", "status", "check", "show-access"])
    parser.add_argument("--home", type=Path, required=True, help="Dedicated data folder outside the bundle and Git")
    parser.add_argument("--port", type=int, help="Web port (default 8787)")
    parser.add_argument("--db-port", type=int, help="Database port (default 55487)")
    parser.add_argument("--demo", action="store_true", help="On first install only, load synthetic standard-v1")
    parser.add_argument("--secure-cookie", action="store_true",
                        help="For a trusted private HTTPS proxy only. The server stays on loopback.")
    group = parser.add_mutually_exclusive_group()
    group.add_argument("--pg-bin", type=Path, help="PostgreSQL 17 server bin folder")
    group.add_argument("--download-postgres", action="store_true", help="Windows x64 only, verify and unpack EDB archive")
    args = parser.parse_args()
    require(sys.version_info >= (3, 12), "Python 3.12 or newer is required.")
    require(WINDOWS or os.geteuid() != 0, "Run as a non-root account.")
    os.umask(0o077)
    home = safe_home(args.home)
    if args.command == "install":
        args.port = args.port if args.port is not None else 8787
        args.db_port = args.db_port if args.db_port is not None else 55487
        install(args, home)
        return
    require(not (args.demo or args.pg_bin or args.download_postgres or args.secure_cookie
                 or args.port is not None or args.db_port is not None),
            "Installation options cannot modify an existing lab.")
    path = home / "config.json"
    require(plain(path) and path.is_file(), "No completed installation at this location.")
    if not WINDOWS:
        require(home.stat().st_uid == os.geteuid() and not (home.stat().st_mode & 0o077),
                "Data folder must be private to its owner.")
    cfg = json.loads(path.read_text(encoding="utf-8"))
    require(cfg["version"] == 1 and Path(cfg["bundle"]) == BUNDLE, "Installation belongs to another package.")
    lab = WebLab(home, cfg)
    with exclusive(home):
        if args.command in {"start", "open", "check"}:
            verify_bundle()
            require(cfg.get("bundle_sha256") == digest(BUNDLE / "bundle.json"),
                    "Installed package has changed. Keep the original package with this data folder.")
            if args.command != "check":
                lab.start()
            lab.check()
            if args.command == "open" and not cfg.get("secure_cookie"):
                webbrowser.open(lab.access_location(), new=2)
        elif args.command == "status":
            if not lab.status():
                raise SystemExit(3)
        elif args.command == "stop":
            lab.stop()
            print("Stopped. All data retained.")
        elif args.command == "show-access":
            require(sys.stdout.isatty(), "Run show-access directly in a private console without redirection.")
            print(f"{lab.access_location()}\n{cfg['email']}\n{cfg['root_password']}")


if __name__ == "__main__":
    try:
        main()
    except LocalError as error:
        sys.exit(str(error))
    except (KeyError, OSError, ValueError, subprocess.SubprocessError, zipfile.BadZipFile) as error:
        sys.exit(f"Local controller failed ({type(error).__name__}). Check package, data folder and tool permissions.")
