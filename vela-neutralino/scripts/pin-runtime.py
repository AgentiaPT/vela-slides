#!/usr/bin/env python3
"""
Write checksums/runtime-v<version>.sha256 for a Neutralino runtime release.

This is the "direct release download" fetch path. The other, independent path
is `neu update` + scripts/verify-runtime.py (CI and the Dockerfile), which then
checks what neu fetched against the pins this script writes.

Steps (fail closed on any problem; nothing is written on failure):
  1. Read the release from the GitHub API and find the asset
     neutralinojs-v<version>.zip and its upstream `digest` (sha256).
  2. Download that ZIP into memory and compare its SHA256 to the digest.
  3. Hash each binary that the current pin file lists, read from the ZIP in
     memory (nothing is extracted to disk).
  4. Write the new pin file in the same format as the current one.

Usage:
  python3 vela-neutralino/scripts/pin-runtime.py 6.10.0

Then set cli.binaryVersion in neutralino.config.json to the same version (if
it is not already) and run the build, which runs verify-runtime.py.

Stdlib only. Run it on a machine that can reach api.github.com and github.com.
"""
from __future__ import annotations

import hashlib
import io
import json
import re
import sys
import urllib.request
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
CHECKSUMS = ROOT / "checksums"

REPO = "neutralinojs/neutralinojs"
API = f"https://api.github.com/repos/{REPO}/releases/tags/v{{version}}"
DOWNLOAD_PREFIX = f"https://github.com/{REPO}/releases/download/"
VERSION_RE = re.compile(r"^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$")
SHA_RE = re.compile(r"^[0-9a-f]{64}$")
MAX_API = 2 * 1024 * 1024
MAX_ZIP = 300 * 1024 * 1024
MAX_MEMBER = 200 * 1024 * 1024
UA = "vela-pin-runtime"


def fail(msg: str) -> int:
    print(f"✗ {msg}", file=sys.stderr)
    return 1


def fetch(url: str, limit: int, accept: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": accept})
    with urllib.request.urlopen(req, timeout=60) as resp:
        data = resp.read(limit + 1)
    if len(data) > limit:
        raise ValueError(f"response larger than {limit} bytes: {url}")
    return data


def current_binaries() -> list[str]:
    """Binary paths (bin/<name>) from the pin file of the current binaryVersion."""
    config = json.loads((ROOT / "neutralino.config.json").read_text(encoding="utf-8"))
    current = CHECKSUMS / f"runtime-v{config['cli']['binaryVersion']}.sha256"
    if not current.exists():
        # The config may already name the new version; fall back to the newest
        # committed runtime pin file for the list of binaries.
        files = sorted(CHECKSUMS.glob("runtime-v*.sha256"))
        if not files:
            raise FileNotFoundError("no checksums/runtime-v*.sha256 to take the binary list from")
        current = files[-1]
    paths = []
    for line in current.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue
        _, _, rel = line.partition("  ")
        if not re.fullmatch(r"bin/neutralino-[a-z0-9_]+(\.exe)?", rel):
            raise ValueError(f"unexpected path in {current.name}: {rel!r}")
        paths.append(rel)
    if not paths:
        raise ValueError(f"{current.name} lists no binaries")
    return paths


def main(argv: list[str]) -> int:
    if len(argv) != 2 or not VERSION_RE.fullmatch(argv[1]):
        print("usage: pin-runtime.py <major.minor.patch>", file=sys.stderr)
        return 2
    version = argv[1]
    out = CHECKSUMS / f"runtime-v{version}.sha256"
    if out.exists():
        return fail(f"{out.relative_to(ROOT)} already exists; delete it first to re-pin")

    try:
        binaries = current_binaries()
        release = json.loads(fetch(API.format(version=version), MAX_API, "application/vnd.github+json"))
    except Exception as e:  # noqa: BLE001 - report and fail closed
        return fail(f"cannot read release v{version}: {e}")

    zip_name = f"neutralinojs-v{version}.zip"
    asset = next((a for a in release.get("assets", []) if a.get("name") == zip_name), None)
    if not asset:
        return fail(f"release v{version} has no asset {zip_name}")
    digest = str(asset.get("digest") or "")
    url = str(asset.get("browser_download_url") or "")
    if not digest.startswith("sha256:") or not SHA_RE.fullmatch(digest[7:]):
        return fail(f"asset {zip_name} has no sha256 digest; refusing to pin")
    if url != f"{DOWNLOAD_PREFIX}v{version}/{zip_name}":
        return fail(f"unexpected download URL for {zip_name}: {url!r}")
    expected_zip = digest[7:]

    print(f"Downloading {zip_name} …")
    try:
        blob = fetch(url, MAX_ZIP, "application/octet-stream")
    except Exception as e:  # noqa: BLE001
        return fail(f"download failed: {e}")
    actual_zip = hashlib.sha256(blob).hexdigest()
    if actual_zip != expected_zip:
        return fail(f"{zip_name} digest mismatch\n    expected {expected_zip}\n    actual   {actual_zip}")
    print(f"  ✓ ZIP matches upstream digest sha256:{actual_zip}")

    lines = []
    try:
        with zipfile.ZipFile(io.BytesIO(blob)) as zf:
            # Index members by base name; a name that occurs twice is ambiguous.
            by_name: dict[str, zipfile.ZipInfo] = {}
            dupes = set()
            for info in zf.infolist():
                if info.is_dir():
                    continue
                base = info.filename.rsplit("/", 1)[-1]
                if base in by_name:
                    dupes.add(base)
                by_name[base] = info
            for rel in binaries:
                base = rel.split("/", 1)[1]
                if base in dupes:
                    return fail(f"{zip_name} holds more than one {base}")
                info = by_name.get(base)
                if info is None:
                    return fail(f"{zip_name} has no {base}")
                if info.file_size > MAX_MEMBER:
                    return fail(f"{base} is larger than {MAX_MEMBER} bytes")
                h = hashlib.sha256()
                with zf.open(info) as f:
                    read = 0
                    while chunk := f.read(1 << 20):
                        read += len(chunk)
                        if read > MAX_MEMBER:
                            return fail(f"{base} is larger than {MAX_MEMBER} bytes")
                        h.update(chunk)
                lines.append(f"{h.hexdigest()}  {rel}")
                print(f"  ✓ {rel}")
    except zipfile.BadZipFile as e:
        return fail(f"{zip_name} is not a valid ZIP: {e}")

    header = (
        f"# Neutralino runtime v{version} — pinned per-binary SHA256\n"
        "#\n"
        f"# Source: https://github.com/{REPO}/releases/tag/v{version}\n"
        "# Upstream ZIP digest (from GitHub release API `digest` field):\n"
        f"#   sha256:{expected_zip}\n"
        f"#   asset: {zip_name}\n"
        "#\n"
        "# Per-binary hashes were extracted from that ZIP (scripts/pin-runtime.py).\n"
        "#\n"
        "# Format: <sha256>  <relative path under vela-neutralino/>\n"
        "# Used by scripts/verify-runtime.py to fail the build if `neu update` ever\n"
        "# produces a binary that does not match these pins.\n"
    )
    # Explicit UTF-8 and LF: the default is the locale codec (cp1252 on Windows),
    # which writes bytes that verify-runtime.py cannot decode in the Linux build.
    out.write_text(header + "\n".join(lines) + "\n", encoding="utf-8", newline="\n")
    print(f"\n✓ wrote {out.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
