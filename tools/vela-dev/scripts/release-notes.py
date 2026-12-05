#!/usr/bin/env python3
"""Build the "Changes" section of a GitHub Release from VELA_CHANGELOG.

Dev-only (never shipped). Called by .github/workflows/release.yml.

Releases are cut by hand, so one release can hold several VELA_VERSION bumps.
This script collects every VELA_CHANGELOG entry newer than the previous
release (--since) up to and including the version being released (--version),
newest first, and prints them as Markdown.

Fail closed: if the entry for --version is missing, or an entry inside the
range cannot be parsed, the script exits 1 and prints nothing, so the release
job stops instead of publishing wrong or empty notes.

Usage:
  release-notes.py --version 13.92 [--since 13.89] [--source path/to/part-imports.jsx]
"""

import argparse
import json
import os
import re
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", "..", ".."))
DEFAULT_SOURCE = os.path.join(ROOT, "src", "parts", "part-imports.jsx")

VERSION_RE = re.compile(r"^[0-9]+\.[0-9]+$")
ARRAY_START = "const VELA_CHANGELOG = ["
_DECODER = json.JSONDecoder()


class NotesError(Exception):
    pass


def parse_version(text):
    """'13.91' -> (13, 91). Numeric compare, so 13.9 < 13.10."""
    if not isinstance(text, str) or not VERSION_RE.match(text):
        raise NotesError(f"not a major.minor version: {text!r}")
    major, minor = text.split(".")
    return int(major), int(minor)


def _skip_ws(src, i):
    while i < len(src) and src[i] in " \t\r\n,":
        i += 1
    return i


def _expect(src, i, token):
    i = _skip_ws(src, i)
    if not src.startswith(token, i):
        raise NotesError(f"VELA_CHANGELOG: expected {token!r} at offset {i}")
    return i + len(token)


def _decode(src, i):
    """Decode one JSON-compatible literal (string or array) at offset i."""
    i = _skip_ws(src, i)
    try:
        value, end = _DECODER.raw_decode(src, i)
    except ValueError as e:
        raise NotesError(f"VELA_CHANGELOG: bad literal at offset {i}: {e}") from None
    return value, end


def iter_entries(src):
    """Yield (version, [bullet, ...]) in array order (newest first)."""
    start = src.find(ARRAY_START)
    if start < 0:
        raise NotesError("VELA_CHANGELOG array not found")
    i = start + len(ARRAY_START)
    while True:
        i = _skip_ws(src, i)
        if src.startswith("]", i):
            return
        i = _expect(src, i, "{")
        i = _expect(src, i, "v:")
        version, i = _decode(src, i)
        i = _expect(src, i, "d:")
        desc, i = _decode(src, i)
        i = _expect(src, i, "}")
        parse_version(version)
        if isinstance(desc, str):
            bullets = [desc]
        elif isinstance(desc, list) and all(isinstance(b, str) for b in desc):
            bullets = list(desc)
        else:
            raise NotesError(f"VELA_CHANGELOG {version}: d must be a string or a list of strings")
        yield version, bullets


def collect(src, version, since=None):
    """Entries with since < v <= version, newest first."""
    top = parse_version(version)
    floor = parse_version(since) if since else None
    if floor is not None and floor >= top:
        raise NotesError(f"version {version} is not newer than the previous release {since}")
    picked = []
    for v, bullets in iter_entries(src):
        pv = parse_version(v)
        if floor is not None and pv <= floor:
            break  # entries are newest first; the rest are already released
        if floor is None and picked:
            break  # first release: notes for this version only
        if pv <= top:
            picked.append((v, bullets))
    if not picked or picked[0][0] != version:
        raise NotesError(f"VELA_CHANGELOG has no entry for {version}")
    return picked


def render(entries):
    out = []
    for v, bullets in entries:
        out.append(f"### What's new in {v}")
        out.append("")
        for b in bullets:
            # One line per bullet so the Markdown list keeps its shape.
            out.append("- " + " ".join(b.split()))
        out.append("")
    return "\n".join(out).rstrip() + "\n"


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--version", required=True, help="version being released, e.g. 13.92")
    ap.add_argument("--since", default="", help="version of the previous release (exclusive)")
    ap.add_argument("--source", default=DEFAULT_SOURCE, help="file that holds VELA_CHANGELOG")
    args = ap.parse_args(argv)
    try:
        with open(args.source, encoding="utf-8") as f:
            src = f.read()
        notes = render(collect(src, args.version, args.since or None))
    except (NotesError, OSError) as e:
        print(f"release-notes: {e}", file=sys.stderr)
        return 1
    sys.stdout.write(notes)
    return 0


if __name__ == "__main__":
    sys.exit(main())
