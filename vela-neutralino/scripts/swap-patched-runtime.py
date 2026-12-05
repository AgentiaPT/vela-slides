#!/usr/bin/env python3
"""
Replace the upstream Linux and macOS runtime binaries in bin/ with the ones
built from the pinned, patched source (runtime-patch/build_unix_runtime.py).

Run it AFTER verify-runtime.py and BEFORE `neu build`.

Fail closed. Every binary in REQUIRED must be present in <patched-dir>, match
the SHA256 recorded next to it, have the right file magic, carry the patch
proof, and replace an upstream binary that is already in bin/. Any other
upstream Linux or macOS runtime binary left in bin/ is removed, so no unpatched
runtime can reach a package. With --only, the listed binaries are required and
every other Linux or macOS binary is removed (local Docker build: it can build
only some targets).

Usage: swap-patched-runtime.py <patched-dir> <bin-dir> [--only name[,name...]]
"""
from __future__ import annotations

import hashlib
import shutil
import sys
from pathlib import Path

REQUIRED = [
    "neutralino-linux_x64",
    "neutralino-linux_arm64",
    "neutralino-mac_x64",
    "neutralino-mac_arm64",
    "neutralino-mac_universal",
]
PATCH_PROOF = b"did not pass the integrity check and was not started."
ELF = b"\x7fELF"
MACHO = (b"\xcf\xfa\xed\xfe", b"\xca\xfe\xba\xbe", b"\xca\xfe\xba\xbf")  # thin 64-bit, fat, fat 64


def magic_ok(name: str, data: bytes) -> bool:
    if "-linux_" in name:
        return data[:4] == ELF
    return data[:4] in MACHO


def main(argv: list[str]) -> int:
    if len(argv) not in (3, 5) or (len(argv) == 5 and argv[3] != "--only"):
        print(__doc__, file=sys.stderr)
        return 2
    patched, bindir = Path(argv[1]), Path(argv[2])
    required = REQUIRED
    if len(argv) == 5:
        required = [n for n in argv[4].split(",") if n]
        if not required or not set(required) <= set(REQUIRED):
            print(f"❌ --only must list names from {REQUIRED}", file=sys.stderr)
            return 1

    staged: list[tuple[Path, bytes]] = []
    for name in required:
        src, sha_file, dest = patched / name, patched / (name + ".sha256"), bindir / name
        try:
            data = src.read_bytes()
            want = sha_file.read_text(encoding="utf-8").strip()
        except OSError as e:
            print(f"❌ {name}: {e}", file=sys.stderr)
            return 1
        if len(want) != 64 or hashlib.sha256(data).hexdigest() != want:
            print(f"❌ {name}: SHA256 does not match the build record", file=sys.stderr)
            return 1
        if not magic_ok(name, data):
            print(f"❌ {name}: wrong file type", file=sys.stderr)
            return 1
        if PATCH_PROOF not in data:
            print(f"❌ {name}: the binary does not carry the patch", file=sys.stderr)
            return 1
        if not dest.is_file():
            print(f"❌ {name}: no upstream binary to replace in {bindir}", file=sys.stderr)
            return 1
        staged.append((dest, data))

    # All checks passed. Replace, then remove every other Linux/macOS runtime.
    for dest, data in staged:
        dest.write_bytes(data)
        dest.chmod(0o755)
        print(f"✅ {dest.name} replaced with the patched build")
    keep = {d.name for d, _ in staged}
    for p in sorted(bindir.glob("neutralino-*")):
        if ("-linux_" in p.name or "-mac_" in p.name) and p.name not in keep:
            p.unlink()
            print(f"   removed unpatched {p.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
