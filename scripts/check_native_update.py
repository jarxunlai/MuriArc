"""Exercise the native update on a NEW disposable PostgreSQL instance only."""
import argparse
import gzip
import json
from pathlib import Path
import shutil
import subprocess
import sys

import native_web as native


ROOT = Path(__file__).resolve().parents[1]


def fixture(bundle, path, broken=False):
    # Both copies are synthetic, unsigned test packages. Give the source
    # a lazy asset the target does not ship and a distinguishable index.
    shutil.copytree(bundle, path)
    index = path / "ui/index.html"
    if broken:
        index.write_bytes(index.read_bytes().replace(b"<title>MuriArc", b"<title>Invalid"))
    else:
        index.write_bytes(index.read_bytes() + b"\n<!-- earlier preview -->\n")
        (path / "ui/assets/earlier-chunk.js").write_bytes(b"export default 41")
    (path / "ui/index.html.gz").write_bytes(gzip.compress(index.read_bytes(), mtime=0))
    manifest = path / "bundle.json"
    meta = native.read_json(manifest)
    meta["dirty"] = True
    meta["files"] = {f.relative_to(path).as_posix(): native.digest(f)
                     for f in sorted(path.rglob("*")) if f.is_file() and f != manifest}
    native.write_json(manifest, meta)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--bundle", required=True, type=Path)
    parser.add_argument("--pg-bin", required=True, type=Path)
    parser.add_argument("--output", required=True, type=Path)
    parser.add_argument("--port", type=int, default=19362)
    parser.add_argument("--db-port", type=int, default=56362)
    args = parser.parse_args()
    bundle = args.bundle.resolve(strict=True)
    output = native.safe_home(args.output)
    if Path.cwd().resolve() != ROOT or output.exists() or output.is_relative_to(bundle):
        raise SystemExit("Use the worktree root and a fresh external test directory.")
    if native.verify_bundle(bundle)["native_update"]["edition"] != "web":
        raise SystemExit("Use a trusted Web preview from this worktree.")
    output.mkdir(mode=0o700, parents=True, exist_ok=False)
    native.protect(output)
    old, bad, home = output / "earlier", output / "broken", output / "data"
    fixture(bundle, old)
    fixture(bundle, bad, broken=True)

    def control(root, action, *options, check=True):
        return subprocess.run([sys.executable, "-B", root / "native_web.py", action, "--home", home, *options],
                              env=native.environment(), check=check)

    control(old, "install", "--port", str(args.port), "--db-port", str(args.db_port),
            "--pg-bin", args.pg_bin.resolve(strict=True))
    try:
        before = (home / "instance.json").read_bytes(), (home / "config.json").read_bytes()
        if control(bad, "update", check=False).returncode == 0:
            raise SystemExit("An invalid web client was activated.")
        if before != ((home / "instance.json").read_bytes(), (home / "config.json").read_bytes()):
            raise SystemExit("Failed preflight changed the published installation.")
        control(old, "check")
        print("PASS failed candidate left the original session endpoint and binding intact", flush=True)
        subprocess.run(["node", "ui/native-e2e/update.mjs", sys.executable, output, bundle],
                       env=native.environment(), check=True)
        control(bundle, "update")
        control(bundle, "check")
    finally:
        active = Path(native.read_config(home)["bundle"])
        if active not in (old, bundle):
            raise SystemExit("Unexpected test deployment. Preserving the private directory.")
        control(active, "stop")


if __name__ == "__main__":
    main()
