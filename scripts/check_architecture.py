#!/usr/bin/env python3
"""Check the inward Rust dependency boundaries from ADR-0001 using Cargo's package identities."""

import argparse
import json
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CORE = "muriarc-core"
PORT_CLIENTS = {CORE, "muriarc-application", "muriarc-store-postgres", "muriarc-store-sqlite"}
DOMAIN = {CORE, "muriarc-application"}


def inspect(packages):
    names = {pkg["name"] for pkg in packages}
    errors = []
    edges = set()
    for pkg in packages:
        owner = pkg["name"]
        for dep in pkg["dependencies"]:
            if dep["kind"] == "dev":
                continue  # Shared Store contracts and SQLite-backed use-case tests are intentional.
            name = dep["name"]  # The package, not its local alias.
            local = name in names and "path" in dep
            if local:
                edges.add((owner, name))
            wrong_layer = owner in PORT_CLIENTS and name in names and name != CORE
            runtime_lib = owner in DOMAIN and (
                name in {"reqwest", "rusqlite", "tokio-postgres"}
                or name.split("-")[0] in {"axum", "tauri", "sqlx"}
            )
            if wrong_layer or runtime_lib:
                errors.append(f"{owner} -> {name}: violates inward dependency boundary (ADR-0001)")
    return sorted(edges), sorted(set(errors))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--graph", action="store_true", help="print all non-dev workspace edges")
    args = parser.parse_args()
    metadata = json.loads(subprocess.check_output(
        ["cargo", "metadata", "--locked", "--no-deps", "--format-version", "1"], cwd=ROOT
    ))
    edges, errors = inspect(metadata["packages"])
    if args.graph:
        for owner, dependency in edges:
            print(f"{owner} -> {dependency}")
    for error in errors:
        print(error)
    if not errors:
        print(f"Rust architecture OK: {len(metadata['packages'])} workspace packages; {len(edges)} non-dev workspace edges.")
    return bool(errors)


if __name__ == "__main__":
    raise SystemExit(main())
