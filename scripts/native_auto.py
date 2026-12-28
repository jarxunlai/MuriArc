"""Unprivileged automatic updates for the native preview, scoped to one entry lifetime."""
from __future__ import annotations

import datetime as dt
import json
import os
from pathlib import Path
import random
import re
import shutil
import stat
import sys
import tempfile
import time
import urllib.parse
import urllib.request
import uuid
import zipfile

# Needed for the isolated Windows interpreter. Never import from a download.
sys.path.insert(0, str(Path(__file__).resolve().parent))
import native_web as native

REPO = "jarxunlai/MuriArc"
API = f"https://api.github.com/repos/{REPO}/releases?per_page=100"
DOWNLOAD = f"https://github.com/{REPO}/releases/download"
PREFIX = "native-preview-v"
INTERVAL = 15 * 60
RETRY = 120
MAX_PACKAGE = 128 * 1024 * 1024
MAX_EXPANDED = 384 * 1024 * 1024
MAX_METADATA = 512 * 1024
VERSION = re.compile(r"(0|[1-9][0-9]{0,3})\.(0|[1-9][0-9]{0,2})\.(0|[1-9][0-9]{0,2})")


class Rejected(Exception):
    """Only a fixed code may be written to the status file."""


def require(condition, code="invalid_release"):
    if not condition:
        raise Rejected(code)


def revision(version):
    match = VERSION.fullmatch(version)
    require(match)
    major, minor, patch = map(int, match.groups())
    number = major * 1_000_000 + minor * 1000 + patch
    require(number > 0)
    return number


def target_name(platform, edition):
    require((platform, edition) in {("linux", "web"), ("win32", "web"), ("win32", "personal")})
    system = "windows" if platform == "win32" else "linux"
    return f"muriarc-{edition}-{system}-x64"


class AssetRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        url = urllib.parse.urlsplit(newurl)
        require(url.scheme == "https" and url.netloc in {
            "github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com",
        }, "invalid_redirect")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def fetch(url, limit, destination, *, exact=False):
    # No authentication, deployment fields, machine identifiers or cookies.
    request = urllib.request.Request(url, headers={
        "User-Agent": "MuriArc-Native-Preview", "Accept-Encoding": "identity",
    })
    deadline = time.monotonic() + (180 if exact else 25)
    opener = urllib.request.build_opener(AssetRedirect())
    total = 0
    with opener.open(request, timeout=15) as response, destination.open("xb") as stream:
        require(response.status == 200, "download_failed")
        length = response.headers.get("Content-Length")
        if length is not None:
            require(int(length) == limit if exact else 0 < int(length) <= limit, "size_mismatch")
        while block := response.read(min(256 * 1024, limit - total + 1)):
            total += len(block)
            require(time.monotonic() < deadline and total <= limit, "download_limit")
            stream.write(block)
        require(total > 0 and (not exact or total == limit), "size_mismatch")
        if length is not None:
            require(total == int(length), "size_mismatch")


def select_release(releases, name, installed):
    require(isinstance(releases, list), "invalid_listing")
    candidates = {}
    for item in releases:
        if not isinstance(item, dict) or item.get("draft") is not False or not item.get("published_at"):
            continue
        tag = item.get("tag_name")
        if not isinstance(tag, str) or not tag.startswith(PREFIX):
            continue
        version = tag[len(PREFIX):]
        if not VERSION.fullmatch(version) or version == "0.0.0" or revision(version) <= installed:
            continue
        # Releases for other platforms, unrelated prereleases and partially
        # uploaded pairs are ineligible. Never follow a URL from this listing.
        assets = [a.get("name") for a in item.get("assets", []) if a.get("state") == "uploaded"]
        if all(assets.count(name + suffix) == 1 for suffix in (".tuf.json", ".zip")):
            candidates[revision(version)] = version
    return candidates[max(candidates)] if candidates else None


def verify_chain(bundle, path, name, version, identity):
    verifier = bundle / "bin" / ("muriarc-native-verify" + native.SUFFIX)
    result = native.command([verifier, bundle / "update-root.json", path, name + ".zip"],
                            check=False, timeout=15)
    require(result.returncode == 0, "signature_rejected")
    target = json.loads(result.stdout)
    versions = target["metadata_versions"]
    require(all(versions[k] == revision(version) for k in ("timestamp", "snapshot", "targets")),
            "version_mismatch")
    manifest = target["manifest"]
    require(all(manifest[k] == identity[k] for k in
                ("application_version", "data_epoch", "gateway_contract_revision"))
            and manifest["backend_states"]["postgres"] == identity["backend_state_digest"],
            "maintenance_required")
    size = target["target_length"]
    sha = target["target_digest"].removeprefix("sha256:")
    require(0 < size <= MAX_PACKAGE and re.fullmatch("[a-f0-9]{64}", sha))
    return size, sha


def unpack(archive, dest, platform):
    """Extract only an executable and static assets, never installer scripts."""
    binary = "bin/muriarc-server" + (".exe" if platform == "win32" else "")
    required = {binary, "ui/index.html", "release.json"}
    names = set()
    total = 0
    dest.mkdir()
    with zipfile.ZipFile(archive) as package:
        require(len(package.infolist()) <= 4096, "archive_limit")
        for info in package.infolist():
            key = info.filename
            mode = stat.S_IFMT(info.external_attr >> 16)
            require(key == info.orig_filename and mode in (0, stat.S_IFREG)
                    and not info.flag_bits & 1 and not info.is_dir()
                    and info.compress_type in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)
                    and key.casefold() not in names, "invalid_archive")
            require(key in (binary, "release.json") or
                    re.fullmatch(r"ui/(?:assets/)?[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,199}", key),
                    "invalid_archive")
            leaf = key.split("/")[-1]
            require(not leaf.endswith(".") and not re.fullmatch(
                r"(?i)con|prn|aux|nul|(?:com|lpt)[0-9]", leaf.split(".")[0]), "invalid_archive")
            names.add(key.casefold())
            total += info.file_size
            require(total <= MAX_EXPANDED and (key != "release.json" or info.file_size <= MAX_METADATA),
                    "archive_limit")
            target = dest / key
            target.parent.mkdir(exist_ok=True, parents=True)
            with package.open(info) as source, target.open("xb") as output:
                shutil.copyfileobj(source, output, 256 * 1024)
            require(target.stat().st_size == info.file_size, "incomplete_archive")
    require(required.issubset(names), "missing_files")
    if platform == "linux":
        (dest / binary).chmod(0o700)


def check_payload(folder, meta, version):
    release = native.read_json(folder / "release.json")
    require(release["version"] == version and release["platform"] == meta["platform"]
            and release["native_update"] == meta["native_update"]
            and release["postgres_migrations"] == meta["postgres_migrations"], "maintenance_required")
    files = native.inventory(folder)
    files.pop("release.json")
    require(files == release["files"], "payload_changed")


def still_running(home, entry):
    try:
        route = native.read_json(home / "instance.json")
        return (route["entry"]["id"] == entry and native.live(route["entry"]["pid"])
                and not (home / "generation" / (".stop-" + entry)).exists())
    except (OSError, KeyError, ValueError, native.LocalError):
        return False


def anchor_config(home, entry):
    cfg = native.read_json(home / "config.json")
    require(Path(cfg["bundle"]) == native.BUNDLE and
            native.digest(native.BUNDLE / "bundle.json") == cfg["bundle_sha256"], "anchor_changed")
    require(still_running(home, entry), "service_stopped")
    return cfg


def activate(home, entry, meta, version, sha, candidate):
    # Network I/O, decompression and inventory checks happen before taking
    # control.lock. Revalidate after acquiring it, including a concurrent stop.
    with native.exclusive(home):
        native.read_config(home)
        cfg = anchor_config(home, entry)
        require(not (home / "updates-paused").exists(), "paused")
        require(not (home / "pending-update.json").exists(), "pending_update")
        require(revision(version) > revision(cfg.get("release", {}).get("version", meta["build_version"])),
                "version_mismatch")
        source = native.WebLab(home, cfg)
        current = source.running()
        require(current and current.get("release") == native.release_id(cfg)
                and current["entry"]["id"] == entry, "service_changed")
        require(not any(native.live(w["pid"]) for w in current.get("draining", [])), "draining")
        native.require_compatible(meta, native.read_json(candidate / "release.json"),
                                  cfg["bundle_sha256"], meta["native_update"]["edition"],
                                  native.read_json(source.data / "deployment-generation.json"))
        source.check()
        source.verify_database()
        source.verify_schema(meta)
        slot = home / ("release-" + sha)
        tree = native.tree_digest(candidate)
        if slot.exists():
            require(native.tree_digest(slot) == tree, "payload_changed")
        else:
            candidate.rename(slot)
        binding = {"release": {"sha256": sha, "version": version, "tree": tree},
                   **native.prepare_ui(source, slot, slot=sha[:32])}
        replacement = native.WebLab(home, {**cfg, **binding})
        replacement.verify_ui()
        plan = {"source": native.release_id(cfg), "target": binding}
        replacement.activate(current, plan=plan)
        published = native.read_config(home)
        require(native.release_id(published) == sha, "activation_unconfirmed")
        replacement.check()


def check_once(home, entry):
    cfg = anchor_config(home, entry)
    meta = native.read_json(native.BUNDLE / "bundle.json")
    edition = meta["native_update"]["edition"]
    name = target_name(sys.platform, edition)
    current = cfg.get("release", {}).get("version", meta["build_version"])
    with tempfile.TemporaryDirectory(prefix=".update-", dir=home) as sandbox:
        stage = Path(sandbox)
        listing = stage / "releases.json"
        fetch(API, 4 * 1024 * 1024, listing)
        version = select_release(native.read_json(listing), name, revision(current))
        if not version:
            return "current"
        base = f"{DOWNLOAD}/{PREFIX}{version}/{name}"
        chain = stage / "metadata.json"
        fetch(base + ".tuf.json", MAX_METADATA, chain)
        # Verify the entire installed bundle before running its offline helper.
        native.verify_bundle()
        identity = meta["native_update"]["identity"]
        size, sha = verify_chain(native.BUNDLE, chain, name, version, identity)
        watermark = home / "update-trust.json"
        if watermark.exists():
            prior = native.read_json(watermark)
            require(revision(prior["version"]) < revision(version)
                    or (prior["version"] == version and prior["sha256"] == sha), "rollback_rejected")
        native.write_json(watermark, {"version": version, "sha256": sha})
        require(shutil.disk_usage(home).free > size + 2 * MAX_EXPANDED, "insufficient_space")
        archive = stage / "update.zip"
        fetch(base + ".zip", size, archive, exact=True)
        require(native.digest(archive) == sha, "digest_mismatch")
        folder = stage / "candidate"
        unpack(archive, folder, sys.platform)
        check_payload(folder, meta, version)
        require((size, sha) == verify_chain(native.BUNDLE, chain, name, version, identity), "signature_rejected")
        activate(home, entry, meta, version, sha, folder)
        return "installed"


def watch(home, entry):
    entry = str(uuid.UUID(entry))
    home = native.safe_home(home)
    if not native.WINDOWS:
        require(os.geteuid() != 0 and home.stat().st_uid == os.geteuid() and not home.stat().st_mode & 0o077)
    anchor_config(home, entry)
    meta = native.verify_bundle()
    if meta["native_update"]["edition"] == "personal":
        native.HOST = "127.0.0.23"
        native.PERSONAL_WINDOWS = True
    # A new entry starts its own watcher. A stale download cannot activate on
    # that new entry. Reopening the browser cannot duplicate an existing watch.
    with native.exclusive(home, f"watch-{entry}-{native.digest(native.BUNDLE / 'bundle.json')[:16]}.lock"):
        delay = 5
        failures = 0
        while still_running(home, entry):
            due = time.monotonic() + delay
            while time.monotonic() < due:
                time.sleep(min(2, max(0, due - time.monotonic())))
                if not still_running(home, entry):
                    return
            try:
                anchor_config(home, entry)
                status = "paused" if (home / "updates-paused").exists() else check_once(home, entry)
                failures = 0
            except Rejected as exc:
                status = exc.args[0]
                if status in ("service_stopped", "anchor_changed"):
                    return
                failures += 1
            except Exception:
                # Keep server availability independent of fetch/metadata errors.
                # Never log child output, headers, deployment state or raw URLs.
                status = "check_failed"
                failures += 1
            delay = min(INTERVAL, RETRY * 2 ** min(4, failures - 1)) if failures else INTERVAL
            delay += random.randrange(max(1, delay // 10))
            try:
                if still_running(home, entry):
                    active = anchor_config(home, entry)
                    native.write_json(home / "update-status.json", {
                        "status": status, "checked_at": dt.datetime.now(dt.UTC).isoformat(),
                        "installed_version": active.get("release", {}).get("version", meta["build_version"]),
                        "retry_seconds": delay,
                    })
            except (OSError, Rejected, native.LocalError):
                pass


if __name__ == "__main__":
    os.umask(0o077)
    try:
        watch(Path(sys.argv[1]), sys.argv[2])
    except (OSError, ValueError, KeyError, Rejected, native.LocalError):
        sys.exit(1)
