"""Portable safeguards for the offline Windows package and its lifecycle."""
from __future__ import annotations

import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
import package_personal_windows as package

controller = package.controller
native = package.native


class PersonalTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name).resolve()
        self.home = self.root / "private"
        self.runtime = self.root / "package" / "runtime"
        self.bundle = self.runtime / "web"
        self.bundle.mkdir(parents=True)
        self.pg = self.runtime / "pgsql/bin"
        for module, key, value in ((controller, "RUNTIME", self.runtime), (controller, "PG_BIN", self.pg),
                                   (native, "BUNDLE", self.bundle), (native, "HOST", native.HOST),
                                   (native, "PERSONAL_WINDOWS", False)):
            change = patch.object(module, key, value)
            change.start()
            self.addCleanup(change.stop)
        (self.bundle / "bundle.json").write_text("{}", encoding="utf8")
        self.cfg = dict(version=1, bundle=str(self.bundle), pg_bin=str(self.pg),
                        port=controller.WEB_PORT, db_port=controller.DB_PORT,
                        bundle_sha256=native.digest(self.bundle / "bundle.json"),
                        demo=False, secure_cookie=False)

    def write_config(self, **changes):
        self.home.mkdir(exist_ok=True)
        (self.home / "config.json").write_text(json.dumps({**self.cfg, **changes}), encoding="utf8")

    def test_only_start_may_initialize_and_only_with_no_existing_directory(self):
        with patch.object(native, "install") as install, patch.object(native, "available", return_value=True):
            for action in ("stop", "show-access", "check", "unknown"):
                with self.assertRaises(controller.Refusal):
                    controller.control(action, self.home)
            install.assert_not_called()
            controller.control("start", self.home)
            args, folder = install.call_args.args
            self.assertEqual(folder, self.home)
            self.assertEqual(args.pg_bin, self.pg)
            self.assertFalse(args.demo or args.secure_cookie or args.download_postgres)
            self.assertIs(native.PERSONAL_WINDOWS, True)
            self.assertEqual(native.HOST, "127.0.0.23")
            self.assertNotEqual(args.port, args.db_port)
            self.home.mkdir()
            with self.assertRaises(controller.Refusal):
                controller.control("start", self.home)
            self.write_config()
            (self.home / "install-pending.json").touch()
            with self.assertRaises(controller.Refusal):
                controller.control("start", self.home)
            install.assert_called_once()

    def test_port_conflict_cannot_create_a_partial_installation(self):
        with patch.object(native, "available", return_value=False), patch.object(native, "install") as install:
            with self.assertRaisesRegex(controller.Refusal, "13"):
                controller.control("start", self.home)
            self.assertFalse(self.home.exists())
            install.assert_not_called()

    def test_existing_data_must_match_the_same_unchanged_private_package(self):
        for key, val in (("bundle", str(self.root)), ("port", 8080), ("db_port", 5432),
                         ("pg_bin", "other"), ("demo", True), ("secure_cookie", True),
                         ("version", 2), ("bundle_sha256", "different")):
            with self.subTest(key=key):
                self.write_config(**{key: val})
                with self.assertRaises(controller.Refusal):
                    controller.installation(self.home)
        self.write_config()
        self.assertEqual(controller.installation(self.home).pg, self.pg)

    def test_show_access_rejects_redirected_output(self):
        self.write_config()
        with patch.object(sys.stdin, "isatty", return_value=True), patch.object(sys.stdout, "isatty", return_value=False):
            with self.assertRaisesRegex(controller.Refusal, "14"):
                controller.control("show-access", self.home)

    def test_rejects_relative_package_and_ancestor_paths(self):
        for path in [Path("relative"), self.runtime.parent, self.runtime / "data", self.root]:
            with self.subTest(path=path), self.assertRaises((controller.Refusal, native.LocalError)):
                controller.validate_home(path)

    def test_corrupt_dependency_is_rejected_before_extraction(self):
        bad = self.root / "python.zip"
        bad.write_bytes(b"invalid")
        with self.assertRaisesRegex(SystemExit, "Wrong runtime archive"):
            package.archive(self.root, ("https://example.invalid/python.zip", "0" * 64))

    def test_non_ascii_program_location_only_caches_verified_tools(self):
        if not str(self.root).isascii():
            self.skipTest("Requires a temporary directory with an ASCII path")
        tools = self.runtime / "程序" / "pgsql" / "bin"
        tools.mkdir(parents=True)
        (tools / "postgres.exe").write_bytes(b"original")
        with patch.object(controller, "PG_BIN", tools), patch.object(native, "protect") as protect:
            cache = controller.postgres_tools(self.home, create=True)
            protect.assert_called_once()
            self.assertTrue(str(cache).isascii())
            self.assertEqual(controller.postgres_tools(self.home), cache)
            self.assertFalse(self.home.exists())
            (cache / "postgres.exe").write_bytes(b"wrong")
            with self.assertRaisesRegex(controller.Refusal, "12"):
                controller.postgres_tools(self.home)
            with self.assertRaisesRegex(controller.Refusal, "17"):
                controller.postgres_tools(self.root / "用户" / "private", create=True)

    def test_database_path_probe_is_the_only_native_encoded_query(self):
        lab = native.WebLab(self.home, {**self.cfg, "owner_password": "fixture"})
        path = "D:/个人/数据"
        raw = path.encode("mbcs" if native.WINDOWS else "utf8", errors="replace")
        result = subprocess.CompletedProcess([], 0, stdout=raw + b"\r\n")
        with patch.object(native, "command", return_value=result) as run:
            location = lab.sql("SHOW data_directory", database="postgres", native_path=True)
            self.assertEqual(location, raw.decode("mbcs" if native.WINDOWS else "utf8"))
            self.assertEqual(run.call_args.kwargs["env"]["PGCLIENTENCODING"],
                             "SQL_ASCII" if native.WINDOWS else "UTF8")
            result.stdout = "合成".encode("utf8")
            self.assertEqual(lab.sql("SELECT 1"), "合成")
            self.assertEqual(run.call_args.kwargs["env"]["PGCLIENTENCODING"], "UTF8")

    def test_only_the_running_personal_controller_enables_direct_entry(self):
        lab = native.WebLab(self.home, {**self.cfg, "owner_password": "fixture", "app_password": "fixture",
                                        "lab_id": "lab", "user_id": "owner", "email": "example.invalid",
                                        "root_password": "fixture"})
        key = "MURIARC_PERSONAL_WINDOWS"
        with patch.dict("os.environ", {key: "1"}):
            self.assertNotIn(key, lab.server_env())
            with patch.object(native, "PERSONAL_WINDOWS", True):
                self.assertNotIn(key, lab.server_env(bootstrap=True))
                self.assertEqual(lab.server_env()[key], "1")
