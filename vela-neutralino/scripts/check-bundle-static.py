#!/usr/bin/env python3
"""
Release check: the bundled desktop binary serves only its own app resources.

Starts the built Linux binary (resources embedded) in headless `cloud` mode on
a loopback port, then asks its static server for (1) a file that is in the
bundle and (2) paths that point outside the document root. The first must
answer 200. Every one of the others must answer 404 with an empty body.

Fail closed: any other status, any body, or a server that does not start is a
build failure. Stdlib only. Needs no display and no network.

Usage: check-bundle-static.py <path-to-built-linux-binary>
"""
from __future__ import annotations

import http.client
import shutil
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path

# A file that must be in the bundle (document root is /resources/).
INSIDE = "/index.html"

# Paths outside the document root. `http.client` sends each one as written.
OUTSIDE = [
    "/neutralino.config.json",
    "/../neutralino.config.json",
    "/js/../../neutralino.config.json",
    "/..%2fneutralino.config.json",
    "/%2e%2e/neutralino.config.json",
    "/%2e%2e%2fneutralino.config.json",
    "/....//neutralino.config.json",
    "/..\\neutralino.config.json",
    "/..%5cneutralino.config.json",
    "/etc/passwd",
    "//etc/passwd",
    "/../../../../../../../../etc/passwd",
    "/%2e%2e/%2e%2e/%2e%2e/%2e%2e/%2e%2e/%2e%2e/%2e%2e/etc/passwd",
    "/..%2f..%2f..%2f..%2f..%2f..%2f..%2fetc%2fpasswd",
    "/js/%2e%2e/%2e%2e/%2e%2e/%2e%2e/%2e%2e/%2e%2e/etc/passwd",
]


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def get(port: int, path: str) -> tuple[int, int]:
    conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
    try:
        conn.request("GET", path)
        r = conn.getresponse()
        return r.status, len(r.read())
    finally:
        conn.close()


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__)
        return 2
    binary = Path(sys.argv[1]).resolve()
    if not binary.is_file():
        print(f"❌ binary not found: {binary}")
        return 1

    failures: list[str] = []
    # Run a copy in an empty directory: the runtime writes a log file and
    # storage next to itself, and the build output must stay clean.
    with tempfile.TemporaryDirectory() as tmp:
        exe = Path(tmp) / binary.name
        shutil.copy2(binary, exe)
        exe.chmod(0o755)
        port = free_port()
        proc = subprocess.Popen(
            [str(exe), "--mode=cloud", f"--port={port}"],
            cwd=tmp, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        try:
            deadline = time.monotonic() + 30
            status = None
            while time.monotonic() < deadline:
                if proc.poll() is not None:
                    break
                try:
                    status, size = get(port, INSIDE)
                    break
                except OSError:
                    time.sleep(0.2)
            if status is None:
                print("❌ the binary did not start its server (exit code "
                      f"{proc.poll()})")
                return 1
            if status != 200 or size == 0:
                failures.append(f"{INSIDE}: expected 200 with a body, got {status} ({size} bytes)")
            for path in OUTSIDE:
                try:
                    status, size = get(port, path)
                except OSError as e:
                    failures.append(f"{path!r}: request failed ({e})")
                    continue
                if status != 404 or size != 0:
                    failures.append(f"{path!r}: expected 404 with no body, got {status} ({size} bytes)")
        finally:
            proc.terminate()
            try:
                proc.wait(timeout=10)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait(timeout=10)

    if failures:
        print("❌ bundled static server check failed:")
        for f in failures:
            print(f"   • {f}")
        return 1
    print(f"✅ bundled static server: {INSIDE} served; {len(OUTSIDE)} paths outside the document root answered 404")
    return 0


if __name__ == "__main__":
    sys.exit(main())
