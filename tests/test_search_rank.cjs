// Search relevance: the ranking of searchDeck / searchScore (part-slides.jsx).
// The real engine is cut from the part-file (getSlideSource .. splitHighlight;
// pure code, no JSX) and run in Node. Covers: exact phrase first (also through
// markdown marks and punctuation), word order, words near each other, title
// over body, single word, accents (PT-PT), deck idf, query safety, speed.
const fs = require("fs");
const path = require("path");
const src = fs.readFileSync(path.join(__dirname, "..", "src/parts/part-slides.jsx"), "utf8");
const a = src.indexOf("function getSlideSource(");
const b = src.indexOf("// Highlighted text:");
if (a < 0 || b < a) throw new Error("search engine region not found in part-slides.jsx");
// eslint-disable-next-line no-new-func
const E = new Function(src.slice(a, b) + "\nreturn { searchDeck, searchScore, searchTerms, searchNear, searchNorm, searchFieldTier, matchSlide, splitHighlight, searchFold: typeof searchFold === \"function\" ? searchFold : null, searchFoldMap, searchSigmaFold: typeof searchSigmaFold === \"function\" ? searchSigmaFold : null, foldCacheSize: () => (typeof _searchFoldTextSize === \"number\" ? _searchFoldTextSize : null), clearFoldCache: () => { if (typeof _searchFoldTexts !== \"undefined\") { _searchFoldTexts.clear(); _searchFoldTextSize = 0; } }, slideCache: () => (typeof _searchSlideCache !== \"undefined\" ? _searchSlideCache : null), slideCacheSize: () => (typeof _searchSlideCacheSize === \"number\" ? _searchSlideCacheSize : null), slideCacheBudget: (n) => { if (typeof SEARCH_SLIDE_CACHE_BUDGET === \"undefined\") return null; if (n !== undefined) { _searchSlideCacheBudget = n; if (typeof _searchSlideCacheLastReset === \"number\") _searchSlideCacheLastReset = -Infinity; } return _searchSlideCacheBudget; } };")();

let pass = 0, fail = 0;
const ok = (n) => { pass++; console.log("  ✅ " + n); };
const bad = (n, d) => { fail++; console.log("  ❌ " + n + (d ? " — " + d : "")); };
const eq = (n, got, want) => { const g = JSON.stringify(got), w = JSON.stringify(want); g === w ? ok(n) : bad(n, `got ${g}, want ${w}`); };

const H = (text) => ({ type: "heading", text });
const T = (text, extra) => ({ type: "text", text, ...(extra || {}) });
const B = (...items) => ({ type: "bullets", items });
const sec = (id, order, ...slides) => ({ id, title: "Section " + id, order, slides });
const deck = (...items) => [{ id: "l", items }];
const order = (lanes, q, opts) => E.searchDeck(lanes, q, opts || { notes: true, sections: true }).map((r) => r.key);

console.log("Search relevance");

// R1 — the reported case: "code mode" must rank the exact phrase first, even
// when earlier sections hold both words many times ("Claude Code" deck).
{
  const lanes = deck(
    sec("a", 0, { blocks: [H("Claude Code everywhere"), B("Claude Code in the terminal", "Claude Code in the IDE", "Mode: plan, code, review", "Claude Code on the web")] }),
    sec("b", 1, { blocks: [H("Modes of work"), T("Pick a mode, then write code. Code, code, code. Mode, mode.")] }),
    sec("c", 2, { blocks: [H("Agents"), T("Use **Code** mode for long tasks")] }),
    sec("d", 3, { blocks: [H("Code: mode, code review, code"), T("x")] }),
  );
  // The old additive score ranked "d" (both words in its title) and the plain
  // both-words slides above the markdown-wrapped phrase.
  eq("R1 'code mode': exact phrase slide first", order(lanes, "code mode")[0], "c:0");
}
// R1b — the reported case as decks are written: the phrase is in bold and
// hyphenated, and an earlier slide holds both words in one sentence. The old
// order (tree order / word counts) puts "a" first.
{
  const lanes = deck(
    sec("a", 0, { blocks: [H("Claude Code"), T("Choose a mode, then write code. Code and mode, mode and code.")] }),
    sec("c", 1, { blocks: [H("Agents"), T("Use **Code**-mode for long tasks")] }),
  );
  eq("R1b 'code mode' through bold and hyphen beats both words in one sentence", order(lanes, "code mode")[0], "c:0");
}
// R7b — decomposed accents (NFD, as some editors paste them) keep the phrase.
{
  const n = (t) => t.normalize("NFD");
  // Accents fold (R15), so an NFD word stays one word and folds like its NFC form.
  eq("R7b NFD word stays one word (folded)", E.searchNorm(n("edição")), " edicao ");
  eq("R7b NFD words near each other", E.searchNear(E.searchNorm(n("nova edição muito rápida")), ["edição", "rápida"].map((w) => E.searchNorm(w).trim())), true);
}
// R15 — accent folding (PT-PT): the query and the text match with or without
// accents, in either direction; highlights and snippets keep the original text.
{
  const hl = (text, q) => E.splitHighlight(text, q).map((p) => (p.hit ? "[" + p.t + "]" : p.t)).join("");
  const keys = (lanes, q) => E.searchDeck(lanes, q, { notes: true, sections: true }).map((r) => r.key);
  const pt = deck(
    // Neutral section ids: the section NAME ("Section <id>") must not hold a
    // query word, or a section-name row hides a missed fold.
    sec("cod", 0, { blocks: [H("Código fonte"), T("o código é aberto")] }),
    sec("cod2", 1, { blocks: [H("Fonte"), T("fonte do codigo")] }),
    sec("p3", 2, { blocks: [H("Plano de ação"), T("INFORMAÇÃO útil")] }),
    sec("e", 3, { blocks: [H("Resumo"), T("É fácil")] }),
    sec("p5", 4, { blocks: [H("Codice"), T("cão e caos")] }),
  );
  eq("R15 'codigo' finds 'código' and 'codigo'", keys(pt, "codigo"), ["cod:0", "cod2:0"]);
  eq("R15 'código' finds 'codigo' too", keys(pt, "código").sort(), ["cod2:0", "cod:0"]);
  eq("R15 'acao' finds 'ação'", keys(pt, "acao"), ["p3:0"]);
  eq("R15 mixed case 'InFormacao' finds 'INFORMAÇÃO'", keys(pt, "InFormacao"), ["p3:0"]);
  eq("R15 'informação' finds 'INFORMAÇÃO'", keys(pt, "informação"), ["p3:0"]);
  eq("R15 'e facil' finds 'É fácil'", keys(pt, "e facil")[0], "e:0");
  eq("R15 phrase 'codigo fonte' ranks the phrase first", keys(pt, "codigo fonte")[0], "cod:0");
  eq("R15 phrase 'código fonte' same order", keys(pt, "código fonte"), keys(pt, "codigo fonte"));
  eq("R15 quoted 'codigo fonte' matches the accented phrase only", keys(pt, "\"codigo fonte\""), ["cod:0"]);
  eq("R15 no false merge: 'codice' does not match 'código'", keys(pt, "codice"), ["p5:0"]);
  eq("R15 'cao' finds 'cão' and the word part in 'ação', nothing else", keys(pt, "cao").sort(), ["p3:0", "p5:0"]);
  eq("R15 fold is total on odd input", [E.searchFold(""), E.searchFold("Ä\u0308"), E.searchFold("\u0301a")], ["", "a", "\u0301a"]);
  eq("R15 highlight keeps the accented original", hl("Código fonte", "codigo"), "[Código] fonte");
  eq("R15 highlight of an accented query on plain text", hl("o codigo", "código"), "o [codigo]");
  eq("R15 highlight on NFD text covers the whole word", hl("Co\u0301digo fonte", "codigo"), "[Co\u0301digo] fonte");
  eq("R15 highlight after an NFD word stays aligned", hl("a\u0301 codigo", "codigo"), "a\u0301 [codigo]");
  const nfd = "x".repeat(60) + " Co\u0301digo " + "y".repeat(60);
  const sn = E.matchSlide({ blocks: [H("H"), T(nfd)] }, 0, "codigo", null).snippet;
  sn.includes("Co\u0301digo") ? ok("R15 snippet on NFD text holds the hit") : bad("R15 snippet on NFD text", JSON.stringify(sn));
  // Only Latin-style diacritics fold: other scripts' marks keep words apart.
  eq("R15 no merge across scripts: Devanagari vowel sign kept", E.searchFold ? E.searchFold("कि") === E.searchFold("क") : "no fold", false);
  eq("R15 no merge: Japanese voiced mark kept", E.searchFold ? E.searchFold("が") === E.searchFold("か") : "no fold", false);
  eq("R15 emoji variation selector still splits words", E.searchNorm("Code ✅️ mode"), " code mode ");
  eq("R15 İ folds to i", E.searchFold ? E.searchFold("İ") : null, "i");
  // Length changes that cancel out (NFD "ó" -1, U+0958 +1): offsets must come
  // from the fold map, never 1:1.
  eq("R15 highlight with cancelling length changes (hit between them)", hl("o\u0301 code \u0958", "code"), "o\u0301 [code] \u0958");
  eq("R15 highlight with cancelling length changes (hit after them)", hl("o\u0301 \u0958 code", "code"), "o\u0301 \u0958 [code]");
  // Non-ASCII text is always searched in the fold map's own text, so a hit is
  // never placed wrong, also where the per-code-point fold differs from the
  // whole-text fold (Greek final sigma, NFD Hangul).
  eq("R15 Greek final sigma: hit in place", hl("ΟΔΟΣ code", "code"), "ΟΔΟΣ [code]");
  eq("R15 Greek: hit after a cancelling change", hl("ό\u0301ΟΣ code", "code"), "ό\u0301ΟΣ [code]");
  eq("R15 NFD Hangul: hit in place", hl("\u1100\u1161 code", "code"), "\u1100\u1161 [code]");
  // Greek final sigma: the map gives Σ its context fold (ς at a word end), as
  // the whole-text fold does, so a typed "οδος" highlights and snippets.
  eq("R15 Greek final sigma: query with ς highlights", hl("ΟΔΟΣ x", "οδος"), "[ΟΔΟΣ] x");
  eq("R15 Greek: mid-word Σ stays σ", hl("ΟΔΟΣΟΣ x", "οδοσος"), "[ΟΔΟΣΟΣ] x");
  eq("R15 Greek: İ before Σ keeps the context", hl("İΣ οδος ΟΔΟΣ", "οδος"), "İΣ [οδος] [ΟΔΟΣ]");
  eq("R15 Greek: row found and highlighted", hl("Η ΚΕΝΤΡΙΚΗ ΟΔΟΣ", "οδος"), "Η ΚΕΝΤΡΙΚΗ [ΟΔΟΣ]");
  const gs = E.matchSlide({ blocks: [H("H"), T("x".repeat(120) + " Η ΚΕΝΤΡΙΚΗ ΟΔΟΣ " + "y".repeat(120))] }, 0, "οδος", null).snippet;
  gs.includes("ΟΔΟΣ") ? ok("R15 Greek: snippet shows the hit") : bad("R15 Greek snippet", JSON.stringify(gs));
  eq("R15 lone surrogate query: no hit inside an emoji", hl("😀😁", "\uDE00"), "😀😁");
  eq("R15 emoji query: whole emoji", hl("x😀y", "😀"), "x[😀]y");
  eq("R15 part of a multi-unit fold is not a hit", hl("\ufb2c b", "\u05e9"), "\ufb2c b");
  eq("R15 NFD Hangul between: hit in place", hl("a\u0301 code \u1100\u1161", "code"), "a\u0301 [code] \u1100\u1161");
  const sg = E.matchSlide({ blocks: [H("H"), T("ΟΔΟΣ " + "x".repeat(80) + " code")] }, 0, "code", null).snippet;
  typeof sg === "string" && sg.length > 0 ? ok("R15 snippet with an unmappable fold still renders") : bad("R15 snippet unmappable", JSON.stringify(sg));
  // The fold value cache counts input + output size (U+FB2C folds to 3 units).
  if (E.foldCacheSize && E.foldCacheSize() !== null) {
    E.clearFoldCache();
    const wide = "\ufb2c".repeat(40);
    const f = E.searchFold(wide);
    eq("R15 fold cache budget counts input + output", E.foldCacheSize(), wide.length + f.length);
  } else bad("R15 fold cache budget", "cache size not exposed");
// R17 — Σ context fold without a lower-case window per Σ (speed), matching the
// whole-text fold (Final_Sigma: after a cased letter, skipping case-ignorable
// characters, and not before one).
{
  const hl2 = (text, q) => E.splitHighlight(text, q).map((p) => (p.hit ? "[" + p.t + "]" : p.t)).join("");
  eq("R17 ignorable between letter and Σ", hl2("ΟΔΟ'Σ x", "οδο'ς"), "[ΟΔΟ'Σ] x");
  eq("R17 Σ alone stays σ", hl2("Σ x", "σ"), "[Σ] x");
  eq("R17 Σ before a letter stays σ", hl2("ΣΑ", "σα"), "[ΣΑ]");
  // Fuzz: the map's fold equals the whole-text fold on Greek with ignorables.
  eq("R17 ΛΟΓΟΣ…ΚΑΙ folds as toLowerCase (ς) and highlights", hl2("ΛΟΓΟΣ…ΚΑΙ", "λογος"), "[ΛΟΓΟΣ]…ΚΑΙ");
  eq("R17 ΛΟΓΟΣ·ΚΑΙ: no false highlight for the other sigma", hl2("ΛΟΓΟΣ·ΚΑΙ", "ΛΟΓΟΣ·ΚΑΙ".toLowerCase().includes("λογος") ? "λογοσ" : "λογος"), "ΛΟΓΟΣ·ΚΑΙ");
  eq("R17 lone low surrogate before Σ is not a pair half", E.searchSigmaFold ? E.searchSigmaFold("A\uDC00Σ", 2) : null, "A\uDC00Σ".toLowerCase()[2]);
  const al = ["Σ", "Α", "Ο", "σ", "ς", "'", ".", "\u0301", " ", "x", "1", "İ", "-", "^", "`", "…", "ª", "Ⅷ", "ⓐ", "\u2018", "\uDC00", "·"];
  let seed = 7, bad1 = null;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let n = 0; n < 20000 && !bad1; n++) {
    let t = ""; const len = 1 + Math.floor(rnd() * 10);
    for (let k = 0; k < len; k++) t += al[Math.floor(rnd() * al.length)];
    const whole = E.searchFold(t), mapped = E.searchFoldMap(t).f;
    if (whole !== mapped && whole.length === mapped.length && /[σς]/.test(whole)) bad1 = JSON.stringify(t) + " " + JSON.stringify(whole) + " vs " + JSON.stringify(mapped);
  }
  bad1 ? bad("R17 Σ fold fuzz", bad1) : ok("R17 Σ fold: map equals the whole-text fold (20k Greek strings)");
  // Exhaustive: every BMP code unit right before and right after a Σ (with a
  // cased letter on the other side), against toLowerCase().
  if (E.searchSigmaFold) {
    let mism = 0, first = null;
    const t0 = Date.now();
    for (let c = 0; c < 0x10000; c++) {
      const ch = String.fromCharCode(c);
      for (const [text, o] of [["Α" + ch + "Σ", 2], ["ΑΣ" + ch, 1], ["ΑΣ" + ch + "Α", 1], [ch + "Σ", 1]]) {
        const want = text.toLowerCase()[text.slice(0, o).toLowerCase().length];
        if (E.searchSigmaFold(text, o) !== want) { mism++; if (!first) first = JSON.stringify(text) + " U+" + c.toString(16); }
      }
    }
    mism ? bad("R17 exhaustive BMP Σ context", mism + " mismatches, first " + first) : ok(`R17 exhaustive BMP Σ context: 0 mismatches (${Date.now() - t0} ms)`);
  } else bad("R17 exhaustive", "searchSigmaFold not found");
  // Timing guard: a Σ-heavy deck is not much slower than an "é" control.
  const mk = (ch) => deck(sec("g", 0, ...Array.from({ length: 400 }, (_, i) => ({ blocks: [H("H" + i), T(("ΟΔΟ" + ch + " ").repeat(800) + " zqxsig")] }))));
  // The hit is at the end of each long field, so the snippet maps the whole
  // Σ-heavy prefix on every keystroke (the slow path this guards).
  const time = (lanes) => { const ts = []; for (let k = 0; k < 5; k++) { const t0 = Date.now(); E.searchDeck(lanes, "zqxsig", { notes: true, sections: true }); ts.push(Date.now() - t0); } return ts.sort((a, b) => a - b)[2]; };
  const ctl = mk("é"), sig = mk("Σ");
  E.searchDeck(ctl, "zqxsig", null); E.searchDeck(sig, "zqxsig", null); // warm
  const tc = Math.max(time(ctl), 5), ts = time(sig);
  ts <= tc * 3 ? ok(`R17 Σ-heavy deck within 3x of the é control, median of 5 (${ts} ms vs ${tc} ms)`) : bad("R17 Σ-heavy deck too slow", `${ts} ms vs ${tc} ms`);
}
// R16 — per-slide cache: a new slide object (every reducer / engine edit makes
// one) is searched fresh; the same object is not re-walked.
{
  const s1 = { blocks: [H("Alpha"), T("zqxold")] };
  const lanes1 = deck(sec("a", 0, s1));
  eq("R16 first search", keys1(lanes1, "zqxold"), ["a:0"]);
  const s2 = { ...s1, blocks: [H("Alpha"), T("zqxnew")] }; // reducer-style edit: new object
  const lanes2 = deck(sec("a", 0, s2));
  eq("R16 edited slide (new object) finds the new text", keys1(lanes2, "zqxnew"), ["a:0"]);
  eq("R16 edited slide drops the old text", keys1(lanes2, "zqxold"), []);
  eq("R16 the old object still answers for itself", keys1(lanes1, "zqxold"), ["a:0"]);
  const cache = E.slideCache();
  if (cache) {
    cache.has(s1) && cache.has(s2) ? ok("R16 slides are cached by object (WeakMap)") : bad("R16 cache", "slide not cached");
  } else bad("R16 cache", "no per-slide cache");
  // Memory cap: the cache counts the units it adds; over the cap it starts a
  // fresh WeakMap (slides are prepared again; never a stale entry).
  if (E.slideCacheBudget(2000) === 2000) {
    const big = (k) => ({ blocks: [H("Big " + k), T("\ufb2c".repeat(600) + " zqxbig" + k)] });
    const bigLanes = deck(sec("b", 0, big(1), big(2), big(3), big(4)));
    eq("R16 search under a tiny cap still finds everything", keys1(bigLanes, "zqxbig").length, 4);
    const sz = E.slideCacheSize();
    sz !== null && sz <= 2000 + 4000 ? ok("R16 cache size stays near the cap (" + sz + ")") : bad("R16 cache size", String(sz));
    eq("R16 after a reset the edited text is still found", keys1(deck(sec("b", 0, { ...big(1), blocks: [H("x"), T("zqxafter")] })), "zqxafter"), ["b:0"]);
    // A reset really starts a new map (a slide searched before is not in it).
    const s1b = big(9), l1b = deck(sec("c", 0, s1b));
    keys1(l1b, "zqxbig9");
    const before = E.slideCache();
    before.has(s1b) ? ok("R16 slide cached before the reset") : bad("R16 slide cached before the reset");
    keys1(bigLanes, "zqxbig"); // over the tiny cap again: reset
    const after = E.slideCache();
    after !== before && !after.has(s1b) ? ok("R16 a reset swaps in a new cache") : bad("R16 reset", "same cache or slide still cached");
    // Resets that follow each other within 5 s double the budget (no reset on
    // every keystroke for a deck larger than the budget).
    E.slideCacheBudget(2000);
    keys1(bigLanes, "zqxbig"); keys1(deck(sec("d", 0, big(5), big(6), big(7), big(8))), "zqxbig");
    keys1(deck(sec("e", 0, big(10), big(11), big(12), big(13))), "zqxbig");
    E.slideCacheBudget() > 2000 ? ok("R16 quick repeated resets double the budget (" + E.slideCacheBudget() + ")") : bad("R16 budget growth", String(E.slideCacheBudget()));
    E.slideCacheBudget(96e6);
  } else bad("R16 cache budget", "no budget");
}
function keys1(lanes, q) { return E.searchDeck(lanes, q, { notes: true, sections: false }).map((r) => r.key); }
}
// R2 — phrase through markdown marks, hyphen, line break, case.
for (const [what, text] of [["bold", "**Code** mode"], ["hyphen", "Code-mode"], ["newline", "code\nmode"], ["upper", "CODE MODE"], ["italic", "_code_ _mode_"]]) {
  const lanes = deck(
    sec("x", 0, { blocks: [H("Mode and code"), T("mode first, then the code")] }),
    sec("y", 1, { blocks: [H("Other"), T("Try " + text + " today")] }),
  );
  eq(`R2 phrase through ${what} ranks first`, order(lanes, "code mode")[0], "y:0");
}
// R3 — tiers: exact phrase > phrase inside words > words near (any order) > words far in one field > words spread.
{
  const lanes = deck(
    sec("spread", 0, { blocks: [H("Code"), T("intro"), T("mode")] }),
    sec("far", 1, { blocks: [H("Far"), T("code is what we write every day and at night we sleep in another mode")] }),
    sec("near", 2, { blocks: [H("Near"), T("mode for the code")] }),
    sec("inword", 3, { blocks: [H("In word"), T("barcode modes")] }),
    sec("exact", 4, { blocks: [H("Exact"), T("the code mode")] }),
  );
  eq("R3 tier order", order(lanes, "code mode"), ["exact:0", "inword:0", "near:0", "far:0", "spread:0"]);
  // "mode code": no slide holds that phrase, so the near ones tie on tier; whole words win, then tree order.
  eq("R3 reordered query: near > far > spread", order(lanes, "mode code"), ["near:0", "exact:0", "inword:0", "far:0", "spread:0"]);
}
// R4 — same tier: title > heading > body.
{
  const lanes = deck(
    sec("body", 0, { blocks: [H("Intro"), T("we use code mode")] }),
    sec("label", 1, { blocks: [H("Intro"), { type: "flow", items: [{ label: "Code mode" }] }] }),
    sec("title", 2, { blocks: [H("Code mode"), T("x")] }),
  );
  eq("R4 title > label > body", order(lanes, "code mode"), ["title:0", "label:0", "body:0"]);
}
// R5 — many hits do not beat a better tier (the old +1000/+500 sum could).
{
  const many = Array.from({ length: 60 }, (_, i) => "Claude Code tip " + i + " mode");
  const lanes = deck(
    sec("noisy", 0, { blocks: [H("Code mode tips? Code! Mode!"), B(...many)] }),
    sec("exact", 1, { blocks: [H("Plain"), T("code mode")] }),
  );
  // noisy has the phrase in its heading (tier 5, title): first. Drop it: noisy loses.
  eq("R5 phrase in title wins", order(lanes, "code mode")[0], "noisy:0");
  const lanes2 = deck(
    sec("noisy", 0, { blocks: [H("Code? Mode!"), B(...many.map((m) => m.replace(" mode", "")), "mode")] }),
    sec("exact", 1, { blocks: [H("Plain"), T("code mode")] }),
  );
  eq("R5 phrase beats 60 loose hits", order(lanes2, "code mode")[0], "exact:0");
}
// R6 — single word: whole word > word start > inside word; title first (as before).
{
  const lanes = deck(
    sec("inside", 0, { blocks: [H("A"), T("barcode")] }),
    sec("start", 1, { blocks: [H("B"), T("coder")] }),
    sec("whole", 2, { blocks: [H("C"), T("code")] }),
    sec("title", 3, { blocks: [H("Code"), T("x")] }),
  );
  eq("R6 single word order", order(lanes, "code"), ["title:0", "whole:0", "start:0", "inside:0"]);
}
// R7 — accents and PT-PT text: exact accented phrase first; no false phrase.
{
  const lanes = deck(
    sec("a", 0, { blocks: [H("Configuração"), T("o modo e a edição de configuração")] }),
    sec("b", 1, { blocks: [H("Outro"), T("Ativar o modo de edição")] }),
    sec("c", 2, { blocks: [H("Edição"), T("modo")] }),
  );
  eq("R7 'modo de edição' phrase first", order(lanes, "modo de edição")[0], "b:0");
  eq("R7 accented word matches", order(lanes, "configuração"), ["a:0"]);
  eq("R7 'ção' matches inside words", order(lanes, "ção").length, 3);
}
// R8 — quoted phrase: exact substring only (unchanged behaviour).
{
  const lanes = deck(
    sec("a", 0, { blocks: [H("A"), T("mode code")] }),
    sec("b", 1, { blocks: [H("B"), T("code mode")] }),
  );
  eq("R8 quoted phrase", order(lanes, "\"code mode\""), ["b:0"]);
}
// R9 — deck idf: a rare term counts more than a common one (same tier).
{
  const common = Array.from({ length: 8 }, (_, i) => sec("f" + i, 10 + i, { blocks: [H("Filler " + i), T("claude")] }));
  const lanes = deck(
    sec("claudeheavy", 0, { blocks: [H("A"), T("claude claude claude"), T("plugin")] }),
    sec("pluginheavy", 1, { blocks: [H("B"), T("claude"), T("plugin plugin plugin")] }),
    ...common,
  );
  eq("R9 rare term weighs more", order(lanes, "claude plugin").slice(0, 2), ["pluginheavy:0", "claudeheavy:0"]);
}
// R10 — section-name rows take part in the tiers.
{
  const lanes = deck(
    { id: "s1", title: "Notes on mode and code", order: 0, slides: [{ blocks: [H("Nothing here")] }] },
    { id: "s2", title: "Code mode", order: 1, slides: [{ blocks: [H("Nothing either")] }] },
  );
  eq("R10 section rows by tier", E.searchDeck(lanes, "code mode", { sections: true }).map((r) => r.sectionId), ["s2", "s1"]);
  const withSlide = [{ id: "l", items: [...lanes[0].items, { id: "s3", title: "Z", order: 2, slides: [{ blocks: [H("Mode"), T("x"), T("code")] }] }] }];
  eq("R10 section rows after any slide match", E.searchDeck(withSlide, "code mode", { sections: true }).map((r) => r.sectionId), ["s3", "s2", "s1"]);
}
// R11 — ties keep tree order; hidden text / notes give no tier.
{
  const lanes = deck(
    sec("n", 0, { blocks: [H("A"), T("code")], notes: "code mode" }),
    sec("h", 1, { blocks: [H("B"), T("code mode", { hidden: true })] }),
    sec("v", 2, { blocks: [H("C"), T("mode code")] }),
    sec("v2", 3, { blocks: [H("D"), T("mode code")] }),
  );
  eq("R11 visible first, ties in tree order", order(lanes, "code mode"), ["v:0", "v2:0", "n:0", "h:0"]);
}
// R12 — query safety: RegExp metacharacters are plain text; no throw.
{
  const lanes = deck(sec("a", 0, { blocks: [H("A"), T("a (b+)* c? [x] $1 \\d")] }), sec("b", 1, { blocks: [H("B"), T("b c")] }));
  let threw = null;
  for (const q of ["(b+)*", "[x]", "$1", "\\d", "c?", ".*", "(((", "**", "- -", "\u0000 x", "constructor __proto__"]) {
    try { E.searchDeck(lanes, q, { notes: true, sections: true }); E.splitHighlight("a (b+)* c?", q); } catch (e) { threw = q + ": " + e.message; }
  }
  threw ? bad("R12 metacharacters", threw) : ok("R12 metacharacters never throw");
  eq("R12 '(b+)*' is literal", order(lanes, "(b+)*"), ["a:0"]);
  eq("R12 '.*' is literal (no match)", order(lanes, ".*"), []);
}
// R13 — speed: hostile and large input stays fast (no ReDoS, linear window).
{
  const long = ("code ".repeat(3000) + "x ").repeat(2) + "mode";
  const hostile = "-".repeat(200000) + " a";
  const slides = Array.from({ length: 600 }, (_, i) => ({ blocks: [H("Slide " + i + " code"), T("lorem ipsum code " + i), B("mode one", "two code", "three")] }));
  const lanes = [{ id: "l", items: [sec("big", 0, ...slides), sec("long", 1, { blocks: [H("L"), T(long), T(hostile)] })] }];
  const t0 = Date.now();
  E.searchDeck(lanes, "code mode", { notes: true, sections: true });
  E.searchDeck(lanes, "a b c d e f g h", { notes: true, sections: true });
  E.searchNear(E.searchNorm(long), ["code", "mode"]);
  const ms = Date.now() - t0;
  ms < 1500 ? ok(`R13 600 slides + hostile text ranked in ${ms} ms`) : bad("R13 too slow", ms + " ms");
}
// R14 — unit checks of the window test.
{
  eq("R14 near: adjacent", E.searchNear(" code mode ", ["code", "mode"]), true);
  eq("R14 near: 3 words between", E.searchNear(" code a b c mode ", ["code", "mode"]), true);
  eq("R14 near: 4 words between is far", E.searchNear(" code a b c d mode ", ["code", "mode"]), false);
  eq("R14 near: one word holds both", E.searchNear(" codemode ", ["code", "mode"]), true);
  eq("R14 near: multi-word term is not near", E.searchNear(" a b ", ["a b", "c"]), false);
  eq("R14 norm: a stop mark breaks the phrase", E.searchNorm("Code. Mode!"), " code | mode | ");
  eq("R14 norm: markdown and hyphen do not", E.searchNorm("**Code**-mode"), " code mode ");
  eq("R14 near: a stop mark ends the window", E.searchNear(E.searchNorm("We code. Mode switch"), ["code", "mode"]), false);
  eq("R14 near: a comma also ends the window", E.searchNear(E.searchNorm("x. code, then mode"), ["code", "mode"]), false);
  eq("R14 near: same clause pairs", E.searchNear(E.searchNorm("x. code then mode"), ["code", "mode"]), true);
  const pad = "lorem ".repeat(4000);
  eq("R14 tier: words past the tier cut give no tier (one cut for all tests)", E.searchFieldTier(pad + " code mode", ["code", "mode"], E.searchNorm("code mode")), 0);
  eq("R14 tier: tier inside the cut", E.searchFieldTier("code mode " + pad, ["code", "mode"], E.searchNorm("code mode")), 5);
  eq("R14 tier: missing raw term is 0", E.searchFieldTier("code mode", ["code-mode", "x"], E.searchNorm("code-mode x")), 0);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
