#!/usr/bin/env python3
# © 2025-present Rui Quintino. Vela Slides — licensed under ELv2. See LICENSE.
"""
Vela Deck Validator
Checks deck JSON for common quality issues before assembly.

Usage:
  python3 validate.py <deck.vela>
"""

import sys, json, os, re

# ── Terminal-output funnel ──────────────────────────────────────────────
# COMPLETE MEDIATION: every human-readable byte this script writes leaves
# through emit(), which applies the canonical encoder in _safe_term.py (read
# that module's header for the threat and the policy). Encoding at the SINK
# rather than at each call site is what makes the mediation total: a new print
# site cannot be added without either routing through emit() or failing the
# lint gate (tools/vela-dev/scripts/lint.py, check_terminal_sink_gate).
#
# NOT applied to file writes, and never to deck data on its way back into a
# deck — `deck extract-text` → `patch-text` is a round-trip edit that must stay
# lossless, so the encoder belongs on the display path only.
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from _safe_term import term_text  # noqa: E402

_write = print  # the only builtin-print reference; everything else uses emit()


def emit(*parts, **kwargs):
    """Write to the terminal with deck-supplied control sequences neutralized."""
    _write(*(term_text(p) if isinstance(p, str) else p for p in parts), **kwargs)

REQUIRED_SLIDE_KEYS = {"blocks", "duration"}
VALID_BLOCK_TYPES = {
    "heading", "text", "bullets", "image", "code", "grid", "callout",
    "metric", "quote", "badge", "icon", "icon-row", "flow", "table",
    "progress", "steps", "tag-group", "timeline", "svg", "spacer", "divider",
    "comparison", "funnel", "cycle", "number-row", "matrix", "checklist"
}
SIZE_TOKENS = {"xs", "sm", "md", "lg", "xl", "2xl", "3xl", "4xl"}

# Numeric slide-level layout fields: key -> (min, max, must_be_int).
# Mirrors SLIDE_NUMERIC_BOUNDS in src/parts/part-imports.jsx — the app coerces
# and clamps these at load, so flag bad values here rather than let a deck render
# with a value the author never wrote.
#   imageCols             - column count for a run of adjacent image blocks
#   gap / splitGap        - px gap between blocks / between columns
#   contentFlex/imageFlex - flex-grow ratio of the two columns
SLIDE_NUMERIC_BOUNDS = {
    "imageCols": (1, 6, True),
    "gap": (0, 200, False),
    "splitGap": (0, 200, False),
    "contentFlex": (0.1, 20, False),
    "imageFlex": (0.1, 20, False),
}


def check_slide_numerics(slide, loc, errors):
    """Type/range-check the numeric slide layout fields (see SLIDE_NUMERIC_BOUNDS)."""
    for key, (lo, hi, must_int) in SLIDE_NUMERIC_BOUNDS.items():
        if key not in slide:
            continue
        v = slide[key]
        # bool is an int subclass in Python — reject it explicitly.
        if isinstance(v, bool) or not isinstance(v, (int, float)):
            errors.append(f"{loc}: '{key}' must be a number (got {type(v).__name__})")
            continue
        if must_int and isinstance(v, float) and not v.is_integer():
            errors.append(f"{loc}: '{key}' must be a whole number (got {v})")
            continue
        if not (lo <= v <= hi):
            errors.append(f"{loc}: '{key}' out of range — must be {lo}..{hi} (got {v})")


# Solid-color-only background fields. The app renders each of these through
# cssColor() (src/parts/part-imports.jsx), a fail-closed solid-color allowlist:
# a gradient value there is dropped and the element falls back to its default
# color. Only the slide has a gradient field (`bgGradient`, via cssGradient()).
# Flag the mistake here so the author sees it before the deck renders wrong.
SOLID_BG_KEYS = ("bg", "iconBg", "headerBg")
_GRADIENT_TOKEN = re.compile(r"gradient\s*\(", re.I)


def _is_gradient(v):
    return isinstance(v, str) and bool(_GRADIENT_TOKEN.search(v))


# Nesting cap for the block-tree walk. The app drops sub-objects deeper than
# its own cap at load, so content below this depth never renders; the cap keeps
# a deeply nested deck from ending the validator with a RecursionError.
MAX_WALK_DEPTH = 64


def check_block_gradients(node, loc, errors, path="", depth=0):
    """Report a gradient in any solid-color-only bg field of a block tree."""
    if depth > MAX_WALK_DEPTH:
        errors.append(f"{loc}: block is nested deeper than {MAX_WALK_DEPTH} levels")
        return
    if isinstance(node, list):
        for i, child in enumerate(node):
            check_block_gradients(child, loc, errors, f"{path}[{i}]", depth + 1)
    elif isinstance(node, dict):
        for key, val in node.items():
            here = f"{path}.{key}" if path else key
            if key in SOLID_BG_KEYS and _is_gradient(val):
                errors.append(
                    f"{loc}: '{here}' contains a CSS gradient — this field is "
                    f"solid-color only and the gradient is dropped (default "
                    f"color shows). Use a solid color here; put slide "
                    f"gradients in the slide's 'bgGradient'")
            elif isinstance(val, (dict, list)):
                check_block_gradients(val, loc, errors, here, depth + 1)


# Optional deck-level `session` { start, end } (epoch ms). Same rule as the app's
# sanitizeSession (part-imports.jsx): integers only (no bool/float/string),
# 2000-01-01 <= start, end <= 2100-01-01, 1 min <= end - start <= 24 h. A bad
# value is a WARNING, not an error: the app drops it fail-closed on load, and an
# error would block `ship`.
SESSION_EPOCH_MIN = 946684800000
SESSION_EPOCH_MAX = 4102444800000


def _check_session(deck, warnings):
    if "session" not in deck:
        return
    v = deck["session"]
    reason = None
    if not isinstance(v, dict):
        reason = "must be an object {start, end}"
    elif type(v.get("start")) is not int or type(v.get("end")) is not int:
        reason = "start and end must be whole-number epoch milliseconds"
    elif not all(SESSION_EPOCH_MIN <= v[k] <= SESSION_EPOCH_MAX for k in ("start", "end")):
        reason = "start or end out of range (years 2000-2100)"
    elif v["end"] <= v["start"]:
        reason = "end must be after start"
    elif not (60000 <= v["end"] - v["start"] <= 86400000):
        reason = "length must be 1 min to 24 h"
    if reason:
        warnings.append(f"session ignored by the app: {reason}")


# Optional `theme` on the deck and on a slide (per-slide override). Same rule as
# the app's sanitizeTheme (part-imports.jsx): tokens are #rgb / #rrggbb hex,
# fonts are ids from a fixed list. A bad value is a WARNING (the app drops it).
THEME_TOKEN_KEYS = ("bg", "fg", "muted", "accent", "accent2", "line")
THEME_FONT_ROLES = ("display", "body", "mono")
THEME_FONT_IDS = frozenset({
    "sora", "dm-sans", "space-mono", "inter", "plus-jakarta", "space-grotesk",
    "fraunces", "jetbrains-mono", "system-sans", "serif", "system-mono",
})
THEME_PRESET_IDS = frozenset({"agentia", "editorial", "health", "pop", "light", "dark"})
_THEME_HEX = re.compile(r"^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$")


def _check_theme(theme, where, warnings):
    """Warn on theme values the app drops. Returns {token: hex} for usable tokens."""
    if not isinstance(theme, dict):
        warnings.append(f"{where}: theme ignored by the app: must be an object")
        return {}
    ok = {}
    if "id" in theme and not (isinstance(theme["id"], str) and theme["id"] in THEME_PRESET_IDS):
        warnings.append(f"{where}: theme.id ignored: use a preset ({', '.join(sorted(THEME_PRESET_IDS))})")
    tokens = theme.get("tokens", {})
    if not isinstance(tokens, dict):
        warnings.append(f"{where}: theme.tokens ignored: must be an object")
        tokens = {}
    for k, v in tokens.items():
        if k not in THEME_TOKEN_KEYS:
            warnings.append(f"{where}: theme.tokens.{k} ignored: unknown token (use {', '.join(THEME_TOKEN_KEYS)})")
        elif not (isinstance(v, str) and _THEME_HEX.match(v.strip())):
            warnings.append(f"{where}: theme.tokens.{k} ignored: must be a hex colour (#rgb or #rrggbb)")
        else:
            h = v.strip()[1:].lower()  # canonical #rrggbb, as the app stores it
            ok[k] = "#" + ("".join(c * 2 for c in h) if len(h) == 3 else h)
    fonts = theme.get("fonts", {})
    if not isinstance(fonts, dict):
        warnings.append(f"{where}: theme.fonts ignored: must be an object")
        fonts = {}
    for k, v in fonts.items():
        if k not in THEME_FONT_ROLES:
            warnings.append(f"{where}: theme.fonts.{k} ignored: unknown role (use {', '.join(THEME_FONT_ROLES)})")
        elif not (isinstance(v, str) and v in THEME_FONT_IDS):
            warnings.append(f"{where}: theme.fonts.{k} ignored: unknown font (use {', '.join(sorted(THEME_FONT_IDS))})")
    return ok


def _is_number(v):
    """A finite JSON number. bool is an int subclass in Python: reject it."""
    return (not isinstance(v, bool)) and isinstance(v, (int, float)) and v == v and v not in (float("inf"), float("-inf"))


# Report limit. The file is untrusted: a large hostile deck can give one error
# (or warning) for each of its values. The validator stops at the ERROR limit,
# so the run time and the output stay small. A stop is always an ERROR result
# (fail closed): the part of the deck that was not read is not known to be
# valid. WARNINGS never stop the validator and never change the result: the
# first MAX_REPORTED are kept and one line gives the number of the others.
MAX_REPORTED = 200

# Claude.ai artifact storage keeps the whole deck in one value. Its cap is a
# platform limit; 5 MB is the documented value (not measured). The app uses the
# same number (VELA_ARTIFACT_SAVE_MAX_BYTES in part-imports.jsx). A deck over it
# opens, but edits made in a Claude.ai artifact cannot be saved.
ARTIFACT_SAVE_MAX_BYTES = 5_000_000


def deck_size_warning(deck):
    """Return a warning string when the deck's saved size passes the Claude.ai
    artifact cap, else None. Size = compact JSON in UTF-8, as the app saves it."""
    try:
        size = len(json.dumps(deck, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
    except (TypeError, ValueError, RecursionError):
        return None
    if size <= ARTIFACT_SAVE_MAX_BYTES:
        return None
    return (f"Deck is {size / 1e6:.1f} MB, over the 5 MB Claude.ai artifact save limit: "
            f"it opens, but edits made in a Claude.ai artifact will not be saved. "
            f"Remove or shrink large images (local preview and desktop accept up to 20 MiB).")


class _ReportLimit(Exception):
    pass


class _BoundedErrors(list):
    def append(self, item):
        if len(self) >= MAX_REPORTED:
            raise _ReportLimit()
        super().append(item)


class _BoundedWarnings(list):
    """Keeps the first MAX_REPORTED warnings and counts the others."""
    hidden = 0

    def append(self, item):
        if len(self) >= MAX_REPORTED:
            self.hidden += 1
        else:
            super().append(item)


def validate(path):
    """Validate a deck file. Returns (errors, warnings, stats).

    TOTAL on any file content: a file that cannot be read as JSON, and a value
    of the wrong type, are reported as an error. It must never end the
    validator with a traceback, because the file content is untrusted.
    """
    stats = {"slides": 0, "blocks": 0, "duration": 0, "block_types": {}}
    errors = _BoundedErrors()
    warnings = _BoundedWarnings()
    try:
        result = _validate(path, errors, warnings, stats)
    except _ReportLimit:
        del errors[MAX_REPORTED - 1:]
        list.append(errors, f"Validation stopped: more than {MAX_REPORTED} errors — more are not shown")
        result = errors, warnings, stats
    if warnings.hidden:
        list.append(warnings, f"{warnings.hidden} more warnings not shown")
    return result


def _validate(path, errors, warnings, stats):
    # Each load failure is a normal error result: a file that is not there,
    # bytes that are not UTF-8 (a BOM included), text that is not JSON (an
    # empty file included), a number that Python refuses to convert, and
    # nesting that is too deep. (JSONDecodeError and UnicodeDecodeError are
    # subclasses of ValueError.)
    try:
        with open(path, 'r', encoding="utf-8") as f:
            deck = json.load(f)
    except RecursionError:
        return ["Deck JSON is nested too deep"], [], stats
    except json.JSONDecodeError as e:
        return [f"Deck file is not valid JSON (line {e.lineno}, column {e.colno}): {e.msg}"], [], stats
    except (ValueError, OSError) as e:
        return [f"Deck file could not be read as JSON ({type(e).__name__})"], [], stats

    # Auto-expand compact/turbo format to full format before validating
    if (isinstance(deck, dict) and "S" in deck) or isinstance(deck, list):
        try:
            script_dir = os.path.dirname(os.path.abspath(__file__))
            sys.path.insert(0, script_dir)
            from vela import _load_full
            deck = _load_full(path)
            # Save expanded version back so assembly works
            real_path = os.path.realpath(path)
            if real_path != os.path.abspath(path):
                emit(f"WARNING: refusing to write through symlink: {path}", file=sys.stderr)
            else:
                with open(real_path, 'w', encoding="utf-8") as f:
                    json.dump(deck, f, ensure_ascii=False)
        except ImportError as e:
            emit(f"WARNING: could not expand compact/turbo deck ({e}); "
                  f"validating the un-expanded form", file=sys.stderr)
        except (TypeError, ValueError, KeyError, IndexError, AttributeError, RecursionError) as e:
            return [f"Could not expand compact/turbo deck ({type(e).__name__}) — the deck structure is not valid"], [], stats

    if not isinstance(deck, dict):
        return ["Deck must be a JSON object"], warnings, stats
    size_warning = deck_size_warning(deck)
    if size_warning:
        warnings.append(size_warning)
    if not deck.get("deckTitle"):
        errors.append("Missing 'deckTitle' — every deck needs a title")
    _check_session(deck, warnings)
    deck_tokens = _check_theme(deck["theme"], "deck", warnings) if "theme" in deck else {}

    lanes = deck.get("lanes", [])
    if not isinstance(lanes, list):
        errors.append("'lanes' must be an array")
        return errors, warnings, stats
    if not lanes:
        errors.append("No lanes found in deck")
        return errors, warnings, stats

    for li, lane in enumerate(lanes):
        if not isinstance(lane, dict):
            errors.append(f"L{li+1}: lane must be an object")
            continue
        lane_items = lane.get("items", [])
        if not isinstance(lane_items, list):
            errors.append(f"L{li+1}: 'items' must be an array")
            continue
        for ii, item in enumerate(lane_items):
            if not isinstance(item, dict):
                errors.append(f"L{li+1}/I{ii+1}: item must be an object")
                continue
            slides = item.get("slides", [])
            if not isinstance(slides, list):
                errors.append(f"L{li+1}/I{ii+1}: 'slides' must be an array")
                continue
            if not slides:
                warnings.append(f"Lane '{lane.get('title','?')}' → Item '{item.get('title','?')}' has no slides")

            for si, slide in enumerate(slides):
                loc = f"L{li+1}/I{ii+1}/S{si+1}"
                if not isinstance(slide, dict):
                    errors.append(f"{loc}: slide must be an object")
                    continue
                stats["slides"] += 1

                # Duration check
                dur = slide.get("duration")
                if dur is None:
                    errors.append(f"{loc}: Missing 'duration'")
                elif not _is_number(dur):
                    errors.append(f"{loc}: 'duration' must be a number of seconds (got {type(dur).__name__})")
                else:
                    stats["duration"] += dur
                    if dur < 10:
                        warnings.append(f"{loc}: Duration {dur}s seems too short")
                    if dur > 300:
                        warnings.append(f"{loc}: Duration {dur}s seems too long")

                # Theme: deck.theme, then slide.theme over it (per-slide override)
                # A slide with its own bg / bgGradient / color keeps its own
                # palette: the app does not mix the deck colour tokens into it.
                own_palette = bool(slide.get("bg") or slide.get("bgGradient") or slide.get("color"))
                tokens = {} if own_palette else dict(deck_tokens)
                if "theme" in slide:
                    tokens.update(_check_theme(slide["theme"], loc, warnings))
                    if isinstance(slide["theme"], dict) and "id" in slide["theme"]:
                        warnings.append(f"{loc}: theme.id ignored on a slide: a slide overrides tokens and fonts only")

                # Background check (a theme bg token is a background too)
                if not slide.get("bg") and not slide.get("bgGradient") and "bg" not in tokens:
                    errors.append(f"{loc}: Missing 'bg' or 'bgGradient'")
                if _is_gradient(slide.get("bg")):
                    errors.append(
                        f"{loc}: 'bg' contains a CSS gradient — 'bg' is "
                        f"solid-color only, so the slide shows the default "
                        f"background. Move the gradient to 'bgGradient'")

                # Color check + contrast auto-fix
                if not slide.get("color"):
                    if "fg" not in tokens:
                        warnings.append(f"{loc}: No 'color' set — will use default")
                else:
                    # Auto-fix low contrast: light text on light bg or dark text on dark bg
                    # Effective bg: the slide's own, else its theme bg token. A
                    # bgGradient covers the theme bg, so it keeps the old default.
                    theme_bg = None if slide.get("bgGradient") else tokens.get("bg")
                    bg_hex = slide.get("bg") or theme_bg or "#0A0F1C"
                    color_hex = slide.get("color", "#E6F1FF")
                    if isinstance(bg_hex, str) and isinstance(color_hex, str) and bg_hex.startswith("#") and color_hex.startswith("#"):
                        try:
                            bg_r, bg_g, bg_b = [int(bg_hex.lstrip("#")[i:i+2], 16) for i in (0,2,4)]
                            fg_r, fg_g, fg_b = [int(color_hex.lstrip("#")[i:i+2], 16) for i in (0,2,4)]
                            bg_lum = 0.2126*(bg_r/255) + 0.7152*(bg_g/255) + 0.0722*(bg_b/255)
                            fg_lum = 0.2126*(fg_r/255) + 0.7152*(fg_g/255) + 0.0722*(fg_b/255)
                            # Both light or both dark = low contrast
                            if bg_lum > 0.5 and fg_lum > 0.5:
                                slide["color"] = "#1E293B"
                                warnings.append(f"{loc}: Auto-fixed light-on-light contrast (was {color_hex} on {bg_hex})")
                            elif bg_lum < 0.15 and fg_lum < 0.15:
                                slide["color"] = "#E6F1FF"
                                warnings.append(f"{loc}: Auto-fixed dark-on-dark contrast (was {color_hex} on {bg_hex})")
                        except (ValueError, IndexError):
                            pass

                # Numeric layout fields (imageCols, gap, splitGap, flex ratios)
                check_slide_numerics(slide, loc, errors)

                # studyNotes (offline student content) check
                sn = slide.get("studyNotes")
                if sn is not None:
                    if not isinstance(sn, dict):
                        errors.append(f"{loc}: studyNotes must be an object")
                    else:
                        text = sn.get("text")
                        if not text or not isinstance(text, str):
                            errors.append(f"{loc}: studyNotes.text is required (non-empty string)")
                        elif len(text) > 4000:
                            errors.append(f"{loc}: studyNotes.text exceeds 4000 chars ({len(text)})")
                        elif len(text) > 2000:
                            warnings.append(f"{loc}: studyNotes.text > 2000 chars (consider trimming)")
                        if "diagram" in sn:
                            if not isinstance(sn["diagram"], str):
                                errors.append(f"{loc}: studyNotes.diagram must be a string")
                            elif len(sn["diagram"]) > 8000:
                                warnings.append(f"{loc}: studyNotes.diagram exceeds 8000 chars — will be truncated at sanitize")
                        if "questions" in sn:
                            if not isinstance(sn["questions"], list):
                                errors.append(f"{loc}: studyNotes.questions must be an array")
                            elif len(sn["questions"]) > 6:
                                warnings.append(f"{loc}: studyNotes.questions > 6 (will be truncated at render)")
                        if "glossary" in sn and not isinstance(sn["glossary"], dict):
                            errors.append(f"{loc}: studyNotes.glossary must be an object")

                # Block checks
                blocks = slide.get("blocks", [])
                if not isinstance(blocks, list):
                    errors.append(f"{loc}: 'blocks' must be an array")
                    blocks = []
                has_cols_content = slide.get("layout") == "cols" and (bool(slide.get("L")) or bool(slide.get("R")))
                if not blocks and not has_cols_content:
                    warnings.append(f"{loc}: Empty blocks array")
                # A run of adjacent image blocks renders as ONE grid, so it
                # counts as one block for the overflow hint.
                eff_blocks = 0
                prev_img = False
                for _b in blocks:
                    is_img = isinstance(_b, dict) and _b.get("type") == "image"
                    if not (is_img and prev_img):
                        eff_blocks += 1
                    prev_img = is_img
                if eff_blocks > 7:
                    warnings.append(f"{loc}: {len(blocks)} blocks — may overflow (max 7 recommended)")

                # story (present the slide's images one by one) — strict boolean
                if "story" in slide and not isinstance(slide["story"], bool):
                    errors.append(f"{loc}: story must be a boolean (true or false)")

                for bi, block in enumerate(blocks):
                    if not isinstance(block, dict):
                        errors.append(f"{loc}/B{bi+1}: block must be an object")
                        continue
                    check_block_gradients(block, f"{loc}/B{bi+1}", errors)
                    stats["blocks"] += 1
                    bt = block.get("type", "unknown")
                    if not isinstance(bt, str):
                        errors.append(f"{loc}/B{bi+1}: block 'type' must be a string")
                        continue
                    stats["block_types"][bt] = stats["block_types"].get(bt, 0) + 1

                    if bt not in VALID_BLOCK_TYPES:
                        errors.append(f"{loc}/B{bi+1}: Unknown block type '{bt}'. Valid: {', '.join(sorted(VALID_BLOCK_TYPES))}")

                    # List-type checks below read `items` as an array.
                    block_items = block.get("items", [])
                    if not isinstance(block_items, list):
                        if bt in ("grid", "checklist", "flow"):
                            errors.append(f"{loc}/B{bi+1}: 'items' must be an array")
                        block_items = []

                    # Check grid items have blocks
                    if bt == "grid":
                        for gi, gitem in enumerate(block_items):
                            if not isinstance(gitem, dict) or not gitem.get("blocks"):
                                errors.append(f"{loc}/B{bi+1}/Grid{gi+1}: Grid cell missing 'blocks'")

                    # Check checklist item labels (custom status text)
                    if bt == "checklist":
                        for ci, citem in enumerate(block_items):
                            lb = citem.get("label") if isinstance(citem, dict) else None
                            if lb is not None and not isinstance(lb, str):
                                errors.append(f"{loc}/B{bi+1}/Item{ci+1}: checklist label must be a string")
                            elif isinstance(lb, str) and len(lb) > 200:
                                errors.append(f"{loc}/B{bi+1}/Item{ci+1}: checklist label exceeds 200 chars ({len(lb)})")

                    # Check flow items
                    if bt == "flow":
                        items = block_items
                        if len(items) > 6:
                            warnings.append(f"{loc}/B{bi+1}: Flow has {len(items)} items — max 5-6 recommended")

                # L/R blocks (cols layout)
                for col_key in ("L", "R"):
                    col_blocks = slide.get(col_key, [])
                    if not isinstance(col_blocks, list):
                        errors.append(f"{loc}: '{col_key}' must be an array")
                        continue
                    for bi, block in enumerate(col_blocks):
                        if not isinstance(block, dict):
                            errors.append(f"{loc}/{col_key}{bi+1}: block must be an object")
                            continue
                        check_block_gradients(block, f"{loc}/{col_key}{bi+1}", errors)
                        stats["blocks"] += 1
                        bt = block.get("type", "unknown")
                        if not isinstance(bt, str):
                            errors.append(f"{loc}/{col_key}{bi+1}: block 'type' must be a string")
                            continue
                        stats["block_types"][bt] = stats["block_types"].get(bt, 0) + 1
                        if bt not in VALID_BLOCK_TYPES:
                            errors.append(f"{loc}/{col_key}{bi+1}: Unknown block type '{bt}'. Valid: {', '.join(sorted(VALID_BLOCK_TYPES))}")

    # Quality audit
    type_count = len(stats["block_types"])
    if type_count < 4 and stats["slides"] > 5:
        warnings.append(f"Low visual variety: only {type_count} block types used across {stats['slides']} slides")

    bullet_heavy = stats["block_types"].get("bullets", 0)
    if bullet_heavy > stats["slides"] * 0.5:
        warnings.append(f"Bullet-heavy deck: {bullet_heavy} bullet blocks across {stats['slides']} slides")

    return errors, warnings, stats


if __name__ == "__main__":
    if len(sys.argv) < 2:
        emit("Usage: python3 validate.py <deck.vela>", file=sys.stderr)
        sys.exit(1)

    errors, warnings, stats = validate(sys.argv[1])

    emit(f"📊 Deck Stats: {stats['slides']} slides | {stats['blocks']} blocks | {stats['duration']//60}m {stats['duration']%60}s")
    emit(f"   Block types: {', '.join(f'{k}({v})' for k,v in sorted(stats['block_types'].items(), key=lambda x: -x[1]))}")

    if warnings:
        hidden = getattr(warnings, "hidden", 0)
        emit(f"\n⚠️  {len(warnings) + hidden - (1 if hidden else 0)} warnings:")
        for w in warnings:
            emit(f"   • {w}")

    if errors:
        emit(f"\n❌ {len(errors)} errors:")
        for e in errors:
            emit(f"   • {e}")
        sys.exit(1)
    else:
        emit(f"\n✅ Deck is valid")
