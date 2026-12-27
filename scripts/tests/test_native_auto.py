"""Contracts for GitHub discovery, metadata policy, archive isolation and restart."""
from pathlib import Path
import io
import json
import stat
import sys
import tempfile
import unittest
from unittest.mock import patch
import uuid
import zipfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import native_auto as auto
import native_web as native


NAME = "muriarc-web-windows-x64"


def release(version, name=NAME):
    return dict(draft=False, prerelease=True, published_at="2026-12-27T00:00:00Z",
                tag_name=auto.PREFIX + version,
                assets=[dict(name=name + suffix, state="uploaded") for suffix in (".zip", ".tuf.json")])


class DiscoveryTests(unittest.TestCase):
    def test_semantic_order_not_listing_order_or_publication_time(self):
        releases = [release(v) for v in ("0.1.9", "0.10.1", "0.2.30", "0.1.15")]
        self.assertEqual(auto.select_release(releases, NAME, 10), "0.10.1")
        self.assertIsNone(auto.select_release(releases, NAME, auto.revision("0.10.1")))

    def test_only_published_matching_platform_pairs(self):
        partial = release("1.2.6")
        partial["assets"][1]["state"] = "new"
        ambiguous = release("1.2.8")
        ambiguous["assets"] *= 2
        items = [partial, ambiguous, release("1.2.9", "muriarc-personal-windows-x64"),
                 {**release("1.2.10"), "draft": True}, {**release("1.2.11"), "published_at": None},
                 {**release("1.2.12"), "tag_name": "server-tester-v1.2.12"},
                 release("1.2.20-rc"), release("1.2.3/../"), release("1.2.1")]
        self.assertEqual(auto.select_release(items, NAME, 1), "1.2.1")
        self.assertIsNone(auto.select_release(items, "muriarc-web-linux-x64", 1))

    def test_noncanonical_or_zero_versions_and_wrong_edition(self):
        for value in ("0.0.0", "-1.0.0", "01.2.3", "1.02.3", "1.0.1000", "1.2", "v1.2.3"):
            with self.subTest(value=value), self.assertRaises(auto.Rejected):
                auto.revision(value)
        with self.assertRaises(auto.Rejected):
            auto.target_name("linux", "personal")

    def test_redirects_are_limited_to_github_https_asset_hosts(self):
        guard = auto.AssetRedirect()
        for url in ["http://github.com/foo", "https://release-assets.githubusercontent.com.evil.invalid/",
                    "https://github.com@elsewhere.invalid/", "file:///tmp/foo", "https://localhost:3000/"]:
            with self.subTest(url=url), self.assertRaises(auto.Rejected):
                guard.redirect_request(None, None, 302, "Found", {}, url)

    def test_wrong_signed_tag_or_identity_is_rejected(self):
        target = {"metadata_versions": {k: 1002 for k in ("targets", "timestamp", "snapshot")},
                  "manifest": {"backend_states": {"postgres": "other"}, "application_version": "1.0.0",
                               "data_epoch": "E0001", "gateway_contract_revision": "gateway-v1"}}
        identity = {**target["manifest"], "backend_state_digest": "expected"}
        with patch.object(native, "command") as command:
            command.return_value.returncode = 0
            command.return_value.stdout = json.dumps(target).encode()
            for tag, error in [("0.1.3", "version_mismatch"), ("0.1.2", "maintenance_required")]:
                with self.assertRaisesRegex(auto.Rejected, error):
                    auto.verify_chain(Path("bundle"), Path("chain"), NAME, tag, identity)


class PayloadTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.home = Path(directory.name)
        self.archive = self.home / "update.zip"

    def archive_with(self, entry):
        with zipfile.ZipFile(self.archive, "w") as file:
            for name in ["bin/muriarc-server", "ui/index.html", "release.json", entry]:
                file.writestr(name, b"example")

    def test_disallowed_archive_members(self):
        link = zipfile.ZipInfo("ui/assets/fake")
        link.external_attr = (stat.S_IFLNK | 0o777) << 16
        for i, entry in enumerate(["../escape", "/tmp/absolute", "ui/../secret", r"ui\assets\escape",
                                   "ui/INDEX.html", "ui/index.html:ads", "ui/aux.png", "ui/name.",
                                   "runtime/controller.py", "update-root.json", link]):
            self.archive_with(entry)
            if entry == r"ui\assets\escape":
                # Windows normalizes path separators while writing a ZIP.
                self.archive.write_bytes(self.archive.read_bytes().replace(b"ui/assets/escape", entry.encode()))
            with self.subTest(entry=entry), self.assertRaises(auto.Rejected):
                auto.unpack(self.archive, self.home / f"case-{i}", "linux")
        self.assertFalse((self.home / "escape").exists())

    def test_archive_expansion_is_bounded(self):
        self.archive_with("ui/assets/page.js")
        with patch.object(auto, "MAX_EXPANDED", 10), self.assertRaisesRegex(auto.Rejected, "archive_limit"):
            auto.unpack(self.archive, self.home / "dest", "linux")

    def test_download_never_writes_more_than_limit(self):
        response = io.BytesIO(b"oversize")
        response.status = 200
        response.headers = {}
        with patch.object(auto.urllib.request, "build_opener") as opener:
            opener.return_value.open.return_value = response
            with self.assertRaises(auto.Rejected):
                auto.fetch("https://github.com/not-used", 4, self.archive, exact=True)
        self.assertLessEqual(self.archive.stat().st_size, 4)

    def test_interrupted_automatic_binding_only_follows_published_route(self):
        base = dict(version=1, bundle_sha256="a"*64, bundle="bootstrap", lab_id="unchanged")
        target = dict(release=dict(sha256="b"*64, version="0.1.1", tree="c"*64),
                      ui_slot=str(uuid.uuid4()), ui_sha256="d"*64)
        plan = dict(source=base["bundle_sha256"], target=target)
        path = self.home / "pending-update.json"
        native.write_json(self.home / "config.json", base)
        native.write_json(path, plan)
        native.write_json(self.home / "instance.json", {"release": plan["source"]})
        self.assertEqual(native.read_config(self.home), base)
        self.assertFalse(path.exists())
        native.write_json(path, plan)
        native.write_json(self.home / "instance.json", {"release": "b"*64})
        self.assertEqual(native.read_config(self.home), {**base, **target})
        self.assertFalse(path.exists())

    def test_mismatched_entry_cannot_apply_a_late_download(self):
        native.write_json(self.home / "instance.json", {"entry": {"id": "different", "pid": 12}})
        with patch.object(native, "live", return_value=True):
            self.assertFalse(auto.still_running(self.home, str(uuid.uuid4())))

    def test_automatic_version_cannot_redirect_bootstrap(self):
        cfg = dict(version=1, bundle_sha256="a"*64, bundle="original")
        native.write_json(self.home / "config.json", cfg)
        target = {"release": {"sha256": "b"*64, "version": "0.1.2", "tree": "c"*64},
                  "bundle": "redirected", "ui_slot": str(uuid.uuid4()), "ui_sha256": "d"*64}
        native.write_json(self.home / "pending-update.json", {"source": "a"*64, "target": target})
        native.write_json(self.home / "instance.json", {"release": "b"*64})
        with self.assertRaises(native.LocalError):
            native.read_config(self.home)
        self.assertEqual(native.read_json(self.home / "config.json"), cfg)
