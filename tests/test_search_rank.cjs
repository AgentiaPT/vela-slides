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
const E = new Function(src.slice(a, b) + "\nreturn { searchDeck, searchScore, searchTerms, searchNear, searchNorm, searchFieldTier, matchSlide, splitHighlight, searchFold: typeof searchFold === \"function\" ? searchFold : null };")();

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
    sec("cod", 0, { blocks: [H("Código fonte"), T("o código é aberto")] }),
    sec("cod2", 1, { blocks: [H("Fonte"), T("fonte do codigo")] }),
    sec("acao", 2, { blocks: [H("Plano de ação"), T("INFORMAÇÃO útil")] }),
    sec("e", 3, { blocks: [H("Resumo"), T("É fácil")] }),
    sec("other", 4, { blocks: [H("Codice"), T("cão e caos")] }),
  );
  eq("R15 'codigo' finds 'código' and 'codigo'", keys(pt, "codigo"), ["cod:0", "cod2:0"]);
  eq("R15 'código' finds 'codigo' too", keys(pt, "código").sort(), ["cod2:0", "cod:0"]);
  eq("R15 'acao' finds 'ação'", keys(pt, "acao"), ["acao:0"]);
  eq("R15 mixed case 'InFormacao' finds 'INFORMAÇÃO'", keys(pt, "InFormacao"), ["acao:0"]);
  eq("R15 'informação' finds 'INFORMAÇÃO'", keys(pt, "informação"), ["acao:0"]);
  eq("R15 'e facil' finds 'É fácil'", keys(pt, "e facil")[0], "e:0");
  eq("R15 phrase 'codigo fonte' ranks the phrase first", keys(pt, "codigo fonte")[0], "cod:0");
  eq("R15 phrase 'código fonte' same order", keys(pt, "código fonte"), keys(pt, "codigo fonte"));
  eq("R15 quoted 'codigo fonte' matches the accented phrase only", keys(pt, "\"codigo fonte\""), ["cod:0"]);
  eq("R15 no false merge: 'codice' does not match 'código'", keys(pt, "codice"), ["other:0"]);
  eq("R15 'cao' finds 'cão' and the word part in 'ação', nothing else", keys(pt, "cao").sort(), ["acao:0", "other:0"]);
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
