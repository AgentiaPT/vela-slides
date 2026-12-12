// © 2025-present Rui Quintino. Vela Slides — licensed under ELv2. See LICENSE.
// ━━━ Slide Panel ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
const VIRTUAL_W = 960, VIRTUAL_H = 540;

const PREVIEW_RATIOS = [
  { id: "16:9", label: "16:9", w: 1920, h: 1080 },
  { id: "1:1", label: "1:1", w: 1080, h: 1080 },
  { id: "4:5", label: "4:5", w: 1080, h: 1350 },
  { id: "auto", label: "Fit", w: null, h: null },
];

// Same zoom calculation as PDF export — keeps text optically consistent across ratios
function computeVirtualDims(ratioId) {
  if (ratioId === "auto") return { vw: VIRTUAL_W, vh: VIRTUAL_H, isAuto: true };
  const r = PREVIEW_RATIOS.find((p) => p.id === ratioId) || PREVIEW_RATIOS[0];
  const rh0 = Math.round(VIRTUAL_W * (r.h / r.w));
  const heightRatio = rh0 / VIRTUAL_H;
  const zoom = heightRatio <= 1.05 ? 1 : Math.pow(heightRatio, 0.45);
  return { vw: Math.round(VIRTUAL_W / zoom), vh: Math.round(rh0 / zoom), isAuto: false };
}

function loadHtml2Canvas() {
  return new Promise((resolve) => {
    if (window.html2canvas) { resolve(window.html2canvas); return; }
    // Fail-safe: the desktop (Neutralino) webview blocks this CDN via CSP and
    // has no network, so onload may never fire. Resolve null on error/timeout
    // instead of hanging — callers fall back to layout-stats-only (no thumbnail).
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    setTimeout(() => done(window.html2canvas || null), 4000);
    if (!window._h2cLoading) {
      window._h2cLoading = true;
      const s = document.createElement("script");
      s.src = "https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js";
      s.onload = () => { window._h2cLoaded = true; done(window.html2canvas || null); };
      s.onerror = () => { window._h2cLoading = false; done(null); };
      document.head.appendChild(s);
    } else {
      const check = setInterval(() => { if (window.html2canvas) { clearInterval(check); done(window.html2canvas); } }, 50);
    }
  });
}

// Optimized slide capture: tiny thumbnail (192×108) at aggressive JPEG compression
// All sizes ≤768px = 1 API tile = 170 tokens regardless, so we minimize payload (~1KB vs ~25KB)
async function captureSlide(el, h2c) {
  const raw = await h2c(el, { useCORS: true, scale: 0.25, backgroundColor: null, logging: false });
  // Downscale to 192×108 for minimum payload
  const MAX_W = 192;
  const ratio = Math.min(1, MAX_W / raw.width);
  const w = Math.round(raw.width * ratio), h = Math.round(raw.height * ratio);
  const small = document.createElement("canvas");
  small.width = w; small.height = h;
  const ctx = small.getContext("2d");
  ctx.drawImage(raw, 0, 0, w, h);
  const dataUrl = small.toDataURL("image/jpeg", 0.15);
  return dataUrl.replace(/^data:image\/\w+;base64,/, "");
}

// ━━━ Slide Layout Stats (DOM-measured) ━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// Measures the rendered slide DOM to give AI structured visual context
// without screenshots. Returns a compact text report.
function computeSlideLayoutStats(slideEl) {
  if (!slideEl) return null;
  // A narrow (portrait) canvas is a view for a phone. The AI edits the 16:9
  // slide, so it gets no layout data from that view.
  if (slideEl.querySelector("[data-vela-narrow]")) return null;
  try {
    const canvasW = slideEl.offsetWidth || VIRTUAL_W;
    const canvasH = slideEl.offsetHeight || VIRTUAL_H;
    // Get all direct children (blocks)
    const children = Array.from(slideEl.children);
    if (children.length === 0) return null;
    // Find the content container (usually first child with blocks)
    let contentEl = slideEl;
    // If there's a single wrapper div, look inside it
    if (children.length === 1 && children[0].children.length > 0) contentEl = children[0];
    const blocks = Array.from(contentEl.children);
    if (blocks.length === 0) return null;

    // Measure each block
    const blockStats = [];
    let totalContentH = 0;
    let lastBlockBottom = 0;
    for (const block of blocks) {
      const rect = block.getBoundingClientRect();
      const parentRect = contentEl.getBoundingClientRect();
      const relTop = rect.top - parentRect.top;
      const relBottom = relTop + rect.height;
      const h = Math.round(rect.height);
      if (h <= 0) continue;
      // Try to identify block type from data attributes or class
      const type = block.dataset?.blockType || block.className?.split(" ")[0] || "unknown";
      const text = (block.textContent || "").slice(0, 30).trim();
      blockStats.push({ type, h, top: Math.round(relTop), text });
      totalContentH += h;
      if (relBottom > lastBlockBottom) lastBlockBottom = relBottom;
    }

    const fillPct = Math.round((lastBlockBottom / canvasH) * 100);
    const blankPct = 100 - fillPct;
    const overflow = lastBlockBottom > canvasH;

    // Vertical distribution: where is the content mass?
    const midpoint = canvasH / 2;
    let topWeight = 0, bottomWeight = 0;
    for (const b of blockStats) {
      const center = b.top + b.h / 2;
      if (center < midpoint) topWeight += b.h; else bottomWeight += b.h;
    }
    const distribution = topWeight > bottomWeight * 2 ? "top-heavy" : bottomWeight > topWeight * 2 ? "bottom-heavy" : "balanced";

    // Build compact report
    const lines = [
      `Canvas: ${canvasW}×${canvasH}px | Content: ${Math.round(lastBlockBottom)}px (${fillPct}% fill) | Blank: ${blankPct}% | ${overflow ? "⚠ OVERFLOW" : "OK"}`,
      `Distribution: ${distribution} | Blocks: ${blockStats.length}`,
      `Heights: ${blockStats.map((b) => `${b.type}:${b.h}px`).join(", ")}`,
    ];
    return lines.join("\n");
  } catch (e) {
    dbg("Layout stats error:", e);
    return null;
  }
}

// ━━━ Virtual Slide ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// A fill canvas at least this much taller than wide uses the narrow layout.
const NARROW_FILL_RATIO = 1.2;
function VirtualSlide({ slide, index, total, innerRef, branding, editable, onEdit, mode = "fit-width", onBlockEdit, blockEditing, fontScale, virtualW, virtualH, bordered, reviewMode, itemId, dispatch: externalDispatch, displayIndex, displayTotal, hideSlideNumber, forceEdit, story, storyAnimate, onStoryJump, onStoryZoomOut, flashBlock = -1 }) {
  const outerRef = useRef(null);
  // "fill-portrait" (the phone editor): the narrow canvas in a portrait
  // container, and the fixed letterbox canvas (as fit-viewport) in any other.
  const isFill = mode === "fill" || mode === "fill-portrait";

  // Compute fill dims eagerly from window size to avoid first-frame 16:9 flash
  // (fullscreen container is position:fixed inset:0, so window size = container size)
  const computeFillDims = (cw, ch) => {
    if (!cw || !ch) return null;
    const containerRatio = ch / cw;
    // Portrait container (a phone): a narrow canvas close to real size (about
    // 0.92 CSS px per virtual px). SlideContent stacks every layout in one
    // column there (narrow), so text stays readable instead of one third size.
    if (containerRatio >= NARROW_FILL_RATIO) {
      const nw = Math.round(Math.min(620, Math.max(400, cw / 0.92)));
      return { vw: nw, vh: Math.round(nw * containerRatio), narrow: true };
    }
    if (mode === "fill-portrait") return { vw: virtualW || VIRTUAL_W, vh: virtualH || VIRTUAL_H };
    const rh0 = Math.round(VIRTUAL_W * containerRatio);
    const heightRatio = rh0 / VIRTUAL_H;
    const zoom = heightRatio <= 1.05 ? 1 : Math.pow(heightRatio, 0.45);
    return { vw: Math.round(VIRTUAL_W / zoom), vh: Math.round(rh0 / zoom) };
  };

  const initialFill = isFill ? computeFillDims(window.innerWidth, window.innerHeight) : null;
  const initialScale = initialFill ? Math.min(window.innerWidth / initialFill.vw, window.innerHeight / initialFill.vh) : 1;
  const initialOffset = initialFill ? { x: (window.innerWidth - initialFill.vw * initialScale) / 2, y: (window.innerHeight - initialFill.vh * initialScale) / 2 } : { x: 0, y: 0 };
  const [scale, setScale] = useState(initialScale);
  const [offset, setOffset] = useState(initialOffset);
  const [fillDims, setFillDims] = useState(initialFill);

  const vw = isFill ? (fillDims?.vw || VIRTUAL_W) : (virtualW || VIRTUAL_W);
  const vh = isFill ? (fillDims?.vh || VIRTUAL_H) : (virtualH || VIRTUAL_H);

  // useLayoutEffect ensures fill dims are calculated BEFORE first paint
  // (useEffect would cause a 16:9 flash on the first slide in fill mode)
  useLayoutEffect(() => {
    const el = outerRef.current; if (!el) return;
    const calc = () => {
      const cw = el.clientWidth, ch = el.clientHeight;
      if (isFill && cw > 0 && ch > 0) {
        const fd = computeFillDims(cw, ch);
        if (fd) {
          setFillDims(fd);
          const sw = cw / fd.vw, sh = ch / fd.vh;
          const s = Math.min(sw, sh);
          setScale(s);
          setOffset({ x: (cw - fd.vw * s) / 2, y: (ch - fd.vh * s) / 2 });
        }
      } else if (mode === "fit-viewport") {
        const sw = cw / vw, sh = ch / vh;
        const s = Math.min(sw, sh);
        setScale(s);
        setOffset({ x: (cw - vw * s) / 2, y: (ch - vh * s) / 2 });
      } else {
        setScale(cw / vw);
        setOffset({ x: 0, y: 0 });
      }
    };
    calc();
    const ro = new ResizeObserver(calc);
    ro.observe(el); return () => ro.disconnect();
  }, [mode, vw, vh, isFill]);

  // Encoder-gated the same way the main SlideContent render does (part-blocks.jsx)
  // — this thumbnail/fullscreen wrapper is a separate render sink for the same
  // deck-supplied bg/bgGradient scalars. (v13.26)
  // The deck theme bg (deck.theme / slide.theme) comes after the slide's own bg.
  const deckTheme = React.useContext(DeckThemeContext);
  const themeBg = resolveSlideTheme(deckTheme, slide).tokens.bg;
  const bg = cssColor(slide?.bg) || cssGradient(slide?.bgGradient) || cssColor(themeBg) || T.slideBg;
  const isFullscreen = mode === "fit-viewport" || isFill;
  const aspectRatio = `${vw}/${vh}`;
  // The Present surface (fullscreen, not the editor's bordered viewport). It
  // stays a present surface with presentEdit on, so editor-only chrome such as
  // the caption chip and tile drag never shows there.
  const presentSurface = isFullscreen && !bordered;

  return (
    <div ref={outerRef} style={isFullscreen
      ? bordered || isFill
        ? { position: "absolute", inset: 0, background: bg, overflow: "hidden", borderRadius: 6, border: `1px solid ${T.border}` }
        : { position: "absolute", inset: 0, background: bg, overflow: "hidden" }
      : { width: "100%", aspectRatio, position: "relative", overflow: "hidden", borderRadius: 6, border: `1px solid ${T.border}` }}>
      <div ref={innerRef} data-testid={bordered ? "slide-viewport" : undefined} style={{
        width: vw, height: vh,
        transform: isFullscreen ? `translate(${offset.x}px, ${offset.y}px) scale(${scale})` : `scale(${scale})`,
        transformOrigin: "top left", background: bg, position: "absolute", top: 0, left: 0,
      }}>
        {slide && <SlideContent key={`${index}-${vw}-${isFill && fillDims?.narrow ? "narrow" : vh}`} slide={slide} index={index} total={total} branding={branding} editable={editable} onEdit={onEdit} presenting={((mode === "fit-viewport" || isFill) && !bordered) && !forceEdit} onBlockEdit={onBlockEdit} blockEditing={blockEditing} fontScale={fontScale} reviewMode={reviewMode} itemId={itemId} dispatch={externalDispatch} displayIndex={displayIndex} displayTotal={displayTotal} hideSlideNumber={hideSlideNumber} flashBlock={flashBlock}
          narrowW={isFill && fillDims?.narrow ? vw : 0}
          story={story} storyAnimate={storyAnimate === undefined ? presentSurface : !!storyAnimate} onStoryJump={onStoryJump} onStoryZoomOut={onStoryZoomOut} presentSurface={presentSurface} />}
      </div>
    </div>
  );
}

// Convenience aliases for readability
function FullscreenSlide({ mode, ...props }) { return <VirtualSlide {...props} mode={mode || "fit-viewport"} />; }

// ━━━ Scope Selector (shared by improve + timing) ━━━━━━━━━━━━━━━━━━
function ScopeSelector({ icon, scope, setScope, concept, slideIndex, slides, currentLane, lanes, isMobile, children }) {
  const scopeOptions = [
    { key: "slide", label: `Slide ${slideIndex + 1}`, count: 1 },
    { key: "module", label: isMobile ? concept.title.slice(0, 12) + (concept.title.length > 12 ? "…" : "") : concept.title, count: slides.length },
    { key: "section", label: isMobile ? "Section" : (currentLane?.title || "Section"), count: currentLane?.items.reduce((s, i) => s + (i.slides?.length || 0), 0) || 0 },
    { key: "all", label: "All", count: lanes.reduce((s, l) => s + l.items.reduce((s2, i) => s2 + (i.slides?.length || 0), 0), 0) },
  ];
  return (
    <div style={{ display: "flex", gap: 4, alignItems: "center", flexWrap: isMobile ? "nowrap" : "wrap", overflowX: isMobile ? "auto" : "visible", WebkitOverflowScrolling: "touch" }}>
      <span style={{ fontSize: 14, flexShrink: 0 }}>{icon}</span>
      {scopeOptions.map((s) => <button key={s.key} onClick={() => setScope(s.key)} style={S.btn({ padding: "2px 8px", fontSize: 9, background: scope === s.key ? T.accent : "transparent", color: scope === s.key ? "#fff" : T.textDim, border: `1px solid ${scope === s.key ? T.accent : T.border}`, flexShrink: 0, whiteSpace: "nowrap" })}>{s.label} <span style={{ opacity: 0.6 }}>({s.count})</span></button>)}
      {children}
    </div>
  );
}
function BrandingPanel({ branding, guidelines, dispatch, isMobile, docked, onClose }) {
  const b = branding || defaultBranding;
  const [guidelinesOpen, setGuidelinesOpen] = useState(!!guidelines?.trim());
  const set = (patch) => {
    dispatch({ type: "SET_BRANDING", branding: patch });
    // Auto-enable when any branding value is set
    if (!b.enabled && Object.keys(patch).some(k => k !== "enabled" && patch[k])) {
      dispatch({ type: "SET_BRANDING", branding: { enabled: true } });
    }
  };
  const logoInputRef = useRef(null);

  const handleLogo = async (e) => {
    const file = e.target.files?.[0]; if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      set({ logo: reader.result });
    };
    reader.readAsDataURL(file);
  };

  const row = { display: "flex", alignItems: "center", gap: isMobile ? 4 : 8, marginBottom: 6, flexWrap: isMobile ? "wrap" : "nowrap" };
  const lbl = { fontFamily: FONT.mono, fontSize: 9, color: T.textDim, width: isMobile ? 40 : 52, flexShrink: 0, textTransform: "uppercase", letterSpacing: "0.03em" };
  const inp = (extra = {}) => ({ flex: 1, padding: "3px 6px", fontSize: 10, fontFamily: FONT.body, background: T.bgInput, border: `1px solid ${T.border}`, borderRadius: 3, color: T.text, outline: "none", minWidth: 0, ...extra });

  return (
    // docked: right-side properties pane (CR09) — fixed width, full editor
    // height, own scroll, sticky header with a close control. Undocked (mobile)
    // keeps the original full-width strip above the canvas.
    <div data-testid="branding-panel" data-docked={docked ? "right" : undefined} style={docked
      ? { width: 300, flexShrink: 0, height: "100%", overflowY: "auto", boxSizing: "border-box", padding: "0 14px 12px", borderLeft: `1px solid ${T.border}`, background: T.bgPanel }
      : { padding: "8px 12px", borderBottom: `1px solid ${T.border}`, background: T.accent + "08" }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 8, ...(docked ? { position: "sticky", top: 0, zIndex: 1, background: T.bgPanel, padding: "10px 0 8px", borderBottom: `1px solid ${T.border}` } : {}) }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <span style={{ fontSize: 13 }}>🎨</span>
          <span style={{ fontFamily: FONT.mono, fontSize: 10, fontWeight: 700, color: T.accent }}>BRANDING</span>
        </div>
        <span style={{ fontFamily: FONT.mono, fontSize: 9, color: b.enabled ? T.accent : T.textDim, marginLeft: docked ? "auto" : undefined }}>{b.enabled ? "● Active" : "○ Set values to activate"}</span>
        {onClose && <button data-testid="branding-panel-close" onClick={onClose} title="Close branding" aria-label="Close branding" style={{ background: "none", border: "none", color: T.textDim, cursor: "pointer", fontSize: 13, padding: "0 2px", lineHeight: 1 }}>✕</button>}
      </div>
        <div style={row}>
          <span style={lbl}>Header</span>
          <input type="color" value={b.accentColor || "#3B82F6"} onChange={(e) => set({ accentColor: e.target.value })} style={{ width: 22, height: 18, border: "none", padding: 0, cursor: "pointer", background: "transparent" }} />
          <input data-testid="branding-accent-height" type="range" min="0" max="8" value={b.accentHeight ?? 4} onChange={(e) => set({ accentHeight: parseInt(e.target.value) })} style={{ width: 50 }} />
          <span style={{ fontFamily: FONT.mono, fontSize: 9, color: T.textDim }}>{b.accentHeight ?? 4}px</span>
        </div>
        <div style={row}>
          <span style={lbl}>Logo</span>
          <input ref={logoInputRef} type="file" accept="image/*" onChange={handleLogo} style={{ display: "none" }} />
          {b.logo ? <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
            <img src={b.logo} style={{ height: 18, objectFit: "contain", borderRadius: 2 }} />
            <button onClick={() => set({ logo: null })} style={{ background: "none", border: "none", color: T.red, cursor: "pointer", fontSize: 10, padding: 0 }}>×</button>
          </div> : <button onClick={() => logoInputRef.current?.click()} style={S.btn({ padding: "2px 8px", fontSize: 9 })}>Upload</button>}
        </div>
        {b.logo && <>
          <div style={row}>
            <span style={lbl}>Corner</span>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 3, width: 52, flexShrink: 0 }}>
              {["top-left", "top-right", "bottom-left", "bottom-right"].map(pos => {
                const active = (b.logoPosition || "top-left") === pos;
                return <button key={pos} onClick={() => set({ logoPosition: pos })} title={pos} style={{
                  width: 24, height: 18, borderRadius: 3, border: `1.5px solid ${active ? T.accent : T.border}`,
                  background: active ? T.accent + "30" : "transparent", cursor: "pointer", position: "relative", padding: 0,
                }}><div style={{
                  width: 6, height: 6, borderRadius: 1, background: active ? T.accent : T.textDim,
                  position: "absolute",
                  top: pos.startsWith("top") ? 3 : undefined,
                  bottom: pos.startsWith("bottom") ? 3 : undefined,
                  left: pos.endsWith("left") ? 4 : undefined,
                  right: pos.endsWith("right") ? 4 : undefined,
                }} /></button>;
              })}
            </div>
            <span style={{ fontFamily: FONT.mono, fontSize: 9, color: T.textDim }}>{b.logoPosition || "top-left"}</span>
          </div>
          <div style={row}>
            <span style={lbl}>Size</span>
            <input type="range" min="20" max="120" step="2" value={b.logoSize || 56} onChange={(e) => set({ logoSize: parseInt(e.target.value) })} style={{ flex: 1 }} />
            <span style={{ fontFamily: FONT.mono, fontSize: 9, color: T.textDim, width: 30, textAlign: "right" }}>{b.logoSize || 56}px</span>
          </div>
        </>}
        <div style={row}>
          <span style={lbl}>Left</span>
          <input value={b.footerLeft || ""} onChange={(e) => set({ footerLeft: e.target.value })} placeholder="Name / Company" style={inp()} />
        </div>
        <div style={row}>
          <span style={lbl}>Center</span>
          <input value={b.footerCenter || ""} onChange={(e) => set({ footerCenter: e.target.value })} placeholder="Tagline" style={inp()} />
        </div>
        <div style={row}>
          <span style={lbl}>Right</span>
          <input value={b.footerRight === "auto" ? "" : (b.footerRight || "")} onChange={(e) => set({ footerRight: e.target.value || "auto" })} placeholder="auto (slide #)" style={inp()} />
        </div>
        <div style={row}>
          <span style={lbl}>Colors</span>
          <input type="color" value={b.footerBg?.startsWith("rgba") ? "#000000" : (b.footerBg || "#000000")} onChange={(e) => set({ footerBg: e.target.value + "cc" })} title="Footer bg" style={{ width: 22, height: 18, border: "none", padding: 0, cursor: "pointer", background: "transparent" }} />
          <input type="color" value={b.footerColor || "#94a3b8"} onChange={(e) => set({ footerColor: e.target.value })} title="Footer text" style={{ width: 22, height: 18, border: "none", padding: 0, cursor: "pointer", background: "transparent" }} />
          <span style={{ fontFamily: FONT.mono, fontSize: 9, color: T.textDim }}>bg / text</span>
        </div>
      <div style={{ borderTop: `1px solid ${T.border}`, marginTop: 6, paddingTop: 6 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6 }}>
          <span style={{ fontSize: 10 }}>📦</span>
          <span style={{ fontFamily: FONT.mono, fontSize: 9, fontWeight: 600, color: T.textMuted }}>IMAGE COMPRESSION</span>
        </div>
        <div style={row}>
          <span style={lbl}>Max W</span>
          <input type="range" min="300" max="960" step="20" value={b.imgMaxWidth || 600} onChange={(e) => set({ imgMaxWidth: parseInt(e.target.value) })} style={{ flex: 1 }} />
          <span style={{ fontFamily: FONT.mono, fontSize: 9, color: T.textDim, width: 30, textAlign: "right" }}>{b.imgMaxWidth || 600}px</span>
        </div>
        <div style={row}>
          <span style={lbl}>Quality</span>
          <input type="range" min="15" max="85" step="5" value={Math.round((b.imgQuality || 0.45) * 100)} onChange={(e) => set({ imgQuality: parseInt(e.target.value) / 100 })} style={{ flex: 1 }} />
          <span style={{ fontFamily: FONT.mono, fontSize: 9, color: T.textDim, width: 30, textAlign: "right" }}>{Math.round((b.imgQuality || 0.45) * 100)}%</span>
        </div>
      </div>
      <div style={{ borderTop: `1px solid ${T.border}`, marginTop: 6, paddingTop: 6 }}>
        <div onClick={() => setGuidelinesOpen(!guidelinesOpen)} style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: guidelinesOpen ? 6 : 0, cursor: "pointer" }}>
          <span style={{ fontSize: 10 }}>📋</span>
          <span style={{ fontFamily: FONT.mono, fontSize: 9, fontWeight: 600, color: guidelines?.trim() ? T.accent : T.textMuted }}>SLIDE RULES</span>
          <span style={{ fontSize: 9, color: guidelines?.trim() ? T.accent : T.textDim, marginLeft: "auto" }}>{guidelinesOpen ? "▾" : "▸"}{guidelines?.trim() ? ` · active` : ""}</span>
        </div>
        {guidelinesOpen && <>
          <textarea
            value={guidelines || ""}
            onChange={(e) => dispatch({ type: "SET_GUIDELINES", guidelines: e.target.value.slice(0, 2000) })}
            placeholder={"Persistent rules applied to EVERY improve/alternatives call.\nE.g.:\n- Light/white slide backgrounds, dark text, good contrast\n- Max 4 bullets per slide\n- Always include icons\n- Audience is senior engineers"}
            style={{ width: "100%", minHeight: 72, maxHeight: 160, padding: "6px 8px", fontSize: 10, fontFamily: FONT.mono, background: T.bgInput, border: `1px solid ${T.border}`, borderRadius: 3, color: T.text, outline: "none", resize: "vertical", boxSizing: "border-box", lineHeight: 1.5 }}
          />
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 3 }}>
            <span style={{ fontFamily: FONT.mono, fontSize: 9, color: (guidelines?.length || 0) > 1800 ? T.amber : T.textDim }}>{guidelines?.length || 0} / 2000</span>
            {guidelines?.trim() && <button onClick={() => dispatch({ type: "SET_GUIDELINES", guidelines: "" })} style={S.btn({ padding: "1px 6px", fontSize: 9 })}>Clear</button>}
          </div>
        </>}
      </div>
    </div>
  );
}

// ━━━ Cinema Tip — bookmarklet helper for browser fullscreen in artifacts ━━━
const CINEMA_BOOKMARKLET = 'javascript:void(document.querySelector(\'iframe[class="h-full w-full"]\').requestFullscreen())';
function CinemaTip({ onClose }) {
  const copyCode = () => { try { velaClipboard(CINEMA_BOOKMARKLET); } catch(_) {} onClose(); };
  return (
    <div onClick={(e) => e.stopPropagation()} style={{ position: "absolute", top: 50, right: 16, zIndex: 30, width: 280, background: "rgba(15,23,42,0.96)", border: `1px solid ${T.accent}40`, borderRadius: 10, padding: "14px 16px", boxShadow: "0 12px 40px rgba(0,0,0,0.6)", backdropFilter: "blur(12px)" }}>
      <div style={{ fontFamily: FONT.mono, fontSize: 13, fontWeight: 700, color: T.accent, marginBottom: 8 }}>{"⛵"} Cinema Mode</div>
      <div style={{ fontFamily: FONT.body, fontSize: 13, color: T.textMuted, lineHeight: 1.5, marginBottom: 10 }}>Go fullscreen in your browser. One-time setup — create a bookmark with this code as the URL:</div>
      <button onClick={copyCode} style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 14px", background: T.accent + "20", border: `1px solid ${T.accent}50`, borderRadius: 6, fontFamily: FONT.mono, fontSize: 13, fontWeight: 700, color: T.accent, cursor: "pointer", width: "100%" }}>{"📋"} Copy Bookmarklet Code</button>
      <div style={{ fontFamily: FONT.body, fontSize: 10, color: T.textDim, marginTop: 8, lineHeight: 1.5 }}>Then: right-click bookmarks bar → Add bookmark → paste as URL → name it "Vela Cinema". Click it while presenting.</div>
      <button onClick={onClose} style={{ position: "absolute", top: 8, right: 10, background: "none", border: "none", color: T.textDim, cursor: "pointer", fontSize: 14 }}>{"✕"}</button>
    </div>
  );
}

// ━━━ Presenter TOC — slide-out panel on left edge in fullscreen ━━━
// Returns { text, source, blockIndex } — source: "heading"|"badge"|"fallback"
function getSlideSource(slide, idx) {
  if (slide?._virtual) return { text: slide.blocks?.find((b) => b.type === "heading")?.text || "Title Card", source: "heading", blockIndex: 0 };
  const blocks = slide?.blocks || [];
  const hi = blocks.findIndex((b) => b.type === "heading");
  if (hi >= 0 && blocks[hi].text) return { text: blocks[hi].text, source: "heading", blockIndex: hi };
  const bi = blocks.findIndex((b) => b.type === "badge");
  if (bi >= 0 && blocks[bi].text) return { text: blocks[bi].text, source: "badge", blockIndex: bi };
  return { text: `Slide ${idx + 1}`, source: "fallback", blockIndex: -1 };
}
function getSlideTitle(slide, idx) { return getSlideSource(slide, idx).text; }

// Search text of one slide (shared by Present and the editor): every string in
// the slide's blocks and in the column areas L / R (nested layouts too), each
// flagged when it sits in a hidden block. Each entry: { text, hidden, area, block }
// where area is "blocks" | "L" | "R" and block the TOP-LEVEL index in that area
// (area null, block -1 for slide.title). Styling, media and id keys are skipped
// so colours and data URIs never match. The walk only reads: own enumerable keys
// (Object.keys), prototype-named keys skipped, depth cap 8 (a read walk emits
// nothing at the cap, so returning there is correct). The text is only compared
// and rendered as React text children, never as markup or a style/URL value.
//
// Key classes (search reads prose only). Every key of SAFE_BLOCK_KEYS is in
// exactly one of SEARCH_PROSE_KEYS (text written to be read: searched) and
// PRESENT_SEARCH_SKIP (markup, colours, sizes, enums, icon names, ids, media,
// flags: never searched as raw strings; an svg block's `markup` gives only its
// visible <text> content through svgSearchText); the search-engine suite (SE9) fails on a key in
// neither set, so a new allowlisted field must get a class. Sub-objects (list
// items, grid cells, sides, quadrants) keep any key (no allowlist at ingress),
// so the walk skips by PRESENT_SEARCH_SKIP, which also lists the non-prose item
// keys the renderers read (iconBg, status, gate, highlight, borderRadius).
// Ambiguous keys: `alt` (not on the slide, but reader-facing text: searched);
// `name` (the icon block's icon name: skipped); `lang` (code language: skipped).
const SEARCH_PROSE_KEYS = new Set([
  "text", "content", "title", "label", "value", "caption", "author", "alt", "items", "quadrants", "headers", "rows",
  "gateLabel", "loopLabel", "centerLabel", "centerSub", "annotation", "leftLabel", "rightLabel",
  "dividerLabel", "xLeft", "xRight", "yTop", "yBottom",
  // sub-object prose keys: flow/steps sublabel, timeline date, funnel drop, grid cell blocks
  "sublabel", "date", "drop", "blocks",
]);
const PRESENT_SEARCH_SKIP = new Set([
  "type", "hidden", "style", "link", "markup", "src", "fit", "lang", "copy", "name", "cols",
  "size", "align", "weight", "bold", "italic", "titleSize", "textSize", "labelSize", "sublabelSize", "captionSize",
  "color", "bg", "border", "borderColor", "titleColor", "textColor", "labelColor", "sublabelColor", "captionColor",
  "dateColor", "dotColor", "lineColor", "numberColor", "trackColor", "cellColor", "headerBg", "headerColor",
  "arrowColor", "gateColor", "loopColor", "annotationColor", "iconColor", "iconBg",
  "gap", "padding", "spacing", "maxWidth", "maxHeight", "height", "h", "rounded", "shadow", "bordered", "compact", "striped", "hideDivider",
  "icon", "iconShape", "circle", "strokeWidth", "direction", "connectorStyle", "activeStep", "gateIcon", "loop", "loopStyle",
  "showValue", "showIcons", "showLabels", "leftIcon", "rightIcon", "variant", "reveal",
  // sub-object and legacy non-prose keys
  "id", "image", "images", "svg", "bgGradient", "accent", "href", "url", "layout", "font", "comments",
  "status", "gate", "highlight", "borderRadius",
]);
// Slide keys: the walk reads only title, blocks / L / R and (editor) notes.
// Skipped: theme, layout, timing and flags; the legacy pre-block text fields
// (subtitle, quote, author, bullets: not rendered on the slide); speakerNotes
// and studyNotes (not in the search scope).
const SEARCH_SLIDE_KEYS = {
  prose: new Set(["title", "blocks", "L", "R", "notes"]),
  skip: new Set(["layout", "subtitle", "quote", "author", "bullets", "bg", "bgGradient", "bgImage", "color", "mutedColor", "accent", "theme",
    "align", "verticalAlign", "padding", "gap", "splitGap", "contentFlex", "imageFlex", "imageCols",
    "duration", "timeLock", "hidden", "reviewed", "story", "speakerNotes", "studyNotes", "comments", "image"]),
};
// Visible text of SVG markup: the content of each <text> element (with its
// <tspan>/<textPath> children), entities decoded. Tag names, attributes and
// <title>/<desc> are not read. Linear indexOf scan (no backtracking regex) over
// a capped prefix. The result is plain text for the search only (never a sink).
const SVG_SEARCH_MAX = 200000;
const SVG_ENTITIES = { lt: "<", gt: ">", amp: "&", quot: "\"", apos: "'", nbsp: " " };
// Drop tags and comments from <text> content; </tspan> gives a space (tspans
// are often separate lines). An unclosed tag or comment ends the text.
function svgStripTags(s) {
  let o = "", i = 0;
  while (i < s.length) {
    const lt = s.indexOf("<", i);
    if (lt < 0) { o += s.slice(i); break; }
    o += s.slice(i, lt);
    if (s.startsWith("<!--", lt)) { const e = s.indexOf("-->", lt + 4); if (e < 0) break; i = e + 3; continue; }
    const gt = s.indexOf(">", lt);
    if (gt < 0) break;
    if (s.slice(lt, lt + 7).toLowerCase() === "</tspan") o += " ";
    i = gt + 1;
  }
  return o;
}
function svgSearchText(markup) {
  if (typeof markup !== "string" || !markup) return "";
  const src = markup.length > SVG_SEARCH_MAX ? markup.slice(0, SVG_SEARCH_MAX) : markup;
  // ASCII-only lower case: same length as src, so an offset in `lower` is an
  // offset in `src` (toLowerCase can change the length, e.g. U+0130).
  const lower = src.replace(/[A-Z]+/g, (m) => m.toLowerCase());
  const parts = [];
  let pos = 0;
  while (pos < src.length) {
    const at = lower.indexOf("<text", pos);
    if (at < 0) break;
    const nx = lower.charAt(at + 5);
    if (nx !== ">" && nx !== "/" && !/\s/.test(nx)) { pos = at + 5; continue; }
    const open = lower.indexOf(">", at);
    if (open < 0) break;
    if (lower.charAt(open - 1) === "/") { pos = open + 1; continue; }
    const close = lower.indexOf("</text", open);
    if (close < 0) break;
    parts.push(svgStripTags(src.slice(open + 1, close)));
    pos = close + 6;
  }
  return parts.join(" ")
    .replace(/&(#x[0-9a-f]{1,6}|#[0-9]{1,7}|[a-z]+);/gi, (m, e) => {
      const n = e[0] !== "#" ? -1 : e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      if (n < 0) return SVG_ENTITIES[e.toLowerCase()] ?? m;
      return n > 0 && n <= 0x10FFFF && !(n >= 0xD800 && n <= 0xDFFF) ? String.fromCodePoint(n) : "";
    })
    .replace(/\s+/g, " ").trim();
}
// Search weight of a text by its field: heading text 6, a title / label (and
// slide.title) 3, other prose 1. The shown slide title is also scored in searchScore.
const SEARCH_KEY_WEIGHT = { title: 3, label: 3 };
function slideSearchTexts(slide) {
  const out = [];
  if (typeof slide?.title === "string" && slide.title) out.push({ text: slide.title, hidden: false, area: null, block: -1, w: 3 });
  const walk = (v, hidden, depth, area, block, w) => {
    if (v == null || depth > 8) return;
    if (typeof v === "string") { if (v && !v.startsWith("data:")) out.push({ text: v, hidden, area, block, w }); return; }
    if (Array.isArray(v)) { for (const x of v) walk(x, hidden, depth + 1, area, block, w); return; }
    if (typeof v === "object") {
      const h = hidden || v.hidden === true;
      if (v.type === "svg" && Object.prototype.hasOwnProperty.call(v, "markup")) {
        const t = svgSearchText(v.markup);
        if (t) out.push({ text: t, hidden: h, area, block, w: 1 });
      }
      for (const k of Object.keys(v)) {
        if (PRESENT_SEARCH_SKIP.has(k) || k === "__proto__" || k === "constructor" || k === "prototype") continue;
        const kw = v.type === "heading" && k === "text" ? 6 : Object.prototype.hasOwnProperty.call(SEARCH_KEY_WEIGHT, k) ? Math.max(w, SEARCH_KEY_WEIGHT[k]) : w;
        walk(v[k], h, depth + 1, area, block, kw);
      }
    }
  };
  // Depth 1 for each top-level block: the same depth the old walk over the
  // blocks array gave its items, so the depth cap does not change.
  for (const area of ["blocks", "L", "R"]) {
    const arr = Array.isArray(slide?.[area]) ? slide[area] : [];
    arr.forEach((b, i) => walk(b, false, 1, area, i, 1));
  }
  return out;
}
// Search fold: lower case, then accents removed, so "codigo" matches "código"
// and "código" matches "codigo" (query and text are folded the same way).
// Per non-ASCII run (most deck text is ASCII with a few accented letters):
// NFD, then drop combining diacritics (U+0300-036F and the other combining
// diacritic blocks) that follow a letter, then NFC; a run that starts with
// such diacritics right after an ASCII letter drops them too. Only these
// Latin-style diacritics fold: marks of other scripts (Devanagari vowel signs,
// the Japanese voiced mark, ...) change the word, so they stay. Runs are short
// and repeat, so each distinct run is folded once and cached (bounded). Static
// RegExps only (one-character lookbehind + one character class: linear).
const _searchNonAscii = /[^\x00-\x7f]/;
const _searchNonAsciiRun = /[^\x00-\x7f]+/g;
const _searchDiacritic = /(?<=\p{L})[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]+/gu;
const _searchLeadDiacritic = /^[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]+/;
const _searchIsDiacritic = /^[\u0300-\u036f\u1ab0-\u1aff\u1dc0-\u1dff\u20d0-\u20ff\ufe20-\ufe2f]$/;
const _searchIsLetter = /^\p{L}$/u;
const _searchAsciiLetter = /[a-z]/;
const SEARCH_FOLD_CACHE_MAX = 10000;
const _searchFoldRuns = new Map();
function searchFoldRun(run) {
  let f = _searchFoldRuns.get(run);
  if (f === undefined) {
    f = run.normalize("NFD").replace(_searchDiacritic, "").normalize("NFC");
    if (_searchFoldRuns.size >= SEARCH_FOLD_CACHE_MAX) _searchFoldRuns.clear();
    if (run.length <= 256) _searchFoldRuns.set(run, f);
  }
  return f;
}
// Fold once per text, across keystrokes: folded texts are cached by value (a
// value cache is never stale), within a total size budget; cleared when full.
// searchFoldText: the fold, no cache (slide text is folded once into the
// per-slide cache, searchSlideData). searchFold: the same with a value cache,
// for the short strings folded on every keystroke (slide titles, section
// names, queries). A value cache is never stale. Its budget counts input +
// output units (a fold can grow a string, U+FB2C -> 3 units); cleared when full.
function searchFoldText(raw) {
  if (!_searchNonAscii.test(raw)) return raw.toLowerCase(); // ASCII: nothing to fold
  return raw.toLowerCase().replace(_searchNonAsciiRun, (run, at, all) => {
    const r = at > 0 && _searchAsciiLetter.test(all[at - 1]) ? run.replace(_searchLeadDiacritic, "") : run;
    return r ? searchFoldRun(r) : "";
  });
}
const SEARCH_FOLD_TEXT_BUDGET = 8000000; // UTF-16 units: cached input + output
const _searchFoldTexts = new Map();
let _searchFoldTextSize = 0;
function searchFold(text) {
  const raw = typeof text === "string" ? text : String(text ?? "");
  if (!_searchNonAscii.test(raw)) return raw.toLowerCase(); // ASCII: no cache needed
  let f = _searchFoldTexts.get(raw);
  if (f !== undefined) return f;
  f = searchFoldText(raw);
  const size = raw.length + f.length;
  if (raw.length > 16 && size <= 131072) {
    if (_searchFoldTextSize + size > SEARCH_FOLD_TEXT_BUDGET) { _searchFoldTexts.clear(); _searchFoldTextSize = 0; }
    _searchFoldTexts.set(raw, f);
    _searchFoldTextSize += size;
  }
  return f;
}
// The fold of a text with, for each folded UTF-16 unit, the offset in the text
// it came from (map[f.length] = text.length). Used to place a hit back in the
// original text when folding changed the length (NFD text, "İ"). Folded one
// code point at a time; a diacritic right after a letter (or after such a
// diacritic) folds to nothing.
// minUnits: stop once the fold holds that many units (a prefix map; the end
// sentinel is then the offset where it stopped, and full is false).
// Per-character facts (fold, letter, diacritic) are cached by character.
const _searchCharInfo = new Map();
function searchCharInfo(ch) {
  let c = _searchCharInfo.get(ch);
  if (c === undefined) {
    c = { g: searchFoldText(ch), letter: _searchIsLetter.test(ch), dia: _searchIsDiacritic.test(ch) };
    if (_searchCharInfo.size >= SEARCH_FOLD_CACHE_MAX) _searchCharInfo.clear();
    _searchCharInfo.set(ch, c);
  }
  return c;
}
// Σ at o: ς when a cased letter comes before it and none after it, skipping
// case-ignorable characters (the Unicode Final_Sigma rule toLowerCase uses),
// else σ. Scans at most 16 units each way with no allocation for ASCII and
// Greek letters. Limit: more than 16 case-ignorable units next to a Σ can give
// a different fold than the whole text; the hit is then not highlighted (the
// map never misplaces a hit).
const _searchSigmaIgnorable = /\p{Case_Ignorable}/u;
const _searchCased = /\p{Cased}/u;
// 1 cased, 0 case-ignorable, -1 other; i is a UTF-16 index (a pair half reads
// the whole code point).
function _sigmaCasedAt(text, i) {
  const c = text.charCodeAt(i);
  if (c < 0x80) return (c >= 65 && c <= 90) || (c >= 97 && c <= 122) ? 1 : c === 39 || c === 46 || c === 58 || c === 94 || c === 96 ? 0 : -1;
  if ((c >= 0x391 && c <= 0x3a9 && c !== 0x3a2) || (c >= 0x3ac && c <= 0x3ce)) return 1; // Greek letters
  const lowHalf = (c & 0xfc00) === 0xdc00 && i > 0 && (text.charCodeAt(i - 1) & 0xfc00) === 0xd800;
  const ch = String.fromCodePoint(text.codePointAt(lowHalf ? i - 1 : i));
  return _searchSigmaIgnorable.test(ch) ? 0 : _searchCased.test(ch) ? 1 : -1;
}
function searchSigmaFold(text, o) {
  let j = o - 1, r = -1;
  for (let k = 0; j >= 0 && k < 16; j--, k++) { r = _sigmaCasedAt(text, j); if (r !== 0) break; }
  if (r !== 1) return "σ";
  for (let j2 = o + 1, k = 0; j2 < text.length && k < 16; j2++, k++) {
    const f = _sigmaCasedAt(text, j2);
    if (f === 1) return "σ";
    if (f === -1) break;
  }
  return "ς";
}
function searchFoldMap(text, minUnits = Infinity) {
  let f = "", prevLetter = false, o = 0;
  const map = [];
  while (o < text.length && f.length < minUnits) {
    const cp = text.codePointAt(o), n = cp > 0xffff ? 2 : 1;
    if (cp < 0x80) { // ASCII: 1:1, a letter when a-z / A-Z
      f += n === 1 && cp >= 65 && cp <= 90 ? String.fromCharCode(cp + 32) : text[o];
      map.push(o); prevLetter = (cp >= 65 && cp <= 90) || (cp >= 97 && cp <= 122); o += 1; continue;
    }
    const c = searchCharInfo(text.slice(o, o + n));
    if (!(prevLetter && c.dia)) {
      // Σ lower-cases by context (ς at a word end, else σ), as in the
      // whole-text fold: searchSigmaFold applies the Final_Sigma rule with a
      // bounded scan over Cased / Case_Ignorable characters.
      const g = cp === 0x3a3 ? searchSigmaFold(text, o) : c.g;
      for (let k = 0; k < g.length; k++) map.push(o);
      f += g;
      prevLetter = c.letter;
    }
    o += n;
  }
  map.push(o);
  return { f, map, full: o >= text.length };
}
// Query terms (q is lower case + trimmed). A query in double quotes is one
// exact phrase. Else each word is a term, and a slide matches when it holds
// every term, in any field. One word gives [q], so it acts as before. Max 8
// distinct terms. indexOf only, never a RegExp from the query.
const SEARCH_MAX_TERMS = 8;
function searchTerms(q) {
  if (typeof q !== "string") return [];
  const s = searchFold(q).trim();
  if (s.length > 2 && s.startsWith("\"") && s.endsWith("\"")) {
    const p = s.slice(1, -1).trim().replace(/\s+/g, " ");
    if (p) return [p];
  }
  return [...new Set(s.split(/\s+/).filter(Boolean))].slice(0, SEARCH_MAX_TERMS);
}
// The exact phrase of a query (quotes removed, single spaces).
function searchPhrase(q) {
  const t = searchTerms(q);
  return t.length === 1 ? t[0] : t.length ? searchFold(String(q)).trim().replace(/\s+/g, " ") : "";
}
// True when the text holds every term (case-insensitive).
function searchHasAll(text, terms) {
  if (typeof text !== "string" || !terms.length) return false;
  const lower = searchFold(text);
  return terms.every((t) => lower.includes(t));
}
// Relevance of one text: each hit (max 10 per text, indexOf only) counts 1,
// x1.5 when it starts a word, x2 when it is a whole word.
const _searchWordCh = /[\p{L}\p{N}_]/u;
// lower: the folded text when the caller has it (searchSlideData), else folded here.
function searchHitScore(text, q, lower) {
  if (!q || typeof text !== "string") return 0;
  if (lower === undefined) lower = searchFold(text);
  let s = 0, from = 0;
  for (let n = 0; n < 10; n++) {
    const at = lower.indexOf(q, from);
    if (at < 0) break;
    const end = at + q.length;
    const startW = at === 0 || !_searchWordCh.test(lower[at - 1]);
    const endW = end >= lower.length || !_searchWordCh.test(lower[end]);
    s += startW ? (endW ? 2 : 1.5) : 1;
    from = end;
  }
  return s;
}
// Phrase form of a text for the tier test: lower case; sentence and clause
// marks (. , ; : ! ? …) become a "|" word, so a phrase does not run over them;
// each other run of characters that are not letters or digits (markdown marks,
// hyphens, quotes, line breaks) becomes one space; padded with one space at
// each end. So "**Code** mode" and "code-mode" hold the phrase "code mode",
// "code. Mode" does not, and " code mode " matches whole words only. Static
// RegExps (one character class each, linear); the query never becomes a RegExp.
// Tiers read the first SEARCH_TIER_CHARS of a field (all of their tests use
// the same cut, so a long field gets one consistent tier; hits still count the
// whole field).
const SEARCH_TIER_CHARS = 20000;
const _searchStop = /[.,;:!?\u2026|]+/g;
// Spaces are left out of _searchNonWord and runs of spaces are collapsed after:
// the same result, but plain prose (one space between words) makes no
// replacement, which is about 10x faster on long fields. \p{M} keeps combining
// marks (NFD accents) inside their word.
// A mark with no letter, mark or digit before it (an emoji variation
// selector, a stray accent) is a non-word character too. Two disjoint branches
// under one "+" and a one-character lookbehind: linear.
const _searchNonWord = /(?:[^\p{L}\p{M}\p{N}| ]|(?<![\p{L}\p{M}\p{N}])\p{M})+/gu;
const _searchSpaces = / {2,}/g;
function searchNorm(text) { return searchNormFolded(searchFold(String(text))); }
// searchNorm of a text that is already folded (no second fold, no cache entry).
function searchNormFolded(low) {
  return " " + low.slice(0, SEARCH_TIER_CHARS).replace(_searchStop, " | ").replace(_searchNonWord, " ").replace(_searchSpaces, " ").trim() + " ";
}
// True when the words of norm (searchNorm form) hold every term inside a
// window of at most terms + SEARCH_NEAR words, in any order. Each term must
// be one word (else false). A word holds a term when it contains it. A "|"
// word (a sentence or clause mark, see searchNorm) ends the window, so near
// words never run over a stop mark (as the phrase tier). One pass over the
// words with a sliding window: O(words x terms).
const SEARCH_NEAR = 3;
function searchNear(norm, terms) {
  const ts = terms.map((t) => searchNorm(t).trim());
  if (ts.some((t) => !t || t.includes(" "))) return false;
  // Hot loop (runs per field per keystroke): no allocation per word; the
  // terms a word holds are a bit mask (searchTerms caps terms at 8).
  const n = ts.length, words = norm.trim().split(" ");
  let hi = [], hm = [], have = 0, lo = 0;
  const cnt = new Array(n).fill(0);
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (w === "|") { hi = []; hm = []; cnt.fill(0); have = 0; lo = 0; continue; }
    let m = 0;
    for (let k = 0; k < n; k++) if (w.includes(ts[k])) m |= 1 << k;
    if (!m) continue;
    hi.push(i); hm.push(m);
    for (let k = 0; k < n; k++) if ((m >> k) & 1 && cnt[k]++ === 0) have++;
    while (have === n) {
      if (i - hi[lo] + 1 <= n + SEARCH_NEAR) return true;
      const f = hm[lo++];
      for (let k = 0; k < n; k++) if ((f >> k) & 1 && --cnt[k] === 0) have--;
    }
  }
  return false;
}
// Match tier of one field for a query of 2+ terms (low = field text in lower
// case). 5: the exact phrase as whole words; 4: the phrase inside words
// ("code modes"); 3: all terms near each other (searchNear, any order); 2: all
// terms; 0: not all terms. Tiers 3-5 also need every raw term in the field.
// norm: the field's searchNormFolded form when the caller has it cached.
function searchFieldTier(low, terms, phraseNorm, norm) {
  low = low.slice(0, SEARCH_TIER_CHARS);
  if (!terms.every((t) => low.includes(t))) return 0;
  if (norm === undefined) norm = searchNormFolded(low);
  if (phraseNorm.trim() && norm.includes(phraseNorm)) return 5;
  if (phraseNorm.trim() && norm.includes(phraseNorm.trim())) return 4;
  return searchNear(norm, terms) ? 3 : 2;
}
// Per-slide search cache: the slideSearchTexts entries of a slide, each with
// its fold (low) and, on first use, its phrase form (norm), plus the folded
// notes. Keyed by the slide OBJECT in a WeakMap, so it is built once per slide
// and dropped with it. Sound because no production path edits a slide object
// in place: the reducer and the Vera engine always make new slide objects (the
// engine works on a deep copy). tests/test_reducer.cjs (every action type) and
// tests/test_engine_tools.cjs (C4, every editing tool) fail if that changes.
// The one exception is the dev-only test hook mutateBlocksInPlaceForTest
// (part-app.jsx), which no search test uses.
// A non-object slide is not cached.
// Memory: entries point at the slide's own strings (no copy) and add the
// folded, collapsed and phrase forms, about 1-4x the slide text for text that
// is searched. Old slide objects kept by undo history (MAX_HISTORY) keep their
// entries while history holds them. _searchSlideCacheSize counts the UTF-16
// units the cache adds; above the budget the cache starts again as a new
// WeakMap (slides are prepared again on the next search: slower once, never
// stale). The count only grows (GC is not observed), so a reset can come early.
const SEARCH_SLIDE_CACHE_BUDGET = 96e6;
// A reset within 5 s of the previous one doubles the budget, so a deck larger
// than the budget does not reset on every keystroke.
let _searchSlideCacheBudget = SEARCH_SLIDE_CACHE_BUDGET;
let _searchSlideCache = new WeakMap();
let _searchSlideCacheSize = 0;
let _searchSlideCacheLastReset = -Infinity;
function searchSlideCacheAdd(n) {
  _searchSlideCacheSize += n;
  if (_searchSlideCacheSize > _searchSlideCacheBudget) {
    const now = Date.now();
    if (now - _searchSlideCacheLastReset < 5000) _searchSlideCacheBudget *= 2;
    _searchSlideCacheLastReset = now;
    _searchSlideCache = new WeakMap(); _searchSlideCacheSize = 0;
  }
}
function searchSlideData(slide) {
  let d = slide && typeof slide === "object" ? _searchSlideCache.get(slide) : undefined;
  if (d) return d;
  const texts = slideSearchTexts(slide);
  let size = 0;
  for (const t of texts) { t.low = searchFoldText(t.text); size += t.low.length; }
  const notes = typeof slide?.notes === "string" ? { text: slide.notes, low: searchFoldText(slide.notes), notes: true } : null;
  if (notes) size += notes.low.length;
  d = { texts, notes, notesLow: notes ? notes.low : null };
  if (slide && typeof slide === "object") { searchSlideCacheAdd(size); _searchSlideCache.set(slide, d); }
  return d;
}
function searchTextNorm(t) {
  if (t.norm === undefined) { t.norm = searchNormFolded(t.low); searchSlideCacheAdd(t.norm.length); }
  return t.norm;
}
// Whitespace-collapsed text of an entry (and its fold, for ASCII text), made on
// first use and kept on the entry: the snippet of a later keystroke runs no
// regex over the field.
function searchTextFlat(t) {
  if (t.flat === undefined) {
    t.flat = t.text.replace(/\s+/g, " ");
    t.flatLow = _searchNonAscii.test(t.flat) ? null : t.flat.toLowerCase();
    searchSlideCacheAdd(t.flat.length + (t.flatLow ? t.flatLow.length : 0));
  }
  return t;
}
// Deck-level term weight (BM25 IDF, the Lucene form, always > 0): a term that
// is on few slides counts more than a term that is on most slides. slides:
// [[slide, idx]]. Returns Map term -> idf.
function searchIdf(slides, terms, opts) {
  const df = terms.map(() => 0);
  for (const [s, i] of slides) {
    const d = searchSlideData(s), title = searchFold(getSlideTitle(s, i));
    const notes = opts?.notes ? d.notesLow : null;
    terms.forEach((t, k) => {
      if (title.includes(t) || (notes && notes.includes(t)) || d.texts.some((x) => x.w && x.low.includes(t))) df[k]++;
    });
  }
  const n = slides.length;
  return new Map(terms.map((t, k) => [t, Math.log(1 + (n - df[k] + 0.5) / (df[k] + 0.5))]));
}
// Slide relevance for the result order, one number (higher first), compared
// as three keys in order (tie-break ranking):
// 1. tier x 1e6 (2+ terms only): the best searchFieldTier over the slide title
//    and visible block text (hidden text and notes give no tier);
// 2. field x 1e4: weight of the best field with that tier (slide title 10,
//    heading 6, title / label 3, other 1), so title > heading > body;
// 3. text score (max 9999): per term, the hits (searchHitScore) by field:
//    slide title 10 per hit, block text by field weight, hidden block text x0.3,
//    notes (opts.notes) 0.4; each term sum saturates (BM25 tf, k = SEARCH_SAT_K)
//    and is multiplied by its idf (searchIdf; 1 when not given). Then +20 when
//    the title is the whole query, else +8 when it starts with it.
const SEARCH_SAT_K = 12;
function searchScore(slide, idx, q, opts, idf) {
  const terms = searchTerms(q);
  if (!terms.length) return 0;
  const phrase = searchPhrase(q);
  const title = searchFold(getSlideTitle(slide, idx)).trim();
  const d = searchSlideData(slide), texts = d.texts;
  let s = 0;
  for (const t of terms) {
    let tf = searchHitScore(title, t, title) * 10;
    for (const f of texts) if (f.w) tf += searchHitScore(f.text, t, f.low) * f.w * (f.hidden ? 0.3 : 1);
    if (opts?.notes && d.notesLow !== null) tf += searchHitScore(slide.notes, t, d.notesLow) * 0.4;
    s += (idf?.get(t) ?? 1) * tf * (SEARCH_SAT_K + 1) / (tf + SEARCH_SAT_K);
  }
  if (title === phrase) s += 20; else if (title.startsWith(phrase)) s += 8;
  let tier = 0, fw = 0;
  if (terms.length > 1) {
    const pn = searchNorm(phrase);
    // Heaviest field first (stable): the first field with the top tier has the
    // top weight, so stop there.
    const fields = [{ low: title, w: 10 }, ...texts.filter((t) => t.w && !t.hidden)]
      .sort((a, b) => b.w - a.w);
    for (const f of fields) {
      const ft = searchFieldTier(f.low, terms, pn, f.text === undefined ? undefined : searchTextNorm(f));
      if (ft > tier) { tier = ft; fw = f.w; }
      if (tier === 5) break;
    }
  }
  return tier * 1e6 + fw * 1e4 + Math.min(9999, s);
}
// Render index of a matched top-level block: the `i` that the editor canvas
// (SlideContent → renderBlockItem) gives it. blocks → i; column L → after the
// blocks; column R → after blocks + L. Column areas render only on a "cols"
// slide; else (or when the index is not exact) -1 = no block.
function searchRenderIndex(slide, area, idx) {
  if (typeof idx !== "number" || idx < 0) return -1;
  const nB = Array.isArray(slide?.blocks) ? slide.blocks.length : 0;
  if (area === "blocks") return idx;
  const isCols = slide?.layout === "cols" && (Array.isArray(slide.L) || Array.isArray(slide.R));
  if (!isCols || (area !== "L" && area !== "R")) return -1;
  const nL = Array.isArray(slide.L) ? slide.L.length : 0;
  return area === "L" ? nB + idx : nB + nL + idx;
}
// Snippet around the first hit (indexOf on the folded text, see searchFold;
// no regex from the query). A UTF-16 surrogate pair (emoji) is never cut at
// either end. ASCII text folds 1:1 (low: the cached fold of text, when given).
// Non-ASCII text is searched in searchFoldMap's own fold, so every offset maps
// back to `flat` (code-point boundaries, so the cut holds the hit); a fold can
// change the length, and changes can cancel out, so 1:1 is never assumed there.
// Only the prefix up to just past the first hit is mapped (the hit position
// is found in the cached fold first, then confirmed in the map's own fold).
// entry: a cached searchSlideData entry for text (or omitted): its fold and
// collapsed forms are reused.
function searchSnippet(text, q, folded, entry) {
  const e = entry ? searchTextFlat(entry) : null;
  const flat = e ? e.flat : text.replace(/\s+/g, " ");
  let lower, map = null;
  if (e && e.flatLow !== null) lower = e.flatLow;
  else if (_searchNonAscii.test(flat)) {
    const guess = (folded !== undefined ? folded : searchFoldText(text)).indexOf(q);
    let m = searchFoldMap(flat, guess < 0 ? Infinity : guess + q.length + 64);
    if (!m.full && m.f.indexOf(q) < 0) m = searchFoldMap(flat);
    ({ f: lower, map } = m);
  } else lower = folded !== undefined && folded.length === text.length ? folded.replace(/\s+/g, " ") : flat.toLowerCase();
  const at = lower.indexOf(q);
  let hitFrom = at, hitTo = at + q.length;
  if (at >= 0 && map) { hitFrom = map[at]; hitTo = map[at + q.length]; }
  const low = (i) => { const c = flat.charCodeAt(i); return c >= 0xDC00 && c <= 0xDFFF; };
  let from = Math.max(0, hitFrom - 24), to = Math.min(flat.length, hitTo + 36);
  if (from > 0 && low(from)) from--;
  if (to < flat.length && low(to)) to++;
  return (from > 0 ? "…" : "") + flat.slice(from, to) + (to < flat.length ? "…" : "");
}
// One slide against a trimmed lower-case query: title first, then visible block
// text, then hidden block text, then (opts.notes, editor only) slide.notes.
// Returns null on no match, else { title, snippet, kind, area, block, hiddenBlock }.
// kind: "title" | "block" | "hidden-block" | "notes". A title match carries no
// block (no outline).
// Several terms (searchTerms): first one field that holds all terms (same
// order as above); else the terms spread over the title and fields: visible
// block text, then + hidden block text, then + notes. The row then shows the
// field of the last group used that holds the most terms not in the title.
function matchSlide(slide, idx, q, opts) {
  const title = getSlideTitle(slide, idx);
  const terms = searchTerms(q);
  if (!terms.length || searchHasAll(title, terms)) return { title, snippet: null, kind: "title", area: null, block: -1, hiddenBlock: false };
  const d = searchSlideData(slide), texts = d.texts;
  const notes = opts?.notes ? d.notes : null;
  // Snippet at the first term hit in the field.
  const snip = (f) => {
    let at = -1, term = terms[0];
    for (const t of terms) { const i = f.low.indexOf(t); if (i >= 0 && (at < 0 || i < at)) { at = i; term = t; } }
    return searchSnippet(f.text, term, f.low, f);
  };
  const out = (f) => f.notes
    ? { title, snippet: snip(f), kind: "notes", area: null, block: -1, hiddenBlock: false }
    : { title, snippet: snip(f), kind: f.hidden ? "hidden-block" : "block", area: f.area, block: f.block, hiddenBlock: f.hidden };
  const all = (f) => terms.every((t) => f.low.includes(t));
  const one = texts.find((t) => !t.hidden && all(t)) || texts.find((t) => t.hidden && all(t)) || (notes && all(notes) ? notes : null);
  if (one) return out(one);
  if (terms.length < 2) return null;
  const titleLow = searchFold(title);
  const groups = [texts.filter((t) => !t.hidden), texts.filter((t) => t.hidden), notes ? [notes] : []];
  const pool = [];
  for (const g of groups) {
    if (!g.length) continue;
    pool.push(...g);
    if (!terms.every((t) => titleLow.includes(t) || pool.some((f) => f.low.includes(t)))) continue;
    // Most terms that the title does not hold, then most terms.
    let best = null, bestN = 0;
    for (const f of g) {
      const n = terms.reduce((a, t) => a + (f.low.includes(t) ? (titleLow.includes(t) ? 1 : 100) : 0), 0);
      if (n > bestN) { best = f; bestN = n; }
    }
    return best ? out(best) : null;
  }
  return null;
}
// Present scope: no notes.
function matchPresentSlide(slide, idx, q) { return matchSlide(slide, idx, q, null); }
// Score of a section-name row (a fallback): below every slide row (slide
// scores are >= 0), and among section rows by tier, then by hits.
function searchSectionScore(title, terms, phraseNorm) {
  const tier = terms.length > 1 ? searchFieldTier(searchFold(title), terms, phraseNorm) : 0;
  return -1e6 + tier * 1e4 + Math.min(9999, terms.reduce((a, t) => a + searchHitScore(title, t), 0) * 2);
}
// Flat result list over all lanes (editor). One row per matching slide, most
// relevant first by section, then by slide (score: searchScore with the deck
// idf of each term, see searchIdf); equal scores in tree order (lane
// order, then item `order`, as ModuleList). opts.notes: also search
// slide notes. opts.sections: a section whose NAME matches with no matching
// slide gives one row for its first slide (kind "section"); an empty section
// gives no row. renderIdx: canvas render index of the matched block, or -1.
function searchDeck(lanes, query, opts) {
  const q = searchFold(String(query || "")).trim();
  const terms = searchTerms(q);
  if (!terms.length) return [];
  const laneList = Array.isArray(lanes) ? lanes : [];
  const idf = terms.length > 1 ? searchIdf(laneList.flatMap((l) => (Array.isArray(l?.items) ? l.items : [])
    .flatMap((it) => (Array.isArray(it?.slides) ? it.slides.map((s, i) => [s, i]) : []))), terms, opts) : null;
  const phraseNorm = searchNorm(searchPhrase(q));
  const rows = [];
  for (const lane of laneList) {
    const items = [...(Array.isArray(lane?.items) ? lane.items : [])].sort((a, b) => (a.order ?? 999) - (b.order ?? 999));
    for (const item of items) {
      const slides = Array.isArray(item?.slides) ? item.slides : [];
      const before = rows.length;
      slides.forEach((s, i) => {
        const m = matchSlide(s, i, q, opts);
        if (m) rows.push({ key: item.id + ":" + i, sectionId: item.id, sectionTitle: item.title, laneId: lane.id, slideIdx: i,
          title: m.title, snippet: m.snippet, kind: m.kind, block: m.block, renderIdx: m.area ? searchRenderIndex(s, m.area, m.block) : -1,
          hiddenSlide: !!s?.hidden, collapsedLane: !!lane.collapsed, score: searchScore(s, i, q, opts, idf) });
      });
      if (opts?.sections && rows.length === before && slides.length && searchHasAll(item.title, terms))
        rows.push({ key: item.id + ":0", sectionId: item.id, sectionTitle: item.title, laneId: lane.id, slideIdx: 0,
          title: getSlideTitle(slides[0], 0), snippet: searchSnippet(item.title, terms[0]), kind: "section", block: -1, renderIdx: -1,
          hiddenSlide: !!slides[0]?.hidden, collapsedLane: !!lane.collapsed, score: searchSectionScore(item.title, terms, phraseNorm) });
    }
  }
  // Most relevant first, grouped so each section header shows once: sections by
  // their best slide score, slides in a section by score. Ties keep tree order
  // (stable sort).
  const best = new Map(), first = new Map();
  rows.forEach((r, i) => { best.set(r.sectionId, Math.max(best.get(r.sectionId) ?? -Infinity, r.score)); if (!first.has(r.sectionId)) first.set(r.sectionId, i); });
  return rows.sort((a, b) => (best.get(b.sectionId) - best.get(a.sectionId)) || (first.get(a.sectionId) - first.get(b.sectionId)) || (b.score - a.score));
}
// Split text into [{ t, hit }] at each occurrence of a term of q (searchTerms)
// in the folded text (searchFold: case and accents ignored). indexOf only,
// never a RegExp from the query. Non-overlapping, left to right, at most
// maxHits hits. ASCII text folds 1:1. Non-ASCII text is searched in
// searchFoldMap's own fold, so each hit maps back to the original exactly, even
// where length changes cancel out (a hit may be missed there, never misplaced).
// A hit that would cut a surrogate pair is not highlighted. The parts are
// original text only.
function splitHighlight(text, q, maxHits = 50) {
  const s = typeof text === "string" ? text : "";
  const terms = searchTerms(q);
  if (!terms.length || !s) return [{ t: s, hit: false }];
  let lower, map = null;
  if (_searchNonAscii.test(s)) ({ f: lower, map } = searchFoldMap(s));
  else lower = s.toLowerCase();
  const orig = (i) => (map ? map[i] : i); // folded offset -> offset in s
  const hi = (i) => { const c = s.charCodeAt(i); return c >= 0xD800 && c <= 0xDBFF; };
  const lo = (i) => { const c = s.charCodeAt(i); return c >= 0xDC00 && c <= 0xDFFF; };
  const out = [];
  let pos = 0, from = 0, n = 0;
  while (n < maxHits) {
    // Earliest hit of any term; on a tie the longest term.
    let at = -1, len = 0;
    for (const t of terms) { const i = lower.indexOf(t, from); if (i >= 0 && (at < 0 || i < at || (i === at && t.length > len))) { at = i; len = t.length; } }
    if (at < 0) break;
    const a = orig(at), end = orig(at + len);
    // On the map path a hit must start and end on a character's fold boundary
    // (a fold of one character can be 2+ units: an emoji, U+FB2C); a part of
    // one character's fold is not a hit.
    const inside = map && ((at > 0 && map[at] === map[at - 1]) || (at + len < lower.length && map[at + len] === map[at + len - 1]));
    if (inside || end <= a || a < pos || (a > 0 && lo(a) && hi(a - 1)) || (end < s.length && lo(end) && hi(end - 1))) { from = at + 1; continue; }
    if (a > pos) out.push({ t: s.slice(pos, a), hit: false });
    out.push({ t: s.slice(a, end), hit: true });
    pos = end; from = at + len; n++;
  }
  if (pos < s.length || !out.length) out.push({ t: s.slice(pos), hit: false });
  return out;
}
// Highlighted text: React text children + a <span> with a static, code-authored
// style (no deck value in any style). Min 13 px for the hit.
function HighlightText({ text, q }) {
  return <>{splitHighlight(text, q).map((p, i) => p.hit
    ? <span key={i} data-testid="search-hit" style={{ background: T.amber + "55", color: "inherit", borderRadius: 2, fontSize: "max(13px, 1em)" }}>{p.t}</span>
    : <React.Fragment key={i}>{p.t}</React.Fragment>)}</>;
}
// Keyboard selection over a flat result list. Up/Down stop at the ends (no wrap)
// and act only when there are results (else the caret moves as usual). The
// selection resets to the first result when resetKey (the query) changes.
function useSearchNav(count, resetKey, { onOpen, onEscape }) {
  const [sel, setSel] = useState(0);
  useEffect(() => { setSel(0); }, [resetKey]);
  const selRef = useRef(null); // DOM node of the selected row
  useEffect(() => { selRef.current?.scrollIntoView?.({ block: "nearest" }); }, [sel, resetKey]);
  const cur = Math.min(sel, Math.max(0, count - 1));
  const onKey = (e) => { // from the input's onKeyDown; true when handled
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && count > 0) {
      e.preventDefault();
      setSel(e.key === "ArrowDown" ? Math.min(count - 1, cur + 1) : Math.max(0, cur - 1));
      return true;
    }
    if (e.key === "Enter") { e.preventDefault(); if (count > 0) onOpen(cur); return true; }
    if (e.key === "Escape") { e.preventDefault(); onEscape(); return true; }
    return false;
  };
  return { sel: cur, setSel, onKey, selRef };
}
// One search / TOC result row (PresenterTOC; the editor search reuses it).
// selected = keyboard selection (accent outline, aria-selected); active = the
// current slide (accent tint + left bar). The two looks differ on purpose.
// size "present" keeps the Present panel sizes; "editor" uses 13 px text.
function SearchResultRow({ title, snippet, kind, hiddenBlock, hiddenSlide, q, selected, active, dim, muted, num, onClick, rowRef, testid, size = "present" }) {
  const ed = size === "editor";
  const badge = (label, color, id) => <span data-testid={id} style={{ fontFamily: FONT.mono, fontSize: ed ? 13 : 8, fontWeight: 700, color, border: `1px solid ${color}60`, borderRadius: 3, padding: "0 3px", marginRight: 5, letterSpacing: "0.04em" }}>{label}</span>;
  return (
    <div
      ref={rowRef}
      data-testid={testid}
      data-search-row={q ? "1" : undefined}
      role={q ? "option" : undefined}
      aria-selected={q ? !!selected : undefined}
      onClick={onClick}
      style={{
        padding: "6px 16px 6px 24px", cursor: "pointer",
        display: "flex", alignItems: "baseline", gap: 10,
        background: active ? `${T.accent}18` : "transparent",
        borderLeft: active ? `3px solid ${T.accent}` : "3px solid transparent",
        outline: selected ? `2px solid ${T.accent}` : "none", outlineOffset: -2,
        transition: "background 0.15s", opacity: dim && !active ? 0.6 : 1,
      }}
      onMouseEnter={(e) => { if (!active) e.currentTarget.style.background = T.isDark ? "rgba(255,255,255,0.04)" : "rgba(0,0,0,0.04)"; }}
      onMouseLeave={(e) => { if (!active) e.currentTarget.style.background = "transparent"; }}
    >
      <span style={{ fontFamily: FONT.mono, fontSize: ed ? 13 : 9, color: active ? T.accent : T.textDim, minWidth: 14, textAlign: "right", flexShrink: 0 }}>{num}</span>
      <span style={{ display: "flex", flexDirection: "column", minWidth: 0, gap: 2 }}>
        <span style={{
          fontFamily: FONT.display, fontSize: 13, fontWeight: active ? 600 : 400,
          color: active ? T.text : muted ? T.textMuted : T.textDim,
          lineHeight: 1.4, overflow: "hidden", textOverflow: "ellipsis",
          display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical",
        }}>{hiddenSlide && badge("HIDDEN", T.amber, "search-hidden-slide")}<HighlightText text={title} q={q} /></span>
        {snippet && <span data-testid="toc-snippet" style={{ fontFamily: FONT.body, fontSize: ed ? 13 : 11, color: T.textDim, lineHeight: 1.35, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {hiddenBlock && badge("HIDDEN BLOCK", T.amber, "toc-hidden-block")}
          {kind === "notes" && badge("NOTES", T.textMuted, "search-notes-badge")}
          {kind === "section" && badge("SECTION", T.textMuted, "search-section-badge")}
          <HighlightText text={snippet} q={q} />
        </span>}
      </span>
    </div>
  );
}
// A Present detour return point (v13.84). `ret` holds the module id and the
// slide object (`card: true` for the module's title card), so an insert or a
// delete before it does not change which slide it is. Returns { item, raw, idx }
// (raw deck index, Present index) or null when the slide is gone.
function detourReturnFind(lanes, ret) {
  if (!ret) return null;
  for (const l of (lanes || [])) for (const it of ((l && l.items) || [])) {
    if (!it || it.id !== ret.id) continue;
    const off = it.presentCard ? 1 : 0;
    if (ret.card) return off ? { item: it, raw: -1, idx: 0 } : null;
    const raw = (it.slides || []).indexOf(ret.slide);
    return raw < 0 ? null : { item: it, raw, idx: raw + off };
  }
  return null;
}
// Present index of a detour return point, or -1 when it is gone.
function detourReturnIndex(lanes, ret) { const f = detourReturnFind(lanes, ret); return f ? f.idx : -1; }
// Slide title of a detour return point (the module title for a title card).
function detourReturnName(lanes, ret) {
  const f = detourReturnFind(lanes, ret);
  if (!f) return "";
  return String((f.raw < 0 ? f.item.title : getSlideTitle(f.item.slides[f.raw], f.raw)) || "");
}
// "Module · slide title" for a detour's return point.
function detourReturnTitle(lanes, ret) {
  const f = detourReturnFind(lanes, ret);
  if (!f) return "";
  return f.raw < 0 ? f.item.title : `${f.item.title} · ${detourReturnName(lanes, ret)}`;
}

function PresenterTOC({ slides, slideIndex, onJump, lanes, currentConceptId, dispatch, onDetour, branding, gridKeyRef }) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [pinned, setPinned] = useState(false);
  const [gridOff, setGridOff] = useState(false); // Canvas button: show the slide, not the result grid
  const panelRef = useRef(null);
  const searchRef = useRef(null);
  const closeTimer = useRef(null);

  const clearClose = () => { if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null; } };
  const scheduleClose = () => { clearClose(); if (!pinned) closeTimer.current = setTimeout(() => setOpen(false), 400); };

  useEffect(() => { if (open && searchRef.current) setTimeout(() => searchRef.current?.focus(), 100); }, [open]);
  // While open, register for SlidePanel's Esc order (VELA_OPEN_CHROME in
  // part-blocks.jsx): Esc closes this panel first and Present stays.
  useEffect(() => {
    if (!open) return;
    const t = {};
    const close = () => { setOpen(false); setPinned(false); };
    VELA_OPEN_CHROME.panels.add(t);
    window.addEventListener("vela-close-panel", close);
    return () => { VELA_OPEN_CHROME.panels.delete(t); window.removeEventListener("vela-close-panel", close); };
  }, [open]);
  useEffect(() => {
    if (!open) {
      setSearch("");
      // Return keyboard focus to the presenter surface. The search box lives in a
      // panel that only slides off-screen (still in the DOM), so if it keeps focus
      // the window-level presenter nav handlers — which bail when activeElement is
      // an INPUT — swallow every arrow key. Blurring drops focus back to the body.
      if (searchRef.current && document.activeElement === searchRef.current) {
        searchRef.current.blur();
      }
    }
  }, [open]);

  useEffect(() => {
    const handler = (e) => {
      // Ctrl/Cmd+E toggles the TOC/search pane (CR: quick-jump). Works even while
      // the search box is focused so the same chord closes it again.
      if ((e.ctrlKey || e.metaKey) && (e.key === "e" || e.key === "E")) {
        e.preventDefault();
        setOpen((v) => { setPinned(!v); return !v; });
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, []);

  // Search order (a query is typed): most relevant first, as the editor search
  // (searchScore + searchIdf over the deck): sections by their best slide, the
  // matched slides of a section by score; a section that matches by name only
  // ranks below every slide match (searchSectionScore); ties keep tree order
  // (stable sort). No query: tree order. rankGroups returns ranked copies; the
  // tree-order groups stay as they are (the footer counts in tree order).
  // presIdf: the deck idf of each term, once per query (shared by both lists).
  const presIdf = useMemo(() => {
    const terms = searchTerms(search.toLowerCase().trim());
    if (terms.length < 2) return null;
    return searchIdf((lanes || []).flatMap((l) => (l.items || []).flatMap((it) => (it.slides || []).map((s, i) => [s, i]))), terms, null);
  }, [lanes, search]);
  const rankGroups = (groups, q) => {
    if (!q || !groups.length) return groups;
    const terms = searchTerms(q), pn = searchNorm(searchPhrase(q));
    const best = new Map();
    const out = groups.map((g) => {
      const slides = g.slides.map((sl) => ({ ...sl, rank: sl.visible ? searchScore(sl.slide, sl.slideIdx, q, null, presIdf) : -1e9 }))
        .sort((a, b) => b.rank - a.rank);
      const r = { ...g, slides };
      best.set(r, slides.length && slides[0].visible ? slides[0].rank : searchSectionScore(String(g.title ?? ""), terms, pn));
      return r;
    });
    return out.sort((a, b) => best.get(b) - best.get(a));
  };
  // Build grouped structure: all modules with their slides (tree order)
  const treeGrouped = useMemo(() => {
    const q = search.toLowerCase().trim();
    const groups = [];
    for (const lane of (lanes || [])) {
      if (lane.collapsed) continue;
      for (const item of lane.items) {
        // Hidden slides are not part of the presentation, so keep them out of the
        // presenter TOC/search entirely (but preserve their real slide index).
        const itemSlides = (item.slides || []).map((s, i) => {
          if (s.hidden) return null;
          const m = matchPresentSlide(s, i, q);
          return { title: m ? m.title : getSlideTitle(s, i), snippet: m?.snippet, hiddenBlock: !!m?.hiddenBlock, slideIdx: i, visible: !!m, slide: s };
        }).filter(Boolean);
        if (q && !itemSlides.some((s) => s.visible) && !searchHasAll(item.title, searchTerms(q))) continue;
        groups.push({ id: item.id, title: item.title, laneTitle: lane.title, slides: itemSlides, isCurrent: item.id === currentConceptId });
      }
    }
    return groups;
  }, [lanes, search, currentConceptId]);
  // Shown order: ranked while a query is typed.
  const grouped = useMemo(() => rankGroups(treeGrouped, search.toLowerCase().trim()), [treeGrouped, presIdf]);
  // Detour results: while a query is typed, matching hidden slides and slides
  // in collapsed lanes, listed after the presentation's own matches.
  const detourGroups = useMemo(() => {
    const q = search.toLowerCase().trim();
    if (!q) return [];
    const groups = [];
    for (const lane of (lanes || [])) {
      for (const item of lane.items) {
        const hits = [];
        (item.slides || []).forEach((s, i) => {
          if (!s.hidden && !lane.collapsed) return;
          const m = matchPresentSlide(s, i, q);
          if (m) hits.push({ ...m, slideIdx: i, visible: true, slide: s });
        });
        if (hits.length) groups.push({ id: item.id, title: item.title, slides: hits, isCurrent: item.id === currentConceptId });
      }
    }
    return rankGroups(groups, q);
  }, [lanes, search, currentConceptId, presIdf]);

  // A module with a title card shows a virtual card at presSlides[0] in
  // fullscreen, so raw slide index i maps to presSlides[i+1]. The TOC is
  // fullscreen-only, so this offset always applies to presentCard modules.
  const presentCardOf = (id) => { for (const l of (lanes || [])) { const it = (l.items || []).find((i) => i.id === id); if (it) return !!it.presentCard; } return false; };
  const currentOffset = presentCardOf(currentConceptId) ? 1 : 0;

  // Count total visible slides for footer (tree order, not the ranked order)
  const totalSlides = useMemo(() => treeGrouped.reduce((sum, g) => sum + g.slides.length, 0), [treeGrouped]);
  const globalIndex = useMemo(() => {
    let idx = 0;
    for (const g of treeGrouped) {
      if (g.isCurrent) {
        // `grouped` excludes hidden slides, so map the raw slideIndex (minus any
        // title-card offset) to its position among VISIBLE slides.
        return idx + g.slides.filter((s) => s.slideIdx < slideIndex - currentOffset).length;
      }
      idx += g.slides.length;
    }
    return idx;
  }, [treeGrouped, slideIndex, currentOffset]);

  const activeRef = useRef(null);
  useEffect(() => { if (open) requestAnimationFrame(() => { activeRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }); }, [slideIndex, open, currentConceptId]);

  const handleJump = (moduleId, slideIdx, detour = false) => {
    // Add the target module's title-card offset so the jump lands on the intended
    // slide (not one early) in presentCard modules.
    const idx = slideIdx + (presentCardOf(moduleId) ? 1 : 0);
    // Every jump opens the Back / Keep here bar (`detour`: a hidden slide or a
    // collapsed lane, shown on purpose). See onDetour in part-slidepanel.jsx.
    onDetour?.(detour, { id: moduleId, index: idx });
    if (moduleId === currentConceptId) {
      onJump(idx);
    } else {
      // Navigate to different module
      dispatch({ type: "SELECT", id: moduleId });
      dispatch({ type: "SET_SLIDE_INDEX", index: idx });
    }
    // Jumping always closes the TOC/search pane (CR: quick-jump then dismiss).
    setPinned(false);
    setOpen(false);
  };

  // Search results in one keyboard order: the presentation's own matches, then
  // the detour matches (hidden slides / collapsed lanes). Enter opens the
  // selected one (the first by default, CR: theme jump); a detour row starts the
  // detour as a click does.
  const q = search.toLowerCase().trim();
  const flat = q ? [
    ...grouped.flatMap((g) => g.slides.filter((s) => s.visible).map((s) => ({ g, s, detour: false }))),
    ...detourGroups.flatMap((g) => g.slides.map((s) => ({ g, s, detour: true }))),
  ] : [];
  const nav = useSearchNav(flat.length, q, {
    onOpen: (i) => handleJump(flat[i].g.id, flat[i].s.slideIdx, flat[i].detour),
    onEscape: () => { if (search) setSearch(""); else { setOpen(false); setPinned(false); } },
  });
  const selItem = flat[nav.sel];
  // Result grid (same previews as the editor search): the same results, same order.
  const gridRows = useMemo(() => {
    if (!q) return [];
    const slideAt = (id, i) => { for (const l of (lanes || [])) for (const it of (l.items || [])) if (it.id === id) return (it.slides || [])[i]; return null; };
    const mk = (g, s, detour) => ({ key: g.id + ":" + s.slideIdx + (detour ? "d" : ""), sectionId: g.id, sectionTitle: g.title, slideIdx: s.slideIdx, title: s.title, snippet: s.snippet, kind: s.kind, hiddenSlide: !!slideAt(g.id, s.slideIdx)?.hidden, detour });
    return [
      ...grouped.flatMap((g) => g.slides.filter((s) => s.visible).map((s) => mk(g, s, false))),
      ...detourGroups.flatMap((g) => g.slides.map((s) => mk(g, s, true))),
    ];
  }, [q, grouped, detourGroups, lanes]);
  useEffect(() => { setGridOff(false); }, [q]);
  const gridVisible = open && !!q && !gridOff && gridRows.length > 0;
  // While the grid hides the slide, SlidePanel sends every key but Esc here (it focuses the field),
  // so no slide key acts on the slide behind the grid.
  useEffect(() => {
    if (!gridKeyRef) return;
    gridKeyRef.current = gridVisible ? () => searchRef.current?.focus() : null;
    return () => { gridKeyRef.current = null; };
  }, [gridVisible]);
  // The grid can unmount under the mouse (Esc clears the query): then no mouseleave fires, so close as a leave does.
  const hoverGridRef = useRef(false);
  useEffect(() => { if (!gridVisible && hoverGridRef.current) { hoverGridRef.current = false; scheduleClose(); } }, [gridVisible]);
  const gridPickRef = useRef(null);
  gridPickRef.current = (i) => { const f = flat[i]; if (f) handleJump(f.g.id, f.s.slideIdx, f.detour); };
  const gridPick = useCallback((i) => gridPickRef.current(i), []);
  const gridPayload = useMemo(() => ({ rows: gridRows, sel: nav.sel, q, pick: gridPick }), [gridRows, nav.sel, q, gridPick]);

  const renderRow = (group, s, detour) => {
    const { title, slideIdx, visible, snippet, hiddenBlock } = s;
    if (!visible) return null;
    const active = group.isCurrent && slideIdx === slideIndex - currentOffset;
    const selected = !!selItem && selItem.g === group && selItem.s === s;
    return (
      <SearchResultRow
        key={slideIdx}
        rowRef={(el) => { if (active) activeRef.current = el; if (selected) nav.selRef.current = el; }}
        testid={detour ? "toc-detour-row" : undefined}
        onClick={() => handleJump(group.id, slideIdx, detour)}
        title={title} snippet={snippet} hiddenBlock={hiddenBlock} q={q}
        selected={selected} active={active} dim={detour} muted={group.isCurrent}
        num={detour ? "🙈" : slideIdx + 1}
      />
    );
  };

  return (
    <>
      {!open && <div onMouseEnter={() => { setPinned(false); setOpen(true); }} style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: 12, zIndex: 50, cursor: "default" }} />}

      {gridVisible && <div data-testid="present-search-grid-host" onMouseEnter={() => { hoverGridRef.current = true; clearClose(); }} onMouseLeave={() => { hoverGridRef.current = false; scheduleClose(); }}
        style={{ position: "absolute", left: 280, right: 0, top: 0, bottom: 0, zIndex: 44, display: "flex" }}>
        <SearchGridView grid={gridPayload} lanes={lanes} branding={branding} testid="present-search-grid" />
      </div>}

      <div
        ref={panelRef}
        onMouseEnter={clearClose}
        onMouseLeave={scheduleClose}
        onMouseDown={(e) => { if (q && e.target !== searchRef.current) e.preventDefault(); }} // keep focus in the field while a query shows results
        style={{
          position: "absolute", left: 0, top: 0, bottom: 0, width: 280, zIndex: 45,
          background: T.isDark ? "rgba(10, 15, 28, 0.92)" : "rgba(255,255,255,0.96)", backdropFilter: "blur(20px)",
          borderRight: `1px solid ${T.border}`,
          transform: open ? "translateX(0)" : "translateX(-100%)",
          transition: "transform 0.28s cubic-bezier(0.4, 0, 0.2, 1)",
          display: "flex", flexDirection: "column",
          boxShadow: open ? (T.isDark ? "4px 0 32px rgba(0,0,0,0.5)" : "4px 0 24px rgba(0,0,0,0.1)") : "none",
        }}
      >
        {/* Header */}
        <div style={{ padding: "14px 16px 10px", display: "flex", alignItems: "center", gap: 8, borderBottom: `1px solid ${T.border}` }}>
          <Presentation size={14} color={T.accent} />
          <span style={{ fontFamily: FONT.mono, fontSize: 10, fontWeight: 700, color: T.accent, letterSpacing: "0.06em", textTransform: "uppercase", flex: 1 }}>Slides</span>
          <span style={{ fontFamily: FONT.mono, fontSize: 9, color: T.textDim }}>⌃E</span>
        </div>

        {/* Search */}
        <div style={{ padding: "8px 12px", position: "relative" }}>
          <Search size={13} color={T.textDim} style={{ position: "absolute", left: 20, top: "50%", transform: "translateY(-50%)", pointerEvents: "none" }} />
          <input
            ref={searchRef}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              // Ctrl/Cmd+E must still bubble to the global toggle so it closes the pane.
              if ((e.ctrlKey || e.metaKey) && (e.key === "e" || e.key === "E")) return;
              e.stopPropagation();
              nav.onKey(e);
            }}
            placeholder="Search slides… (Enter jumps)"
            style={{
              width: "100%", padding: "6px 10px 6px 30px", fontSize: 13, fontFamily: FONT.body,
              background: T.bgInput, border: `1px solid ${T.border}`,
              borderRadius: 6, color: T.text, outline: "none", boxSizing: "border-box",
            }}
          />
        </div>
        {q && <div data-testid="search-count" style={{ display: "flex", justifyContent: "space-between", padding: "0 14px 6px", fontFamily: FONT.mono, fontSize: 13, color: T.textDim }}>
          <span data-testid="search-count-pos">{flat.length ? nav.sel + 1 : 0} / {flat.length}</span>
          {gridRows.length > 0 && <button data-testid="present-search-grid-toggle" aria-label={gridOff ? "Show result grid" : "Show canvas"} onMouseDown={(e) => e.preventDefault()} onClick={() => { setGridOff((v) => !v); searchRef.current?.focus(); }}
            style={{ background: "none", border: `1px solid ${T.border}`, borderRadius: 4, color: T.accent, cursor: "pointer", fontFamily: FONT.mono, fontSize: 13, padding: "0 8px" }}>{gridOff ? "Grid" : "Canvas"}</button>}
          <span data-testid="search-count-total">{flat.length} {flat.length === 1 ? "slide" : "slides"}</span>
        </div>}

        {/* Grouped slide list */}
        <div data-scroll-container role={q ? "listbox" : undefined} aria-label={q ? "Search results" : undefined} style={{ flex: 1, overflowY: "auto", padding: "4px 0" }}>
          {grouped.map((group) => (
            <div key={group.id}>
              {/* Module header */}
              <div style={{
                padding: "8px 16px 4px", display: "flex", alignItems: "center", gap: 6,
                position: "sticky", top: 0, background: T.isDark ? "rgba(10, 15, 28, 0.95)" : "rgba(255,255,255,0.95)", zIndex: 2,
              }}>
                <span style={{
                  fontFamily: FONT.mono, fontSize: 9, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase",
                  color: group.isCurrent ? T.accent : T.textDim,
                  overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1,
                }}>{group.title}</span>
                <span style={{ fontFamily: FONT.mono, fontSize: 9, color: T.textDim }}>{group.slides.length}</span>
              </div>
              {/* Slides */}
              {group.slides.map((s) => renderRow(group, s, false))}
            </div>
          ))}
          {detourGroups.length > 0 && (
            <div data-testid="toc-detour-section" style={{ marginTop: 6, borderTop: `1px dashed ${T.border}` }}>
              <div style={{ padding: "8px 16px 2px", display: "flex", alignItems: "center", gap: 6, fontFamily: FONT.mono, fontSize: 9, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: T.textDim }}>
                🙈 Hidden · detour
              </div>
              {detourGroups.map((group) => (
                <div key={group.id}>
                  <div style={{ padding: "6px 16px 2px", fontFamily: FONT.mono, fontSize: 9, fontWeight: 700, letterSpacing: "0.06em", textTransform: "uppercase", color: T.textDim, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{group.title}</div>
                  {group.slides.map((s) => renderRow(group, s, true))}
                </div>
              ))}
            </div>
          )}
          {grouped.length === 0 && detourGroups.length === 0 && search && (
            <div data-testid="search-no-matches" style={{ padding: "20px 16px", fontFamily: FONT.body, fontSize: 13, color: T.textDim, textAlign: "center" }}>No matches</div>
          )}
        </div>

        {/* Footer */}
        <div style={{ padding: "8px 16px", borderTop: `1px solid ${T.border}`, display: "flex", justifyContent: "space-between" }}>
          <span style={{ fontFamily: FONT.mono, fontSize: 9, color: T.textDim }}>{globalIndex + 1}/{totalSlides}</span>
          <span style={{ fontFamily: FONT.mono, fontSize: 9, color: T.textDim }}>hover or ⌃E</span>
        </div>
      </div>
    </>
  );
}

// ━━━ Gallery Thumbnail — shimmer loading overlay until slide renders ━━━
const GALLERY_SHIMMER_ID = "vela-gallery-shimmer";
function _ensureGalleryShimmer() {
  if (document.getElementById(GALLERY_SHIMMER_ID)) return;
  const style = document.createElement("style");
  style.id = GALLERY_SHIMMER_ID;
  style.textContent = `@keyframes velaGalleryShimmer{0%{background-position:-200% 0}100%{background-position:200% 0}}`;
  document.head.appendChild(style);
}
function GalleryThumb({ slide, slideIdx, total, branding, story }) {
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    _ensureGalleryShimmer();
    const raf = requestAnimationFrame(() => { requestAnimationFrame(() => { setLoaded(true); }); });
    return () => cancelAnimationFrame(raf);
  }, []);
  const shimmerBg = T.isDark
    ? "linear-gradient(90deg, rgba(255,255,255,0.03) 25%, rgba(255,255,255,0.08) 50%, rgba(255,255,255,0.03) 75%)"
    : "linear-gradient(90deg, rgba(0,0,0,0.03) 25%, rgba(0,0,0,0.07) 50%, rgba(0,0,0,0.03) 75%)";
  return (
    <div style={{ width: "100%", aspectRatio: "16/9", position: "relative", overflow: "hidden" }}>
      <ThumbNoZoomContext.Provider value={true}><VirtualSlide slide={slide} index={slideIdx} total={total} branding={branding} editable={false} mode="fit-width" bordered story={story} storyAnimate={false} /></ThumbNoZoomContext.Provider>
      {!loaded && (
        <div style={{ position: "absolute", inset: 0, zIndex: 2, background: cssColor(slide?.bg) || T.slideBg, display: "flex", alignItems: "center", justifyContent: "center", borderRadius: 6, transition: "opacity 0.3s ease" }}>
          <div style={{ width: "60%", height: 6, borderRadius: 3, backgroundImage: shimmerBg, backgroundSize: "200% 100%", animation: "velaGalleryShimmer 1.4s ease-in-out infinite" }} />
        </div>
      )}
    </div>
  );
}

// ━━━ Gallery View — slide sorter overlay in fullscreen ━━━━━━━━━━━━
// ━━━ Comment Popover (review mode) ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
function CommentPopover({ itemId, slideIndex, slide, dispatch, onClose, anchor }) {
  const [text, setText] = useState("");
  const inputRef = useRef(null);
  useEffect(() => { inputRef.current?.focus(); }, []);
  const existingComments = (slide?.comments || []).filter(Boolean);
  const submit = () => {
    if (!text.trim()) return;
    dispatch({ type: "ADD_COMMENT", itemId, slideIndex, text: text.trim() });
    setText("");
    onClose();
  };
  return (
    <div onClick={(e) => e.stopPropagation()} style={{ position: "absolute", top: 36, ...(anchor === "right" ? { right: 8 } : { left: 8 }), zIndex: 20, background: T.bgPanel, border: `1px solid ${T.border}`, borderRadius: 8, padding: "10px 12px", width: 280, boxShadow: "0 8px 32px rgba(0,0,0,0.4)", maxHeight: 320, display: "flex", flexDirection: "column", gap: 6 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 2 }}>
        <span style={{ fontFamily: FONT.mono, fontSize: 9, fontWeight: 700, color: T.accent, letterSpacing: "0.1em", textTransform: "uppercase" }}>ADD COMMENT</span>
        <button onClick={onClose} style={{ background: "none", border: "none", color: T.textDim, cursor: "pointer", fontSize: 12, padding: "0 2px" }}>✕</button>
      </div>
      {existingComments.length > 0 && <div style={{ maxHeight: 140, overflowY: "auto", display: "flex", flexDirection: "column", gap: 2, borderBottom: `1px solid ${T.border}`, paddingBottom: 4, marginBottom: 2 }}>
        {existingComments.map((c) => (
          <div key={c.id} style={{ display: "flex", alignItems: "flex-start", gap: 4, opacity: c.status === "resolved" ? 0.4 : 1 }}>
            <span onClick={() => dispatch({ type: c.status === "open" ? "RESOLVE_COMMENT" : "REOPEN_COMMENT", itemId, slideIndex, commentId: c.id })} style={{ cursor: "pointer", fontSize: 10, flexShrink: 0, marginTop: 1 }}>{c.status === "open" ? "○" : "●"}</span>
            <span style={{ fontSize: 10, fontFamily: FONT.body, color: T.text, textDecoration: c.status === "resolved" ? "line-through" : "none", wordBreak: "break-word", flex: 1 }}>{c.text}</span>
            <span onClick={() => dispatch({ type: "REMOVE_COMMENT", itemId, slideIndex, commentId: c.id })} style={{ fontSize: 9, color: T.textDim, cursor: "pointer", opacity: 0.4, flexShrink: 0 }}>×</span>
          </div>
        ))}
      </div>}
      <div style={{ display: "flex", gap: 4 }}>
        <textarea ref={inputRef} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); submit(); } if (e.key === "Escape") onClose(); }} placeholder="Add a comment..." rows={2} style={{ flex: 1, padding: "4px 8px", fontSize: 11, fontFamily: FONT.body, background: T.bgInput, border: `1px solid ${T.border}`, borderRadius: 4, color: T.text, outline: "none", resize: "none", lineHeight: 1.4 }} />
      </div>
      <button onClick={submit} disabled={!text.trim()} style={{ ...S.primaryBtn({ padding: "4px 10px", fontSize: 10 }), opacity: text.trim() ? 1 : 0.4, alignSelf: "flex-end" }}>Add Comment</button>
    </div>
  );
}

// ━━━ PresenterView — CR-08: single-screen speaker dashboard shown from
// Present mode (button + 'S' key). Offline can't drive a real second
// monitor, so this is a full-page dashboard overlay (same slot/precedent as
// GalleryView below): current slide, a "Next ▸" preview, speaker notes
// (slide.notes — the real per-slide field authored via the NOTES bar, not
// the separate offline studyNotes/student-mode feature), an elapsed timer
// running since Present mode was entered, and the slide position. Slide
// navigation itself is handled by the existing global arrow-key handler
// (unaffected by this overlay), so advancing the deck behind it just works.
function fmtElapsed(totalSeconds) {
  const s = Math.max(0, totalSeconds | 0);
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, "0")}`;
}
// Session card (v13.80, layout "C"): NOW clock; with a live session also time
// left, time bar, pace verdict and pace track. Every value is a number or a
// code-built string from the pace helpers; colours come from the static
// SESSION_PACE_COLORS map; widths/lefts are clamped fractions. A label on the
// pace track uses left:X% + translateX(-X%), so it stays inside the track at
// 0 % and 100 %. YOU sits above and SHOULD BE below, so they never overlap.
function PresenterSessionCard({ nowMs, session, pace, estimated, youNum, shouldNum, onEditSession }) {
  const lab = { display: "block", fontFamily: FONT.mono, fontSize: 13, color: "#94a3b8", letterSpacing: "0.06em" };
  const clock = <span data-testid="presenter-clock" style={{ display: "block", fontFamily: FONT.mono, fontSize: 56, fontWeight: 700, color: "#fff", lineHeight: 1.05 }}>{fmtClock(nowMs)}</span>;
  const card = { flexShrink: 0, background: "rgba(255,255,255,0.04)", border: "1px solid rgba(255,255,255,0.12)", borderRadius: 10 };
  if (!session || !pace) return (
    <div data-testid="presenter-session-panel" style={{ ...card, padding: "14px 18px" }}>
      <span style={lab}>NOW</span>
      {clock}
      <button type="button" data-testid="presenter-session-set" onClick={onEditSession} title="Set session end" aria-label="Set session end" style={{ marginTop: 12, width: "100%", padding: "8px 12px", fontFamily: FONT.mono, fontSize: 14, fontWeight: 600, color: "#e2e8f0", background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.2)", borderRadius: 6, cursor: "pointer" }}>{"🕒"} Set session end</button>
    </div>
  );
  const pc = (f) => `${(Math.max(0, Math.min(1, f)) * 100).toFixed(2)}%`;
  const paceColor = SESSION_PACE_COLORS[pace.paceKey] || SESSION_PACE_COLORS.white;
  const leftColor = SESSION_PACE_COLORS[pace.timeLeftKey] || SESSION_PACE_COLORS.white;
  const leftText = `${pace.over ? "+" : ""}${fmtCountdown(pace.timeLeftSec)}`;
  // Pace track: same geometry as the fullscreen edge bar (sessionBarGeom).
  const geom = sessionBarGeom(pace);
  const barColor = SESSION_PACE_COLORS[geom.key];
  const you = `${geom.you}%`, should = `${geom.should}%`;
  const tag = (frac, extra) => ({ position: "absolute", left: frac, transform: `translateX(-${frac})`, whiteSpace: "nowrap", fontFamily: FONT.mono, fontSize: 13, fontWeight: 700, ...extra });
  return (
    <div data-testid="presenter-session-panel" style={card}>
      <button type="button" onClick={onEditSession} title="Edit session end" aria-label={`Session: ${leftText} ${pace.over ? "over" : "left"}, ${pace.verdict}. Edit session end`}
        style={{ display: "block", width: "100%", textAlign: "left", padding: "14px 18px", background: "none", border: "none", color: "#e2e8f0", cursor: "pointer", font: "inherit" }}>
        <span style={lab}>NOW</span>
        {clock}
        <span style={{ ...lab, marginTop: 10 }}>TIME LEFT</span>
        <span data-testid="presenter-time-left" style={{ display: "block", fontFamily: FONT.mono, fontSize: 34, fontWeight: 700, color: leftColor, lineHeight: 1.15 }}>{leftText}</span>
        <span data-testid="presenter-time-bar" style={{ display: "block", position: "relative", height: 8, marginTop: 8, borderRadius: 4, background: "rgba(255,255,255,0.12)", overflow: "hidden" }}>
          <span style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: pace.over ? "100%" : pc(pace.elapsedFrac), background: leftColor, borderRadius: 4 }} />
        </span>
        <span style={{ display: "flex", justifyContent: "space-between", marginTop: 6, fontFamily: FONT.mono, fontSize: 13, color: "#94a3b8" }}>
          <span>started {fmtClock(session.start)}</span><span>ends {fmtClock(session.end)}</span>
        </span>
        <span style={{ ...lab, marginTop: 12 }}>PACE</span>
        <span data-testid="presenter-pace" style={{ display: "block", fontFamily: FONT.mono, fontSize: 22, fontWeight: 700, color: paceColor, lineHeight: 1.25 }}>{pace.verdict}</span>
        <span style={{ display: "block", position: "relative", height: 18, marginTop: 8 }}>
          <span style={tag(you, { top: 0, color: "#fff" })}>YOU · slide {youNum ?? "–"}</span>
        </span>
        <span data-testid="presenter-pace-track" style={{ display: "block", position: "relative", height: 8, marginTop: 4, borderRadius: 4, background: "rgba(255,255,255,0.12)" }}>
          <span style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: `${geom.lo}%`, background: "rgba(255,255,255,0.45)", borderRadius: 4 }} />
          <span data-testid="presenter-pace-gap" style={{ position: "absolute", top: 0, bottom: 0, left: `min(${geom.lo}%, calc(100% - 6px))`, width: `max(6px, ${geom.gap}%)`, background: barColor, borderRadius: 4 }} />
          <span data-testid="presenter-pace-should" style={{ position: "absolute", top: -5, bottom: -5, width: 3, left: should, transform: `translateX(-${should})`, background: barColor, borderRadius: 1 }} />
          <span data-testid="presenter-pace-you" style={{ position: "absolute", top: -5, bottom: -5, width: 3, left: you, transform: `translateX(-${you})`, background: "#fff", borderRadius: 1 }} />
        </span>
        <span style={{ display: "block", position: "relative", height: 18, marginTop: 6 }}>
          <span style={tag(should, { top: 0, color: paceColor })}>SHOULD BE · slide {shouldNum ?? "–"}</span>
        </span>
        <span style={{ display: "block", marginTop: 8, fontFamily: FONT.mono, fontSize: 13, color: "#94a3b8", lineHeight: 1.4 }}>slides left need {fmtCountdown(pace.need)} · you have {fmtCountdown(Math.max(0, pace.have))}</span>
        {estimated > 0 && <span style={{ display: "block", marginTop: 4, fontFamily: FONT.mono, fontSize: 13, color: "#64748b", fontStyle: "italic" }}>~ {estimated} slides estimated (no duration)</span>}
      </button>
    </div>
  );
}
function PresenterView({ current, next, index, total, duration, elapsed, branding, onClose, currentStory, nextStory, detourReturn, sessionCard, aiBox, aiThinking, onAiEdit, toasts }) {
  const notes = (current?.notes || "").trim();
  // AI Edit box (v13.85): it takes its height from the notes panel, so the NOW
  // preview keeps its size. zoneH: the notes height before the box opened.
  const notesRef = useRef(null);
  const rootRef = useRef(null);
  const boxWrapRef = useRef(null);
  const [zoneH, setZoneH] = useState(null);
  // boxH: the box's own height (the zone never clips it). toastLift: px that
  // lift the toasts to just above the box, so a toast never covers the box.
  const [boxH, setBoxH] = useState(0);
  const [toastLift, setToastLift] = useState(0);
  useLayoutEffect(() => {
    if (!aiBox) { if (zoneH !== null) setZoneH(null); if (toastLift) setToastLift(0); return; }
    if (zoneH === null && notesRef.current) setZoneH(notesRef.current.offsetHeight);
    const measure = () => {
      const box = boxWrapRef.current, root = rootRef.current;
      if (!box || !root) return;
      setBoxH(box.offsetHeight);
      // The toasts sit at bottom 20 in their layer: put their bottom 8 px over the box.
      setToastLift(Math.max(0, Math.round(root.getBoundingClientRect().bottom - box.getBoundingClientRect().top - 20 + 8)));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  });
  const boxOn = !!aiBox && zoneH !== null;
  // Story slide: the NEXT step can still be on this slide (nextStory set), so
  // NEXT then shows the current slide at that step, labelled "image k/N" or
  // "overview". Without nextStory, NEXT is the next slide as before.
  const nextInSlide = !!(nextStory && current);
  const nextStoryN = nextInSlide ? storyImageList(current, true).length : 0;
  const nextStoryLabel = nextInSlide ? (nextStory.zoomed ? `image ${nextStory.k}/${nextStoryN}` : "overview") : "";
  const studyNotes = (current?.studyNotes?.text || "").trim();
  return (
    <div ref={rootRef} data-testid="presenter-view" onClick={(e) => e.stopPropagation()} style={{ position: "fixed", inset: 0, zIndex: 10000, background: "#0a0d14", color: "#e2e8f0", display: "flex", flexDirection: "column", overflow: "hidden" }}>
      <div style={{ padding: "10px 20px", display: "flex", alignItems: "center", gap: 14, borderBottom: "1px solid rgba(255,255,255,0.1)", flexShrink: 0 }}>
        <span style={{ fontSize: 16, flexShrink: 0 }}>🗒️</span>
        <span style={{ fontFamily: FONT.mono, fontSize: 13, fontWeight: 700, color: "#60a5fa", letterSpacing: "0.05em", whiteSpace: "nowrap", flexShrink: 0 }}>PRESENTER VIEW</span>
        <span data-testid="presenter-timer" style={{ fontFamily: FONT.mono, fontSize: 15, fontWeight: 700, color: "#fff", background: "rgba(255,255,255,0.08)", padding: "3px 12px", borderRadius: 6, whiteSpace: "nowrap", flexShrink: 0 }}>⏱ {fmtElapsed(elapsed)}</span>
        {detourReturn != null
          ? <span data-testid="presenter-detour" style={{ fontFamily: FONT.mono, fontSize: 12, fontWeight: 700, color: "#0a0d14", background: "#f59e0b", padding: "3px 10px", borderRadius: 6, maxWidth: "40%", minWidth: 0, flexShrink: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>↪ DETOUR · B back to {detourReturn} · K keep here</span>
          : <span style={{ fontFamily: FONT.mono, fontSize: 12, color: "#94a3b8", whiteSpace: "nowrap", flexShrink: 0 }}>Slide {index + 1} / {total}</span>}
        {duration > 0 && <span style={{ fontFamily: FONT.mono, fontSize: 12, color: "#facc15", whiteSpace: "nowrap", flexShrink: 0 }}>budget {fmtElapsed(duration)}</span>}
        {onAiEdit && <button type="button" data-testid="presenter-ai-edit" onClick={onAiEdit} title="AI edit this slide (E)" style={{ whiteSpace: "nowrap", flexShrink: 0, fontFamily: FONT.mono, fontSize: 13, background: aiBox ? "rgba(96,165,250,0.2)" : "rgba(255,255,255,0.08)", border: "none", borderRadius: 6, padding: "3px 12px", color: "#60a5fa", cursor: "pointer" }}>✨ AI Edit (E)</button>}
        <span style={{ marginLeft: "auto", fontFamily: FONT.mono, fontSize: 11, color: "#64748b", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0, flexShrink: 1 }}>← → to advance · S or Esc to close</span>
        <button onClick={onClose} title="Close presenter view" style={{ flexShrink: 0, background: "none", border: "none", color: "#94a3b8", cursor: "pointer", fontSize: 18, padding: 4 }}>✕</button>
      </div>
      <div style={{ flex: 1, display: "flex", gap: 18, padding: 20, minHeight: 0 }}>
        <div style={{ flex: 2, display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
          <div style={{ fontFamily: FONT.mono, fontSize: 10, color: "#64748b", letterSpacing: "0.05em" }}>NOW</div>
          <div data-testid="presenter-current" className={aiThinking ? "vera-thinking" : undefined} style={{ flex: 1, minHeight: 0, borderRadius: 10, overflow: "hidden", border: "2px solid #3b82f6", boxShadow: "0 0 24px rgba(59,130,246,0.25)", display: "flex", alignItems: "center" }}>
            {current ? <GalleryThumb slide={current} slideIdx={index} total={total} branding={branding} story={currentStory} /> : <div style={{ width: "100%", padding: 40, textAlign: "center", color: "#64748b" }}>No slide</div>}
          </div>
          {(() => {
            const notesEl = (
              <div ref={notesRef} data-testid="presenter-notes" data-scroll-container style={{ ...(boxOn ? { flex: "1 1 0", minHeight: 0 } : { flexShrink: 0, maxHeight: "38%" }), overflowY: "auto", background: "rgba(255,255,255,0.05)", borderRadius: 8, padding: 14 }}>
                <div style={{ fontFamily: FONT.mono, fontSize: 10, color: "#64748b", letterSpacing: "0.05em", marginBottom: 6 }}>📝 SPEAKER NOTES</div>
                {notes ? <div style={{ fontSize: 14, lineHeight: 1.6, whiteSpace: "pre-wrap" }}>{notes}</div> : <div style={{ fontSize: 13, color: "#64748b", fontStyle: "italic" }}>No notes</div>}
                {studyNotes && <div style={{ marginTop: 10, paddingTop: 10, borderTop: "1px solid rgba(255,255,255,0.08)" }}>
                  <div style={{ fontFamily: FONT.mono, fontSize: 10, color: "#64748b", letterSpacing: "0.05em", marginBottom: 6 }}>🎓 STUDY NOTES</div>
                  <div style={{ fontSize: 13, lineHeight: 1.6, color: "#94a3b8", whiteSpace: "pre-wrap" }}>{studyNotes}</div>
                </div>}
              </div>
            );
            return boxOn ? <div data-testid="presenter-ai-zone" style={{ flexShrink: 0, height: Math.max(zoneH, boxH), minHeight: 0, display: "flex", flexDirection: "column", gap: 10, overflow: "hidden" }}><div ref={boxWrapRef} style={{ flexShrink: 0 }}>{aiBox}</div>{notesEl}</div> : notesEl;
          })()}
        </div>
        <div data-scroll-container style={{ flex: 1, display: "flex", flexDirection: "column", gap: 8, minWidth: 180, maxWidth: 320, minHeight: 0, overflowY: "auto" }}>
          <div style={{ fontFamily: FONT.mono, fontSize: 10, color: "#64748b", letterSpacing: "0.05em" }}>NEXT ▸{nextInSlide && <span data-testid="presenter-next-story"> {nextStoryLabel}</span>}</div>
          <div data-testid="presenter-next" style={{ flexShrink: 0, borderRadius: 8, overflow: "hidden", border: "1px solid rgba(255,255,255,0.15)", opacity: 0.85 }}>
            {/* One key for both NEXT thumbs: no remount (shimmer) when the story ends. */}
            {nextInSlide ? <GalleryThumb key="next" slide={current} slideIdx={index} total={total} branding={branding} story={nextStory} />
              : next ? <GalleryThumb key="next" slide={next} slideIdx={index + 1} total={total} branding={branding} /> : <div style={{ aspectRatio: "16/9", display: "flex", alignItems: "center", justifyContent: "center", color: "#64748b", fontFamily: FONT.mono, fontSize: 13, background: "rgba(255,255,255,0.03)", borderRadius: 8 }}>End</div>}
          </div>
          {sessionCard && <PresenterSessionCard {...sessionCard} />}
        </div>
      </div>
      {toasts && <div data-testid="presenter-toast-layer" style={{ position: "absolute", left: 0, right: 0, bottom: toastLift, height: 0, pointerEvents: "none" }}>{toasts}</div>}
    </div>
  );
}

const GALLERY_MODULE_COLORS = ["#60a5fa","#a78bfa","#f472b6","#34d399","#f59e0b","#38bdf8","#fb7185","#818cf8","#2dd4bf","#e879f9","#fbbf24","#67e8f9"];
function GalleryView({ lanes, currentConceptId, slideIndex, dispatch, onClose, branding, headerExtra }) {
  const gridRef = useRef(null);
  const activeRef = useRef(null);
  const ZOOM_SIZES = [140, 180, 224, 300, 400, 560, 800];
  const savedZoom = useRef(() => { try { const v = parseInt(localStorage.getItem("vela-gallery-zoom")); return v >= 0 && v < 7 ? v : 2; } catch { return 2; } });
  const [zoomIdx, setZoomIdx] = useState(() => savedZoom.current());
  const setZoom = (fn) => { setZoomIdx((prev) => { const next = typeof fn === "function" ? fn(prev) : fn; try { localStorage.setItem("vela-gallery-zoom", String(next)); } catch {} return next; }); };
  const thumbWidth = ZOOM_SIZES[zoomIdx];

  // Mouse-based drag state (HTML5 drag blocked in iframe sandbox)
  const dragRef = useRef(null); // { itemId, slideIdx, startX, startY, active }
  const [dragActive, setDragActive] = useState(false);
  const [dragSrc, setDragSrc] = useState(null); // { itemId, slideIdx }
  const [dropTarget, setDropTarget] = useState(null); // { itemId, slideIdx, side }
  const cardRefs = useRef({}); // key → DOM element for hit testing

  const allSlides = useMemo(() => {
    const result = [];
    for (const lane of lanes) {
      for (const item of lane.items) {
        // CR1: section title cards (🎬 presentCard) render in the gallery/overview
        // exactly as they lead the module in presentation. Virtual, non-draggable,
        // excluded from the module's real-slide count; clicking selects the module.
        if (item.presentCard) {
          result.push({ slide: buildTitleCardSlide(item, lane, branding), itemId: item.id, slideIdx: 0, moduleTitle: item.title, laneTitle: lane.title, isCurrent: false, isTitleCard: true });
        }
        for (let si = 0; si < (item.slides || []).length; si++) {
          result.push({ slide: item.slides[si], itemId: item.id, slideIdx: si, moduleTitle: item.title, laneTitle: lane.title, isCurrent: item.id === currentConceptId && si === slideIndex });
        }
      }
    }
    return result;
  }, [lanes, currentConceptId, slideIndex, branding]);

  useEffect(() => { setTimeout(() => { activeRef.current?.scrollIntoView({ block: "center", behavior: "smooth" }); }, 100); }, []);

  useEffect(() => {
    const h = (e) => {
      if (e.key === "+" || e.key === "=") { e.preventDefault(); setZoom((z) => Math.min(z + 1, ZOOM_SIZES.length - 1)); }
      if (e.key === "-" || e.key === "_") { e.preventDefault(); setZoom((z) => Math.max(z - 1, 0)); }
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, []);

  const jump = (itemId, slideIdx) => {
    dispatch({ type: "SELECT", id: itemId });
    dispatch({ type: "SET_SLIDE_INDEX", index: slideIdx });
    onClose();
  };

  // Mouse-based drag handlers
  const DRAG_THRESHOLD = 6; // pixels before drag activates

  const handleMouseDown = (e, s) => {
    if (e.button !== 0) return; // left click only
    dragRef.current = { itemId: s.itemId, slideIdx: s.slideIdx, startX: e.clientX, startY: e.clientY, active: false };
  };

  useEffect(() => {
    const handleMouseMove = (e) => {
      const d = dragRef.current;
      if (!d) return;
      if (!d.active) {
        const dx = Math.abs(e.clientX - d.startX);
        const dy = Math.abs(e.clientY - d.startY);
        if (dx < DRAG_THRESHOLD && dy < DRAG_THRESHOLD) return;
        d.active = true;
        setDragActive(true);
        setDragSrc({ itemId: d.itemId, slideIdx: d.slideIdx });
      }
      // Hit test: find which card the cursor is over
      let found = null;
      for (const [key, el] of Object.entries(cardRefs.current)) {
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom) {
          const side = (e.clientX - rect.left) < rect.width / 2 ? "before" : "after";
          const [itemId, slideIdx] = key.split("|");
          found = { itemId, slideIdx: parseInt(slideIdx), side };
          break;
        }
      }
      setDropTarget(found);
    };

    const handleMouseUp = () => {
      const d = dragRef.current;
      if (d && d.active && dropTarget && dragSrc) {
        const toIdx = dropTarget.side === "before" ? dropTarget.slideIdx : dropTarget.slideIdx + 1;
        if (dragSrc.itemId === dropTarget.itemId) {
          // Same module reorder
          if (dragSrc.slideIdx !== toIdx && dragSrc.slideIdx + 1 !== toIdx) {
            const adjustedTo = dragSrc.slideIdx < toIdx ? toIdx - 1 : toIdx;
            dispatch({ type: "REORDER_SLIDE", id: dragSrc.itemId, from: dragSrc.slideIdx, to: adjustedTo });
          }
        } else {
          // Cross module
          dispatch({ type: "MOVE_SLIDE_TO_MODULE", fromId: dragSrc.itemId, toId: dropTarget.itemId, index: dragSrc.slideIdx, toIndex: toIdx });
        }
      }
      dragRef.current = null;
      setDragActive(false);
      setDragSrc(null);
      setDropTarget(null);
    };

    window.addEventListener("mousemove", handleMouseMove);
    window.addEventListener("mouseup", handleMouseUp);
    return () => { window.removeEventListener("mousemove", handleMouseMove); window.removeEventListener("mouseup", handleMouseUp); };
  }, [dropTarget, dragSrc, dispatch]);

  // Build module color map (stable order)
  const moduleColorMap = useMemo(() => {
    const map = {};
    let idx = 0;
    for (const lane of lanes) {
      for (const item of lane.items) {
        if (!map[item.id]) { map[item.id] = GALLERY_MODULE_COLORS[idx % GALLERY_MODULE_COLORS.length]; idx++; }
      }
    }
    return map;
  }, [lanes]);

  // Tag first slide of each module + compute slide counts
  const taggedSlides = useMemo(() => {
    const counts = {};
    // Count only real slides — virtual title cards don't inflate the module count.
    for (const s of allSlides) if (!s.isTitleCard) counts[s.itemId] = (counts[s.itemId] || 0) + 1;
    let lastItemId = null;
    return allSlides.map((s) => {
      const isFirst = s.itemId !== lastItemId;
      lastItemId = s.itemId;
      return { ...s, isFirst, moduleCount: counts[s.itemId] || 0 };
    });
  }, [allSlides]);

  // CR1/D8: the per-thumbnail page badge denominator must exclude virtual title cards
  // so the gallery reads "/ 28" (real slides) — matching presentation's globalSlideTotal —
  // not "/ 29" (which would count the virtual card).
  const realSlideTotal = useMemo(() => allSlides.filter((s) => !s.isTitleCard).length, [allSlides]);

  return (
    <div onClick={onClose} data-teacher-panel style={{ position: "fixed", inset: 0, zIndex: 10000, background: T.isDark ? "rgba(0,0,0,0.92)" : "rgba(241,245,249,0.96)", backdropFilter: "blur(8px)", display: "flex", flexDirection: "column", overflow: "hidden" }}>
      <div onClick={(e) => e.stopPropagation()} style={{ padding: "16px 24px", display: "flex", alignItems: "center", gap: 12, borderBottom: `1px solid ${T.border}`, flexShrink: 0 }}>
        <span style={{ fontSize: 18 }}>🗂</span>
        <span style={{ fontFamily: FONT.mono, fontSize: 14, fontWeight: 700, color: T.accent, letterSpacing: "0.05em" }}>GALLERY</span>
        <span style={{ fontFamily: FONT.mono, fontSize: 13, color: T.textMuted }}>{allSlides.filter((s) => !s.isTitleCard).length} slides</span>
        <span style={{ marginLeft: "auto", fontFamily: FONT.mono, fontSize: 13, color: T.textDim }}>+/− zoom · drag to reorder · G or ESC to close</span>
        {headerExtra}
        <button data-testid="gallery-close" onClick={onClose} style={{ background: "none", border: "none", color: T.textMuted, cursor: "pointer", fontSize: 18, padding: 4 }}>✕</button>
      </div>
      <div ref={gridRef} onClick={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()} style={{ flex: 1, overflowY: "auto", padding: "20px 32px", userSelect: dragActive ? "none" : "auto" }}>
        <div style={{ display: "grid", gridTemplateColumns: `repeat(auto-fill, ${thumbWidth}px)`, gap: 16, justifyContent: "center" }}>
          {taggedSlides.map((s) => {
            const isCurrent = s.isCurrent;
            const modColor = moduleColorMap[s.itemId] || T.accent;
            const cardBorder = isCurrent ? `2px solid ${T.accent}` : `2px solid ${T.border}`;
            const cardShadow = isCurrent ? `0 0 20px ${T.accent}30` : T.isDark ? "0 2px 8px rgba(0,0,0,0.4)" : "0 2px 8px rgba(0,0,0,0.08)";
            const isDragSrc = dragSrc && dragSrc.itemId === s.itemId && dragSrc.slideIdx === s.slideIdx;
            const isDropHere = dropTarget && dropTarget.itemId === s.itemId && dropTarget.slideIdx === s.slideIdx;
            const dropSide = isDropHere ? dropTarget.side : null;
            // Title cards get a distinct key so they never collide with real slide 0,
            // and they are excluded from drag hit-testing / reorder (virtual, not real).
            const cardKey = s.isTitleCard ? s.itemId + "|tc" : s.itemId + "|" + s.slideIdx;
            return (
              <div key={"s-" + cardKey} data-testid={s.isTitleCard ? "gallery-title-card" : "gallery-slide"} ref={s.isTitleCard ? null : (el) => { cardRefs.current[cardKey] = el; if (isCurrent && el) activeRef.current = el; }}
                onMouseDown={s.isTitleCard ? undefined : (e) => handleMouseDown(e, s)}
                onClick={() => { if (!dragActive) jump(s.itemId, s.slideIdx); }}
                style={{ width: thumbWidth, cursor: dragActive ? "grabbing" : "pointer", transition: dragActive ? "none" : "all 0.15s", opacity: isDragSrc ? 0.3 : 1, position: "relative" }}>
                {/* Drop indicator — left */}
                {dropSide === "before" && <div style={{ position: "absolute", left: -5, top: 22, bottom: 0, width: 3, borderRadius: 2, background: T.accent, zIndex: 5, boxShadow: `0 0 8px ${T.accent}60`, pointerEvents: "none" }} />}
                {/* Drop indicator — right */}
                {dropSide === "after" && <div style={{ position: "absolute", right: -5, top: 22, bottom: 0, width: 3, borderRadius: 2, background: T.accent, zIndex: 5, boxShadow: `0 0 8px ${T.accent}60`, pointerEvents: "none" }} />}
                {/* Module label on first slide only */}
                <div style={{ height: 22, display: "flex", alignItems: "flex-end", paddingBottom: 2, paddingLeft: 1, overflow: "hidden" }}>
                  {s.isFirst && (
                    <span style={{ fontFamily: FONT.mono, fontSize: 13, fontWeight: 600, letterSpacing: "0.03em", color: modColor, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: thumbWidth - 4 }}>
                      {s.moduleTitle} <span style={{ fontWeight: 400, opacity: 0.6 }}>{s.moduleCount}</span>
                    </span>
                  )}
                </div>
                {/* Color bar — all slides in same module */}
                <div style={{ height: 3, background: modColor, borderRadius: "3px 3px 0 0" }} />
                {/* Slide card */}
                <div style={{ borderRadius: "0 0 8px 8px", border: cardBorder, borderTop: "none", boxShadow: cardShadow, background: T.bgCard, overflow: "hidden" }}
                  onMouseEnter={(e) => { if (!isCurrent && !dragSrc) { e.currentTarget.style.borderColor = T.borderLight; } }}
                  onMouseLeave={(e) => { if (!isCurrent) { e.currentTarget.style.borderColor = T.border; } }}>
                  {/* CR04: a hidden slide's thumbnail is dimmed, as the TOC strikes it through. */}
                  <div data-hidden-overlay={s.slide?.hidden ? "1" : undefined} style={{ opacity: s.slide?.hidden ? 0.45 : 1 }}><GalleryThumb slide={s.slide} slideIdx={s.slideIdx} total={realSlideTotal} branding={branding} /></div>
                  <div style={{ padding: "6px 10px", background: isCurrent ? T.accent + "15" : T.isDark ? "rgba(255,255,255,0.04)" : "rgba(0,0,0,0.03)", display: "flex", alignItems: "center", gap: 6 }}>
                    <span title={s.isTitleCard ? "Section title card" : undefined} style={{ fontFamily: FONT.mono, fontSize: 10, color: isCurrent ? T.accent : T.textDim, fontWeight: 700 }}>{s.isTitleCard ? "🎬" : s.slideIdx + 1}</span>
                    {(() => { const oc = (s.slide.comments || []).filter((c) => c.status === "open").length; return oc > 0 ? <span style={{ width: 8, height: 8, borderRadius: 4, background: T.amber, flexShrink: 0 }} title={`${oc} comment${oc > 1 ? "s" : ""}`} /> : null; })()}
                    {s.slide?.studyNotes?.text ? <span title="Has offline study notes" data-study-marker style={{ fontSize: 11, lineHeight: 1, flexShrink: 0, filter: `drop-shadow(0 0 2px ${T.accent}80)` }}>🎓</span> : null}
                    <span style={{ fontSize: 13, color: isCurrent ? T.text : T.textMuted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1, fontFamily: FONT.body }}>{getSlideTitle(s.slide, s.slideIdx)}</span>
                    {/* CR04: hide/unhide beside delete — same TOGGLE_SLIDE_HIDDEN as the TOC eye. */}
                    {!s.isTitleCard && <button data-testid="gallery-hide-toggle" data-hidden={s.slide?.hidden ? "1" : "0"} onClick={(e) => { e.stopPropagation(); dispatch({ type: "TOGGLE_SLIDE_HIDDEN", id: s.itemId, index: s.slideIdx }); }} title={s.slide?.hidden ? "Hidden — click to show (excluded from presentation & counts)" : "Hide slide (excludes it from presentation & counts)"} style={{ background: "none", border: "none", cursor: "pointer", padding: "2px 4px", fontSize: 12, lineHeight: 1, borderRadius: 3, opacity: s.slide?.hidden ? 0.9 : 0.4, transition: "opacity 0.15s" }} onMouseEnter={(e) => { e.currentTarget.style.opacity = "1"; }} onMouseLeave={(e) => { e.currentTarget.style.opacity = s.slide?.hidden ? "0.9" : "0.4"; }}>{s.slide?.hidden ? "🙈" : "👁"}</button>}
                    {!s.isTitleCard && <button onClick={(e) => { e.stopPropagation(); dispatch({ type: "REMOVE_SLIDE", id: s.itemId, index: s.slideIdx }); }} title="Delete slide" style={{ background: "none", border: "none", cursor: "pointer", padding: "2px 4px", fontSize: 13, color: T.textDim, borderRadius: 3, opacity: 0.4, transition: "opacity 0.15s, color 0.15s" }} onMouseEnter={(e) => { e.currentTarget.style.opacity = "1"; e.currentTarget.style.color = "#ef4444"; }} onMouseLeave={(e) => { e.currentTarget.style.opacity = "0.4"; e.currentTarget.style.color = T.textDim; }}>✕</button>}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// ━━━ Vera Teacher Panel — student mode companion in fullscreen ━━━━━
function TeacherMessage({ text }) {
  if (!text) return null;
  let remaining = text;
  // Detect incomplete SVG (streaming) — more opens than closes
  const openCount = (remaining.match(/<svg[\s\b]/gi) || []).length;
  const closeCount = (remaining.match(/<\/svg>/gi) || []).length;
  const hasOpenSvg = openCount > closeCount;
  if (hasOpenSvg) {
    // Find the last unclosed <svg and strip from there
    const lastOpen = remaining.lastIndexOf("<svg");
    if (lastOpen >= 0) remaining = remaining.slice(0, lastOpen).trim();
  }
  const parts = [];
  const svgRe = /<svg[\s\S]*?<\/svg>/gi;
  let match, lastIdx = 0;
  const allMatches = [];
  while ((match = svgRe.exec(remaining)) !== null) allMatches.push({ start: match.index, end: match.index + match[0].length, svg: match[0] });
  if (allMatches.length === 0 && !hasOpenSvg) return <ChatMarkdown text={remaining} />;
  for (const m of allMatches) {
    if (m.start > lastIdx) parts.push({ type: "text", content: remaining.slice(lastIdx, m.start).trim() });
    parts.push({ type: "svg", content: sanitizeSvgMarkup(m.svg) });
    lastIdx = m.end;
  }
  if (lastIdx < remaining.length) parts.push({ type: "text", content: remaining.slice(lastIdx).trim() });
  if (hasOpenSvg) parts.push({ type: "svg-loading" });
  return <>{parts.map((p, i) => p.type === "svg"
    ? <div key={i} style={{ margin: "8px 0", borderRadius: 8, overflow: "hidden", background: "#1a1f2e", border: "1px solid rgba(59,130,246,0.2)" }} dangerouslySetInnerHTML={{ __html: p.content }} />
    : p.type === "svg-loading"
    ? <div key={i} style={{ margin: "8px 0", padding: "16px 20px", borderRadius: 8, background: "#1a1f2e", border: "1px solid rgba(59,130,246,0.2)", display: "flex", alignItems: "center", gap: 10 }}>
        <span style={{ fontSize: 14, animation: "spin 1.5s linear infinite", display: "inline-block" }}>✏️</span>
        <span style={{ fontFamily: FONT.mono, fontSize: 13, color: "#93c5fd", fontWeight: 600 }}>Rendering diagram...</span>
      </div>
    : p.content ? <div key={i}><ChatMarkdown text={p.content} /></div> : null
  )}</>;
}
// ━━━ Offline Study Notes — static panel that renders slide.studyNotes ━━
// Shown by StudentPanel when the current slide has pre-authored studyNotes.
// Renders markdown text + optional inline SVG diagram + pre-authored
// follow-up questions, all with zero API calls. If a live channel is
// reachable, questions become clickable Vera prompts and an Ask input
// appears; layered live chat history is preserved per-slide just like the
// regular TeacherPanel.
function StaticStudyPanel({ state, dispatch, lanes, selectedId, slideIndex, slide }) {
  const { teacherHistory, teacherLoading } = state;
  const epochRef = useRef(state._deckEpoch);
  epochRef.current = state._deckEpoch;
  const [input, setInput] = useState("");
  const [streamingText, setStreamingText] = useState(null);
  const scrollRef = useRef(null);
  const activeKeyRef = useRef(null);
  const slideKey = `${selectedId}-${slideIndex}`;
  const messages = teacherHistory[slideKey] || [];
  const sn = slide && slide.studyNotes ? slide.studyNotes : null;

  // Centralized AI availability check (v12.36) — reactive so the panel re-renders
  // when the desktop shell finishes agent detection (v12.74).
  const apiAvailable = useAIAvailable();

  useEffect(() => {
    activeKeyRef.current = slideKey;
    setStreamingText(null);
  }, [slideKey, state._deckEpoch]);

  // Strip incomplete markdown during streaming (mirrors TeacherPanel)
  const cleanStream = (text) => {
    let clean = text.split(/---\s*QUESTIONS/i)[0];
    const stars = (clean.match(/\*\*/g) || []).length;
    if (stars % 2 !== 0) clean = clean.replace(/\*\*[^*]*$/, "");
    return clean;
  };

  const sendQuestion = async (q) => {
    if (!apiAvailable) return;
    const msg = q || input.trim();
    if (!msg || teacherLoading) return;
    if (!q) setInput("");
    const myKey = slideKey;
    const operationEpoch = state._deckEpoch;
    const epochIsCurrent = () => epochRef.current === operationEpoch && velaDeckEpochIsCurrent(operationEpoch);
    dispatch({ type: "TEACHER_MSG", key: myKey, role: "user", content: msg });
    dispatch({ type: "TEACHER_LOADING", value: true });
    if (activeKeyRef.current === myKey) setStreamingText("");
    const result = await callVeraTeacher(lanes, selectedId, slideIndex, msg, [...messages, { role: "user", content: msg }], (text) => {
      if (!epochIsCurrent() || activeKeyRef.current !== myKey) return;
      setStreamingText(cleanStream(text));
    });
    if (!epochIsCurrent()) return;
    if (activeKeyRef.current === myKey) setStreamingText(null);
    const reply = result.message || "I'm not sure about that one. Could you rephrase? 🖖";
    dispatch({ type: "TEACHER_MSG", key: myKey, role: "assistant", content: reply, questions: result.questions });
    if (activeKeyRef.current === myKey) dispatch({ type: "TEACHER_LOADING", value: false });
  };

  const questions = (sn && Array.isArray(sn.questions)) ? sn.questions : [];
  const studyCtx = (sn && sn.glossary) ? { glossary: sn.glossary, keyPrefix: `sn-${slideKey}` } : undefined;

  return (
    <div data-teacher-panel data-study-panel onWheel={(e) => e.stopPropagation()} style={{ width: "35%", minWidth: 280, maxWidth: 400, background: "#0f1219", borderLeft: `1px solid ${T.accent}40`, display: "flex", flexDirection: "column" }}>
      {/* Header */}
      <div style={{ padding: "12px 16px", borderBottom: `1px solid rgba(255,255,255,0.12)`, display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ fontSize: 16 }}>🎓</span>
        <span style={{ fontFamily: FONT.mono, fontSize: 13, fontWeight: 700, color: T.accent, letterSpacing: "0.05em" }}>STUDY NOTES</span>
        <span style={{ fontFamily: FONT.mono, fontSize: 10, color: "#8892B0" }}>{apiAvailable ? "ask vera for more" : "offline"}</span>
        <button onClick={() => dispatch({ type: "SET_VERA_MODE", mode: "editor" })} title="Close study notes" style={{ marginLeft: "auto", background: "none", border: "none", cursor: "pointer", fontSize: 16, color: "#8892B0", padding: 4, lineHeight: 1, opacity: 0.7 }} onMouseEnter={(e) => e.currentTarget.style.opacity = 1} onMouseLeave={(e) => e.currentTarget.style.opacity = 0.7}>✕</button>
      </div>

      {/* Body */}
      <div ref={scrollRef} style={{ flex: 1, overflowY: "auto", padding: "14px 16px", display: "flex", flexDirection: "column", gap: 14 }}>
        {/* Static authored notes */}
        {sn && sn.text && (
          <div data-study-notes-text style={{ fontSize: 14, lineHeight: 1.65, color: "#E6F1FF", fontFamily: FONT.body }}>
            <ChatMarkdown text={sn.text} ctx={studyCtx} />
          </div>
        )}

        {/* Optional pre-authored SVG diagram */}
        {sn && sn.diagram && (
          <div data-study-notes-diagram style={{ margin: "2px 0", borderRadius: 8, overflow: "hidden", background: "#1a1f2e", border: "1px solid rgba(59,130,246,0.2)" }} dangerouslySetInnerHTML={{ __html: sanitizeSvgMarkup(sn.diagram) }} />
        )}

        {/* Pre-authored follow-up questions */}
        {questions.length > 0 && (
          <div data-study-notes-questions style={{ display: "flex", flexDirection: "column", gap: 5, marginTop: 2 }}>
            <span style={{ fontFamily: FONT.mono, fontSize: 10, color: "#8892B0", letterSpacing: "0.05em", fontWeight: 600 }}>
              {apiAvailable ? "EXPLORE FURTHER" : "QUESTIONS TO PONDER"}
            </span>
            {questions.map((q, qi) => apiAvailable ? (
              <button key={qi} onClick={() => sendQuestion(q)} disabled={teacherLoading} style={{
                textAlign: "left", padding: "9px 14px", fontSize: 13, fontFamily: FONT.body, color: "#93c5fd",
                background: "rgba(59,130,246,0.15)", border: "1px solid rgba(59,130,246,0.30)", borderRadius: 8, cursor: teacherLoading ? "default" : "pointer",
                lineHeight: 1.45, transition: "all 0.15s", opacity: teacherLoading ? 0.5 : 1
              }} onMouseEnter={(e) => { if (!teacherLoading) { e.currentTarget.style.background = "rgba(59,130,246,0.25)"; e.currentTarget.style.borderColor = "rgba(59,130,246,0.50)"; } }}
                 onMouseLeave={(e) => { e.currentTarget.style.background = "rgba(59,130,246,0.15)"; e.currentTarget.style.borderColor = "rgba(59,130,246,0.30)"; }}>
                {q}
              </button>
            ) : (
              <div key={qi} style={{ padding: "9px 14px", fontSize: 13, fontFamily: FONT.body, color: "#93c5fd", background: "rgba(59,130,246,0.08)", border: "1px solid rgba(59,130,246,0.18)", borderRadius: 8, lineHeight: 1.45 }}>
                • {q}
              </div>
            ))}
          </div>
        )}

        {/* Layered live Vera chat turns (user clicks on a question, or types in the input) */}
        {messages.length > 0 && (
          <>
            <div style={{ marginTop: 4, paddingTop: 8, borderTop: "1px solid rgba(255,255,255,0.08)", fontFamily: FONT.mono, fontSize: 10, color: "#8892B0", letterSpacing: "0.05em", fontWeight: 600 }}>
              VERA CHAT
            </div>
            {messages.map((m, i) => (
              <div key={i} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{
                  padding: "12px 16px", borderRadius: 10, fontSize: 14, lineHeight: 1.6, fontFamily: FONT.body,
                  ...(m.role === "user"
                    ? { background: T.accent + "30", color: "#fff", alignSelf: "flex-end", maxWidth: "88%", borderBottomRightRadius: 4 }
                    : { background: "rgba(255,255,255,0.10)", color: "#E6F1FF", maxWidth: "100%", borderBottomLeftRadius: 4, border: "1px solid rgba(255,255,255,0.06)" })
                }}>
                  {m.role === "assistant" ? <TeacherMessage text={m.content} /> : <ChatMarkdown text={m.content} />}
                </div>
              </div>
            ))}
          </>
        )}
        {/* Streaming bubble */}
        {streamingText !== null && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ padding: "12px 16px", borderRadius: 10, borderBottomLeftRadius: 4, fontSize: 14, lineHeight: 1.6, fontFamily: FONT.body, background: "rgba(255,255,255,0.10)", color: "#E6F1FF", border: "1px solid rgba(255,255,255,0.06)" }}>
              {streamingText.length > 0 ? <TeacherMessage text={streamingText} /> : <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><span style={{ fontSize: 14, animation: "spin 1.5s linear infinite", display: "inline-block" }}>🎓</span><span style={{ fontFamily: FONT.mono, fontSize: 13, color: "#93c5fd" }}>thinking...</span></span>}
            </div>
          </div>
        )}
      </div>

      {/* Footer — live input only when API is reachable */}
      {apiAvailable ? (
        <>
          <div style={{ padding: "0 14px 2px", display: "flex", alignItems: "center", gap: 4 }}>
            <span style={{ fontSize: 13 }}>✨</span>
            <span style={{ fontSize: 13, color: "#4a5a72", fontFamily: FONT.body }}>AI answers may contain errors — always verify key facts</span>
          </div>
          <div style={{ padding: "6px 12px 10px", display: "flex", gap: 6 }}>
            <input value={input} onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter" && input.trim()) sendQuestion(); }}
              placeholder="Ask Vera about this slide..."
              style={{ flex: 1, padding: "9px 14px", fontSize: 14, fontFamily: FONT.body, background: "rgba(255,255,255,0.12)", border: "1px solid rgba(255,255,255,0.18)", borderRadius: 8, color: "#fff", outline: "none" }} />
            <button onClick={() => sendQuestion()} disabled={!input.trim() || teacherLoading}
              style={{ padding: "9px 16px", fontSize: 13, fontFamily: FONT.mono, fontWeight: 700, background: input.trim() ? T.accent : "rgba(255,255,255,0.1)", color: "#fff", border: "none", borderRadius: 8, cursor: input.trim() ? "pointer" : "default", opacity: input.trim() ? 1 : 0.4 }}>Ask</button>
          </div>
        </>
      ) : (
        <div style={{ padding: "10px 14px", fontSize: 11, color: "#4a5a72", fontFamily: FONT.body, borderTop: "1px solid rgba(255,255,255,0.06)" }}>
          Offline mode — authored content only
        </div>
      )}
    </div>
  );
}

// ━━━ StudentPanel — dispatcher: static studyNotes first, else live Vera ━
// If the current slide has pre-authored studyNotes, render the offline
// StaticStudyPanel. Otherwise fall back to the existing live TeacherPanel.
function StudentPanel({ state, dispatch, lanes, selectedId, slideIndex }) {
  // Reuse the same inline slide derivation pattern TeacherPanel uses
  let slide = null;
  for (const l of (lanes || [])) {
    const it = l.items.find((i) => i.id === selectedId);
    if (it) { slide = (it.slides || [])[slideIndex] || null; break; }
  }
  const hasStudyNotes = !!(slide && slide.studyNotes && slide.studyNotes.text);
  if (hasStudyNotes) {
    return <StaticStudyPanel state={state} dispatch={dispatch} lanes={lanes} selectedId={selectedId} slideIndex={slideIndex} slide={slide} />;
  }
  return <TeacherPanel state={state} dispatch={dispatch} lanes={lanes} selectedId={selectedId} slideIndex={slideIndex} />;
}

function TeacherPanel({ state, dispatch, lanes, selectedId, slideIndex }) {
  const { teacherHistory, teacherLoading } = state;
  const epochRef = useRef(state._deckEpoch);
  epochRef.current = state._deckEpoch;
  const [input, setInput] = useState("");
  const [streamingText, setStreamingText] = useState(null);
  const scrollRef = useRef(null);
  const lastMsgRef = useRef(null);
  const generatingRef = useRef(null);
  const prefetchedRef = useRef(new Set());
  const activeKeyRef = useRef(null); // tracks which slide is currently active — stale callbacks check this

  const slideKey = `${selectedId}-${slideIndex}`;
  const messages = teacherHistory[slideKey] || [];

  // Reset streaming text when slide changes
  useEffect(() => {
    activeKeyRef.current = slideKey;
    setStreamingText(null);
    generatingRef.current = null;
    prefetchedRef.current.clear();
    prevMsgCount.current = (teacherHistory[slideKey] || []).length;
    prevStreamState.current = null;
  }, [slideKey, state._deckEpoch]);

  // Scroll to start of newest message — only on user message or stream start, not on finalize
  const prevMsgCount = useRef(messages.length);
  const prevStreamState = useRef(null);
  useEffect(() => {
    const msgCountChanged = messages.length !== prevMsgCount.current;
    const streamJustStarted = prevStreamState.current === null && streamingText !== null;
    const streamJustEnded = prevStreamState.current !== null && streamingText === null;
    prevMsgCount.current = messages.length;
    prevStreamState.current = streamingText;
    // Scroll on: stream start, or user message added (not when assistant stream finalizes)
    if (streamJustStarted) {
      setTimeout(() => { lastMsgRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }); }, 50);
    } else if (msgCountChanged && !streamJustEnded) {
      // New message but NOT because stream just ended — must be a user message
      const last = messages[messages.length - 1];
      if (last?.role === "user") {
        setTimeout(() => { scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: "smooth" }); }, 50);
      }
    }
  }, [messages, streamingText]);

  // Strip incomplete markdown during streaming (partial **bold shows raw **)
  const cleanStream = (text) => {
    let clean = text.split(/---\s*QUESTIONS/i)[0];
    const stars = (clean.match(/\*\*/g) || []).length;
    if (stars % 2 !== 0) clean = clean.replace(/\*\*[^*]*$/, "");
    return clean;
  };

  // Auto-generate notes on slide change + prefetch N+1
  useEffect(() => {
    if (!selectedId) return;
    const existing = teacherHistory[slideKey];
    if (existing && existing.length > 0) return;
    const operationEpoch = state._deckEpoch;
    const generationKey = `${operationEpoch}:${slideKey}`;
    const epochIsCurrent = () => epochRef.current === operationEpoch && velaDeckEpochIsCurrent(operationEpoch);
    if (generatingRef.current === generationKey) return;
    generatingRef.current = generationKey;
    const myKey = slideKey; // capture for closure
    const timer = setTimeout(async () => {
      if (!epochIsCurrent()) return;
      dispatch({ type: "TEACHER_LOADING", value: true });
      if (activeKeyRef.current === myKey) setStreamingText("");
      const result = await callVeraTeacher(lanes, selectedId, slideIndex, null, [], (text) => {
        if (!epochIsCurrent() || activeKeyRef.current !== myKey) return;
        setStreamingText(cleanStream(text));
      });
      if (!epochIsCurrent()) return;
      if (activeKeyRef.current === myKey) setStreamingText(null);
      const content = result.message || "";
      if (content.trim()) dispatch({ type: "TEACHER_MSG", key: myKey, role: "assistant", content, questions: result.questions });
      if (activeKeyRef.current === myKey) dispatch({ type: "TEACHER_LOADING", value: false });
      generatingRef.current = null;
      // Prefetch N+1
      const nextKey = `${selectedId}-${slideIndex + 1}`;
      if (!prefetchedRef.current.has(nextKey) && !teacherHistory[nextKey]) {
        let totalSlides = 0;
        for (const l of lanes) { const it = l.items.find(i => i.id === selectedId); if (it) { totalSlides = it.slides?.length || 0; break; } }
        if (slideIndex + 1 < totalSlides) {
          prefetchedRef.current.add(nextKey);
          const prefResult = await callVeraTeacher(lanes, selectedId, slideIndex + 1, null, []);
          if (!epochIsCurrent()) return;
          const prefContent = prefResult.message || "";
          if (prefContent.trim()) dispatch({ type: "TEACHER_MSG", key: nextKey, role: "assistant", content: prefContent, questions: prefResult.questions });
        }
      }
    }, 400);
    return () => { clearTimeout(timer); generatingRef.current = null; };
  }, [slideKey, state._deckEpoch]);

  const sendQuestion = async (q) => {
    const msg = q || input.trim();
    if (!msg || teacherLoading) return;
    if (!q) setInput("");
    const myKey = slideKey;
    const operationEpoch = state._deckEpoch;
    const epochIsCurrent = () => epochRef.current === operationEpoch && velaDeckEpochIsCurrent(operationEpoch);
    dispatch({ type: "TEACHER_MSG", key: myKey, role: "user", content: msg });
    dispatch({ type: "TEACHER_LOADING", value: true });
    if (activeKeyRef.current === myKey) setStreamingText("");
    const result = await callVeraTeacher(lanes, selectedId, slideIndex, msg, [...messages, { role: "user", content: msg }], (text) => {
      if (!epochIsCurrent() || activeKeyRef.current !== myKey) return;
      setStreamingText(cleanStream(text));
    });
    if (!epochIsCurrent()) return;
    if (activeKeyRef.current === myKey) setStreamingText(null);
    const reply = result.message || "I'm not sure about that one. Could you rephrase? 🖖";
    dispatch({ type: "TEACHER_MSG", key: myKey, role: "assistant", content: reply, questions: result.questions });
    if (activeKeyRef.current === myKey) dispatch({ type: "TEACHER_LOADING", value: false });
  };

  // VELA:DEV-ONLY:BEGIN
  useEffect(() => {
    if (!velaTestSurfaceEnabled()) return;
    window.__velaTeacherEpochTest = sendQuestion;
    return () => {
      if (window.__velaTeacherEpochTest === sendQuestion) delete window.__velaTeacherEpochTest;
    };
  }, [sendQuestion]);
  // VELA:DEV-ONLY:END

  return (
    <div data-teacher-panel onWheel={(e) => e.stopPropagation()} style={{ width: "35%", minWidth: 280, maxWidth: 400, background: "#0f1219", borderLeft: `1px solid ${T.accent}40`, display: "flex", flexDirection: "column" }}>
      {/* Header */}
      <div style={{ padding: "12px 16px", borderBottom: `1px solid rgba(255,255,255,0.12)`, display: "flex", alignItems: "center", gap: 8 }}>
        <span style={{ fontSize: 16 }}>🎓</span>
        <span style={{ fontFamily: FONT.mono, fontSize: 13, fontWeight: 700, color: T.accent, letterSpacing: "0.05em" }}>VERA</span>
        <span style={{ fontFamily: FONT.mono, fontSize: 10, color: "#8892B0" }}>student mode</span>
        <button onClick={() => dispatch({ type: "TEACHER_CLEAR", key: slideKey })} title="Clear this slide's chat" style={{ marginLeft: "auto", background: "none", border: "none", cursor: "pointer", fontFamily: FONT.mono, fontSize: 10, color: "#8892B0", opacity: 0.7 }} onMouseEnter={(e) => e.currentTarget.style.opacity = 1} onMouseLeave={(e) => e.currentTarget.style.opacity = 0.7}>⟳</button>
        <button onClick={() => dispatch({ type: "SET_VERA_MODE", mode: "editor" })} title="Close student mode" style={{ background: "none", border: "none", cursor: "pointer", fontSize: 16, color: "#8892B0", padding: 4, lineHeight: 1, opacity: 0.7 }} onMouseEnter={(e) => e.currentTarget.style.opacity = 1} onMouseLeave={(e) => e.currentTarget.style.opacity = 0.7}>✕</button>
      </div>
      {/* Messages */}
      <div ref={scrollRef} style={{ flex: 1, overflowY: "auto", padding: "12px 14px", display: "flex", flexDirection: "column", gap: 14 }}>
        {messages.map((m, i) => (
          <div key={i} ref={i === messages.length - 1 && m.role === "assistant" && streamingText === null ? lastMsgRef : null} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{
              padding: "12px 16px", borderRadius: 10, fontSize: 14, lineHeight: 1.6, fontFamily: FONT.body,
              ...(m.role === "user"
                ? { background: T.accent + "30", color: "#fff", alignSelf: "flex-end", maxWidth: "88%", borderBottomRightRadius: 4 }
                : { background: "rgba(255,255,255,0.10)", color: "#E6F1FF", maxWidth: "100%", borderBottomLeftRadius: 4, border: "1px solid rgba(255,255,255,0.06)" })
            }}>
              {m.role === "assistant" ? <TeacherMessage text={m.content} /> : <ChatMarkdown text={m.content} />}
            </div>
            {/* Suggested questions as chips — only show when not streaming */}
            {m.questions?.length > 0 && m.role === "assistant" && i === messages.length - 1 && streamingText === null && (
              <div style={{ display: "flex", flexDirection: "column", gap: 5, marginTop: 6 }}>
                <span style={{ fontFamily: FONT.mono, fontSize: 10, color: "#8892B0", letterSpacing: "0.05em", fontWeight: 600 }}>EXPLORE FURTHER</span>
                {m.questions.map((q, qi) => (
                  <button key={qi} onClick={() => sendQuestion(q)} style={{
                    textAlign: "left", padding: "9px 14px", fontSize: 13, fontFamily: FONT.body, color: "#93c5fd",
                    background: "rgba(59,130,246,0.15)", border: "1px solid rgba(59,130,246,0.30)", borderRadius: 8, cursor: "pointer",
                    lineHeight: 1.45, transition: "all 0.15s"
                  }} onMouseEnter={(e) => { e.currentTarget.style.background = "rgba(59,130,246,0.25)"; e.currentTarget.style.borderColor = "rgba(59,130,246,0.50)"; }}
                     onMouseLeave={(e) => { e.currentTarget.style.background = "rgba(59,130,246,0.15)"; e.currentTarget.style.borderColor = "rgba(59,130,246,0.30)"; }}>
                    {q}
                  </button>
                ))}
              </div>
            )}
          </div>
        ))}
        {/* Streaming bubble — shows progressive text as it arrives */}
        {streamingText !== null && (
          <div ref={lastMsgRef} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ padding: "12px 16px", borderRadius: 10, borderBottomLeftRadius: 4, fontSize: 14, lineHeight: 1.6, fontFamily: FONT.body, background: "rgba(255,255,255,0.10)", color: "#E6F1FF", border: "1px solid rgba(255,255,255,0.06)" }}>
              {streamingText.length > 0 ? <TeacherMessage text={streamingText} /> : <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}><span style={{ fontSize: 14, animation: "spin 1.5s linear infinite", display: "inline-block" }}>🎓</span><span style={{ fontFamily: FONT.mono, fontSize: 13, color: "#93c5fd" }}>thinking...</span></span>}
            </div>
          </div>
        )}
      </div>
      {/* Disclaimer + Input */}
      <div style={{ padding: "0 14px 2px", display: "flex", alignItems: "center", gap: 4 }}>
        <span style={{ fontSize: 13 }}>✨</span>
        <span style={{ fontSize: 13, color: "#4a5a72", fontFamily: FONT.body }}>AI answers may contain errors — always verify key facts</span>
      </div>
      <div style={{ padding: "6px 12px 10px", display: "flex", gap: 6 }}>
        <input value={input} onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter" && input.trim()) sendQuestion(); }}
          placeholder="Ask about this slide..."
          style={{ flex: 1, padding: "9px 14px", fontSize: 14, fontFamily: FONT.body, background: "rgba(255,255,255,0.12)", border: "1px solid rgba(255,255,255,0.18)", borderRadius: 8, color: "#fff", outline: "none" }} />
        <button onClick={() => sendQuestion()} disabled={!input.trim() || teacherLoading}
          style={{ padding: "9px 16px", fontSize: 13, fontFamily: FONT.mono, fontWeight: 700, background: input.trim() ? T.accent : "rgba(255,255,255,0.1)", color: "#fff", border: "none", borderRadius: 8, cursor: input.trim() ? "pointer" : "default", opacity: input.trim() ? 1 : 0.4 }}>Ask</button>
      </div>
    </div>
  );
}

// Reusable searchable section/module picker — renders a filter input + a
// scrollable list of destination modules. Shared by the slide toolbar's
// "Move to module" popover (Feature 6) and the section-list right-click context
// menu (Feature 5). `mods` = [{ id, title, lane }]; onPick(id) fires on choice.
// The scroll list is tagged data-scroll-container (+ stops wheel propagation) so
// the SlidePanel wheel-nav listener does not change slides while scrolling it,
// and carries .vela-wide-scroll for the wider scrollbar.
function SectionPicker({ mods, onPick, autoFocus = true, emptyLabel = "No other sections" }) {
  const [q, setQ] = useState("");
  const inputRef = useRef(null);
  useEffect(() => { if (autoFocus) { const t = setTimeout(() => inputRef.current?.focus(), 0); return () => clearTimeout(t); } }, []);
  const ql = q.trim().toLowerCase();
  const filtered = ql ? mods.filter((m) => (m.title || "").toLowerCase().includes(ql) || (m.lane || "").toLowerCase().includes(ql)) : mods;
  return (
    <div style={{ display: "flex", flexDirection: "column", minWidth: 200, maxWidth: "calc(100vw - 16px)" }}>
      <div style={{ padding: "4px 8px 2px", fontSize: 9, color: T.textDim, fontFamily: FONT.mono, textTransform: "uppercase" }}>Move to…</div>
      <input ref={inputRef} data-testid="section-search" value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}
        placeholder="Search sections…"
        style={{ ...S.input({ padding: "4px 8px", fontSize: 12 }), margin: "0 4px 4px", width: "calc(100% - 8px)" }} />
      <div data-scroll-container data-testid="section-picker-list" className="vela-wide-scroll"
        onWheel={(e) => e.stopPropagation()}
        style={{ maxHeight: 220, overflowY: "auto" }}>
        {mods.length === 0
          ? <div style={{ padding: 8, fontSize: 13, color: T.textDim }}>{emptyLabel}</div>
          : filtered.length === 0
            ? <div style={{ padding: 8, fontSize: 13, color: T.textDim }}>No matches</div>
            : filtered.map((m) => <button key={m.id} data-testid="section-picker-item" onClick={(e) => { e.stopPropagation(); onPick(m.id, e); }}
                style={{ ...S.btn({ fontSize: 13, color: T.text, textAlign: "left" }), display: "block", width: "100%", padding: "6px 8px", borderRadius: 4, background: "transparent", border: "none", cursor: "pointer" }}
                onMouseEnter={(e) => e.currentTarget.style.background = T.accent + "20"} onMouseLeave={(e) => e.currentTarget.style.background = "transparent"}>
                {m.title}{m.lane ? <span style={{ color: T.textDim, fontSize: 10, marginLeft: 6 }}>{m.lane}</span> : null}
              </button>)}
      </div>
    </div>
  );
}
