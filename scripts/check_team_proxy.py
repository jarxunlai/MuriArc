"""Exercise the bundled intranet proxy with a new disposable lab, on Linux loopback only."""

from __future__ import annotations

import argparse
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPSConnection
import json
import os
from pathlib import Path
import secrets
import shutil
import signal
import socket
import ssl
import subprocess
import sys
import time

ROOT = Path(__file__).resolve().parents[1]
HOSTNAME = "lab.muriarc.test"


def require(condition, message):
    if not condition:
        raise SystemExit(message)


class LocalTLS(HTTPSConnection):
    def connect(self):
        raw = socket.create_connection(("127.0.0.1", self.port), timeout=self.timeout)
        self.sock = self._context.wrap_socket(raw, server_hostname=HOSTNAME)


class Browser:
    """Small same-origin contract client. Never serialize response headers or secrets."""

    def __init__(self, port, tls):
        self.port = port
        self.tls = tls
        self.cookie = self.csrf = ""

    def call(self, method, path, data=None, *, expected=(200,), host=HOSTNAME):
        with self._request(method, path, data, host) as response:
            raw = response.read()
            require(response.status in expected, f"{method} {path.split('?')[0]} returned HTTP {response.status}")
            if response.status >= 400 or not raw:
                return response.status
            if path == "/":
                require(b"<title>MuriArc</title>" in raw, "Expected the real SPA.")
                return None
            result = json.loads(raw).get("data")
            if path == "/api/v1/auth/login":
                value, *flags = response.getheader("Set-Cookie", "").split(";")
                require(value and {"secure", "httponly", "samesite=strict"} <= {f.strip().lower() for f in flags},
                        "Missing private cookie attributes.")
                self.cookie = value
                self.csrf = result["csrf_token"]
            return result

    def _request(self, method, path, data, host):
        conn = LocalTLS(HOSTNAME, self.port, context=self.tls, timeout=20)
        headers = {"Host": host, "Connection": "close", "Content-Type": "application/json"}
        if self.cookie:
            headers["Cookie"] = self.cookie
            if method != "GET":
                headers["X-CSRF-Token"] = self.csrf
        conn.request(method, path, None if data is None else json.dumps(data), headers)
        return conn.getresponse()


def verify_team(port, tls, config):
    owner, viewer = Browser(port, tls), Browser(port, tls)
    owner.call("GET", "/")
    owner.call("GET", "/", host="not-our-lab.test", expected=(421,))
    viewer.call("GET", "/api/v1/animals", expected=(401,))
    capabilities = owner.call("GET", "/api/v1/runtime/capabilities")
    require(capabilities["invitation_registration"], "Private invitation registration is unavailable.")
    owner.call("POST", "/api/v1/auth/login", {"email": config["email"], "password": config["root_password"]})
    project = owner.call("POST", "/api/v1/projects", {"name": "Viewer project"}, expected=(201,))
    hidden = owner.call("POST", "/api/v1/projects", {"name": "Other project"}, expected=(201,))
    email = "test-" + secrets.token_hex(6) + "@example.org"
    invite = owner.call("POST", "/api/v1/admin/invitations", {
        "projectId": project["id"], "email": email, "currentPassword": config["root_password"],
    }, expected=(201,))
    password = secrets.token_urlsafe(30)
    payload = {"email": email, "code": invite["code"], "password": password, "displayName": "Viewer"}
    viewer.call("POST", "/api/v1/auth/register", payload, expected=(201,))
    viewer.call("POST", "/api/v1/auth/register", payload, expected=(400,))
    viewer.call("POST", "/api/v1/auth/login", {"email": email, "password": password})
    viewer.call("GET", "/api/v1/admin/invitations", expected=(403,))
    viewer.call("GET", "/api/v1/animals?project_id=" + hidden["id"], expected=(403, 404))
    viewer.call("POST", "/api/v1/projects", {"name": "Should not be created"}, expected=(403,))

    def assert_scope(index):
        client = owner if index % 2 else viewer
        visible = {row["id"] for row in client.call("GET", "/api/v1/projects")}
        require(visible == ({project["id"], hidden["id"]} if index % 2 else {project["id"]}),
                "Unexpected project visibility under concurrent reads.")

    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(assert_scope, range(64)))
    owner.call("POST", "/api/v1/auth/logout", expected=(200, 204))
    viewer.call("POST", "/api/v1/auth/logout", expected=(200, 204))
    viewer.call("GET", "/api/v1/projects", expected=(401,))
    print("PASS trusted test TLS, host check, Secure cookies, registration, 64 concurrent-scope checks and logout.")
    # Exercise admission control with no credentials. No account login attempts.
    limited = False
    for _ in range(18):
        status = Browser(port, tls).call("POST", "/api/v1/auth/register", {}, expected=(400, 422, 429))
        if status == 429:
            limited = True
            break
    require(limited, "The authentication burst limit was not applied.")
    owner.call("GET", "/")
    print("PASS authentication burst limit and unaffected static page.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for name in ("bundle", "home", "pg-bin", "nginx"):
        parser.add_argument("--" + name, type=Path, required=True)
    parser.add_argument("--port", type=int, default=18861)
    parser.add_argument("--db-port", type=int, default=56861)
    parser.add_argument("--tls-port", type=int, default=18862)
    args = parser.parse_args()
    home = args.home.expanduser().absolute()
    bundle = args.bundle.resolve(strict=True)
    require(sys.platform == "linux" and os.getuid() != 0 and Path.cwd().resolve() == ROOT and not home.exists(),
            "Run as an unprivileged Linux user at the worktree root with a new home.")
    ports = (args.port, args.db_port, args.tls_port)
    require(len(set(ports)) == 3 and all(1024 <= p <= 65535 for p in ports), "Choose three distinct nonprivileged ports.")
    require(shutil.which("openssl"), "Install OpenSSL first.")
    os.umask(0o077)
    env = {k: v for k, v in os.environ.items() if not k.upper().startswith(("PG", "MURIARC", "RUST_LOG"))}

    def control(command, *extra):
        subprocess.run([sys.executable, "-B", bundle / "native_web.py", command, "--home", home, *extra],
                       env=env, cwd=ROOT, check=True)

    control("install", "--secure-cookie", "--pg-bin", args.pg_bin.resolve(strict=True),
            "--port", str(args.port), "--db-port", str(args.db_port))
    proxy = None
    try:
        cfg = json.loads((home / "config.json").read_text(encoding="utf-8"))
        require(cfg["secure_cookie"] and not cfg["demo"] and cfg["port"] == args.port
                and Path(cfg["bundle"]) == bundle, "Unexpected synthetic lab.")
        work = home / "proxy-test"
        work.mkdir(mode=0o700)
        # One temporary certificate. No host trust store, DNS or daemon configuration changes.
        subprocess.run(["openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
                        "-subj", "/CN=" + HOSTNAME, "-addext", "subjectAltName=DNS:" + HOSTNAME,
                        "-keyout", "lab.key", "-out", "lab.fullchain.pem"], cwd=work, check=True,
                       env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        tls = ssl.create_default_context(cafile=str(work / "lab.fullchain.pem"))
        template = (bundle / "nginx-lab.conf.example").read_text(encoding="utf-8")
        require(template == (ROOT / "deploy/native-preview/nginx-lab.conf.example").read_text(encoding="utf-8"),
                "Proxy template is stale.")
        template = template.replace("127.0.0.1:8443", f"127.0.0.1:{args.tls_port}")
        template = template.replace("127.0.0.1:8787", f"127.0.0.1:{args.port}").replace("/etc/muriarc/tls/", "")
        paths = "".join(f"  {name}_temp_path {name};\n" for name in ("proxy", "client_body", "fastcgi", "scgi", "uwsgi"))
        (work / "nginx.conf").write_text(
            "daemon off;\nmaster_process off;\nerror_log stderr crit;\npid lab.pid;\nevents {}\nhttp {\n"
            + paths + template + "\n}\n", encoding="utf-8")
        command = [args.nginx.resolve(strict=True), "-p", str(work) + "/", "-e", "stderr", "-c", "nginx.conf"]
        subprocess.run([*command, "-t"], check=True, cwd=work, env=env)
        proxy = subprocess.Popen(command, cwd=work, env=env, stdin=subprocess.DEVNULL)
        for _ in range(100):
            require(proxy.poll() is None, "Test proxy stopped unexpectedly.")
            try:
                with socket.create_connection(("127.0.0.1", args.tls_port), timeout=.25):
                    break
            except OSError:
                time.sleep(.05)
        verify_team(args.tls_port, tls, cfg)
    finally:
        try:
            if proxy is not None and proxy.poll() is None:
                proxy.send_signal(signal.SIGQUIT)
                proxy.wait(timeout=30)
        finally:
            control("stop")


if __name__ == "__main__":
    main()
