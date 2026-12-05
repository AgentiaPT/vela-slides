#!/usr/bin/env python3
"""
Backport of the Windows keyboard-focus fix (neutralinojs issue #1491, upstream
PR #1564, first released in runtime 6.10.0) onto the Neutralino 6.4.0 source.

Why a backport and not an upgrade: runtime 6.5.0 and later trip Windows
Controlled Folder Access (they touch the user's Documents folder), so Vela
stays on 6.4.0.

The bug: on Alt+Tab, Windows gives focus to the top-level window, but the
WebView2 control is a child window, so keydown never reaches the page until a
click. JS cannot fix this (window-glue.js tries). The fix: when the window
becomes active, call ICoreWebView2Controller::MoveFocus(PROGRAMMATIC).

6.4.0 differs from upstream main: m_controller lives in edge_chromium, and the
window procedure is a captureless lambda that reaches the engine through
`w` (GWLP_USERDATA). So this script:
  1. adds edge_chromium::focus(), next to edge_chromium::resize();
  2. calls w->m_browser->focus() at the top of the WM_ACTIVATE case, only on
     activation of a window that is not minimized.
WM_ACTIVATE then ends in `return 0` (no DefWindowProc), so nothing moves the
focus back to the top-level window after the call.

Fail closed: each anchor must match exactly once, and the result must carry
exactly the expected edits; otherwise nothing is written.

Usage:  python3 focus_on_activate.py <neutralinojs-source-root>
"""
from __future__ import annotations

import re
import sys
from pathlib import Path

MARK = "VELA-FOCUS-PATCH"
REL = Path("lib") / "webview" / "webview.h"

# edge_chromium::resize is the anchor: unique, and inside the class that owns
# m_controller. The new method goes right before it, at the same indent.
RESIZE_RE = re.compile(
    r"\n([ \t]*)void[ \t]+resize\([ \t]*HWND[ \t]+wnd[ \t]*\)[ \t]*\{[ \t]*\n"
    r"[ \t]*if[ \t]*\([ \t]*m_controller[ \t]*==[ \t]*nullptr[ \t]*\)"
)
W_DECL_RE = re.compile(
    r"auto[ \t]+w[ \t]*=[ \t]*\([ \t]*win32_edge_engine[ \t]*\*[ \t]*\)[ \t]*"
    r"GetWindowLongPtr\([ \t]*hwnd[ \t]*,[ \t]*GWLP_USERDATA[ \t]*\)[ \t]*;"
)

FOCUS_METHOD = (
    "{i}// {mark}: give keyboard focus to the WebView2 child window.\n"
    "{i}void focus() {{\n"
    "{i}  if (m_controller == nullptr) {{\n"
    "{i}    return;\n"
    "{i}  }}\n"
    "{i}  m_controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);\n"
    "{i}}}\n"
)

ACTIVATE_RE = re.compile(r"\n([ \t]*)case WM_ACTIVATE:[ \t]*\n")

# Runs before the existing `if(!windowStateChange) break;`, so the focus move
# does not depend on an event handler being set. HIWORD(wp) != 0 means the
# window is minimized: do not move focus then. `w` can be null when the engine
# did not create the window itself (no GWLP_USERDATA set).
ACTIVATE_BLOCK = (
    "{i}  {{ // {mark}: Alt+Tab / taskbar activation -> focus the webview.\n"
    "{i}    if (LOWORD(wp) != WA_INACTIVE && HIWORD(wp) == 0 && w && w->m_browser) {{\n"
    "{i}      w->m_browser->focus();\n"
    "{i}    }}\n"
    "{i}  }}\n"
)


def patch(src: str) -> str:
    if MARK in src:
        raise ValueError("already patched")
    if "MoveFocus" in src:
        raise ValueError("source already calls MoveFocus; this is not the 6.4.0 file this patch is for")

    m = RESIZE_RE.findall(src)
    if len(m) != 1:
        raise ValueError(f"edge_chromium::resize anchor matched {len(m)} times, expected 1")
    src = RESIZE_RE.sub(
        lambda mo: "\n" + FOCUS_METHOD.format(i=mo.group(1), mark=MARK) + mo.group(0)[1:], src, count=1
    )

    m = ACTIVATE_RE.findall(src)
    if len(m) != 1:
        raise ValueError(f"WM_ACTIVATE anchor matched {len(m)} times, expected 1")
    src = ACTIVATE_RE.sub(
        lambda mo: mo.group(0) + ACTIVATE_BLOCK.format(i=mo.group(1), mark=MARK), src, count=1
    )

    # The window procedure must reach the engine through `w`, declared before
    # the switch. If upstream ever renames it, the patched code would not compile
    # or would bind to something else; refuse instead.
    if len(W_DECL_RE.findall(src)) != 1:
        raise ValueError("window procedure does not declare `w` from GWLP_USERDATA")
    if src.count(MARK) != 2 or src.count("MoveFocus(") != 1:
        raise ValueError("patched result does not carry exactly the expected edits")
    return src


def main(argv: list[str]) -> int:
    if len(argv) != 2:
        print("usage: focus_on_activate.py <neutralinojs-source-root>", file=sys.stderr)
        return 2
    path = Path(argv[1]) / REL
    # newline="" keeps the file's own line ends; the regexes accept \n only, so a
    # CRLF file fails the anchor checks instead of being half-patched.
    with open(path, encoding="utf-8", newline="") as f:
        src = f.read()
    try:
        out = patch(src)
    except ValueError as e:
        print(f"✗ {REL}: {e}", file=sys.stderr)
        return 1
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write(out)
    print(f"✓ patched {REL} (focus on WM_ACTIVATE)")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv))
