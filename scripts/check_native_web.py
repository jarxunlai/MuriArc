"""Run native browser acceptance against a new disposable local installation.

No existing user databases are accepted. A failed run is stopped with its data
retained. The generated login stays in the owner's private runtime directory.
"""
import argparse
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import runpy
import secrets
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]


def verify_bootstrap_guard(lab):
    # Probe only the private cluster just created for this run. The installer
    # must reject its own initialized schema before touching a fresh data tree.
    existing = lab.data / "deployment-generation.json"
    original = existing.read_bytes()
    proposed = lab.home / "forbidden-reinitialization"
    if proposed.exists():
        raise SystemExit("Expected an unused generation path.")
    env = {**lab.server_env(bootstrap=True),
           "MURIARC_DATA_ROOT": str(proposed),
           "MURIARC_ATTACHMENT_ROOT": str(proposed / "attachments")}
    result = subprocess.run([lab.server], cwd=lab.home, env=env, timeout=30,
                            stdin=subprocess.DEVNULL, capture_output=True)
    if (result.returncode == 0 or b"requires an empty, local database" not in result.stderr
            or proposed.exists() or existing.read_bytes() != original):
        raise SystemExit("The initialized database was not safely rejected.")
    print("PASS existing database refused before adopting a new generation.")


def verify_cookie(lab, secure):
    # Check the response from the loopback backend as a private proxy would.
    # Never print the login request or the Set-Cookie header.
    connection = HTTPConnection("127.0.0.1", lab.port, timeout=15)
    try:
        body = json.dumps({"email": lab.cfg["email"], "password": lab.cfg["root_password"]})
        connection.request("POST", "/api/v1/auth/login", body, {"Content-Type": "application/json"})
        response = connection.getresponse()
        raw = response.read()
        cookie, *flags = response.getheader("Set-Cookie", "").split(";")
        attrs = {flag.strip().lower() for flag in flags}
        if (response.status != 200 or not cookie or ("secure" in attrs) != secure
                or not {"httponly", "samesite=strict", "path=/"} <= attrs):
            raise SystemExit("Login or cookie attributes did not match the installation profile.")
        headers = {"Cookie": cookie, "X-CSRF-Token": json.loads(raw)["data"]["csrf_token"]}
        connection.request("POST", "/api/v1/auth/logout", headers=headers)
        response = connection.getresponse()
        response.read()
        if response.status not in (200, 204):
            raise SystemExit("Test logout failed.")
        print("PASS private login, Strict, HttpOnly, secure=" + str(secure) + " and logout.")
    finally:
        connection.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", type=Path, required=True)
    parser.add_argument("--home", type=Path, required=True)
    parser.add_argument("--pg-bin", type=Path, required=True)
    parser.add_argument("--port", type=int, default=18787)
    parser.add_argument("--db-port", type=int, default=56787)
    parser.add_argument("--mobile-browsers", nargs="+", default=["chromium"],
                        choices=["chromium", "webkit", "firefox"], help="Touch readback engines")
    parser.add_argument("--extra-browser-path", type=Path, help="Optional Playwright cache for WebKit and Firefox")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--standard", action="store_true",
                      help="Read only the standard-v1 demonstration. Never submit application writes or AI turns.")
    mode.add_argument("--seed-sandbox", action="store_true",
                      help="Initialize a separate synthetic workspace via the browser, without a model.")
    args = parser.parse_args()
    home = args.home.expanduser().absolute()
    bundle = args.bundle.resolve(strict=True)
    pnpm = shutil.which("pnpm.cmd" if os.name == "nt" else "pnpm")
    if not pnpm or Path.cwd().resolve() != ROOT or home.exists():
        raise SystemExit("Run from this worktree root with pnpm and a new, empty installation path.")
    os.umask(0o077)
    env = {k: v for k, v in os.environ.items()
           if not k.upper().startswith(("PG", "MURIARC", "RUST_LOG", "PWDEBUG", "DEBUG", "NODE_OPTIONS"))}

    def controller(action, *extra):
        subprocess.run([sys.executable, "-B", bundle / "native_web.py", action, "--home", home, *extra],
                       cwd=ROOT, env=env, check=True)

    controller("install", "--pg-bin", args.pg_bin.resolve(strict=True),
               "--port", str(args.port), "--db-port", str(args.db_port),
               *(["--demo"] if args.standard else []))
    try:
        config = json.loads((home / "config.json").read_text(encoding="utf-8"))
        if config["demo"] != args.standard or config["port"] != args.port or Path(config["bundle"]) != bundle:
            raise SystemExit("Unexpected test installation.")
        native = runpy.run_path(str(bundle / "native_web.py"))
        lab = native["WebLab"](home, config)
        lab.verify_schema(native["verify_bundle"]())
        if lab.sql("SELECT to_regclass('public.project_registration_invitations') IS NOT NULL") != "t":
            raise SystemExit("Registration table missing from the installed PostgreSQL schema.")
        print("PASS installed migration versions and project invitation table.")
        if not args.standard:
            verify_bootstrap_guard(lab)
            verify_cookie(lab, False)
        key = secrets.token_hex(4)
        (home / "native-e2e.json").write_text(json.dumps({
            "id": key, "bundle": str(bundle), "port": args.port,
        }), encoding="utf-8")
        phases = (("standard",) if args.standard else ("write", "workspace")
                  if args.seed_sandbox else ("write", "read", "members"))
        for phase in phases:
            if phase in ("read", "workspace"):
                controller("stop")
                controller("start")
            subprocess.run([pnpm, "--dir", "ui", "exec", "playwright", "test",
                            "--config", "playwright.native.config.ts", "--output", home / "results" / phase],
                           cwd=ROOT, check=True, env={**env, "MURIARC_NATIVE_E2E_HOME": str(home),
                                                   "MURIARC_NATIVE_E2E_PHASE": phase})
            controller("check")
        if args.standard or args.seed_sandbox:
            print("PASS synthetic standard-v1 readback." if args.standard else
                  "PASS synthetic workspace setup and restart without AI.")
            return
        for browser in dict.fromkeys(args.mobile_browsers):
            mobile_env = {**env, "MURIARC_NATIVE_E2E_HOME": str(home),
                          "MURIARC_NATIVE_E2E_PHASE": "mobile", "MURIARC_NATIVE_E2E_ENGINE": browser}
            if browser != "chromium" and args.extra_browser_path:
                mobile_env["PLAYWRIGHT_BROWSERS_PATH"] = str(args.extra_browser_path.resolve(strict=True))
            print("Checking touch workflow with " + browser, flush=True)
            subprocess.run([pnpm, "--dir", "ui", "exec", "playwright", "test",
                            "--config", "playwright.native.config.ts", "--output", home / "results" / browser],
                           cwd=ROOT, check=True, env=mobile_env)
        # Run the existing CI Server smoke against the same disposable lab,
        # including the independent audit readback. Keep credentials off argv.
        subprocess.run([pnpm, "--dir", "ui", "exec", "playwright", "test",
                        "--config", "playwright.server.config.ts", "--reporter", "line",
                        "--output", home / "results/server"], cwd=ROOT, check=True,
                       env={**env, "MURIARC_E2E_BASE_URL": f"http://127.0.0.1:{args.port}",
                            "MURIARC_E2E_EMAIL": config["email"], "MURIARC_E2E_PASSWORD": config["root_password"]})
        print("PASS real browser writes, native restart, persisted readback and audit checks.")
        controller("stop")
        # Exercise the proxy cookie flag on this transient launch only. Do not
        # change the saved configuration or listen on a network interface.
        with native["exclusive"](home):
            secured = native["WebLab"](home, {**config, "secure_cookie": True})
            secured.start()
            secured.check()
            verify_cookie(secured, True)
    finally:
        controller("stop")


if __name__ == "__main__":
    main()
