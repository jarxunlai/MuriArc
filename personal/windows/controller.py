"""Local lifecycle for one personal Windows installation. Never forward child output."""
from __future__ import annotations

from argparse import Namespace
import contextlib
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

RUNTIME = Path(__file__).resolve().parent
# Embedded Python runs isolated (-I -B), without the current directory on sys.path.
sys.path.insert(0, str(RUNTIME / "web"))
import native_web as native

# Ports alone do not separate browser cookies from a concurrent native web preview.
# This controller owns a separate interpreter. All WebLab probes, PostgreSQL and
# Axum must agree on the same loopback address, including during initialization.
HOST = "127.0.0.23"
PG_BIN = RUNTIME / "pgsql" / "bin"
WEB_PORT = 18723
DB_PORT = 55723


class Refusal(Exception):
    """Stable process result. Do not pass exception strings or config to the UI."""


def validate_home(path: Path) -> Path:
    if not path.is_absolute() or path.drive.startswith("\\\\"):
        raise Refusal(10)
    home = native.safe_home(path)
    if home.is_relative_to(RUNTIME.parent) or RUNTIME.parent.is_relative_to(home):
        raise Refusal(10)
    if native.WINDOWS:
        import ctypes
        if ctypes.windll.kernel32.GetDriveTypeW(home.anchor) != 3:  # DRIVE_FIXED
            raise Refusal(10)
    return home


def postgres_tools(home: Path, *, create=False) -> Path:
    # On Windows initdb embeds its installation path in UTF-8 bootstrap statements
    # using ANSI bytes. Only programs need this fallback, never move the database.
    if str(PG_BIN).isascii():
        return PG_BIN
    if not str(home.parent).isascii():
        raise Refusal(17)
    identity = hashlib.sha256(str(home).casefold().encode("utf-8")).hexdigest()[:16]
    target = home.parent / ("MuriArc-Personal-Tools-" + identity)
    if not native.plain(target):
        raise Refusal(12)
    if not target.exists() and create:
        home.parent.mkdir(parents=True, exist_ok=True)
        with tempfile.TemporaryDirectory(dir=home.parent) as temp:
            stage = Path(temp)
            native.protect(stage)
            shutil.copytree(PG_BIN.parent, stage / "pgsql")
            (stage / "pgsql").rename(target)

    def inventory(root):
        files = {}
        for path in root.rglob("*"):
            if not native.plain(path):
                raise Refusal(12)
            if path.is_file():
                files[path.relative_to(root)] = native.digest(path)
        return files

    if not target.is_dir() or inventory(target) != inventory(PG_BIN.parent):
        raise Refusal(12)
    return target / "bin"


def installation(home: Path):
    config_path = home / "config.json"
    if (not native.plain(config_path) or not config_path.is_file()
            or (home / "install-pending.json").exists()):
        raise Refusal(11)
    cfg = json.loads(config_path.read_text(encoding="utf-8"))
    if (cfg["version"] != 1 or Path(cfg["bundle"]) != native.BUNDLE
            or cfg["bundle_sha256"] != native.digest(native.BUNDLE / "bundle.json")
            or Path(cfg["pg_bin"]) != postgres_tools(home) or cfg["demo"] is not False
            or cfg.get("secure_cookie") is not False
            or (cfg["port"], cfg["db_port"]) != (WEB_PORT, DB_PORT)):
        raise Refusal(12)
    return native.WebLab(home, cfg)


def update_personal(home: Path, cfg, *, resume=False):
    if (cfg["demo"] is not False or cfg.get("secure_cookie") is not False
            or (cfg["port"], cfg["db_port"]) != (WEB_PORT, DB_PORT)):
        raise Refusal(12)
    tools = postgres_tools(home, create=True)
    if native.tree_digest(Path(cfg["pg_bin"]).parent) != native.tree_digest(tools.parent):
        raise Refusal(12)
    if not native.update(home, cfg, edition="personal", pg_bin=tools, resume=resume):
        raise Refusal(18)


def control(action: str, home: Path) -> None:
    if action not in ("start", "stop", "check", "show-access", "update"):
        raise Refusal(10)
    native.HOST = HOST
    native.PERSONAL_WINDOWS = True
    home = validate_home(home)
    if not home.exists():
        if action != "start":
            raise Refusal(11)
        if not native.available(WEB_PORT) or not native.available(DB_PORT):
            raise Refusal(13)
        if native.WINDOWS:
            try:
                str(home).encode("mbcs", errors="strict")
            except UnicodeEncodeError:
                raise Refusal(17) from None
        native.install(Namespace(port=WEB_PORT, db_port=DB_PORT, pg_bin=postgres_tools(home, create=True),
                                 download_postgres=False, secure_cookie=False, demo=False), home)
        return

    with native.exclusive(home):
        if not (home / "config.json").is_file() or (home / "install-pending.json").exists():
            raise Refusal(11)
        cfg = native.read_config(home)
        if action == "update":
            update_personal(home, cfg)
            return
        if (action == "start" and Path(cfg["bundle"]) != native.BUNDLE
                and (home / "pending-update.json").exists()):
            update_personal(home, cfg, resume=True)
        lab = installation(home)
        if action == "stop":
            lab.stop()
        elif action == "show-access":
            if not sys.stdin.isatty() or not sys.stdout.isatty():
                raise Refusal(14)
            print("MuriArc   |   仅用于需要再次验证的敏感操作，请勿分享此窗口或截图\n")
            print(f"验证密码    {lab.cfg['root_password']}")
        else:
            native.verify_bundle()
            if action == "start":
                if (not lab.running() and not native.available(WEB_PORT)
                        or not lab.pg_running() and not native.available(DB_PORT)):
                    raise Refusal(13)
                lab.start()
            lab.check()
            if action == "start":
                lab.start_updates()


def main(args: list[str]) -> int:
    if not native.WINDOWS or len(args) != 2:
        return 10
    action, location = args
    try:
        if action == "show-access":
            control(action, Path(location))
            # Do not keep the lifetime lock while the user reads the console.
            input("\n日常打开无需密码。按回车关闭此窗口。")
        else:
            with contextlib.redirect_stdout(None):
                control(action, Path(location))
    except Refusal as error:
        return error.args[0]
    except (native.LocalError, native.HTTPException, OSError, ValueError, KeyError, TypeError, EOFError, subprocess.SubprocessError):
        return 15
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
