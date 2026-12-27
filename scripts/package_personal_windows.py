"""Build the unsigned, offline Windows x64 personal preview in a new external folder."""
from __future__ import annotations

import argparse
import hashlib
import os
from pathlib import Path
import platform
import shutil
import subprocess
import sys
import tempfile
import urllib.request
import zipfile

import native_web as native
import package_native_web as web

SOURCE = web.ROOT / "personal" / "windows"
sys.path.insert(0, str(SOURCE))
import controller

PYTHON = ("https://www.python.org/ftp/python/3.14.5/python-3.14.5-embed-amd64.zip",
          "ba6bd811c4eedb19195cf275770ef127e893d63701e24152606e2cb76f6d876a")
WEBVIEW = ("https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/1.0.3537.50/"
           "microsoft.web.webview2.1.0.3537.50.nupkg",
           "5ea526bbd728adda0da4d31219267e96460494a427e4894c4e09d9f320f4b9aa")
POSTGRES = (native.PG_URL, native.PG_SHA256)
LIBRARIES = ("Microsoft.Web.WebView2.Core.dll", "Microsoft.Web.WebView2.WinForms.dll")


def external(folder: Path) -> Path:
    path = folder.expanduser().resolve()
    if any((p / ".git").exists() for p in (path, *path.parents)):
        raise SystemExit("Keep runtime packages and downloads outside Git.")
    return path


def archive(cache: Path, spec: tuple[str, str]) -> Path:
    url, expected = spec
    target = cache / url.split("/")[-1]
    if not target.exists():
        print("Downloading", target.name, flush=True)
        with tempfile.TemporaryDirectory(dir=cache) as tmp:
            pending = Path(tmp) / target.name
            with pending.open("w+b") as stream:
                if spec == POSTGRES:
                    native.download_postgres_archive(stream)
                else:
                    with urllib.request.urlopen(url, timeout=120) as response:
                        if not response.geturl().startswith("https:"):
                            raise SystemExit("Refusing insecure download.")
                        shutil.copyfileobj(response, stream)
            if native.digest(pending) != expected:
                raise SystemExit("Downloaded runtime checksum mismatch.")
            pending.rename(target)
    if not native.plain(target) or native.digest(target) != expected:
        raise SystemExit(f"Wrong runtime archive: {target.name}")
    return target


def runtime_files(output: Path, cache: Path):
    runtime = output / "runtime"
    shutil.copyfile(SOURCE / "controller.py", runtime / "controller.py")
    # Only fixed, hash-checked distribution archives reach extraction.
    with zipfile.ZipFile(archive(cache, PYTHON)) as package:
        package.extractall(runtime / "python")
    with zipfile.ZipFile(archive(cache, POSTGRES)) as package:
        for name in package.namelist():
            if name.startswith(("pgsql/bin/", "pgsql/lib/", "pgsql/share/")) or name in {
                    "pgsql/server_license.txt", "pgsql/commandlinetools_3rd_party_licenses.txt"}:
                package.extract(name, runtime)
    with zipfile.ZipFile(archive(cache, WEBVIEW)) as package:
        for lib in LIBRARIES:
            (output / lib).write_bytes(package.read("lib/net462/" + lib))
        (output / "WebView2Loader.dll").write_bytes(package.read("runtimes/win-x64/native/WebView2Loader.dll"))
        for name in ("LICENSE.txt", "NOTICE.txt"):
            (runtime / ("WebView2-" + name)).write_bytes(package.read(name))


def compile_launcher(output: Path):
    runtime = output / "runtime"
    catalog = runtime / "files.sha256"
    # WebLab verifies every file inside web before start. Pin its verifier and manifest here too.
    entries = []
    for file in sorted(output.rglob("*")):
        if file.is_file() and (not file.is_relative_to(runtime / "web")
                               or file.name in ("native_web.py", "native_auto.py", "update-root.json", "bundle.json")):
            entries.append(f"{native.digest(file)}  {file.relative_to(output).as_posix()}\n")
    catalog.write_text("".join(entries), encoding="utf-8")
    compile_window(output, catalog, "MuriArc.exe")


def compile_window(output: Path, catalog: Path, name: str, *flags: str):
    origin = f"http://{controller.HOST}:{controller.WEB_PORT}/"
    compiler = Path(os.environ["SystemRoot"]) / "Microsoft.NET/Framework64/v4.0.30319/csc.exe"
    with tempfile.TemporaryDirectory() as temp:
        constants = Path(temp) / "Package.cs"
        constants.write_text('internal static class Package {\n'
                             f' public const string Catalog = "{native.digest(catalog)}";\n'
                             f' public const string Origin = "{origin}";\n'
                             '}\n', encoding="ascii")
        subprocess.run([compiler, "/nologo", "/codepage:65001", "/warnaserror+", "/optimize+",
                        "/target:winexe", "/platform:x64", f"/out:{output / name}", *flags,
                        f"/win32icon:{web.ROOT / 'src-tauri/icons/icon.ico'}",
                        f"/win32manifest:{SOURCE / 'app.manifest'}",
                        *(f"/reference:{output / lib}" for lib in LIBRARIES),
                        SOURCE / "MuriArc.cs", constants], check=True)


def build(destination: Path, cache: Path, *, update_root=None, build_version=None):
    if sys.platform != "win32" or platform.machine().lower() not in ("amd64", "x86_64"):
        raise SystemExit("Build on Windows x64.")
    output, cache = external(destination), external(cache)
    zipped = output.with_name(output.name + ".zip")
    if output.exists() or zipped.exists() or cache.is_relative_to(output):
        raise SystemExit("Use a new output directory separate from the download cache.")
    cache.mkdir(parents=True, exist_ok=True)
    previous = os.environ.get("VITE_MURIARC_PERSONAL")
    try:
        os.environ["VITE_MURIARC_PERSONAL"] = "true"
        web.build(output / "runtime" / "web", update_root=update_root, build_version=build_version)
    finally:
        if previous is None:
            os.environ.pop("VITE_MURIARC_PERSONAL", None)
        else:
            os.environ["VITE_MURIARC_PERSONAL"] = previous
    runtime_files(output, cache)
    compile_launcher(output)
    for name, option in (("在浏览器打开", "browser"), ("敏感操作验证", "access"), ("停止服务", "stop"),
                         ("更新已有个人版", "update")):
        (output / f"{name}.cmd").write_bytes(
            f'@echo off\r\nstart "" "%~dp0MuriArc.exe" --{option}\r\n'.encode("ascii"))
    for name, suffix, heading in (("使用说明", "_cn", "开发构建"), ("Instructions", "", "Developer build")):
        guide = (web.ROOT / f"docs/PERSONAL_WINDOWS{suffix}.md").read_text(encoding="utf8")
        lines = guide.split("## " + heading)[0].strip().splitlines()
        text = "\n".join(line.lstrip("# ") for line in lines if not line.startswith(("> ", "~~~")))
        (output / f"{name}.txt").write_text(text.replace("**", "") + "\n", encoding="utf-8-sig")
    with zipfile.ZipFile(zipped, "x", compression=zipfile.ZIP_DEFLATED) as package:
        for file in sorted(output.rglob("*")):
            if not native.plain(file):
                raise SystemExit("Refusing linked package content.")
            if file.is_file():
                package.write(file, file.relative_to(output.parent))
    with zipfile.ZipFile(zipped) as package:
        for name in package.namelist():
            with package.open(name) as stream:
                if hashlib.file_digest(stream, "sha256").hexdigest() != native.digest(output.parent / name):
                    raise SystemExit("Archive readback failed.")
    print("Unsigned personal preview:", zipped)
    print("SHA256:", native.digest(zipped))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--cache", type=Path, required=True, help="Reusable verified third-party archives")
    parser.add_argument("--update-root", type=Path, help="Pinned public root.json from the release operator")
    parser.add_argument("--build-version", help="Native preview version, for example 0.1.0")
    args = parser.parse_args()
    build(args.output, args.cache, update_root=args.update_root, build_version=args.build_version)
