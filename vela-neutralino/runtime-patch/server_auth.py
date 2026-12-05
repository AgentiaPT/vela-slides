#!/usr/bin/env python3
"""
Hardening patch for the local server of the Neutralino 6.4.0 runtime. It is
platform-neutral C++, so the same patch goes into every OS build.

What the patched runtime does:
  1. Token channel. The native access token is no longer part of any HTTP
     response. The window gives it to the page through the webview's own
     document-start script, and only when the document is on the app's own
     loopback origin. Extensions still get it on stdin.
  2. Origin and Host. A WebSocket handshake with an Origin header must name
     the app's own loopback origin (a client with no Origin, such as an
     extension process, still needs the connect token). Every HTTP request must
     address a loopback Host; a request with a foreign Origin is refused. HTTP
     responses carry `Cross-Origin-Resource-Policy: same-origin`.
  3. Token compare runs in constant time. The auth-info file export is off.
  4. Extension integrity. An extension process starts only if the config lists
     SHA256 values for it and the binary on disk matches one. No list, an
     unreadable file or a mismatch: the extension does not start (fail closed).
     The build writes the list into the embedded config
     (scripts/pin-extension-hash.py).

Limits (do not rely on this patch for more): the Origin and Host checks are a
coarse filter and the token stays the gate; the integrity check reads the file
and the runtime then starts it by path, so it does not stop a writer that
races the start; it does not protect the main binary.

Window mode only: browser, chrome and cloud modes get no token from this
runtime. Vela ships window mode only.

Fail closed: every anchor must match exactly once and the result must carry
exactly the expected edits; otherwise nothing is written.

Usage:  python3 server_auth.py <neutralinojs-source-root>
"""
from __future__ import annotations

import sys
from pathlib import Path

MARK = "VELA-AUTH-PATCH"


def swap(src: str, old: str, new: str, what: str) -> str:
    """Replace exactly one occurrence of `old`; refuse any other count."""
    n = src.count(old)
    if n != 1:
        raise ValueError(f"{what}: anchor matched {n} times, expected 1")
    return src.replace(old, new, 1)


def check(src: str, marks: int, what: str) -> str:
    if src.count(MARK) != marks:
        raise ValueError(f"{what}: patched result does not carry exactly the expected edits")
    return src


def fresh(src: str, what: str) -> None:
    if MARK in src:
        raise ValueError(f"{what}: already patched")


# ── settings.h / settings.cpp ─────────────────────────────────────
def patch_settings_h(src: str) -> str:
    fresh(src, "settings.h")
    src = swap(src, "\nstring getGlobalVars();\n",
               "\nstring getGlobalVars();\nstring getTokenVar(); // " + MARK + "\n", "settings.h getGlobalVars")
    return check(src, 1, "settings.h")


TOKEN_LINE = "    jsSnippet += \"var NL_TOKEN='\" + authbasic::getToken() + \"';\";\n"
TOKEN_VAR_FN = (
    "// " + MARK + ": the access token reaches the page only through the webview's\n"
    "// document-start script (never an HTTP response), and only when the document\n"
    "// is on the app's own loopback origin.\n"
    "string getTokenVar() {\n"
    "    string port = to_string(settings::getOptionForCurrentMode(\"port\").get<int>());\n"
    "    return \"if(window.location.origin==='http://127.0.0.1:\" + port + \"'){var NL_TOKEN='\"\n"
    "        + authbasic::getTokenInternal() + \"';}\";\n"
    "}\n\n"
)


def patch_settings_cpp(src: str) -> str:
    fresh(src, "settings.cpp")
    src = swap(src, TOKEN_LINE, "    // " + MARK + ": no token here; see getTokenVar().\n", "settings.cpp NL_TOKEN line")
    src = swap(src, "\nstring getGlobalVars(){\n", "\n" + TOKEN_VAR_FN + "string getGlobalVars(){\n",
               "settings.cpp getGlobalVars")
    if "authbasic::getToken()" in src:
        raise ValueError("settings.cpp: a one-time token read is still present")
    return check(src, 2, "settings.cpp")


# ── api/window/window.cpp ─────────────────────────────────────────
INJECT_ANCHOR = "    if(windowProps.injectGlobals) \n"


def patch_window_cpp(src: str) -> str:
    fresh(src, "window.cpp")
    src = swap(src, INJECT_ANCHOR,
               "    nativeWindow->init(settings::getTokenVar()); // " + MARK + "\n\n" + INJECT_ANCHOR,
               "window.cpp injectGlobals")
    return check(src, 1, "window.cpp")


# ── server/neuserver.cpp ──────────────────────────────────────────
ORIGIN_FN = (
    "// " + MARK + ": coarse pre-filter; the token stays the gate. An empty Origin\n"
    "// is a non-browser client (an extension process). A browser always sends one.\n"
    "bool __velaAllowedOrigin(const string &origin) {\n"
    "    if(origin.empty()) return true;\n"
    "    string port = to_string(settings::getOptionForCurrentMode(\"port\").get<int>());\n"
    "    return origin == \"http://127.0.0.1:\" + port || origin == \"http://localhost:\" + port;\n"
    "}\n\n"
)
VALIDATE_ANCHOR = "bool handleValidate(websocketpp::connection_hdl handler) {\n"
VALIDATE_TOKEN_ANCHOR = "    if(!__hasConnectToken(url)) {\n        return false;\n    }\n"
VALIDATE_ORIGIN = (
    "    if(!__velaAllowedOrigin(con->get_request_header(\"Origin\"))) { // " + MARK + "\n"
    "        return false;\n"
    "    }\n\n"
)
HTTP_ANCHOR = (
    "void handleHTTP(websocketpp::connection_hdl handler) {\n"
    "    websocketserver::connection_ptr con = server->get_con_from_hdl(handler);\n"
)
HTTP_GUARD = (
    "    { // " + MARK + ": loopback Host only; no foreign Origin.\n"
    "        string velaHost = con->get_host();\n"
    "        bool velaHostOk = velaHost == \"localhost\" || velaHost == \"127.0.0.1\";\n"
    "        if(!velaHostOk || !__velaAllowedOrigin(con->get_request_header(\"Origin\"))) {\n"
    "            con->set_status(websocketpp::http::status_code::forbidden);\n"
    "            return;\n"
    "        }\n"
    "    }\n"
)
CONTENT_TYPE_ANCHOR = "    con->replace_header(\"Content-Type\", routerResponse.contentType);\n"
CORP_LINE = "    con->replace_header(\"Cross-Origin-Resource-Policy\", \"same-origin\"); // " + MARK + "\n"


def patch_neuserver_cpp(src: str) -> str:
    fresh(src, "neuserver.cpp")
    src = swap(src, HTTP_ANCHOR, HTTP_ANCHOR + HTTP_GUARD, "neuserver.cpp handleHTTP")
    src = swap(src, CONTENT_TYPE_ANCHOR, CONTENT_TYPE_ANCHOR + CORP_LINE, "neuserver.cpp Content-Type")
    # handleValidate is defined after handleHTTP; the helper goes before the
    # first of the two, so both see it.
    src = swap(src, "\nvoid handleHTTP(", "\n" + ORIGIN_FN + "void handleHTTP(", "neuserver.cpp helper position")
    head, tail = src.split(VALIDATE_ANCHOR, 1) if src.count(VALIDATE_ANCHOR) == 1 else (None, None)
    if head is None:
        raise ValueError("neuserver.cpp handleValidate: anchor did not match exactly once")
    # The Origin test goes right before the connect-token test of handleValidate.
    if tail.count(VALIDATE_TOKEN_ANCHOR) != 1 or head.count(VALIDATE_TOKEN_ANCHOR) != 0:
        raise ValueError("neuserver.cpp handleValidate: connect-token anchor did not match exactly once")
    tail = tail.replace(VALIDATE_TOKEN_ANCHOR, VALIDATE_ORIGIN + VALIDATE_TOKEN_ANCHOR, 1)
    src = head + VALIDATE_ANCHOR + tail
    if src.index("bool __velaAllowedOrigin(") > src.index("void handleHTTP("):
        raise ValueError("neuserver.cpp: helper is not defined before its first use")
    return check(src, 4, "neuserver.cpp")


# ── auth/authbasic.cpp ────────────────────────────────────────────
CONST_EQ_FN = (
    "// " + MARK + ": constant-time compare.\n"
    "bool __velaConstTimeEq(const string &a, const string &b) {\n"
    "    if(a.size() != b.size()) return false;\n"
    "    unsigned char diff = 0;\n"
    "    for(size_t i = 0; i < a.size(); i++) diff |= (unsigned char)(a[i] ^ b[i]);\n"
    "    return diff == 0;\n"
    "}\n\n"
)


def patch_authbasic_cpp(src: str) -> str:
    fresh(src, "authbasic.cpp")
    src = swap(src, "\nvoid exportAuthInfo() {\n",
               "\nvoid exportAuthInfo() {\n    return; // " + MARK + ": the token is never written to disk.\n",
               "authbasic.cpp exportAuthInfo")
    src = swap(src, "    return token == accessToken;\n",
               "    return __velaConstTimeEq(token, accessToken); // " + MARK + "\n", "authbasic.cpp verifyToken")
    src = swap(src, "    return connectToken == inConnectToken;\n",
               "    return __velaConstTimeEq(connectToken, inConnectToken); // " + MARK + "\n",
               "authbasic.cpp verifyConnectToken")
    src = swap(src, "\nvoid init() {\n", "\n" + CONST_EQ_FN + "void init() {\n", "authbasic.cpp init")
    return check(src, 4, "authbasic.cpp")


# ── extensions_loader.cpp + auth/vela_sha256.{h,cpp} ──────────────
SHA_H = """\
// VELA-AUTH-PATCH: SHA-256 of a file, as lowercase hex. Empty string on error.
#ifndef VELA_SHA256_H
#define VELA_SHA256_H

#include <string>

namespace velasha {

std::string sha256(const std::string &data);
std::string sha256File(const std::string &path);

} // namespace velasha

#endif // #define VELA_SHA256_H
"""

SHA_CPP = """\
// VELA-AUTH-PATCH: small SHA-256 (FIPS 180-4) for the extension integrity check.
#include <string>
#include <fstream>
#include <filesystem>
#include <sstream>
#include <cstdint>
#include <cstring>

#include "helpers.h"
#include "auth/vela_sha256.h"

using namespace std;

namespace velasha {

static const uint32_t K[64] = {
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
};

static inline uint32_t rotr(uint32_t x, int n) { return (x >> n) | (x << (32 - n)); }

static void compress(uint32_t h[8], const unsigned char *p) {
    uint32_t w[64];
    for(int i = 0; i < 16; i++) {
        w[i] = ((uint32_t)p[i * 4] << 24) | ((uint32_t)p[i * 4 + 1] << 16)
             | ((uint32_t)p[i * 4 + 2] << 8) | (uint32_t)p[i * 4 + 3];
    }
    for(int i = 16; i < 64; i++) {
        uint32_t s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >> 3);
        uint32_t s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >> 10);
        w[i] = w[i - 16] + s0 + w[i - 7] + s1;
    }
    uint32_t a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for(int i = 0; i < 64; i++) {
        uint32_t S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        uint32_t ch = (e & f) ^ (~e & g);
        uint32_t t1 = hh + S1 + ch + K[i] + w[i];
        uint32_t S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        uint32_t mj = (a & b) ^ (a & c) ^ (b & c);
        uint32_t t2 = S0 + mj;
        hh = g; g = f; f = e; e = d + t1; d = c; c = b; b = a; a = t1 + t2;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
}

string sha256(const string &data) {
    uint32_t h[8] = {0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
                     0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19};
    string msg = data;
    uint64_t bits = (uint64_t)data.size() * 8;
    msg.push_back((char)0x80);
    while(msg.size() % 64 != 56) msg.push_back((char)0x00);
    for(int i = 7; i >= 0; i--) msg.push_back((char)((bits >> (i * 8)) & 0xff));
    for(size_t off = 0; off < msg.size(); off += 64) {
        compress(h, (const unsigned char *)msg.data() + off);
    }
    static const char *hex = "0123456789abcdef";
    string out;
    for(int i = 0; i < 8; i++) {
        for(int s = 28; s >= 0; s -= 4) out.push_back(hex[(h[i] >> s) & 0xf]);
    }
    return out;
}

string sha256File(const string &path) {
    try {
        ifstream in(filesystem::path(CONVSTR(path)), ios::in | ios::binary);
        if(!in.is_open()) return "";
        ostringstream buf;
        buf << in.rdbuf();
        if(in.bad()) return "";
        return sha256(buf.str());
    }
    catch(...) {
        return "";
    }
}

} // namespace velasha
"""

EXT_INCLUDE_ANCHOR = '#include "auth/authbasic.h"\n'
EXT_FN = (
    "// " + MARK + ": an extension process starts only if the config lists SHA256\n"
    "// values for it and the binary on disk matches one. Fail closed.\n"
    "bool __velaExtensionTrusted(const json &extension, const string &command) {\n"
    "    if(!helpers::hasField(extension, \"sha256\") || !extension[\"sha256\"].is_array()) return false;\n"
    "    string actual = velasha::sha256File(command);\n"
    "    if(actual.size() != 64) return false;\n"
    "    for(const auto &allowed: extension[\"sha256\"]) {\n"
    "        if(allowed.is_string() && allowed.get<string>() == actual) return true;\n"
    "    }\n"
    "    return false;\n"
    "}\n\n"
)
EXT_INIT_ANCHOR = "\nvoid init() {\n    json jExtensions = settings::getOptionForCurrentMode(\"extensions\");\n"
EXT_SPAWN_ANCHOR = "\n            os::ChildProcessOptions processOptions;\n"
EXT_GUARD = (
    "\n            if(!__velaExtensionTrusted(extension, command)) { // " + MARK + "\n"
    "                cerr << \"Extension \" << extensionId << \" did not pass the integrity check and was not started.\" << endl;\n"
    "                continue;\n"
    "            }\n"
)


def patch_extensions_loader_cpp(src: str) -> str:
    fresh(src, "extensions_loader.cpp")
    src = swap(src, EXT_INCLUDE_ANCHOR, EXT_INCLUDE_ANCHOR + '#include "auth/vela_sha256.h"\n',
               "extensions_loader.cpp include")
    src = swap(src, EXT_INIT_ANCHOR, "\n" + EXT_FN + EXT_INIT_ANCHOR[1:], "extensions_loader.cpp init")
    src = swap(src, EXT_SPAWN_ANCHOR, EXT_GUARD + EXT_SPAWN_ANCHOR, "extensions_loader.cpp spawn")
    # The guard must sit before the only spawn, inside the same loop body.
    if src.count("os::spawnProcess(") != 1 or src.index("__velaExtensionTrusted(extension, command)") > src.index("os::spawnProcess("):
        raise ValueError("extensions_loader.cpp: the integrity check does not sit before the only spawn")
    return check(src, 2, "extensions_loader.cpp")


EDITS = [
    (Path("settings.h"), patch_settings_h),
    (Path("settings.cpp"), patch_settings_cpp),
    (Path("api") / "window" / "window.cpp", patch_window_cpp),
    (Path("server") / "neuserver.cpp", patch_neuserver_cpp),
    (Path("auth") / "authbasic.cpp", patch_authbasic_cpp),
    (Path("extensions_loader.cpp"), patch_extensions_loader_cpp),
]
NEW_FILES = [
    (Path("auth") / "vela_sha256.h", SHA_H),
    (Path("auth") / "vela_sha256.cpp", SHA_CPP),
]


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print("usage: server_auth.py <neutralinojs-source-root>", file=sys.stderr)
        return 2
    root = Path(argv[1])
    out: list[tuple[Path, str]] = []
    try:
        for rel, fn in EDITS:
            # newline="" keeps the file's own line ends; the anchors use \n only,
            # so a CRLF file fails the anchor checks instead of being half-patched.
            with open(root / rel, encoding="utf-8", newline="") as f:
                out.append((rel, fn(f.read())))
        for rel, _ in NEW_FILES:
            if (root / rel).exists():
                raise ValueError(f"{rel}: already exists")
        # The upstream build config must pick the new unit up through this glob.
        with open(root / "buildzri.config.json", encoding="utf-8") as f:
            if '"auth/*.cpp"' not in f.read():
                raise ValueError("buildzri.config.json: the auth/*.cpp source glob is missing")
    except (ValueError, OSError) as e:
        print(f"✗ {e}", file=sys.stderr)
        return 1
    # All checks passed: write everything.
    for rel, text in out + NEW_FILES:
        with open(root / rel, "w", encoding="utf-8", newline="") as f:
            f.write(text)
    print(f"✓ patched {len(out)} files, added {len(NEW_FILES)} (local server hardening)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
