#!/usr/bin/env python3
"""Security-invariant locks for the Neutralino desktop AI integration.

These tests parse source files (no Node/Go/Docker needed) so the desktop
hardening cannot silently regress in CI:

  * the webview is never granted process-spawn capability;
  * the only spawner is the Go gatekeeper, and it can launch nothing but the
    two whitelisted agent binaries, with all tools disabled and no shell;
  * the extension is wired Node-free (a compiled binary, not `node ...`).

Run:  python tests/test_vela.py  (suite)  or  python tests/test_desktop.py
"""

import glob
import json
import os
import re
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
NEU = os.path.join(ROOT, "vela-neutralino")


def read(*parts):
    with open(os.path.join(ROOT, *parts), encoding="utf-8") as f:
        return f.read()


# Entries the runtime (or its bundled client library, which is fetched by
# `neu update` and is not checked into this repo — see checksums/) needs at
# boot time but that never appear as a `Neutralino.<ns>.<method>(` call site
# in our own source: the official client library calls these internally as
# part of its init/extension-readiness handshake. Documented in SECURITY.md
# layer 2. Keep this list minimal and named — it is the ONLY escape hatch
# from the "allowlist must be a subset of methods we can see called" check
# below, so anything added here must be justified in SECURITY.md too.
# extensions.getStats: client init / extension-readiness handshake.
# debug.log: the client library's internal error handler writes to the fixed
#   runtime log file (logging.writeToLogFile is enabled). It takes a message,
#   not a path — no arbitrary-path capability — so admitting it does not
#   re-open the file-write class this allowlist confines.
BOOT_HANDSHAKE_EXCEPTIONS = {"extensions.getStats", "debug.log"}


def find_called_native_methods():
    """Return the set of "<namespace>.<method>" pairs actually invoked as
    `Neutralino.<namespace>.<method>(` across the webview's own JS source
    (resources/js/*.js). Deliberately source-level (no Node/Neutralino
    runtime needed) so this runs in plain CI."""
    calls = set()
    pattern = re.compile(r"Neutralino\.([a-zA-Z]+)\.([a-zA-Z]+)\(")
    for path in sorted(glob.glob(os.path.join(NEU, "resources", "js", "*.js"))):
        with open(path, encoding="utf-8") as f:
            src = f.read()
        for ns, method in pattern.findall(src):
            calls.add(f"{ns}.{method}")
    return calls


class NeutralinoConfigInvariants(unittest.TestCase):
    def setUp(self):
        self.cfg = json.loads(read("vela-neutralino", "neutralino.config.json"))

    def test_no_spawn_process_in_allowlist(self):
        allow = self.cfg["nativeAllowList"]
        for forbidden in ("os.spawnProcess", "os.updateSpawnedProcess", "os.*", "*"):
            self.assertNotIn(
                forbidden, allow,
                f"{forbidden} must never be in nativeAllowList — it re-opens XSS->RCE",
            )

    def test_extension_declared(self):
        self.assertIs(self.cfg.get("enableExtensions"), True)
        ids = [e.get("id") for e in self.cfg.get("extensions", [])]
        self.assertIn("ai.vela.agent", ids)

    def test_extensions_messaging_not_granted(self):
        # The client init needs read-only extensions.getStats; the webview must
        # NOT be able to message/send to the extension (it uses loopback HTTP).
        allow = self.cfg["nativeAllowList"]
        self.assertIn("extensions.getStats", allow)
        for forbidden in ("extensions.dispatch", "extensions.broadcast", "extensions.*"):
            self.assertNotIn(forbidden, allow)

    def test_extension_command_is_node_free(self):
        ext = next(e for e in self.cfg["extensions"] if e["id"] == "ai.vela.agent")
        cmds = [ext.get("commandLinux", ""), ext.get("commandDarwin", ""), ext.get("commandWindows", "")]
        for c in cmds:
            self.assertIn("extensions/agent/vela-agent", c)
            self.assertNotIn("node", c, "gatekeeper must be a compiled binary, not node")

    # ── F-2: no FS/OS-capable namespace wildcard may ever re-enter the list ──
    def test_no_namespace_wildcard_for_fs_or_os_capable_namespaces(self):
        # A wildcard admits every current AND future method in a namespace —
        # including path-writing primitives (window.snapshot, window.setIcon,
        # os.spawnProcess, filesystem writers, storage bulk ops) that have
        # nothing to do with why the namespace was granted. Every entry must
        # be a single enumerated "<namespace>.<method>", never a wildcard.
        allow = self.cfg["nativeAllowList"]
        forbidden_wildcards = (
            "window.*", "storage.*", "filesystem.*", "os.*", "app.*",
            "events.*", "extensions.*", "*",
        )
        for forbidden in forbidden_wildcards:
            self.assertNotIn(
                forbidden, allow,
                f"{forbidden} must never be in nativeAllowList — it re-admits "
                "every method in the namespace, including path-writing ones "
                "fs-guard never wraps (F-2)",
            )

    def test_window_snapshot_and_seticon_not_admitted(self):
        # F-2 (confirmed, High): Neutralino.window.snapshot(path) writes a PNG
        # to ANY caller-supplied absolute path — a native primitive that
        # bypasses the fs-guard's filesystem-only confinement entirely, since
        # fs-guard only wraps Neutralino.filesystem.*. window.setIcon is the
        # sibling path-READ primitive. Neither is ever called by the shell
        # (see WindowNamespaceMatchesActualUsage below) — they must never be
        # admitted to the native bridge.
        allow = self.cfg["nativeAllowList"]
        self.assertNotIn("window.snapshot", allow)
        self.assertNotIn("window.setIcon", allow)

    def test_allowlist_is_subset_of_actually_called_methods(self):
        # Deny-by-default: every allowlisted "<ns>.<method>" must correspond
        # to a real `Neutralino.<ns>.<method>(` call site in our own JS, or be
        # one of the small, named, documented boot-handshake exceptions the
        # client library makes internally (see BOOT_HANDSHAKE_EXCEPTIONS).
        # This is what stops an unused FS/OS-capable method from ever being
        # silently re-admitted: add it to the allowlist without a real call
        # site, and this test fails.
        allow = set(self.cfg["nativeAllowList"])
        called = find_called_native_methods()
        unused = allow - called - BOOT_HANDSHAKE_EXCEPTIONS
        self.assertEqual(
            unused, set(),
            f"nativeAllowList admits methods with no call site and no "
            f"documented boot-handshake exception: {sorted(unused)}",
        )

    def test_window_namespace_matches_actual_usage(self):
        # Narrower companion to the subset check above, pinned to the exact
        # set F-2 was opened against — fails loudly (not just "a diff") if
        # window.* usage drifts without the allowlist being updated to match.
        allow = self.cfg["nativeAllowList"]
        window_entries = {e for e in allow if e.startswith("window.")}
        expected = {
            "window.setFullScreen", "window.exitFullScreen", "window.maximize",
            "window.unmaximize", "window.isMaximized", "window.focus",
            "window.setTitle",  # CR16 title sync (window-glue.js); string only, no path
        }
        self.assertEqual(window_entries, expected)


class RuntimePinFiles(unittest.TestCase):
    """verify-runtime.py runs in the Linux build and reads checksums/*.sha256 as
    UTF-8. A pin file written on Windows in the locale codec (cp1252) breaks the
    desktop build, so every pin file must be UTF-8 with LF line ends, and the
    pin for the configured runtime version must exist."""

    def test_pin_files_are_utf8_lf(self):
        files = sorted(glob.glob(os.path.join(NEU, "checksums", "*.sha256")))
        self.assertTrue(files, "no checksums/*.sha256 found")
        for path in files:
            with open(path, "rb") as f:
                data = f.read()
            name = os.path.basename(path)
            data.decode("utf-8")  # raises on a cp1252 byte
            self.assertNotIn(b"\r", data, f"{name} must use LF line ends")

    def test_pin_exists_for_binary_version(self):
        version = json.loads(read("vela-neutralino", "neutralino.config.json"))["cli"]["binaryVersion"]
        self.assertTrue(
            os.path.exists(os.path.join(NEU, "checksums", f"runtime-v{version}.sha256")),
            f"checksums/runtime-v{version}.sha256 missing (run scripts/pin-runtime.py {version})",
        )


def _load_focus_patch():
    import importlib.util
    path = os.path.join(NEU, "runtime-patch", "focus_on_activate.py")
    spec = importlib.util.spec_from_file_location("focus_on_activate", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


# Shape of the 6.4.0 lib/webview/webview.h regions the patch edits.
WEBVIEW_H_FIXTURE = """\
class edge_chromium {
public:
  void resize(HWND wnd) {
    if (m_controller == nullptr) {
      return;
    }
  }
private:
  ICoreWebView2Controller *m_controller = nullptr;
};
class win32_edge_engine {
  win32_edge_engine() {
        wc.lpfnWndProc =
          (WNDPROC)(+[](HWND hwnd, UINT msg, WPARAM wp, LPARAM lp) -> int {
            auto w = (win32_edge_engine *)GetWindowLongPtr(hwnd, GWLP_USERDATA);
            switch (msg) {
            case WM_ACTIVATE:
              if(!windowStateChange) break;
              break;
            default:
              return DefWindowProc(hwnd, msg, wp, lp);
            }
            return 0;
          });
  }
  std::unique_ptr<webview::edge_chromium> m_browser;
};
"""


class RuntimeFocusPatch(unittest.TestCase):
    """The 6.4.0 Windows runtime is rebuilt with the Alt+Tab focus fix
    (runtime-patch/focus_on_activate.py). The patch must land in the right
    places and must refuse any source it was not written for."""

    def setUp(self):
        self.mod = _load_focus_patch()

    def test_patch_lands_in_both_places(self):
        out = self.mod.patch(WEBVIEW_H_FIXTURE)
        cls, engine = out.split("class win32_edge_engine", 1)
        # focus() is a member of edge_chromium (owner of m_controller), before resize().
        self.assertLess(cls.index("void focus()"), cls.index("void resize(HWND wnd)"))
        self.assertIn("m_controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);", cls)
        # The call runs first in WM_ACTIVATE, before the event-handler early break,
        # only on a real (not minimized) activation, and null-guards the engine.
        case = engine.split("case WM_ACTIVATE:", 1)[1]
        self.assertLess(case.index("w->m_browser->focus();"), case.index("if(!windowStateChange) break;"))
        self.assertIn("LOWORD(wp) != WA_INACTIVE && HIWORD(wp) == 0 && w && w->m_browser", case)

    def test_refuses_patched_or_unknown_source(self):
        once = self.mod.patch(WEBVIEW_H_FIXTURE)
        for bad in (
            once,  # already patched
            WEBVIEW_H_FIXTURE.replace("case WM_ACTIVATE:", "case WM_ACTIVATEAPP:"),
            WEBVIEW_H_FIXTURE.replace("void resize(HWND wnd)", "void resize(HWND hwnd)"),
            WEBVIEW_H_FIXTURE + "\n  void resize(HWND wnd) {\n    if (m_controller == nullptr) {\n",
            WEBVIEW_H_FIXTURE.replace("auto w = ", "auto win = "),
            WEBVIEW_H_FIXTURE.replace("return;", "m_controller->MoveFocus(x); return;"),
        ):
            with self.assertRaises(ValueError):
                self.mod.patch(bad)

    def test_clang_compat_overload(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location(
            "clang_compat", os.path.join(NEU, "runtime-patch", "clang_compat.py"))
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
        src = "namespace helpers {\n    string normalizePath(string &path);\n    string other();\n}\n"
        out = mod.patch_helpers(src)
        decl = out.index("string normalizePath(string &path);")
        overload = out.index("inline string normalizePath(string &&path) { return normalizePath(path); }")
        self.assertLess(decl, overload)
        self.assertLess(overload, out.index("string other();"))
        for bad in (out, src.replace("string &path", "string path"), src + src):
            with self.assertRaises(ValueError):
                mod.patch_helpers(bad)

    def test_dockerfile_swaps_runtime_after_pin_check(self):
        df = read("vela-neutralino", "Dockerfile")
        verify = df.index("python3 scripts/verify-runtime.py")
        swap = df.index("COPY --from=nlwin")
        self.assertLess(verify, swap, "patched runtime must replace the upstream one only after the pin check")
        self.assertLess(swap, df.index("neu build --release --embed-resources"))
        self.assertRegex(df, r"ARG NL_COMMIT=[0-9a-f]{40}\n")
        self.assertRegex(df, r"ARG XWIN_SHA256=[0-9a-f]{64}\n")
        self.assertIn('sha256sum -c -', df)
        self.assertIn('test "$(git rev-parse HEAD)" = "${NL_COMMIT}"', df)
        # The Microsoft manifests are pinned; xwin gets the pinned channel file.
        self.assertRegex(df, r"ARG XWIN_CHANNEL_URL=https://download\.visualstudio\.microsoft\.com/\S+\.chman\n")
        self.assertRegex(df, r"ARG XWIN_CHANNEL_SHA256=[0-9a-f]{64}\n")
        self.assertRegex(df, r"ARG XWIN_VSMAN_SHA256=[0-9a-f]{64}\n")
        self.assertIn('echo "${XWIN_CHANNEL_SHA256}  channel.json" | sha256sum -c -', df)
        self.assertIn('pkg_manifest_$2.vsman" | sha256sum -c -', df)
        self.assertIn("--manifest channel.json splat", df)
        # The patched source must match the pinned binaryVersion.
        self.assertIn('NL_EXPECT_VERSION="$(python3 -c', df)
        self.assertIn('["cli"]["binaryVersion"]', df)
        self.assertIn('os.environ["NL_EXPECT_VERSION"]', read("vela-neutralino", "runtime-patch", "build_win_runtime.py"))
        # Accepting the Microsoft license stays the user's explicit choice.
        self.assertIn('if [ "$XWIN_ACCEPT_LICENSE" != "1" ]', df)


def _load_script(*rel):
    import importlib.util
    path = os.path.join(NEU, *rel)
    spec = importlib.util.spec_from_file_location(rel[-1].replace("-", "_").replace(".py", ""), path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


# Shapes of the 6.4.0 regions that runtime-patch/server_auth.py edits.
SA_SETTINGS_H = "namespace settings {\nstring getGlobalVars();\n}\n"
SA_SETTINGS_CPP = (
    "namespace settings {\n\nstring getGlobalVars(){\n"
    "    string jsSnippet = \"\";\n"
    "    jsSnippet += \"var NL_TOKEN='\" + authbasic::getToken() + \"';\";\n"
    "    return jsSnippet;\n}\n}\n"
)
SA_WINDOW_CPP = (
    "bool __createWindow() {\n"
    "    if(windowProps.injectGlobals) \n"
    "        nativeWindow->init(settings::getGlobalVars() + \"var NL_GINJECTED = true;\");\n"
    "    nativeWindow->navigate(windowProps.url);\n}\n"
)
SA_NEUSERVER_CPP = (
    "namespace neuserver {\n\n"
    "void handleHTTP(websocketpp::connection_hdl handler) {\n"
    "    websocketserver::connection_ptr con = server->get_con_from_hdl(handler);\n"
    "    string resource = con->get_resource();\n"
    "    con->replace_header(\"Content-Type\", routerResponse.contentType);\n}\n\n"
    "bool handleValidate(websocketpp::connection_hdl handler) {\n"
    "    websocketserver::connection_ptr con = server->get_con_from_hdl(handler);\n"
    "    string url = con->get_resource();\n\n"
    "    if(!__hasConnectToken(url)) {\n        return false;\n    }\n"
    "    return true;\n}\n}\n"
)
SA_AUTHBASIC_CPP = (
    "namespace authbasic {\n\nvoid init() {\n}\n\nvoid exportAuthInfo() {\n    fs::writeFile(o);\n}\n\n"
    "bool verifyToken(const string &accessToken) {\n    return token == accessToken;\n}\n\n"
    "bool verifyConnectToken(const string &inConnectToken) {\n    return connectToken == inConnectToken;\n}\n}\n"
)
SA_EXT_CPP = (
    '#include "auth/authbasic.h"\n#include "api/os/os.h"\n\nnamespace extensions {\n\n'
    "void init() {\n    json jExtensions = settings::getOptionForCurrentMode(\"extensions\");\n"
    "    for(const json &extension: extensions) {\n"
    "            string command = \"x\";\n\n"
    "            os::ChildProcessOptions processOptions;\n"
    "            auto process = os::spawnProcess(command, processOptions);\n"
    "        extensions::loadOne(extensionId);\n    }\n}\n}\n"
)


class RuntimeServerAuthPatch(unittest.TestCase):
    """runtime-patch/server_auth.py hardens the local server of the pinned
    runtime on every OS. Each edit must land in the right place, and the patch
    must refuse any source it was not written for (fail closed)."""

    def setUp(self):
        self.mod = _load_script("runtime-patch", "server_auth.py")

    def test_token_leaves_only_through_the_window_init_script(self):
        cpp = self.mod.patch_settings_cpp(SA_SETTINGS_CPP)
        self.assertNotIn("authbasic::getToken()", cpp)
        fn = cpp.split("string getTokenVar() {", 1)[1].split("\n}\n", 1)[0]
        self.assertIn("window.location.origin==='http://127.0.0.1:", fn)
        self.assertIn("authbasic::getTokenInternal()", fn)
        body = cpp.split("string getGlobalVars(){", 1)[1]
        self.assertNotIn("NL_TOKEN='", body)
        self.assertIn("string getTokenVar();", self.mod.patch_settings_h(SA_SETTINGS_H))
        win = self.mod.patch_window_cpp(SA_WINDOW_CPP)
        self.assertLess(win.index("nativeWindow->init(settings::getTokenVar());"), win.index("nativeWindow->navigate("))
        # Not conditional on a config option.
        self.assertLess(win.index("nativeWindow->init(settings::getTokenVar());"), win.index("if(windowProps.injectGlobals)"))

    def test_origin_and_host_checks(self):
        out = self.mod.patch_neuserver_cpp(SA_NEUSERVER_CPP)
        helper = out.index("bool __velaAllowedOrigin(")
        http = out.index("void handleHTTP(")
        ws = out.index("bool handleValidate(")
        self.assertLess(helper, http)
        http_body, ws_body = out[http:ws], out[ws:]
        self.assertIn('velaHost == "localhost" || velaHost == "127.0.0.1"', http_body)
        self.assertIn("websocketpp::http::status_code::forbidden", http_body)
        # The guard runs before the resource is read.
        self.assertLess(http_body.index("status_code::forbidden"), http_body.index("con->get_resource()"))
        self.assertIn('"Cross-Origin-Resource-Policy", "same-origin"', http_body)
        self.assertLess(ws_body.index('__velaAllowedOrigin(con->get_request_header("Origin"))'),
                        ws_body.index("__hasConnectToken(url)"))
        fn = out[helper:http]
        self.assertIn('origin == "http://127.0.0.1:" + port || origin == "http://localhost:" + port', fn)

    def test_constant_time_compare_and_no_token_file(self):
        out = self.mod.patch_authbasic_cpp(SA_AUTHBASIC_CPP)
        self.assertNotIn("token == accessToken", out)
        self.assertNotIn("connectToken == inConnectToken", out)
        self.assertIn("return __velaConstTimeEq(token, accessToken);", out)
        self.assertIn("return __velaConstTimeEq(connectToken, inConnectToken);", out)
        export = out.split("void exportAuthInfo() {\n", 1)[1]
        self.assertTrue(export.startswith("    return;"), "the auth-info export must stop before it writes")

    def test_extension_starts_only_after_the_integrity_check(self):
        out = self.mod.patch_extensions_loader_cpp(SA_EXT_CPP)
        self.assertLess(out.index("if(!__velaExtensionTrusted(extension, command))"), out.index("os::spawnProcess("))
        guard = out.split("if(!__velaExtensionTrusted(extension, command))", 1)[1].split("os::ChildProcessOptions", 1)[0]
        self.assertIn("continue;", guard)
        fn = out.split("bool __velaExtensionTrusted(", 1)[1].split("\n}\n", 1)[0]
        # No list, or an unreadable file: refuse.
        self.assertIn('if(!helpers::hasField(extension, "sha256") || !extension["sha256"].is_array()) return false;', fn)
        self.assertIn("if(actual.size() != 64) return false;", fn)
        self.assertTrue(fn.rstrip().endswith("return false;"))

    def test_refuses_patched_or_unknown_source(self):
        cases = [
            (self.mod.patch_settings_h, SA_SETTINGS_H, "string getGlobalVars();", "string getGlobals();"),
            (self.mod.patch_settings_cpp, SA_SETTINGS_CPP, "authbasic::getToken()", "authbasic::token()"),
            (self.mod.patch_window_cpp, SA_WINDOW_CPP, "if(windowProps.injectGlobals) \n", "if(windowProps.inject)\n"),
            (self.mod.patch_neuserver_cpp, SA_NEUSERVER_CPP, "bool handleValidate(", "bool validate("),
            (self.mod.patch_neuserver_cpp, SA_NEUSERVER_CPP, "void handleHTTP(", "void http("),
            (self.mod.patch_authbasic_cpp, SA_AUTHBASIC_CPP, "return token == accessToken;", "return ok;"),
            (self.mod.patch_extensions_loader_cpp, SA_EXT_CPP, "os::ChildProcessOptions processOptions;", "Opts o;"),
        ]
        for fn, src, old, new in cases:
            once = fn(src)
            for bad in (once, src.replace(old, new), src + src):
                with self.assertRaises(ValueError, msg=f"{fn.__name__}: {old!r}"):
                    fn(bad)
        # A second spawn that the guard does not cover is refused.
        with self.assertRaises(ValueError):
            self.mod.patch_extensions_loader_cpp(SA_EXT_CPP.replace(
                "        extensions::loadOne(extensionId);", "        os::spawnProcess(other, o);"))

    def test_sha256_unit_matches_the_standard(self):
        # The C++ unit carries the FIPS 180-4 constants; spot-check both ends.
        self.assertIn("0x428a2f98", self.mod.SHA_CPP)
        self.assertIn("0xc67178f2", self.mod.SHA_CPP)
        self.assertIn("0x6a09e667", self.mod.SHA_CPP)
        self.assertIn("0x5be0cd19", self.mod.SHA_CPP)


class ExtensionHashPin(unittest.TestCase):
    """scripts/pin-extension-hash.py writes the gatekeeper hashes that the
    patched runtime checks. It must fail closed, and the committed config must
    stay free of build artifacts."""

    def setUp(self):
        self.mod = _load_script("scripts", "pin-extension-hash.py")

    def test_collects_and_pins(self):
        import hashlib, tempfile
        with tempfile.TemporaryDirectory() as tmp:
            for osname, name, data in (("linux_x64", "vela-agent", b"a"), ("win_x64", "vela-agent.exe", b"b"),
                                       ("mac_universal", "vela-agent", b"a"), ("linux_x64", "notes.txt", b"c")):
                os.makedirs(os.path.join(tmp, osname), exist_ok=True)
                with open(os.path.join(tmp, osname, name), "wb") as f:
                    f.write(data)
            from pathlib import Path
            hashes = self.mod.collect(Path(tmp))
        self.assertEqual(hashes, sorted({hashlib.sha256(b"a").hexdigest(), hashlib.sha256(b"b").hexdigest()}))
        cfg = self.mod.pin({"extensions": [{"id": "ai.vela.agent"}]}, hashes)
        self.assertEqual(cfg["extensions"][0]["sha256"], hashes)

    def test_fails_closed(self):
        for cfg, hashes in (({"extensions": [{"id": "ai.vela.agent"}]}, []),
                            ({"extensions": []}, ["a" * 64]),
                            ({"extensions": [{"id": "other"}]}, ["a" * 64]),
                            ({"extensions": [{"id": "ai.vela.agent"}, {"id": "x"}]}, ["a" * 64])):
            with self.assertRaises(ValueError):
                self.mod.pin(cfg, hashes)

    def test_committed_config_has_no_pinned_hash(self):
        cfg = json.loads(read("vela-neutralino", "neutralino.config.json"))
        for ext in cfg["extensions"]:
            self.assertNotIn("sha256", ext, "the hash list is a build artifact; do not commit it")


class PatchedRuntimeSwap(unittest.TestCase):
    """scripts/swap-patched-runtime.py: only binaries from the patched source
    reach `neu build`; every other Linux/macOS runtime binary is removed."""

    def setUp(self):
        self.script = os.path.join(NEU, "scripts", "swap-patched-runtime.py")
        self.mod = _load_script("scripts", "swap-patched-runtime.py")

    def _run(self, patched, bindir, *extra):
        import subprocess, sys
        return subprocess.run([sys.executable, self.script, patched, bindir, *extra], capture_output=True, text=True)

    def _stage(self, tmp, names, proof=True, good_sha=True, magic=None):
        import hashlib
        patched, bindir = os.path.join(tmp, "patched"), os.path.join(tmp, "bin")
        os.makedirs(patched, exist_ok=True); os.makedirs(bindir, exist_ok=True)
        for name in names:
            head = magic if magic is not None else (b"\x7fELF" if "-linux_" in name else b"\xcf\xfa\xed\xfe")
            data = head + b"...." + (self.mod.PATCH_PROOF if proof else b"plain")
            with open(os.path.join(patched, name), "wb") as f:
                f.write(data)
            with open(os.path.join(patched, name + ".sha256"), "w") as f:
                f.write((hashlib.sha256(data).hexdigest() if good_sha else "0" * 64) + "\n")
            with open(os.path.join(bindir, name), "wb") as f:
                f.write(b"upstream")
        return patched, bindir

    def test_full_set_is_swapped_and_strays_removed(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            patched, bindir = self._stage(tmp, self.mod.REQUIRED)
            for stray in ("neutralino-linux_armhf", "neutralino-win_x64.exe"):
                with open(os.path.join(bindir, stray), "wb") as f:
                    f.write(b"upstream")
            r = self._run(patched, bindir)
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            left = sorted(os.listdir(bindir))
            self.assertEqual(left, sorted(self.mod.REQUIRED + ["neutralino-win_x64.exe"]))
            for name in self.mod.REQUIRED:
                with open(os.path.join(bindir, name), "rb") as f:
                    self.assertIn(self.mod.PATCH_PROOF, f.read())

    def test_fails_closed_and_changes_nothing(self):
        import tempfile
        for kw in ({"proof": False}, {"good_sha": False}, {"magic": b"MZ\x90\x00"}):
            with tempfile.TemporaryDirectory() as tmp:
                patched, bindir = self._stage(tmp, self.mod.REQUIRED, **kw)
                r = self._run(patched, bindir)
                self.assertEqual(r.returncode, 1, f"{kw}: {r.stdout}{r.stderr}")
                for name in self.mod.REQUIRED:
                    with open(os.path.join(bindir, name), "rb") as f:
                        self.assertEqual(f.read(), b"upstream", f"{kw}: {name} was changed")
        with tempfile.TemporaryDirectory() as tmp:
            patched, bindir = self._stage(tmp, self.mod.REQUIRED[:-1])  # one target missing
            self.assertEqual(self._run(patched, bindir).returncode, 1)
        with tempfile.TemporaryDirectory() as tmp:
            patched, bindir = self._stage(tmp, self.mod.REQUIRED)
            os.unlink(os.path.join(bindir, self.mod.REQUIRED[0]))  # no upstream binary to replace
            self.assertEqual(self._run(patched, bindir).returncode, 1)

    def test_only_mode_keeps_just_the_listed_targets(self):
        import tempfile
        with tempfile.TemporaryDirectory() as tmp:
            patched, bindir = self._stage(tmp, ["neutralino-linux_x64"])
            for stray in ("neutralino-mac_arm64", "neutralino-linux_arm64", "neutralino-win_x64.exe"):
                with open(os.path.join(bindir, stray), "wb") as f:
                    f.write(b"upstream")
            r = self._run(patched, bindir, "--only", "neutralino-linux_x64")
            self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
            self.assertEqual(sorted(os.listdir(bindir)), ["neutralino-linux_x64", "neutralino-win_x64.exe"])
            self.assertEqual(self._run(patched, bindir, "--only", "neutralino-win_x64.exe").returncode, 1)


class AllRuntimesComeFromPatchedSource(unittest.TestCase):
    """Every shipped runtime binary is built from the one pinned source with
    the local-server hardening patch: CI builds all targets natively; the
    Dockerfile builds Windows and its own Linux architecture."""

    def setUp(self):
        self.wf = read(".github", "workflows", "_build-desktop.yml")
        body = self.wf.split("\njobs:\n", 1)[1]
        parts = re.split(r"^  ([A-Za-z0-9_-]+):\n", body, flags=re.M)
        self.jobs = dict(zip(parts[1::2], parts[2::2]))
        self.df = read("vela-neutralino", "Dockerfile")

    @staticmethod
    def steps(job):
        return job.split("\n    steps:\n", 1)[1].split("\n      - ")

    def idx(self, steps, needle):
        hits = [i for i, st in enumerate(steps) if needle in st]
        self.assertEqual(len(hits), 1, f"step {needle!r} must appear exactly once")
        return hits[0]

    def test_one_source_pin_everywhere(self):
        pin = re.search(r"ARG NL_COMMIT=([0-9a-f]{40})\n", self.df).group(1)
        self.assertRegex(self.df, r"ARG NL_COMMIT_LINUX=" + pin + r"\n")
        for job in ("win-runtime", "linux-runtime", "mac-runtime"):
            self.assertRegex(self.jobs[job], r"\n      NL_COMMIT: " + pin + r"\n", job)
            self.assertIn('test "$(git rev-parse HEAD)" = "$NL_COMMIT"', self.jobs[job], job)

    def test_patch_runs_before_every_runtime_build(self):
        for job, build in (("win-runtime", "build_win_runtime.py"), ("linux-runtime", "build_unix_runtime.py"),
                           ("mac-runtime", "build_unix_runtime.py")):
            steps = self.steps(self.jobs[job])
            patch = self.idx(steps, "name: Apply local-server hardening patch")
            self.assertIn("vela-neutralino/runtime-patch/server_auth.py \"$RUNNER_TEMP/nl\"", steps[patch], job)
            self.assertLess(patch, self.idx(steps, build), job)
            self.assertNotIn("continue-on-error", self.jobs[job], job)
        self.assertIn("x64 arm64 universal", self.jobs["mac-runtime"])
        linux = self.jobs["linux-runtime"]
        self.assertIn("image: ubuntu:20.04", linux)
        self.assertRegex(linux, r"- arch: x64\n\s+runner: ubuntu-latest\n")
        self.assertRegex(linux, r"- arch: arm64\n\s+runner: ubuntu-24\.04-arm\n")
        # The build script itself refuses an unpatched tree and an unpatched binary.
        src = read("vela-neutralino", "runtime-patch", "build_unix_runtime.py")
        self.assertIn("source does not carry the local-server hardening patch", src)
        self.assertIn("if PATCH_PROOF not in data:", src)
        # Dockerfile: both runtime stages apply the patch before they build.
        self.assertLess(self.df.index("python3 ../runtime-patch/server_auth.py ."), self.df.index("build_win_runtime.py . /home/build/xwin"))
        self.assertLess(self.df.index("python3 vela-neutralino/runtime-patch/server_auth.py nl"),
                        self.df.index("build_unix_runtime.py nl /home/build/out"))

    def test_build_job_order(self):
        build = self.jobs["build"]
        steps = self.steps(build)
        verify = self.idx(steps, "python3 vela-neutralino/scripts/verify-runtime.py")
        swap = self.idx(steps, "name: Swap in patched Linux and macOS runtimes")
        gk = self.idx(steps, "name: Build agent gatekeeper (test + cross-compile)")
        pin = self.idx(steps, "name: Pin gatekeeper hashes into the config")
        neu = self.idx(steps, "./node_modules/.bin/neu build --release --embed-resources")
        self.assertLess(verify, swap)
        self.assertLess(swap, neu)
        self.assertLess(gk, pin)
        self.assertLess(pin, neu)
        self.assertIn('swap-patched-runtime.py "$RUNNER_TEMP/unix-runtime" vela-neutralino/bin\n', steps[swap])
        self.assertNotIn("--only", steps[swap], "CI must require every Linux and macOS target")
        self.assertIn('pin-extension-hash.py "$GITHUB_WORKSPACE/gatekeepers" vela-neutralino/neutralino.config.json', steps[pin])
        for st in (steps[swap], steps[pin]):
            self.assertNotIn("continue-on-error", st)
            self.assertNotIn("|| true", st)

    def test_dockerfile_order(self):
        df = self.df
        verify = df.index("python3 scripts/verify-runtime.py")
        swap = df.index("swap-patched-runtime.py /patched-unix vela-neutralino/bin --only")
        pin = df.index("pin-extension-hash.py /gatekeepers vela-neutralino/neutralino.config.json")
        neu = df.index("neu build --release --embed-resources")
        self.assertLess(verify, swap)
        self.assertLess(swap, neu)
        self.assertLess(df.index("COPY --from=gobuild /out /gatekeepers"), pin)
        self.assertLess(pin, neu)
        # A target with no patched runtime is not packaged.
        self.assertIn('if [ ! -f "$bin" ]; then echo "skip $os', df)


class CiPatchedWinRuntime(unittest.TestCase):
    """CI (no Docker) ships the same patched 6.4.0 Windows runtime as the
    Dockerfile: job win-runtime builds it natively with MSVC from the same
    pinned source + patch, and the build job swaps it in only after the
    upstream pins pass and only if its SHA256 matches."""

    def setUp(self):
        # Stdlib-only parse (no PyYAML in CI): split jobs at 2-space keys under
        # `jobs:`, and steps at 6-space "- " items.
        self.wf_text = read(".github", "workflows", "_build-desktop.yml")
        body = self.wf_text.split("\njobs:\n", 1)[1]
        parts = re.split(r"^  ([A-Za-z0-9_-]+):\n", body, flags=re.M)
        self.jobs = dict(zip(parts[1::2], parts[2::2]))
        self.win = self.jobs["win-runtime"]
        self.build = self.jobs["build"]

    @staticmethod
    def steps(job):
        return job.split("\n    steps:\n", 1)[1].split("\n      - ")

    def step_index(self, steps, needle):
        hits = [i for i, st in enumerate(steps) if needle in st]
        self.assertEqual(len(hits), 1, f"step {needle!r} must appear exactly once")
        return hits[0]

    def test_source_pin_matches_dockerfile(self):
        df = re.search(r"ARG NL_COMMIT=([0-9a-f]{40})\n", read("vela-neutralino", "Dockerfile")).group(1)
        self.assertRegex(self.win, r"\n      NL_COMMIT: " + df + r"\n")
        steps = self.steps(self.win)
        run = steps[self.step_index(steps, "name: Fetch pinned Neutralino source")]
        self.assertIn('git fetch -q --depth 1 origin "$NL_COMMIT"', run)
        self.assertIn('test "$(git rev-parse HEAD)" = "$NL_COMMIT"', run)
        # The runner sets core.autocrlf=true; CRLF would make the patch refuse.
        self.assertLess(run.index("core.autocrlf false"), run.index("git fetch"))

    def test_patch_then_msvc_build(self):
        steps = self.steps(self.win)
        fetch = self.step_index(steps, "name: Fetch pinned Neutralino source")
        patch = self.step_index(steps, "runtime-patch/focus_on_activate.py")
        build = self.step_index(steps, "runtime-patch/build_win_runtime.py")
        upload = self.step_index(steps, "actions/upload-artifact@")
        self.assertLess(fetch, patch)
        self.assertLess(patch, build)
        self.assertLess(build, upload)
        run = steps[build]
        self.assertIn("id: build", run)
        self.assertIn("--msvc", run)
        self.assertIn("$ErrorActionPreference = 'Stop'", run)
        self.assertIn("$PSNativeCommandUseErrorActionPreference = $true", run)
        self.assertIn("['cli']['binaryVersion']", run)
        self.assertIn('PYTHONUTF8: "1"', self.win)
        self.assertIn("runs-on: windows-2022", self.win)
        self.assertIn("sha256: ${{ steps.build.outputs.sha256 }}", self.win)

    def test_swap_after_pin_check_and_before_build(self):
        self.assertIn("\n    needs: [win-runtime, linux-runtime, mac-runtime]\n", self.build)
        steps = self.steps(self.build)
        verify = self.step_index(steps, "python3 vela-neutralino/scripts/verify-runtime.py")
        dl = self.step_index(steps, "name: ${{ inputs.artifact_name }}-win-runtime")
        swap = self.step_index(steps, "name: Swap in patched Windows runtime")
        neu_build = self.step_index(steps, "./node_modules/.bin/neu build --release --embed-resources")
        self.assertLess(verify, dl)
        self.assertLess(dl, swap)
        self.assertLess(swap, neu_build)
        run = steps[swap]
        self.assertIn("EXPECT_SHA256: ${{ needs.win-runtime.outputs.sha256 }}", run)
        checks = ["set -euo pipefail", "grep -Eqx '[0-9a-f]{64}'", "sha256sum -c -",
                  'test "$(head -c 2 "$f")" = "MZ"', 'test -f "$dest"']
        for c in checks:
            self.assertIn(c, run)
            self.assertLess(run.index(c), run.index('cp "$f" "$dest"'), f"{c} must run before the copy")

    def test_bundle_static_check_runs_on_the_built_binary_before_packaging(self):
        steps = self.steps(self.build)
        neu_build = self.step_index(steps, "./node_modules/.bin/neu build --release --embed-resources")
        check = self.step_index(steps, "name: Check bundled static server")
        package = self.step_index(steps, "name: Package per-OS ZIPs")
        self.assertLess(neu_build, check)
        self.assertLess(check, package)
        run = steps[check]
        self.assertIn("run: python3 vela-neutralino/scripts/check-bundle-static.py "
                      "vela-neutralino/dist/vela/vela-linux_x64\n", run)
        # The step must be able to fail the build.
        self.assertNotIn("continue-on-error", run)
        self.assertNotIn("|| true", run)
        src = read("vela-neutralino", "scripts", "check-bundle-static.py")
        self.assertIn("status != 404 or size != 0", src)
        self.assertIn("return 1", src)

    def test_least_privilege_and_pinned_actions(self):
        self.assertIn("\npermissions:\n  contents: read\n\njobs:\n", self.wf_text)
        for name, job in self.jobs.items():
            self.assertNotIn("\n    permissions:", job, name)
        for ref in re.findall(r"uses: (\S+)", self.wf_text):
            self.assertRegex(ref, r"@[0-9a-f]{40}$")
        # The Windows job downloads nothing from Microsoft (no xwin, no license step).
        for bad in ("xwin", "XWIN_ACCEPT_LICENSE", "visualstudio.microsoft.com", "curl ", "Invoke-WebRequest"):
            self.assertNotIn(bad, self.win)

    def test_msvc_mode_end_to_end_with_fake_toolchain(self):
        """Run build_win_runtime.py --msvc against a tiny source tree with stub
        cl.exe / link.exe, and check it fails closed without vcvars."""
        import shutil
        import stat
        import subprocess
        import sys
        import tempfile
        tmp = tempfile.mkdtemp()
        self.addCleanup(shutil.rmtree, tmp)
        src = os.path.join(tmp, "nl")
        os.makedirs(os.path.join(src, "sub"))
        for rel in ("a.cpp", "sub/b.cpp", "r.res"):
            open(os.path.join(src, rel), "w").close()
        cfg = {"std": "c++17", "version": "6.4.0",
               "source": {"*": ["a.cpp", "sub/*.cpp"], "windows": ["r.res"]},
               "include": {"*": ["."]},
               "options": {"windows": ["/EHsc", "/Fobin/", "/link x/W.lib gdi32.lib"]},
               "definitions": {"*": ['NEU_VERSION=\\\"${BZ_VERSION}\\\"']}}
        with open(os.path.join(src, "buildzri.config.json"), "w") as f:
            json.dump(cfg, f)
        git = ["git", "-c", "user.email=t@t", "-c", "user.name=t"]
        subprocess.run(git + ["init", "-q"], cwd=src, check=True)
        subprocess.run(git + ["add", "-A"], cwd=src, check=True)
        subprocess.run(git + ["commit", "-qm", "x"], cwd=src, check=True)
        bindir = os.path.join(tmp, "bin")
        os.makedirs(bindir)
        log = os.path.join(tmp, "log")
        stub = ("#!/usr/bin/env python3\nimport sys\n"
                "open(%r, 'a').write(__file__.rsplit('/', 1)[1] + ' ' + ' '.join(sys.argv[1:]) + '\\n')\n"
                "for a in sys.argv[1:]:\n"
                "    if a.startswith('/Fo'): open(a[3:], 'w').close()\n"
                "    if a.startswith('/OUT:'): open(a[5:], 'wb').write(b'MZ')\n") % log
        for name in ("cl.exe", "link.exe"):
            path = os.path.join(bindir, name)
            with open(path, "w") as f:
                f.write(stub)
            os.chmod(path, os.stat(path).st_mode | stat.S_IEXEC)
        script = os.path.join(NEU, "runtime-patch", "build_win_runtime.py")
        out = os.path.join(tmp, "out", "neutralino-win_x64.exe")
        env = {**os.environ, "PATH": bindir + os.pathsep + os.environ["PATH"],
               "NL_EXPECT_VERSION": "6.4.0", "PYTHONUTF8": "1"}
        env.pop("INCLUDE", None)
        env.pop("LIB", None)
        r = subprocess.run([sys.executable, script, src, "--msvc", out], env=env,
                           capture_output=True, text=True)
        self.assertNotEqual(r.returncode, 0, "must refuse without the vcvars environment")
        self.assertIn("vcvars64.bat", r.stderr)
        self.assertFalse(os.path.exists(log))
        env.update(INCLUDE="x", LIB="y")
        r = subprocess.run([sys.executable, script, src, "--msvc", out], env=env,
                           capture_output=True, text=True)
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        with open(log) as f:
            lines = f.read().splitlines()
        cl = [l for l in lines if l.startswith("cl.exe ")]
        link = [l for l in lines if l.startswith("link.exe ")]
        self.assertEqual(len(cl), 2)
        self.assertEqual(len(link), 1)
        for l in cl:
            self.assertIn("/std:c++17 /MT /c /w /EHsc", l)
            self.assertIn('/DNEU_VERSION="6.4.0"', l)
            self.assertNotIn("/Fobin/", l)
        self.assertTrue(any("sub__b_cpp.obj" in l for l in cl))
        self.assertIn("/MACHINE:X64", link[0])
        self.assertIn("r.res", link[0])
        self.assertIn(os.path.join(src, "x/W.lib"), link[0])
        self.assertTrue(link[0].endswith("gdi32.lib"))
        # A wrong source version is refused before anything compiles.
        os.remove(log)
        env["NL_EXPECT_VERSION"] = "6.5.0"
        r = subprocess.run([sys.executable, script, src, "--msvc", out], env=env,
                           capture_output=True, text=True)
        self.assertNotEqual(r.returncode, 0)
        self.assertFalse(os.path.exists(log))


class XwinManifestPin(unittest.TestCase):
    def setUp(self):
        import importlib.util
        spec = importlib.util.spec_from_file_location(
            "xwin_manifest", os.path.join(NEU, "runtime-patch", "xwin_manifest.py"))
        self.mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.mod)

    def channel(self, **payload):
        p = {"url": "https://download.visualstudio.microsoft.com/download/pr/x/VisualStudio.vsman",
             "sha256": "a" * 64, **payload}
        return {"channelItems": [{"type": "Bootstrapper"}, {"type": "Manifest", "payloads": [p]}]}

    def test_returns_url_and_cache_key(self):
        url, sha = self.mod.vsman_payload(self.channel())
        self.assertTrue(url.endswith("/VisualStudio.vsman"))
        self.assertEqual(sha, "a" * 64)

    def test_refuses_unexpected_manifest(self):
        for bad in (self.channel(url="https://evil.example/VisualStudio.vsman"),
                    self.channel(url="https://download.visualstudio.microsoft.com/a b"),
                    self.channel(sha256="../../x"),
                    {"channelItems": []}):
            with self.assertRaises(ValueError):
                self.mod.vsman_payload(bad)


class WebviewNeverSpawns(unittest.TestCase):
    def test_no_spawn_in_bridge_or_boot(self):
        # Guard against an actual call (a "(" follows), not comment mentions of
        # the API name explaining why it is avoided.
        for rel in ("resources/js/agents-bridge.js", "resources/js/nl-boot.js"):
            src = read("vela-neutralino", *rel.split("/"))
            self.assertNotIn("spawnProcess(", src, f"{rel} must not call spawnProcess")
            self.assertNotIn("updateSpawnedProcess(", src, f"{rel} must not call updateSpawnedProcess")


class GatekeeperInvariants(unittest.TestCase):
    def setUp(self):
        self.go = read("vela-neutralino", "extensions", "agent", "main.go")

    def test_binary_allowlist_is_exactly_two(self):
        bins = re.findall(r'Bin:\s*"([^"]+)"', self.go)
        self.assertEqual(sorted(bins), ["claude", "copilot"])

    def test_no_shell_invocation(self):
        # os/exec with an argv array — never a shell. Guard against /bin/sh -c.
        self.assertIn("exec.CommandContext", self.go)
        self.assertNotIn('"-c"', self.go)
        self.assertNotIn("/bin/sh", self.go)
        self.assertNotIn("cmd.exe", self.go)

    def test_all_tools_disabled(self):
        # Check the quoted argument literals (real args), not comment mentions.
        # claude: positive allowlist of NOTHING + no MCP + no settings sources.
        self.assertIn('"--tools", ""', self.go)
        self.assertIn('"--strict-mcp-config"', self.go)
        self.assertIn('"--setting-sources", ""', self.go)
        self.assertIn('"--deny-tool"', self.go)         # copilot
        self.assertNotIn('"--allow-all-tools"', self.go)
        self.assertNotIn('"--allow-tool"', self.go)
        # With no tools there is nothing to permit — the dangerous bypass must be
        # gone from the launch args entirely.
        self.assertNotIn('"--dangerously-skip-permissions"', self.go)

    def test_token_auth_present(self):
        self.assertIn("x-vela-token", self.go)
        self.assertIn("subtle.ConstantTimeCompare", self.go)

    def test_binds_loopback_only(self):
        self.assertIn('"127.0.0.1:0"', self.go)

    def test_agent_binary_resolved_to_absolute_path(self):
        # exec.LookPath trusts PATH; a shim planted earlier in PATH (or in a
        # world-writable dir) would otherwise run with --dangerously-skip-
        # permissions. The name must resolve to a verified absolute path, and
        # the child must be launched by that path — not the bare name.
        self.assertIn("resolveAgentBin(", self.go)
        self.assertIn("filepath.IsAbs", self.go)
        self.assertIn("checkBinaryTrusted(", self.go)
        self.assertIn("exec.CommandContext(ctx, binPath", self.go)

    def test_cors_is_origin_pinned_not_wildcard(self):
        # CORS must be pinned to this window's loopback origin, never a wildcard,
        # so a leaked token cannot be replayed from a browser page on another
        # origin. Dropping the origin gate re-opens that replay path.
        self.assertIn("allowedOrigin(", self.go)
        self.assertNotIn('"Access-Control-Allow-Origin", "*"', self.go)

    def test_self_terminates_on_parent_exit(self):
        # Neutralino never kills extension processes (upstream #1299) — the
        # gatekeeper must self-terminate or it orphans. Two independent signals
        # must remain: stdin EOF (primary, immune to ephemeral-port reuse) and
        # the loopback port watch (fallback). Dropping either re-opens the
        # orphan-process leak.
        self.assertIn("close(stdinClosed)", self.go)   # stdin EOF closes the channel
        self.assertIn("<-stdinClosed", self.go)        # a watcher waits on it
        self.assertIn("portOpen(", self.go)            # port-watch fallback retained
        # Windows-primary: block on the app process HANDLE. Neutralino spawns the
        # extension via a cmd.exe wrapper that inherits the app's server socket
        # (defeating the port watch) and blocks on the agent (defeating the ppid
        # poll) — only the app process's death is a true "window closed" signal.
        self.assertIn("watchParentExit(dir)", self.go)

    def test_early_stdin_close_is_ignored(self):
        # A platform that closes stdin almost immediately after handing off the
        # handshake (rather than holding it open for the app's lifetime) must
        # not be mistaken for "parent exited" — that would self-terminate the
        # gatekeeper at launch. The grace window must stay in place.
        self.assertIn("5*time.Second", self.go)
        self.assertIn("stdin closed early", self.go)

    def test_handshake_files_keyed_by_nlport_suffix(self):
        # Each Vela window's gatekeeper must key its port/token files by the
        # window's Neutralino port, so two windows never collide on one
        # handshake file.
        self.assertIn('"agent-ext"+suffix+".port"', self.go)
        self.assertIn('"agent-ext"+suffix+".token"', self.go)

    def test_reaps_child_process_tree_on_shutdown(self):
        # claude/copilot spawn their own node subtree; os/exec's ctx-cancel kills
        # only the direct child, so the rest would orphan when the window closes.
        # Each spawn is bound to a tree, and the shutdown path reaps live trees
        # before exiting. Dropping either re-opens the orphan-process leak.
        self.assertIn("newChildTree(", self.go)  # every spawn is tree-scoped
        self.assertIn("trackTree(", self.go)     # live trees are registered
        self.assertIn("reapChildren()", self.go) # shutdown tears them down


class ProcTreeReaperInvariants(unittest.TestCase):
    """The spawned agent's whole process tree must die with the gatekeeper.

    os/exec kills only the direct child; claude/copilot launch a node subtree
    that would otherwise orphan when the desktop window closes. Windows binds
    the tree to a Job Object (kill-on-close); Unix puts each agent in its own
    process group and SIGKILLs the group.
    """

    def test_windows_uses_kill_on_close_job_object(self):
        go = read("vela-neutralino", "extensions", "agent", "procwatch_windows.go")
        self.assertIn("AssignProcessToJobObject", go)
        self.assertIn("KILL_ON_JOB_CLOSE", go)
        self.assertIn("TerminateJobObject", go)
        # Handle-based parent watch — immune to PID reuse (unlike the ppid poll).
        self.assertIn("WaitForSingleObject", go)

    def test_windows_watches_app_ancestor_not_shell(self):
        # Neutralino launches the extension through a cmd.exe wrapper, so the
        # immediate parent is an immortal shell. The watch must walk PAST the
        # shell to the real app process, or it never fires and the gatekeeper
        # orphans. Lock the shell-skipping resolver in place.
        go = read("vela-neutralino", "extensions", "agent", "procwatch_windows.go")
        self.assertIn("resolveAppAncestor", go)
        self.assertIn("shellWrappers", go)
        self.assertIn('"cmd.exe"', go)  # the wrapper that must be skipped

    def test_unix_kills_the_process_group(self):
        go = read("vela-neutralino", "extensions", "agent", "procwatch_unix.go")
        self.assertIn("Setpgid", go)
        self.assertIn("Kill(-", go)  # negative pid == signal the whole group

    def test_unix_rejects_world_writable_agent_binary(self):
        # The absolute-path resolver refuses a binary in a world-writable file or
        # (non-sticky) dir, where a local account could swap in a shim. The
        # world-writable bit + sticky exception must stay in the check.
        go = read("vela-neutralino", "extensions", "agent", "procwatch_unix.go")
        self.assertIn("checkBinaryTrusted", go)
        self.assertIn("0o002", go)          # world-writable bit is the trigger
        self.assertIn("ModeSticky", go)     # sticky dirs (e.g. /tmp) are exempt

    def test_windows_binary_trust_check_present(self):
        go = read("vela-neutralino", "extensions", "agent", "procwatch_windows.go")
        self.assertIn("checkBinaryTrusted", go)  # no-op, but must exist to build


class AgentsBridgeInvariants(unittest.TestCase):
    def setUp(self):
        self.js = read("vela-neutralino", "resources", "js", "agents-bridge.js")

    def test_handshake_prefers_window_nlport_suffix(self):
        # Must prefer the NL_PORT-keyed handshake file over the legacy
        # unsuffixed name, matching the gatekeeper's own keying (main.go).
        self.assertIn("window.NL_PORT", self.js)
        self.assertIn("suffixes.push", self.js)

    def test_401_resets_cached_handshake(self):
        # A stale/rotated token must not be cached forever — 401 must clear it
        # so the next call re-reads the handshake files.
        self.assertIn("handshake = null", self.js)

    def test_send_routes_through_active_provider_only(self):
        # send() must refuse to call the extension with no provider selected,
        # rather than defaulting to some provider id.
        self.assertIn('throw new Error("No AI provider selected")', self.js)


class TrustGateInvariants(unittest.TestCase):
    """The desktop AI confirm must fire once per app launch — always."""

    def setUp(self):
        self.js = read("vela-neutralino", "resources", "js", "trust.js")

    def test_confirms_once_per_session(self):
        # A single in-memory flag gates the whole session: prompt once, then
        # AI stays enabled until the app restarts.
        self.assertIn("sessionConfirmed", self.js)
        self.assertIn('if (sessionConfirmed) return "allow"', self.js)

    def test_persisted_trust_does_not_bypass_prompt(self):
        # A persisted trust.json entry must NOT silently enable AI without a
        # prompt — the user asked to confirm AI use once per session always.
        # Guard against the old bypass (set the session flag + allow inline on
        # a persisted-deck hit) ever returning.
        self.assertNotIn('{ sessionConfirmed = true; return "allow"; }', self.js)

    def test_multi_provider_picker_wired(self):
        # When more than one agent is installed, the modal must let the user
        # pick before enabling — wired back to the shared provider switcher.
        self.assertIn("vela-agent-pick", self.js)
        self.assertIn("window.__velaSelectProvider", self.js)


class AIAvailabilityEventContractInvariants(unittest.TestCase):
    """The 'vela-agent-update' event name must match on both ends of the
    boot-time wiring, or the monolith's AI-gated buttons silently never
    refresh from their initial (disabled) state."""

    def test_event_name_matches_across_boot_and_monolith(self):
        boot_js = read("vela-neutralino", "resources", "js", "nl-boot.js")
        imports_jsx = read("src", "parts", "part-imports.jsx")
        self.assertIn('dispatchEvent(new Event("vela-agent-update"))', boot_js)
        self.assertIn('"vela-agent-update"', imports_jsx)
        self.assertIn("useAIAvailable", imports_jsx)


class FullscreenBridgeEscapeInvariants(unittest.TestCase):
    """Vela owns Escape in Present mode (zoom / gallery / presenter view /
    dialog close first). A bridge-level Escape listener runs before Vela and
    always leaves OS fullscreen, so Present exits on every Esc."""

    def test_bridge_does_not_handle_escape(self):
        boot_js = read("vela-neutralino", "resources", "js", "nl-boot.js")
        start = boot_js.index("function installFullscreenBridge")
        end = boot_js.index("\n}\n", start)
        self.assertNotRegex(boot_js[start:end], r'e\.key\s*===\s*["\']Escape["\']')

    def test_vela_exits_present_on_escape(self):
        panel = read("src", "parts", "part-slidepanel.jsx")
        # Open modals are tracked in an app-owned registry (not a page-wide
        # attribute query that deck-supplied markup could satisfy).
        self.assertRegex(panel, r'e\.key === "Escape" && fullscreen && VELA_OPEN_CHROME\.modals\.size === 0')
        self.assertNotIn('querySelector("[data-vela-modal]")', panel)
        modals = read("src", "parts", "part-app-modals.jsx")
        self.assertIn("VELA_OPEN_CHROME.modals.add(", modals)
        self.assertIn("VELA_OPEN_CHROME.modals.delete(", modals)


class FsGuardHardeningInvariants(unittest.TestCase):
    """Source locks for the filesystem-guard hardening. The behavioral suite
    (tests/test_fs_guard.cjs) executes the real module; these assert the guard
    is wired the hardened way so the desktop file-access caps cannot regress by
    editing the source out."""

    def setUp(self):
        self.js = read("vela-neutralino", "resources", "js", "fs-guard.js")

    def test_capability_is_frozen(self):
        # The exported guard must be frozen so same-realm script cannot swap out
        # allow()/install() to neutralize the guard.
        self.assertIn("Object.freeze(fsGuard)", self.js)

    def test_allow_refuses_volume_shallow_and_system_roots(self):
        # allow() must reject a whole-volume root, a shallow single-segment POSIX
        # root, AND a nested OS-critical system subtree before pushing to the
        # allowlist.
        self.assertIn("isVolumeRoot(n) || isShallowRoot(n) || isSystemRoot(n)", self.js)
        self.assertIn("function isShallowRoot", self.js)
        self.assertIn("function isSystemRoot", self.js)
        # Home roots must NOT be denylisted (a legitimate ~/.vela lives there).
        for home in ("/home", "/Users", "/root"):
            self.assertNotIn(f'"{home}"', self.js.split("SYSTEM_ROOTS")[1].split("]")[0])

    def test_traversal_segment_still_rejected(self):
        # Defense-in-depth traversal guard must remain in underRoot().
        self.assertIn('n.split("/").includes("..")', self.js)


_JS_REGEX_BEFORE = set("(,=:[!&|?{};+-*%<>~^")
_JS_REGEX_WORDS = {"return", "typeof", "case", "in", "of", "void", "delete", "new", "throw", "yield", "await", "else"}


def strip_js_comments(src):
    """Remove block and line comments. A small scanner: it skips strings,
    template literals and regex literals, so a "//" or "/*" inside them is
    kept, and the code after such a string is kept too. Limits (enough for our
    shell files, see test_strip_js_comments_keeps_code_after_a_string_with_slashes):
    a "${...}" in a template literal is not parsed, and a "/" is taken as a
    regex start only after an operator, a bracket or a keyword."""
    out = []
    i, n = 0, len(src)
    prev, word = "", ""  # last code character and last word, for the regex rule
    while i < n:
        c = src[i]
        if c in "'\"`":
            j = i + 1
            while j < n and src[j] != c and (c == "`" or src[j] != "\n"):
                j += 2 if src[j] == "\\" else 1
            out.append(src[i:j + 1])
            i, prev, word = j + 1, c, ""
            continue
        if src.startswith("//", i):
            j = src.find("\n", i)
            i = n if j < 0 else j
            out.append(" ")
            continue
        if src.startswith("/*", i):
            j = src.find("*/", i + 2)
            i = n if j < 0 else j + 2
            out.append(" ")
            continue
        if c == "/" and (prev == "" or prev in _JS_REGEX_BEFORE or word in _JS_REGEX_WORDS):
            j, in_class = i + 1, False
            while j < n and src[j] != "\n" and (in_class or src[j] != "/"):
                if src[j] == "\\":
                    j += 1
                elif src[j] == "[":
                    in_class = True
                elif src[j] == "]":
                    in_class = False
                j += 1
            if j < n and src[j] == "/":
                out.append(src[i:j + 1])
                i, prev, word = j + 1, "/", ""
                continue
        if c.isalnum() or c in "_$":
            j = i
            while j < n and (src[j].isalnum() or src[j] in "_$"):
                j += 1
            word = src[i:j]
            out.append(word)
            i, prev = j, "a"
            continue
        out.append(c)
        if not c.isspace():
            prev, word = c, ""
        i += 1
    return "".join(out)


class ReconnectRecoverySourcePins(unittest.TestCase):
    """Source-level pins for the sleep/hibernate recovery change (nl-socket.js,
    sync-conflict.js, deck-io.js). The behaviour is tested in
    tests/test_nl_reconnect.cjs and tests/test_sync_conflict.cjs. These pins fail
    when a change widens the native surface by accident: a new native method, a
    looser CSP, a mode other than "window" or a reusable token, a new
    filesystem.readFile call site (also through an alias, a bracket access or a
    destructured name), an HTML sink in a shell script, a console or native call
    in nl-socket.js, a debug.log call of ours, or a resync wait that is shorter
    than the app save debounce. Comments are removed before each search."""

    JS = os.path.join(NEU, "resources", "js")

    # The exact allowlist at the time of the change. A new entry must be a
    # deliberate change that updates this list and SECURITY.md.
    EXPECTED_ALLOW_LIST = [
            "app.exit",
            "window.focus",
            "window.setTitle",
            "window.setFullScreen",
            "window.exitFullScreen",
            "window.maximize",
            "window.unmaximize",
            "window.isMaximized",
            "os.showFolderDialog",
            "os.getEnv",
            "filesystem.readFile",
            "filesystem.writeFile",
            "filesystem.readDirectory",
            "filesystem.createDirectory",
            "filesystem.getStats",
            "filesystem.createWatcher",
            "filesystem.removeWatcher",
            "filesystem.remove",
            "filesystem.move",
            "storage.getKeys",
            "storage.getData",
            "storage.setData",
            "events.on",
            "events.off",
            "extensions.getStats",
            "debug.log"
    ]

    EXPECTED_CSP = "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' ws://localhost:* wss://localhost:* http://localhost:* https://localhost:* https://raw.githubusercontent.com/agentiapt/vela-slides/main/vela-neutralino/update-manifest.json; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"

    def js(self, name):
        return read("vela-neutralino", "resources", "js", name)

    def test_native_allow_list_is_unchanged(self):
        cfg = json.loads(read("vela-neutralino", "neutralino.config.json"))
        self.assertEqual(cfg["nativeAllowList"], self.EXPECTED_ALLOW_LIST)

    def test_csp_is_unchanged(self):
        html = read("vela-neutralino", "resources", "index.html")
        m = re.search(r'http-equiv="Content-Security-Policy"\s+content="([^"]*)"', html)
        self.assertIsNotNone(m, "CSP meta tag not found")
        self.assertEqual(m.group(1), self.EXPECTED_CSP)

    def test_window_mode_and_one_time_token(self):
        cfg = json.loads(read("vela-neutralino", "neutralino.config.json"))
        self.assertEqual(cfg.get("defaultMode"), "window")
        self.assertEqual(cfg.get("tokenSecurity"), "one-time")

    # Every shell script of ours (the pinned client library neutralino.js is
    # excluded). An explicit list: a glob that finds nothing (a moved folder)
    # would make every loop below pass without a check.
    EXPECTED_SHELL_JS = [
        "agents-bridge.js", "config-store.js", "deck-io.js", "deck-warning.js",
        "fs-guard.js", "nl-boot.js", "nl-socket.js", "script-escape.js",
        "storage-shim.js", "sync-conflict.js", "trust.js", "update-check.js",
        "window-glue.js",
    ]

    def test_shell_js_file_set_is_the_expected_list(self):
        found = sorted(
            os.path.basename(p) for p in glob.glob(os.path.join(self.JS, "*.js"))
            if os.path.basename(p) != "neutralino.js")
        self.assertEqual(found, sorted(self.EXPECTED_SHELL_JS))

    def shell_sources(self):
        out = {}
        for name in self.EXPECTED_SHELL_JS:
            with open(os.path.join(self.JS, name), encoding="utf-8") as f:
                out[name] = strip_js_comments(f.read())
        self.assertEqual(len(out), len(self.EXPECTED_SHELL_JS))
        return out

    def test_strip_js_comments_keeps_code_after_a_string_with_slashes(self):
        src = ('const a = "x // y"; readFile(a); // gone\n'
               "const u = 'http://h/p'; const r = /[\"']\\/\\//g; keep2();\n"
               "const t = `a // b`; keep3(); /* gone2 */ keep4();\n"
               "const q = 4 / 2; keep5(); // gone3\n")
        out = strip_js_comments(src)
        for kept in ("readFile(a);", '"x // y"', "'http://h/p'", "keep2();", "`a // b`",
                     "keep3();", "keep4();", "4 / 2", "keep5();"):
            self.assertIn(kept, out)
        for gone in ("gone", "gone2", "gone3"):
            self.assertNotIn(gone, out)

    # The read sites at the time of the change. deck-io.js reads every deck
    # through readDeckText (one place to audit); fs-guard.js names the methods
    # it guards. A new site must be a deliberate change that updates this map.
    EXPECTED_READ_TOKENS = {
        "agents-bridge.js": 2,
        "config-store.js": 1,
        "deck-io.js": 1,
        "fs-guard.js": 2,
        "trust.js": 1,
    }

    def test_read_file_sites_across_shell_js(self):
        # Count the bare names, so a call through an alias (fsx.readFile), a
        # bracket access (fs["readFile"]) or a destructured name ({ readFile })
        # also counts.
        got = {}
        for name, src in self.shell_sources().items():
            n = len(re.findall(r"\bread(?:Binary)?File\b", src))
            if n:
                got[name] = n
        self.assertEqual(got, self.EXPECTED_READ_TOKENS)
        dm = re.findall(r"Neutralino\.filesystem\.readFile\(", self.shell_sources()["deck-io.js"])
        self.assertEqual(len(dm), 1, "deck-io.js must call readFile in exactly one place")

    def test_filesystem_is_not_aliased_outside_fs_guard(self):
        # A reference to the filesystem namespace that is not a direct method
        # call (an alias, a bracket access, a destructuring) can hide a read
        # from the pin above. Only fs-guard.js wraps the namespace.
        alias = re.compile(
            r"\bfilesystem\b(?!\s*\.\s*[A-Za-z_$][\w$]*\s*\()"
            r"|\bNeutralino\s*\[|\[\s*[\"'`]filesystem[\"'`]\s*\]")
        for name, src in self.shell_sources().items():
            hits = alias.findall(src)
            if name == "fs-guard.js":
                self.assertEqual(len(hits), 2, "fs-guard.js filesystem references changed")
            else:
                self.assertEqual(hits, [], f"{name} references Neutralino.filesystem other than by a direct call")

    def test_shell_js_has_no_html_sink(self):
        sinks = re.compile(
            r"\binnerHTML\b|\bouterHTML\b|\binsertAdjacentHTML\b|\bdocument\s*\.\s*write(?:ln)?\b"
            r"|\bcreateContextualFragment\b|\bDOMParser\b|\bsrcdoc\b|\bsetHTMLUnsafe\b"
            r"|\bparseHTMLUnsafe\b|\bsetHTML\b|\bouterText\s*=|\bjavascript:")
        for name, src in self.shell_sources().items():
            m = sinks.search(src)
            self.assertIsNone(m, f"{name} uses an HTML sink: {m.group(0) if m else ''}")

    def test_nl_socket_has_no_console_and_no_native_call(self):
        # The connect URL holds the token: the module has no console call at all,
        # and it makes no native call (it only owns the socket).
        # Comments are removed first: the header comment names Neutralino.init().
        src = strip_js_comments(self.js("nl-socket.js"))
        self.assertNotIn("console.", src)
        self.assertNotIn("Neutralino.", src)

    def test_debug_log_call_sites_are_unchanged(self):
        # debug.log is in the allowlist for the client library only. No file of
        # ours may call it (the pinned client file is excluded).
        total = 0
        for name in self.EXPECTED_SHELL_JS:
            with open(os.path.join(self.JS, name), encoding="utf-8") as f:
                total += len(re.findall(r"\bdebug\.log\s*\(", f.read()))
        self.assertEqual(total, 0)

    def test_resync_wait_is_longer_than_the_app_save_debounce(self):
        # resync waits so that the last edit before a drop reaches deck-io first.
        m = re.search(r"const\s+RESYNC_QUIET_MS\s*=\s*(\d+)\s*;", self.js("deck-io.js"))
        self.assertIsNotNone(m, "RESYNC_QUIET_MS not found in deck-io.js")
        app = read("src", "parts", "part-app.jsx")
        d = re.search(r"flushLocalStateRef\.current\?\.\(null\),\s*(\d+)\)", app)
        self.assertIsNotNone(d, "app save debounce not found in part-app.jsx")
        self.assertGreater(int(m.group(1)), int(d.group(1)))

    def test_heartbeat_bound_is_longer_than_the_native_call_bound(self):
        # The runtime answers native calls one at a time, so a heartbeat can
        # wait behind a slow disk call that deck-io bounds by
        # NATIVE_CALL_TIMEOUT_MS. A shorter heartbeat bound takes that wait as
        # a dead socket and drops a healthy connection.
        hb = re.search(r"const\s+HEARTBEAT_TIMEOUT_MS\s*=\s*(\d+)\s*;", self.js("nl-socket.js"))
        nc = re.search(r"const\s+NATIVE_CALL_TIMEOUT_MS\s*=\s*(\d+)\s*;", self.js("deck-io.js"))
        self.assertIsNotNone(hb, "HEARTBEAT_TIMEOUT_MS not found in nl-socket.js")
        self.assertIsNotNone(nc, "NATIVE_CALL_TIMEOUT_MS not found in deck-io.js")
        self.assertGreater(int(hb.group(1)), int(nc.group(1)))


if __name__ == "__main__":
    unittest.main(verbosity=2)
