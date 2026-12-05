#!/usr/bin/env python3
"""
Write the SHA256 of every built gatekeeper binary into the extension entry of
neutralino.config.json, as the list the patched runtime checks before it starts
the extension (runtime-patch/server_auth.py).

Run it in the build workspace AFTER the gatekeepers are built and BEFORE
`neu build`, so the list goes into the embedded resources. The change is a
build artifact: do not commit it.

Fail closed: no gatekeeper files, a missing extension entry, or more than one
extension entry stops the build.

Usage: pin-extension-hash.py <gatekeepers-dir> [<neutralino.config.json>]
       <gatekeepers-dir> holds <os>/<vela-agent|vela-agent.exe>
"""
from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
EXTENSION_ID = "ai.vela.agent"
NAMES = ("vela-agent", "vela-agent.exe")


def collect(gatekeepers: Path) -> list[str]:
    hashes = set()
    for p in sorted(gatekeepers.glob("*/*")):
        if p.is_file() and not p.is_symlink() and p.name in NAMES:
            hashes.add(hashlib.sha256(p.read_bytes()).hexdigest())
    return sorted(hashes)


def pin(config: dict, hashes: list[str]) -> dict:
    if not hashes:
        raise ValueError("no gatekeeper binaries found")
    entries = [e for e in config.get("extensions", []) if isinstance(e, dict)]
    if len(entries) != 1 or entries[0].get("id") != EXTENSION_ID:
        raise ValueError(f"expected exactly one extension entry, {EXTENSION_ID}")
    entries[0]["sha256"] = hashes
    return config


def main(argv: list[str]) -> int:
    if len(argv) not in (2, 3):
        print(__doc__)
        return 2
    gatekeepers = Path(argv[1])
    cfg_path = Path(argv[2]) if len(argv) == 3 else HERE.parent / "neutralino.config.json"
    try:
        config = json.loads(cfg_path.read_text(encoding="utf-8"))
        hashes = collect(gatekeepers)
        pin(config, hashes)
    except (ValueError, OSError) as e:
        print(f"❌ {e}")
        return 1
    cfg_path.write_text(json.dumps(config, indent=2) + "\n", encoding="utf-8")
    print(f"✅ pinned {len(hashes)} gatekeeper hash(es) into {cfg_path.name}")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
