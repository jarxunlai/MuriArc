"""Isolation and failure behavior of the local, non-container controller."""
from __future__ import annotations

from argparse import Namespace
import hashlib
import io
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import native_web as native
import package_native_web as package


class Response(io.BytesIO):
    def __init__(self, data, start, end, total, status=206):
        super().__init__(data)
        self.status = status
        self.headers = {"Content-Range": f"bytes {start}-{end}/{total}"}

    def geturl(self):
        return native.PG_URL


class NativeControllerTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.home = self.root / "private"
        self.bundle = self.root / "bundle"
        self.bundle.mkdir()
        replacement = patch.object(native, "BUNDLE", self.bundle)
        replacement.start()
        self.addCleanup(replacement.stop)
        self.args = Namespace(port=18001, db_port=55531, demo=False, secure_cookie=False,
                              download_postgres=False, pg_bin=self.root / "unused")
        self.metadata = {"platform": sys.platform, "format": 1, "source_commit": "a" * 40}

    def package(self):
        files = {}
        for entry in ["native_web.py", "ui/index.html", "LICENSE", "NOTICE",
                      f"bin/muriarc-server{native.SUFFIX}", f"bin/muriarc-standard-fixture{native.SUFFIX}"]:
            dest = self.bundle / entry
            dest.parent.mkdir(exist_ok=True)
            dest.write_bytes(entry.encode("utf-8"))
            files[entry] = native.digest(dest)
        (self.bundle / "bundle.json").write_text(json.dumps({**self.metadata, "files": files}), encoding="utf-8")

    def test_server_packaging_rejects_an_offline_or_local_frontend(self):
        index = self.bundle / "index.html"
        for mode in ("local", "demo", "auto"):
            index.write_text(f'<meta name="muriarc-gateway" content="{mode}">', encoding="utf-8")
            with self.subTest(mode=mode), self.assertRaises(SystemExit):
                package.require_remote_ui(self.bundle)
        index.write_text('<meta name="muriarc-gateway" content="remote">', encoding="utf-8")
        package.require_remote_ui(self.bundle)
        (self.bundle / "MuriArc-Preview.html").write_text("offline", encoding="utf-8")
        with self.assertRaises(SystemExit):
            package.require_remote_ui(self.bundle)

    def test_schema_check_rejects_a_cached_binary_missing_new_migrations(self):
        lab = object.__new__(native.WebLab)
        with patch.object(lab, "sql", return_value="1\n3"):
            lab.verify_schema({"postgres_migrations": [1, 3]})
            for versions in ([1, 3, 4], [1, 2, 3], [1], [], None):
                with self.subTest(versions=versions), self.assertRaises(native.LocalError):
                    lab.verify_schema({"postgres_migrations": versions})

    def test_manifest_checks_every_file_but_does_not_hash_itself(self):
        self.package()
        self.assertEqual(native.verify_bundle()["source_commit"], "a" * 40)
        (self.bundle / "ui" / "index.html").write_bytes(b"changed")
        with self.assertRaisesRegex(native.LocalError, "contents changed"):
            native.verify_bundle()
        self.package()
        (self.bundle / "ui" / "untracked.js").write_bytes(b"extra")
        with self.assertRaises(native.LocalError):
            native.verify_bundle()

    def test_rejects_git_runtime_overlap_and_traversal(self):
        self.assertEqual(native.safe_home(self.home), self.home)
        (self.root / "checkout").mkdir()
        (self.root / "checkout" / ".git").write_text("gitdir: linked")
        for bad in [self.root, self.bundle, self.bundle / "nested", self.home / ".." / "new",
                    self.root / "checkout" / "data", Path(self.root.anchor)]:
            with self.subTest(path=bad), self.assertRaises(native.LocalError):
                native.safe_home(bad)

    def test_never_installs_over_an_existing_directory(self):
        self.package()
        self.home.mkdir()
        sentinel = self.home / "existing"
        sentinel.write_bytes(b"retain me")
        with self.assertRaisesRegex(native.LocalError, "already exists"):
            native.install(self.args, self.home)
        self.assertEqual(sentinel.read_bytes(), b"retain me")
        self.assertEqual(list(self.home.iterdir()), [sentinel])

    def test_ports_are_checked_before_initialization(self):
        self.package()
        for bad in (0, -1, 1023, 65536, None):
            with self.assertRaises(native.LocalError):
                native.available(bad)
        self.args.db_port = self.args.port
        with self.assertRaises(native.LocalError):
            native.install(self.args, self.home)
        self.assertFalse(self.home.exists())
        with socket.socket() as listener:
            listener.bind((native.HOST, 0))
            listener.listen()
            self.assertFalse(native.available(listener.getsockname()[1]))

    def test_child_error_never_echoes_argv_or_database_output(self):
        with patch.object(subprocess, "run", return_value=subprocess.CompletedProcess(
                ["exe", "synthetic-arg"], 9, b"sensitive-stdout", b"sensitive-stderr")):
            with self.assertRaises(native.LocalError) as failure:
                native.command(["exe", "synthetic-arg"])
        self.assertNotIn("sensitive", str(failure.exception))
        self.assertNotIn("synthetic-arg", str(failure.exception))

    def test_runtime_does_not_inherit_bootstrap_or_another_database(self):
        with patch.dict(os.environ, {"MURIARC_PREVIEW_BOOTSTRAP": "true", "MURIARC_ROOT_PASSWORD": "unrelated",
                                     "PGSERVICE": "bad", "PGHOST": "untrusted", "RUST_LOG": "trace"}):
            found = native.environment()
            for key in ["MURIARC_PREVIEW_BOOTSTRAP", "MURIARC_ROOT_PASSWORD", "PGSERVICE", "PGHOST", "RUST_LOG"]:
                self.assertNotIn(key, found)
            cfg = {"pg_bin": str(self.root), "port": 18888, "db_port": 58888, "demo": False,
                   "owner_password": "1" * 64, "app_password": "2" * 64, "root_password": "synthetic",
                   "email": "owner@example.test", "lab_id": "synthetic", "user_id": "synthetic",
                   "secure_cookie": True}
            lab = native.WebLab(self.home, cfg)
            env = lab.server_env()
            self.assertEqual(env["MURIARC_BIND_ADDR"], "127.0.0.1:18888")
            for key in ["MURIARC_PREVIEW_BOOTSTRAP", "MURIARC_LOCAL_INIT_ONLY", "MURIARC_EXTERNAL_API_ENABLED"]:
                self.assertEqual(env[key], "false")
            self.assertEqual(env["MURIARC_SESSION_COOKIE_SECURE"], "true")
            self.assertTrue(env["MURIARC_DATABASE_URL"].startswith("postgresql://muriarc_web:"))
            self.assertTrue(lab.server_env(bootstrap=True)["MURIARC_DATABASE_URL"].startswith("postgresql://muriarc_owner:"))
            self.assertNotIn("127.0.0.1", lab.access_location())
            with patch.object(lab, "sql", return_value="f"), self.assertRaises(native.LocalError):
                lab.verify_role()

    def test_stop_allows_the_database_to_sync_and_surfaces_a_pending_shutdown(self):
        self.home.mkdir()
        lab = native.WebLab(self.home, {"pg_bin": str(self.root), "port": 18782, "db_port": 55001})
        with patch.object(lab, "pg_running", return_value=True), patch.object(
                native, "command", return_value=subprocess.CompletedProcess([], 1)) as execute:
            with self.assertRaisesRegex(native.LocalError, "not finished shutting down"):
                lab.stop()
        args, kwargs = execute.call_args
        self.assertEqual(args[0][-6:], ["-t", "600", "-w", "-m", "fast", "stop"])
        self.assertGreater(kwargs["timeout"], 600)
        self.assertFalse(kwargs["capture"])

    def test_partial_install_never_erases_database_or_marks_it_completed(self):
        self.package()

        def fail_after_init(lab, metadata):
            lab.cluster.mkdir()
            (lab.cluster / "PG_VERSION").write_bytes(b"17")
            raise native.LocalError("simulated failure")

        with (patch.object(native, "protect"), patch.object(native, "available", return_value=True),
              patch.object(native, "database_tools", return_value=self.root),
              patch.object(native.WebLab, "initialize", fail_after_init), patch.object(native.WebLab, "stop") as stop):
            with self.assertRaisesRegex(native.LocalError, "simulated failure"):
                native.install(self.args, self.home)
            stop.assert_called_once()
        self.assertTrue((self.home / "install-pending.json").exists())
        self.assertFalse((self.home / "config.json").exists())
        self.assertEqual((self.home / "postgres" / "PG_VERSION").read_bytes(), b"17")

    def test_download_resumes_at_first_missing_byte_and_verifies_digest(self):
        payload = b"frozen-archive"
        length = len(payload)
        ranges = []

        def server(request, timeout):
            ranges.append(request.get_header("Range"))
            start = 0 if len(ranges) == 1 else 4
            return Response(payload[:4] if start == 0 else payload[4:], start, length - 1, length)

        with (patch.object(native, "PG_BYTES", length),
              patch.object(native, "PG_SHA256", hashlib.sha256(payload).hexdigest()),
              patch.object(native.urllib.request, "urlopen", side_effect=server)):
            content = io.BytesIO()
            native.download_postgres_archive(content)
            self.assertEqual(content.read(), payload)
            self.assertEqual(ranges, [f"bytes=0-{length-1}", f"bytes=4-{length-1}"])

    def test_transport_failure_has_a_finite_retry_budget(self):
        with (patch.object(native.urllib.request, "urlopen", side_effect=TimeoutError()) as request,
              patch("builtins.print")):
            with self.assertRaisesRegex(native.LocalError, "download incomplete"):
                native.download_postgres_archive(io.BytesIO())
            self.assertEqual(request.call_count, 5)

    def test_wrong_content_or_range_never_reaches_extraction(self):
        with patch.object(native, "PG_BYTES", 4):
            for response in [Response(b"abcd", 1, 3, 4), Response(b"abcd", 0, 3, 4),
                             Response(b"abcde", 0, 3, 4, status=200)]:
                with (patch.object(native.urllib.request, "urlopen", return_value=response),
                      self.assertRaises(native.LocalError)):
                    native.download_postgres_archive(io.BytesIO())

    def test_demo_and_scratch_use_different_cookie_hosts(self):
        cfg = {"pg_bin": str(self.root), "port": 8787, "db_port": 55487}
        scratch = native.WebLab(self.home, cfg)
        demo = native.WebLab(self.home, {**cfg, "demo": True, "port": 8788})
        self.assertEqual(scratch.access_location(), "http://127.0.0.1:8787/")
        self.assertEqual(demo.access_location(), "http://localhost:8788/")
        self.assertEqual(native.HOST, "127.0.0.1")

    def test_show_access_refuses_a_redirected_console(self):
        self.home.mkdir(mode=0o700)
        native.write_json(self.home / "config.json", {
            "version": 1, "bundle": str(self.bundle), "pg_bin": str(self.root),
            "port": 18888, "db_port": 58888,
        })
        output = io.StringIO()
        with (patch.object(sys, "argv", ["native_web.py", "show-access", "--home", str(self.home)]),
              patch.object(sys, "stdout", output), patch.object(os, "umask")):
            with self.assertRaisesRegex(native.LocalError, "private console"):
                native.main()
        self.assertEqual(output.getvalue(), "")


if __name__ == "__main__":
    unittest.main()
