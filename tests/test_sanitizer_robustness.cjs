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
  ["deckText", "sanitizeBranding", "isPlainDeckObject", "isReservedObjectKey"].map(opt).join(", ") + " };";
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
  defaultBranding, CSS_FETCH_SCHEME, SVG_VALUE_FNS, deckText, sanitizeBranding, isPlainDeckObject,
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
// ORACLE. sanitizeString before v13.94, in its slow and clear form. Do not
// "fix" it: it is the reference for the output. It is only called on short input.
//   previous = true  : the verbatim previous implementation. Its last step is
//                      ONE pass, so a tag opener can stay in the output.
//   previous = false : the same, with the last step repeated until stable.
// The contract: new output = previous output, except that no tag opener stays.
const TAG_OPENER = /<[a-zA-Z!\/]/;
function oracleSanitizeString(val, maxLen = 500, previous = false) {
  if (typeof val !== "string") return "";
  let out = val.replace(/\u0000/g, "");
  let prev;
  do { prev = out; out = out.replace(/<[^>]*>/g, ""); } while (out !== prev);
  do { prev = out; out = out.replace(/<(?=[a-zA-Z!/])/g, ""); } while (!previous && out !== prev);
  return out.slice(0, maxLen);
}
// One string against the contract; returns a text for the first defect, or null.
function sanitizeStringDefect(s, n) {
  const out = sanitizeString(s, n);
  if (TAG_OPENER.test(out)) return "a tag opener stays";
  if (out !== oracleSanitizeString(s, n)) return "not the oracle output";
  const before = oracleSanitizeString(s, 1e9, true);
  if (!TAG_OPENER.test(before) && sanitizeString(s, 1e9) !== before) return "not the previous output";
  return null;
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
    const d = bad ? null : sanitizeStringDefect(s, n);
    if (d) bad = d + ": " + JSON.stringify(s.slice(0, 40)) + " maxLen " + n;
  }
  check(`fixed corpus: ${corpus.length} strings x 4 lengths give the oracle output`, !bad, "first defect: " + bad);
  check("a bare '<' (math) is kept", sanitizeString("a < b") === "a < b" && sanitizeString("1 << 2") === "1 << 2" && sanitizeString("x <= y") === "x <= y");

  // Exhaustive: each string of length 0..6 over the alphabet of the grammar.
  const letters = ["<", ">", "/", "!", "a", " ", "\u0000"];
  let count = 0;
  bad = null;
  const walk = (prefix, left) => {
    if (bad) return;
    count++;
    const d = sanitizeStringDefect(prefix, 500);
    if (d) { bad = d + ": " + JSON.stringify(prefix); return; }
    if (left > 0) for (const c of letters) walk(prefix + c, left - 1);
  };
  walk("", 6);
  check(`exhaustive: ${count} short strings give the oracle output and keep no tag opener`, !bad, "first defect: " + bad);

  const rnd = prng(0x5EED);
  const alphabet = ["<", ">", "/", "!", "a", " ", "\u0000"];
  const N = 40000;
  bad = null;
  for (let i = 0; i < N && !bad; i++) {
    const s = randomString(rnd, alphabet, 28);
    const n = [500, 500, 500, 5, 0][Math.floor(rnd() * 5)];
    const d = sanitizeStringDefect(s, n);
    if (d) bad = d + ": " + JSON.stringify(s) + " maxLen " + n;
  }
  check(`seeded random: ${N} strings give the oracle output and keep no tag opener`, !bad, "first defect: " + bad);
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

// ━━━ 4b. Complete clamps: containers, list elements, branding, reserved names ━━━
// Structural cases only (wrong JSON types, reserved key names, counts, depth).
console.log("\n── Complete clamps: containers, list elements, branding, reserved names ──");
{
  const RESERVED = ["__proto__", "constructor", "prototype"];
  const ownReserved = (o) => RESERVED.filter((k) => Object.prototype.hasOwnProperty.call(o, k));
  const plain = (v) => !!v && typeof v === "object" && !Array.isArray(v);
  const scalar = (v) => v === null || typeof v === "string" || typeof v === "boolean" || (typeof v === "number" && Number.isFinite(v));
  const WRONG = [() => 5, () => 0, () => "x", () => "", () => true, () => false, () => ({ a: 1 }), J('{"toString":1}'), J('{"length":3}')];

  // Container keys.
  let bad = null;
  for (const type of TYPES) for (const k of ["items", "quadrants", "headers", "rows", "style"]) WRONG.concat(k === "style" ? [() => [1]] : []).forEach((w, i) => {
    const out = sanitizeBlock({ type, [k]: w() });
    if (out && k in out && !bad) bad = `${type}.${k} #${i} kept ${JSON.stringify(out[k])}`;
  });
  check("a container key with a value of the wrong type is deleted (each type, each container key)", !bad, bad);
  bad = null;
  for (const type of TYPES) {
    if (type === "table") continue;
    const out = sanitizeBlock({ type, headers: ["h"], rows: [["c"]] });
    if (("headers" in out || "rows" in out) && !bad) bad = type;
  }
  check("headers / rows are deleted on each block type that is not a table", !bad, bad);
  let deep = "x";
  for (let i = 0; i < 5000; i++) deep = [deep];
  const deepBlocks = [
    sanitizeBlock({ type: "text", text: "t", rows: deep, headers: deep }),
    sanitizeBlock({ type: "table", headers: [deep], rows: [[deep], deep] }),
    sanitizeBlock({ type: "flow", items: [{ label: "a", extra: deep, items: deep }], quadrants: deep }),
  ];
  let serial = true;
  try { JSON.stringify(deepBlocks); } catch (_) { serial = false; }
  check("deep nesting in rows, headers and list elements does not stay: the result serializes", serial);
  const tb = sanitizeBlock({ type: "table", headers: [["a"]], rows: [[["b"], { c: 1 }, "d"]] });
  check("table cells are text only", tb.headers[0] === "" && tb.rows[0].join("|") === "||d", JSON.stringify(tb));

  // List elements: one rule for items and quadrants on each block type.
  const elementDefect = (el, where) => {
    if (typeof el === "string") return null;
    if (!plain(el)) return `${where} is ${el === null ? "null" : Array.isArray(el) ? "an array" : typeof el}`;
    if (ownReserved(el).length) return `${where} keeps a reserved key`;
    for (const k of Object.keys(el)) {
      const v = el[k];
      if (k === "items" || k === "blocks") { if (!Array.isArray(v)) return `${where}.${k} is not an array`; }
      else if (k === "style") { if (!plain(v)) return `${where}.style is not an object`; }
      else if (!scalar(v)) return `${where}.${k} is not a scalar`;
      else if ((k === "icon" || k === "link" || k === "href") && typeof v !== "string") return `${where}.${k} is not a string`;
      if (k === "items") for (const sub of v) { const d = elementDefect(sub, where + ".items[]"); if (d) return d; }
    }
    return null;
  };
  const FIELDS = ["icon", "text", "label", "title", "value", "drop", "status", "date", "sublabel", "link", "href", "items", "style", "blocks", "extra"];
  const hostileElements = () => {
    const els = HOSTILE.map((h) => h());
    for (const h of HOSTILE) for (const f of FIELDS) els.push({ text: "t", [f]: h() });
    els.push(JSON.parse('{"text":"t","__proto__":{"text":"p"},"constructor":{"a":1},"prototype":1}'));
    els.push({ text: "t", items: HOSTILE.map((h) => h()).concat([JSON.parse('{"text":"t","__proto__":{"a":1},"icon":{"a":1},"link":{"a":1}}')]) });
    return els;
  };
  bad = null;
  for (const type of TYPES) for (const list of ["items", "quadrants"]) {
    const els = hostileElements();
    // One element in each block: the count caps must not hide an element.
    for (let i = 0; i < els.length && !bad; i++) {
      const out = sanitizeBlock({ type, [list]: [els[i]] });
      for (const el of out[list] || []) { const d = elementDefect(el, `${type}.${list}[] #${i}`); if (d && !bad) bad = d; }
    }
  }
  check("list elements (items, quadrants, nested items) on each block type: plain objects or text, scalar fields, no reserved keys", !bad, bad);
  bad = null;
  for (const type of TYPES) {
    const many = () => Array.from({ length: 500 }, (_, i) => ({ text: "t" + i, title: "t", label: "l", items: Array.from({ length: 500 }, () => "p") }));
    const out = sanitizeBlock({ type, items: many(), quadrants: many() });
    const n = (out.items || []).length, q = (out.quadrants || []).length;
    const inner = Math.max(0, ...(out.items || []).concat(out.quadrants || []).map((e) => (e && Array.isArray(e.items) ? e.items.length : 0)));
    if ((n > 200 || q > 200 || inner > 200) && !bad) bad = `${type}: ${n} items, ${q} quadrants, ${inner} nested`;
  }
  check("list counts are capped on each block type (items, quadrants and nested items <= 200)", !bad, bad);
  // No cap or limit is lower than before v13.94: a reload must not cut content
  // that the editor wrote. A list or key that had a limit keeps exactly that
  // limit; one that had no limit gets a generous one.
  {
    const long = "x".repeat(1500);
    const els = (n, o) => Array.from({ length: n }, () => ({ ...o }));
    const flow = sanitizeBlock({ type: "flow", gateLabel: long, items: [{ label: "y".repeat(300), note: long, items: els(30, { text: long }) }] });
    const cell = sanitizeBlock({ type: "grid", items: [{ title: long, label: long, blocks: [] }] }).items[0];
    const prog = sanitizeBlock({ type: "progress", items: [{ label: "a", text: long, value: 5 }] }).items[0];
    const head = sanitizeBlock({ type: "heading", text: "t", items: els(150, { label: long }) });
    const mat = sanitizeBlock({ type: "matrix", quadrants: els(10, { title: long, items: Array.from({ length: 30 }, () => long) }) });
    const cmp = sanitizeBlock({ type: "comparison", items: els(6, { title: "z".repeat(300), items: els(12, { text: "w".repeat(600) }) }) });
    check("limits are not lower than before: a key or list with no limit before keeps 1,500 characters and 150 elements",
      flow.gateLabel === long && flow.items[0].note === long && flow.items[0].items.length === 30 && flow.items[0].items[0].text === long
      && cell.title === long && cell.label === long && prog.text === long && head.items.length === 150 && head.items[0].label === long
      && mat.quadrants.length === 10 && mat.quadrants[9].title === long && mat.quadrants[0].items.length === 30 && mat.quadrants[0].items[0] === long);
    check("limits that the type had before stay the same (flow label 200; comparison: 4 sides, title 200, 10 points of 500)",
      flow.items[0].label.length === 200 && cmp.items.length === 4 && cmp.items[0].title.length === 200 && cmp.items[0].items.length === 10 && cmp.items[0].items[0].text.length === 500);
  }
  // A boolean on a list-element TEXT key is dropped; a boolean flag stays.
  {
    const e = sanitizeBlock({ type: "flow", items: [{ label: true, title: false, text: true, sublabel: true, date: false, checked: true, done: false, highlight: true, gate: true, bold: true, rounded: false }] }).items[0];
    const pv = sanitizeBlock({ type: "progress", items: [{ label: true, value: false }] }).items[0];
    check("list element: a boolean on a text key is dropped; boolean flags (checked, done, highlight, gate, bold, rounded) stay",
      !["label", "title", "text", "sublabel", "date"].some((k) => k in e) && e.checked === true && e.done === false && e.highlight === true && e.gate === true && e.bold === true && e.rounded === false
      && !("label" in pv) && !("value" in pv), JSON.stringify([e, pv]));
  }
  const mq = sanitizeBlock({ type: "matrix", quadrants: [{ title: "<b>T</b>", link: "ftp://example.com/x", items: ["<i>p</i>", { text: "<u>q</u>", link: "ftp://example.com/y" }] }, null, "s", 5] });
  check("matrix quadrants: text is tag-stripped, links go through the URL gate, wrong-type quadrants become empty ones",
    mq.quadrants.length === 4 && mq.quadrants[0].title === "T" && mq.quadrants[0].link === "" && mq.quadrants[0].items[0] === "p"
    && mq.quadrants[0].items[1].text === "q" && mq.quadrants[0].items[1].link === "" && [1, 2, 3].every((i) => JSON.stringify(mq.quadrants[i]) === "{}"), JSON.stringify(mq));
  const keep = { type: "funnel", items: [{ label: "A", value: 124000, drop: "-5%", highlight: true, icon: "Zap", link: "https://example.com/", color: "#ff0000", note: null }] };
  check("a valid list element is kept as is", JSON.stringify(sanitizeBlock(JSON.parse(JSON.stringify(keep)))) === JSON.stringify(keep), JSON.stringify(sanitizeBlock(JSON.parse(JSON.stringify(keep)))));
  check("a list element icon is a short string or nothing",
    !("icon" in sanitizeBlock({ type: "flow", items: [{ label: "a", icon: "x".repeat(65) }] }).items[0]) && sanitizeBlock({ type: "flow", items: [{ label: "a", icon: "Zap" }] }).items[0].icon === "Zap");
  const pr = sanitizeBlock({ type: "progress", items: [{ label: "a", value: 250 }, { label: "b", value: -3 }, { label: "c", value: "70%" }] }).items;
  check("progress values keep their rule (number 0..100, or short text)", pr[0].value === 100 && pr[1].value === 0 && pr[2].value === "70%");
  const cells = sanitizeBlock({ type: "grid", items: ["x", ["a"], 5, null, { blocks: [{ type: "text", text: "t" }] }] }).items;
  check("grid: a string, array, number or null cell gives an empty cell; a valid cell keeps its blocks",
    cells.length === 5 && [0, 1, 2, 3].every((i) => JSON.stringify(cells[i]) === '{"blocks":[]}') && cells[4].blocks.length === 1 && cells[4].blocks[0].text === "t", JSON.stringify(cells));

  // Block scalars: the type rule does not depend on truthiness.
  const b0 = sanitizeBlock({ type: "text", text: 0, title: false, label: "", link: 0, caption: true, value: 0 });
  check("block text keys: a number keeps its text, a boolean is deleted, an empty string stays; a link that is not a string is deleted",
    b0.text === "0" && !("title" in b0) && b0.label === "" && !("link" in b0) && !("caption" in b0), JSON.stringify(b0));
  const ir = sanitizeBlock({ type: "icon-row", items: [{ title: "a", value: 0 }, { title: "b", value: 5 }] }).items;
  check("`value`: the number 0 stays the number 0 (block and icon-row element); other numbers give their text",
    b0.value === 0 && sanitizeBlock({ type: "metric", value: 42 }).value === "42" && ir[0].value === 0 && ir[1].value === "5", JSON.stringify([b0, ir]));
  const TOKENS = ["lang", "name", "icon", "gateIcon", "leftIcon", "rightIcon", "iconShape", "align", "fit", "direction", "connectorStyle", "loopStyle", "variant"];
  const SIZES = ["size", "weight", "titleSize", "textSize", "labelSize", "sublabelSize", "captionSize"];
  bad = null;
  for (const type of TYPES) for (const k of TOKENS.concat(SIZES)) {
    const isSize = SIZES.includes(k);
    for (const v of [5, 0, true, false, "constructor", "toString", "__proto__", "x".repeat(65)]) {
      const out = sanitizeBlock({ type, [k]: v });
      const kept = k in out;
      const want = isSize && typeof v === "number";
      if (kept !== want && !bad) bad = `${type}.${k} = ${JSON.stringify(v)} ${kept ? "kept" : "deleted"}`;
    }
    if (sanitizeBlock({ type, [k]: "left" })[k] !== "left" && !bad) bad = `${type}.${k} lost a valid token`;
  }
  check("block token keys: a short string that is not a reserved name (size keys: or a number); all other values are deleted", !bad, bad);
  for (const k of ["xLeft", "xRight", "yTop", "yBottom", "gateLabel", "dividerLabel", "leftLabel", "rightLabel"]) {
    const out = sanitizeBlock({ type: "matrix", [k]: "<b>A</b>" });
    if (out[k] !== "A" && !bad) bad = k;
  }
  check("block label keys are tag-stripped text", !bad, bad);

  // Slide scalars.
  const s0 = sanitizeSlide({ title: 0, subtitle: false, quote: 5, author: {}, notes: false, speakerNotes: true });
  check("slide text scalars of the wrong type are deleted (also 0 and false); boolean notes are deleted",
    ["title", "subtitle", "quote", "author", "notes", "speakerNotes"].every((k) => !(k in s0)), JSON.stringify(s0));
  const s1 = sanitizeSlide({ title: "", subtitle: "s", notes: "n", speakerNotes: 3 });
  check("valid slide text scalars are kept", s1.title === "" && s1.subtitle === "s" && s1.notes === "n" && s1.speakerNotes === "3");
  check("slide keyword: upper case, a 40-character token and a reserved name are deleted",
    !("layout" in sanitizeSlide({ layout: "Cols" })) && !("layout" in sanitizeSlide({ layout: "a".repeat(40) }))
    && !("align" in sanitizeSlide({ align: "constructor" })) && sanitizeSlide({ layout: "a".repeat(32) }).layout.length === 32);
  const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==";
  check("slide image: a network or relative source is deleted; an inline raster image is kept",
    !("image" in sanitizeSlide({ image: "https://example.com/a.png" })) && !("image" in sanitizeSlide({ image: "a.png" }))
    && !("image" in sanitizeSlide({ image: "/img/a.png" })) && sanitizeSlide({ image: PNG }).image === PNG);

  // Comments and modules.
  const cm = (c) => sanitizeComment(Object.assign({ text: "t" }, c));
  check("comment blockIndex: a small non-negative integer, or null",
    cm({ blockIndex: 2 }).blockIndex === 2 && cm({ blockIndex: 0 }).blockIndex === 0
    && [1.5, -1, 1e308, 1e9, "2", NaN, Infinity].every((v) => cm({ blockIndex: v }).blockIndex === null));
  check("comment id: a reserved name is replaced", RESERVED.concat(["toString"]).every((id) => cm({ id }).id !== id) && cm({ id: "c_1" }).id === "c_1");
  const ord = (o) => validateAndSanitizeDeck({ lanes: [{ items: [{ title: "m", order: o, slides: [] }] }] }).lanes[0].items[0].order;
  check("module order: finite and in range", ord(3) === 3 && ord(-2) === -2 && ord(1e308) === 1e6 && ord(-1e308) === -1e6 && ord("4") === 0 && ord(Infinity) === 0 && ord(NaN) === 0);

  // Reserved names on the study-notes and storage-reload paths.
  const sn = sanitizeStudyNotes(JSON.parse('{"text":"t","glossary":{"__proto__":{"definition":"d"},"constructor":{"definition":"d"},"prototype":{"definition":"d"},"term":{"definition":"d"}}}'));
  check("study-notes glossary: reserved names are not used as keys; the prototype of the result does not change",
    Object.getPrototypeOf(sn.glossary) === Object.prototype && JSON.stringify(Object.keys(sn.glossary)) === '["term"]', JSON.stringify(sn));
  const ll = resanitizeLoadedLanes(JSON.parse('[{"__proto__":{"x":1},"constructor":1,"id":"l1","title":"L","items":[{"__proto__":{"y":1},"prototype":2,"id":"i1","title":"M","order":1,"slides":[{"title":"s"}]},{"__proto__":{"z":1},"id":"i2"}]}]'));
  check("storage reload: lanes and modules keep no reserved key; their other fields stay",
    ownReserved(ll[0]).length === 0 && ll[0].items.every((it) => ownReserved(it).length === 0 && Object.getPrototypeOf(it) === Object.prototype)
    && ll[0].id === "l1" && ll[0].title === "L" && ll[0].items[0].id === "i1" && ll[0].items[0].order === 1 && ll[0].items[0].slides[0].title === "s" && ll[0].items[1].id === "i2", JSON.stringify(ll));

  // Branding: one sanitizer on the three doors (import, storage reload, reducer).
  const reducerSrc = fs.readFileSync(path.join(__dirname, "..", "src/parts", "part-reducer.jsx"), "utf8");
  const m = /case "SET_BRANDING": \{([\s\S]*?)\n    \}/.exec(reducerSrc);
  let setBranding = null;
  // The real case body of the reducer, with the real helpers of the part.
  // eslint-disable-next-line no-new-func
  try { setBranding = Function("state", "a", "sanitizeBranding", "isPlainDeckObject", m[1]); } catch (_) { setBranding = null; }
  if (!setBranding || typeof sanitizeBranding !== "function") fail("the SET_BRANDING reducer case and the shared branding sanitizer can be loaded");
  else {
    const DOORS = {
      "import": (b) => validateAndSanitizeDeck({ lanes: [], branding: b }).branding,
      "storage reload": (b) => resanitizeLoadedBranding(b),
      "reducer": (b) => setBranding({ branding: { ...defaultBranding } }, { branding: b }, sanitizeBranding, isPlainDeckObject).branding,
    };
    const POS = ["top-left", "top-right", "bottom-left", "bottom-right"];
    const brandingDefect = (b) => {
      if (!plain(b)) return "not an object";
      for (const k of Object.keys(b)) if (!(k in defaultBranding)) return "unknown key " + k;
      if ("logoPosition" in b && !POS.includes(b.logoPosition)) return "logoPosition";
      for (const k of ["footerLeft", "footerCenter", "footerRight", "footerBg", "footerColor", "accentColor"]) if (k in b && typeof b[k] !== "string") return k;
      for (const k of ["enabled", "accentBar"]) if (k in b && typeof b[k] !== "boolean") return k;
      if ("logo" in b && b.logo !== null && !(typeof b.logo === "string" && b.logo.startsWith("data:image/"))) return "logo";
      const rng = { accentHeight: [0, 20], logoSize: [20, 120], footerSize: [6, 16], imgMaxWidth: [300, 960], imgQuality: [0.15, 0.85] };
      for (const k in rng) if (k in b && !(typeof b[k] === "number" && b[k] >= rng[k][0] && b[k] <= rng[k][1])) return k;
      return null;
    };
    for (const [door, f] of Object.entries(DOORS)) {
      bad = null;
      const inputs = HOSTILE.map((h) => h());
      for (const k of Object.keys(defaultBranding).concat(["extra", "_private", "--x", "__proto__"])) for (const h of HOSTILE) inputs.push(JSON.parse(JSON.stringify({ [k]: h() === undefined ? null : h() }) || "{}"));
      inputs.push({ logoPosition: 5, footerLeft: { a: 1 }, footerCenter: [1], footerRight: 7, accentColor: {}, logo: 5, enabled: "yes", accentBar: 0 });
      inputs.push("text", 5, true, [1]);
      inputs.forEach((x, i) => {
        let out, threw = false;
        try { out = f(x); } catch (_) { threw = true; }
        if (threw) { if (!bad) bad = `#${i} threw`; return; }
        if (door === "storage reload" && x == null && out == null) return; // an unset value stays unset
        const d = brandingDefect(out);
        if (d && !bad) bad = `#${i}: ${d}`;
      });
      check(`branding, ${door}: each field leaves with its real type, enum and range; no unknown key`, !bad, bad);
      const z = f({ logoSize: 0, footerSize: 0, imgMaxWidth: -5, imgQuality: 0, accentHeight: 0 });
      check(`branding, ${door}: a size of 0 or less gives the default, not the minimum; accent height 0 is kept`,
        z.logoSize === 56 && z.footerSize === 9 && z.imgMaxWidth === 600 && z.imgQuality === 0.45 && z.accentHeight === 0, JSON.stringify(z));
    }
    // Each value that the branding panel controls can send is kept as is.
    bad = null;
    const sent = [];
    for (let v = 0; v <= 8; v++) sent.push({ accentHeight: v });
    for (let v = 20; v <= 120; v += 2) sent.push({ logoSize: v });
    for (let v = 300; v <= 960; v += 20) sent.push({ imgMaxWidth: v });
    for (let v = 15; v <= 85; v += 5) sent.push({ imgQuality: v / 100 });
    for (const p of POS) sent.push({ logoPosition: p });
    sent.push({ footerLeft: "" }, { footerRight: "" }, { footerCenter: "Text" }, { enabled: true }, { accentBar: false }, { accentColor: "#22c55e" }, { footerBg: "rgba(0,0,0,0.5)" });
    for (const patch of sent) {
      const k = Object.keys(patch)[0];
      if (DOORS.reducer(patch)[k] !== patch[k] && !bad) bad = JSON.stringify(patch);
      if (resanitizeLoadedBranding(patch)[k] !== patch[k] && !bad) bad = "reload " + JSON.stringify(patch);
    }
    check(`branding: ${sent.length} values that the panel controls can send are kept as is (reducer and storage reload)`, !bad, bad);
    // A color is never cut (a cut color is an invalid color). Each valid color
    // form is kept whole on each of the three doors.
    const COLORS = ["#fff", "#3B82F6", "#3B82F6cc", "rgb(59,130,246)", "rgba(59, 130, 246, 0.9)", "hsl(217, 91%, 60%)", "hsla(217, 91%, 60%, 0.75)", "rebeccapurple"];
    const ALL_DOORS = { ...DOORS, "storage reload": (b) => resanitizeLoadedBranding(b) };
    bad = null;
    for (const [door, f] of Object.entries(ALL_DOORS)) for (const k of ["accentColor", "footerBg", "footerColor"]) for (const c of COLORS) {
      const got = f({ [k]: c })[k];
      if (got !== c && !bad) bad = `${door} ${k}: ${c} -> ${got}`;
    }
    check(`branding colors: ${COLORS.length} valid color forms are kept whole on each door (never cut)`, !bad, bad);
    bad = null;
    for (const k of ["accentColor", "footerBg", "footerColor"]) for (const v of ["linear-gradient(90deg, #000, #fff)", "rgba(59, 130, 246, 0", "#12", "rgb(1,2,3);x"]) {
      if (DOORS.import({ [k]: v })[k] !== defaultBranding[k] && !bad) bad = `import ${k}: ${v}`;
      if (k in resanitizeLoadedBranding({ [k]: v }) && !bad) bad = `reload ${k}: ${v}`;
      if (k in DOORS.reducer({ [k]: v }) && !bad) bad = `reducer ${k}: ${v}`;
    }
    check("branding colors: a value that the color gate rejects gives the default on import and is dropped on the other doors", !bad, bad);
    // Footer text. Reducer and storage reload keep the typed characters (type
    // check, NUL strip and length limit only); import keeps its rule.
    const TYPED = ["a<b and <Team> x < y", "R&D <Team>", "a<<b", "<3 slides"];
    bad = null;
    for (const k of ["footerLeft", "footerCenter", "footerRight"]) for (const v of TYPED) {
      if (DOORS.reducer({ [k]: v })[k] !== v && !bad) bad = `reducer ${k}: ${v} -> ${DOORS.reducer({ [k]: v })[k]}`;
      if (resanitizeLoadedBranding({ [k]: v })[k] !== v && !bad) bad = `reload ${k}: ${v} -> ${resanitizeLoadedBranding({ [k]: v })[k]}`;
    }
    check("branding footer text, reducer and storage reload: the typed text stays as typed", !bad, bad);
    check("branding footer text, reducer and storage reload: NUL is removed, the length is limited, a wrong type gives the default",
      DOORS.reducer({ footerLeft: "a\u0000b" }).footerLeft === "ab" && resanitizeLoadedBranding({ footerLeft: "a\u0000b" }).footerLeft === "ab"
      && DOORS.reducer({ footerLeft: "x".repeat(150) }).footerLeft.length === 150 && resanitizeLoadedBranding({ footerCenter: "x".repeat(5000) }).footerCenter.length === 2000
      && DOORS.reducer({ footerLeft: 5 }).footerLeft === "" && resanitizeLoadedBranding({ footerRight: {} }).footerRight === "auto");
    check("branding footer text, import: markup is removed and the limit is 100 (as before)",
      DOORS.import({ footerLeft: "R&D <Team>" }).footerLeft === "R&D " && DOORS.import({ footerCenter: "x < y" }).footerCenter === "x < y" && DOORS.import({ footerLeft: "x".repeat(300) }).footerLeft.length === 100);
    const merged = setBranding({ branding: { ...defaultBranding, footerLeft: "keep" } }, { branding: "text" }, sanitizeBranding, isPlainDeckObject).branding;
    check("branding, reducer: a patch that is not an object changes nothing", merged.footerLeft === "keep" && brandingDefect(merged) === null);
  }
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
  // A wide budget: linear code needs about 0.1 s here, and the super-linear code
  // that this test guards against needs 10 s or more. A tight budget fails
  // under CI load for no reason.
  const BUDGET_MS = 2000;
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
