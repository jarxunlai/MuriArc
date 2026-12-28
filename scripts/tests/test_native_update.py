"""Control-plane contracts for unsigned, compatible native preview replacements."""
from copy import deepcopy
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import uuid

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import native_web as native


class NativeUpdateTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.home, self.old, self.target = (self.root / n for n in ("home", "old", "target"))
        for folder in [self.home / "generation", self.home / "postgres"]:
            folder.mkdir(parents=True)
        change = patch.object(native, "BUNDLE", self.target)
        change.start()
        self.addCleanup(change.stop)
        identity = dict(application_version="1.0.0", data_epoch="E0001", backend_state_digest="test",
                        gateway_contract_revision="gateway-v1")
        self.generation = dict(format_version=1, generation_id=str(uuid.uuid4()),
                               data_epoch="E0001", backend_state_digest="test")
        native.write_json(self.home / "generation/deployment-generation.json", self.generation)
        self.manifest = dict(format=1, platform=sys.platform, postgres_migrations=[1, 2],
                             native_update=dict(edition="web", protocol=1, identity=identity))
        for bundle, version in [(self.old, "a"), (self.target, "b")]:
            entries = ["native_web.py", "LICENSE", "NOTICE", "ui/index.html", f"ui/assets/{version}.js",
                       f"bin/muriarc-server{native.SUFFIX}", f"bin/muriarc-standard-fixture{native.SUFFIX}"]
            for entry in entries:
                destination = bundle / entry
                destination.parent.mkdir(exist_ok=True, parents=True)
                destination.write_bytes(version.encode())
            native.write_json(bundle / "bundle.json", {
                **self.manifest, "source_commit": version * 40,
                "files": {key: native.digest(bundle / key) for key in entries},
            })
        self.cfg = dict(version=1, bundle=str(self.old), bundle_sha256=native.digest(self.old / "bundle.json"),
                        pg_bin=str(self.root / "tools"), port=18001, db_port=55001,
                        lab_id="same lab", demo=False, secure_cookie=True)
        native.write_json(self.home / "config.json", self.cfg)
        self.pending = self.home / "pending-update.json"
        self.instance = self.home / "instance.json"

    def test_all_identity_axes_and_edition_must_match_before_starting_any_program(self):
        for key in self.manifest["native_update"]["identity"]:
            changed = deepcopy(self.manifest)
            changed["native_update"]["identity"][key] = "other"
            with self.subTest(key=key), self.assertRaises(native.LocalError):
                native.require_compatible(self.manifest, changed, "a", "web", self.generation)
        for field, value in (("edition", "personal"), ("protocol", 2)):
            changed = deepcopy(self.manifest)
            changed["native_update"][field] = value
            with self.assertRaises(native.LocalError):
                native.require_compatible(self.manifest, changed, "a", "web", self.generation)
        with patch.object(native.WebLab, "spawn") as spawn:
            for key in ["data_epoch", "backend_state_digest"]:
                native.write_json(self.home / "generation/deployment-generation.json",
                                  {**self.generation, key: "different"})
                with self.assertRaises(native.LocalError):
                    native.update(self.home, self.cfg)
            spawn.assert_not_called()
        self.assertFalse(self.pending.exists())

    def test_legacy_edition_must_be_known_and_ledger_equal(self):
        source = dict(postgres_migrations=[1, 2])
        with self.assertRaises(native.LocalError):
            native.require_compatible(source, self.manifest, "unknown", "web", self.generation)
        for key, edition in native.LEGACY_EDITIONS.items():
            target = deepcopy(self.manifest)
            target["native_update"]["edition"] = edition
            native.require_compatible(source, target, key, edition, self.generation)
            with self.assertRaises(native.LocalError):
                native.require_compatible({"postgres_migrations": [1]}, target, key, edition, self.generation)

    def test_stopped_instance_is_staged_without_launch_or_rebinding(self):
        with patch.object(native.WebLab, "spawn") as spawn:
            self.assertFalse(native.update(self.home, self.cfg))
            spawn.assert_not_called()
        self.assertEqual(native.read_config(self.home), self.cfg)
        plan = native.read_json(self.pending)
        self.assertEqual(set(plan), {"source", "target"})
        self.assertNotIn("lab_id", plan["target"])
        candidate = native.WebLab(self.home, {**self.cfg, **plan["target"]})
        candidate.verify_ui()
        self.assertEqual((candidate.ui / "assets/a.js").read_bytes(), b"a")
        self.assertEqual((candidate.ui / "assets/b.js").read_bytes(), b"b")
        self.assertEqual((candidate.ui / "index.html").read_bytes(), b"b")
        self.assertFalse((self.target / "ui/assets/a.js").exists())
        (candidate.ui / "index.html").write_bytes(b"corrupt")
        with patch.object(native.WebLab, "start_db") as start, self.assertRaises(native.LocalError):
            native.update(self.home, self.cfg, resume=True)
        start.assert_not_called()
        self.assertEqual(native.read_config(self.home), self.cfg)

    def test_legacy_stage_neither_stops_nor_replaces_a_running_process(self):
        self.instance.write_text(json.dumps(dict(id=str(uuid.uuid4()), pid=123)), encoding="utf8")
        before = self.instance.read_bytes()
        with (patch.object(native, "live", return_value=True), patch.object(native.WebLab, "check"),
              patch.object(native.WebLab, "verify_database"), patch.object(native.WebLab, "verify_schema"),
              patch.object(native.WebLab, "verify_role"), patch.object(native.WebLab, "activate") as activate,
              patch.object(native.WebLab, "stop") as stop):
            self.assertFalse(native.update(self.home, self.cfg))
            activate.assert_called_once_with(probe_only=True)
            with self.assertRaises(native.LocalError):
                native.update(self.home, self.cfg, resume=True)
            stop.assert_not_called()
        self.assertEqual(before, self.instance.read_bytes())
        self.assertEqual(native.read_config(self.home), self.cfg)

    def test_recover_binding_only_after_pointer_publication_and_refuse_reversal(self):
        native.update(self.home, self.cfg)
        native.write_json(self.instance, {"release": self.cfg["bundle_sha256"]})
        self.assertEqual(native.read_config(self.home), self.cfg)
        target = native.read_json(self.pending)["target"]
        native.write_json(self.instance, {"release": target["bundle_sha256"]})
        cfg = native.read_config(self.home)
        self.assertEqual(cfg, {**self.cfg, **target, "previous_packages": [self.cfg["bundle_sha256"]]})
        self.assertFalse(self.pending.exists())
        self.assertEqual(native.read_config(self.home), cfg)
        with patch.object(native, "BUNDLE", self.old), self.assertRaisesRegex(native.LocalError, "forward"):
            native.update(self.home, cfg)

    def test_tamper_or_conflicting_asset_fails_without_publication(self):
        (self.target / "ui/assets/a.js").write_bytes(b"not a")
        with self.assertRaises(native.LocalError):
            native.update(self.home, self.cfg)
        with self.assertRaisesRegex(native.LocalError, "Conflicting"):
            native.prepare_ui(native.WebLab(self.home, self.cfg))
        self.assertEqual(native.read_config(self.home), self.cfg)
        self.assertFalse(self.pending.exists())
        self.assertFalse(self.instance.exists())

    def test_pending_record_cannot_change_credentials_or_ports(self):
        native.update(self.home, self.cfg)
        bad = native.read_json(self.pending)
        bad["target"]["port"] = 8800
        native.write_json(self.pending, bad)
        native.write_json(self.instance, {"release": bad["target"]["bundle_sha256"]})
        with self.assertRaises(native.LocalError):
            native.read_config(self.home)
        self.assertEqual(native.read_json(self.home / "config.json"), self.cfg)
