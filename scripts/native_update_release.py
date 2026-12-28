"""Prepare signed native-preview assets locally. Never uploads or publishes."""
from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import zipfile

import native_auto as channel
import native_web as native


ROOT = Path(__file__).resolve().parents[1]


def external(path):
    path = path.expanduser().absolute()
    if ".." in path.parts or any(not native.plain(p) or (p / ".git").exists()
                                for p in (path, *path.parents)):
        raise SystemExit("Use an unlinked location outside Git.")
    return path.resolve()


def signer(*args):
    if (Path.cwd().resolve() != ROOT or not os.environ.get("CARGO_TARGET_DIR") or
            Path(os.environ["CARGO_TARGET_DIR"]).resolve().is_relative_to(ROOT)):
        raise SystemExit("Run in this worktree with an external CARGO_TARGET_DIR.")
    subprocess.run(["cargo", "run", "--quiet", "--release", "--locked", "-p", "muriarc-upgrade",
                    "--example", "native_publish", "--", *args], check=True)


def init(home):
    home.mkdir(parents=True, mode=0o700, exist_ok=False)
    native.protect(home)
    signer("init", home)
    print("Preview trust initialized. Only root.json may be used for packaging.")


def package_payload(bundle, archive, version):
    # A cross-platform publisher can sign the three prebuilt archives on
    # one offline machine. Never execute a binary from the supplied package.
    meta = native.read_json(bundle / "bundle.json")
    files = native.inventory(bundle)
    files.pop("bundle.json")
    if files != meta["files"]:
        raise SystemExit("The supplied build inventory changed.")
    policy = meta["native_update"]
    binary = "bin/muriarc-server" + (".exe" if meta["platform"] == "win32" else "")
    if binary not in files or "ui/index.html" not in files or policy["protocol"] != 1:
        raise SystemExit("Missing required native worker files.")
    release = {"version": version, "platform": meta["platform"], "native_update": policy,
               "postgres_migrations": meta["postgres_migrations"], "files": {}}
    index = (bundle / "ui/index.html").read_bytes()
    if b'<meta name="muriarc-gateway" content="remote">' not in index or b"</head>" not in index:
        raise SystemExit("Expected a remote frontend.")
    marker = f'<meta name="muriarc-native-version" content="{version}">'.encode()
    index = index.replace(b"</head>", marker + b"</head>", 1)
    with zipfile.ZipFile(archive, "x", compression=zipfile.ZIP_DEFLATED) as output:
        for name in sorted(files):
            if name != binary and not name.startswith("ui/"):
                continue
            data = (bundle / name).read_bytes()
            if hashlib.sha256(data).hexdigest() != files[name]:
                raise SystemExit("The program changed during packaging.")
            if name == "ui/index.html":
                data = index
            elif name == "ui/index.html.gz":
                data = gzip.compress(index, mtime=0)
            output.writestr(name, data)
            release["files"][name] = hashlib.sha256(data).hexdigest()
        output.writestr("release.json", json.dumps(release, sort_keys=True))
    with tempfile.TemporaryDirectory(dir=archive.parent) as temp:
        folder = Path(temp) / "payload"
        channel.unpack(archive, folder, meta["platform"])
        channel.check_payload(folder, meta, version)


def prepare(home, bundles, output, version):
    number = channel.revision(version)
    if output.is_relative_to(home) or home.is_relative_to(output):
        raise SystemExit("Separate public artifacts from the private signing directory.")
    if output.exists() or any(output.is_relative_to(bundle) for bundle in bundles):
        raise SystemExit("Choose a new output directory outside the programs.")
    output.parent.mkdir(parents=True, exist_ok=True)
    # A failed last platform must not leave a partial set ready to publish.
    with tempfile.TemporaryDirectory(dir=output.parent) as temp:
        assets = Path(temp) / "assets"
        assets.mkdir()
        build_pairs(home, bundles, assets, version, number)
        assets.rename(output)
    print("GitHub prerelease tag", channel.PREFIX + version)
    print("No network publication performed.")


def build_pairs(home, bundles, output, version, number):
    for bundle in bundles:
        if (bundle / "runtime/web").is_dir():
            bundle = bundle / "runtime/web"
        if output.is_relative_to(bundle) or home.is_relative_to(bundle) or bundle.is_relative_to(home):
            raise SystemExit("Keep signing material and output separate from input programs.")
        meta = native.read_json(bundle / "bundle.json")
        if (bundle / "update-root.json").is_file() and (
                native.digest(bundle / "update-root.json") != native.digest(home / "root.json")):
            raise SystemExit("Different trust root.")
        if "build_version" in meta and number < channel.revision(meta["build_version"]):
            raise SystemExit("The release version is older than the supplied build.")
        name = channel.target_name(meta["platform"], meta["native_update"]["edition"])
        archive = output / (name + ".zip")
        package_payload(bundle, archive, version)
        signer("sign", home, archive, str(number))
        chain = native.read_json(archive.with_suffix(".tuf.json"))
        manifest = chain["targets"]["signed"]["targets"][archive.name]["custom"]
        identity = meta["native_update"]["identity"]
        if (any(manifest[k] != identity[k] for k in ("application_version", "data_epoch", "gateway_contract_revision"))
                or manifest["backend_states"]["postgres"] != identity["backend_state_digest"]):
            raise SystemExit("Build identity differs from the signer. Do not publish these files.")
        print(f"Ready {name} | source {meta['source_commit'][:12]} | dirty {meta['dirty']}")


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for action in ("init", "prepare"):
        sub = commands.add_parser(action)
        sub.add_argument("--private-dir", required=True, type=Path)
        if action == "prepare":
            sub.add_argument("--bundle", action="append", type=Path, required=True)
            sub.add_argument("--version", required=True)
            sub.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    home = external(args.private_dir)
    if args.command == "init":
        init(home)
    else:
        prepare(home, [external(p) for p in args.bundle], external(args.output), args.version)


if __name__ == "__main__":
    main()
