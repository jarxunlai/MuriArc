"""End-to-end signed GitHub Release simulation. Only new private test homes are accepted."""
import argparse
import contextlib
from http.client import HTTPConnection
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import shutil
import subprocess
import sys
import threading
import time

import native_auto as auto
import native_update_release as publisher
import native_web as native


def mirror(assets, name, version):
    class Handler(BaseHTTPRequestHandler):
        test = "empty"
        downloads = 0

        def log_message(self, *args):
            pass

        def do_GET(self):
            kind = Handler.test
            selected = "0.1.2" if kind == "next" else version
            tag = auto.PREFIX + selected
            files = assets / selected
            if self.path == "/releases":
                releases = [{"draft": False, "tag_name": "server-tester-v9.0.0", "published_at": "now"}]
                if kind != "empty":
                    releases.append({"draft": False, "prerelease": True, "published_at": "now", "tag_name": tag,
                                     "assets": [{"name": name + ext, "state": "uploaded"}
                                                for ext in (".tuf.json", ".zip")]})
                body = json.dumps(releases).encode()
            elif self.path == f"/download/{tag}/{name}.tuf.json":
                body = (files / (name + ".tuf.json")).read_bytes()
                if kind == "bad-signature":
                    chain = json.loads(body)
                    chain["targets"]["signatures"][0]["sig"] = "invalid"
                    body = json.dumps(chain).encode()
            elif self.path == f"/download/{tag}/{name}.zip":
                Handler.downloads += 1
                body = (files / (name + ".zip")).read_bytes()
                if kind == "bad-payload":
                    body = bytes([body[0] ^ 1]) + body[1:]
            else:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    return Handler


def reset_inventory(bundle):
    path = bundle / "bundle.json"
    meta = native.read_json(path)
    meta["dirty"] = True
    files = native.inventory(bundle)
    files.pop("bundle.json")
    meta["files"] = files
    native.write_json(path, meta)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--pg-bin", type=Path)
    parser.add_argument("--port", type=int, default=19391)
    parser.add_argument("--db-port", type=int, default=26391)
    args = parser.parse_args()
    root = publisher.external(args.output)
    bundle = args.bundle.resolve(strict=True)
    if root.exists() or root.is_relative_to(bundle):
        raise SystemExit("Use a new external test directory.")
    root.mkdir(parents=True, mode=0o700)
    native.protect(root)
    home, app, future, keys = (root / p for p in ("home", "client", "future", "signer"))
    personal = (bundle / "runtime/web").is_dir()
    source = bundle / "runtime/web" if personal else bundle
    meta = native.verify_bundle(source)
    if "build_version" not in meta or personal != (meta["native_update"]["edition"] == "personal"):
        raise SystemExit("Choose a matching automatic build.")
    name = auto.target_name(sys.platform, meta["native_update"]["edition"])
    version = "0.1.1"
    publisher.init(keys)
    shutil.copytree(source, future)
    shutil.copyfile(keys / "root.json", future / "update-root.json")
    reset_inventory(future)
    for release in (version, "0.1.2"):
        publisher.prepare(keys, [future], root / "assets" / release, release)
    verifier_meta = native.read_json(future / "bundle.json")
    identity = verifier_meta["native_update"]["identity"]
    chain = root / "assets" / version / (name + ".tuf.json")
    try:
        auto.verify_chain(source, chain, name, version, identity)
    except auto.Rejected as failure:
        assert str(failure) == "signature_rejected"
    else:
        raise AssertionError("Untrusted publisher accepted")
    print("PASS unrelated signing root refused", flush=True)
    handler = mirror(root / "assets", name, version)
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{server.server_address[1]}"
        shutil.copytree(bundle, app)
        client = app / "runtime/web" if personal else app
        shutil.copyfile(keys / "root.json", client / "update-root.json")
        # Only this throwaway controller uses the local mirror and accelerated
        # timer. The delivered program has no endpoint or key override.
        script = client / "native_auto.py"
        text = script.read_text(encoding="utf-8")
        text = text.replace('API = f"https://api.github.com/repos/{REPO}/releases?per_page=100"',
                            'API = "' + base + '/releases"')
        text = text.replace('DOWNLOAD = f"https://github.com/{REPO}/releases/download"',
                            'DOWNLOAD = "' + base + '/download"')
        script.write_text(text.replace("INTERVAL = 15 * 60", "INTERVAL = 2")
                          .replace("RETRY = 120", "RETRY = 2"), encoding="utf-8")
        reset_inventory(client)
        host, port = ("127.0.0.23", 18723) if personal else ("127.0.0.1", args.port)

        def control(action):
            if personal:
                command = [app / "runtime/python/python.exe", "-IB", app / "runtime/controller.py",
                           action, home]
            else:
                command = [sys.executable, "-B", client / "native_web.py", action, "--home", home]
                if action == "install":
                    command.extend(["--pg-bin", args.pg_bin.resolve(strict=True), "--port", str(port),
                                    "--db-port", str(args.db_port)])
            subprocess.run(command, env=native.environment(), check=True, timeout=240)

        def request(method, path, headers=None, body=None):
            with contextlib.closing(HTTPConnection(host, port, timeout=10)) as http:
                http.request(method, path, headers=headers or {}, body=body)
                r = http.getresponse()
                raw = r.read()
                if r.status != 200:
                    raise AssertionError(f"Unexpected {method} {path} status {r.status}")
                return raw, r.getheader("Set-Cookie", "").split(";")[0]

        control("start" if personal else "install")
        try:
            cfg = native.read_json(home / "config.json")
            route = native.read_json(home / "instance.json")
            before = (home / "generation/deployment-generation.json").read_bytes()
            if personal:
                body, cookie = request("POST", "/api/v1/auth/personal", {
                    "Origin": f"http://{host}:{port}", "Sec-Fetch-Site": "same-origin",
                    "X-MuriArc-Personal": "open"})
            else:
                body, cookie = request("POST", "/api/v1/auth/login", {"Content-Type": "application/json"},
                                       json.dumps({"email": cfg["email"], "password": cfg["root_password"]}))
            headers = {"Cookie": cookie, "X-CSRF-Token": json.loads(body)["data"]["csrf_token"],
                       "Content-Type": "application/json"}
            assert cookie and b"muriarc-native-version" not in request("GET", "/")[0]
            count = 0

            def wait_for(expected):
                nonlocal count
                deadline = time.monotonic() + 55
                status = home / "update-status.json"
                found = "none"
                while time.monotonic() < deadline:
                    request("GET", "/api/v1/projects", headers)
                    count += 1
                    if status.is_file():
                        found = native.read_json(status)["status"]
                        if found == expected:
                            return
                    time.sleep(0.08)
                raise AssertionError(f"Expected {expected}, observed {found}")

            for phase, expected in [("empty", "current"), ("bad-signature", "signature_rejected"),
                                    ("bad-payload", "digest_mismatch")]:
                handler.test = phase
                wait_for(expected)
                assert native.read_json(home / "instance.json") == route
                assert native.read_json(home / "config.json") == cfg
                if phase != "bad-payload":
                    assert not handler.downloads
                print("PASS", expected, "kept active service", flush=True)

            # The sole trigger is appearance of the valid signed pair on
            # the mock release. No manual update/check/start in this interval.
            payload = b'{"name":"Automatic upgrade test"}'
            with contextlib.closing(HTTPConnection(host, port, timeout=60)) as ongoing:
                ongoing.request("POST", "/api/v1/projects", payload[:4],
                                {**headers, "Content-Length": str(len(payload))})
                time.sleep(0.3)
                handler.test = "valid"
                wait_for("installed")
                ongoing.send(payload[4:])
                response = ongoing.getresponse()
                response.read()
                assert response.status == 201
            current = native.read_json(home / "instance.json")
            assert route["entry"] == current["entry"] and route["id"] != current["id"]
            installed = native.read_json(home / "config.json")
            assert installed["release"]["version"] == version
            assert installed["bundle"] == cfg["bundle"] and installed["lab_id"] == cfg["lab_id"]
            assert b'muriarc-native-version" content="0.1.1' in request("GET", "/")[0]
            downloads = handler.downloads
            wait_for("current")
            assert handler.downloads == downloads
            print("PASS automatic install, unchanged entry and session,", count, "successful reads, no repeat download",
                  flush=True)
            handler.test = "next"
            wait_for("installed")
            next_route = native.read_json(home / "instance.json")
            assert next_route["entry"] == current["entry"] and next_route["id"] != current["id"]
            assert native.read_json(home / "config.json")["release"]["version"] == "0.1.2"
            assert b'muriarc-native-version" content="0.1.2' in request("GET", "/")[0]
            handler.test = "valid"
            wait_for("current")
            assert handler.downloads == downloads + 1
            print("PASS second automatic release, old listing ignored,", count, "total authenticated reads")
            control("stop")
            control("start")
            rows = json.loads(request("GET", "/api/v1/projects", headers)[0])["data"]
            assert sum(row["name"] == "Automatic upgrade test" for row in rows) == 1
            assert (home / "generation/deployment-generation.json").read_bytes() == before
            assert b'muriarc-native-version" content="0.1.2' in request("GET", "/")[0]
            print("PASS original launcher after restart, one in-flight write, same generation and updated UI")
        finally:
            control("stop")
            server.shutdown()


if __name__ == "__main__":
    main()
