// Deck theme tokens + fonts (src/parts/part-imports.jsx).
//
// What this suite locks down:
//   1. sanitizeTheme keeps only allowlisted keys: hex tokens (canonical lower-case
//      #rrggbb) and font ids from THEME_FONT_STACKS. Any other value or type is
//      dropped (fail closed), never coerced.
//   2. Every door runs it: validateAndSanitizeDeck (deck.theme), sanitizeSlide
//      (slide.theme), resanitizeLoadedTheme (storage reload).
//   3. resolveSlideTheme merges deck.theme, then slide.theme (per-slide
//      override), and only ever emits canonical hex and code-authored font stacks.
//
// Harness: same technique as test_deck_key_allowlist.cjs — eval one contiguous
// slice of part-imports.jsx inside a `new Function` sandbox. No build, no browser.
const fs = require("fs");
const path = require("path");

const importsSrc = fs.readFileSync(path.join(__dirname, "..", "src/parts/part-imports.jsx"), "utf8");
const sliceStart = importsSrc.indexOf("const uid = () => crypto.randomUUID");
const sliceEnd = importsSrc.indexOf("// ━━━ Vela Logo Icon");
if (sliceStart < 0 || sliceEnd < 0 || sliceEnd <= sliceStart) {
  console.error("FATAL: could not locate helper slice markers in part-imports.jsx");
  process.exit(1);
}
const prelude = `
  var VELA_PRESENTATION_MODE = false;
  var dbg = function () {};
  var crypto = (typeof globalThis !== "undefined" && globalThis.crypto) ? globalThis.crypto : {};
`;
let API;
try {
  // eslint-disable-next-line no-new-func
  API = Function(prelude + "\n" + importsSrc.slice(sliceStart, sliceEnd) + "\n" +
    "; return { sanitizeTheme, resolveSlideTheme, resanitizeLoadedTheme, sanitizeSlide," +
    " validateAndSanitizeDeck, localDeckPayload, FONT, THEME_FONT_STACKS, SAFE_SLIDE_KEYS };")();
} catch (e) {
  console.error("FATAL: sandbox eval of part-imports slice failed:", (e && e.stack) || e);
  process.exit(1);
}
const { sanitizeTheme, resolveSlideTheme, resanitizeLoadedTheme, sanitizeSlide,
  validateAndSanitizeDeck, localDeckPayload, FONT, THEME_FONT_STACKS, SAFE_SLIDE_KEYS } = API;

let pass = 0, fail = 0;
const assert = (n, cond, d) => { if (cond) { pass++; console.log("  ✅ " + n); } else { fail++; console.log("  ❌ " + n + (d ? " — " + d : "")); } };
const J = (v) => JSON.stringify(v);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

const GOOD = {
  id: "agentia",
  tokens: { bg: "#0A0F1C", fg: "#e3e8ff", muted: "#8b9bc4", accent: "#38F", accent2: "#a78bfa", line: "#2a3756" },
  fonts: { display: "plus-jakarta", body: "dm-sans", mono: "jetbrains-mono" },
};

// ── 1. sanitizeTheme: valid input ──────────────────────────────────────
{
  const t = sanitizeTheme(GOOD);
  assert("valid theme kept", t && t.id === "agentia");
  assert("hex normalised to lower-case #rrggbb", t.tokens.bg === "#0a0f1c" && t.tokens.accent === "#3388ff", J(t.tokens));
  assert("all six tokens kept", Object.keys(t.tokens).length === 6);
  assert("font ids kept as ids (not stacks)", J(t.fonts) === J(GOOD.fonts), J(t.fonts));
  assert("result is a new object", t !== GOOD && t.tokens !== GOOD.tokens);
}

// ── 2. sanitizeTheme: hostile / wrong-type input is dropped ────────────
{
  const bad = sanitizeTheme({
    id: "Bad Id!",
    tokens: {
      bg: "url(x)", fg: "red", muted: "rgb(1,2,3)", accent: ["#fff"], accent2: { toString: () => "#fff" },
      line: "#12345", extra: "#ffffff",
    },
    fonts: { display: "Comic Sans", body: ["sora"], mono: "constructor", serif: "serif" },
    style: "x",
  });
  assert("all-invalid theme gives null", bad === null, J(bad));
  for (const v of [null, undefined, 1, "x", true, [], [GOOD]]) {
    assert("non-object theme gives null: " + J(v), sanitizeTheme(v) === null);
  }
  const mixed = sanitizeTheme({ tokens: { bg: "#fff", fg: "var(--x)", accent: "#000 ;x" }, fonts: { body: "__proto__", mono: "system-mono" } });
  assert("valid keys survive next to invalid ones", mixed.tokens.bg === "#ffffff" && !own(mixed.tokens, "fg") && !own(mixed.tokens, "accent"), J(mixed));
  assert("prototype-named font id dropped", !own(mixed.fonts, "body") && mixed.fonts.mono === "system-mono", J(mixed.fonts));
  assert("id dropped when not a short slug", !own(sanitizeTheme({ id: "x".repeat(41), tokens: { bg: "#000" } }), "id"));
  for (const id of ["agentia", "editorial", "health", "pop", "light", "dark"]) assert("preset id kept: " + id, sanitizeTheme({ id, tokens: { bg: "#000" } }).id === id);
  for (const id of ["custom", "Pop", "__proto__", "constructor", "toString", "agentia "]) assert("non-preset id dropped: " + J(id), !own(sanitizeTheme({ id, tokens: { bg: "#000" } }), "id"));
  for (const v of ["__proto__", "constructor", "toString", "hasOwnProperty"]) {
    const t = sanitizeTheme({ tokens: { bg: "#000" }, fonts: { display: v, body: v, mono: v } });
    assert("prototype-named font id dropped: " + v, !own(t, "fonts"), J(t));
    const r = resolveSlideTheme({ fonts: { body: v } }, { theme: { fonts: { display: v } } });
    assert("prototype-named font id gives the default at render: " + v, r.fonts.body === FONT.body && r.fonts.display === FONT.display && !own(r.fonts, "svg"));
  }
  const proto = sanitizeTheme(JSON.parse('{"tokens":{"bg":"#000","__proto__":{"fg":"#fff"}},"__proto__":{"fonts":{"body":"sora"}}}'));
  assert("__proto__ keys do not add tokens or fonts", J(proto) === J({ tokens: { bg: "#000000" } }), J(proto));
  const inherited = sanitizeTheme(Object.assign(Object.create({ tokens: { bg: "#000" } }), { fonts: { body: "sora" } }));
  assert("inherited (non-own) keys ignored", !own(inherited, "tokens") && inherited.fonts.body === "sora", J(inherited));
  assert("id only (nothing to apply) gives null", sanitizeTheme({ id: "x" }) === null);
}

// ── 3. Doors: deck import, slide sanitizer, storage reload ─────────────
{
  const deck = { deckTitle: "T", theme: GOOD, lanes: [{ title: "L", items: [{ title: "M", slides: [
    { duration: 30, blocks: [], theme: { tokens: { bg: "#FFF" } } },
    { duration: 30, blocks: [], theme: { tokens: { bg: "url(x)" } } },
    { duration: 30, blocks: [] },
  ] }] }] };
  const out = validateAndSanitizeDeck(deck);
  assert("deck theme keeps a preset id", out.theme.id === "agentia");
  assert("validateAndSanitizeDeck keeps a sanitized deck theme", out.theme && out.theme.tokens.bg === "#0a0f1c");
  assert("validateAndSanitizeDeck always sets the theme key", own(validateAndSanitizeDeck({ lanes: [] }), "theme") && validateAndSanitizeDeck({ lanes: [] }).theme === null);
  assert("invalid deck theme gives null", validateAndSanitizeDeck({ lanes: [], theme: { tokens: { bg: "red" } } }).theme === null);
  const slides = out.lanes[0].items[0].slides;
  assert("slide.theme kept and sanitized", slides[0].theme && slides[0].theme.tokens.bg === "#ffffff", J(slides[0].theme));
  assert("slide.theme with nothing valid is deleted", !own(slides[1], "theme"));
  assert("slide without theme stays without", !own(slides[2], "theme"));
  assert("theme is an allowlisted slide key", SAFE_SLIDE_KEYS.has("theme"));
  const withId = sanitizeSlide({ duration: 1, blocks: [], theme: { id: "pop", tokens: { bg: "#000" } } });
  assert("slide.theme drops a slide-level id", !own(withId.theme, "id") && withId.theme.tokens.bg === "#000000", J(withId.theme));
  assert("deck theme keeps its id", validateAndSanitizeDeck({ lanes: [], theme: { id: "pop", tokens: { bg: "#000" } } }).theme.id === "pop");
  assert("sanitizeSlide drops a non-object theme", !own(sanitizeSlide({ duration: 1, blocks: [], theme: "dark" }), "theme"));

  const stored = { lanes: [], theme: { tokens: { bg: "#ABC", fg: "expression(x)" }, fonts: { body: "nope" } } };
  resanitizeLoadedTheme(stored);
  assert("storage reload re-sanitizes theme", J(stored.theme) === J({ tokens: { bg: "#aabbcc" } }), J(stored.theme));
  const noKey = { lanes: [] };
  resanitizeLoadedTheme(noKey);
  assert("storage reload sets theme: null on a deck without one (no carry-over on LOAD)", own(noKey, "theme") && noKey.theme === null);

  const payload = localDeckPayload({ deckTitle: "T", lanes: [], branding: {}, guidelines: "", theme: out.theme });
  assert("local file payload carries theme when set", payload.theme === out.theme);
  assert("local file payload omits theme when unset", !own(localDeckPayload({ deckTitle: "T", lanes: [], theme: null }), "theme"));
}

// ── 4. resolveSlideTheme: merge order + render-time re-check ───────────
{
  const deckT = sanitizeTheme(GOOD);
  const r0 = resolveSlideTheme(null, undefined);
  assert("no theme: no tokens, FONT defaults", J(r0.tokens) === "{}" && J(r0.fonts) === J(FONT));
  const r1 = resolveSlideTheme(deckT, {});
  assert("deck theme tokens apply", r1.tokens.bg === "#0a0f1c" && r1.tokens.accent === "#3388ff");
  assert("deck theme fonts resolve to code stacks", r1.fonts.display === THEME_FONT_STACKS.get("plus-jakarta") && r1.fonts.mono === THEME_FONT_STACKS.get("jetbrains-mono"));
  const r2 = resolveSlideTheme(deckT, { theme: { tokens: { bg: "#ffffff" }, fonts: { display: "fraunces" } } });
  assert("slide override wins per key", r2.tokens.bg === "#ffffff" && r2.tokens.fg === "#e3e8ff", J(r2.tokens));
  assert("slide font override wins per role", r2.fonts.display === THEME_FONT_STACKS.get("fraunces") && r2.fonts.body === THEME_FONT_STACKS.get("dm-sans"));
  const r3 = resolveSlideTheme({ tokens: { bg: "url(x)", fg: "#FFF" }, fonts: { body: "x;}" } }, { theme: { tokens: { accent: ["#000"] } } });
  assert("unsanitized values never reach the output", J(r3.tokens) === J({ fg: "#ffffff" }) && r3.fonts.body === FONT.body, J(r3));
  const legacy = resolveSlideTheme(deckT, { bg: "#ffffff", color: "#0f172a", theme: { tokens: { line: "#cccccc" } } });
  assert("slide with its own palette: deck tokens not mixed in", J(legacy.tokens) === J({ line: "#cccccc" }), J(legacy.tokens));
  assert("slide with its own palette: deck fonts still apply", legacy.fonts.display === THEME_FONT_STACKS.get("plus-jakarta"));
  const gradOnly = resolveSlideTheme(deckT, { bgGradient: "linear-gradient(#000,#111)" });
  assert("bgGradient alone also keeps the slide palette", J(gradOnly.tokens) === "{}");
  const accentOnly = resolveSlideTheme(deckT, { accent: "#ff0000" });
  assert("accent alone does not opt out of the deck palette", accentOnly.tokens.bg === "#0a0f1c");
  assert("svg labels: no key without a theme body font", !own(r0.fonts, "svg") && !own(resolveSlideTheme({ fonts: { display: "serif" } }, {}).fonts, "svg"));
  assert("svg labels: theme body font sets svg", r1.fonts.svg === THEME_FONT_STACKS.get("dm-sans") && resolveSlideTheme(null, { theme: { fonts: { body: "serif" } } }).fonts.svg === THEME_FONT_STACKS.get("serif"));
  const allStacks = new Set([...THEME_FONT_STACKS.values(), ...Object.values(FONT)]);
  assert("every font output is a code-authored stack", Object.values(r2.fonts).every((f) => allStacks.has(f)));
}

// ── 5. Font delivery: one constant @import lists every theme web font ─────
{
  const m = /@import url\('(https:\/\/fonts\.googleapis\.com\/css2\?[^']+)'\)/.exec(importsSrc);
  assert("getCss has one constant Google Fonts @import", !!m && (importsSrc.match(/fonts\.googleapis\.com/g) || []).length === 1);
  const url = m ? m[1] : "";
  const generic = new Set(["sans-serif", "serif", "monospace", "system-ui", "-apple-system", "Segoe UI", "Roboto", "Georgia", "Times New Roman", "ui-monospace", "Menlo", "Consolas"]);
  const families = new Set();
  for (const stack of THEME_FONT_STACKS.values()) for (const f of stack.split(",")) { const n = f.trim().replace(/^'|'$/g, ""); if (!generic.has(n)) families.add(n); }
  for (const f of families) assert("@import loads theme font: " + f, url.includes("family=" + f.replace(/ /g, "+") + ":"));
  assert("@import URL has no template interpolation", m && !m[1].includes("${"));
}

console.log(`\nDeck theme: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
