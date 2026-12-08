// Deck sanitizer robustness (src/parts/part-imports.jsx).
//
// What this suite locks down: the deck sanitizers run on untrusted JSON and
// some of them run in the reducer, outside an error boundary. So they must be
//
//   1. TOTAL  - no input shape makes them throw (the only permitted throws are
//               the two documented whole-deck rejects of validateAndSanitizeDeck),
//   2. LINEAR - the work grows in proportion to the input size,
//   3. TYPED  - a scalar field leaves the sanitizer with its real type, or not
//               at all,
//   4. STABLE - valid decks keep their content.
//
// The linear-time rewrites must not change any result. Each one is compared
// with the implementation it replaced (kept below as the oracle) on a fixed
// corpus and on seeded random input.
//
// Harness: same technique as test_deck_key_allowlist.cjs (eval one slice of
// part-imports.jsx in a `new Function` sandbox; no build step, no browser, no
// DOM). The tests run in a child process with a hard timeout, so a sanitizer
// that does not end is reported as a failure and cannot hang CI.
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const CHILD_TIMEOUT_MS = 45000;
if (!process.argv.includes("--child")) {
  const r = spawnSync(process.execPath, [__filename, "--child"], { stdio: "inherit", timeout: CHILD_TIMEOUT_MS });
  if (r.status === null) {
    console.error(`\n❌ FAIL: the sanitizer tests did not end in ${CHILD_TIMEOUT_MS / 1000} s (time budget exceeded)`);
    process.exit(1);
  }
  process.exit(r.status);
}

// VELA_IMPORTS_SRC lets a developer point the suite at another copy of the part
// (for example the previous revision, to see the suite fail without the fix).
const importsPath = process.env.VELA_IMPORTS_SRC || path.join(__dirname, "..", "src/parts", "part-imports.jsx");
const importsSrc = fs.readFileSync(importsPath, "utf8");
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
const opt = (n) => `${n}: (typeof ${n} === "function" ? ${n} : undefined)`;
const combined = prelude + "\n" + importsSrc.slice(sliceStart, sliceEnd) + "\n" +
  "; return { sanitizeString, sanitizeSlide, sanitizeBlock, sanitizeItem, validateAndSanitizeDeck," +
  " sanitizeComment, sanitizeStudyNotes, sanitizeSession, sanitizeDeckTitle, sanitizeUrl, sanitizeStyle," +
  " sanitizeImageDataUri, cssColor, cssGradient, cssUrl, isSvgStyleSafe, scrubSubObject," +
  " resanitizeLoadedLanes, resanitizeLoadedBranding, resanitizeLoadedSession," +
  " SAFE_SLIDE_KEYS, SAFE_BLOCK_KEYS, SAFE_BLOCK_TYPES, defaultBranding, CSS_FETCH_SCHEME, SVG_VALUE_FNS, " +
  opt("deckText") + " };";
let API;
try {
  // eslint-disable-next-line no-new-func
  API = Function(combined)();
} catch (e) {
  console.error("FATAL: sandbox eval of part-imports slice failed:", (e && e.stack) || e);
  process.exit(1);
}
const {
  sanitizeString, sanitizeSlide, sanitizeBlock, validateAndSanitizeDeck, sanitizeComment,
  sanitizeStudyNotes, sanitizeSession, sanitizeDeckTitle, sanitizeUrl, sanitizeStyle, sanitizeImageDataUri,
  cssColor, cssGradient, cssUrl, isSvgStyleSafe, scrubSubObject, resanitizeLoadedLanes,
  resanitizeLoadedBranding, resanitizeLoadedSession, SAFE_SLIDE_KEYS, SAFE_BLOCK_KEYS, SAFE_BLOCK_TYPES,
  defaultBranding, CSS_FETCH_SCHEME, SVG_VALUE_FNS, deckText,
} = API;

let passed = 0, failed = 0;
const ok = (name) => { passed++; console.log(`  ✅ ${name}`); };
const fail = (name, why) => { failed++; console.log(`  ❌ ${name}${why ? " — " + why : ""}`); };
const check = (name, cond, why) => (cond ? ok(name) : fail(name, why));
const ms = (f) => { const t = process.hrtime.bigint(); f(); return Number(process.hrtime.bigint() - t) / 1e6; };
const bestOf3 = (f) => Math.min(ms(f), ms(f), ms(f));

// Seeded PRNG (mulberry32): the random cases are the same on each run.
function prng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const randomString = (rnd, alphabet, maxLen) => {
  const n = Math.floor(rnd() * (maxLen + 1));
  let s = "";
  for (let i = 0; i < n; i++) s += alphabet[Math.floor(rnd() * alphabet.length)];
  return s;
};

// ━━━ 1. sanitizeString: same output as the implementation it replaced ━━━
console.log("\n── sanitizeString: differential (oracle = previous implementation) ──");
// ORACLE. Verbatim copy of sanitizeString before v13.94. Do not "fix" it: it is
// the reference for the output. It is only called on short input.
function oracleSanitizeString(val, maxLen = 500) {
  if (typeof val !== "string") return "";
  let out = val.replace(/\u0000/g, "");
  let prev;
  do { prev = out; out = out.replace(/<[^>]*>/g, ""); } while (out !== prev);
  return out.replace(/<(?=[a-zA-Z!/])/g, "").slice(0, maxLen);
}
{
  const corpus = [
    "", "plain text", "a < b", "a > b", "a <b> c", "1 < 2 > 0", "<", ">", "<>", "><", "<<>>", "<<a>>", "<a<b>c>d<",
    "<b>bold</b>", "<!-- c -->x", "</x", "<!", "< a", "<a", "a<", "x<y<z", "x>y>z", "<<<<", ">>>>", "<a><", "><a",
    "\u0000", "<\u0000a>", "<\u0000", "a\u0000<\u0000/\u0000b", "<a\n>", "é<ü>ö", "<a href='x'>t</a> < 3",
    "<".repeat(300), "<a".repeat(150), ">".repeat(300), "<".repeat(100) + "a" + ">".repeat(100), "><".repeat(150),
    "x".repeat(700), "<i>".repeat(200) + "tail<",
  ];
  let bad = null;
  for (const s of corpus) for (const n of [500, 7, 0, 2000]) {
    if (!bad && sanitizeString(s, n) !== oracleSanitizeString(s, n)) bad = JSON.stringify(s.slice(0, 40)) + " maxLen " + n;
  }
  check(`fixed corpus: ${corpus.length} strings x 4 lengths give the oracle output`, !bad, "first difference: " + bad);

  const rnd = prng(0x5EED);
  const alphabet = ["<", ">", "/", "!", "a", " ", "\u0000"];
  const N = 40000;
  bad = null;
  for (let i = 0; i < N && !bad; i++) {
    const s = randomString(rnd, alphabet, 28);
    const n = [500, 500, 500, 5, 0][Math.floor(rnd() * 5)];
    if (sanitizeString(s, n) !== oracleSanitizeString(s, n)) bad = JSON.stringify(s) + " maxLen " + n;
  }
  check(`seeded random: ${N} strings give the oracle output`, !bad, "first difference: " + bad);
  check("non-string input gives an empty string", [null, undefined, 5, {}, [], true].every((v) => sanitizeString(v) === ""));
  check("default length cap stays 500", sanitizeString("x".repeat(900)).length === 500);
}

// ━━━ 2. isSvgStyleSafe: same result as the implementation it replaced ━━━
console.log("\n── isSvgStyleSafe: differential (oracle = previous implementation) ──");
{
  // ORACLE. Verbatim copy of the checks of isSvgStyleSafe before v13.94 (the
  // comments are left out). Only called on short input.
  function oracleIsSvgStyleSafe(css) {
    if (typeof css !== "string" || css.length > 5000) return false;
    if (css.indexOf("\\") !== -1) return false;
    if (css.indexOf("<") !== -1) return false;
    if (css.indexOf("]]>") !== -1) return false;
    if (css.indexOf("/*") !== -1) return false;
    if (/(?:^|;)\s*--/.test(css)) return false;
    if (/(?:var|attr|env)\s*\(/i.test(css)) return false;
    if (/expression\s*\(|behavior\s*:|-moz-binding/i.test(css)) return false;
    if (css.indexOf("@") !== -1) return false;
    if (css.indexOf("//") !== -1) return false;
    if (CSS_FETCH_SCHEME.test(css)) return false;
    if (/url\s*\(['"\s]*[^#'"\s]/i.test(css)) return false;
    const fnStr = css.match(/[a-z][\w-]*\s*\(\s*['"]/gi);
    if (fnStr && fnStr.some((m) => !/^url\s*\(/i.test(m))) return false;
    const fnNames = css.match(/[a-z][\w-]*(?=\s*\()/gi);
    if (fnNames && fnNames.some((n) => !SVG_VALUE_FNS.has(n.toLowerCase()))) return false;
    if (/(?:^|[;{}\s])(?:position|top|left|right|bottom|inset(?:-block|-inline)?(?:-start|-end)?|z-index|pointer-events)\s*:/i.test(css)) return false;
    if (/\b[\d.]+(?:vw|vh|vmin|vmax|vi|vb|dvw|dvh|dvi|dvb|svw|svh|lvw|lvh|cqw|cqh|cqi|cqb)\b/i.test(css)) return false;
    return true;
  }
  const fns = Array.from(SVG_VALUE_FNS);
  const corpus = [
    "", "fill:red", "fill:url(#a)", "fill: url( '#a' )", "fill:URL(\"#a\")", "x:calc(1px + 2px)", "a:b('c')", "1url('#x')",
    "-url('#x')", "xurl('#x')", "_a (", "a-b_c\t(\n'", "rgb(1,2,3) translate(4)", "a(b('", "9(", "-_(", "a (b", "a)(",
    "width:10vw", "width:1.5vh", "w:.5vmin", "a1vw", "a.vw", "..vw", " .vw", "1.vw", "1vwx", "1 vw", "1dvh;2cqi", "1.2.3vb",
    "x_1vw", "5VW", "1vi(", "rgb(1vw)", "é1vw", "1é", "a".repeat(200), "1.".repeat(100) + "vw", "a-".repeat(100) + "(",
    ...fns.map((f) => `x:${f}(1)`), ...fns.map((f) => `x:${f.toUpperCase()} ( 1.5 )`), ...fns.map((f) => `x:${f}('a')`), ...fns.map((f) => `x:1${f}(2vw)`),
  ];
  let accepted = corpus.filter((s) => isSvgStyleSafe(s)).length;
  let bad = corpus.find((s) => isSvgStyleSafe(s) !== oracleIsSvgStyleSafe(s));
  check(`fixed corpus: ${corpus.length} CSS strings give the oracle result (${accepted} accepted)`, bad === undefined && accepted > 10, "first difference: " + JSON.stringify(bad));
  const rnd = prng(0xC55);
  const alphabet = ["a", "u", "r", "l", "v", "w", "h", "d", "i", "x", "U", "W", "1", "7", ".", ".", "-", "_", "(", ")", "'", "\"", " ", " ", "\t", "\n",
    ";", ":", ",", "#", "é", "vw", "vw", "dvh", "cqi", "vmin", "vb", "1.5", "url(#", "url('#", "('", " (", ...fns.slice(0, 12), ...fns.slice(0, 12).map((f) => f + "(")];
  const N = 120000;
  bad = undefined; accepted = 0;
  for (let i = 0; i < N && bad === undefined; i++) {
    const s = randomString(rnd, alphabet, 12);
    const got = isSvgStyleSafe(s);
    if (got) accepted++;
    if (got !== oracleIsSvgStyleSafe(s)) bad = s;
  }
  check(`seeded random: ${N} CSS strings give the oracle result (${accepted} accepted)`, bad === undefined && accepted > N / 50, "first difference: " + JSON.stringify(bad) + ", accepted " + accepted);
}

// ━━━ 3. Totality: no input shape makes a sanitizer throw ━━━
console.log("\n── Totality: hostile shapes (no throw, each call inside the time budget) ──");
const CALL_BUDGET_MS = 1500;
const LONG = "<".repeat(120000);
const J = (text) => () => JSON.parse(text);
const nest = (open, close, n, leaf) => open.repeat(n) + leaf + close.repeat(n);
// Factories: each call gets a fresh value (the sanitizers may change nested input).
const HOSTILE = [
  J("null"), J("{}"), J('{"toString":1}'), J('{"valueOf":1}'), J('{"toString":1,"valueOf":1}'), J('{"toString":null}'),
  J('{"length":4294967295}'), J('{"text":{"toString":1}}'), J("[]"), J("[null]"), J("[[null]]"), J('[{"toString":1}]'),
  J('[1,"a",null,{},[]]'), J(nest("[", "]", 50, "null")), J(nest('{"items":[', "]}", 50, '{"toString":1}')),
  J(nest('{"blocks":[{"type":"grid","items":[', "]}]}", 50, "null")),
  J("1e999"), J("-1e999"), J("1e308"), J("-1e308"), J("-1"), J("0"), J("0.5"), J("5"), J("true"), J("false"),
  J('""'), J('"x"'), J('"30"'), J('"__proto__"'), () => NaN, () => undefined,
];
// Long text has its own section (after the shape sections), so a shape failure
// is reported before a slow sanitizer can use up the time budget.
const LONGS = [() => LONG, () => "<a".repeat(60000), () => "x".repeat(300000), () => [LONG], () => ({ text: LONG, label: LONG, title: LONG, value: LONG })];
const ALLOWED_DECK_REJECTS = new Set(["Invalid deck format", "Missing lanes array"]);
let calls = 0, slowest = 0, firstFailure = null;
function total(label, f, allowDeckReject) {
  calls++;
  const t = process.hrtime.bigint();
  try { f(); } catch (e) {
    if (!(allowDeckReject && e && ALLOWED_DECK_REJECTS.has(e.message))) {
      if (!firstFailure) firstFailure = `${label} threw ${e && e.name}`;
    }
  }
  const d = Number(process.hrtime.bigint() - t) / 1e6;
  if (d > slowest) slowest = d;
  if (d > CALL_BUDGET_MS && !firstFailure) firstFailure = `${label} took ${Math.round(d)} ms`;
}
function section(name, run) {
  calls = 0; slowest = 0; firstFailure = null;
  run();
  if (firstFailure) fail(`${name}: ${calls} calls`, firstFailure);
  else ok(`${name}: ${calls} calls, no throw, slowest ${Math.round(slowest)} ms`);
}
const ITEM_KEYS = ["text", "label", "title", "sublabel", "value", "date", "link", "icon", "items", "blocks", "style", "color", "bg", "_x"];
const TYPES = Array.from(SAFE_BLOCK_TYPES);

section("sanitizeBlock: each type x each allowlisted key", () => {
  for (const type of TYPES) for (const k of SAFE_BLOCK_KEYS) {
    if (k === "type") continue;
    HOSTILE.forEach((h, i) => total(`block ${type}.${k} #${i}`, () => sanitizeBlock({ type, [k]: h() })));
  }
  HOSTILE.forEach((h, i) => { total(`block #${i}`, () => sanitizeBlock(h())); total(`block type #${i}`, () => sanitizeBlock({ type: h() })); });
});
section("sanitizeBlock: list items, table cells, nested points", () => {
  for (const type of TYPES) HOSTILE.forEach((h, i) => {
    total(`${type} items[] #${i}`, () => sanitizeBlock({ type, items: [h(), h()] }));
    for (const k of ITEM_KEYS) total(`${type} items[].${k} #${i}`, () => sanitizeBlock({ type, items: [{ text: "t", [k]: h() }] }));
    total(`${type} items[].items[] #${i}`, () => sanitizeBlock({ type, items: [{ items: [h(), { text: "t", style: h(), color: h() }] }] }));
    total(`${type} quadrants[] #${i}`, () => sanitizeBlock({ type, quadrants: [h(), { title: h(), items: [h()] }] }));
    total(`${type} cells #${i}`, () => sanitizeBlock({ type, headers: [h(), "a"], rows: [h(), [h(), "b"]] }));
  });
});
section("sanitizeSlide: each allowlisted key, comments, study notes", () => {
  for (const k of SAFE_SLIDE_KEYS) HOSTILE.forEach((h, i) => {
    total(`slide.${k} #${i}`, () => sanitizeSlide({ [k]: h() }));
    total(`slide.${k}[] #${i}`, () => sanitizeSlide({ [k]: [h(), h()] }));
  });
  HOSTILE.forEach((h, i) => {
    total(`slide #${i}`, () => sanitizeSlide(h()));
    for (const k of ["id", "text", "anchor", "blockIndex", "status", "createdAt", "resolvedAt"]) {
      total(`comment.${k} #${i}`, () => sanitizeSlide({ comments: [{ text: "t", [k]: h() }] }));
    }
    total(`comment #${i}`, () => sanitizeComment(h()));
    for (const k of ["text", "diagram", "questions", "glossary"]) total(`studyNotes.${k} #${i}`, () => sanitizeStudyNotes({ text: "t", [k]: h() }));
    total(`studyNotes question #${i}`, () => sanitizeStudyNotes({ text: "t", questions: [h()], glossary: { a: h(), b: { definition: h(), url: h() } } }));
  });
});
section("validateAndSanitizeDeck: each level of the deck tree", () => {
  const slide = () => ({ blocks: [{ type: "text", text: "t" }], duration: 30 });
  HOSTILE.forEach((h, i) => {
    total(`deck #${i}`, () => validateAndSanitizeDeck(h()), true);
    total(`deck.lanes #${i}`, () => validateAndSanitizeDeck({ lanes: h() }), true);
    total(`lanes[] #${i}`, () => validateAndSanitizeDeck({ lanes: [h()] }));
    total(`items[] #${i}`, () => validateAndSanitizeDeck({ lanes: [{ items: [h()] }] }));
    total(`slides[] #${i}`, () => validateAndSanitizeDeck({ lanes: [{ items: [{ slides: [h(), slide()] }] }] }));
    total(`blocks[] #${i}`, () => validateAndSanitizeDeck({ lanes: [{ items: [{ slides: [{ blocks: [h()] }] }] }] }, { keepIds: true }));
    for (const k of ["id", "title", "collapsed", "items"]) total(`lane.${k} #${i}`, () => validateAndSanitizeDeck({ lanes: [{ items: [], [k]: h() }] }, { keepIds: true }));
    for (const k of ["id", "title", "notes", "comments", "status", "importance", "order", "slides", "createdAt", "presentCard"]) {
      total(`item.${k} #${i}`, () => validateAndSanitizeDeck({ lanes: [{ items: [{ slides: [slide()], [k]: h() }] }] }, { keepIds: true }));
    }
    for (const k of ["deckTitle", "guidelines", "session", "branding"]) total(`deck.${k} #${i}`, () => validateAndSanitizeDeck({ lanes: [], [k]: h() }));
    total(`session fields #${i}`, () => validateAndSanitizeDeck({ lanes: [], session: { start: h(), end: h() } }));
    for (const k of Object.keys(defaultBranding)) total(`branding.${k} #${i}`, () => validateAndSanitizeDeck({ lanes: [], branding: { [k]: h() } }));
  });
});
section("storage-reload path and the scalar helpers", () => {
  HOSTILE.forEach((h, i) => {
    total(`lanes #${i}`, () => resanitizeLoadedLanes(h()));
    total(`lanes[] #${i}`, () => resanitizeLoadedLanes([h(), { items: h() }, { items: [h(), { slides: h() }, { slides: [h(), { blocks: [h()] }] }] }]));
    total(`branding #${i}`, () => resanitizeLoadedBranding(h()));
    for (const k of Object.keys(defaultBranding).concat(["style", "_x"])) total(`branding.${k} #${i}`, () => resanitizeLoadedBranding({ [k]: h() }));
    total(`session #${i}`, () => { resanitizeLoadedSession(h()); resanitizeLoadedSession({ session: h() }); sanitizeSession(h()); });
    total(`scalar helpers #${i}`, () => {
      sanitizeString(h()); sanitizeDeckTitle(h()); sanitizeUrl(h()); sanitizeStyle(h()); sanitizeStyle({ color: h(), fontSize: h() });
      sanitizeImageDataUri(h()); cssColor(h()); cssGradient(h()); cssUrl(h()); isSvgStyleSafe(h()); scrubSubObject(h());
      scrubSubObject({ a: h(), style: h(), color: h() });
    });
  });
});

section("long text in each block, slide and deck field", () => {
  LONGS.forEach((h, i) => {
    for (const type of TYPES) {
      for (const k of SAFE_BLOCK_KEYS) if (k !== "type") total(`block ${type}.${k} long #${i}`, () => sanitizeBlock({ type, [k]: h() }));
      total(`${type} items long #${i}`, () => sanitizeBlock({ type, items: [h(), { items: [h()] }], headers: [h()], rows: [[h()]] }));
    }
    for (const k of SAFE_SLIDE_KEYS) total(`slide.${k} long #${i}`, () => sanitizeSlide({ [k]: h() }));
    total(`studyNotes long #${i}`, () => sanitizeStudyNotes({ text: h(), diagram: h(), questions: [h()], glossary: { a: { definition: h(), url: h() } } }));
    total(`deck long #${i}`, () => validateAndSanitizeDeck({ deckTitle: h(), guidelines: h(), lanes: [{ id: h(), title: h(), items: [{ id: h(), title: h(), notes: h(), comments: [{ text: h(), anchor: h() }], slides: [] }] }], branding: { footerLeft: h(), accentColor: h(), logo: h() } }));
    total(`helpers long #${i}`, () => { sanitizeDeckTitle(h()); sanitizeUrl(h()); sanitizeStyle({ color: h() }); sanitizeImageDataUri(h()); cssColor(h()); cssGradient(h()); cssUrl(h()); isSvgStyleSafe(h()); });
  });
});

// ━━━ 4. Type clamps: a scalar leaves the sanitizer with its real type ━━━
console.log("\n── Type clamps ──");
{
  if (typeof deckText !== "function") fail("shared total text coercion helper exists (deckText)");
  else {
    check("deckText keeps strings, numbers and booleans", deckText("a") === "a" && deckText(5) === "5" && deckText(0.5) === "0.5" && deckText(-1) === "-1" && deckText(true) === "true" && deckText(false) === "false");
    check("deckText gives an empty string for all other types",
      [null, undefined, {}, [], [1], { toString: 1 }, () => 1, Symbol("s"), NaN, Infinity, -Infinity].every((v) => deckText(v) === ""));
  }
  const slideTypes = (s) => {
    const bad = [];
    const is = (k, t) => { if (k in s && s[k] != null && typeof s[k] !== t) bad.push(k); }; // null / undefined = unset
    is("duration", "number"); is("timeLock", "boolean"); is("layout", "string"); is("align", "string");
    is("verticalAlign", "string"); is("image", "string"); is("notes", "string"); is("speakerNotes", "string");
    for (const k of ["blocks", "L", "R", "bullets", "comments"]) if (k in s && !Array.isArray(s[k])) bad.push(k);
    if ("duration" in s && !(Number.isFinite(s.duration) && s.duration >= 0 && s.duration <= 86400)) bad.push("duration range");
    if (Array.isArray(s.bullets) && s.bullets.some((b) => typeof b !== "string")) bad.push("bullets[]");
    return bad;
  };
  let bad = null;
  for (const k of ["duration", "timeLock", "layout", "align", "verticalAlign", "image", "notes", "speakerNotes", "blocks", "L", "R", "bullets", "comments"]) {
    HOSTILE.forEach((h, i) => {
      for (const v of [h(), [h()]]) {
        let out; try { out = sanitizeSlide({ [k]: v }); } catch (_) { out = null; }
        const b = out ? slideTypes(out) : ["threw"];
        if (b.length && !bad) bad = `slide.${k} #${i}: ${b.join(",")}`;
      }
    });
  }
  check("slide scalars and arrays leave sanitizeSlide with their real type, or not at all", !bad, bad);
  const s = sanitizeSlide({ duration: 45, timeLock: true, layout: "cols", align: "center", verticalAlign: "bottom", blocks: [], L: [], R: [], bullets: ["a", 5], notes: 7, speakerNotes: "n" });
  check("valid slide scalars are kept as is",
    s.duration === 45 && s.timeLock === true && s.layout === "cols" && s.align === "center" && s.verticalAlign === "bottom"
    && Array.isArray(s.blocks) && Array.isArray(s.L) && Array.isArray(s.R) && s.bullets.join("|") === "a|5" && s.notes === "7" && s.speakerNotes === "n",
    JSON.stringify(s));
  check("a numeric-string duration becomes a number; a negative one is clamped",
    sanitizeSlide({ duration: "30" }).duration === 30 && sanitizeSlide({ duration: -5 }).duration === 0 && sanitizeSlide({ duration: 1e9 }).duration === 86400);
  check("timeLock false is kept (boolean)", sanitizeSlide({ timeLock: false }).timeLock === false);

  bad = null;
  for (const type of TYPES) for (const k of SAFE_BLOCK_KEYS) {
    if (k === "type") continue;
    HOSTILE.forEach((h, i) => {
      let out; try { out = sanitizeBlock({ type, [k]: h() }); } catch (_) { out = undefined; }
      if (out === undefined) { if (!bad) bad = `${type}.${k} #${i} threw`; return; }
      if (!out || !(k in out)) return;
      const v = out[k];
      const container = k === "style" ? (v && typeof v === "object" && !Array.isArray(v)) : Array.isArray(v);
      const containerKey = ["style", "items", "quadrants", "headers", "rows"].includes(k);
      if (v !== null && typeof v === "object" && !(containerKey && container) && !bad) bad = `${type}.${k} #${i} kept ${Array.isArray(v) ? "an array" : "an object"}`;
    });
  }
  check("block scalar keys never keep an object or an array; container keys keep only their container type", !bad, bad);
  const t = sanitizeBlock({ type: "table", headers: ["h", 2, true, null, {}], rows: [["c", 3, false, null, [1]]] });
  check("table cells: text, number and boolean keep their text; other types give an empty cell",
    t && t.headers.join("|") === "h|2|true||" && t.rows[0].join("|") === "c|3|false||", JSON.stringify(t));
  check("metric value: number keeps its text", sanitizeBlock({ type: "metric", value: 42 }).value === "42");

  const B = (b) => validateAndSanitizeDeck({ lanes: [], branding: b }).branding;
  const inRange = (b) => b.accentHeight >= 0 && b.accentHeight <= 20 && b.logoSize >= 20 && b.logoSize <= 120 && b.footerSize >= 6 && b.footerSize <= 16
    && b.imgMaxWidth >= 300 && b.imgMaxWidth <= 960 && b.imgQuality >= 0.15 && b.imgQuality <= 0.85;
  const NUMS = [-1e308, -1, 0, 0.5, 5, 1e308, Infinity, -Infinity, NaN, "7", null, {}, [], true];
  check("branding numbers on import: both bounds, finite, number type",
    NUMS.every((n) => inRange(B({ accentHeight: n, logoSize: n, footerSize: n, imgMaxWidth: n, imgQuality: n }))));
  check("branding numbers on storage reload: both bounds, finite, number type",
    NUMS.every((n) => inRange(resanitizeLoadedBranding({ accentHeight: n, logoSize: n, footerSize: n, imgMaxWidth: n, imgQuality: n }))));
  const vb = B({ accentHeight: 6, logoSize: 80, footerSize: 12, imgMaxWidth: 700, imgQuality: 0.6 });
  check("valid branding numbers are kept as is", vb.accentHeight === 6 && vb.logoSize === 80 && vb.footerSize === 12 && vb.imgMaxWidth === 700 && vb.imgQuality === 0.6);
  const rb = resanitizeLoadedBranding({ enabled: true });
  check("storage reload adds no branding key that the stored object did not carry", JSON.stringify(rb) === '{"enabled":true}', JSON.stringify(rb));
}

// ━━━ 5. Valid decks keep their content ━━━
// The full old-against-new comparison of the sanitized output of each example
// deck was made when the clamps were added (identical output). This check
// keeps the property for the fields that the clamps touch.
console.log("\n── Example decks keep their content ──");
{
  const root = path.join(__dirname, "..");
  const files = [];
  for (const d of ["examples", "skills/vela-slides/examples"]) {
    for (const f of fs.readdirSync(path.join(root, d))) if (/\.(vela|json)$/.test(f)) files.push(path.join(d, f));
  }
  const CLAMPED = ["duration", "timeLock", "layout", "align", "verticalAlign", "notes", "speakerNotes", "bullets"];
  let slides = 0, blocks = 0, bad = null;
  const blockKept = (raw, out, where) => {
    blocks++;
    if (!out) { bad = bad || `${where}: block dropped`; return; }
    for (const k of Object.keys(raw)) {
      if (!SAFE_BLOCK_KEYS.has(k) || raw[k] === null || typeof raw[k] !== "object") continue;
      if (k === "style" ? false : !(k in out)) bad = bad || `${where}: block key ${k} dropped`;
    }
    if (raw.type === "grid" && Array.isArray(raw.items)) raw.items.forEach((cell, ci) => (cell.blocks || []).forEach((b, bi) => blockKept(b, out.items[ci].blocks[bi], `${where}/cell${ci}/${bi}`)));
  };
  for (const f of files) {
    const deck = JSON.parse(fs.readFileSync(path.join(root, f), "utf8"));
    if (!deck || !Array.isArray(deck.lanes)) continue; // compact / turbo decks are expanded by the app before this point
    deck.lanes.forEach((lane, li) => (lane.items || []).forEach((item, ii) => (item.slides || []).forEach((raw, si) => {
      slides++;
      const where = `${f} L${li + 1}/I${ii + 1}/S${si + 1}`;
      const out = sanitizeSlide(JSON.parse(JSON.stringify(raw)));
      for (const k of CLAMPED) if (JSON.stringify(out[k]) !== JSON.stringify(raw[k])) bad = bad || `${where}: ${k} changed`;
      for (const k of ["blocks", "L", "R"]) {
        if (!Array.isArray(raw[k])) continue;
        if (!Array.isArray(out[k]) || out[k].length !== raw[k].length) { bad = bad || `${where}: ${k} length changed`; continue; }
        raw[k].forEach((b, bi) => blockKept(b, out[k][bi], `${where}/${k}${bi}`));
      }
      if (JSON.stringify(sanitizeSlide(JSON.parse(JSON.stringify(out)))) !== JSON.stringify(out)) bad = bad || `${where}: second sanitize pass changed the slide`;
    })));
  }
  check(`${files.length} example decks, ${slides} slides, ${blocks} blocks: clamped fields unchanged, sanitize is stable`, slides > 0 && !bad, bad || "no slides found");
}

// ━━━ 6. Time budget: the work grows in proportion to the input size ━━━
console.log("\n── Time budget ──");
{
  const BUDGET_MS = 200;
  const M = 1000000;
  const shapes = {
    "open run": "<".repeat(2 * M),
    "open tag run": "<a".repeat(M),
    "nested": "<".repeat(M) + "a" + ">".repeat(M),
    "close-open pairs": "><".repeat(M),
    "tags then open run": "<b>".repeat(300000) + "<".repeat(M),
    "NUL run": "\u0000<".repeat(M),
  };
  for (const [name, s] of Object.entries(shapes)) {
    const t = bestOf3(() => sanitizeString(s, 500));
    check(`sanitizeString, 2 MB input (${name}): ${Math.round(t)} ms (budget ${BUDGET_MS} ms)`, t < BUDGET_MS);
  }
  const css = ["a".repeat(5000), "a-".repeat(2500), "1.".repeat(2500), "_1".repeat(2500), ("a".repeat(60) + " ").repeat(80)];
  const t = bestOf3(() => { for (let i = 0; i < 40; i++) for (const c of css) isSvgStyleSafe(c); });
  check(`isSvgStyleSafe, 200 calls at the 5000-character cap: ${Math.round(t)} ms (budget ${BUDGET_MS} ms)`, t < BUDGET_MS);
  const big = "<".repeat(150000);
  const deck = () => ({ deckTitle: big, guidelines: big, lanes: [{ title: big, items: [{ title: big, notes: big, slides: [
    { title: big, notes: big, speakerNotes: big, bullets: [big], blocks: [{ type: "text", text: big }, { type: "table", headers: [big], rows: [[big]] }, { type: "bullets", items: [big, { text: big }] }] },
  ] }] }], branding: { footerLeft: big, accentColor: big } });
  const td = bestOf3(() => validateAndSanitizeDeck(deck()));
  check(`validateAndSanitizeDeck, deck with long hostile text fields: ${Math.round(td)} ms (budget ${BUDGET_MS} ms)`, td < BUDGET_MS);
}

console.log(`\n${failed === 0 ? "✅" : "❌"} sanitizer robustness: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
