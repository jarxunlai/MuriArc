import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from check_documentation import source_paths


class DocumentationScopeTests(unittest.TestCase):
    def test_check_sources_includes_candidate_files_but_not_private_or_foreign_trees(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            subprocess.run(["git", "init", "-q", str(root)], check=True)
            (root / ".gitignore").write_text("runtime/\n", encoding="utf-8")
            for rel in ("old.md", "draft.md", "runtime/local.md", "foreign/README.md"):
                path = root / rel
                path.parent.mkdir(exist_ok=True)
                path.touch()
            subprocess.run(["git", "init", "-q", str(root / "foreign")], check=True)
            subprocess.run(["git", "-C", str(root), "add", "old.md"], check=True)
            self.assertEqual(source_paths(root, ["*.md"]), [root / "old.md"])
            self.assertEqual(set(source_paths(root, ["*.md"], include_untracked=True)),
                             {root / "old.md", root / "draft.md"})
