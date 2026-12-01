#!/usr/bin/env python3
"""
Cross-build the Neutralino Windows x64 runtime on Linux with clang-cl + lld-link
against an xwin splat of the MSVC CRT + Windows SDK (Dockerfile stage
`nlwin`).

Upstream builds this binary with MSVC through scripts/bz.py, driven by
buildzri.config.json. This script reads that same config from the source tree
(the "*" and "windows" keys) so the source list, defines, include paths and
link libraries stay the upstream ones; only the compiler driver changes.

Compile units run in parallel; the first failure stops the build (fail fast).

Usage:
  python3 build_win_runtime.py <neutralinojs-source-root> <xwin-splat-dir> <out.exe>
Env:
  CLANG_CL  compiler command (default: clang-cl)
  LLD_LINK  linker path (default: lld-link)
  NL_EXPECT_VERSION  required; must equal the source's buildzri version
"""
from __future__ import annotations

import glob
import json
import os
import shlex
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path


def run(cmd: list[str], cwd: Path) -> None:
    subprocess.run(cmd, cwd=cwd, check=True)


SKIP_DIRS = {".git", "build-vela-win", "bin"}


def vfs_dir(path: Path, name: str) -> dict:
    """One directory of an LLVM VFS overlay, listing every file explicitly so
    that lookups through it are case-insensitive (Windows semantics)."""
    contents = []
    with os.scandir(path) as it:
        for e in sorted(it, key=lambda e: e.name):
            if e.is_dir(follow_symlinks=False):
                if e.name not in SKIP_DIRS:
                    contents.append(vfs_dir(Path(e.path), e.name))
            elif e.is_file():
                contents.append({"name": e.name, "type": "file", "external-contents": e.path})
    return {"name": name, "type": "directory", "contents": contents}


def find_all_ci(root: Path, name: str) -> list[Path]:
    low = name.lower()
    return sorted(Path(d) / f for d, _, files in os.walk(root) for f in files if f.lower() == low)


def find_ci(root: Path, name: str) -> Path:
    hits = find_all_ci(root, name)
    if not hits:
        raise SystemExit(f"✗ {name} not found under {root} (xwin --include-atl missing?)")
    return hits[0]


def write_overlay(dirs: list[Path], dest: Path) -> None:
    # MSVC code spells headers and libs in any case (<Windows.h>, "Ole32.lib");
    # Linux is case-sensitive. clang (-ivfsoverlay) and lld-link (/vfsoverlay)
    # resolve paths under these roots case-insensitively; others fall through.
    roots = [vfs_dir(d, str(d)) for d in dirs]
    dest.write_text(json.dumps({"version": 0, "case-sensitive": "false", "roots": roots}), encoding="utf-8")


def main(argv: list[str]) -> int:
    if len(argv) != 4:
        print("usage: build_win_runtime.py <src-root> <xwin-splat> <out.exe>", file=sys.stderr)
        return 2
    src = Path(argv[1]).resolve()
    xwin = Path(argv[2]).resolve()
    out = Path(argv[3]).resolve()
    # A command, not only a path: Debian ships no clang-cl binary, so the
    # Dockerfile passes "clang --driver-mode=cl".
    clang_cl = shlex.split(os.environ.get("CLANG_CL", "clang-cl"))
    lld_link = os.environ.get("LLD_LINK", "lld-link")

    cfg = json.loads((src / "buildzri.config.json").read_text(encoding="utf-8"))
    # The source commit must build the same version that neutralino.config.json
    # pins (binaryVersion); else a bump moves every platform except Windows.
    expect = os.environ["NL_EXPECT_VERSION"]
    if cfg["version"] != expect:
        raise SystemExit(f"✗ source is Neutralino {cfg['version']}, binaryVersion pins {expect}: update NL_COMMIT")
    commit = subprocess.run(["git", "rev-parse", "HEAD"], cwd=src, check=True,
                            capture_output=True, text=True).stdout.strip()

    def pick(key: str) -> list[str]:
        return list(cfg[key].get("*", [])) + list(cfg[key].get("windows", []))

    def subst(s: str) -> str:
        return s.replace("${BZ_VERSION}", cfg["version"]).replace("${BZ_COMMIT}", commit)

    sources, resources = [], []
    for pattern in pick("source"):
        hits = sorted(glob.glob(pattern, root_dir=src, recursive=True))
        if not hits:
            raise SystemExit(f"✗ source pattern matched nothing: {pattern}")
        for h in hits:
            (resources if h.endswith(".res") else sources).append(h)

    # Windows options: compile flags, plus one "/link ..." entry that carries
    # the link inputs. /Fo<dir> is bz.py's object dir; this script names its
    # own objects, so it is dropped.
    cflags, link_inputs = [], []
    for opt in cfg["options"]["windows"]:
        if opt.startswith("/link"):
            link_inputs += shlex.split(opt)[1:]
        elif opt.startswith("/Fo"):
            continue
        else:
            cflags.append(opt)

    defs = [f"/D{subst(d).replace(chr(92) + chr(34), chr(34))}" for d in pick("definitions")]
    incs = [f"/I{src / i}" for i in pick("include")]
    sysdirs = [xwin / d for d in ("crt/include", "sdk/include/ucrt", "sdk/include/um",
                                  "sdk/include/shared", "sdk/include/winrt")]
    libdirs = [xwin / d for d in ("crt/lib/x86_64", "sdk/lib/um/x86_64", "sdk/lib/ucrt/x86_64")]
    # ATL (xwin --include-atl): api/fs/fs.cpp includes <atlstr.h>. Its place in
    # the splat is not documented, so locate it; fail fast if it is missing.
    atl_h = find_ci(xwin, "atlstr.h")
    if atl_h.parent not in sysdirs:
        sysdirs.append(atl_h.parent)
    atl_lib = next((p for p in find_all_ci(xwin, "atls.lib") if "x86_64" in str(p) or "x64" in str(p)), None)
    if atl_lib and atl_lib.parent not in libdirs:
        libdirs.append(atl_lib.parent)
    sysincs = []
    for d in sysdirs:
        sysincs += ["/imsvc", str(d)]

    objdir = src / "build-vela-win"
    objdir.mkdir(exist_ok=True)
    overlay = objdir / "vfsoverlay.json"
    write_overlay([src, xwin], overlay)

    def compile_one(rel: str) -> str:
        obj = objdir / (rel.replace("/", "__").replace(".", "_") + ".obj")
        cmd = [*clang_cl, "--target=x86_64-pc-windows-msvc", f"/std:{cfg['std']}", "/MT", "/c",
               "-w", "-Xclang", "-ivfsoverlay", "-Xclang", str(overlay),
               *cflags, *defs, *incs, *sysincs, str(src / rel), f"/Fo{obj}"]
        ok = subprocess.run(cmd, cwd=src).returncode == 0
        return rel, str(obj), ok

    # Every unit is tried, then all failures are listed together: one run shows
    # every compile error. The build still fails if any unit failed.
    print(f"Compiling {len(sources)} units (Neutralino {cfg['version']} @ {commit[:12]}) …", flush=True)
    objs, failed = [], []
    with ThreadPoolExecutor(max_workers=os.cpu_count() or 4) as pool:
        for i, (rel, obj, ok) in enumerate(pool.map(compile_one, sources), 1):
            (objs if ok else failed).append(obj if ok else rel)
            if i % 10 == 0 or i == len(sources):
                print(f"  {i}/{len(sources)}", flush=True)
    if failed:
        raise SystemExit("✗ compile failed:\n  " + "\n  ".join(failed))

    out.parent.mkdir(parents=True, exist_ok=True)
    libpaths = [f"/libpath:{d}" for d in libdirs]
    link_inputs = [str(src / x) if "/" in x else x for x in link_inputs]
    resources = [str(src / r) for r in resources]
    run([lld_link, "/nologo", "/MACHINE:X64", f"/vfsoverlay:{overlay}", f"/OUT:{out}",
         *libpaths, *objs, *resources, *link_inputs], src)

    data = out.read_bytes()
    if data[:2] != b"MZ":
        raise SystemExit(f"✗ {out} is not a PE file")
    print(f"✓ built {out} ({len(data)} bytes)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
