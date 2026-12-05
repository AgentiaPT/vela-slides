#!/usr/bin/env python3
"""
Print the package-manifest (VisualStudio.vsman) URL and xwin cache key from a
pinned Visual Studio channel manifest (Dockerfile stage `nlwin`).

xwin downloads VisualStudio.vsman without a hash check, and that file holds
the SHA256 of every CRT/SDK payload. So the Dockerfile fetches it itself,
checks it against XWIN_VSMAN_SHA256, and seeds it in xwin's cache under the
name xwin looks for: dl/pkg_manifest_<channel payload sha256>.vsman.

Fail closed: exactly one Manifest item with exactly one payload, an https
URL on download.visualstudio.microsoft.com, and a 64-hex sha256 field.

Usage:  python3 xwin_manifest.py <channel.json>   →   "<url> <sha256-field>"
"""
from __future__ import annotations

import json
import re
import sys

URL_PREFIX = "https://download.visualstudio.microsoft.com/"
URL_RE = re.compile(r"[A-Za-z0-9._~:/?#\[\]@!$&'()*+,;=%-]+")
SHA_RE = re.compile(r"[0-9a-fA-F]{64}")


def vsman_payload(channel: dict) -> tuple[str, str]:
    items = [i for i in channel.get("channelItems", []) if i.get("type") == "Manifest"]
    if len(items) != 1:
        raise ValueError(f"{len(items)} Manifest items, expected 1")
    payloads = items[0].get("payloads") or []
    if len(payloads) != 1:
        raise ValueError(f"{len(payloads)} Manifest payloads, expected 1")
    url, sha = payloads[0].get("url", ""), payloads[0].get("sha256", "")
    if not url.startswith(URL_PREFIX) or not URL_RE.fullmatch(url):
        raise ValueError(f"unexpected vsman URL: {url!r}")
    if not SHA_RE.fullmatch(sha):
        raise ValueError(f"unexpected vsman sha256 field: {sha!r}")
    return url, sha


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print("usage: xwin_manifest.py <channel.json>", file=sys.stderr)
        return 2
    with open(argv[1], encoding="utf-8-sig") as f:
        channel = json.load(f)
    try:
        url, sha = vsman_payload(channel)
    except ValueError as e:
        print(f"✗ {e}", file=sys.stderr)
        return 1
    print(url, sha)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
