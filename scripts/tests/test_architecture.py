import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from check_architecture import inspect


def package(name, *dependencies):
    return {"name": name, "dependencies": list(dependencies)}


class InwardBoundaryTests(unittest.TestCase):
    def test_optional_target_and_aliased_dependencies_do_not_hide_upward_edges(self):
        _, errors = inspect([
            package("muriarc-core",
                    {"name": "axum-extra", "kind": None},
                    {"name": "sqlx", "kind": None, "rename": "db", "optional": True},
                    {"name": "muriarc-ai", "kind": "build", "source": "git+https://example.invalid/repo", "target": "cfg(windows)"}),
            package("muriarc-ai"),
        ])
        self.assertEqual(len(errors), 3)

    def test_contract_fixture_dependency_is_not_a_shipping_dependency(self):
        core = package("muriarc-core")
        adapter = package("muriarc-store-sqlite",
                          {"name": "muriarc-core", "path": "/core", "kind": None},
                          {"name": "sqlx", "kind": None})
        application = package("muriarc-application",
                              {"name": "muriarc-core", "path": "/core", "kind": None},
                              {"name": "muriarc-store-sqlite", "path": "/sqlite", "kind": "dev"})
        edges, errors = inspect([core, adapter, application])
        self.assertEqual(errors, [])
        self.assertEqual(edges, [("muriarc-application", "muriarc-core"),
                                 ("muriarc-store-sqlite", "muriarc-core")])
