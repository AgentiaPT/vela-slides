// Animated images (GIF / WebP / APNG) on paste and drop: pure logic
// (src/parts/part-imports.jsx).
//
// Covers: animatedImageInfo (structure walk: frame count, still images, MIME
// mismatch, truncated and malformed bytes, random-byte fuzz), animatedImageKeep
// (size / frame caps, deck raster allowlist) and compressImage with
// opts.keepAnimation (original bytes kept; still fallback calls onStill; the
// strict pixel cap still rejects). Before the fix, compressImage always
// re-encoded through a canvas, so an animated image kept only its first frame.
//
// Harness: same technique as test_story_logic.cjs — eval one contiguous slice of
// part-imports.jsx in a `new Function` sandbox. No build, no browser.
const fs = require("fs");
const path = require("path");

const src = fs.readFileSync(path.join(__dirname, "..", "src/parts/part-imports.jsx"), "utf8");
const cStart = src.indexOf("function compressImage(");
const cEnd = src.indexOf("let IMG_SETTINGS");
const reLine = (src.match(/^const SAFE_RASTER_DATA_IMAGE = .*$/m) || [])[0];
const pxLine = (src.match(/^const IMAGE_MAX_PIXELS = .*$/m) || [])[0];
if (cStart < 0 || cEnd < 0 || !reLine || !pxLine) { console.error("FATAL: slice markers not found"); process.exit(1); }

// sanitizeImageDataUri: only its raster branch is reached by these inputs (no
// SVG), so the stub reuses the real SAFE_RASTER_DATA_IMAGE allowlist line.
// Host flags: VELA_LOCAL_MODE and velaHostValue are parameters (HOST), so each
// host's save limit can be checked.
const prelude = reLine + "\n" + pxLine + "\nfunction sanitizeImageDataUri(s) { return typeof s === 'string' && SAFE_RASTER_DATA_IMAGE.test(s) ? s : ''; }\n" +
  "var VELA_LOCAL_MODE = !!HOST.local; function velaHostValue(n, k) { return HOST.flags ? HOST.flags[n] : undefined; }\n";
const body = prelude + src.slice(cStart, cEnd) +
  "\n;return { compressImage, animatedImageInfo, animatedImageKeep, ANIMATED_KEEP_MAX, ANIMATED_MAX_FRAMES, ANIMATED_MAX_FRAME_PIXELS, ANIMATED_MAX_TOTAL_PIXELS, VELA_DECK_SAVE_MAX_BYTES, VELA_ARTIFACT_SAVE_MAX_BYTES, velaDeckSaveLimit, animatedDeckBudget, deckEmbeddedImageChars, animatedFitsDeck };";

const REENCODED = "data:image/jpeg;base64,RE9ORQ==";
function makeEnv(beh) {
  return {
    Image: function () {
      const o = this;
      Object.defineProperty(o, "src", {
        set() { setTimeout(() => {
          if (beh.error) o.onerror && o.onerror();
          else { o.width = o.naturalWidth = beh.w; o.height = o.naturalHeight = beh.h; o.onload && o.onload(); }
        }, 0); },
      });
    },
    document: { createElement: () => ({ getContext: () => ({ drawImage() {}, fillRect() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(w * h * 4).fill(255) }) }), toDataURL: () => REENCODED }) },
  };
}
// eslint-disable-next-line no-new-func
const load = (env, host) => Function("Image", "document", "HOST", body)(env.Image, env.document, host || {});

let pass = 0, fail = 0;
const ok = (n) => { pass++; console.log("  ✅ " + n); };
const bad = (n, d) => { fail++; console.log("  ❌ " + n + (d ? " — " + d : "")); };
const assert = (n, cond, d) => (cond ? ok(n) : bad(n, d));
const eq = (n, got, want) => assert(n, got === want, `got ${got} want ${want}`);

const FX = path.join(__dirname, "fixtures", "animated");
const bytes = (f) => fs.readFileSync(path.join(FX, f));
const uri = (mime, buf) => `data:${mime};base64,${Buffer.from(buf).toString("base64")}`;
const fx = (f, mime) => uri(mime, bytes(f));

(async () => {
  const API = load(makeEnv({ w: 48, h: 48 }));
  const { animatedImageInfo: info, animatedImageKeep: keep, compressImage, ANIMATED_KEEP_MAX, ANIMATED_MAX_FRAMES, ANIMATED_MAX_FRAME_PIXELS, ANIMATED_MAX_TOTAL_PIXELS, VELA_DECK_SAVE_MAX_BYTES, VELA_ARTIFACT_SAVE_MAX_BYTES, velaDeckSaveLimit, animatedDeckBudget, deckEmbeddedImageChars, animatedFitsDeck } = API;

  console.log("\n═══ animatedImageInfo ═══");
  const g = info(fx("anim.gif", "image/gif"));
  assert("animated GIF → 2 frames", g && g.frames === 2 && g.mime === "image/gif", JSON.stringify(g));
  const w = info(fx("anim.webp", "image/webp"));
  assert("animated WebP → 2 frames", w && w.frames === 2 && w.mime === "image/webp", JSON.stringify(w));
  const p = info(fx("anim.png", "image/png"));
  assert("APNG → 2 frames", p && p.frames === 2 && p.mime === "image/png", JSON.stringify(p));
  for (const [f, m] of [["still.gif", "image/gif"], ["still.png", "image/png"], ["still.webp", "image/webp"]])
    assert(`still ${f} → null`, info(fx(f, m)) === null);
  assert("GIF bytes labelled image/png → null (format from magic bytes must match)", info(uri("image/png", bytes("anim.gif"))) === null);
  assert("APNG bytes labelled image/gif → null", info(uri("image/gif", bytes("anim.png"))) === null);
  assert("JPEG / SVG / non-base64 → null", info("data:image/jpeg;base64,/9j/") === null
    && info("data:image/svg+xml;base64,PHN2Zz4=") === null && info("data:image/gif,GIF89a") === null);
  assert("non-string / empty → null", info(null) === null && info(42) === null && info("") === null && info({}) === null);
  assert("trailing bytes after base64 → null", info(fx("anim.gif", "image/gif") + "\")") === null);
  // Truncation never throws and never over-counts.
  let truncOk = true;
  for (const f of [["anim.gif", "image/gif"], ["anim.webp", "image/webp"], ["anim.png", "image/png"]]) {
    const b = bytes(f[0]);
    for (let k = 0; k < b.length; k++) {
      try { const r = info(uri(f[1], b.subarray(0, k))); if (r && r.frames > 2) truncOk = false; } catch (e) { truncOk = false; }
    }
  }
  assert("every truncation of each fixture: no throw, frames <= 2", truncOk);
  // A GIF with many frames is counted up to the cap only.
  const gb = bytes("anim.gif");
  // Find the first image descriptor (0x2C after the header + global table).
  const gct = gb[10] & 0x80 ? 3 * (1 << ((gb[10] & 7) + 1)) : 0;
  let q = 13 + gct;
  while (gb[q] === 0x21) { q += 2; while (gb[q] !== 0) q += 1 + gb[q]; q++; }
  let e = q + 10 + ((gb[q + 9] & 0x80) ? 3 * (1 << ((gb[q + 9] & 7) + 1)) : 0) + 1;
  while (gb[e] !== 0) e += 1 + gb[e]; e++;
  const frame = gb.subarray(q, e);
  const many = Buffer.concat([gb.subarray(0, q), ...Array(ANIMATED_MAX_FRAMES + 50).fill(frame), Buffer.from([0x3B])]);
  const mi = info(uri("image/gif", many));
  assert("GIF over the frame cap → counted to cap+1, not kept", mi && mi.frames === ANIMATED_MAX_FRAMES + 1 && !keep(uri("image/gif", many), mi, 48, 48), JSON.stringify(mi));
  // Random-byte fuzz behind each magic header: total (no throw) and fast.
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) & 255;
  const heads = [[Buffer.from("GIF89a"), "image/gif"], [Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), "image/png"],
    [Buffer.concat([Buffer.from("RIFF"), Buffer.from([255, 255, 255, 255]), Buffer.from("WEBP")]), "image/webp"]];
  let fuzzOk = true; const t0 = Date.now();
  for (let i = 0; i < 3000; i++) {
    const [h, m] = heads[i % 3];
    const tail = Buffer.alloc(1 + (i % 400)); for (let k = 0; k < tail.length; k++) tail[k] = rnd();
    try { const r = info(uri(m, Buffer.concat([h, tail]))); if (r && !(r.frames >= 2 && r.frames <= ANIMATED_MAX_FRAMES + 1)) fuzzOk = false; } catch (err) { fuzzOk = false; }
  }
  assert(`fuzz 3000 random bodies: no throw, frames in range (${Date.now() - t0} ms)`, fuzzOk && Date.now() - t0 < 5000);
  // Large WebP chunk sizes cannot move the walk backwards (no infinite loop).
  const evil = Buffer.concat([heads[2][0], Buffer.from("ANIM"), Buffer.from([0xFE, 0xFF, 0xFF, 0xFF])]);
  assert("WebP with a huge chunk size → returns", info(uri("image/webp", evil)) === null);

  // ── APNG specifics ──
  const apngB64 = bytes("anim.png").toString("base64");
  const ap = info("data:image/apng;base64," + apngB64);
  assert("APNG labelled image/apng → 2 frames, canonical url is image/png with the same bytes",
    ap && ap.frames === 2 && ap.url === "data:image/png;base64," + apngB64, JSON.stringify(ap && { f: ap.frames, u: String(ap.url).slice(0, 25) }));
  // PNG chunk helpers (the walk does not check CRCs).
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); return Buffer.concat([len, Buffer.from(type, "latin1"), data, Buffer.alloc(4)]); };
  const chunks = (buf) => { const out = []; let q = 8; while (q + 12 <= buf.length) { const l = buf.readUInt32BE(q); out.push({ type: buf.toString("latin1", q + 4, q + 8), data: buf.subarray(q + 8, q + 8 + l) }); q += 12 + l; } return out; };
  const png = (list) => Buffer.concat([bytes("anim.png").subarray(0, 8), ...list.map((c) => chunk(c.type, c.data))]);
  const ac = chunks(bytes("anim.png"));
  const setActl = (nf) => ac.map((c) => { if (c.type !== "acTL") return c; const d = Buffer.from(c.data); d.writeUInt32BE(nf, 0); return { type: c.type, data: d }; });
  const fcN = ac.filter((c) => c.type === "fcTL").length;
  const d50 = info(uri("image/png", png(setActl(50))));
  assert(`APNG declaring 50 frames with ${fcN} fcTL → counts ${fcN} (fcTL, not the declared number)`, d50 && d50.frames === fcN, JSON.stringify(d50 && d50.frames));
  assert("APNG declaring 1 frame (more fcTL present) → null", info(uri("image/png", png(setActl(1)))) === null);
  const st = chunks(bytes("still.png"));
  const late = [...st.filter((c) => c.type !== "IEND"), { type: "acTL", data: Buffer.from([0, 0, 0, 2, 0, 0, 0, 0]) },
    { type: "fcTL", data: Buffer.alloc(26) }, { type: "fcTL", data: Buffer.alloc(26) }, { type: "IEND", data: Buffer.alloc(0) }];
  assert("acTL after the first IDAT → null (not an APNG)", info(uri("image/png", png(late))) === null);

  // V4: every counted frame needs image data (IDAT for a frame whose fcTL comes
  // first, fdAT otherwise), as a decoder counts it.
  const noData = [...st.filter((c) => c.type !== "IEND" && c.type !== "IDAT").slice(0, 1),
    { type: "acTL", data: Buffer.from([0, 0, 0, 2, 0, 0, 0, 0]) }, { type: "fcTL", data: Buffer.alloc(26) },
    ...st.filter((c) => c.type === "IDAT"), { type: "fcTL", data: Buffer.alloc(26) }, { type: "IEND", data: Buffer.alloc(0) }];
  assert("APNG: acTL=2, 2 fcTL, no fdAT for frame 2 → null (1 real frame)", info(uri("image/png", png(noData))) === null);
  const withFdat = [...noData.slice(0, -1), { type: "fdAT", data: Buffer.alloc(8) }, { type: "IEND", data: Buffer.alloc(0) }];
  const wf = info(uri("image/png", png(withFdat)));
  assert("APNG: the same with one fdAT after the 2nd fcTL → 2 frames", wf && wf.frames === 2, JSON.stringify(wf && wf.frames));

  console.log("\n═══ deck budget ═══");
  const img = (n) => "data:image/jpeg;base64," + "A".repeat(n);
  const lanes = [{ items: [{ slides: [{ blocks: [{ type: "image", src: img(1000) }, { type: "text", text: "data:image/ in text is 30 chars" }],
    L: [{ type: "grid", items: [{ type: "image", src: img(500) }] }] }] }], logo: "https://x.example/logo.png" }];
  const pre = "data:image/jpeg;base64,".length;
  eq("deckEmbeddedImageChars counts every data:image string, nested", deckEmbeddedImageChars(lanes), 1000 + 500 + 2 * pre + "data:image/ in text is 30 chars".length);
  eq("non-image strings and non-objects count 0", deckEmbeddedImageChars([{ a: "https://x", b: 5, c: null, d: true }]), 0);
  // V3: grid > grid > grid > grid > image (MAX_BLOCK_DEPTH = 4 block levels) in a
  // full deck path is counted.
  let blk = { type: "image", src: img(700) };
  for (let k = 0; k < 4; k++) blk = { type: "grid", items: [{ blocks: [blk] }] };
  const deepDeck = [{ items: [{ slides: [{ blocks: [blk], L: [], R: [] }] }] }];
  eq("deck walk counts an image under 4 nested grids", deckEmbeddedImageChars(deepDeck), 700 + pre);
  let deep = { src: img(10) }; for (let k = 0; k < 200; k++) deep = { next: deep };
  assert("depth-capped walk (200-deep nesting does not throw)", deckEmbeddedImageChars(deep) === 0);
  const used = deckEmbeddedImageChars(lanes);
  const B = animatedDeckBudget();
  assert("animatedFitsDeck: fits up to the budget, not past it",
    animatedFitsDeck(lanes, B - used) && !animatedFitsDeck(lanes, B - used + 1));
  // Save limit per host, and the budget derived from it.
  eq("local/desktop save cap is 20 MiB", VELA_DECK_SAVE_MAX_BYTES, 20 * 1024 * 1024);
  const serveSrc = fs.readFileSync(path.join(__dirname, "..", "tools/vela-dev/scripts/serve.py"), "utf8");
  assert("parity: serve.py SAVE_MAX_BYTES is 20 * 1024 * 1024", /^SAVE_MAX_BYTES = 20 \* 1024 \* 1024$/m.test(serveSrc));
  eq("artifact / unknown host → 5 MB (documented, unverified)", velaDeckSaveLimit(), VELA_ARTIFACT_SAVE_MAX_BYTES);
  eq("serve.py local mode → 20 MiB", load(makeEnv({ w: 1, h: 1 }), { local: true }).velaDeckSaveLimit(), VELA_DECK_SAVE_MAX_BYTES);
  eq("desktop (agent flag) → 20 MiB", load(makeEnv({ w: 1, h: 1 }), { flags: { __velaAgentReady: false } }).velaDeckSaveLimit(), VELA_DECK_SAVE_MAX_BYTES);
  for (const lim of [VELA_ARTIFACT_SAVE_MAX_BYTES, VELA_DECK_SAVE_MAX_BYTES])
    assert(`budget for a ${lim}-byte cap leaves >= 20% headroom`, animatedDeckBudget(lim) <= lim * 0.8 && animatedDeckBudget(lim) > 0);
  assert("artifact: two max-size animations do not fit one deck", animatedDeckBudget(VELA_ARTIFACT_SAVE_MAX_BYTES) < 2 * ANIMATED_KEEP_MAX);
  // C1 scenario: two ~2.1 MB GIFs (2.82 M chars each) on a 5 MB host.
  const g1 = [{ items: [{ slides: [{ blocks: [{ type: "image", src: "data:image/gif;base64," + "A".repeat(2820000) }] }] }] }];
  assert("artifact host: the 2nd 2.8 M-char GIF does not fit (would pass the 5 MB cap)", !animatedFitsDeck(g1, 2820000, animatedDeckBudget(VELA_ARTIFACT_SAVE_MAX_BYTES)));
  assert("local host: the same 2nd GIF fits a 20 MiB deck", animatedFitsDeck(g1, 2820000, animatedDeckBudget(VELA_DECK_SAVE_MAX_BYTES)));

  console.log("\n═══ animatedImageKeep ═══");
  const gifUri = fx("anim.gif", "image/gif");
  assert("fixture GIF is kept", keep(gifUri, info(gifUri), 48, 48));
  assert("no info → not kept", !keep(gifUri, null, 48, 48));
  assert("unknown size → not kept", !keep(gifUri, info(gifUri), 0, 0));
  const big = "data:image/gif;base64," + "A".repeat(ANIMATED_KEEP_MAX);
  assert("over ANIMATED_KEEP_MAX → not kept", !keep(big, { mime: "image/gif", frames: 2 }, 48, 48));
  assert("frame over ANIMATED_MAX_FRAME_PIXELS → not kept", !keep(gifUri, { mime: "image/gif", frames: 2 }, 2001, 2000)
    && keep(gifUri, { mime: "image/gif", frames: 2 }, 2000, 2000));
  const fr = Math.floor(ANIMATED_MAX_TOTAL_PIXELS / 1e6);
  assert("size x frames over ANIMATED_MAX_TOTAL_PIXELS → not kept", !keep(gifUri, { mime: "image/gif", frames: fr + 1 }, 1000, 1000)
    && keep(gifUri, { mime: "image/gif", frames: Math.min(fr, ANIMATED_MAX_FRAMES) }, 1000, 1000));
  // A data URL over the keep cap is read by prefix only: still detected, fast.
  // A char that is not base64 after the first 1,000,000: a full read would
  // reject the value (null); the prefix read never sees it.
  const big64 = uri("image/gif", Buffer.concat([bytes("anim.gif"), Buffer.alloc(3 * 1024 * 1024)]));
  const head = big64.indexOf(",") + 1;
  const poisoned = big64.slice(0, head + 1000000) + "!" + big64.slice(head + 1000001);
  const pi = info(poisoned);
  assert("large animated GIF: detected from the first 1,000,000 base64 chars only", pi && pi.frames === 2 && !pi.url, JSON.stringify(pi));
  const t1 = Date.now(); info(uri("image/gif", Buffer.concat([bytes("anim.gif"), Buffer.alloc(20 * 1024 * 1024)])));
  assert(`20 MB animated GIF walk is fast (${Date.now() - t1} ms)`, Date.now() - t1 < 1000);

  console.log("\n═══ compressImage + keepAnimation ═══");
  for (const [f, m] of [["anim.gif", "image/gif"], ["anim.webp", "image/webp"], ["anim.png", "image/png"]]) {
    const d = fx(f, m);
    let keeps = 0;
    const kept = await compressImage(d, 800, 0.7, { strict: true, keepAnimation: true, onKeep: () => keeps++ });
    assert(`${f}: keepAnimation keeps the original bytes, onKeep called once`, kept === d && keeps === 1, String(kept).slice(0, 40));
  }
  const apk = await compressImage("data:image/apng;base64," + apngB64, 800, 0.7, { strict: true, keepAnimation: true });
  assert("image/apng paste is kept, stored as image/png", apk === "data:image/png;base64," + apngB64, String(apk).slice(0, 30));
  const still = await compressImage(fx("still.gif", "image/gif"), 800, 0.7, { strict: true, keepAnimation: true });
  assert("still GIF is re-encoded as before", still === REENCODED, still);
  const noOpt = await compressImage(gifUri, 800, 0.7, { strict: true });
  assert("without keepAnimation (chat path) the old re-encode is unchanged", noOpt === REENCODED, noOpt);
  // Over the size cap: re-encoded still, and the caller is told.
  let stills = 0;
  const pad = Buffer.concat([bytes("anim.gif"), Buffer.alloc(Math.ceil(ANIMATED_KEEP_MAX * 3 / 4))]);
  const r = await compressImage(uri("image/gif", pad), 800, 0.7, { strict: true, keepAnimation: true, onStill: () => stills++ });
  assert("animated GIF over the size cap → still re-encode + onStill", r === REENCODED && stills === 1, `${String(r).slice(0, 30)} stills=${stills}`);
  // The strict pixel cap still applies to animated images.
  const bomb = load(makeEnv({ w: 10000, h: 10000 }));
  const rb = await bomb.compressImage(gifUri, 800, 0.7, { strict: true, keepAnimation: true });
  assert("animated GIF over IMAGE_MAX_PIXELS → null (strict)", rb === null, String(rb).slice(0, 30));
  // Small file, large canvas (under IMAGE_MAX_PIXELS, over the frame budget): still.
  let s2 = 0;
  const wide = load(makeEnv({ w: 3000, h: 3000 }));
  const rw = await wide.compressImage(gifUri, 800, 0.7, { strict: true, keepAnimation: true, onStill: () => s2++ });
  assert("animated GIF with a 9 Mpx canvas → still re-encode + onStill", rw === REENCODED && s2 === 1, String(rw).slice(0, 30));
  const err = load(makeEnv({ error: true }));
  const re = await err.compressImage(gifUri, 800, 0.7, { strict: true, keepAnimation: true });
  assert("animated GIF that does not decode → null (strict)", re === null, String(re).slice(0, 30));

  console.log("\n═══ PPTX media content types ═══");
  {
    const ps = fs.readFileSync(path.join(__dirname, "..", "src/parts/part-pptx.jsx"), "utf8");
    const i0 = ps.indexOf("const pptxContentTypes = "), i1 = ps.indexOf("\n};\n", i0);
    // eslint-disable-next-line no-new-func
    const ct = Function(ps.slice(i0, i1 + 3) + "; return pptxContentTypes;")();
    const xml = ct(1, ["png", "jpeg", "gif", "svg"], false);
    assert("gif media → image/gif", xml.includes('<Default Extension="gif" ContentType="image/gif"/>'), (xml.match(/Extension="gif"[^>]*/) || [""])[0]);
    assert("png / jpeg / svg unchanged", xml.includes('Extension="png" ContentType="image/png"') && xml.includes('Extension="jpeg" ContentType="image/jpeg"') && xml.includes('Extension="svg" ContentType="image/svg+xml"'));
  }

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("FATAL:", e); process.exit(1); });
