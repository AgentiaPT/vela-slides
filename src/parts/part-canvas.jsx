// © 2025-present Rui Quintino. Vela Slides — licensed under ELv2. See LICENSE.
//
// ── Design note: slide canvas & editor-chrome positioning model ──
// This part renders the slide canvas (SlideContent), the per-slide chrome
// (BrandingOverlay: accent bar, footer, slide number, logo) and the per-block
// EDITOR chrome (renderBlockItem: hover toolbar, AI-edit/link/comment popups,
// badges, selection outlines). Two positioning regimes coexist:
//   1. Normal blocks sit inset from the slide edge by the slide's padding, so
//      block chrome deliberately "escapes" OUTWARD with small negative
//      top/right/left/inset offsets, landing in that padding gutter.
//   2. Any block rendered flush with the slide edge has no gutter to escape
//      into: the slide wrapper (VirtualSlide, part-slides.jsx) is
//      overflow:hidden at the 960×540 boundary, so outward-escaping chrome on
//      a flush block gets clipped and becomes unreachable. A full-bleed solo
//      image (isSoloImage → block._solo, pad "0px") is the canonical flush
//      case. Chrome for flush blocks must clamp INWARD (positive offsets)
//      instead — see COL_TOOLBAR_PAD for the sibling technique used to keep
//      column-layout toolbars inside their clip box.
// If you add or move any absolutely-positioned chrome element here, decide
// which regime it is in; an outward offset is only safe when a padding gutter
// is guaranteed to exist.
//
// ━━━ Story zoom layer (story images in Present) ━━━━━━━━━━━━━━━━━━━
// Shows story image k (1-based) over the slide while story.zoomed, with an
// index rail of thumbnails on the right. It renders nothing when not zoomed
// (after the zoom-out animation), so a slide without story keeps its DOM.
// Every <img> uses the src of the slide's own (already sanitized) image block,
// as a React attribute; the accent reaches CSS only through cssColor().
const STORY_RAIL_W = 64;
const STORY_THUMB_H = 36;
function storyPrefersReducedMotion() {
  try { return !!window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches; } catch (_) { return false; }
}
// Box (center + size) of an image with aspect a (w/h) drawn objectFit:contain in rect r.
function storyContainBox(r, a) {
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  if (!(a > 0) || !(r.width > 0) || !(r.height > 0)) return { cx, cy, w: r.width, h: r.height };
  const w = Math.min(r.width, r.height * a);
  return { cx, cy, w, h: w / a };
}
function StoryZoomLayer({ items, story, animate, onJump, onZoomOut, hostRef, pad, accent, narrow }) {
  const n = items.length;
  const zoomed = !!story && story.zoomed === true && Number.isInteger(story.k) && story.k >= 1 && story.k <= n;
  const kNow = zoomed ? story.k : 0;
  // Derived state from the previous render: on zoom-out, image k stays on
  // screen for its shrink animation (closingK), then the effect unmounts it.
  const [trackK, setTrackK] = useState(kNow);
  const [closingK, setClosingK] = useState(0);
  if (trackK !== kNow) {
    setTrackK(kNow);
    setClosingK(!kNow && trackK && animate && !storyPrefersReducedMotion() ? trackK : 0);
  }
  const displayK = kNow || closingK;
  const boxRef = useRef(null);
  const imgRef = useRef(null);
  const railRef = useRef(null);
  const lastKRef = useRef(0);

  // Transform that puts the zoomed image box over story tile k (null: no tile).
  const tileTransform = (k) => {
    const host = hostRef.current, box = boxRef.current;
    if (!host || !box) return null;
    const tile = host.querySelector(`[data-story-idx="${k | 0}"]`);
    const tileImg = tile && tile.querySelector("img");
    if (!tileImg) return null;
    const tr = tileImg.getBoundingClientRect();
    const scale = host.offsetWidth > 0 ? host.getBoundingClientRect().width / host.offsetWidth : 1;
    if (!(tr.width > 0) || !(scale > 0)) return null;
    const nat = imgRef.current && imgRef.current.naturalWidth > 0 ? imgRef.current : tileImg;
    const a = nat.naturalWidth > 0 && nat.naturalHeight > 0 ? nat.naturalWidth / nat.naturalHeight : 0;
    const from = storyContainBox(tr, a), to = storyContainBox(box.getBoundingClientRect(), a);
    if (!(to.w > 0)) return null;
    return `translate(${(from.cx - to.cx) / scale}px, ${(from.cy - to.cy) / scale}px) scale(${from.w / to.w})`;
  };

  useLayoutEffect(() => {
    const prevK = lastKRef.current;
    lastKRef.current = kNow;
    const box = boxRef.current, rail = railRef.current, img = imgRef.current;
    if (!box) return;
    const motion = !!animate && !storyPrefersReducedMotion();
    if (kNow && !prevK) {
      // Zoom in: fly from the tile to the zoomed box; the rail fades in.
      box.style.transition = "none"; box.style.transform = ""; box.style.opacity = "";
      if (rail) { rail.style.transition = "none"; rail.style.opacity = motion ? "0" : ""; }
      if (!motion) return;
      const from = tileTransform(kNow);
      if (from) box.style.transform = from; else box.style.opacity = "0";
      void box.offsetWidth;
      box.style.transition = "transform 350ms ease-out, opacity 350ms ease-out";
      box.style.transform = ""; box.style.opacity = "";
      if (rail) { void rail.offsetWidth; rail.style.transition = "opacity 150ms ease-out"; rail.style.opacity = ""; }
      return;
    }
    if (kNow && prevK && kNow !== prevK) {
      // Image to image: the new image slides in from the side it comes from.
      if (!motion || !img) return;
      const dir = kNow > prevK ? 1 : -1;
      img.style.transition = "none"; img.style.transform = `translateX(${dir * 30}%)`; img.style.opacity = "0";
      void img.offsetWidth;
      img.style.transition = "transform 250ms ease-out, opacity 250ms ease-out";
      img.style.transform = ""; img.style.opacity = "";
      return;
    }
    if (!kNow && closingK) {
      // Zoom out: shrink back into the tile, then unmount.
      const to = tileTransform(closingK);
      let done = false;
      const finish = () => { if (done) return; done = true; setClosingK(0); };
      const onEnd = (e) => { if (e.target === box) finish(); };
      box.style.transition = "transform 300ms ease-in-out, opacity 300ms ease-in-out";
      if (to) box.style.transform = to; else box.style.opacity = "0";
      if (rail) { rail.style.transition = "opacity 150ms ease-out"; rail.style.opacity = "0"; }
      box.addEventListener("transitionend", onEnd);
      const t = setTimeout(finish, 360);
      return () => { clearTimeout(t); box.removeEventListener("transitionend", onEnd); };
    }
  }, [kNow, closingK]);

  if (!displayK) return null;
  const item = items[displayK - 1];
  if (!item) return null;
  const live = zoomed;
  return (
    <div data-story-layer="" role="group" aria-label={`Image ${displayK} of ${n}`} onClick={live && onZoomOut ? (e) => { e.stopPropagation(); onZoomOut(); } : undefined}
      style={{ position: "absolute", inset: 0, padding: pad, boxSizing: "border-box", zIndex: 4, display: "flex", flexDirection: narrow ? "column" : "row", gap: 8, cursor: live && onZoomOut ? "zoom-out" : "default", pointerEvents: live ? "auto" : "none" }}>
      <div ref={boxRef} data-story-image="" style={{ flex: 1, minWidth: 0, minHeight: 0, position: "relative" }}>
        <img key={displayK} ref={imgRef} src={item.src} alt={item.alt || `Image ${displayK} of ${n}`} draggable={false} style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "contain", display: "block" }} />
        {/* Screen readers hear the step; no visual change (clipped 1px box). */}
        <span aria-live="polite" style={{ position: "absolute", width: 1, height: 1, overflow: "hidden", clip: "rect(0 0 0 0)", whiteSpace: "nowrap" }}>{`Image ${displayK} of ${n}`}</span>
      </div>
      {/* Narrow canvas: the index is a row under the image, so the image keeps the full width. */}
      <div ref={railRef} data-story-rail="" style={narrow
        ? { height: STORY_THUMB_H + 6, flexShrink: 0, padding: 3, boxSizing: "border-box", display: "flex", flexDirection: "row", justifyContent: "center", gap: 6, minWidth: 0, overflow: "hidden" }
        : { width: STORY_RAIL_W + 6, flexShrink: 0, padding: 3, boxSizing: "border-box", display: "flex", flexDirection: "column", justifyContent: "center", gap: 6, minHeight: 0, overflow: "hidden" }}>
        {items.map((it, j) => {
          const cur = j + 1 === displayK;
          const ts = { ...(narrow ? { height: STORY_THUMB_H, width: "auto", flex: `0 1 ${STORY_RAIL_W}px`, minWidth: 12 } : { width: STORY_RAIL_W, height: STORY_THUMB_H, flex: `0 1 ${STORY_THUMB_H}px`, minHeight: 12 }), padding: 0, margin: 0, border: "none", borderRadius: 4, overflow: "hidden", boxSizing: "border-box", background: "rgba(127,127,127,0.16)", opacity: cur ? 1 : 0.55, outline: cur ? `2px solid ${accent}` : "none", outlineOffset: 1, cursor: onJump ? "pointer" : "default", display: "block" };
          const thumb = <img src={it.src} alt="" draggable={false} style={{ width: "100%", height: "100%", objectFit: "contain", display: "block", pointerEvents: "none" }} />;
          // Thumbs are buttons only when the surface can jump (Present). A mouse
          // click must not focus the button: Space would then press it again.
          return onJump
            ? <button key={j} type="button" aria-label={`Image ${j + 1}`} aria-current={cur ? "true" : undefined}
                onMouseDown={(e) => e.preventDefault()} onClick={(e) => { e.stopPropagation(); onJump(j + 1); }} style={ts}>{thumb}</button>
            : <div key={j} aria-current={cur ? "true" : undefined} style={ts}>{thumb}</div>;
        })}
      </div>
    </div>
  );
}

// ━━━ Slide Content ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// ━━━ Inline Comment Card (review mode) ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
function InlineCommentCard({ comment, itemId, slideIndex, dispatch }) {
  const [hover, setHover] = useState(false);
  const resolved = comment.status === "resolved";
  return (
    <div
      onMouseEnter={() => setHover(true)} onMouseLeave={() => setHover(false)}
      style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "2px 6px 2px 5px", margin: "2px 0", background: resolved ? T.amber + "08" : T.amber + "12", border: `1px solid ${resolved ? T.amber + "20" : T.amber + "35"}`, borderRadius: 4, opacity: resolved ? 0.5 : 1, transition: "opacity 0.15s", width: "fit-content" }}>
      <span style={{ fontSize: 10, flexShrink: 0, lineHeight: 1 }}>💬</span>
      <span style={{ fontSize: 10, fontFamily: FONT.body, color: T.text, textDecoration: resolved ? "line-through" : "none", whiteSpace: "nowrap", lineHeight: 1.4 }}>{comment.text}</span>
      {comment.anchor && <span style={{ fontSize: 8, fontFamily: FONT.mono, color: T.textDim, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", maxWidth: 80, flexShrink: 0 }}>"{comment.anchor}"</span>}
      <span onClick={(e) => { e.stopPropagation(); dispatch({ type: resolved ? "REOPEN_COMMENT" : "RESOLVE_COMMENT", itemId, slideIndex, commentId: comment.id }); }} style={{ cursor: "pointer", fontSize: 10, flexShrink: 0, opacity: hover ? 0.9 : 0.4, transition: "opacity 0.15s" }} title={resolved ? "Reopen" : "Resolve"}>{resolved ? "↩" : "✓"}</span>
      <span onClick={(e) => { e.stopPropagation(); dispatch({ type: "REMOVE_COMMENT", itemId, slideIndex, commentId: comment.id }); }} style={{ cursor: "pointer", fontSize: 10, color: T.red, flexShrink: 0, opacity: hover ? 0.9 : 0.3, transition: "opacity 0.15s" }} title="Delete">✕</span>
    </div>
  );
}

// Narrow (portrait) canvas padding, in virtual px.
// Top: 30 on a phone (the Present controls are in a bar under the slide). A
// narrow canvas wider than a phone canvas (a tablet, a portrait window) keeps
// the floating Present controls, so its top padding clears them.
const NARROW_PAD_X = 22, NARROW_PAD_TOP = 30, NARROW_PAD_TOP_WIDE = 66;
const NARROW_PHONE_MAX_W = Math.round(MOBILE_BP / 0.92);
function SlideContent({ slide, index, total, branding, editable, onEdit, presenting, onBlockEdit, blockEditing, fontScale = 1, reviewMode, itemId, dispatch: externalDispatch, displayIndex, displayTotal, hideSlideNumber, story, storyAnimate, onStoryJump, onStoryZoomOut, presentSurface, flashBlock = -1, narrowW = 0 }) {
  // Deck theme (deck.theme, then slide.theme over it). The slide's own colour
  // fields still win; a token only fills a field the slide does not set.
  const deckTheme = React.useContext(DeckThemeContext);
  const sth = useMemo(() => resolveSlideTheme(deckTheme, slide), [deckTheme, slide.theme, slide.bg, slide.bgGradient, slide.color]);
  const tk = sth.tokens;
  const st = { text: slide.color || tk.fg || T.text, muted: slide.mutedColor || tk.muted || T.textMuted, textDim: tk.muted || T.textDim, accent: slide.accent || tk.accent || T.accent, border: tk.line || T.border, codeBg: T.codeBg };
  // Hidden elements (CR: hide any element). In presentation they are removed
  // entirely — no render, no layout — so a slide can carry a title that only
  // serves the left TOC. In the editor they stay visible (dimmed) so they can be
  // toggled back on.
  const _vis = (arr) => presenting ? (arr || []).filter((b) => !(b && b.hidden)) : (arr || []);
  const blocks = _vis(slide.blocks);
  const align = slide.align || "left";
  const layout = slide.layout || "stack";
  const isCols = layout === "cols" && (Array.isArray(slide.L) || Array.isArray(slide.R));
  // CR22: a split needs content beside the image. A slide can keep image-left/right
  // with no body (a blank slide inherits the previous slide's layout), and then a
  // pasted image sat in one half next to an empty half. Without content, stack.
  const isSplit = (layout === "image-right" || layout === "image-left")
    && blocks.some((b) => b && b.type !== "image" && b.type !== "spacer" && b.type !== "divider");
  const colsL = isCols ? _vis(slide.L) : [];
  const colsR = isCols ? _vis(slide.R) : [];
  // Narrow (portrait) canvas: every layout is one stacked column. The block
  // index model (blocks, then L, then R) does not change, so edits still map
  // to the same arrays. rowCols / rowSplit are the side-by-side layouts.
  const narrow = narrowW > 0;
  const rowCols = isCols && !narrow, rowSplit = isSplit && !narrow;
  const allBlocks = isCols ? [...blocks, ...colsL, ...colsR] : blocks;
  const isMediaOnlyColumn = (column) =>
    column.some((b) => b && b.type === "image") &&
    column.every((b) => b && (b.type === "image" || b.type === "spacer" || b.type === "divider"));
  const colsLMediaOnly = isMediaOnlyColumn(colsL);
  const colsRMediaOnly = isMediaOnlyColumn(colsR);
  const hasMediaOnlyColumn = colsLMediaOnly || colsRMediaOnly;
  const hasDirectColumnImage = colsL.some((b) => b?.type === "image") || colsR.some((b) => b?.type === "image");
  // Story images. storyImageList indexes the raw slide arrays; this render
  // drops hidden blocks when presenting, so map each raw index to the index
  // renderBlockWithComments sees. A present surface (also with presentEdit)
  // uses the Present list, so the numbers match what SlidePanel steps through.
  const storyList = slide.story === true ? storyImageList(slide, true) : [];
  const storyActive = storyIsActive(slide, storyList);
  const storyNumOf = new Map();
  if (storyActive) {
    const rB = Array.isArray(slide.blocks) ? slide.blocks : [], rL = Array.isArray(slide.L) ? slide.L : [], rR = Array.isArray(slide.R) ? slide.R : [];
    const visBefore = (arr, j) => { if (!presenting) return j; let c = 0; for (let q = 0; q < j; q++) if (!(arr[q] && arr[q].hidden)) c++; return c; };
    storyList.forEach((it, pos) => {
      const r = it.idx < rB.length ? visBefore(rB, it.idx)
        : it.idx < rB.length + rL.length ? blocks.length + visBefore(rL, it.idx - rB.length)
        : blocks.length + colsL.length + visBefore(rR, it.idx - rB.length - rL.length);
      if (!storyNumOf.has(r)) storyNumOf.set(r, pos + 1);
    });
  }
  const storyZoomed = storyActive && !!story && story.zoomed === true && Number.isInteger(story.k) && story.k >= 1 && story.k <= storyList.length;
  // Deck values must not reach CSS directly. Unknown values use the normal
  // layout default instead of becoming an invalid justifyContent value.
  const verticalAlignToJustify = (value) => {
    if (value === "top") return "flex-start";
    // Safe alignment keeps the requested position while content fits. If it
    // overflows, the browser starts at the top instead of clipping the top.
    if (value === "center") return "safe center";
    if (value === "bottom") return "safe flex-end";
    return null;
  };
  const explicitJustify = verticalAlignToJustify(slide.verticalAlign);
  const requestedJustify = explicitJustify || (narrow ? "safe center" : align === "center" ? "center" : "flex-start");
  // bg/bgGradient are encoder-gated (cssColor/cssGradient) the same way accent
  // and bgImage already are — defense-in-depth so this fetching sink can't be
  // reached even by a future sanitizer gap, not just today's scrubber. (v13.26)
  const bgStyle = {};
  if (tk.bg) { const c = cssColor(tk.bg); if (c) bgStyle.background = c; } // theme bg; slide bg / gradient below win
  if (slide.bg) { const c = cssColor(slide.bg); if (c) bgStyle.background = c; }
  if (slide.bgImage) { bgStyle.backgroundImage = cssUrl(slide.bgImage); bgStyle.backgroundSize = "cover"; bgStyle.backgroundPosition = "center"; }
  if (slide.bgGradient) { const g = cssGradient(slide.bgGradient); if (g) bgStyle.background = g; }

  const outerRef = useRef(null);
  const innerRef = useRef(null);
  const layoutContentKey = JSON.stringify({
    index, presenting, reviewMode, fontScale, layout, align, narrowW,
    fonts: sth.fonts, // theme fonts change text metrics: re-measure auto-fit
    verticalAlign: slide.verticalAlign ?? null,
    padding: slide.padding ?? null,
    gap: slide.gap ?? null,
    splitGap: slide.splitGap ?? null,
    contentFlex: slide.contentFlex ?? null,
    imageFlex: slide.imageFlex ?? null,
    imageCols: slide.imageCols ?? null,
    blocks,
    L: colsL,
    R: colsR,
    comments: reviewMode ? (slide.comments || null) : null,
  });
  const layoutGenerationState = useRef({ key: null, value: 0 });
  if (layoutGenerationState.current.key !== layoutContentKey) {
    layoutGenerationState.current = {
      key: layoutContentKey,
      value: layoutGenerationState.current.value + 1,
    };
  }
  const layoutGeneration = layoutGenerationState.current.value;
  const currentLayoutGeneration = useRef(layoutGeneration);
  currentLayoutGeneration.current = layoutGeneration;
  const [fitScale, setFitScale] = useState(1);
  // Narrow only: a last uniform shrink (no reflow) when widening the column
  // cannot make the content fit, e.g. a tall diagram that grows with the width.
  const [fitShrink, setFitShrink] = useState(1);
  // Narrow: tight height cap (px) of each image grid of this render, by grid key.
  const tightMaxRef = useRef({});
  const [fitJustify, setFitJustify] = useState(requestedJustify);
  const [splitImgMaxH, setSplitImgMaxH] = useState(null); // px cap so a side image conforms to the content column's height
  const [colsImageFit, setColsImageFit] = useState(null);
  // CR23: measured image-grid boxes (keyed by the run's first block index) and a
  // tick that re-renders when image aspect ratios arrive in IMAGE_ASPECT_CACHE.
  const [gridBoxes, setGridBoxes] = useState({});
  const [, setAspectTick] = useState(0);
  const [hoveredBlock, setHoveredBlock] = useState(null);
  // Editor tile drag reorder: { key, idxs, from, order, rects, snap } while a
  // drag runs (order[q] = position in idxs of the block shown in slot q).
  const [tileDrag, setTileDrag] = useState(null);
  const [hoverCell, setHoverCell] = useState(null);
  const tileDragRef = useRef(null);
  tileDragRef.current = tileDrag;
  const tileDragLatest = useRef(null);
  tileDragLatest.current = { slide, onEdit };
  const [itemHovered, setItemHovered] = useState(false); // an inner item's chrome is hovered → hide block toolbar
  const [editingLink, setEditingLink] = useState(null);
  const [editingBlockIdx, setEditingBlockIdx] = useState(null);
  const [blockPrompt, setBlockPrompt] = useState("");
  const [commentingBlockIdx, setCommentingBlockIdx] = useState(null);
  const [commentText, setCommentText] = useState("");
  // CR15: per-block "no room above" flags for the hover toolbar (bar) and its
  // popups (pop). A block flush with a clipping edge (full-bleed image, first
  // block under small padding) would have its outside-top chrome cut off, so
  // that chrome is drawn inside the block's top edge instead.
  const [chromeFlip, setChromeFlip] = useState({});
  const measureChromeRoom = (el, i) => {
    try {
      const r = el.getBoundingClientRect();
      const scale = el.offsetHeight > 0 ? r.height / el.offsetHeight : 1;
      // The slide surface top is an edge too: chrome drawn above it overlaps the
      // slide frame, or is cut off where the frame clips (fullscreen, fill modes).
      let clipTop = Math.max(0, outerRef.current ? outerRef.current.getBoundingClientRect().top : 0);
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
        const cs = getComputedStyle(p);
        if (cs.overflowY !== "visible" || cs.overflowX !== "visible") clipTop = Math.max(clipTop, p.getBoundingClientRect().top);
      }
      const s = scale || 1;
      const room = (r.top - clipTop) / s;
      const next = { bar: room < 8, pop: room < 35.5, shift: 0 }; // toolbar sits 8px above, popups 32-36px above
      // The editor overlay chrome (reviewed toggle, comment count, before/after
      // bar — marked data-editor-overlay in part-slidepanel.jsx) paints above the
      // slide. A toolbar under it cannot be clicked, so move the toolbar (and its
      // popups) left until it is clear of every overlay it would touch. The real
      // overlays sit outside the slide content; skip any match inside it (that is
      // deck content, which must not move the app's toolbar).
      const fx = el.closest("[data-testid='slide-fx-wrapper']");
      const overlays = fx && fx.parentElement ? Array.from(fx.parentElement.querySelectorAll("[data-editor-overlay]")).filter((o) => !o.closest("[data-vela-slide-content]")).map((o) => o.getBoundingClientRect()).filter((q) => q.width > 0) : [];
      if (overlays.length) {
        const n = 3 + (onBlockEdit ? 1 : 0) + (externalDispatch ? 1 : 0);
        const barW = n * 18 + (n - 1) * 3, edge = next.bar ? 6 : -8;
        const barTop = r.top + (next.bar ? 6 : -8) * s, barBottom = barTop + 18 * s;
        for (let pass = 0; pass <= overlays.length; pass++) {
          const barRight = r.right - (edge + next.shift) * s, barLeft = barRight - barW * s;
          const hit = overlays.find((q) => q.left < barRight + 2 && q.right > barLeft - 2 && q.top < barBottom + 2 && q.bottom > barTop - 2);
          if (!hit) break;
          next.shift = Math.max(next.shift + 1, Math.ceil((r.right - hit.left + 4) / s - edge));
        }
      }
      setChromeFlip((prev) => (prev[i]?.bar === next.bar && prev[i]?.pop === next.pop && prev[i]?.shift === next.shift) ? prev : { ...prev, [i]: next });
    } catch (_) {}
  };

  // Close popup when blockEditing finishes
  const prevEditing = useRef(blockEditing);
  useEffect(() => {
    if (prevEditing.current && !blockEditing) { setEditingBlockIdx(null); setBlockPrompt(""); }
    prevEditing.current = blockEditing;
  }, [blockEditing]);

  // Block indices run through blocks, then the cols L column, then R (see
  // renderColumnBlocks offsets). Map an index to the array that holds it, so an
  // edit to a column block (text, link, hide, delete, AI edit) changes L/R, not nothing.
  const blockSlot = (idx) => idx < blocks.length ? ["blocks", blocks, idx]
    : idx < blocks.length + colsL.length ? ["L", colsL, idx - blocks.length]
    : ["R", colsR, idx - blocks.length - colsL.length];

  const handleBlockChange = useCallback((blockIdx, blockPatch) => {
    if (!onEdit) return;
    const [key, arr, j] = blockSlot(blockIdx);
    onEdit({ [key]: arr.map((b, i) => i === j ? { ...b, ...blockPatch } : b) });
  }, [onEdit, blocks, colsL, colsR]);

  // Window listeners for a running tile drag: move = live reflow, up = one
  // onEdit({blocks}) (one undo step), Esc / cancel / blur = no change.
  const tileDragOn = tileDrag ? tileDrag.key : null;
  useEffect(() => {
    if (tileDragOn == null) return;
    const move = (e) => {
      const d = tileDragRef.current; if (!d) return;
      const t = d.rects.findIndex((r) => e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom);
      const cur = d.order.indexOf(d.from);
      if (t < 0 || t === cur) return;
      const order = d.order.slice(); order.splice(cur, 1); order.splice(t, 0, d.from);
      setTileDrag({ ...d, order });
    };
    const cancel = () => setTileDrag(null);
    const up = () => {
      const d = tileDragRef.current;
      setTileDrag(null);
      const { slide: s, onEdit: edit } = tileDragLatest.current || {};
      if (!d || !edit || !s || d.order.every((p, q) => p === q)) return;
      // Fail closed if the slide changed during the drag.
      const arr = s.blocks;
      if (arr !== d.snap || !Array.isArray(arr) || d.idxs.some((i) => !arr[i] || arr[i].type !== "image")) return;
      const next = arr.slice();
      d.idxs.forEach((slotIdx, q) => { next[slotIdx] = arr[d.idxs[d.order[q]]]; });
      edit({ blocks: next });
    };
    const key = (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); cancel(); } };
    const block = (e) => e.preventDefault();
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", cancel);
    window.addEventListener("blur", cancel);
    window.addEventListener("keydown", key, true);
    document.addEventListener("selectstart", block);
    document.addEventListener("dragstart", block);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      window.removeEventListener("blur", cancel);
      window.removeEventListener("keydown", key, true);
      document.removeEventListener("selectstart", block);
      document.removeEventListener("dragstart", block);
    };
  }, [tileDragOn]);

  const handleBlockRemove = useCallback((blockIdx) => {
    if (!onEdit) return;
    const [key, arr, j] = blockSlot(blockIdx);
    onEdit({ [key]: arr.filter((_, i) => i !== j) });
  }, [onEdit, blocks, colsL, colsR]);

  useLayoutEffect(() => {
    const SCALE_FLOOR = 0.35;
    const MIN_IMAGE_VISUAL_H = 24;
    const MIN_CONTAINED_VISUAL_H = 1;
    const EDGE_ALLOWANCE_VISUAL = 4;
    const generation = layoutGeneration;
    let cancelled = false, scheduledFrame = 0;
    const pendingReasons = new Set();
    const isCurrent = () => !cancelled && currentLayoutGeneration.current === generation;

    const applyGeometry = (inner, scale, shrink = 1) => {
      const k = scale * shrink;
      const scaled = k < 0.9995;
      // The shrunk column is narrower than the slide: translate centers it.
      inner.style.transform = scaled ? `${shrink < 0.9995 ? `translateX(${(1 - shrink) / 2 * scale * 100}%) ` : ""}scale(${k})` : "none";
      inner.style.width = scaled ? `${100 / scale}%` : "100%";
      inner.style.maxWidth = scaled ? `${100 / scale}%` : "100%";
      inner.style.height = scaled && (rowSplit || rowCols || narrow)
        ? `${100 / k}%`
        : (rowSplit || (rowCols && hasDirectColumnImage) ? "100%" : "auto");
      // Unscaled, the inner box fills the slide (the same flex:1 the render gives
      // it). Set it here too: a render still scaled from an earlier state has no
      // flex yet, and then a flex-sized image grid would measure at its floor.
      // (The shorthand resets flex-shrink, so it goes first.)
      inner.style.flex = scaled ? "" : "1";
      inner.style.flexShrink = scaled && (rowSplit || rowCols || narrow) ? "0" : "";
      void inner.offsetHeight;
    };

    const measure = () => {
      if (!isCurrent()) return;
      const inner = innerRef.current, outer = outerRef.current;
      if (!inner || !outer) return;
      const outerStyle = getComputedStyle(outer);
      const availH = outer.clientHeight
        - parseFloat(outerStyle.paddingTop)
        - parseFloat(outerStyle.paddingBottom);

      const columnPairs = [["left", colsL], ["right", colsR]];
      const resetColumnImages = () => {
        for (const [side, column] of columnPairs) {
          const columnEl = inner.querySelector(`[data-cols-side="${side}"]`);
          if (!columnEl) continue;
          for (let blockIndex = 0; blockIndex < column.length; blockIndex++) {
            const block = column[blockIndex];
            if (block?.type !== "image") continue;
            const child = columnEl.querySelector(`:scope > [data-column-block-index="${blockIndex}"]`);
            const img = child?.querySelector("img");
            if (img) img.style.maxHeight = block.maxHeight != null ? block.maxHeight : "100%";
          }
        }
      };

      const measureColumn = (side, column, scale) => {
        const columnEl = inner.querySelector(`[data-cols-side="${side}"]`);
        if (!columnEl) return null;
        const style = getComputedStyle(columnEl);
        const children = Array.from(columnEl.children);
        const gap = parseFloat(style.rowGap) || 0;
        const allowance = EDGE_ALLOWANCE_VISUAL / scale;
        const availableHeight = Math.max(0, columnEl.clientHeight
          - parseFloat(style.paddingTop)
          - parseFloat(style.paddingBottom)
          - allowance);
        const childByIndex = new Map(children
          .filter((child) => child.dataset.columnBlockIndex != null)
          .map((child) => [Number(child.dataset.columnBlockIndex), child]));
        const entries = [];
        const imageByChild = new Map();
        for (let blockIndex = 0; blockIndex < column.length; blockIndex++) {
          const block = column[blockIndex];
          if (block?.type !== "image") continue;
          const child = childByIndex.get(blockIndex);
          const img = child?.querySelector("img") || null;
          const measuredHeight = img ? img.getBoundingClientRect().height / scale : 0;
          const loaded = !!(img?.complete && img.naturalWidth > 0 && img.naturalHeight > 0);
          const pending = !!(img && !img.complete);
          const explicitZero = block.maxHeight === 0
            || (typeof block.maxHeight === "string" && /^0(?:\.0+)?(?:px|%)?$/.test(block.maxHeight.trim()));
          const needsCap = (loaded || pending) && !explicitZero;
          // An image that is still loading reserves one useful slot. A completed
          // 0x0 or failed image reserves none, but its block index stays present.
          const demand = measuredHeight > 0.01
            ? measuredHeight
            : (needsCap ? MIN_IMAGE_VISUAL_H / scale : 0);
          const entry = { blockIndex, child, img, demand, needsCap };
          entries.push(entry);
          if (child && img) imageByChild.set(child, entry);
        }
        const fixedHeight = children.reduce((sum, child) => {
          const entry = imageByChild.get(child);
          const childHeight = child.getBoundingClientRect().height / scale;
          const imageHeight = entry?.img ? entry.img.getBoundingClientRect().height / scale : 0;
          return sum + Math.max(0, childHeight - imageHeight);
        }, 0) + gap * Math.max(0, children.length - 1);
        const renderedEntries = entries.filter((entry) => entry.needsCap);
        const imageDemand = renderedEntries.reduce((sum, entry) => sum + entry.demand, 0);
        const minimumDemand = renderedEntries.reduce(
          (sum, entry) => sum + Math.min(entry.demand, MIN_IMAGE_VISUAL_H / scale), 0
        );
        const imageBudget = availableHeight - fixedHeight;
        return {
          side, column, columnEl, style, children, entries, fixedHeight, availableHeight, scale,
          imageBudget, fullDemand: fixedHeight + imageDemand,
          minimumDemand: fixedHeight + minimumDemand,
          canFitUseful: renderedEntries.length === 0 || imageBudget >= minimumDemand - fixedHeight - 0.5,
        };
      };

      const evaluateColumns = (scale) => {
        applyGeometry(inner, scale);
        resetColumnImages();
        void inner.offsetHeight;
        const models = columnPairs.map(([side, column]) => measureColumn(side, column, scale)).filter(Boolean);
        const innerOverflow = Math.max(0, inner.scrollHeight - inner.clientHeight);
        const feasible = innerOverflow <= EDGE_ALLOWANCE_VISUAL / scale
          && models.every((model) => model.minimumDemand <= model.availableHeight + 0.5);
        return { scale, models, innerOverflow, feasible };
      };

      const allocateCaps = (model, budget = model.imageBudget) => {
        const caps = new Array(model.column.length).fill(null);
        let remaining = Math.max(0, budget);
        let open = model.entries
          .filter((entry) => entry.needsCap)
          .map((entry) => ({
            ...entry,
            floor: Math.min(entry.demand, MIN_CONTAINED_VISUAL_H / model.scale),
          }));
        while (open.length) {
          const share = remaining / open.length;
          const satisfied = open.filter((entry) => entry.demand <= share);
          if (!satisfied.length) {
            // At the scale floor, fixed content can leave no image budget. Keep
            // every loaded image finite instead of restoring its uncapped 100%.
            open.forEach((entry) => {
              caps[entry.blockIndex] = Math.max(entry.floor, Math.min(entry.demand, share));
            });
            break;
          }
          satisfied.forEach((entry) => {
            caps[entry.blockIndex] = entry.demand;
            remaining -= entry.demand;
          });
          open = open.filter((entry) => entry.demand > share);
        }
        return caps;
      };

      const applyCaps = (model, caps) => {
        for (const entry of model.entries) {
          const cap = caps[entry.blockIndex];
          if (entry.img && Number.isFinite(cap)) entry.img.style.maxHeight = `${cap}px`;
        }
      };

      if (rowCols && hasDirectColumnImage) {
        const natural = evaluateColumns(1);
        const fullOverflow = Math.max(
          natural.innerOverflow,
          ...natural.models.map((model) => Math.max(0, model.fullDemand - (model.imageBudget + model.fixedHeight))),
          0,
        );
        const naturalScale = Math.max(SCALE_FLOOR, Math.min(1, availH / (availH + fullOverflow)));
        let finalScale = 1;
        if (!natural.feasible) {
          const floor = evaluateColumns(SCALE_FLOOR);
          if (!floor.feasible) {
            finalScale = SCALE_FLOOR;
          } else {
            let low = SCALE_FLOOR, high = 1;
            if (naturalScale > SCALE_FLOOR + 0.001) {
              const seeded = evaluateColumns(naturalScale);
              if (seeded.feasible) low = naturalScale; else high = naturalScale;
            }
            for (let pass = 0; pass < 6; pass++) {
              const probe = (low + high) / 2;
              if (evaluateColumns(probe).feasible) low = probe; else high = probe;
            }
            finalScale = low;
          }
        }

        let final = evaluateColumns(finalScale);
        const capsBySide = { left: new Array(colsL.length).fill(null), right: new Array(colsR.length).fill(null) };
        const budgetsBySide = {};
        for (const model of final.models) {
          budgetsBySide[model.side] = model.imageBudget;
          capsBySide[model.side] = allocateCaps(model, budgetsBySide[model.side]);
          applyCaps(model, capsBySide[model.side]);
        }
        void inner.offsetHeight;

        // The reserved allowance covers normal rounding. This one bounded
        // correction also checks centered and bottom-aligned content at both edges.
        for (let pass = 0; pass < 2; pass++) {
          let corrected = false;
          for (const model of final.models) {
            const caps = capsBySide[model.side];
            if (!caps.some((cap) => Number.isFinite(cap))) continue;
            const columnRect = model.columnEl.getBoundingClientRect();
            const visible = model.children
              .map((child) => child.getBoundingClientRect())
              .filter((rect) => rect.height > 0.25);
            if (!visible.length) continue;
            const topEdge = columnRect.top + parseFloat(model.style.paddingTop) * finalScale;
            const bottomEdge = columnRect.bottom - parseFloat(model.style.paddingBottom) * finalScale;
            const topOverflow = Math.max(0, topEdge - Math.min(...visible.map((rect) => rect.top)));
            const bottomOverflow = Math.max(0, Math.max(...visible.map((rect) => rect.bottom)) - bottomEdge);
            const overflow = topOverflow + bottomOverflow;
            if (overflow > 0.5) {
              corrected = true;
              budgetsBySide[model.side] = Math.max(
                0,
                budgetsBySide[model.side] - overflow / finalScale - 1 / finalScale
              );
              capsBySide[model.side] = allocateCaps(model, budgetsBySide[model.side]);
              applyCaps(model, capsBySide[model.side]);
            }
          }
          if (!corrected) break;
          void inner.offsetHeight;
        }
        void inner.offsetHeight;
        setColsImageFit({ generation, left: capsBySide.left, right: capsBySide.right });
        setSplitImgMaxH(null);
        setFitScale(finalScale);
        setFitJustify(finalScale < 0.9995 ? (explicitJustify || "flex-start") : requestedJustify);
        return;
      }

      setColsImageFit(null);
      // Narrow: a grid's tight height cap (render state) must not limit this
      // measurement, or a box could never grow again. Lift it, restore it below.
      const narrowGrids = narrow ? Array.from(inner.querySelectorAll("[data-image-grid-key]")) : [];
      narrowGrids.forEach((g) => { g.style.maxHeight = "100%"; });
      applyGeometry(inner, 1);
      // In a side-by-side layout the content column drives the scale. The image
      // cap is computed only after the reciprocal final height is active.
      const contentEl = rowSplit ? inner.querySelector("[data-split-content]") : null;
      const contentH = contentEl ? contentEl.scrollHeight : 0;
      // CR25: a stack with an image grid fills the slide exactly (the grid takes
      // the free height). Measure its layout boxes, not scrollHeight: a block's
      // entrance-animation offset would read as overflow and shrink the slide,
      // and a shrunk slide collapses the grid to its floor.
      const stackKids = rowSplit ? [] : Array.from(inner.children);
      // Narrow: the scaled column keeps a definite height (its image grids
      // flex in it), so its content height is the extent of its children.
      const stackH = () => narrow
        ? Math.max(0, ...stackKids.map((c) => c.offsetTop + c.offsetHeight)) - Math.min(...stackKids.map((c) => c.offsetTop), 0)
        : stackKids.some((c) => c.hasAttribute("data-image-grid-key"))
          ? Math.max(0, ...stackKids.map((c) => c.offsetTop + c.offsetHeight))
          : inner.scrollHeight;
      // Width the in-flow content needs, as a ratio of the column width.
      // Absolutely positioned chrome (link badges, toolbars) does not count.
      const flowOver = () => {
        const box = inner.getBoundingClientRect();
        if (!(box.width > 0)) return 1;
        let left = box.left, right = box.right;
        // Only a box past an edge needs the (costly) position check.
        const inFlow = (el) => {
          for (let p = el; p && p !== inner; p = p.parentElement) {
            const pos = getComputedStyle(p).position;
            if (pos === "absolute" || pos === "fixed") return false;
          }
          return true;
        };
        for (const c of inner.querySelectorAll("*")) {
          // An <svg> is one box: its shapes can lie outside the viewBox.
          if (c.ownerSVGElement) continue;
          const r = c.getBoundingClientRect();
          if (!(r.width > 0) || (r.right <= right + 0.5 && r.left >= left - 0.5) || !inFlow(c)) continue;
          // A centered block overflows on the two sides.
          right = Math.max(right, r.right); left = Math.min(left, r.left);
        }
        return (right - left) / box.width;
      };
      const ih = rowSplit ? contentH : stackH();
      let finalScale = ih > availH && ih > 0 ? Math.max(availH / ih, SCALE_FLOOR) : 1;
      let heightScale = 1; // narrow: the scale from the height search, before the width pass
      if (narrow && finalScale < 1) {
        // A scaled column is wider, so its text wraps less and it gets shorter
        // than availH / ih predicts. Search for the largest scale that fits.
        const fits = (sc) => { applyGeometry(inner, sc); return stackH() * sc <= availH + 0.5; };
        let low = finalScale, high = 1;
        for (let pass = 0; pass < 6 && high - low > 0.01; pass++) {
          const probe = (low + high) / 2;
          if (fits(probe)) low = probe; else high = probe;
        }
        finalScale = low;
      }
      if (narrow) {
        // A block wider than the column (a long word, a wide table) scales the
        // slide down until it fits the width.
        // If a pass does not reduce the excess, the content grows with the
        // column (a negative margin, a width above 100%): keep the scale from
        // before the loop, because a smaller slide gains nothing.
        heightScale = finalScale;
        const widthStart = finalScale;
        let lastOver = Infinity;
        for (let pass = 0; pass < 3; pass++) {
          applyGeometry(inner, finalScale);
          const over = flowOver();
          if (!(over > 1.004) || finalScale <= SCALE_FLOOR) break;
          if (over >= lastOver - 0.002) { finalScale = widthStart; break; }
          lastOver = over;
          finalScale = Math.max(SCALE_FLOOR, finalScale / over);
        }
      }
      // CR23: record each image grid's free box at the natural (unscaled) size.
      // The box is flex-driven (it does not depend on the grid's column count),
      // so it is a stable input for bestImageGridCols(). Narrow: the box at the
      // final scale, because the tight height cap is made from it.
      let finalShrink = 1;
      if (narrow) {
        applyGeometry(inner, finalScale);
        // Content that grows with the column width (a pinned image, a tall
        // diagram) can still be too tall. Shrink it as one piece, so a narrow
        // slide never runs off the canvas.
        let tall = stackH() * finalScale;
        if (tall > availH + 0.5 && finalScale < 1 && finalScale === heightScale) {
          // The wider column did not make it fit, so the content grows with the
          // width. A wider column then only makes the text smaller. Keep the
          // column at its real width if that gives the larger final size.
          applyGeometry(inner, 1);
          const tallAt1 = stackH();
          if (tallAt1 > 0 && availH / tallAt1 >= finalScale * availH / tall) { finalScale = 1; tall = tallAt1; }
          else applyGeometry(inner, finalScale);
        }
        // One floor for the two factors together (scale x shrink).
        if (tall > availH + 0.5) finalShrink = Math.min(1, Math.max(SCALE_FLOOR / finalScale, availH / tall));
        applyGeometry(inner, finalScale, finalShrink);
      }
      const boxes = {};
      inner.querySelectorAll("[data-image-grid-key]").forEach((g) => { boxes[g.getAttribute("data-image-grid-key")] = [g.clientWidth, g.clientHeight]; });
      setGridBoxes((prev) => JSON.stringify(prev) === JSON.stringify(boxes) ? prev : boxes);
      // The cap comes from the render's own numbers (tightMaxRef), not from a DOM attribute.
      narrowGrids.forEach((g) => { const t = tightMaxRef.current[g.getAttribute("data-image-grid-key")]; g.style.maxHeight = Number.isFinite(t) ? `${t}px` : "100%"; });
      applyGeometry(inner, finalScale, finalShrink);
      setFitShrink(finalShrink);
      let splitCap = null;
      if (rowSplit && contentEl) {
        const imageCol = inner.querySelector("[data-split-image]");
        const finalContentH = contentEl.scrollHeight;
        const finalImageH = Math.max(0, (imageCol?.clientHeight || 0) - (EDGE_ALLOWANCE_VISUAL * 2) / finalScale);
        if (finalContentH > 0 && finalImageH > 0) {
          splitCap = Math.min(finalImageH, Math.max(finalContentH, 140 / finalScale));
        }
      }
      setSplitImgMaxH(splitCap);
      setFitScale(finalScale);
      // Narrow: keep the (safe) centering when scaled. A width-driven scale
      // leaves free height, and safe alignment never clips an overflow.
      setFitJustify(finalScale < 0.9995 && !narrow ? (explicitJustify || "flex-start") : requestedJustify);
    };

    const scheduleMeasure = (reason) => {
      if (!isCurrent()) return;
      pendingReasons.add(reason);
      if (scheduledFrame) return;
      scheduledFrame = requestAnimationFrame(() => {
        scheduledFrame = 0;
        if (!isCurrent()) return;
        pendingReasons.clear();
        measure();
      });
    };

    measure();
    scheduleMeasure("mount");
    const imageNodes = Array.from(innerRef.current?.querySelectorAll("img") || []);
    const settledImages = new WeakSet();
    const handleImageSettled = (event) => {
      const img = event.currentTarget;
      if (settledImages.has(img)) return;
      settledImages.add(img);
      scheduleMeasure("image");
    };
    imageNodes.forEach((img) => {
      img.addEventListener("load", handleImageSettled);
      img.addEventListener("error", handleImageSettled);
    });
    if (document.fonts?.ready) {
      Promise.resolve(document.fonts.ready).then(
        () => scheduleMeasure("fonts"),
        () => scheduleMeasure("fonts")
      );
    }
    let lastOuterSize = `${outerRef.current?.clientWidth || 0}x${outerRef.current?.clientHeight || 0}`;
    const resizeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(() => {
      const nextSize = `${outerRef.current?.clientWidth || 0}x${outerRef.current?.clientHeight || 0}`;
      if (nextSize === lastOuterSize) return;
      lastOuterSize = nextSize;
      scheduleMeasure("resize");
    }) : null;
    if (resizeObserver && outerRef.current) resizeObserver.observe(outerRef.current);
    return () => {
      cancelled = true;
      if (scheduledFrame) cancelAnimationFrame(scheduledFrame);
      resizeObserver?.disconnect();
      imageNodes.forEach((img) => {
        img.removeEventListener("load", handleImageSettled);
        img.removeEventListener("error", handleImageSettled);
      });
    };
  }, [layoutGeneration, requestedJustify]);

  // CR23: learn the aspect ratio of each image once (cached by src), so a run of
  // images can pick the column count that shows them largest. The cache is
  // bounded, so it can evict the aspect of an image that is still on screen.
  // Check on every render (no deps) and measure a missing src again, so an
  // eviction never silently changes the grid of a slide on screen (HI3, the
  // same class as GridCellImage's natural-size re-measure). aspectLoadsRef
  // keeps one decode per src in flight.
  const aspectLoadsRef = useRef(new Set());
  const aspectLiveRef = useRef(true);
  useEffect(() => { aspectLiveRef.current = true; return () => { aspectLiveRef.current = false; }; }, []);
  useEffect(() => {
    const loads = aspectLoadsRef.current;
    const pending = new Set((narrow ? allBlocks : blocks).filter((b) => b && b.type === "image" && typeof b.src === "string" && b.src && !IMAGE_ASPECT_CACHE.has(b.src) && !loads.has(b.src)).map((b) => b.src));
    pending.forEach((src) => {
      loads.add(src);
      imageAspect(src).then((a) => { loads.delete(src); rememberImageAspect(src, a); if (aspectLiveRef.current) setAspectTick((t) => t + 1); });
    });
  });

  if (!blocks.length && !(slide.layout === "cols" && (Array.isArray(slide.L) || Array.isArray(slide.R)))) return null;

  // ━━━ Layout: split image blocks for side-by-side layouts ━━━━━━━━━━
  const activeColsImageFit = colsImageFit?.generation === layoutGeneration ? colsImageFit : null;

  const rawPad = typeof slide.padding === "number" ? `${slide.padding}px` : slide.padding || "36px 48px";
  const isSoloImage = blocks.length === 1 && blocks[0].type === "image";
  const padParts = String(rawPad).split(/\s+/).map((v) => Math.max(parseInt(v) || 24, 24));
  const narrowPadTop = narrowW > NARROW_PHONE_MAX_W ? NARROW_PAD_TOP_WIDE : NARROW_PAD_TOP;
  // Narrow: small side and top padding (the phone Present controls are in a bar
  // under the slide, so nothing floats over it); the bottom clears the footer.
  // (Narrow cols: one header image with column blocks under it is not a full-bleed solo slide.)
  const pad = isSoloImage && !(narrow && allBlocks.length > 1) ? "0px" : narrow
    ? `${narrowPadTop}px ${NARROW_PAD_X}px ${Math.max(44, Math.min(56, padParts[2] ?? padParts[0]))}px`
    : padParts.map((v) => v + "px").join(" ");

  // Render a single block with all editable chrome (hover, edit popup, link, etc.)
  // ── Per-block editor chrome: hover toolbar, AI/link/comment popups, badges ──
  const renderBlockItem = (b, i) => editable && onEdit ? (
    <div key={i} data-block-type={b.type} data-search-flash={flashBlock === i && !presenting ? "1" : undefined} style={{ position: "relative", ...(b.link ? { cursor: "pointer" } : {}), ...(b.hidden && !presenting ? { opacity: 0.4 } : {}) }}
      title={b.link ? linkPreview(b.link, b.text || b.value || b.title) : undefined}
      data-pdf-link={b.link || undefined}
      onClick={b.link ? (e) => { e.stopPropagation(); openExternalLink(b.link); } : undefined}
      onMouseEnter={(e) => { setHoveredBlock(i); measureChromeRoom(e.currentTarget, i); }} onMouseLeave={() => { setHoveredBlock(null); setItemHovered(false); }}>
      {b.hidden && !presenting && <div style={{ position: "absolute", top: -6, left: -6, zIndex: 11, fontSize: 9, fontFamily: FONT.mono, fontWeight: 700, background: st.accent, color: "#fff", borderRadius: 4, padding: "0 4px", lineHeight: "14px", pointerEvents: "none" }} title="Hidden in presentation">🙈 hidden</div>}
      {/* Editor search: brief outline on the matched block (SlidePanel flashBlock).
          Static code-authored style, absolute + pointer-events none: no layout
          change, no click or hover-toolbar block. Never in Present. The
          outline sits inside the block box: a column wrapper clips overflow. */}
      {flashBlock === i && !presenting && <div data-testid="search-flash" aria-hidden="true" style={{ position: "absolute", inset: 0, outline: "3px solid #f59e0b", outlineOffset: -3, borderRadius: 6, boxShadow: "0 0 12px rgba(245,158,11,0.45)", pointerEvents: "none", zIndex: 10 }} />}
      {editingBlockIdx === i && !presenting && <div style={{ position: "absolute", inset: -3, border: `2px solid ${st.accent}`, borderRadius: 6, pointerEvents: "none", zIndex: 10, boxShadow: `0 0 12px ${st.accent}40` }} />}
      {hoveredBlock === i && editingBlockIdx !== i && !presenting && <div style={{ position: "absolute", inset: -2, border: `1.5px dashed ${T.red}60`, borderRadius: 4, pointerEvents: "none", zIndex: 10 }} />}
      {hoveredBlock === i && !itemHovered && !presenting && <div data-testid="block-hover-toolbar" data-chrome-inside={chromeFlip[i]?.bar ? "true" : undefined} style={{ position: "absolute", ...(chromeFlip[i]?.bar ? { top: 6, right: 6 + (chromeFlip[i]?.shift || 0) } : { top: -8, right: -8 + (chromeFlip[i]?.shift || 0) }), display: "flex", gap: 3, zIndex: 11 }}>
        {onBlockEdit && <button onClick={(e) => { e.stopPropagation(); setEditingBlockIdx(editingBlockIdx === i ? null : i); setBlockPrompt(""); setEditingLink(null); }} style={{ width: 18, height: 18, borderRadius: "50%", background: editingBlockIdx === i ? st.accent : T.bgPanel, border: `1px solid ${editingBlockIdx === i ? st.accent : T.border}`, color: editingBlockIdx === i ? "#fff" : T.textDim, fontSize: 9, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", lineHeight: 1, padding: 0, boxShadow: "0 2px 6px rgba(0,0,0,0.4)" }} title="Edit this block with AI">🎯</button>}
        <button onClick={(e) => { e.stopPropagation(); setEditingLink(editingLink === i ? null : i); setEditingBlockIdx(null); setCommentingBlockIdx(null); }} style={{ width: 18, height: 18, borderRadius: "50%", background: b.link ? T.accent : T.bgPanel, border: `1px solid ${b.link ? T.accent : T.border}`, color: b.link ? "#fff" : T.textDim, fontSize: 9, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", lineHeight: 1, padding: 0, boxShadow: "0 2px 6px rgba(0,0,0,0.4)" }} title={b.link ? `Link: ${b.link}` : "Add link"}>🔗</button>
        {externalDispatch && <button onClick={(e) => { e.stopPropagation(); setCommentingBlockIdx(commentingBlockIdx === i ? null : i); setCommentText(""); setEditingBlockIdx(null); setEditingLink(null); }} style={{ width: 18, height: 18, borderRadius: "50%", background: commentingBlockIdx === i ? T.amber : T.bgPanel, border: `1px solid ${commentingBlockIdx === i ? T.amber : T.border}`, color: commentingBlockIdx === i ? "#fff" : T.textDim, fontSize: 9, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", lineHeight: 1, padding: 0, boxShadow: "0 2px 6px rgba(0,0,0,0.4)" }} title="Add comment">💬</button>}
        <button onClick={(e) => { e.stopPropagation(); handleBlockChange(i, { hidden: b.hidden ? undefined : true }); }} style={{ width: 18, height: 18, borderRadius: "50%", background: b.hidden ? st.accent : T.bgPanel, border: `1px solid ${b.hidden ? st.accent : T.border}`, color: b.hidden ? "#fff" : T.textDim, fontSize: 9, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", lineHeight: 1, padding: 0, boxShadow: "0 2px 6px rgba(0,0,0,0.4)" }} title={b.hidden ? "Hidden in presentation — click to show" : "Hide this element in presentation (stays in editor)"}>{b.hidden ? "🙈" : "👁"}</button>
        <button onClick={(e) => { e.stopPropagation(); handleBlockRemove(i); }} style={{ width: 18, height: 18, borderRadius: "50%", background: T.red, border: "none", color: "#fff", fontSize: 10, fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", lineHeight: 1, padding: 0, boxShadow: "0 2px 6px rgba(0,0,0,0.4)" }}>✕</button>
      </div>}
      {/* Block edit popup */}
      {editingBlockIdx === i && !presenting && <div data-testid="block-ai-popup" onClick={(e) => e.stopPropagation()} style={{ position: "absolute", top: (chromeFlip[i]?.pop ? (chromeFlip[i]?.bar ? 30 : 14) : -36), right: chromeFlip[i]?.shift || 0, zIndex: 12, display: "flex", gap: 4, alignItems: "center", background: "rgba(10,15,28,0.95)", border: `1px solid ${st.accent}50`, borderRadius: 8, padding: "4px 8px", boxShadow: `0 4px 16px rgba(0,0,0,0.6), 0 0 0 1px ${st.accent}20`, backdropFilter: "blur(12px)" }}>
        <span style={{ fontSize: 9, color: st.accent, flexShrink: 0 }}>🎯</span>
        <input autoFocus value={blockPrompt} onChange={(e) => setBlockPrompt(e.target.value)}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter" && blockPrompt.trim() && !blockEditing) { e.preventDefault(); onBlockEdit(i, blockPrompt.trim(), blockSlot(i)); } if (e.key === "Escape") { setEditingBlockIdx(null); setBlockPrompt(""); } }}
          disabled={blockEditing}
          placeholder="What to change..."
          style={{ width: 220, padding: "3px 6px", fontSize: 10, fontFamily: FONT.body, background: "rgba(255,255,255,0.06)", color: "#fff", border: `1px solid rgba(255,255,255,0.1)`, borderRadius: 4, outline: "none" }} />
        {blockEditing
          ? <span style={{ fontSize: 11, animation: "spin 1.5s linear infinite", display: "inline-block", flexShrink: 0 }}>✨</span>
          : <button onClick={() => { if (blockPrompt.trim()) onBlockEdit(i, blockPrompt.trim(), blockSlot(i)); }} disabled={!blockPrompt.trim()} style={{ padding: "2px 8px", fontSize: 9, fontFamily: FONT.mono, fontWeight: 700, background: blockPrompt.trim() ? st.accent : "rgba(255,255,255,0.1)", color: "#fff", border: "none", borderRadius: 4, cursor: blockPrompt.trim() ? "pointer" : "default", opacity: blockPrompt.trim() ? 1 : 0.4, flexShrink: 0 }}>Go</button>}
        <button onClick={() => { setEditingBlockIdx(null); setBlockPrompt(""); }} style={{ background: "none", border: "none", color: "rgba(255,255,255,0.4)", cursor: "pointer", fontSize: 10, padding: 0, flexShrink: 0 }}>✕</button>
      </div>}
      {editingLink === i && !presenting && <div data-testid="block-link-popup" onClick={(e) => e.stopPropagation()} style={{ position: "absolute", top: (chromeFlip[i]?.pop ? (chromeFlip[i]?.bar ? 30 : 14) : -32), right: chromeFlip[i]?.shift || 0, zIndex: 12, display: "flex", gap: 4, alignItems: "center", background: T.bgPanel, border: `1px solid ${T.border}`, borderRadius: 6, padding: "3px 6px", boxShadow: "0 4px 12px rgba(0,0,0,0.5)" }}>
        <span style={{ fontSize: 9, color: T.textDim }}>🔗</span>
        <input autoFocus defaultValue={b.link || ""} placeholder="https://..." onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") { handleBlockChange(i, { link: linkFromInput(e.target.value) }); setEditingLink(null); } if (e.key === "Escape") setEditingLink(null); }} onBlur={(e) => { handleBlockChange(i, { link: linkFromInput(e.target.value) }); setEditingLink(null); }} style={{ width: 200, padding: "2px 6px", fontSize: 10, fontFamily: FONT.mono, background: T.bg, color: T.text, border: `1px solid ${T.border}`, borderRadius: 4, outline: "none" }} />
        {b.link && <button onClick={() => { handleBlockChange(i, { link: undefined }); setEditingLink(null); }} style={{ background: "none", border: "none", color: T.red, fontSize: 10, cursor: "pointer", padding: 0 }}>✕</button>}
      </div>}
      {/* Block comment popup */}
      {commentingBlockIdx === i && !presenting && externalDispatch && <div data-testid="block-comment-popup" onClick={(e) => e.stopPropagation()} style={{ position: "absolute", top: (chromeFlip[i]?.pop ? (chromeFlip[i]?.bar ? 30 : 14) : -36), right: chromeFlip[i]?.shift || 0, zIndex: 12, display: "flex", gap: 4, alignItems: "center", background: "rgba(10,15,28,0.95)", border: `1px solid ${T.amber}50`, borderRadius: 8, padding: "4px 8px", boxShadow: `0 4px 16px rgba(0,0,0,0.6), 0 0 0 1px ${T.amber}20`, backdropFilter: "blur(12px)" }}>
        <span style={{ fontSize: 9, flexShrink: 0 }}>💬</span>
        <input autoFocus value={commentText} onChange={(e) => setCommentText(e.target.value)}
          onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter" && commentText.trim()) { e.preventDefault(); externalDispatch({ type: "ADD_COMMENT", itemId, slideIndex: index, text: commentText.trim(), blockIndex: i }); setCommentText(""); setCommentingBlockIdx(null); } if (e.key === "Escape") { setCommentingBlockIdx(null); setCommentText(""); } }}
          placeholder="Add a comment..."
          style={{ width: 220, padding: "3px 6px", fontSize: 10, fontFamily: FONT.body, background: "rgba(255,255,255,0.06)", color: "#fff", border: `1px solid rgba(255,255,255,0.1)`, borderRadius: 4, outline: "none" }} />
        <button onClick={() => { if (commentText.trim()) { externalDispatch({ type: "ADD_COMMENT", itemId, slideIndex: index, text: commentText.trim(), blockIndex: i }); setCommentText(""); setCommentingBlockIdx(null); } }} disabled={!commentText.trim()} style={{ padding: "2px 8px", fontSize: 9, fontFamily: FONT.mono, fontWeight: 700, background: commentText.trim() ? T.amber : "rgba(255,255,255,0.1)", color: "#fff", border: "none", borderRadius: 4, cursor: commentText.trim() ? "pointer" : "default", opacity: commentText.trim() ? 1 : 0.4, flexShrink: 0 }}>Add</button>
        <button onClick={() => { setCommentingBlockIdx(null); setCommentText(""); }} style={{ background: "none", border: "none", color: "rgba(255,255,255,0.4)", cursor: "pointer", fontSize: 10, padding: 0, flexShrink: 0 }}>✕</button>
      </div>}
      {/* Comment count badge (edit mode, not review) */}
      {!reviewMode && !presenting && hoveredBlock !== i && externalDispatch && (() => { const cc = slideComments.filter((c) => c.blockIndex === i && c.status === "open"); return cc.length > 0 ? <div style={{ position: "absolute", top: -2, left: -2, minWidth: 14, height: 14, borderRadius: 7, background: T.amber, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 7, fontFamily: FONT.mono, fontWeight: 700, color: "#fff", padding: "0 3px", zIndex: 5, boxShadow: "0 2px 4px rgba(0,0,0,0.3)" }} title={`${cc.length} comment${cc.length > 1 ? "s" : ""}`}>💬{cc.length > 1 ? cc.length : ""}</div> : null; })()}
      {b.link && hoveredBlock !== i && !presenting && <LinkBadge fallback={{ top: -2, right: -2 }} label={b.text || b.value || b.title} onClick={(e) => { e.stopPropagation(); openExternalLink(b.link); }} style={{ width: 14, height: 14, borderRadius: "50%", background: T.accent + "80", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 7, zIndex: 5, cursor: "pointer" }} title={b.link}>🔗</LinkBadge>}
      {b.link && presenting && <LinkBadge fallback={{ top: -2, right: -2 }} label={b.text || b.value || b.title} style={{ padding: "2px 5px", borderRadius: 4, background: T.accent, fontSize: 9, color: "#fff", zIndex: 12, pointerEvents: "none", opacity: hoveredBlock === i ? 1 : 0.3, transition: "opacity 0.2s", boxShadow: "0 2px 6px rgba(0,0,0,0.4)" }}>🔗</LinkBadge>}
      <RenderBlock block={b} staggerIdx={i + 1} slideTheme={st} editable={b.link ? false : editable} slideAlign={align} fontScale={fontScale} presenting={presenting}
        onChange={onEdit ? (patch) => handleBlockChange(i, patch) : undefined} />
    </div>
  ) : (
    <div key={i} data-block-type={b.type} title={b.link ? linkPreview(b.link, b.text || b.value || b.title) : undefined} data-pdf-link={b.link || undefined} onClick={b.link ? (e) => { e.stopPropagation(); openExternalLink(b.link); } : undefined} style={b.link ? { cursor: "pointer" } : undefined}>
      <RenderBlock block={b} staggerIdx={i + 1} slideTheme={st} editable={b.link ? false : editable} slideAlign={align} fontScale={fontScale} presenting={presenting}
        onChange={onEdit ? (patch) => handleBlockChange(i, patch) : undefined} />
    </div>
  );

  // Slide comments — always computed for badges, inline cards only in review mode
  const slideComments = slide?.comments ? slide.comments.filter(Boolean) : [];
  const renderInlineComments = (blockIdx) => {
    if (!reviewMode || !externalDispatch || slideComments.length === 0) return null;
    const matching = slideComments.filter((c) => c.blockIndex === blockIdx);
    if (matching.length === 0) return null;
    return matching.map((c) => <InlineCommentCard key={c.id} comment={c} itemId={itemId} slideIndex={index} dispatch={externalDispatch} />);
  };

  // Render a block followed by its inline comments
  const renderBlockWithComments = (b0, i) => {
    // Story / caption-chip flags go on top-level image blocks only, after
    // sanitization (renderer-private "_" keys). Without story and outside the
    // editor no flag is set, so the render is unchanged.
    let b = b0, jump = 0;
    if (b0 && b0.type === "image") {
      const sn = storyActive ? storyNumOf.get(i) : undefined;
      const nav = !!(sn && onStoryJump && b0.src && !b0.link);
      const chip = !!(editable && onEdit && !presenting && !presentSurface);
      if (sn || nav || chip) b = { ...b0, ...(sn ? { _storyN: sn } : {}), ...(nav ? { _storyNav: true } : {}), ...(chip ? { _captionChip: true } : {}) };
      if (nav) jump = sn;
    }
    let block = renderBlockItem(b, i);
    if (jump) {
      // A click on the tile image (not on its caption or editor chrome) jumps
      // to that story image. Capture phase, so ZoomWrap-style handlers below
      // never see it. Adds a handler only, no DOM attribute.
      block = React.cloneElement(block, { onClickCapture: (e) => {
        const t = e.target;
        if (!t || typeof t.closest !== "function" || !t.closest("[data-image-grid-media], img")) return;
        if (t.closest("button, [contenteditable='true'], [data-testid='caption-chip']")) return;
        e.stopPropagation(); e.preventDefault();
        onStoryJump(jump);
      } });
    }
    const comments = renderInlineComments(i);
    if (!comments) return [block];
    return [block, ...comments];
  };
  const renderColumnBlocks = (column, offset, caps) => {
    return column.flatMap((b, i) => {
      const cap = b?.type === "image" ? caps?.[i] : null;
      const fitted = Number.isFinite(cap) ? { ...b, maxHeight: cap, fit: "contain" } : b;
      const [block, ...comments] = renderBlockWithComments(fitted, i + offset);
      return [React.cloneElement(block, { "data-column-block-index": i }), ...comments];
    });
  };

  // Grid a run of >=2 adjacent image blocks (given by their block indices) into a
  // balanced CSS grid. Columns are count-driven via gridColsFor(n, region) unless
  // the author pins slide.imageCols. Each cell fills its track (objectFit:contain via
  // the image block's _gridCell flag). An incomplete last row is centered by giving
  // its first cell a leading column offset (grid is 2x-subdivided so cells span 2).
  const renderImageGrid = (idxs, region, alignWithinColumn = false) => {
    const runLen = idxs.length;
    // Belt-and-braces: ingress already clamps imageCols to an integer 1..6
    // (SLIDE_NUMERIC_BOUNDS), but this value drives a CSS grid track count, so
    // re-clamp at the sink for any slide object that reached here unsanitized.
    const gap = slide.gap || 12;
    const gridKey = String(idxs[0]);
    // Narrow cols: the columns are in the stack too, so one header image is not a solo slide.
    const soloGrid = isSoloImage && allBlocks.length === 1;
    const box = alignWithinColumn ? null : gridBoxes[gridKey];
    // CR23: the packing comes from imageGridPlan() — the same function the paste
    // layout chooser uses — so what paste predicts is what renders. Each cell is
    // placed absolutely from the plan (row height = its share hw, cell width = its
    // share f of the row width after gaps; a short row is centered). The cells
    // stay flat siblings keyed by block, so a new plan moves them, never remounts.
    // Editor tile drag: while a drag runs, slot q shows block idxs[order[q]], so
    // the plan reflows live. DOM order stays idxs (cells only move), so a drag
    // never re-inserts nodes. Without a drag, seq === idxs (render unchanged).
    const drag = tileDrag && tileDrag.key === gridKey && tileDrag.idxs.length === runLen && tileDrag.idxs.every((v, q) => v === idxs[q]) ? tileDrag : null;
    const seq = drag ? drag.order.map((p) => idxs[p]) : idxs;
    // The drop writes slide.blocks, so a run from a column (narrow) has no drag.
    const canReorder = !!(editable && onEdit && !presenting && !presentSurface && runLen >= 2 && !soloGrid && idxs.every((bi) => bi < blocks.length));
    // A story-active grid gives every cell one uniform caption row (_storyRow),
    // so tiles with and without a caption align. Other grids: no flag, unchanged.
    const storyRow = storyActive && runLen >= 2 && idxs.some((bi) => storyNumOf.has(bi));
    const maxW = seq.map((bi) => { const z = IMAGE_NATURAL_SIZE.get(allBlocks[bi].src); return z && z.w > 0 ? z.w * GRID_IMG_MAX_UPSCALE : 0; });
    const aspects = seq.map((bi) => IMAGE_ASPECT_CACHE.get(allBlocks[bi].src));
    const plan = imageGridPlan(aspects, box?.[0], box?.[1], gap, gridColsFor(runLen, region), slide.imageCols ? Math.min(6, Math.max(1, slide.imageCols | 0)) : 0, maxW, narrow);
    const rows = plan.rows.length;
    const gapsH = gap * (rows - 1);
    // Narrow: a row gets the height its images need at full cell width (plus a
    // caption line), and the grid is capped at the sum. So the grid hugs its
    // images, and the slide centers the stack instead of leaving bands of
    // free space inside the grid box.
    let rowW = plan.rows.map((r) => r.hw), tightH = null;
    if (narrow && box && plan.area > 0) {
      const need = plan.rows.map((row) => Math.max(1, ...row.cells.map((c) => {
        const cw = (box[0] - gap * row.gc) * c.f, bl = allBlocks[seq[c.i]];
        return Math.min(cw, maxW[c.i] > 0 ? maxW[c.i] : cw) / aspects[c.i] + (storyRow || (bl && bl.caption) ? 34 : 0);
      })));
      rowW = need;
      tightH = Math.ceil(need.reduce((t, v) => t + v, 0) + gapsH);
    }
    tightMaxRef.current[gridKey] = tightH;
    const hwSum = rowW.reduce((t, v) => t + v, 0) || 1;
    const len = (pct, px) => `calc(${pct * 100}% + ${px}px)`;
    const cellPos = [];
    let cumH = 0;
    plan.rows.forEach((row, r) => {
      const h = rowW[r] / hwSum, sumF = row.cells.reduce((t, c) => t + c.f, 0), rowGaps = gap * row.gc;
      let cumF = 0;
      // A short row also has fewer gaps than rowGaps reserves: split the unused
      // gaps (gc - (cells - 1)) evenly on both sides, so the row centers exactly.
      const spare = gap * (row.gc - (row.cells.length - 1)) / 2;
      row.cells.forEach((c, k) => {
        cellPos[c.i] = {
          top: len(cumH, gap * r - cumH * gapsH), height: len(h, -h * gapsH),
          left: len((1 - sumF) / 2 + cumF, gap * k + spare - rowGaps * ((1 - sumF) / 2 + cumF)), width: len(c.f, -c.f * rowGaps),
        };
        cumF += c.f;
      });
      cumH += h;
    });
    // CR25: a full-width run yields height to the other blocks (flex basis 0), but
    // it keeps a small floor so the fit measurement still reserves room for it
    // and it never collapses to nothing. The floor is one row, not one per plan
    // row: the plan is made for the box it gets, so a per-row floor fed back into
    // the box and made the text scale down instead of the images (HI2).
    // pasteLayoutArea uses the same floor.
    const minGridH = region === "full" ? 72 : 0;
    // Grid images are absolute-fill cells, so they have no intrinsic grid
    // height. Use one balanced 140px row per grid row only when the author
    // requests alignment. The default path still fills all available height.
    const gridHeight = alignWithinColumn ? Math.min(splitImgMaxH || rows * 140, rows * 140) : null;
    return (
      <div key={`__imgrid-${idxs[0]}`} data-testid="image-grid" data-image-grid={region} data-image-count={runLen} data-image-grid-key={gridKey} data-image-cols={plan.cols} data-image-rows={rows}
        style={{ position: "relative", flex: gridHeight == null ? "1 1 0" : "0 0 auto", height: gridHeight == null ? undefined : gridHeight, maxHeight: tightH != null ? tightH : "100%", minHeight: minGridH, minWidth: 0, width: "100%" }}>
        {idxs.map((bi, p) => {
          const k = drag ? drag.order.indexOf(p) : p;
          // A solo image fills the slide: keep its _solo flag, so it is not click-to-zoom.
          const rendered = renderBlockWithComments({ ...allBlocks[bi], _gridCell: true, ...(storyRow ? { _storyRow: true } : {}), ...(soloGrid ? { _solo: true } : {}), ...(soloGrid && allBlocks[bi].rounded == null ? { rounded: 0 } : {}) }, bi);
          const [blockEl, ...rest] = rendered;
          // Make the block wrapper fill its cell height so the image (height:100%)
          // and objectFit:contain letterbox uniformly across mixed aspect ratios.
          const filled = React.cloneElement(blockEl, {
            style: { ...(blockEl.props.style || {}), display: "flex", flexDirection: "column", flex: 1, minHeight: 0, minWidth: 0, width: "100%" },
          });
          return (
            <div key={`__imgcell-${bi}`} data-testid="image-grid-cell"
              onMouseEnter={canReorder ? () => setHoverCell(bi) : undefined} onMouseLeave={canReorder ? () => setHoverCell((h) => (h === bi ? null : h)) : undefined}
              style={{ position: "absolute", ...cellPos[k], display: "flex", flexDirection: "column", minWidth: 0, minHeight: 0, ...(drag ? { transition: "top 0.18s ease, left 0.18s ease, width 0.18s ease, height 0.18s ease" } : {}), ...(drag && drag.from === p ? { zIndex: 3, opacity: 0.8 } : {}) }}>
              {filled}{rest}
              {canReorder && (drag ? drag.from === p : hoverCell === bi) && <div data-no-pdf="" data-testid="tile-drag-handle" title="Drag to reorder"
                onPointerDown={(e) => {
                  if (e.button !== 0) return;
                  e.preventDefault(); e.stopPropagation();
                  const grid = e.currentTarget.closest('[data-testid="image-grid"]');
                  const cells = grid ? Array.from(grid.children).filter((c) => c.getAttribute("data-testid") === "image-grid-cell") : [];
                  if (cells.length !== runLen) return;
                  setTileDrag({ key: gridKey, idxs: idxs.slice(), from: p, order: idxs.map((_, q) => q), rects: cells.map((c) => c.getBoundingClientRect()), snap: slide.blocks });
                }}
                onClick={(e) => e.stopPropagation()} onMouseDown={(e) => e.stopPropagation()}
                style={{ position: "absolute", top: 6, left: "50%", transform: "translateX(-50%)", zIndex: 12, width: 24, height: 18, borderRadius: 4, background: "rgba(15,23,42,0.78)", color: "#e2e8f0", fontSize: 13, lineHeight: "18px", textAlign: "center", cursor: drag ? "grabbing" : "grab", touchAction: "none", userSelect: "none", boxShadow: "0 2px 6px rgba(0,0,0,0.35)" }}>⠿</div>}
            </div>
          );
        })}
      </div>
    );
  };

  // Walk the stacked blocks and replace each maximal run of >=2 adjacent image
  // blocks with a balanced image grid (full region). Single images render as before.
  // `list` holds block indices (default: every stacked block, in order). The
  // narrow layout passes the indices of a column or of one side of a split.
  const renderStackWithImageGrids = (list) => {
    const out = [];
    const ix = list || blocks.map((_, k) => k);
    let i = 0;
    while (i < ix.length) {
      if (allBlocks[ix[i]].type === "image") {
        let j = i;
        // A run stays inside one array (blocks, L or R) and has no index gap.
        while (j < ix.length && allBlocks[ix[j]].type === "image" && ix[j] === ix[i] + (j - i) && blockSlot(ix[j])[0] === blockSlot(ix[i])[0]) j++;
        // CR24/CR25: a lone stacked image also takes the grid path (unless the
        // author pinned its width), so it fills the free height below/above the
        // text and shrinks, instead of pushing the other blocks off the slide.
        // Narrow: also an image pinned to the column width, or it could not shrink.
        if (j - i >= 2 || allBlocks[ix[i]].maxWidth == null || (narrow && narrowMaxWidth(allBlocks[ix[i]].maxWidth) === "100%")) {
          out.push(renderImageGrid(ix.slice(i, j), "full"));
          i = j;
          continue;
        }
      }
      out.push(...renderBlockWithComments(allBlocks[ix[i]], ix[i]));
      i++;
    }
    return out;
  };

  // Build content: split layout or standard stacked layout
  const renderBlocks = () => {
    if (narrow && (isCols || isSplit)) {
      // One column: the header blocks, then the left and the right column; or
      // the content and the images of a split, images first for image-left.
      const idx = allBlocks.map((_, k) => k);
      if (isCols) return renderStackWithImageGrids(idx);
      const imgs = idx.filter((k) => blocks[k].type === "image"), rest = idx.filter((k) => blocks[k].type !== "image");
      return layout === "image-left"
        ? [...renderStackWithImageGrids(imgs), ...renderStackWithImageGrids(rest)]
        : [...renderStackWithImageGrids(rest), ...renderStackWithImageGrids(imgs)];
    }
    if (isCols) {
      const headerBlocks = blocks.flatMap((b, i) => renderBlockWithComments(b, i));
      // Balance fitting sides around media. If the generic side drives an
      // auto-fit, keep that side top-safe while the fitted media stays centered.
      const colsLJustify = explicitJustify || (hasMediaOnlyColumn && (fitScale >= 1 || colsLMediaOnly) ? "safe center" : "flex-start");
      const colsRJustify = explicitJustify || (hasMediaOnlyColumn && (fitScale >= 1 || colsRMediaOnly) ? "safe center" : "flex-start");
      const colsRow = (
        <div key="__cols-row" style={{ display: "flex", flexDirection: "row", gap: slide.splitGap || 32, flex: 1, minHeight: 0 }}>
          {/* Outer stays overflow:"visible" so a column-edge block's hover toolbar
              (which pokes -8/-10px above/right of the block) isn't clipped. The
              inner wrapper keeps the original vertical crop for tall content, but
              its clip box is nudged up+right by COL_TOOLBAR_PAD so that escape
              room lands inside it while its content area still lines up exactly
              where it used to (padding cancels the top/right position shift). */}
          <div key="__cols-L" style={{ flex: slide.contentFlex || 1, minWidth: 0, overflow: "visible" }}>
            <div data-cols-side="left" style={{ display: "flex", flexDirection: "column", justifyContent: colsLJustify, gap: slide.gap || 12, minWidth: 0, overflow: "hidden", position: "relative", top: -COL_TOOLBAR_PAD, width: `calc(100% + ${COL_TOOLBAR_PAD}px)`, height: `calc(100% + ${COL_TOOLBAR_PAD}px)`, padding: `${COL_TOOLBAR_PAD}px ${COL_TOOLBAR_PAD}px 0 0`, boxSizing: "border-box" }}>
              {renderColumnBlocks(colsL, blocks.length, activeColsImageFit?.left)}
            </div>
          </div>
          <div key="__cols-R" style={{ flex: slide.imageFlex || 1, minWidth: 0, overflow: "visible" }}>
            <div data-cols-side="right" style={{ display: "flex", flexDirection: "column", justifyContent: colsRJustify, gap: slide.gap || 12, minWidth: 0, overflow: "hidden", position: "relative", top: -COL_TOOLBAR_PAD, width: `calc(100% + ${COL_TOOLBAR_PAD}px)`, height: `calc(100% + ${COL_TOOLBAR_PAD}px)`, padding: `${COL_TOOLBAR_PAD}px ${COL_TOOLBAR_PAD}px 0 0`, boxSizing: "border-box" }}>
              {renderColumnBlocks(colsR, blocks.length + colsL.length, activeColsImageFit?.right)}
            </div>
          </div>
        </div>
      );
      return [...headerBlocks, colsRow];
    }
    if (isSplit) {
      const contentIdxs = [], imageIdxs = [];
      blocks.forEach((b, i) => { (b.type === "image" ? imageIdxs : contentIdxs).push(i); });
      // Fallback: if no images found, render as stack
      if (imageIdxs.length === 0) return blocks.flatMap((b, i) => renderBlockWithComments(b, i));
      const imageOnRight = layout === "image-right";
      // Safe alignment balances fitting content but falls back to the top when
      // it overflows. The media side stays centered unless the author sets an
      // explicit vertical alignment.
      const splitContentJustify = explicitJustify || "safe center";
      const splitImageJustify = explicitJustify || "center";
      // A full-height grid leaves no free space for justifyContent. Keep the
      // default fill behavior, but give an explicitly aligned grid a measured
      // height so top, center, and bottom produce distinct positions.
      const contentCol = <div key="__content" data-split-content style={{ flex: slide.contentFlex || 1, display: "flex", flexDirection: "column", justifyContent: splitContentJustify, gap: slide.gap || 12, minWidth: 0 }}>{contentIdxs.flatMap((i) => renderBlockWithComments(blocks[i], i))}</div>;
      // Apply the measured height cap to each image (unless the author pinned its
      // own maxHeight). A bare number becomes px on the <img>, so it caps the
      // image directly — independent of the wrapper/zoom chrome between here and it.
      // >=2 images beside content → grid them (half region) so they fill the column
      // balanced instead of stacking vertically. Single image keeps the height-capped
      // column so a lone side image conforms to the content column's height.
      const imageCol = imageIdxs.length >= 2
        ? <div key="__images" data-split-image style={{ flex: slide.imageFlex || 1, display: "flex", flexDirection: "column", justifyContent: splitImageJustify, minWidth: 0, height: "100%" }}>{renderImageGrid(imageIdxs, "half", !!explicitJustify)}</div>
        : <div key="__images" data-split-image style={{ flex: slide.imageFlex || 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: splitImageJustify, gap: slide.gap || 12, minWidth: 0, height: "100%" }}>{imageIdxs.flatMap((i) => renderBlockWithComments(splitImgMaxH != null && blocks[i].maxHeight == null ? { ...blocks[i], maxHeight: splitImgMaxH } : blocks[i], i))}</div>;
      return imageOnRight ? [contentCol, imageCol] : [imageCol, contentCol];
    }
    // CR24: a solo image goes through the one-image grid path (absolute fill of a
    // flex-sized cell), or it keeps its natural height and a wide image sits at
    // the top of an otherwise empty slide. It stays full-bleed (pad 0, square).
    if (isSoloImage && blocks[0].maxWidth == null) return [renderImageGrid([0], "full")];
    if (isSoloImage) return renderBlockWithComments({ ...blocks[0], _solo: true }, 0);
    return renderStackWithImageGrids();
  };

  const fitK = fitScale * fitShrink;
  return (
    <SlideErrorBoundary>
      <div ref={outerRef} data-vela-slide-content="" data-vela-narrow={narrow ? "" : undefined} style={{ height: "100%", padding: pad, position: "relative", overflow: "visible", boxSizing: "border-box", display: "flex", flexDirection: "column", ...bgStyle }}>
        <div ref={innerRef} style={{ position: "relative", zIndex: 2, display: "flex", flexDirection: rowSplit ? "row" : "column", justifyContent: rowSplit ? "stretch" : fitJustify, alignItems: rowSplit ? "stretch" : (align === "center" ? "center" : "stretch"), textAlign: align, gap: rowSplit ? (slide.splitGap || 32) : (slide.gap || 12), transform: fitK < 1 ? `${fitShrink < 1 ? `translateX(${(1 - fitShrink) / 2 * fitScale * 100}%) ` : ""}scale(${fitK})` : "none", transformOrigin: "top left", width: fitK < 1 ? `${100 / fitScale}%` : "100%", height: fitK < 1 ? `${100 / fitK}%` : "100%", maxWidth: fitK < 1 ? `${100 / fitScale}%` : "100%", flex: fitK < 1 ? undefined : 1, flexShrink: fitK < 1 && (rowSplit || rowCols || narrow) ? 0 : undefined, boxSizing: "border-box", ...(storyZoomed ? { visibility: "hidden" } : {}) }}>
          <ItemHoverContext.Provider value={setItemHovered}>
            <SlideNarrowContext.Provider value={narrow ? Math.max(240, narrowW - 2 * NARROW_PAD_X) : 0}>
              <SlideFontContext.Provider value={sth.fonts}>{renderBlocks()}</SlideFontContext.Provider>
            </SlideNarrowContext.Provider>
          </ItemHoverContext.Provider>
        </div>
        {storyActive && story && <StoryZoomLayer key={story.key} items={storyList} story={story} animate={!!storyAnimate} onJump={onStoryJump} onZoomOut={onStoryZoomOut} hostRef={outerRef} pad={narrow ? `${narrowPadTop}px 6px 44px` : pad} narrow={narrow} accent={cssColor(st.accent) || T.accent} />}
        {/* Slide-level comments (no blockIndex) — top-right */}
        {reviewMode && externalDispatch && (() => {
          const unanchored = slideComments.filter((c) => c.blockIndex == null);
          if (unanchored.length === 0) return null;
          return <div style={{ position: "absolute", top: 8, right: 8, zIndex: 5, display: "flex", flexDirection: "column", gap: 2, maxWidth: "45%" }}>
            {unanchored.map((c) => <InlineCommentCard key={c.id} comment={c} itemId={itemId} slideIndex={index} dispatch={externalDispatch} />)}
          </div>;
        })()}
        {branding?.enabled
          ? <BrandingOverlay branding={branding} index={index} total={total} displayIndex={displayIndex} displayTotal={displayTotal} hideSlideNumber={hideSlideNumber} slideBg={slide.bg || (slide.bgGradient ? undefined : tk.bg)} />
          : hideSlideNumber ? null : (() => { const di = displayIndex != null ? displayIndex : index; const dt = displayTotal != null ? displayTotal : total; return <div data-no-pdf="" style={{ position: "absolute", bottom: 16, right: 16, fontFamily: FONT.mono, fontSize: 11, fontWeight: 600, letterSpacing: "0.04em", color: "#e2e8f0", background: "rgba(0,0,0,0.4)", padding: "3px 9px", borderRadius: 20, opacity: 0.85 }}>{String(di + 1).padStart(2, "0")} / {String(dt).padStart(2, "0")}</div>; })()
        }
      </div>
    </SlideErrorBoundary>
  );
}
