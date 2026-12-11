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
const prelude = reLine + "\n" + pxLine + "\nfunction sanitizeImageDataUri(s) { return typeof s === 'string' && SAFE_RASTER_DATA_IMAGE.test(s) ? s : ''; }\n";
const body = prelude + src.slice(cStart, cEnd) +
  "\n;return { compressImage, animatedImageInfo, animatedImageKeep, ANIMATED_KEEP_MAX, ANIMATED_MAX_FRAMES, ANIMATED_MAX_FRAME_PIXELS, ANIMATED_MAX_TOTAL_PIXELS };";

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
const load = (env) => Function("Image", "document", body)(env.Image, env.document);

let pass = 0, fail = 0;
const ok = (n) => { pass++; console.log("  ✅ " + n); };
const bad = (n, d) => { fail++; console.log("  ❌ " + n + (d ? " — " + d : "")); };
const assert = (n, cond, d) => (cond ? ok(n) : bad(n, d));

const FX = path.join(__dirname, "fixtures", "animated");
const bytes = (f) => fs.readFileSync(path.join(FX, f));
const uri = (mime, buf) => `data:${mime};base64,${Buffer.from(buf).toString("base64")}`;
const fx = (f, mime) => uri(mime, bytes(f));

(async () => {
  const API = load(makeEnv({ w: 48, h: 48 }));
  const { animatedImageInfo: info, animatedImageKeep: keep, compressImage, ANIMATED_KEEP_MAX, ANIMATED_MAX_FRAMES, ANIMATED_MAX_FRAME_PIXELS, ANIMATED_MAX_TOTAL_PIXELS } = API;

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
  const padded = Buffer.concat([bytes("anim.gif"), Buffer.alloc(20 * 1024 * 1024)]);
  const t1 = Date.now(); const pi = info(uri("image/gif", padded));
  assert(`20 MB animated GIF: detected from a prefix (${Date.now() - t1} ms)`, pi && pi.frames === 2 && Date.now() - t1 < 200, JSON.stringify(pi));

  console.log("\n═══ compressImage + keepAnimation ═══");
  for (const [f, m] of [["anim.gif", "image/gif"], ["anim.webp", "image/webp"], ["anim.png", "image/png"]]) {
    const d = fx(f, m);
    const kept = await compressImage(d, 800, 0.7, { strict: true, keepAnimation: true });
    assert(`${f}: keepAnimation keeps the original bytes`, kept === d, String(kept).slice(0, 40));
  }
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

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error("FATAL:", e); process.exit(1); });
