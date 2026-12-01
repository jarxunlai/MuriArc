"""Keep executable toolchain pins out of release entrypoints and check documented examples."""
import json
import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
UI_MANIFEST = "ui/package.json"


class PnpmToolchainTests(unittest.TestCase):
    def test_package_manager_is_exact_and_documentation_matches(self):
        spec = json.loads((ROOT / UI_MANIFEST).read_text(encoding="utf-8"))["packageManager"]
        self.assertRegex(spec, r"^pnpm@\d+\.\d+\.\d+$")
        for path in ("AGENTS.md", "README.md", "README_cn.md", "docs/ENVIRONMENTS.md", "docs/ENVIRONMENTS_cn.md"):
            text = (ROOT / path).read_text(encoding="utf-8")
            for version in re.findall(r"pnpm(?:@|\s+`?)(\d+\.\d+\.\d+)", text):
                self.assertEqual("pnpm@" + version, spec, path)

    def test_ci_resolves_each_setup_from_the_ui_manifest(self):
        for path in (ROOT / ".github/workflows").glob("*.yml"):
            workflow = path.read_text(encoding="utf-8")
            # Isolate each step rather than accepting a correct pin elsewhere in the same job.
            for step in re.split(r"(?m)^\s*- (?=(?:name|uses):)", workflow):
                if "uses: pnpm/action-setup@" in step:
                    self.assertRegex(step, r"(?m)^\s+package_json_file: ui/package\.json\s*$", path)
                    self.assertNotRegex(step, r"(?m)^\s+version:", path)

    def test_release_drivers_do_not_activate_an_independent_pin(self):
        for path in ("Dockerfile", "scripts/build-linux-release.sh", "scripts/build-windows-release.ps1", "scripts/build-windows-tester.ps1"):
            text = (ROOT / path).read_text(encoding="utf-8")
            self.assertNotRegex(text, r"pnpm@(?:\d|latest|next)", path)
            if path.endswith(".ps1"):
                self.assertIn('"pnpm@$PnpmVersion" -cne $PnpmSpec', text, path)
