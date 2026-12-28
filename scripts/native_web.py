"""Local native MuriArc web controller for unsigned preview bundles (Python 3.12+)."""

from __future__ import annotations

import argparse
import contextlib
import gzip
import hashlib
from http.client import HTTPConnection, HTTPException, IncompleteRead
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


def verify_bundle(root=None):
    root = root or BUNDLE
    require(plain(root) and plain(root / "bundle.json"), "Refusing linked manifest.")
    metadata = json.loads((root / "bundle.json").read_text(encoding="utf-8"))
    require(metadata["format"] == 1 and metadata["platform"] == sys.platform,
            "Wrong platform or bundle version.")
    require(re.fullmatch(r"[a-f0-9]{40}", metadata["source_commit"]), "Invalid source revision.")
    # Check integrity, not authenticity. This is an unsigned local build.
    files = {}
    for path in root.rglob("*"):
        require(plain(path), "Refusing linked bundle content.")
        if path.is_file() and path != root / "bundle.json":
            files[path.relative_to(root).as_posix()] = digest(path)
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
def exclusive(home, name="control.lock"):
    # Lock lifetime follows the controller, not the web server.
    require(plain(home / name), "Refusing linked control file.")
    with (home / name).open("a+b") as stream:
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


def http(port, path, headers=None, *, worker=None):
    if worker:
        # Same private transport as the loopback entry. Never send cookies
        # or forward redirects during preflight.
        connection = HTTPConnection(HOST, worker["port"], timeout=4)
        try:
            connection.connect()
            connection.sock.sendall(uuid.UUID(worker["permit"]).bytes)
            with connection.sock.makefile("rb") as stream:
                require(stream.read(16) == uuid.UUID(worker["id"]).bytes, "Unexpected worker.")
            if PERSONAL_WINDOWS:
                # A preflight probe has no browser peer and cannot sign in.
                connection.sock.sendall(bytes(6))
            connection.request("GET", path, headers={"Host": f"{HOST}:{port}", **(headers or {})})
            response = connection.getresponse()
            if response.status != 200:
                raise urllib.error.HTTPError(path, response.status, "Probe failed", response.headers, None)
            return response.read(), response.headers
        finally:
            connection.close()
    # Never send local traffic through a machine-wide HTTP proxy.
    url = f"http://{HOST}:{port}{path}"
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(urllib.request.Request(url, headers=headers or {}), timeout=4) as response:
        return response.read(), response.headers


def ready(port, worker=None):
    try:
        health = json.loads(http(port, "/api/v1/health", worker=worker)[0])
        return isinstance(health, dict) and health.get("service") == "muriarc-server" and all(
            health.get(key) == "ok" for key in ("status", "database", "compatibility", "storage", "ui")
        ) and http(port, "/readyz", worker=worker)[0].strip() == b"ready"
    except (OSError, ValueError, HTTPException, urllib.error.URLError):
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
        # Minimal init systems may leave exited children as zombies.
        status = Path(f"/proc/{pid}/stat")
        if sys.platform == "linux" and status.exists():
            try:
                return status.read_bytes().rsplit(b") ", 1)[-1][:1] != b"Z"
            except FileNotFoundError:
                return False
        return True
    except ProcessLookupError:
        return False


def write_json(path, obj):
    tmp = path.with_name(f".{path.name}-{uuid.uuid4().hex}")
    try:
        with tmp.open("x", encoding="utf-8") as stream:
            json.dump(obj, stream, ensure_ascii=False)
            stream.flush()
            os.fsync(stream.fileno())
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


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
        self.bundle = Path(config.get("bundle", BUNDLE))
        # The bootstrap stays at its original path, including the desktop
        # shortcut, interpreter, verifier and PG tools. Only workers rotate.
        self.runtime = self.bundle
        if "release" in config:
            sha = config["release"]["sha256"]
            require(isinstance(sha, str) and re.fullmatch("[0-9a-f]{64}", sha),
                    "Invalid release reference.")
            self.runtime = home / ("release-" + sha)
        self.server = self.runtime / "bin" / ("muriarc-server" + SUFFIX)
        self.ui = self.bundle / "ui"
        if "ui_slot" in config:
            self.ui = home / ("ui-" + str(uuid.UUID(config["ui_slot"])))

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
        self.verify_database()

    def verify_database(self):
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
            "MURIARC_UI_DIR": str(self.ui),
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
        require(plain(self.instance), "Refusing linked instance file.")
        if not self.instance.exists():
            return None
        record = json.loads(self.instance.read_text(encoding="utf-8"))
        return record if (live(record["pid"]) or
                          ("entry" in record and live(record["entry"]["pid"]))) else None

    def spawn(self, env, *, entry=False):
        executable = self.bundle / "bin" / ("muriarc-server" + SUFFIX) if entry else self.server
        with (self.home / "server.log").open("ab") as log:
            return subprocess.Popen([executable], cwd=self.home, env=env,
                                    stdin=subprocess.DEVNULL, stdout=log, stderr=log,
                                    start_new_session=not WINDOWS, creationflags=HIDDEN)

    def signal(self, record):
        marker = self.data / (".stop-" + str(uuid.UUID(record["id"])))
        require(plain(marker), "Refusing linked shutdown marker.")
        if live(record["pid"]):
            marker.touch(exist_ok=True)
        return marker

    def bound_port(self, process, instance_id):
        marker = self.home / (".listen-" + instance_id)
        until = time.monotonic() + 90
        while time.monotonic() < until:
            require(process.poll() is None, "Server exited before binding its port.")
            if marker.is_file() and plain(marker):
                value = marker.read_bytes()
                if value.endswith(b"\n"):
                    marker.unlink()
                    port = int(value)
                    require(1024 <= port <= 65535, "Invalid local port.")
                    return port
            time.sleep(0.05)
        raise LocalError("Timed out waiting for the local listener.")

    def activate(self, previous=None, *, plan=None, probe_only=False):
        # The entry reads exactly one route per connection. Existing streams
        # keep their worker, including uploads and streamed AI responses.
        worker = {"id": str(uuid.uuid4()), "permit": str(uuid.uuid4()),
                  "release": release_id(self.cfg)}
        process = self.spawn({**self.server_env(), "MURIARC_LOCAL_INSTANCE_ID": worker["id"],
                              "MURIARC_LOCAL_PERMIT": worker["permit"],
                              "MURIARC_LOCAL_STAGED": str(plan is not None or probe_only).lower()})
        worker["pid"] = process.pid
        entry = None
        published = False
        try:
            worker["port"] = self.bound_port(process, worker["id"])
            require(worker["port"] != self.port, "Please retry the launch.")
            self.wait_ready(process, worker)
            self.check_http(worker)
            if probe_only:
                return
            if previous:
                worker["entry"] = previous["entry"]
                worker["draining"] = [dict(pid=previous["pid"], id=previous["id"])]
                require(live(previous["pid"]) and live(previous["entry"]["pid"]) and ready(self.port),
                        "Source service changed during preflight.")
            else:
                entry_id = str(uuid.uuid4())
                entry = self.spawn({**environment(), "MURIARC_LOCAL_ENTRY_ID": entry_id,
                                    "MURIARC_BIND_ADDR": f"{HOST}:{self.port}"}, entry=True)
                worker["entry"] = {"pid": entry.pid, "id": entry_id}
                require(self.bound_port(entry, entry_id) == self.port, "Incorrect entry port.")
            require(process.poll() is None, "Replacement worker exited before activation.")
            if plan is not None:
                write_json(self.home / "pending-update.json", plan)
            write_json(self.instance, worker)
            published = True
            if previous:
                # Also handled by the worker if the controller exits here.
                time.sleep(1)
                self.signal(previous)
            else:
                self.wait_ready(entry)
        finally:
            if not published and not (self.instance.is_file() and read_json(self.instance)["id"] == worker["id"]):
                for proc, record in [(process, worker), (entry, worker.get("entry"))]:
                    if proc and proc.poll() is None:
                        marker = self.signal(record)
                        proc.wait(timeout=15)
                        marker.unlink(missing_ok=True)

    def wait_ready(self, process, worker=None):
        until = time.monotonic() + 90
        while time.monotonic() < until:
            require(process.poll() is None, "Server exited early. Check the private server log.")
            if ready(self.port, worker):
                return
            time.sleep(0.2)
        raise LocalError("Server did not become ready. Check status and the private server log.")

    def start(self):
        self.verify_ui()
        if self.running():
            require(ready(self.port), "Existing web process is not ready. Check status before restarting.")
            return
        require(available(self.port), "The web port is already in use.")
        require(self.data.is_dir() and plain(self.data) and (self.data / "deployment-generation.json").is_file(),
                "Missing or invalid data generation. No automatic reset.")
        self.start_db()
        self.verify_role()
        self.activate()

    def verify_ui(self):
        if "release" in self.cfg:
            require(tree_digest(self.runtime) == self.cfg["release"]["tree"], "Installed release changed.")
        if "ui_slot" in self.cfg:
            require(tree_digest(self.ui) == self.cfg["ui_sha256"], "Installed web assets changed.")

    def start_updates(self):
        # Never wait for DNS, the network, or the updater on the startup path.
        if not (self.bundle / "update-root.json").is_file():
            return
        try:
            record = self.running()
            if not record or "entry" not in record or self.bundle != BUNDLE:
                return
            subprocess.Popen([sys.executable, "-IB", self.bundle / "native_auto.py", self.home,
                              str(uuid.UUID(record["entry"]["id"]))], cwd=self.home,
                             env=environment(), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                             stderr=subprocess.DEVNULL, start_new_session=not WINDOWS, creationflags=HIDDEN)
        except (OSError, ValueError, LocalError, subprocess.SubprocessError):
            print("Background update check unavailable. The service is unaffected.")

    def stop(self):
        require(plain(self.instance), "Refusing linked instance file.")
        if self.instance.exists():
            record = json.loads(self.instance.read_text(encoding="utf-8"))
            processes = [record, *record.get("draining", [])]
            if "entry" in record:
                processes.append(record["entry"])
            markers = [self.signal(item) for item in processes]
            until = time.monotonic() + 60
            while any(live(item["pid"]) for item in processes) and time.monotonic() < until:
                time.sleep(0.2)
            require(not any(live(item["pid"]) for item in processes),
                    "Server is still draining. PostgreSQL was left running.")
            for marker in markers:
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
        if "bundle_sha256" in self.cfg:
            print("Installed package:", self.cfg["bundle_sha256"][:12])
        if (self.bundle / "update-root.json").is_file():
            try:
                version = self.cfg.get("release", {}).get("version") or read_json(self.bundle / "bundle.json")["build_version"]
                path = self.home / "update-status.json"
                check = read_json(path) if path.is_file() else {}
                print("Native build", version, "| GitHub Releases", check.get("status", "waiting"),
                      "| last check", check.get("checked_at", "-"))
            except (OSError, LocalError, ValueError, TypeError, KeyError):
                print("Update status unavailable.")
        if (self.home / "pending-update.json").is_file():
            print("Update staged. Start from the new package after a normal stop.")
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
        self.verify_ui()
        self.check_http()
        print("PASS /readyz, database role, web assets, compression and access control")

    def check_http(self, worker=None):
        html, _ = http(self.port, "/", worker=worker)
        require(b"<title>MuriArc</title>" in html and b'name="muriarc-gateway" content="remote"' in html
                and html == (self.runtime / "ui/index.html").read_bytes(),
                "Wrong web application.")
        script = re.search(rb'src="(/assets/[a-zA-Z0-9_.-]+\.js)"', html)
        require(script, "Missing production JavaScript entry.")
        asset = script[1].decode()
        data, headers = http(self.port, asset, {"Accept-Encoding": "gzip"}, worker=worker)
        require(headers.get("Content-Encoding") == "gzip", "Missing compressed web assets.")
        require(gzip.decompress(data) == (self.ui / asset.lstrip("/")).read_bytes(),
                "Web asset does not match the installed bundle.")
        try:
            http(self.port, "/api/v1/animals", worker=worker)
        except urllib.error.HTTPError as err:
            require(err.code == 401, "Unexpected authentication status.")
        else:
            raise LocalError("Animal records must require authentication.")


# Earlier previews did not declare an edition. Only the exact shipped 0035
# manifests have an unambiguous bridge to the new local transport.
LEGACY_EDITIONS = {
    "03e8d1a5f533ec1ce7485461c0b8f2776a8e18b39f72fa3409ccf040f25adfb6": "web",
    "295b3785a994db1edee47b75844286cea76722a51dc78268a329be2d43324530": "web",
    "e121d3360a6ac97e24520519595c8b3ad7f8b1fd18d234bdcaeaff69c8853ca5": "personal",
    "78276f9113c57a13748d9da1097bee3bb9f341d054edd1a15b7f32af13cefefd": "personal",
}


def inventory(root):
    require(root.is_dir() and plain(root), "Missing or linked program directory.")
    hashes = {}
    for path in root.rglob("*"):
        require(plain(path), "Refusing linked program content.")
        if path.is_file():
            hashes[path.relative_to(root).as_posix()] = digest(path)
    return hashes


def tree_digest(root):
    return hashlib.sha256(json.dumps(inventory(root), sort_keys=True).encode()).hexdigest()


def prepare_ui(source, bundle=None, *, slot=None):
    # Keep every previously published lazy chunk, including gzip variants.
    # Never modify an installed bundle: several labs may share that directory.
    source.verify_ui()
    slot = str(uuid.UUID(slot)) if slot else str(uuid.uuid4())
    ui = source.home / ("ui-" + slot)
    bundle = bundle or BUNDLE
    expected = inventory(bundle / "ui")
    old_assets = inventory(source.ui / "assets")
    with tempfile.TemporaryDirectory(dir=source.home) as tmp:
        stage = Path(tmp) / "ui"
        shutil.copytree(bundle / "ui", stage)
        for name, sha256 in old_assets.items():
            key = "assets/" + name
            old, target = source.ui / key, stage / key
            if key in expected:
                if expected[key] != sha256:
                    require(old.suffix == ".gz" and gzip.decompress(old.read_bytes()) ==
                            gzip.decompress(target.read_bytes()), "Conflicting asset URL. Rebuild with new content hashes.")
                continue
            target.parent.mkdir(exist_ok=True, parents=True)
            shutil.copyfile(old, target)
            expected[key] = sha256
        require(inventory(stage) == expected, "Incomplete web asset copy.")
        if ui.exists():
            require(inventory(ui) == expected, "Web asset cache changed.")
        else:
            stage.rename(ui)
    return {"ui_slot": slot, "ui_sha256": tree_digest(ui)}


def require_compatible(source, target, old_digest, edition, generation):
    policy = target["native_update"]
    old = source.get("native_update")
    require(isinstance(policy, dict) and policy["protocol"] == 1 and policy["edition"] == edition,
            "Wrong update protocol or edition.")
    require(generation["format_version"] == 1 and uuid.UUID(generation["generation_id"]).int != 0,
            "Invalid data generation.")
    if old is None:
        require(LEGACY_EDITIONS.get(old_digest) == edition, "Unknown earlier preview. No automatic adoption.")
    else:
        require(old == policy, "Application, database, gateway or edition changed. Use a maintenance upgrade.")
    require(target["postgres_migrations"] and source.get("postgres_migrations") == target["postgres_migrations"] and
            all(generation[key] == policy["identity"][key] for key in ("data_epoch", "backend_state_digest")),
            "Database migration required. This live update will not change any data.")


def read_json(path):
    require(plain(path) and path.is_file(), "Missing or linked control record.")
    return json.loads(path.read_text(encoding="utf-8"))


def release_id(cfg):
    return cfg["release"]["sha256"] if "release" in cfg else cfg["bundle_sha256"]


def read_config(home):
    """Under the lifecycle lock, finish a binding interrupted after route publication."""
    config = home / "config.json"
    cfg = read_json(config)
    require(cfg["version"] == 1 and not (home / "install-pending.json").exists(),
            "A complete native installation is required.")
    pending = home / "pending-update.json"
    if pending.exists() and (home / "instance.json").exists():
        plan = read_json(pending)
        route = read_json(home / "instance.json")
        if route.get("release") == release_id(plan["target"]):
            if release_id(cfg) == plan["source"]:
                target = plan["target"]
                if "release" in target:
                    require(set(target) == {"release", "ui_slot", "ui_sha256"}
                            and set(target["release"]) == {"version", "sha256", "tree"},
                            "Invalid pending release.")
                    cfg = {**cfg, **target}
                else:
                    require(set(target) == {"bundle", "bundle_sha256", "pg_bin", "ui_slot", "ui_sha256"},
                            "Invalid pending update.")
                    cfg = {**cfg, **target, "previous_packages": [*cfg.get("previous_packages", []), plan["source"]]}
                write_json(config, cfg)
            require(release_id(cfg) == route["release"], "Inconsistent active package.")
            pending.unlink()
        elif ("release" in plan["target"] and
              route.get("release") == release_id(cfg) == plan["source"]):
            # The process exited after persisting the plan but before
            # publication. The next poll must reauthenticate the update.
            pending.unlink()
    return cfg


def update(home, cfg, *, edition="web", pg_bin=None, resume=False):
    """Run from the new, separately unpacked package under the same control.lock."""
    source = WebLab(home, cfg)
    root = source.bundle
    require(plain(source.data) and plain(source.cluster) and source.data.is_dir() and source.cluster.is_dir(),
            "Invalid installed generation or cluster.")
    require(root.is_absolute() and root.resolve() == root and not root.is_relative_to(home)
            and not home.is_relative_to(root), "Invalid source installation.")
    old_digest = cfg["bundle_sha256"]
    require(old_digest == digest(root / "bundle.json"), "Installed package changed.")
    old = verify_bundle(root)
    target = verify_bundle()
    target_digest = digest(BUNDLE / "bundle.json")
    generation = read_json(source.data / "deployment-generation.json")
    require_compatible(old, target, old_digest, edition, generation)
    if target_digest == old_digest:
        require(root == BUNDLE, "An identical package is already installed. Use its original location.")
        source.verify_ui()
        source.start_updates()
        print("This package is already installed.")
        return True
    require("release" not in cfg, "This installation follows signed releases. Use its original launcher.")
    require(target_digest not in cfg.get("previous_packages", []),
            "Previously installed package. Use a new forward build.")
    pending = home / "pending-update.json"
    current = source.running()
    if resume:
        plan = read_json(pending)
        require(plan["source"] == old_digest and plan["target"]["bundle"] == str(BUNDLE)
                and plan["target"]["pg_bin"] == str(pg_bin or source.pg)
                and set(plan["target"]) == {"bundle", "bundle_sha256", "pg_bin", "ui_slot", "ui_sha256"}
                and plan["target"]["bundle_sha256"] == target_digest,
                "The pending update belongs to a different package.")
        require(not current, "The previous version is still serving. Allow it to finish normally.")
        WebLab(home, {**cfg, **plan["target"]}).verify_ui()
    if current:
        require(current.get("release", old_digest) == old_digest,
                "The running service does not match this installation.")
        require(not any(live(item["pid"]) for item in current.get("draining", [])),
                "The previous update is still draining requests. Retry later.")
        source.check()
        source.verify_database()
    elif resume:
        require(available(source.port), "The web port is already in use.")
        source.start_db()
    if current or resume:
        source.verify_schema(target)
        source.verify_role()
    if not resume:
        values = dict(bundle=str(BUNDLE), bundle_sha256=target_digest, pg_bin=str(pg_bin or source.pg))
        if pending.is_file() and (previous := read_json(pending))["source"] == old_digest and all(
                previous["target"].get(k) == v for k, v in values.items()):
            values.update({k: previous["target"][k] for k in ("ui_slot", "ui_sha256")})
        else:
            values.update(prepare_ui(source))
        plan = {"source": old_digest, "target": values}
    replacement = WebLab(home, {**cfg, **plan["target"]})
    replacement.verify_ui()
    if not resume and (not current or "entry" not in current):
        if current:
            replacement.activate(probe_only=True)
        write_json(pending, plan)
        print("Staged. The original service is untouched. At the next normal stop, start from the new package.")
        return False
    replacement.activate(current, plan=plan)
    # From publication onwards never roll back automatically: real requests
    # may already have written via the new worker.
    active = read_config(home)
    require(active["bundle_sha256"] == target_digest, "Check active package before proceeding.")
    replacement.check()
    replacement.start_updates()
    print("Updated. Keep using the original address. Use the new package for subsequent starts.")
    return True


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
            lab.start_updates()
        except BaseException:
            if (lab.cluster / "PG_VERSION").exists():
                lab.stop()
            raise
    print("Run show-access in a private local console to view the generated login.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["install", "update", "start", "open", "stop", "status", "check", "show-access"])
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
    with exclusive(home):
        cfg = read_config(home)
        if args.command == "update":
            update(home, cfg)
            return
        if Path(cfg["bundle"]) != BUNDLE and args.command in {"start", "open"} and (home / "pending-update.json").exists():
            update(home, cfg, resume=True)
            cfg = read_config(home)
        require(Path(cfg["bundle"]) == BUNDLE, "Installation belongs to another package.")
        lab = WebLab(home, cfg)
        if args.command in {"start", "open", "check"}:
            verify_bundle()
            require(cfg.get("bundle_sha256") == digest(BUNDLE / "bundle.json"),
                    "Installed package has changed. Keep the original package with this data folder.")
            if args.command != "check":
                lab.start()
            lab.check()
            if args.command != "check":
                lab.start_updates()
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
    except (KeyError, TypeError, ValueError, OSError, HTTPException, subprocess.SubprocessError, zipfile.BadZipFile) as error:
        sys.exit(f"Local controller failed ({type(error).__name__}). Check package, data folder and tool permissions.")
