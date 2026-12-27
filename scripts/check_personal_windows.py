"""Exercise a newly unpacked private Windows preview, never an existing installation."""
from __future__ import annotations

import argparse
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import time
import zipfile

import package_personal_windows as package


def verify_personal_boundary():
    """Inspect only status codes. Never display a cookie or a session response."""
    host = package.controller.HOST
    port = package.controller.WEB_PORT
    direct = {"Origin": f"http://{host}:{port}", "Sec-Fetch-Site": "same-origin",
              "X-MuriArc-Personal": "open"}
    for method, path, headers, expected in [
        ("GET", "personal/changes", {}, 401),
        ("GET", "animals", {}, 401),
        ("POST", "auth/login", {}, 404),
        ("POST", "auth/personal", {}, 403),
        ("POST", "auth/personal", {**direct, "Origin": "https://example.invalid"}, 403),
        ("POST", "auth/personal", {**direct, "Host": "localhost"}, 403),
        ("POST", "auth/personal", {**direct, "X-Forwarded-For": host}, 403),
    ]:
        connection = HTTPConnection(host, port, timeout=5)
        try:
            connection.request(method, "/api/v1/" + path, headers=headers)
            response = connection.getresponse()
            if response.status != expected or response.getheader("Set-Cookie"):
                raise SystemExit(f"Unexpected {method} {path} result ({response.status})")
        finally:
            connection.close()
    print("PASS anonymous, cross-origin, alternate host and forwarded requests rejected", flush=True)


def check(archive: Path, location: Path):
    if sys.platform != "win32" or Path.cwd().resolve() != package.web.ROOT:
        raise SystemExit("Use the Windows worktree root.")
    root = package.external(location)
    root.mkdir(parents=True, exist_ok=False)
    with zipfile.ZipFile(archive) as source:
        if any(name.endswith("MuriArc.Test.exe") for name in source.namelist()):
            raise SystemExit("Test executable found in distribution.")
        source.extractall(root / "程序 文件")
    [app] = (root / "程序 文件").glob("*/MuriArc.exe")
    out = app.parent
    runtime = out / "runtime"
    home = root / "启动 测试"
    environment = {k: v for k, v in os.environ.items() if not k.upper().startswith(
        ("MURIARC", "PG", "RUST_LOG", "WEBVIEW2", "PWDEBUG", "DEBUG", "NODE_OPTIONS"))}

    def control(action):
        return subprocess.run([runtime / "python/python.exe", "-IB", runtime / "controller.py", action, home],
                              env=environment, capture_output=True, timeout=760)

    # First boot the exact shipped executable without any browser debugging.
    startup = subprocess.STARTUPINFO()
    startup.dwFlags |= subprocess.STARTF_USESHOWWINDOW
    startup.wShowWindow = subprocess.SW_HIDE
    process = subprocess.Popen([app, "--home=" + str(home)], cwd=out, env=environment, startupinfo=startup)
    try:
        deadline = time.monotonic() + 180
        while not (home / "webview2/EBWebView/Default").is_dir():
            if process.poll() is not None or time.monotonic() > deadline:
                raise SystemExit("Shipped window failed to initialize.")
            time.sleep(.5)
        control("check").check_returncode()
        verify_personal_boundary()
        access = control("show-access")
        if access.returncode != 14 or access.stdout or access.stderr:
            raise SystemExit("Redirected login display was not refused silently.")
        print("PASS unmodified launcher, local runtime, Chinese paths and private console guard", flush=True)
    finally:
        if process.poll() is None:
            process.terminate()
            process.wait(timeout=20)
        if (home / "config.json").exists():
            control("stop").check_returncode()

    # Only the synthetic predecessor gets a CDP test host. Both the update
    # target and its pinned catalog remain exactly as extracted.
    prior = root / "earlier"
    shutil.copytree(out, prior)
    manifest = prior / "runtime/web/bundle.json"
    meta = json.loads(manifest.read_text(encoding="utf-8"))
    meta.update(dirty=True, test_fixture="synthetic-earlier-build")
    package.native.write_json(manifest, meta)
    catalog = prior / "runtime/files.sha256"
    lines = catalog.read_text(encoding="utf-8").splitlines(keepends=True)
    catalog.write_text("".join(package.native.digest(manifest) + line[64:]
                               if line[66:].strip() == "runtime/web/bundle.json" else line
                               for line in lines), encoding="utf-8")
    package.compile_window(prior, catalog, "MuriArc.Test.exe", "/define:PERSONAL_E2E")
    subprocess.run(["node", "ui/personal-e2e/check.mjs", prior, root, out], check=True, env=environment)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, required=True, help="Trusted ZIP built by this worktree")
    parser.add_argument("--output", type=Path, required=True, help="New directory outside Git")
    args = parser.parse_args()
    check(args.archive, args.output)
