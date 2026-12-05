#!/usr/bin/env python3
"""
Build the Neutralino Linux or macOS runtime from the pinned, patched source
with the upstream build script (scripts/bz.py), then put each binary and its
SHA256 into an output directory.

The source must already carry the local-server hardening patch
(server_auth.py). This script refuses an unpatched tree, and it checks that the
built binary carries the patch (PATCH_PROOF).

Usage:
  build_unix_runtime.py <neutralinojs-source-root> <out-dir> <arch> [<arch>...]
    Linux:  one arch, the machine's own (x64 or arm64); no cross-compile.
    macOS:  x64, arm64, and optionally `universal` (lipo of the two).
Output: <out-dir>/neutralino-<os>_<arch> and <out-dir>/neutralino-<os>_<arch>.sha256
"""
from __future__ import annotations

import hashlib
import json
import platform
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
# A message string that only the patched extension loader compiles in.
PATCH_PROOF = b"did not pass the integrity check and was not started."
MARK = "VELA-AUTH-PATCH"


def main(argv: list[str]) -> int:
    if len(argv) < 4:
        print(__doc__, file=sys.stderr)
        return 2
    src, out, arches = Path(argv[1]).resolve(), Path(argv[2]), argv[3:]
    system = platform.system().lower()
    if system not in ("linux", "darwin"):
        print(f"✗ unsupported build host: {system}", file=sys.stderr)
        return 1
    osname = "linux" if system == "linux" else "mac"
    allowed = {"x64", "arm64"} | ({"universal"} if osname == "mac" else set())
    if not set(arches) <= allowed or len(set(arches)) != len(arches):
        print(f"✗ unsupported arch list for {osname}: {arches}", file=sys.stderr)
        return 1
    if osname == "linux" and len(arches) != 1:
        print("✗ Linux builds one arch per run (no cross-compile)", file=sys.stderr)
        return 1
    if "universal" in arches and not {"x64", "arm64"} <= set(arches):
        print("✗ universal needs x64 and arm64 in the same run", file=sys.stderr)
        return 1

    # Same version gate as the Windows build: the source must be the pinned one.
    want = json.loads((HERE.parent / "neutralino.config.json").read_text(encoding="utf-8"))["cli"]["binaryVersion"]
    got = json.loads((src / "buildzri.config.json").read_text(encoding="utf-8"))["version"]
    if got != want:
        print(f"✗ source is version {got}, config pins {want}", file=sys.stderr)
        return 1
    if MARK not in (src / "server" / "neuserver.cpp").read_text(encoding="utf-8"):
        print("✗ source does not carry the local-server hardening patch", file=sys.stderr)
        return 1

    out.mkdir(parents=True, exist_ok=True)
    built: dict[str, Path] = {}
    for arch in [a for a in arches if a != "universal"]:
        target = src / "bin" / f"neutralino-{osname}_{arch}"
        if target.exists():
            target.unlink()
        subprocess.run([sys.executable, "scripts/bz.py", "--target_arch", arch], cwd=src, check=True)
        if not target.is_file():
            print(f"✗ the build did not produce {target.name}", file=sys.stderr)
            return 1
        built[arch] = target
    if "universal" in arches:
        target = src / "bin" / f"neutralino-{osname}_universal"
        subprocess.run(["lipo", str(built["x64"]), str(built["arm64"]), "-create", "-output", str(target)], check=True)
        built["universal"] = target

    for arch, path in built.items():
        data = path.read_bytes()
        if PATCH_PROOF not in data:
            print(f"✗ {path.name} does not carry the patch", file=sys.stderr)
            return 1
        dest = out / path.name
        shutil.copy2(path, dest)
        digest = hashlib.sha256(data).hexdigest()
        (out / (path.name + ".sha256")).write_text(digest + "\n", encoding="utf-8")
        print(f"✓ {path.name} sha256 {digest}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
