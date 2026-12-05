// Regression suite for host-flag reads (velaHostValue in part-imports.jsx).
// A host-published `window.__vela*` value counts only when it has the exact
// expected type and is not a DOM object. Presence or truthiness of a global is
// not proof that a trusted shell or harness set it. The suite runs the REAL
// helper and the REAL gates that depend on it.
const fs = require("fs");
const path = require("path");
const src = fs.readFileSync(path.join(__dirname, "..", "src/parts/part-imports.jsx"), "utf8");

let pass = 0, fail = 0;
const ok = (n) => { pass++; console.log("  ✅ " + n); };
const bad = (n, d) => { fail++; console.log("  ❌ " + n + (d ? " — " + d : "")); };
const check = (n, cond, d) => (cond ? ok(n) : bad(n, d));

// Brace-matched extraction of one top-level definition; exactly one must exist.
function block(marker) {
  const first = src.indexOf(marker);
  if (first < 0 || src.indexOf(marker, first + 1) >= 0) throw new Error("expected exactly one: " + marker);
  let depth = 0, i = src.indexOf("{", first);
  for (; i < src.length; i++) {
    if (src[i] === "{") depth++;
    else if (src[i] === "}") { depth--; if (depth === 0) { i++; break; } }
  }
  return src.slice(first, i);
}

class Node {}
class Element extends Node {}
function load(win, localMode, channelPort) {
  const body = [
    block("function velaHostValue(name, kind)"),
    block("const velaAIAvailable = () =>") + ";",
    block("const velaIsArtifactMode = () =>") + ";",
    block("function velaTestSurfaceEnabled()"),
    "return { velaHostValue, velaAIAvailable, velaIsArtifactMode, velaTestSurfaceEnabled };",
  ].join("\n");
  const document = { documentElement: { dataset: {} } };
  win.self = win; win.top = win;
  return new Function("window", "document", "Node", "VELA_LOCAL_MODE", "VELA_CHANNEL_PORT", body)(
    win, document, Node, localMode, channelPort);
}

// 1. Type contract of the helper.
{
  const fn = () => 1;
  const plain = { id: "x" };
  const win = {
    b1: true, b0: false, s: "model", f: fn, o: plain, on: Object.create(null),
    el: new Element(), arr: [true], num: 1, str1: "true", boxed: new Boolean(true),
    inst: new (class Foo {})(), nul: null,
  };
  const { velaHostValue: h } = load(win, false, 0);
  check("boolean true is accepted", h("b1", "boolean") === true);
  check("boolean false is accepted (set, and false)", h("b0", "boolean") === false);
  check("string is accepted", h("s", "string") === "model");
  check("function is accepted", h("f", "function") === fn);
  check("plain object is accepted", h("o", "object") === plain);
  check("null-prototype object is accepted", h("on", "object") === win.on);
  check("missing and null read as not set", h("nope", "boolean") === undefined && h("nul", "object") === undefined);
  for (const kind of ["boolean", "string", "function", "object"]) {
    check(`DOM object is rejected as ${kind}`, h("el", kind) === undefined);
  }
  check("array is not a plain object", h("arr", "object") === undefined);
  check("class instance is not a plain object", h("inst", "object") === undefined);
  check("number / string / boxed value is not a boolean",
    h("num", "boolean") === undefined && h("str1", "boolean") === undefined && h("boxed", "boolean") === undefined);
  check("wrong kind is rejected", h("b1", "object") === undefined && h("o", "boolean") === undefined && h("s", "function") === undefined);
  check("unknown kind is rejected", h("b1", "any") === undefined);
  const throwing = {}; Object.defineProperty(throwing, "x", { get() { throw new Error("no"); } });
  check("a throwing getter reads as not set", load(throwing, false, 0).velaHostValue("x", "boolean") === undefined);
}

// 2. The gates follow only correctly typed host values.
{
  const names = ["__velaAgentReady", "__velaAgentInfo", "__velaTestMode", "__velaSaveState"];
  const forged = {}; for (const n of names) forged[n] = new Element();
  // Local preview with AI off: a non-host value must not turn any gate on.
  let g = load(forged, true, 0);
  check("AI gate stays off (local, AI off) with DOM objects on the flag names", g.velaAIAvailable() === false);
  g = load(forged, false, 0);
  check("test-surface gate stays off with a DOM object on the flag name", g.velaTestSurfaceEnabled() === false);
  check("AI gate stays off (top-level page) with a DOM object on the flag name", g.velaAIAvailable() === false);
  for (const v of [1, "true", {}, [], new Boolean(true)]) {
    const w = { __velaAgentReady: v, __velaTestMode: v };
    g = load(w, true, 0);
    if (g.velaAIAvailable() !== false) bad("AI gate rejects non-boolean " + JSON.stringify(v));
    g = load(w, false, 0);
    if (g.velaTestSurfaceEnabled() !== false) bad("test-surface gate rejects non-boolean " + JSON.stringify(v));
  }
  ok("gates reject every non-boolean value");
  // Real host values keep their meaning.
  check("host true turns the AI gate on", load({ __velaAgentReady: true }, false, 0).velaAIAvailable() === true);
  check("host false turns the AI gate off even with a channel", load({ __velaAgentReady: false }, true, 4000).velaAIAvailable() === false);
  check("no host value: local channel decides", load({}, true, 4000).velaAIAvailable() === true && load({}, true, 0).velaAIAvailable() === false);
  check("harness true opts the test surface in", load({ __velaTestMode: true }, false, 0).velaTestSurfaceEnabled() === true);
  check("local mode keeps the test surface", load({}, true, 0).velaTestSurfaceEnabled() === true);
  const framed = (w) => { const g2 = load(w, false, 0); w.top = {}; return g2; };
  check("artifact mode: framed page with no host value", framed({}).velaIsArtifactMode() === true);
  check("artifact mode is off under a desktop host", framed({ __velaAgentReady: false }).velaIsArtifactMode() === false &&
    framed({ __velaAgentInfo: { id: null } }).velaIsArtifactMode() === false);
  check("a DOM object does not look like a desktop host", framed({ __velaAgentReady: new Element(), __velaAgentInfo: new Element() }).velaIsArtifactMode() === true);
}

console.log(`\n  ${pass} passed, ${fail} failed`);
process.exit(fail ? 2 : 0);
