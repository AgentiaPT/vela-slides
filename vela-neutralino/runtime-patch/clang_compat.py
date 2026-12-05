#!/usr/bin/env python3
"""
Source fixes so the Neutralino 6.4.0 Windows code compiles with clang-cl
(Dockerfile stage `nlwin`). Upstream builds with MSVC, which accepts some
non-standard code that clang rejects. No behavior change.

1. helpers.h declares `string normalizePath(string &path);` and api/fs/fs.cpp
   passes temporaries to it. MSVC binds a temporary to a non-const lvalue
   reference (a language extension); clang does not. Add an rvalue overload
   that forwards to the original: inside it `path` is an lvalue, so the
   original function runs unchanged. Lvalue callers still pick the original.

Fail closed: each anchor must match exactly once; otherwise nothing is written.

Usage:  python3 clang_compat.py <neutralinojs-source-root>
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

MARK = "VELA-CLANG-COMPAT"

NORMALIZE_RE = re.compile(r"\n([ \t]*)string[ \t]+normalizePath\([ \t]*string[ \t]*&[ \t]*path[ \t]*\)[ \t]*;[^\n]*\n")
NORMALIZE_OVERLOAD = (
    "{i}// {mark}: MSVC binds temporaries to `string &`; clang needs this overload.\n"
    "{i}inline string normalizePath(string &&path) {{ return normalizePath(path); }}\n"
)


def patch_helpers(src: str) -> str:
    if MARK in src:
        raise ValueError("already patched")
    if re.search(r"normalizePath\([ \t]*string[ \t]*&&", src):
        raise ValueError("an rvalue normalizePath overload already exists")
    hits = NORMALIZE_RE.findall(src)
    if len(hits) != 1:
        raise ValueError(f"normalizePath(string &path) declaration matched {len(hits)} times, expected 1")
    return NORMALIZE_RE.sub(
        lambda m: m.group(0) + NORMALIZE_OVERLOAD.format(i=m.group(1), mark=MARK), src, count=1
    )


PATCHES = [(Path("helpers.h"), patch_helpers)]


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print("usage: clang_compat.py <neutralinojs-source-root>", file=sys.stderr)
        return 2
    root = Path(argv[1])
    outputs = []
    for rel, fn in PATCHES:
        with open(root / rel, encoding="utf-8", newline="") as f:
            src = f.read()
        try:
            outputs.append((rel, fn(src)))
        except ValueError as e:
            print(f"✗ {rel}: {e}", file=sys.stderr)
            return 1
    # Write only after every patch succeeded.
    for rel, out in outputs:
        with open(root / rel, "w", encoding="utf-8", newline="") as f:
            f.write(out)
        print(f"✓ patched {rel} (clang compatibility)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
