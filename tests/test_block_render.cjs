/**
 * Behavioral RENDER test for all 27 Vela block renderers (CI-gated, no browser).
 *
 * WHY: Every other block-level check in the CI gate is STATIC string analysis of
 * the source. Nothing actually React-renders a block and asserts it produces
 * markup. This closes that gap: it transpiles the REAL `part-blocks.jsx` under
 * Node with @babel/standalone, evaluates it with the REAL `react`, and renders
 * each of the 27 block types to HTML via `react-dom/server`'s
 * renderToStaticMarkup — asserting each yields non-empty markup without throwing,
 * plus a second variant for the rich branches (flow gates+loop, table
 * striped/headerless, timeline both orientations, checklist statuses, metric
 * formats) and that an unknown block type fail-closes to empty output.
 *
 * FIDELITY — what's REAL vs STUBBED:
 *   REAL (extracted verbatim from source, so the test exercises production code):
 *     - The entire `part-blocks.jsx` renderer tree (RenderBlock + every helper
 *       component: EditableText, ItemChrome, BulletItem, CodeBlock, ZoomWrap, …).
 *     - Sanitizers/helpers from part-imports.jsx: sanitizeUrl, sanitizeSvgMarkup
 *       (+ isSvgStyleSafe + the SVG allow/ref-attr Sets), cssColor, linkPreview,
 *       and the FONT / BASE_SIZES / themes constants.
 *   STUBBED (browser-bound — cannot run under Node, and not on the static render
 *   path we exercise):
 *     - getIcon → a plain <span> (the real one needs the lucide-react UMD bundle).
 *     - EditableIcon → returns children (its exact non-editable behavior: with no
 *       IconPicker context it renders children untouched).
 *     - openExternalLink → no-op (real one calls window.open; only fires on click).
 *     - DOMParser → provided by jsdom so the REAL sanitizeSvgMarkup runs.
 *
 * Security-disclosure discipline: this file adds one high-level assertion that
 * the SVG sanitizer drops a <script> element on render. No exploit strings,
 * payloads, or bypass primitives appear here.
 *
 * Runs via: node tests/test_block_render.cjs   (no args). Needs devDeps
 * @babel/standalone, react, react-dom, jsdom (all installed by `npm ci`).
 * Exit 0 = all pass, 1 = a render/assertion failed, 2 = environment/setup error.
 */
const fs = require("fs");
const path = require("path");

const REPO = path.resolve(__dirname, "..");
const BLOCKS_SRC = path.join(REPO, "src/parts/part-blocks.jsx");
const IMPORTS_SRC = path.join(REPO, "src/parts/part-imports.jsx");

let React, renderToStaticMarkup, Babel, DOMParser;
try {
  React = require("react");
  renderToStaticMarkup = require("react-dom/server").renderToStaticMarkup;
  Babel = require("@babel/standalone");
  const { JSDOM } = require("jsdom");
  DOMParser = new JSDOM("<!doctype html>").window.DOMParser;
} catch (e) {
  console.error("Setup error — missing devDependency (run `npm ci`):", e.message);
  process.exit(2);
}
if (!fs.existsSync(BLOCKS_SRC) || !fs.existsSync(IMPORTS_SRC)) {
  console.error("Missing source part-file(s). Expected src/parts/part-blocks.jsx and part-imports.jsx");
  process.exit(2);
}

const blocksSrc = fs.readFileSync(BLOCKS_SRC, "utf8");
const importsSrc = fs.readFileSync(IMPORTS_SRC, "utf8");

// ── Source extraction helpers ────────────────────────────────────────────────
// Pull the REAL functions/constants out of part-imports.jsx by name so we run
// production code, not a re-implementation (same technique as test_image_preserve.cjs).
function extractFn(src, name) {
  const start = src.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`function ${name} not found in part-imports.jsx`);
  let i = src.indexOf("{", start), depth = 0;
  for (; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") { depth--; if (depth === 0) { i++; break; } }
  }
  return src.slice(start, i);
}
// Extract a `const NAME = <expr>;` — scans to the terminating `;` at bracket depth 0
// so multi-line `new Set([ … ])` / object literals are captured whole.
function extractConst(src, name) {
  const re = new RegExp(`const ${name}\\s*=`);
  const m = re.exec(src);
  if (!m) throw new Error(`const ${name} not found in part-imports.jsx`);
  let i = m.index + m[0].length, depth = 0;
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === "(" || c === "[" || c === "{") depth++;
    else if (c === ")" || c === "]" || c === "}") depth--;
    else if (c === ";" && depth === 0) { i++; break; }
  }
  return src.slice(m.index, i);
}

// ── Assemble a self-contained source: deps preamble + the real block source ──
const preamble = `
const { useState, useReducer, useEffect, useLayoutEffect, useRef, useCallback, useMemo } = React;
const dbg = function () {};
${extractConst(importsSrc, "themes")}
const T = themes.dark;
${extractConst(importsSrc, "FONT")}
${extractConst(importsSrc, "BASE_SIZES")}
${extractConst(importsSrc, "CSS_COLOR_OK")}
${extractFn(importsSrc, "linkPreview")}
${extractFn(importsSrc, "sanitizeUrl")}
${extractFn(importsSrc, "cssColor")}
${extractConst(importsSrc, "CSS_FETCH_SCHEME")}
${extractConst(importsSrc, "CSS_PAINT_KEY")}
${extractConst(importsSrc, "cssKeyStem")}
${extractConst(importsSrc, "SVG_ALLOWED_TAGS")}
${extractConst(importsSrc, "SVG_ALLOWED_ATTRS")}
${extractConst(importsSrc, "SVG_URL_REF_ATTRS")}
${extractConst(importsSrc, "SVG_STYLE_PROPS")}
${extractConst(importsSrc, "SVG_VALUE_FNS")}
${extractFn(importsSrc, "isSvgStyleSafe")}
${extractConst(importsSrc, "SVG_ROOT_BLOCKED")}
${extractFn(importsSrc, "isSvgInlineStyleSafe")}
${extractFn(importsSrc, "sanitizeSvgMarkup")}
// STUBS — browser-bound, off the static render path:
function openExternalLink() {}
// The stub keeps the contract of the real getIcon / isEmoji (string methods on
// the name): a truthy name that is not a string throws, as the real code does.
function getIcon(name) { if (name && typeof name !== "string") throw new TypeError("icon name is not a string"); return name ? React.createElement("span", { className: "icon-stub", "data-icon": name }) : null; }
function EditableIcon(props) { return props.children || null; }
`;

const wrapped =
  "(function (React, DOMParser) {\n" +
  preamble + "\n" +
  blocksSrc + "\n" +
  "return { RenderBlock, sanitizeSvgMarkup, parseInline, SlideFontContext };\n" +
  "})";

let factory;
try {
  const { code } = Babel.transform(wrapped, { presets: [["react", { runtime: "classic" }]] });
  // eslint-disable-next-line no-eval
  factory = (0, eval)(code);
} catch (e) {
  // Exit 3, not the missing-devDependency code 2: the source is present but does
  // not compile, which must fail rather than be reported as a skipped suite.
  console.error("Failed to transpile/evaluate part-blocks.jsx:", e.stack || e.message);
  process.exit(3);
}
let RenderBlock, realSanitizeSvg, SlideFontContext;
try {
  const mod = factory(React, DOMParser);
  RenderBlock = mod.RenderBlock;
  realSanitizeSvg = mod.sanitizeSvgMarkup;
  SlideFontContext = mod.SlideFontContext;
  if (typeof RenderBlock !== "function") throw new Error("RenderBlock is not a function");
} catch (e) {
  console.error("Block module did not initialize:", e.stack || e.message);
  process.exit(3);
}

// ── Harness ──────────────────────────────────────────────────────────────────
let pass = 0, fail = 0;
const ok = (n) => { pass++; };
const bad = (n, d) => { fail++; console.error("  ✗ " + n + (d ? " — " + d : "")); };

// A representative slide theme (`st`) — the per-slide computed theme RenderBlock reads.
const ST = { bg: "#0f172a", accent: "#3b82f6", text: "#e2e8f0", muted: "#94a3b8", border: "#334155", textDim: "#64748b" };

function render(block, opts) {
  const props = Object.assign(
    { block, staggerIdx: 0, slideTheme: ST, editable: false, onChange: undefined, slideAlign: "left", fontScale: 1, presenting: false },
    opts || {}
  );
  return renderToStaticMarkup(React.createElement(RenderBlock, props));
}

// Assert a block renders to non-empty HTML without throwing.
function renders(name, block, opts) {
  let html;
  try { html = render(block, opts); }
  catch (e) { bad(name + " threw", (e && e.message) || String(e)); return; }
  if (typeof html !== "string") { bad(name + " did not return a string", typeof html); return; }
  if (html.length === 0) { bad(name + " rendered EMPTY html"); return; }
  ok(name);
}

// ── 1. Every one of the 27 block types renders behaviorally ──────────────────
const IMG = "data:image/png;base64," + "A".repeat(64);
const BASE_BLOCKS = {
  heading:      { type: "heading", text: "Hello World", size: "2xl", icon: "Zap" },
  text:         { type: "text", text: "Body text with **bold** and *italic* and a [link](https://example.com)." },
  quote:        { type: "quote", text: "Invent the future.", author: "Alan Kay" },
  badge:        { type: "badge", text: "SECTION 01", bg: "#3b82f6", icon: "Star" },
  callout:      { type: "callout", text: "Key insight.", title: "Note", icon: "Lightbulb" },
  bullets:      { type: "bullets", items: ["Plain point", { text: "Iconed point", icon: "CheckCircle" }] },
  "icon-row":   { type: "icon-row", items: [{ icon: "Zap", title: "Fast", text: "Sub-second" }, { icon: "Shield", title: "Secure", text: "E2E" }] },
  "tag-group":  { type: "tag-group", items: [{ text: "React", icon: "Code" }, { text: "Python" }] },
  grid:         { type: "grid", cols: 2, items: [{ blocks: [{ type: "heading", text: "A", size: "md" }, { type: "text", text: "d" }] }, { blocks: [{ type: "text", text: "b" }] }] },
  table:        { type: "table", headers: ["Feature", "Pro"], rows: [["Users", "50"], ["Storage", "1 TB"]] },
  metric:       { type: "metric", value: "42%", label: "REDUCTION", icon: "TrendingUp" },
  progress:     { type: "progress", items: [{ label: "Python", value: 95 }, { label: "Rust", value: 60 }] },
  timeline:     { type: "timeline", items: [{ date: "Q1 2025", title: "Alpha", text: "Internal" }, { date: "Q2 2025", title: "Beta" }] },
  flow:         { type: "flow", items: [{ icon: "FileText", label: "Input" }, { icon: "Cpu", label: "Process" }, { icon: "CheckCircle", label: "Output" }] },
  steps:        { type: "steps", items: [{ title: "Discover", text: "Problem" }, { title: "Deliver", text: "Ship" }] },
  image:        { type: "image", src: IMG, caption: "A caption" },
  code:         { type: "code", text: "const hello = 'world';", label: "JAVASCRIPT", copy: true },
  svg:          { type: "svg", markup: "<svg viewBox='0 0 120 40'><rect x='2' y='2' width='60' height='24' fill='none' stroke='{{accent}}'/><text x='10' y='18' fill='{{color}}' font-size='12'>Step</text></svg>", caption: "Diagram" },
  spacer:       { type: "spacer", h: 16 },
  divider:      { type: "divider", spacing: 16 },
  comparison:   { type: "comparison", items: [{ title: "Before", icon: "X", color: "#ef4444", items: ["Manual"] }, { title: "After", icon: "Check", color: "#22c55e", items: ["CI/CD"] }], dividerLabel: "VS" },
  funnel:       { type: "funnel", items: [{ label: "Visitors", value: "124,000" }, { label: "Signups", value: "31,200", drop: "-74.8%" }] },
  cycle:        { type: "cycle", centerLabel: "ReAct", centerSub: "Loop", items: [{ label: "Think", icon: "🧠" }, { label: "Act", icon: "⚡" }, { label: "Observe", icon: "👁" }] },
  "number-row": { type: "number-row", items: [{ value: "99.97%", label: "Uptime", icon: "Activity" }, { value: "38ms", label: "Latency", icon: "Clock" }] },
  matrix:       { type: "matrix", xLeft: "INTERNAL", xRight: "EXTERNAL", yTop: "POSITIVE", yBottom: "NEGATIVE", quadrants: [{ title: "Strengths", icon: "TrendingUp", items: ["Team"] }, { title: "Opportunities", items: ["Market"] }, { title: "Weaknesses", items: ["Small"] }, { title: "Threats", items: ["Rivals"] }] },
  checklist:    { type: "checklist", items: [{ text: "SSO", status: "done" }, { text: "SOC 2", status: "partial" }] },
  icon:         { type: "icon", name: "Brain", size: "lg", circle: true, label: "AI" },
};

const EXPECTED_TYPES = [
  "heading", "text", "quote", "badge", "callout", "bullets", "icon-row", "tag-group",
  "grid", "table", "metric", "progress", "timeline", "flow", "steps", "image", "code",
  "svg", "spacer", "divider", "comparison", "funnel", "cycle", "number-row", "matrix",
  "checklist", "icon",
];

// Sanity: the fixture set covers exactly the 27 documented block types.
if (EXPECTED_TYPES.length !== 27) bad("EXPECTED_TYPES should list 27 types", String(EXPECTED_TYPES.length));
for (const t of EXPECTED_TYPES) {
  if (!BASE_BLOCKS[t]) { bad("missing fixture for block type", t); continue; }
  renders("render <" + t + ">", BASE_BLOCKS[t]);
}

// ── 2. Second variants for rich branches ─────────────────────────────────────
// flow: gates + loop (horizontal) and loop (vertical) — exercises gate glyphs + return-arrow SVG.
renders("branch flow (gates + horizontal loop)", {
  type: "flow", loop: true, loopLabel: "repeat until done", gateLabel: "Review", gateIcon: "UserCheck",
  items: [{ icon: "FileText", label: "Input", gate: true }, { icon: "Cpu", label: "Process" }, { icon: "CheckCircle", label: "Output" }],
});
renders("branch flow (vertical loop)", {
  type: "flow", direction: "vertical", loop: true, connectorStyle: "dashed",
  items: [{ icon: "A", label: "One" }, { icon: "B", label: "Two", gate: true }, { icon: "C", label: "Three" }],
});

// table: striped + headerless (rows only, no headers array).
renders("branch table (striped, headerless)", {
  type: "table", striped: true, rows: [["a", "b"], ["c", "d"], ["e", "f"]],
});

// timeline: vertical orientation (base fixture exercises horizontal).
renders("branch timeline (vertical)", {
  type: "timeline", direction: "vertical",
  items: [{ date: "Q1", title: "Alpha", text: "t" }, { date: "Q2", title: "Beta", text: "u" }],
});

// checklist: all four statuses in one block (done / partial / pending / blocked).
renders("branch checklist (all statuses)", {
  type: "checklist", items: [
    { text: "Done thing", status: "done" },
    { text: "Partial thing", status: "partial" },
    { text: "Pending thing", status: "pending" },
    { text: "Blocked thing", status: "blocked" },
  ],
});

// metric: bare value with no label/icon (base fixture has both).
renders("branch metric (value only, no label/icon)", { type: "metric", value: "1.2M" });

// Regression: badge sizing math must be numeric px, not NaN derived from a rem
// string — a NaN `gap` is dropped by React and collapses icon/text spacing.
(function () {
  const html = render({ type: "badge", text: "SECTION 01", icon: "Star", size: "xs" });
  if (/gap:\s*\d+px/.test(html) && !/NaN/.test(html)) ok("badge renders a numeric gap (no NaN)");
  else bad("badge gap regression (NaN math)", String(html).slice(0, 200));
})();

// A few extra branch variants for good measure.
renders("branch progress (endpoint labels + annotation)", {
  type: "progress", showValue: true, leftLabel: "Beginner", rightLabel: "Expert",
  leftIcon: "BookOpen", rightIcon: "Trophy", annotation: "Team average",
  items: [{ label: "Python", value: 95 }],
});
renders("branch tag-group (outline variant)", { type: "tag-group", variant: "outline", items: [{ text: "Go" }, { text: "Rust", icon: "Box" }] });
renders("branch tag-group (subtle variant)", { type: "tag-group", variant: "subtle", items: [{ text: "TS" }] });
renders("branch grid (direction row cell)", { type: "grid", cols: 1, items: [{ direction: "row", blocks: [{ type: "icon", name: "Zap" }, { type: "text", text: "Inline" }] }] });
renders("branch number-row (compact + bordered)", { type: "number-row", compact: true, bordered: true, showIcons: false, items: [{ value: "10", label: "A" }, { value: "20", label: "B" }] });
renders("branch comparison (hideDivider)", { type: "comparison", hideDivider: true, items: [{ title: "L", items: ["a"] }, { title: "R", items: ["b"] }] });
renders("branch funnel (highlight stage)", { type: "funnel", items: [{ label: "Top", value: "100" }, { label: "Mid", value: "40", drop: "-60%", highlight: true }] });

// Presenting mode (a second render path with per-item link pills / branding chrome).
renders("render <bullets> in presenting mode", BASE_BLOCKS.bullets, { presenting: true });

// ── 3. Unknown / default block type must fail closed (render empty) ──────────
{
  let html;
  try { html = render({ type: "totally-unknown-block-xyz", text: "nope" }); }
  catch (e) { bad("unknown type threw (should fail-closed to empty)", e.message); html = null; }
  if (html === "") ok("unknown block type fail-closes to empty output");
  else if (html !== null) bad("unknown block type did NOT fail-closed", JSON.stringify(html).slice(0, 80));
}

// ── 4. Bonus: the REAL SVG sanitizer strips a <script> on the svg render path ─
// High-level security assertion only (no payload/bypass detail). Confirms the svg
// branch runs the production sanitizer rather than passing markup through raw.
{
  // The benign half of this probe deliberately carries a PAINT reference: it is
  // also this suite's liveness check, and the sanitizer swallows every exception
  // and returns "". A probe with no paint/style attribute never reaches the CSS
  // filters, so a helper missing from the extraction preamble above would leave
  // this suite passing against a sanitizer that is dead for all real content.
  const cleaned = realSanitizeSvg("<svg xmlns='http://www.w3.org/2000/svg'><rect x='1' y='1' width='8' height='8' fill='url(#g)' style='stroke:#888'/><script>1</script></svg>");
  if (typeof cleaned === "string" && cleaned.indexOf("<script") === -1 && cleaned.indexOf("rect") !== -1
      && cleaned.indexOf("url(#g)") !== -1 && cleaned.indexOf("stroke:#888") !== -1) ok("svg sanitizer keeps benign shapes + paint refs, drops <script>");
  else bad("svg sanitizer did not behave as expected", JSON.stringify(cleaned).slice(0, 80));
}

// ── 5. Render totality: sanitize, then render — no throw ─────────────────────
// The deck sanitizer is the only gate before the renderers, and some renderers
// run outside an error boundary. So for each block type, a wrong-type value on
// each allowlisted block key, on each list element and on each list-element
// field must leave sanitizeBlock in a shape that the REAL renderer accepts.
// Structural shapes only (wrong JSON types); no markup or URL content here.
// VELA_IMPORTS_SRC points the sanitizer at another copy of the part (for
// example the previous revision, to see this section fail without the fix).
{
  const sanSrc = process.env.VELA_IMPORTS_SRC ? fs.readFileSync(process.env.VELA_IMPORTS_SRC, "utf8") : importsSrc;
  const a = sanSrc.indexOf("const uid = () => crypto.randomUUID"), b = sanSrc.indexOf("// ━━━ Vela Logo Icon");
  let S = null;
  try {
    // eslint-disable-next-line no-new-func
    S = Function("DOMParser", "var VELA_PRESENTATION_MODE = false; var dbg = function () {}; var crypto = globalThis.crypto;\n" +
      sanSrc.slice(a, b) + "\n; return { sanitizeBlock, SAFE_BLOCK_KEYS };")(DOMParser);
  } catch (e) { bad("sanitizer slice did not load", e.message); }
  if (S) {
    const SHAPES = {
      number: () => 5, zero: () => 0, "true": () => true, "false": () => false, string: () => "x",
      "empty string": () => "", "null": () => null,
      object: () => ({ a: 1 }), "object with own toString": () => JSON.parse('{"toString":1}'), array: () => [1],
      "string array": () => ["a"], "reserved name": () => "constructor",
      "object with reserved key": () => JSON.parse('{"__proto__":{"text":"x"},"constructor":1}'),
    };
    const ITEM_KEYS = ["icon", "text", "label", "title", "value", "items", "status", "date", "sublabel", "drop", "color",
      "highlight", "link", "href", "blocks", "style", "gate", "desc", "bg", "sub", "number", "size", "cols", "order", "direction", "align"];
    const LISTS = ["items", "quadrants"];
    const failures = new Map();
    const seen = new Set();
    // React prints one server-render warning for each render of a component
    // with a layout effect; keep the report readable.
    const realConsoleError = console.error;
    console.error = () => {};
    let cases = 0;
    // Block keys render in the editor path; list cases render in the Present
    // path (it adds the per-item link controls).
    const tryCase = (where, kind, make, present = false) => {
      cases++;
      let clean, step = "sanitize";
      try {
        clean = S.sanitizeBlock(make());
        if (!clean) return;
        step = "serialize";
        const key = JSON.stringify(clean);
        // Many wrong-type inputs give the same sanitized block (the key is
        // deleted): render each distinct result one time.
        if (seen.has(key)) return;
        seen.add(key);
        step = "render";
        render(clean, { presenting: present });
      } catch (e) {
        const k = `${where} (${step}): ${String(e && e.message).slice(0, 80)}`;
        if (!failures.has(k)) failures.set(k, []);
        failures.get(k).push(kind);
      }
    };
    const itemOf = (blk, list) => { const it = blk[list][0]; return it && typeof it === "object" && !Array.isArray(it) ? it : (blk[list][0] = {}); };
    for (const t of EXPECTED_TYPES) {
      const base = () => JSON.parse(JSON.stringify(BASE_BLOCKS[t]));
      for (const [kind, shape] of Object.entries(SHAPES)) {
        for (const k of S.SAFE_BLOCK_KEYS) {
          if (k !== "type") tryCase(`${t}.${k}`, kind, () => ({ ...base(), [k]: shape() }));
        }
        for (const list of LISTS) {
          // The `quadrants` rule does not depend on the type and only the
          // matrix renderer reads it: matrix + one other type are sufficient.
          if (list === "quadrants" && t !== "matrix" && t !== "heading") continue;
          // The list-element rule is ONE shared sanitizer for all types, and a
          // renderer that has no list does not read one. So the element cases
          // run for each type whose fixture has the list, and for one type
          // without it (heading). This keeps the suite inside its time limit.
          if (list === "items" && !Array.isArray(BASE_BLOCKS[t].items) && t !== "heading") continue;
          // Each type gets the list (also a type that does not use it), filled
          // from the fixture or with one plain element.
          const withList = () => { const blk = base(); if (!Array.isArray(blk[list])) blk[list] = [{ text: "t", title: "t", label: "t" }]; return blk; };
          tryCase(`${t}.${list}[]`, kind, () => { const blk = withList(); blk[list][0] = shape(); return blk; }, true);
          tryCase(`${t}.${list}[] (all)`, kind, () => { const blk = withList(); blk[list] = blk[list].map(() => shape()); return blk; }, true);
          for (const k of ITEM_KEYS) tryCase(`${t}.${list}[].${k}`, kind, () => { const blk = withList(); itemOf(blk, list)[k] = shape(); return blk; }, true);
          tryCase(`${t}.${list}[].items[]`, kind, () => { const blk = withList(); itemOf(blk, list).items = [shape(), { text: "t", icon: shape(), link: shape() }]; return blk; }, true);
        }
        // Table cells and a table-only key on each other type.
        tryCase(`${t}.rows[][]`, kind, () => ({ ...base(), headers: [shape()], rows: [[shape()], shape()] }));
      }
    }
    console.error = realConsoleError;
    if (failures.size === 0) ok("render totality");
    else {
      const first = Array.from(failures.entries()).slice(0, 25).map(([k, kinds]) => `\n      ${k}  {${Array.from(new Set(kinds)).join(", ")}}`).join("");
      bad(`render totality: ${failures.size} distinct failures in ${cases} cases`, first);
    }
    console.log(`  render totality: ${cases} cases, ${seen.size} distinct sanitized blocks rendered, ${failures.size} distinct failures`);
  }
}

// ── 6. Deck theme fonts: blocks read SlideFontContext, default stays FONT ────
{
  const FONT_DISPLAY = "'Sora', sans-serif";
  const themed = { display: "'Fraunces', Georgia, serif", body: "Georgia, 'Times New Roman', serif", mono: "ui-monospace, Menlo, Consolas, monospace" };
  const inCtx = (block) => renderToStaticMarkup(React.createElement(SlideFontContext.Provider, { value: themed },
    React.createElement(RenderBlock, { block, staggerIdx: 0, slideTheme: ST, editable: false, slideAlign: "left", fontScale: 1, presenting: false })));
  const plain = render({ type: "heading", text: "Hi" });
  if (!plain.includes(FONT_DISPLAY.replace(/'/g, "&#x27;")) && !plain.includes(FONT_DISPLAY)) bad("heading without theme uses FONT.display", plain.slice(0, 200)); else ok();
  const h = inCtx({ type: "heading", text: "Hi" });
  if (!/Fraunces/.test(h) || /Sora/.test(h)) bad("heading uses the theme display font", h.slice(0, 200)); else ok();
  const c = inCtx({ type: "code", text: "x = 1" });
  if (!/ui-monospace/.test(c) || /Space Mono/.test(c)) bad("code block uses the theme mono font", c.slice(0, 300)); else ok();
  const fun = { type: "funnel", items: [{ label: "Lead", value: "100" }, { label: "Win", value: "10" }] };
  const funPlain = render(fun);
  if (!/Inter, sans-serif/.test(funPlain)) bad("funnel without theme keeps Inter", funPlain.slice(0, 300)); else ok();
  const funThemed = renderToStaticMarkup(React.createElement(SlideFontContext.Provider, { value: Object.assign({}, themed, { svg: themed.body }) },
    React.createElement(RenderBlock, { block: fun, staggerIdx: 0, slideTheme: ST, editable: false, slideAlign: "left", fontScale: 1, presenting: false })));
  if (!/Times New Roman/.test(funThemed) || /Inter, sans-serif/.test(funThemed)) bad("funnel uses the theme body font", funThemed.slice(0, 300)); else ok();
  const b = inCtx({ type: "bullets", items: ["a", "b"] });
  if (!/Times New Roman/.test(b)) bad("bullets use the theme body font", b.slice(0, 300)); else ok();
}

console.log(`\n  ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
