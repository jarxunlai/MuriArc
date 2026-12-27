"""Build an unsigned, local-only MuriArc web preview from this worktree."""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
BINS = {"muriarc-server", "muriarc-standard-fixture"}


def run(*args, **kwargs):
    return subprocess.run(args, cwd=ROOT, check=True, **kwargs)


def git(*args):
    return run("git", *args, stdout=subprocess.PIPE, text=True).stdout.strip()


def build(output: Path, *, update_root=None, build_version=None):
    if Path.cwd().resolve() != ROOT or Path(git("rev-parse", "--show-toplevel")).resolve() != ROOT:
        raise SystemExit("Run at the root of the worktree being packaged.")
    output = output.expanduser().resolve()
    if output.exists() or any((p / ".git").exists() for p in (output, *output.parents)):
        raise SystemExit("Choose a new package directory outside Git.")
    if not os.environ.get("CARGO_TARGET_DIR") or Path(os.environ["CARGO_TARGET_DIR"]).resolve().is_relative_to(ROOT):
        raise SystemExit("Set CARGO_TARGET_DIR outside this repository.")
    pnpm = shutil.which("pnpm.cmd" if os.name == "nt" else "pnpm")
    if not pnpm:
        raise SystemExit("Install pnpm 11.5.0 through Corepack first.")
    if run(pnpm, "--version", stdout=subprocess.PIPE, text=True).stdout.strip() != "11.5.0":
        raise SystemExit("Expected pnpm 11.5.0.")
    run(pnpm, "--dir", "ui", "install", "--frozen-lockfile")
    env = {**os.environ, "VITE_MURIARC_GATEWAY": "remote", "VITE_MURIARC_API_BASE": "/api/v1"}
    run(pnpm, "--dir", "ui", "run", "build", env=env)
    run(pnpm, "--dir", "ui", "run", "build:preview")
    assemble(output, update_root=update_root, build_version=build_version)


def require_remote_ui(ui_dir: Path):
    index = ui_dir / "index.html"
    marker = '<meta name="muriarc-gateway" content="remote">'
    if (not index.is_file() or index.is_symlink() or marker not in index.read_text(encoding="utf-8")
            or (ui_dir / "MuriArc-Preview.html").exists()):
        raise SystemExit("Build a remote web client before packaging the Server.")


def postgres_versions() -> list[int]:
    versions = sorted(int(path.name.split("_", 1)[0])
                      for path in (ROOT / "migrations" / "postgres").glob("*.sql"))
    if not versions or len(set(versions)) != len(versions):
        raise SystemExit("Missing or duplicate PostgreSQL migration version.")
    return versions


def assemble(output: Path, *, update_root=None, build_version=None):
    """Pair a remote UI built in this worktree with the current Cargo build."""
    if output.exists() or any((p / ".git").exists() for p in (output, *output.parents)):
        raise SystemExit("Choose a new package directory outside Git.")
    require_remote_ui(ROOT / "ui" / "dist")
    if bool(update_root) != bool(build_version):
        raise SystemExit("Pass both --update-root and --build-version for an automatic build.")
    bins = BINS.copy()
    extra = []
    if update_root:
        import native_auto
        native_auto.revision(build_version)
        update_root = Path(update_root).resolve(strict=True)
        public = json.loads(update_root.read_bytes())
        if public["signed"]["_type"] != "root" or not public["signatures"]:
            raise SystemExit("Expected the public preview root metadata.")
        bins.add("muriarc-native-verify")
        extra = ["-p", "muriarc-upgrade"]
    run(sys.executable, "-B", "scripts/check_migration_checksums.py")
    # Cargo's actual compiler artifacts are authoritative, including custom targets.
    result = run("cargo", "build", "--release", "--locked", "-p", "muriarc-server",
                 "-p", "muriarc-standard-fixture", *extra, "--features", "postgres", "--bins",
                 "--message-format=json-render-diagnostics", stdout=subprocess.PIPE)
    binaries = {}
    for line in result.stdout.splitlines():
        record = json.loads(line)
        if record.get("reason") == "compiler-artifact" and record.get("executable"):
            name = record["target"]["name"]
            if name in bins:
                binaries[name] = Path(record["executable"])
    if set(binaries) != bins:
        raise SystemExit("Missing native web build artifacts.")
    output.mkdir(parents=True)
    (output / "bin").mkdir()
    for binary in binaries.values():
        shutil.copy2(binary, output / "bin" / binary.name)
    # A desktop-openable sample that can never be served as the login page.
    preview = ROOT / "ui" / "preview" / "MuriArc-Preview.html"
    if not preview.is_file() or preview.is_symlink():
        raise SystemExit("Build the isolated offline preview first.")
    shutil.copy2(preview, output / preview.name)
    shutil.copy2(ROOT / "deploy/native-preview/nginx-lab.conf.example", output / "nginx-lab.conf.example")
    for name in ("LICENSE", "NOTICE"):
        shutil.copy2(ROOT / name, output / name)
    shutil.copy2(ROOT / "scripts" / "native_web.py", output / "native_web.py")
    if update_root:
        shutil.copy2(ROOT / "scripts" / "native_auto.py", output / "native_auto.py")
        shutil.copyfile(update_root, output / "update-root.json")
    if os.name == "nt":
        shutil.copy2(ROOT / "scripts" / "MuriArc.ps1", output / "MuriArc.ps1")
    else:
        script = output / "run.sh"
        script.write_bytes((ROOT / "scripts/native_web.sh").read_bytes().replace(b"\r\n", b"\n"))
        script.chmod(0o755)
    for name in ("NATIVE_WEB.md", "NATIVE_WEB_cn.md"):
        shutil.copy2(ROOT / "docs" / name, output / name)
    for source, target in [(ROOT / "fixtures" / "standard-v1", "standard-v1"),
                           (ROOT / "ui" / "dist", "ui")]:
        for item in source.rglob("*"):
            if item.is_symlink():
                raise SystemExit("Refusing a linked asset.")
            if not item.is_file() or item.suffix == ".map":
                continue
            dest = output / target / item.relative_to(source)
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(item, dest)
            if target == "ui" and item.suffix in {".js", ".css", ".html", ".svg"}:
                data = item.read_bytes()
                compressed = gzip.compress(data, compresslevel=9, mtime=0)
                if len(compressed) < len(data):
                    dest.with_name(dest.name + ".gz").write_bytes(compressed)
    if not (output / "ui/index.html").is_file():
        raise SystemExit("Missing web assets.")
    manifest = {
        "format": 1,
        "platform": sys.platform,
        "source_commit": git("rev-parse", "HEAD"),
        **({"build_version": build_version} if update_root else {}),
        "postgres_migrations": postgres_versions(),
        "native_update": {
            "protocol": 1,
            "edition": "personal" if os.environ.get("VITE_MURIARC_PERSONAL") == "true" else "web",
            "identity": json.loads(run(output / "bin" / binaries["muriarc-server"].name, "--native-identity",
                                       stdout=subprocess.PIPE).stdout),
        },
        "dirty": bool(git("status", "--porcelain")),
        "files": {f.relative_to(output).as_posix(): hashlib.sha256(f.read_bytes()).hexdigest()
                  for f in sorted(output.rglob("*")) if f.is_file()},
    }
    (output / "bundle.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    print(f"Unsigned local preview ready at {output}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--update-root", type=Path, help="Pinned public root.json from the release operator")
    parser.add_argument("--build-version", help="Native preview version, for example 0.1.0")
    args = parser.parse_args()
    build(args.output, update_root=args.update_root, build_version=args.build_version)
