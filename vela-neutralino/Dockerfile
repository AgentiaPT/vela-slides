# Reproducible Neutralino desktop build — mirrors .github/workflows/_build-desktop.yml.
#
# Produces the same single-file per-OS binaries CI ships, but locally via Docker
# so a workstation needs neither Node/pnpm nor the `neu` CLI on PATH.
# Both embed the same patched 6.4.0 Windows runtime (same source pin + patch):
# here stage nlwin cross-builds it with xwin; CI job win-runtime builds it
# natively with MSVC. The two binaries are not byte-identical.
# Every packaged runtime comes from the pinned source with the local-server
# hardening patch. This Docker build can build Windows x64 and the Linux
# architecture of the build machine only, so it packages those two targets.
# CI builds every target (Linux x64/arm64, macOS) on native runners.
#
# Run from the REPO ROOT (build context must include tools/ + skills/ for concat + sync):
#
#   docker build -f vela-neutralino/Dockerfile --build-arg XWIN_ACCEPT_LICENSE=1 \
#     -o type=local,dest=vela-neutralino/dist .
#
# XWIN_ACCEPT_LICENSE=1 accepts the Microsoft Visual Studio / Windows SDK
# license (stage nlwin); without it the build stops.
#
# Output lands in vela-neutralino/dist/:
#   vela/vela-{linux_x64,linux_arm64,mac_x64,mac_arm64,mac_universal,win_x64.exe}
#   vela-desktop-local-*.zip
#
# Versions pinned to match CI: Node 22, pnpm 9, Python 3, neu exact-pinned in package.json.

# ── Gatekeeper stage ───────────────────────────────────────────────────────
# Cross-compile the Node-free agent gatekeeper (static, stdlib-only Go binary)
# for every target OS/arch. Unit tests run first so a broken gatekeeper fails
# the build. The webview never spawns — this binary is the sole process allowed
# to launch the whitelisted agent CLIs (see SECURITY.md).
FROM golang:1.26-bookworm AS gobuild
WORKDIR /gk
COPY vela-neutralino/extensions/agent/ ./
RUN go test ./...
RUN set -eux; \
    for t in "linux amd64 linux_x64 vela-agent" \
             "linux arm64 linux_arm64 vela-agent" \
             "darwin amd64 mac_x64 vela-agent" \
             "darwin arm64 mac_arm64 vela-agent" \
             "windows amd64 win_x64 vela-agent.exe"; do \
      set -- $t; mkdir -p "/out/$3"; \
      CGO_ENABLED=0 GOOS="$1" GOARCH="$2" go build -trimpath -ldflags="-s -w" -o "/out/$3/$4" . ; \
    done; \
    # mac_universal: Apple-Silicon binary (Intel-mac users use the mac_x64 build).
    mkdir -p /out/mac_universal && cp /out/mac_arm64/vela-agent /out/mac_universal/vela-agent

# ── Patched Windows runtime stage ──────────────────────────────────────────
# Vela stays on Neutralino runtime 6.4.0: 6.5.0+ trips Windows Controlled
# Folder Access. 6.4.0 loses keyboard focus after Alt+Tab (upstream #1491,
# fixed only in 6.10.0), so this stage rebuilds the 6.4.0 Windows runtime with
# that fix backported (runtime-patch/focus_on_activate.py). Cross-built on
# Linux: clang-cl + lld-link against the MSVC CRT + Windows SDK that xwin
# downloads from Microsoft. The other platforms keep the upstream binaries.
#
# Pinned inputs: the Neutralino source commit (tag v6.4.0), the xwin release
# archive (SHA256), the Microsoft channel + package manifests (SHA256), and
# the reviewed patch in this repo.
#
# xwin needs you to accept the Microsoft Visual Studio / Windows SDK license.
# The build refuses unless you pass --build-arg XWIN_ACCEPT_LICENSE=1
# (tools\build-desktop.cmd forwards VELA_ACCEPT_MSVC_LICENSE=1).
FROM debian:trixie-slim AS nlwin
RUN apt-get update \
    && apt-get install -y --no-install-recommends clang-19 lld-19 git python3 ca-certificates curl \
    && rm -rf /var/lib/apt/lists/*
RUN useradd -m -u 1000 build
USER build
WORKDIR /home/build

ARG XWIN_VERSION=0.10.0
ARG XWIN_SHA256=d870eb4b2f390878af6da1ccd3cf321d22fcb72720984853b4be732ae597fc88
RUN set -eux; \
    curl -fsSL -o xwin.tgz "https://github.com/Jake-Shadle/xwin/releases/download/${XWIN_VERSION}/xwin-${XWIN_VERSION}-x86_64-unknown-linux-musl.tar.gz"; \
    echo "${XWIN_SHA256}  xwin.tgz" | sha256sum -c -; \
    mkdir xwin-bin && tar -xzf xwin.tgz -C xwin-bin --strip-components=1 && rm xwin.tgz; \
    test -x xwin-bin/xwin

# Pinned Microsoft manifests. Unpinned, xwin takes the newest CRT + SDK in the
# live VS channel manifest, and it does not hash-check the package manifest
# (VisualStudio.vsman) that holds every payload's SHA256. So both files are
# fetched here and checked against these pins: the channel file goes to xwin
# via --manifest, the vsman is seeded in xwin's cache. xwin then checks every
# payload against the pinned vsman. Pin: VS 2022 17.14.45 (released 2026-11-10).
# The channel URL is where https://aka.ms/vs/17/release/channel redirected.
ARG XWIN_CHANNEL_URL=https://download.visualstudio.microsoft.com/download/pr/95995f57-8355-4ff5-8d90-a7e1669fb3b3/a788dfa3e6f50a33f7dee8396fd40d2946c69a776c0cfa5208f56d461fd1a825/VisualStudio.17.Release.chman
ARG XWIN_CHANNEL_SHA256=44a3e7dc44486c945abdc1fae97e7e22de4d05e80f03b00e9302ba4b72c3e0e3
ARG XWIN_VSMAN_SHA256=d1d8109899558618035724949673f69f8c1b5704f542a2e76f31d87e425d5710
COPY --chown=build:build vela-neutralino/runtime-patch/xwin_manifest.py xwin_manifest.py

# Large download (CRT + SDK); this layer stays cached after the first build.
# --disable-symlinks: casing is handled by the build's VFS overlay instead.
# --include-atl: api/fs/fs.cpp includes <atlstr.h>.
ARG XWIN_ACCEPT_LICENSE=
RUN set -eu; \
    if [ "$XWIN_ACCEPT_LICENSE" != "1" ]; then \
      echo "✗ The patched Windows runtime needs the Microsoft CRT + Windows SDK (via xwin)."; \
      echo "  Read and accept the Microsoft Visual Studio / Windows SDK license, then build"; \
      echo "  with --build-arg XWIN_ACCEPT_LICENSE=1 (build-desktop.cmd: set VELA_ACCEPT_MSVC_LICENSE=1)."; \
      exit 1; \
    fi; \
    if ! echo "${XWIN_CHANNEL_SHA256}${XWIN_VSMAN_SHA256}" | grep -Eqx '[0-9a-f]{128}'; then \
      echo "✗ XWIN_CHANNEL_SHA256 and XWIN_VSMAN_SHA256 must be pinned (64 lowercase hex each)."; \
      exit 1; \
    fi; \
    curl -fsSL -o channel.json "${XWIN_CHANNEL_URL}"; \
    echo "${XWIN_CHANNEL_SHA256}  channel.json" | sha256sum -c -; \
    set -- $(python3 xwin_manifest.py channel.json); \
    test "$#" -eq 2; \
    mkdir -p .xwin-cache/dl; \
    curl -fsSL -o ".xwin-cache/dl/pkg_manifest_$2.vsman" "$1"; \
    echo "${XWIN_VSMAN_SHA256}  .xwin-cache/dl/pkg_manifest_$2.vsman" | sha256sum -c -; \
    ./xwin-bin/xwin --accept-license --include-atl --cache-dir /home/build/.xwin-cache \
      --manifest channel.json splat --disable-symlinks --output /home/build/xwin; \
    rm -rf /home/build/.xwin-cache channel.json

ARG NL_COMMIT=a46e622f34b0491e53e56591377952bf8a253f99
RUN set -eux; \
    git init -q nl && cd nl; \
    git remote add origin https://github.com/neutralinojs/neutralinojs.git; \
    git fetch -q --depth 1 origin "${NL_COMMIT}"; \
    git checkout -q FETCH_HEAD; \
    test "$(git rev-parse HEAD)" = "${NL_COMMIT}"

COPY --chown=build:build vela-neutralino/runtime-patch/ runtime-patch/
COPY --chown=build:build vela-neutralino/neutralino.config.json neutralino.config.json
RUN set -eux; \
    cd nl; \
    python3 ../runtime-patch/focus_on_activate.py .; \
    python3 ../runtime-patch/server_auth.py .; \
    python3 ../runtime-patch/clang_compat.py .; \
    NL_EXPECT_VERSION="$(python3 -c 'import json; print(json.load(open("../neutralino.config.json"))["cli"]["binaryVersion"])')" \
    CLANG_CL="/usr/lib/llvm-19/bin/clang --driver-mode=cl" LLD_LINK=/usr/lib/llvm-19/bin/lld-link \
      python3 ../runtime-patch/build_win_runtime.py . /home/build/xwin /home/build/out/neutralino-win_x64.exe; \
    sha256sum /home/build/out/neutralino-win_x64.exe

# ── Patched Linux runtime stage ─────────────────────────────────
# Same pinned 6.4.0 source as stage nlwin, with the local-server hardening
# patch (runtime-patch/server_auth.py), built with the upstream build script
# in ubuntu:20.04 as upstream does (keeps the glibc floor). It builds the
# architecture of the build machine only: the upstream script does not
# cross-compile, and macOS cannot be built here. The local Docker build
# therefore packages Windows x64 and this one Linux architecture; CI builds
# every target natively (.github/workflows/_build-desktop.yml).
FROM ubuntu:25.10 AS nllinux
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates git python3 g++ pkg-config \
       libgtk-3-dev libwebkit2gtk-4.0-dev \
    && rm -rf /var/lib/apt/lists/*
RUN useradd -m build
USER build
WORKDIR /home/build
ARG NL_COMMIT_LINUX=a46e622f34b0491e53e56591377952bf8a253f99
RUN set -eux; \
    git init -q nl && cd nl; \
    git remote add origin https://github.com/neutralinojs/neutralinojs.git; \
    git fetch -q --depth 1 origin "${NL_COMMIT_LINUX}"; \
    git checkout -q FETCH_HEAD; \
    test "$(git rev-parse HEAD)" = "${NL_COMMIT_LINUX}"
COPY --chown=build:build vela-neutralino/runtime-patch/ vela-neutralino/runtime-patch/
COPY --chown=build:build vela-neutralino/neutralino.config.json vela-neutralino/neutralino.config.json
RUN set -eux; \
    python3 vela-neutralino/runtime-patch/server_auth.py nl; \
    case "$(uname -m)" in x86_64) a=x64 ;; aarch64) a=arm64 ;; *) echo "unsupported build machine"; exit 1 ;; esac; \
    python3 vela-neutralino/runtime-patch/build_unix_runtime.py nl /home/build/out "$a"

# ── Build stage ────────────────────────────────────────────────────────────
# Node 22 matches CI. Node 25+ images no longer ship corepack, which the pnpm
# step below needs — so hold the major here (dependabot ignores node majors).
FROM node:22-bookworm AS build

# python3 (concat/sync/verify scripts) + zip (packaging) + ca-certs (neu update).
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 zip ca-certificates \
    && rm -rf /var/lib/apt/lists/*

# pnpm via corepack (must run as root before dropping privileges). A shared
# COREPACK_HOME lets the `node` user reuse the pnpm prepared here; under the
# default per-user home it re-downloaded pnpm on every build.
ENV COREPACK_HOME=/usr/local/share/corepack COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable && corepack prepare pnpm@9.15.9 --activate && chmod -R a+rX "$COREPACK_HOME"

# Run the build as the unprivileged `node` user the base image ships (policy:
# never build as root). Own the workdir so pnpm/neu/python can write into it.
WORKDIR /repo
RUN mkdir -p vela-neutralino/resources/js && chown -R node:node /repo
USER node

# Dependencies and runtime first, from only the files they read, so these layers
# stay cached until package.json, the Neutralino config or the pins change.
# The source COPY below must come after them, or any source edit re-runs them.
COPY --chown=node:node vela-neutralino/package.json vela-neutralino/neutralino.config.json vela-neutralino/
COPY --chown=node:node vela-neutralino/checksums/ vela-neutralino/checksums/
COPY --chown=node:node vela-neutralino/scripts/verify-runtime.py vela-neutralino/scripts/

# Install the exact-pinned neu CLI. Flags mirror CI:
#   --ignore-workspace   repo root has pnpm-workspace.yaml we must not pull in
#   --ignore-scripts     no lifecycle scripts (CLAUDE.md policy)
#   --no-frozen-lockfile vela-neutralino has no checked-in lockfile
# Then fetch the pinned Neutralino runtime and verify it against the committed
# SHA256 pins. bin/ and resources/js/neutralino.js are in .dockerignore, so the
# source COPY below does not overwrite them. The pnpm store is a BuildKit cache
# mount: when this layer must re-run, packages come from the local store, not
# the network. The store stays outside the image.
RUN --mount=type=cache,id=vela-neutralino-pnpm-store,target=/home/node/.pnpm-store,uid=1000,gid=1000 \
    cd vela-neutralino && pnpm install --ignore-workspace --ignore-scripts --no-frozen-lockfile --store-dir /home/node/.pnpm-store \
    && ./node_modules/.bin/neu update \
    && python3 scripts/verify-runtime.py

# Swap in the patched 6.4.0 Windows runtime (stage nlwin). It runs after the
# upstream pins were verified above, so the other platforms' binaries and the
# client library stay pin-checked; the Windows one comes from the pinned
# source + patch instead.
COPY --from=nlwin --chown=node:node /home/build/out/neutralino-win_x64.exe vela-neutralino/bin/neutralino-win_x64.exe

COPY --chown=node:node . .

# Swap in the patched Linux runtime (stage nllinux) and remove every other
# upstream Linux and macOS runtime binary: no unpatched runtime is packaged.
COPY --from=nllinux --chown=node:node /home/build/out /patched-unix
RUN set -eux; \
    name="$(cd /patched-unix && ls neutralino-linux_* | grep -v '\.sha256$')"; \
    python3 vela-neutralino/scripts/swap-patched-runtime.py /patched-unix vela-neutralino/bin --only "$name"

# Gatekeepers first: the patched runtime starts the gatekeeper only if its
# SHA256 is in the embedded config, so the hashes go into the config before
# `neu build` embeds it.
COPY --from=gobuild /out /gatekeepers
RUN python3 vela-neutralino/scripts/pin-extension-hash.py /gatekeepers vela-neutralino/neutralino.config.json

# Regenerate the monolith from parts, then preprocess it for the Neutralino shell.
# Use --release so the shipped desktop bundle carries NO dev-only test-hook
# surface: sync-vela.py flips VELA_LOCAL_MODE→true (which would otherwise open the
# runtime hook gate), so the strip is what keeps window.__velaTestHooks out of the
# production shell. The --out target is this container's throwaway build artifact
# (never committed), and the production save-status channel lives OUTSIDE the
# strip fence and survives. Verified by tests/test_release_build.cjs.
RUN python3 tools/vela-dev/scripts/concat.py --release --out skills/vela-slides/app/vela.jsx src/parts \
    && python3 vela-neutralino/scripts/sync-vela.py

# Build single-file binaries from the runtime fetched and verified above
# (--embed-resources injects resources.neu via postject so each platform binary
# is self-contained).
RUN cd vela-neutralino \
    && ./node_modules/.bin/neu build --release --embed-resources

# `neu build` copies the extension SOURCE dir into dist/vela/extensions/agent/.
# Replace it with the compiled binaries so the raw dist/vela output is directly
# runnable (win + linux) and ships no Go source. The per-OS ZIPs below stage the
# correct single binary independently.
RUN set -eux; d=vela-neutralino/dist/vela/extensions/agent; \
    rm -f "$d"/*.go "$d"/go.mod; \
    cp /gatekeepers/win_x64/vela-agent.exe "$d/"; \
    cp /gatekeepers/linux_x64/vela-agent "$d/"

# Package per-OS ZIPs the same way CI does. Each ZIP carries the platform binary
# at the root plus the arch-matched gatekeeper at extensions/agent/ (resolved at
# runtime via ${NL_PATH}/extensions/agent/vela-agent[.exe]).
RUN cd vela-neutralino/dist/vela \
    && for entry in \
        "linux_x64 vela-linux_x64 vela-agent" \
        "linux_arm64 vela-linux_arm64 vela-agent" \
        "mac_x64 vela-mac_x64 vela-agent" \
        "mac_arm64 vela-mac_arm64 vela-agent" \
        "mac_universal vela-mac_universal vela-agent" \
        "win_x64 vela-win_x64.exe vela-agent.exe"; do \
        set -- $entry; os="$1"; bin="$2"; gk="$3"; \
        if [ ! -f "$bin" ]; then echo "skip $os: no patched runtime in the local Docker build"; continue; fi; \
        stage="/tmp/stage/$os"; \
        mkdir -p "$stage/extensions/agent"; \
        cp "$bin" "$stage/$bin"; \
        cp "/gatekeepers/$os/$gk" "$stage/extensions/agent/$gk"; \
        ( cd "$stage" && zip -r "/repo/vela-neutralino/dist/vela-desktop-local-$os.zip" . ); \
    done

# ── Export stage ───────────────────────────────────────────────────────────
# `docker build -o` copies just these artifacts to the host — no container runs,
# nothing is mounted, host node_modules stays clean.
FROM scratch AS export
COPY --from=build /repo/vela-neutralino/dist/vela/ /vela/
COPY --from=build /repo/vela-neutralino/dist/vela-desktop-local-*.zip /
