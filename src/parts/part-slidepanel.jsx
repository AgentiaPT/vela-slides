// © 2025-present Rui Quintino. Vela Slides — licensed under ELv2. See LICENSE.
// ━━━ Slide Panel — editor slide view, fullscreen/presenter nav, per-slide AI actions ━━━
// CR13: the one editor | presenter | gallery switch. The top bar (App), the
// gallery header and the fullscreen top-right controls all render this with
// SlidePanel's viewMode/setView, so the view state has one source of truth.
// Glyphs are emoji-presentation (U+FE0F where the code point needs it): a
// text-presentation glyph draws monochrome in the inherited colour and can
// vanish on a dark chip (CR10). Editor uses the memo glyph, not a pen: the
// dark-blue pen emoji is unreadable on the accent-filled active segment.
const VIEW_SWITCH_SEGMENTS = [["editor", "\u{1F4DD}", "Editor"], ["presenter", "\u{1F5A5}\uFE0F", "Presenter"], ["gallery", "\u{1F5C2}\uFE0F", "Gallery"]];
// Compact segments keep their label in the DOM at zero width (the top bar
// measures it to decide when full labels fit); a full segment is 2px wider on
// each side. VIEW_SWITCH_LABEL_EXTRA is that padding growth for the whole switch.
const VIEW_SWITCH_PAD = { compact: 7, full: 9 };
const VIEW_SWITCH_LABEL_EXTRA = VIEW_SWITCH_SEGMENTS.length * 2 * (VIEW_SWITCH_PAD.full - VIEW_SWITCH_PAD.compact);
function ViewSwitch({ mode, onSet, disabled, compact, onDark, testid = "view-switch", style }) {
  const idle = onDark ? "#fff" : T.textDim;
  return <div data-testid={testid} role="group" aria-label="View" onClick={(e) => e.stopPropagation()} style={{ display: "flex", alignItems: "center", border: `1px solid ${onDark ? "rgba(255,255,255,0.3)" : T.border}`, borderRadius: 6, overflow: "hidden", flexShrink: 0, background: onDark ? "rgba(0,0,0,0.55)" : undefined, ...style }}>
    {VIEW_SWITCH_SEGMENTS.map(([m, icon, label]) => {
      const on = mode === m;
      return <button key={m} data-testid={`${testid}-${m}`} onClick={() => onSet?.(m)} disabled={disabled} title={label} aria-label={label} aria-pressed={on}
        style={{ display: "flex", alignItems: "center", gap: 4, padding: `4px ${compact ? VIEW_SWITCH_PAD.compact : VIEW_SWITCH_PAD.full}px`, background: on ? T.accent : "transparent", color: on ? "#fff" : idle, border: "none", cursor: disabled ? "default" : "pointer", opacity: disabled ? 0.4 : 1, fontFamily: FONT.mono, fontSize: 12, fontWeight: 700, whiteSpace: "nowrap" }}>
        <span aria-hidden="true" style={{ fontSize: onDark ? 15 : undefined }}>{icon}</span>{compact ? <span data-vs-label="" aria-hidden="true" style={{ display: "inline-block", width: 0, overflow: "hidden", marginLeft: -4, verticalAlign: "top" }}>{label}</span> : <span>{label}</span>}
      </button>;
    })}
  </div>;
}

// True when a drag carries only image files (any image/* type, an SVG too).
// Such a drag is an image drop, never a deck load. Only IMAGE_DROP_MIME types
// are added: imageDropFiles() counts the others as not added.
// Reads item kind/type only (a file name is not exposed during a drag).
function dragHasOnlyImageFiles(dt) {
  if (!dt || !dt.types || !Array.prototype.includes.call(dt.types, "Files")) return false;
  const items = dt.items ? Array.prototype.slice.call(dt.items) : [];
  return items.length > 0 && items.every((it) => !!it && it.kind === "file" && typeof it.type === "string" && it.type.startsWith("image/"));
}

// Slide toolbar auto-compact: the toolbar stays on one row. When the buttons do
// not fit, the rightmost labels are hidden (icon only) one by one until the row
// fits. Measures once with all labels shown (per `key`), then recomputes from the
// cached widths on resize, so it cannot oscillate. Returns the hidden-label count;
// labels + 1 means icon-only fits only with compact padding; labels + 2 means even
// that does not fit (e.g. a phone): the row wraps as before.
// Compact step (all labels hidden, the row still does not fit): icon buttons use
// this horizontal padding and the row this gap, before the row wraps.
const TB_COMPACT_PAD_X = 6, TB_COMPACT_GAP = 1;
function useToolbarCompact(ref, key) {
  const [hide, setHide] = useState(0);
  const m = useRef(null);
  const stale = useRef(null);
  const fit = useCallback(() => {
    const el = ref.current, c = m.current;
    if (!el || !c) return;
    const cs = getComputedStyle(el);
    let over = c.full - (el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)), n = 0;
    while (over > 0.5 && n < c.labels.length) { over -= c.labels[c.labels.length - 1 - n]; n++; }
    if (over > 0.5) { n++; if (over - c.compact > 0.5) n++; } // labels + 1: compact icons; labels + 2: wrap
    c.n = n;
    setHide(n);
  }, [ref]);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !el.children.length) { m.current = null; return; }
    const c = m.current;
    // Cached widths went stale (the committed row overflows): measure again, once per measurement.
    if (c && c.key === key && c.n === hide && hide <= c.labels.length + 1 && !c.retried && el.scrollWidth > el.clientWidth + 0.5) { m.current = null; stale.current = key; }
    if (!m.current || m.current.key !== key) {
      if (hide !== 0) { m.current = null; setHide(0); return; } // show all labels first, then measure
      const first = el.children[0].getBoundingClientRect(), last = el.children[el.children.length - 1].getBoundingClientRect();
      const gap = parseFloat(getComputedStyle(el).columnGap) || 0;
      const compact = Array.from(el.children).reduce((s, ch) => { if (ch.tagName !== "BUTTON") return s; const bs = getComputedStyle(ch); return s + parseFloat(bs.paddingLeft) + parseFloat(bs.paddingRight) - 2 * TB_COMPACT_PAD_X; }, 0) + (el.children.length - 1) * (gap - TB_COMPACT_GAP); // width the compact step saves
      m.current = { key, full: last.right - first.left, compact, retried: stale.current === key, labels: Array.from(el.querySelectorAll("button > span"), (sp) => sp.getBoundingClientRect().width + (parseFloat(getComputedStyle(sp.parentElement).columnGap) || 0)) }; // label width + icon gap
      stale.current = null;
    }
    fit();
  }, [ref, key, hide, fit]);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => fit());
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref, key, fit]);
  return hide;
}

// Present edge bar (v13.80): the T-key hide choice. Memory only, for the page
// session; module-level so it survives SlidePanel remounts. Never stored.
const VELA_SESSION_BAR = { hidden: false };
// Present clock chip (v13.80): the C-key show choice, kept on this device only
// (not in the deck). Stored as "1" or absent; a read compares with "1" only.
const VELA_PRESENT_CLOCK_KEY = "vela-present-clock";
// Clock chip bottom offset (CSS) in Present. `branding` is the sanitized
// branding state, or null when the slide shows no branding. Only booleans and
// clamped numbers come from it: no branding string reaches the style.
// Fill mode: slide scale s <= max(vw/960, vh/540) (computeFillDims: the zoom is
// never above the height ratio), so K virtual px are at most
// max(K/960 vw, K/540 vh) on screen. Branding on: clear the 28 px footer strip.
// Logo at the bottom left (same position test as BrandingOverlay): clear the
// logo box too (bottom 36 + height, then 8 px). Height as BrandingOverlay
// draws it (logoSize || 56), capped at the 120 px limit of the import sanitizer.
function presentClockBottom(branding) {
  if (!branding?.enabled) return 24;
  const pos = typeof branding.logoPosition === "string" && branding.logoPosition ? branding.logoPosition : "top-left";
  const logoBottomLeft = !!branding.logo && !pos.startsWith("top") && pos.endsWith("left");
  const h = Number.isFinite(branding.logoSize) && branding.logoSize > 0 ? Math.min(branding.logoSize, 120) : 56;
  const k = logoBottomLeft ? 36 + h + 8 : 28;
  return `calc(max(${(k * 100 / VIRTUAL_W).toFixed(4)}vw, ${(k * 100 / VIRTUAL_H).toFixed(4)}vh) + 10px)`;
}

// Present detour bar (v13.84): bottom-left pill after a Present TOC jump.
// `title` is a deck value: render it only as a React text node.
function DetourBar({ title, hints, bottom, onBack, onKeep }) {
  const [hot, setHot] = useState(false);
  const keepFocus = (e) => e.preventDefault(); // a click leaves keyboard focus on the slide
  const chip = { fontFamily: FONT.mono, fontSize: 12, color: "rgba(255,255,255,0.45)", border: "1px solid rgba(255,255,255,0.2)", borderRadius: 4, padding: "0 5px", flex: "none" };
  const btn = { all: "unset", cursor: "pointer", display: "flex", alignItems: "center", gap: 8, fontFamily: FONT.display, fontSize: 14, minWidth: 0 };
  return (
    <div data-testid="detour-bar" role="group" aria-label="Return to slide" onMouseEnter={() => setHot(true)} onMouseLeave={() => setHot(false)} onFocus={() => setHot(true)} onBlur={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setHot(false); }}
      style={{ position: "absolute", bottom, left: 20, zIndex: 22, display: "flex", alignItems: "center", gap: 8, padding: "6px 8px", borderRadius: 8, background: "rgba(0,0,0,0.78)", backdropFilter: "blur(8px)", border: `1px solid ${T.accent}30`, opacity: hot ? 1 : 0.7, transition: "opacity 0.15s", maxWidth: "calc(100% - 40px)", boxSizing: "border-box" }}>
      <button type="button" data-testid="detour-back" title={title ? `Back to ${title}` : "Back"} onMouseDown={keepFocus} onClick={(e) => { e.stopPropagation(); onBack(); }} style={{ ...btn, color: "#fff", fontWeight: 600 }}>
        <span style={{ maxWidth: "38ch", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>← Back to ‘{title}’</span>
        {hints && <span style={chip}>B</span>}
      </button>
      <span aria-hidden="true" style={{ width: 1, height: 16, background: "rgba(255,255,255,0.2)", flex: "none" }} />
      <button type="button" data-testid="detour-keep" onMouseDown={keepFocus} onClick={(e) => { e.stopPropagation(); onKeep(); }} style={{ ...btn, color: T.accent, fontWeight: 700, whiteSpace: "nowrap", flex: "none" }}>
        Keep here{hints && <span style={chip}>K</span>}
      </button>
    </div>
  );
}

// Present / Presenter AI Edit box (v13.85): the editor Quick Edit fields
// (prompt, pasted image, Apply, close) for runQuickEdit. `prompt` is user
// text: it goes only to the textarea value, never to an HTML sink. The
// textarea keeps its keys (stopPropagation), so no Present key acts while
// you type. Enter applies, Shift+Enter adds a line, Esc closes the box only.
function AiEditBox({ testid, boxRef, prompt, image, running, onPrompt, onImage, onClearImage, onApply, onClose, style }) {
  const taRef = useRef(null);
  // The textarea grows from 1 to 4 lines (24 px each), then scrolls.
  useLayoutEffect(() => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 96)}px`;
  }, [prompt, running]);
  const onPaste = (e) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (!item.type.startsWith("image/")) continue;
      e.preventDefault(); e.stopPropagation();
      const reader = new FileReader();
      reader.onload = () => onImage({ base64: reader.result.split(",")[1], preview: reader.result });
      reader.readAsDataURL(item.getAsFile());
      break;
    }
  };
  const dim = { fontFamily: FONT.mono, fontSize: 12, color: "rgba(255,255,255,0.45)" };
  const ok = !!prompt.trim();
  return (
    <div ref={boxRef} data-testid={testid} role="group" aria-label="AI edit slide" onClick={(e) => e.stopPropagation()}
      style={{ boxSizing: "border-box", display: "flex", alignItems: running ? "center" : "flex-start", gap: 10, padding: "10px 12px", borderRadius: 10, background: "rgba(0,0,0,0.78)", backdropFilter: "blur(8px)", border: `1px solid ${T.accent}30`, color: "#fff", fontFamily: FONT.display, ...style }}>
      {running ? <>
        <span aria-hidden="true" style={{ display: "inline-block", fontSize: 16, animation: "spin 1.5s linear infinite" }}>✨</span>
        <span data-testid={`${testid}-running`} role="status" style={{ fontFamily: FONT.mono, fontSize: 13, color: T.accent }}>Editing slide…</span>
      </> : <>
        <span aria-hidden="true" style={{ fontSize: 16, lineHeight: "24px" }}>✨</span>
        <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
          <textarea ref={taRef} data-testid={`${testid}-input`} autoFocus rows={1} value={prompt} aria-label="Describe the change to this slide" placeholder="Describe the change to this slide… (paste image)"
            onChange={(e) => onPrompt(e.target.value)} onPaste={onPaste}
            onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); if (ok) onApply(); } else if (e.key === "Escape") { e.preventDefault(); onClose(); } }}
            style={{ width: "100%", boxSizing: "border-box", resize: "none", padding: 0, margin: 0, background: "transparent", border: "none", outline: "none", color: "#fff", fontFamily: FONT.body, fontSize: 16, lineHeight: "24px", overflowY: "auto" }} />
          {image && <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
            <img src={image.preview} alt="Pasted reference" style={{ height: 28, borderRadius: 4, objectFit: "cover" }} />
            <button type="button" aria-label="Remove image" onClick={onClearImage} style={{ all: "unset", cursor: "pointer", ...dim, fontSize: 13 }}>✕</button>
          </div>}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flex: "none" }}>
          <button type="button" data-testid={`${testid}-apply`} onClick={onApply} disabled={!ok} style={{ background: T.accent, color: "#fff", border: "none", borderRadius: 6, padding: "6px 14px", fontFamily: FONT.display, fontSize: 14, fontWeight: 700, cursor: ok ? "pointer" : "default", opacity: ok ? 1 : 0.5 }}>✨ Apply</button>
          <span aria-hidden="true" style={dim}>Esc</span>
          <button type="button" data-testid={`${testid}-close`} aria-label="Close AI edit" title="Close (Esc)" onClick={onClose} style={{ all: "unset", cursor: "pointer", ...dim, fontSize: 14, padding: "0 2px" }}>✕</button>
        </div>
      </>}
    </div>
  );
}

function SlidePanel({ state, concept, slideIndex, fullscreen, dispatch, lanes, branding, guidelines, isMobile, fontScale, actionsRef, onRibbonUpdate, canvasHidden }) {
  // The editor search result grid hides this panel (it stays mounted). A hidden canvas must not take slide keys.
  const canvasHiddenRef = useRef(false);
  const presentGridKeyRef = useRef(null); // set by PresenterTOC while its result grid hides the slide
  canvasHiddenRef.current = !!canvasHidden;
  const deckEpochRef = useRef(state._deckEpoch);
  deckEpochRef.current = state._deckEpoch;
  const slides = concept.slides || [];
  const slidesRef = useRef(slides);
  slidesRef.current = slides;
  // Image paste: the view the paste sees now, the queue that keeps pastes in
  // order, and a stand-in target per empty module (see handlePaste).
  const pasteLiveRef = useRef(null);
  pasteLiveRef.current = { moduleId: concept.id, index: slideIndex };
  const pasteQueueRef = useRef(Promise.resolve());
  const emptyPasteKeyRef = useRef(new Map());
  // A queued paste reads the live lanes through lanesRef, which stops updating
  // when this panel unmounts: drop the paste then, never write from a stale list.
  const pasteMountedRef = useRef(true);
  useEffect(() => { pasteMountedRef.current = true; return () => { pasteMountedRef.current = false; }; }, []);
  const aiOk = useAIAvailable();

  // Virtual title card for presentation mode
  const presOffset = fullscreen && concept.presentCard ? 1 : 0;
  const titleCard = useMemo(() => {
    if (!concept.presentCard) return null;
    const lane = (lanes || []).find((l) => l.items.some((i) => i.id === concept.id));
    return buildTitleCardSlide(concept, lane, branding);
  }, [concept.presentCard, concept.id, concept.title, concept.slides, lanes, branding]);
  const presSlides = useMemo(() => fullscreen && titleCard ? [titleCard, ...slides] : slides, [fullscreen, titleCard, slides]);

  // ── Story mode: present a slide's images one by one ──
  // Only in Present (never the editor, never student mode) and only on a slide
  // with story:true and >= 2 images. Every other slide gets story undefined, so
  // its render and navigation stay exactly as before. State is { k, zoomed }
  // (see storyNext/storyPrev), stored with the key of the slide it belongs to.
  const storySlide = presSlides[slideIndex];
  const storyList = useMemo(() => storyImageList(storySlide, true), [storySlide]);
  const storyN = storyList.length;
  const storyOn = fullscreen && state?.veraMode !== "student" && storyIsActive(storySlide, storyList);
  // Slide identity for the story key, so a different slide at the same
  // position (reorder, insert, delete) starts fresh. An edit makes a new object
  // for the same slide: a new object takes the id of the object it replaced at
  // that index (that object left the list). Undo/redo bring back an object that
  // already has the id. Objects that only moved keep their own id.
  const storyIdsRef = useRef({ ids: new WeakMap(), next: 1, prev: [], concept: null });
  const storySlideId = useMemo(() => {
    const r = storyIdsRef.current, cur = presSlides || [];
    // Inherit ids only within one module: a module switch is not an edit.
    if (r.concept !== concept.id) { r.prev = []; r.concept = concept.id; }
    const inList = new Set(cur);
    cur.forEach((s, i) => {
      if (!s || typeof s !== "object" || r.ids.has(s)) return;
      const old = r.prev[i];
      r.ids.set(s, old && !inList.has(old) && r.ids.has(old) ? r.ids.get(old) : r.next++);
    });
    r.prev = cur;
    return (storySlide && typeof storySlide === "object" && r.ids.get(storySlide)) || 0;
  }, [presSlides, storySlide, concept.id]);
  const storyKey = `${state._deckEpoch}|${concept.id}|${slideIndex}|${storySlideId}|${fullscreen ? 1 : 0}`;
  // -1 only while a back step (arrow, wheel, swipe) is about to land: a story
  // slide reached that way opens on its last image. Every other entry is forward.
  const storyEnterDirRef = useRef(1);
  // A back step with the Overview open still enters the next slide forward.
  const storyEnterBack = () => { storyEnterDirRef.current = showGalleryRef.current ? 1 : -1; };
  const storyLiveRef = useRef(null); // latest state, also before React re-renders
  const [storyRaw, setStoryRaw] = useState(null);
  if (storyOn && !(storyRaw && storyRaw.key === storyKey)) {
    // New slide: set the entry state during render, so the first painted frame
    // of the slide already has it (no flash of the previous slide's state).
    const entry = { key: storyKey, ...storyEntry(storyEnterDirRef.current < 0 ? -1 : 1, storyN) };
    storyLiveRef.current = entry;
    setStoryRaw(entry);
  } else if (!storyOn && storyRaw) {
    // Left the story slide (or Present): forget its state, so a later visit
    // with the same key (Present entered again) starts from its entry state.
    storyLiveRef.current = null;
    setStoryRaw(null);
  }
  useEffect(() => { storyEnterDirRef.current = 1; }, [storyKey]);
  const storyCur = storyOn && storyRaw && storyRaw.key === storyKey ? storyRaw : null;
  const story = useMemo(() => storyCur ? { k: Math.min(storyCur.k, storyN), zoomed: storyCur.zoomed, key: storyCur.key } : undefined, [storyCur, storyN]);
  const storyLive = () => {
    const s = storyLiveRef.current;
    return storyOn && s && s.key === storyKey ? { k: Math.min(s.k, storyN), zoomed: s.zoomed } : null;
  };
  const storySet = (k, zoomed) => { const s = { key: storyKey, k, zoomed }; storyLiveRef.current = s; setStoryRaw(s); };
  // Refs so the long-lived key/wheel/swipe/fullscreen listeners see this render.
  // Each returns true when it consumed the input.
  const storyStepRef = useRef(null);
  storyStepRef.current = (dir) => {
    if (showGalleryRef.current) return false; // the Overview navigates like a plain slide
    const s = storyLive();
    if (!s) return false;
    const nx = dir > 0 ? storyNext(s, storyN) : storyPrev(s, storyN);
    if (!nx) return false;
    storySet(nx.k, nx.zoomed);
    return true;
  };
  const storyEscRef = useRef(null);
  storyEscRef.current = () => {
    const s = storyLive();
    const nx = s ? storyEsc(s) : null;
    if (!nx) return false;
    storySet(nx.k, nx.zoomed);
    return true;
  };
  const storyJumpRef = useRef(null);
  storyJumpRef.current = (k) => { if (storyLive() && Number.isInteger(k) && k >= 1 && k <= storyN) storySet(k, true); };
  const onStoryJump = useCallback((k) => storyJumpRef.current(k), []);
  const onStoryZoomOut = useCallback(() => { storyEscRef.current(); }, []);

  // Global slide index/total across all modules (for the on-slide page-number
  // badge). Counts only VISIBLE slides so it agrees with the header pill and the
  // presenter TOC (hidden slides are excluded from presentation counts). The
  // `+ presOffset` keeps the downstream `displayIndex = globalSlideIndex - presOffset`
  // correct when a virtual title card is prepended in fullscreen.
  const { globalSlideIndex, globalSlideTotal } = useMemo(() => {
    let offset = 0, total = 0;
    let found = false;
    for (const l of (lanes || [])) {
      for (const item of l.items) {
        const sl = item.slides || [];
        const vis = sl.filter((s) => !s.hidden).length;
        if (item.id === concept.id) {
          offset += sl.slice(0, Math.max(0, slideIndex - presOffset)).filter((s) => !s.hidden).length + presOffset;
          found = true;
        } else if (!found) { offset += vis; }
        total += vis;
      }
    }
    return { globalSlideIndex: offset, globalSlideTotal: total };
  }, [lanes, concept.id, slideIndex, presOffset]);

  const handleSlideEdit = useCallback((patch) => {
    if (fullscreen && presOffset && slideIndex === 0) return; // Don't edit virtual slide
    const editIdx = fullscreen && presOffset ? slideIndex - presOffset : slideIndex;
    dispatch({ type: "UPDATE_SLIDE", id: concept.id, index: editIdx, patch, merge: true });
  }, [dispatch, concept.id, slideIndex, presOffset, fullscreen]);
  const containerRef = useRef(null);
  const slideRef = useRef(null);
  const [improving, setImproving] = useState(null); // { current, total, status }
  const [capturedThumb, setCapturedThumb] = useState(null); // data URL of sent screenshot
  const [beforeSlides, setBeforeSlides] = useState(null); // { [slideIdx]: slideData } — snapshots before improve
  const [showBefore, setShowBefore] = useState(false);
  const [revealKey, setRevealKey] = useState(null); // triggers magic reveal animation
  const improveCancelRef = useRef(false);
  const runImproveRef = useRef(null);
  const measureRef = useRef(null);
  const [measureSlide, setMeasureSlide] = useState(null);
  // Each async editor owns its local loading state. Replacement or cancellation
  // invalidates that owner so an older finalizer cannot unlock a newer request.
  const operationOwnersRef = useRef({});
  const claimOperation = (name) => {
    const owner = {};
    operationOwnersRef.current[name] = owner;
    return owner;
  };
  const ownsOperation = (name, owner, epoch) =>
    operationOwnersRef.current[name] === owner
    && deckEpochRef.current === epoch
    && velaDeckEpochIsCurrent(epoch);
  // A cancel path (Stop/Escape/slide-change) invalidates the owner token so the
  // async finalizer's OWN operationIsCurrent() check now fails — which means
  // that finalizer can no longer clear the shared aiWork marker itself. The
  // cancel path must take over that job, but ONLY when this name's slot is
  // owned right this instant: several cancel paths fire defensively on every
  // nav/Escape even when nothing of that name is running, and must never clear
  // a DIFFERENT, still-active operation's aiWork (aiWork is one shared slot
  // across every named operation).
  const clearOwnedAiWork = (name) => {
    const owned = !!operationOwnersRef.current[name];
    delete operationOwnersRef.current[name];
    if (owned) dispatch({ type: "SET_AI_WORK", value: null });
  };
  // Latest props read inside the long-running improve loop (closures go stale),
  // so the background task survives the user navigating to other slides/modules.
  const lanesRef = useRef(lanes); lanesRef.current = lanes;
  const conceptIdRef = useRef(concept.id); conceptIdRef.current = concept.id;
  const slideIndexRef = useRef(slideIndex); slideIndexRef.current = slideIndex;
  // CR5: the single "Vera is working on THIS on-screen slide" signal, read from
  // the reducer's aiWork flag (fed by BOTH the chat/Vera engine tool path and the
  // toolbar AI ops). "*" is the deck-wide/batch sentinel — a batch op only ever
  // animates whichever of its targets is currently on screen, never off-screen.
  const aiWorkingHere = !!(state.aiWork &&
    (state.aiWork.itemId === concept.id || state.aiWork.itemId === "*") &&
    (state.aiWork.slideIdx === slideIndex || state.aiWork.slideIdx === "*"));
  // When the working flag clears off this slide (op completed / cancelled / error),
  // play the existing magic-reveal settle once — the unified completion for every
  // AI op (chat + toolbar). This is what makes chat/Vera edits settle like the
  // toolbar ops instead of silently popping to new content.
  // The `!revealKey` guard keeps toolbar ops (which set their own revealKey at the
  // exact update point) from double-revealing; the chat/Vera path sets no revealKey,
  // so it relies on this effect for the settle.
  // CR5/D7: only settle when the AI op actually CLEARS on THIS slide — not when
  // aiWorkingHere goes false merely because the view navigated to another slide.
  // Guard on BOTH the itemId (module) AND the slide index being unchanged across
  // the transition — the panel is not keyed by concept.id, so its refs persist
  // across module switches; without the itemId dimension, switching to a DIFFERENT
  // module whose slide sits at the same index (0===0) would wrongly settle the
  // untouched destination slide. Same actual slide = same module + same index.
  const prevAiWorkingHere = useRef(false);
  const prevRevealSlideIndex = useRef(slideIndex);
  const prevRevealItemId = useRef(concept.id);
  useEffect(() => {
    const sameSlide = prevRevealSlideIndex.current === slideIndex && prevRevealItemId.current === concept.id;
    if (prevAiWorkingHere.current && !aiWorkingHere && !revealKey && sameSlide) {
      setRevealKey(`aiw-${Date.now()}`);
      setTimeout(() => setRevealKey(null), 1200);
    }
    prevAiWorkingHere.current = aiWorkingHere;
    prevRevealSlideIndex.current = slideIndex;
    prevRevealItemId.current = concept.id;
  }, [aiWorkingHere, slideIndex, concept.id]); // eslint-disable-line -- revealKey read as a same-commit guard, not a trigger
  // Measure a slide's layout in a hidden offscreen 960×540 host instead of the
  // visible panel, so Improve no longer has to move the view to measure — it can
  // keep running in the background while the user browses elsewhere.
  const measureSlideLayout = async (slideData) => {
    setMeasureSlide(slideData);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 300))));
    return computeSlideLayoutStats(measureRef.current);
  };

  const stopImprove = useCallback(() => {
    if (improving) {
      delete operationOwnersRef.current.improve;
      improveCancelRef.current = true;
      setImproving(null);
      setCapturedThumb(null);
      setBeforeSlides(null);
      setShowBefore(false);
      setRevealKey(null);
      setRevealKey(null);
      dispatch({ type: "SET_AI_WORK", value: null }); // CR5: cancel clears the scan
    }
  }, [improving, dispatch]);
  useEffect(() => { setBeforeSlides(null); setShowBefore(false); setShowMoveToModule(false); setEditingDuration(false); }, [concept.id]);

  // Shift slideIndex when entering/exiting fullscreen with presentCard
  const prevFullscreen = useRef(fullscreen);
  useEffect(() => {
    if (prevFullscreen.current === fullscreen) return;
    const entering = fullscreen && !prevFullscreen.current;
    const exiting = !fullscreen && prevFullscreen.current;
    prevFullscreen.current = fullscreen;
    if (!concept.presentCard) return;
    if (entering) dispatch({ type: "SET_SLIDE_INDEX", index: slideIndex + 1 });
    else if (exiting && slideIndex > 0) dispatch({ type: "SET_SLIDE_INDEX", index: slideIndex - 1 });
    else if (exiting) dispatch({ type: "SET_SLIDE_INDEX", index: 0 });
  }, [fullscreen]); // eslint-disable-line -- intentionally minimal deps to fire once on transition

  // Presenter-view elapsed timer (CR-08): starts fresh each time Present mode
  // is entered, stops (and hides the presenter view) on exit.
  useEffect(() => {
    if (!fullscreen) { presentStartRef.current = null; setPresentElapsed(0); setPresenterView(false); setSessionDialogOpen(false); return; }
    presentStartRef.current = Date.now();
    setPresentElapsed(0);
    setNowMs(Date.now());
    // One 1 s tick for the elapsed timer and the session clock / pace (v13.80).
    const id = setInterval(() => { setPresentElapsed(Math.round((Date.now() - presentStartRef.current) / 1000)); setNowMs(Date.now()); }, 1000);
    return () => clearInterval(id);
  }, [fullscreen]); // eslint-disable-line -- intentionally minimal deps, mirrors prevFullscreen effect above
  useEffect(() => { setEditingDuration(false); setShowCommentPopover(false); }, [slideIndex]);
  // Skip hidden slides during fullscreen presentation (CR: hidden slides are not
  // presented). Self-contained: only acts when fullscreen AND the current slide
  // is hidden, so decks with no hidden slides are completely unaffected. Skips in
  // the direction of travel, falling back to the other direction at the ends.
  // Backstop for LANDING on a hidden slide during fullscreen (module-boundary
  // crossing, entering fullscreen on a hidden slide, or a stale jump): nudge to
  // the nearest visible slide, forward first then backward. Arrow navigation
  // already steps over hidden slides WITHIN a module (nextVisible/prevVisible),
  // so this only fires on a land and can never oscillate (it always resolves to a
  // visible slide, and nav never re-lands on a hidden one).
  // Present detour state (see onDetour below). Declared here, before its first
  // use in this effect's deps, so the render never reads it in the TDZ.
  const [detour, setDetour] = useState(null);
  // Keep here (K) on a hidden / collapsed-lane jump slide: { id, index, ret }.
  // You stay on it as during the jump (no auto-skip, no slide number, pace on
  // `ret`) until you move away or leave Present.
  const [detourKept, setDetourKept] = useState(null);
  const detourKeptRef = useRef(null);
  detourKeptRef.current = detourKept;
  useEffect(() => {
    if (!fullscreen) return;
    const cur = presSlides[slideIndex];
    if (!cur || !cur.hidden) return;
    // A detour shows a hidden slide on purpose; do not nudge off it.
    if (detour && detour.at && detour.at.id === concept.id && detour.at.index === slideIndex) return;
    if (detourKept && detourKept.id === concept.id && detourKept.index === slideIndex) return;
    let n = -1;
    for (let i = slideIndex + 1; i < presSlides.length; i++) if (!presSlides[i].hidden) { n = i; break; }
    if (n < 0) for (let i = slideIndex - 1; i >= 0; i--) if (!presSlides[i].hidden) { n = i; break; }
    if (n >= 0 && n !== slideIndex) dispatch({ type: "SET_SLIDE_INDEX", index: n });
  }, [fullscreen, slideIndex, presSlides, detour, detourKept, concept.id]);
  const [showImproveInput, setShowImproveInput] = useState(false);
  const [improvePrompt, setImprovePrompt] = useState("");
  const [improveScope, setImproveScope] = useState("all"); // "slide" | "module" | "section" | "all"
  const [showNotes, setShowNotes] = useState(false);
  const [showCommentPopover, setShowCommentPopover] = useState(false);
  const [showQuickEdit, setShowQuickEdit] = useState(false);
  const [quickEditPrompt, setQuickEditPrompt] = useState("");
  const [quickEditing, setQuickEditing] = useState(false);
  const [quickEditImage, setQuickEditImage] = useState(null); // { base64, preview }
  const showQuickEditRef = useRef(false);
  showQuickEditRef.current = showQuickEdit;
  const fullscreenRef = useRef(fullscreen);
  fullscreenRef.current = fullscreen;
  const aiDockRef = useRef(null);
  const [aiDockLift, setAiDockLift] = useState(null); // { bottom, h }: numbers (px)
  const [showGallery, setShowGallery] = useState(false);
  // CR07: editor-only review cycle — arrow keys skip slides marked `reviewed`.
  // Distinct from state.reviewMode (comments review), which owns that name.
  const [reviewCycle, setReviewCycle] = useState(false);
  // Present detour (v13.84): a Present TOC jump (search hit or row) to another
  // slide opens the Back / Keep here bar (DetourBar). `ret` is the slide before
  // the FIRST jump (chained jumps keep it), held by module id + slide object
  // (detourReturnFind in part-slides.jsx), so an insert or delete does not move
  // it. `at` is the jump target (Present index; `off`: a hidden slide or a
  // collapsed lane, shown on purpose); it clears when you land elsewhere.
  // Arrows, space and wheel move on and the bar stays. Back: B / Esc / Alt+←.
  // Keep here: K. Leaving Present, or a return slide that is gone, closes it.
  // (The `detour` state itself is declared above the hidden-slide nudge effect.)
  const detourRef = useRef(null);
  detourRef.current = detour;
  const studentRef = useRef(false);
  studentRef.current = state?.veraMode === "student";
  const onDetour = useCallback((off, at) => {
    if (at.id === concept.id && at.index === slideIndex) return; // same slide: no bar
    setDetour((d) => {
      const ret = d && detourReturnIndex(lanes, d.ret) >= 0 ? d.ret
        : slideIndex < presOffset ? { id: concept.id, card: true }
        : presSlides[slideIndex] ? { id: concept.id, slide: presSlides[slideIndex] } : null;
      // A jump back to the return slide closes the bar.
      if (!ret || (ret.id === at.id && detourReturnIndex(lanes, ret) === at.index)) return null;
      return { ret, at: { id: at.id, index: at.index, off: !!off } };
    });
  }, [concept.id, slideIndex, presOffset, presSlides, lanes]);
  const detourBackRef = useRef(() => false);
  detourBackRef.current = () => {
    const d = detourRef.current;
    if (!d) return false;
    setDetour(null);
    const idx = detourReturnIndex(lanes, d.ret);
    if (idx < 0) return true; // the return slide is gone: close only
    if (d.ret.id !== concept.id) dispatch({ type: "SELECT", id: d.ret.id });
    dispatch({ type: "SET_SLIDE_INDEX", index: idx });
    return true;
  };
  const detourKeep = () => {
    const d = detourRef.current;
    setDetourKept(d && d.at && d.at.off && d.at.id === concept.id && d.at.index === slideIndex ? { id: d.at.id, index: d.at.index, ret: d.ret } : null);
    setDetour(null);
  };
  useEffect(() => {
    if (detourKept && (!fullscreen || detourKept.id !== concept.id || detourKept.index !== slideIndex)) setDetourKept(null);
  }, [detourKept, fullscreen, concept.id, slideIndex]);
  useEffect(() => {
    if (!detour) return;
    if (!fullscreen || detourReturnIndex(lanes, detour.ret) < 0) { setDetour(null); return; }
    if (detour.at && (detour.at.id !== concept.id || detour.at.index !== slideIndex)) setDetour({ ...detour, at: null });
  }, [detour, fullscreen, concept.id, slideIndex, lanes]);
  // On the hidden / collapsed-lane slide of a jump: no slide number, and the
  // pace stays on the return slide. The same after Keep here (detourKept).
  const detourOffRet = detour && detour.at && detour.at.off && detour.at.id === concept.id && detour.at.index === slideIndex ? detour.ret
    : detourKept && detourKept.id === concept.id && detourKept.index === slideIndex ? detourKept.ret : null;
  const detourOff = !!detourOffRet;
  const showGalleryRef = useRef(false);
  const setGallery = (v) => { const val = typeof v === "function" ? v(showGalleryRef.current) : v; showGalleryRef.current = val; setShowGallery(val); };
  // ── Presenter view (CR-08) — single-screen speaker dashboard: current +
  // next-slide preview, speaker notes, elapsed timer. Toggled from Present
  // mode only (button + 'S' key), independent of the audience-facing slide.
  const [showPresenterView, setShowPresenterView] = useState(false);
  const showPresenterViewRef = useRef(false);
  const setPresenterView = (v) => { const val = typeof v === "function" ? v(showPresenterViewRef.current) : v; showPresenterViewRef.current = val; setShowPresenterView(val); };
  // ── Present Edit — restore inline click-to-edit while presenting. OFF by
  // default so an audience never sees edit chrome (CR-03); the presenter flips
  // it on via the ✎ toggle or Shift+E to edit text/icons live. Always resets
  // to off when leaving Present so the next presentation opens clean.
  const [presentEdit, setPresentEdit] = useState(false);
  useEffect(() => { if (!fullscreen) setPresentEdit(false); }, [fullscreen]);
  const [presentElapsed, setPresentElapsed] = useState(0); // seconds since Present mode was entered
  const presentStartRef = useRef(null);
  // ── Session end (v13.80): clock, pace, Present edge bar, dialog. Present only.
  // Pace follows the Present numbering (presentSequence); on a hidden detour
  // slide it uses the return slide (detour.ret, with that item's own title-card offset).
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [sessionDialogOpen, setSessionDialogOpen] = useState(false);
  const sessionDialogOpenRef = useRef(false);
  sessionDialogOpenRef.current = sessionDialogOpen;
  const [sessionBarHidden, setSessionBarHidden] = useState(() => VELA_SESSION_BAR.hidden);
  // Clock chip on/off. Storage can throw (sandboxed artifact): read and write
  // in try/catch, and the app works without storage (default off).
  const [clockOn, setClockOn] = useState(() => { try { return localStorage.getItem(VELA_PRESENT_CLOCK_KEY) === "1"; } catch { return false; } });
  const toggleClock = () => setClockOn((v) => {
    const on = !v;
    try { if (on) localStorage.setItem(VELA_PRESENT_CLOCK_KEY, "1"); else localStorage.removeItem(VELA_PRESENT_CLOCK_KEY); } catch {}
    return on;
  });
  const paceItemId = detourOff ? detourOffRet.id : concept.id;
  const sessionSeq = useMemo(() => { const seq = presentSequence(lanes, paceItemId); return { seq, est: sessionEstimates(seq) }; }, [lanes, paceItemId]);
  const paceRawIdx = (() => {
    if (!detourOff) return slideIndex - presOffset;
    const f = detourReturnFind(lanes, detourOffRet);
    return f ? f.raw : -1;
  })();
  const paceIdx = sessionSeqIndex(sessionSeq.seq, paceItemId, paceRawIdx);
  // On-slide counter: restarts when the pace position changes (not on a detour).
  const slideEnterRef = useRef({ key: null, at: 0 });
  const paceSlideKey = fullscreen ? `${paceItemId}|${detourOff ? detourReturnIndex(lanes, detourOffRet) : slideIndex}` : null;
  if (slideEnterRef.current.key !== paceSlideKey) slideEnterRef.current = { key: paceSlideKey, at: Date.now() };
  const sessionLive = fullscreen ? liveSession(state.session, nowMs) : null;
  const sessionPace = sessionLive ? computeSessionPace(sessionSeq.est, paceIdx, sessionOnSlideSec(nowMs, slideEnterRef.current.at, sessionLive), sessionLive, nowMs) : null;
  const closeSessionDialog = () => { setSessionDialogOpen(false); containerRef.current?.focus({ preventScroll: true }); };
  const [showNewSlide, setShowNewSlide] = useState(false);
  const [newSlidePrompt, setNewSlidePrompt] = useState("");
  const [newSlideImage, setNewSlideImage] = useState(null);
  const [newSlideGenerating, setNewSlideGenerating] = useState(false);
  const [showBranding, setShowBranding] = useState(false);
  const [showCinemaTip, setShowCinemaTip] = useState(false);
  const [previewRatio, setPreviewRatio] = useState("auto");
  const [alternatives, setAlternatives] = useState(null); // [{slide, label, emoji}] or null
  const [altLoading, setAltLoading] = useState(false);
  const [altPreview, setAltPreview] = useState(null); // currently-applied variant: null = original, 0-3 = alternative index
  const [altOriginal, setAltOriginal] = useState(null); // snapshot of the slide before the first variant was applied
  const altCancelRef = useRef(false);
  // Close the grid keeping whatever variant is currently applied (clicking a tile already applied it live).
  const stopAlternatives = () => { clearOwnedAiWork("alternatives"); altCancelRef.current = true; setAltLoading(false); setAlternatives(null); setAltPreview(null); setAltOriginal(null); };
  const stopAll = () => { stopImprove(); stopAlternatives(); };
  const currentLane = lanes?.find((l) => l.items.some((i) => i.id === concept.id));
  const [showTimingScope, setShowTimingScope] = useState(false);
  const [estimating, setEstimating] = useState(null); // { current, total, status }
  const [timingScope, setTimingScope] = useState("module");
  const estimateCancelRef = useRef(false);
  const stopEstimate = () => { clearOwnedAiWork("estimate"); estimateCancelRef.current = true; setEstimating(null); };

  // Block-targeted editing
  const [blockEditing, setBlockEditing] = useState(false);
  useEffect(() => {
    // The new deck owns every editor field. Old work can finish, but it cannot
    // keep a panel open, retain a draft, or change the new deck's loading state.
    operationOwnersRef.current = {};
    improveCancelRef.current = true;
    altCancelRef.current = true;
    estimateCancelRef.current = true;
    setImproving(null);
    setCapturedThumb(null);
    setBeforeSlides(null);
    setShowBefore(false);
    setMeasureSlide(null);
    setRevealKey(null);
    setShowImproveInput(false);
    setImprovePrompt("");
    setShowQuickEdit(false);
    setQuickEditPrompt("");
    setQuickEditImage(null);
    setQuickEditing(false);
    setShowNewSlide(false);
    setNewSlidePrompt("");
    setNewSlideImage(null);
    setNewSlideGenerating(false);
    setBlockEditing(false);
    setShowTimingScope(false);
    setEstimating(null);
    setAltLoading(false);
    setAlternatives(null);
    setAltPreview(null);
    setAltOriginal(null);
  }, [state._deckEpoch]);

  // Timing computations
  const moduleTime = sumDurations(slides);
  const moduleRemaining = slides.slice(slideIndex).reduce((s, sl) => s + (sl.duration || 0), 0);
  const sectionRemaining = (() => {
    if (!currentLane) return 0;
    let total = 0, past = false;
    for (const item of currentLane.items) {
      if (item.id === concept.id) { total += (item.slides || []).slice(slideIndex).reduce((s, sl) => s + (sl.duration || 0), 0); past = true; }
      else if (past) total += sumDurations(item.slides);
    }
    return total;
  })();

  const runEstimate = async () => {
    if (!aiOk || estimating) return;
    const operationEpoch = state._deckEpoch;
    estimateCancelRef.current = false;
    setShowTimingScope(false);
    let jobs = [];
    if (timingScope === "slide" && slides[slideIndex]) {
      jobs = [{ itemId: concept.id, title: concept.title, slideIdx: slideIndex, slideData: slides[slideIndex] }];
    } else if (timingScope === "module") {
      slides.forEach((s, i) => jobs.push({ itemId: concept.id, title: concept.title, slideIdx: i, slideData: s }));
    } else if (timingScope === "section" && currentLane) {
      for (const item of currentLane.items) (item.slides || []).forEach((s, i) => jobs.push({ itemId: item.id, title: item.title, slideIdx: i, slideData: s }));
    } else {
      for (const lane of lanes) for (const item of lane.items) (item.slides || []).forEach((s, i) => jobs.push({ itemId: item.id, title: item.title, slideIdx: i, slideData: s }));
    }
    if (jobs.length === 0) return;
    // Skip slides with manually locked durations
    jobs = jobs.filter((j) => !j.slideData.timeLock);
    if (jobs.length === 0) { setEstimating(null); return; }

    const operationOwner = claimOperation("estimate");
    const operationIsCurrent = () => ownsOperation("estimate", operationOwner, operationEpoch);
    setEstimating({ current: 0, total: jobs.length, status: "Estimating..." });
    dispatch({ type: "SET_AI_WORK", value: { itemId: "*", slideIdx: "*" } });
    try {
      // Batch in chunks of 30 for API sanity
      for (let start = 0; start < jobs.length; start += 30) {
        if (estimateCancelRef.current || !operationIsCurrent()) break;
        const chunk = jobs.slice(start, start + 30);
        setEstimating({ current: start, total: jobs.length, status: `Estimating ${start + 1}–${start + chunk.length} of ${jobs.length}...` });
        const durations = await estimateTimings(chunk);
        if (estimateCancelRef.current || !operationIsCurrent()) break;
        for (let i = 0; i < chunk.length; i++) {
          dispatch({ type: "UPDATE_SLIDE", id: chunk[i].itemId, index: chunk[i].slideIdx, patch: { duration: durations[i] }, merge: true });
        }
      }
    } catch (e) {
      dbg("Estimate error:", e);
      if (!operationIsCurrent()) return;
      // Surface the failure instead of silently leaving partial/unchanged
      // timings — any chunks that succeeded before the error keep their values.
      setEstimating({ current: 1, total: 1, status: "Timing estimation failed — try again", error: true });
      setTimeout(() => { if (operationIsCurrent()) setEstimating(null); }, 2800);
      dispatch({ type: "SET_AI_WORK", value: null });
      return;
    }
    if (operationIsCurrent()) {
      setEstimating(null);
      dispatch({ type: "SET_AI_WORK", value: null });
    }
  };
  const [navToast, setNavToast] = useState(null); // { module, section, phase }
  const [showMoveToModule, setShowMoveToModule] = useState(false);
  const moveRef = useRef(null);
  const [editingDuration, setEditingDuration] = useState(false);
  const navToastTimer = useRef(null);

  // CR13: live view for every ViewSwitch. An open gallery wins over fullscreen,
  // so the gallery opened from Present shows "Gallery" as the active segment.
  const viewMode = showGallery ? "gallery" : (fullscreen ? "presenter" : "editor");
  const setView = (mode) => {
    if (mode === "editor") { setGallery(false); if (fullscreen) { stopAll(); dispatch({ type: "SET_FULLSCREEN", value: false }); } }
    else if (mode === "gallery") { setGallery(true); }
    else if (mode === "presenter") { setGallery(false); if (!fullscreen) { stopAll(); dispatch({ type: "SET_FULLSCREEN", value: true }); } }
  };

  // Editor search: a short amber outline on the matched top-level block
  // ({ id, index, block } = section id, slide index, canvas render index).
  // UI state only: no deck change, no undo step, no save. The outline shows
  // only while that exact slide is on the editor canvas (checked at render);
  // the effect below drops it when the slide or section changes, or when
  // Present or the gallery opens. Only code-authored values are stored.
  const [searchFlash, setSearchFlash] = useState(null);
  const searchFlashTimer = useRef(null);
  const flashSearchBlock = (id, index, block) => {
    clearTimeout(searchFlashTimer.current);
    if (typeof id !== "string" || !Number.isInteger(index) || index < 0 || !Number.isInteger(block) || block < 0) { setSearchFlash(null); return; }
    setSearchFlash({ id, index, block });
    searchFlashTimer.current = setTimeout(() => setSearchFlash(null), 1500);
  };
  useEffect(() => () => clearTimeout(searchFlashTimer.current), []);
  useEffect(() => {
    if (searchFlash && (fullscreen || showGallery || searchFlash.id !== concept.id || searchFlash.index !== slideIndex)) {
      clearTimeout(searchFlashTimer.current);
      setSearchFlash(null);
    }
  }, [searchFlash, fullscreen, showGallery, concept.id, slideIndex]);

  // Expose slide panel state + actions to app ribbon via ref
  useEffect(() => {
    if (!actionsRef) return;
    actionsRef.current = {
      slidesCount: slides.length, moduleTime, previewRatio,
      showBranding, showTimingScope: !!showTimingScope, estimating: !!estimating,
      showBatchEdit: showImproveInput, improving: !!improving,
      hasBranding: !!(branding?.enabled || guidelines?.trim()),
      toggleBranding: () => setShowBranding((v) => !v),
      toggleBatchEdit: () => improving ? stopAll() : setShowImproveInput((v) => !v),
      toggleTiming: () => estimating ? stopEstimate() : setShowTimingScope((v) => !v),
      setPreviewRatio,
      // editor: true shows the editor notice (the plain toast renders only in Present).
      showToast: (msg, editor) => showNavToast(msg, null, editor),
      present: () => { stopAll(); dispatch({ type: "SET_FULLSCREEN", value: true }); },
      getLayoutStats: () => computeSlideLayoutStats(slideRef.current),
      // CR13: view state read by the top-bar view switcher (editor|presenter|gallery).
      viewMode, setView,
      // Editor search: outline the matched block for a moment (UI state only).
      flashBlock: flashSearchBlock,
    };
    onRibbonUpdate?.();
  }, [slides.length, moduleTime, previewRatio, showBranding, showTimingScope, estimating, showImproveInput, improving, fullscreen, showGallery]);

  // Build flat ordered list of modules across all lanes
  const flatModules = useCallback(() => {
    const list = [];
    for (const lane of (lanes || [])) {
      if (lane.collapsed) continue;
      for (const item of lane.items) {
        const sl = item.slides || [];
        let firstVisible = -1, lastVisible = -1;
        for (let i = 0; i < sl.length; i++) if (!sl[i].hidden) { if (firstVisible < 0) firstVisible = i; lastVisible = i; }
        list.push({ id: item.id, title: item.title, slideCount: sl.length, laneTitle: lane.title, laneId: lane.id, presentCard: !!item.presentCard, firstVisible, lastVisible });
      }
    }
    return list;
  }, [lanes]);

  // editor: also show the toast in the editor view (the paste notice), not only in Present.
  const showNavToast = useCallback((module, section, editor) => {
    clearTimeout(navToastTimer.current);
    setNavToast({ module, section, editor: !!editor, phase: "in" });
    navToastTimer.current = setTimeout(() => {
      setNavToast((t) => t ? { ...t, phase: "out" } : null);
      navToastTimer.current = setTimeout(() => setNavToast(null), 300);
    }, 1200);
  }, []);

  useEffect(() => () => clearTimeout(navToastTimer.current), []);

  // Present Del / Backspace / H (v13.83): undo toast for one slide delete,
  // hide or show. It shows only code-authored text. undoMarkRef keeps the lanes
  // object from before the action (an UNDO puts back that same object), the
  // Present slide to return to, and the detour of that moment. `after` is the
  // lanes object of the action itself (set on the first change).
  const [undoToast, setUndoToast] = useState(null); // { msg, phase }
  const undoToastTimer = useRef(null);
  const undoMarkRef = useRef(null);
  const closeUndoToast = useCallback(() => { clearTimeout(undoToastTimer.current); undoMarkRef.current = null; setUndoToast(null); }, []);
  const showUndoToast = useCallback((msg, mark) => {
    clearTimeout(undoToastTimer.current);
    undoMarkRef.current = { ...mark, after: null };
    setUndoToast({ msg, phase: "in" });
    undoToastTimer.current = setTimeout(() => {
      setUndoToast((t) => t ? { ...t, phase: "out" } : null);
      undoToastTimer.current = setTimeout(() => { undoMarkRef.current = null; setUndoToast(null); }, 300);
    }, 6000);
  }, []);
  useEffect(() => () => clearTimeout(undoToastTimer.current), []);
  useEffect(() => { if (!fullscreen) closeUndoToast(); }, [fullscreen]);
  // Present / Presenter AI Edit (v13.85): E or the Presenter chip opens the
  // Quick Edit fields (AiEditBox) over Present (bottom right) or under the
  // Presenter preview. The same runQuickEdit flow as the editor box.
  const closeAiEdit = () => { setShowQuickEdit(false); setQuickEditImage(null); if (fullscreenRef.current) containerRef.current?.focus({ preventScroll: true }); };
  const aiEditToggleRef = useRef(null);
  aiEditToggleRef.current = () => {
    if (showQuickEditRef.current) { closeAiEdit(); return; }
    if (isStudent) return; // student mode: no editing
    if (!aiOk) { showNavToast(VELA_AI_UNAVAILABLE_MSG); return; }
    if (presSlides[slideIndex]?._virtual) { showNavToast("Title card can't be AI-edited"); return; }
    setShowNewSlide(false); setQuickEditPrompt(""); setQuickEditImage(null); setShowQuickEdit(true);
  };
  // Entering or leaving Present closes the box: an editor box never opens on the audience screen.
  useEffect(() => { setShowQuickEdit(false); setQuickEditImage(null); }, [fullscreen]);
  const aiDockOn = fullscreen && !showPresenterView && !showGallery && (showQuickEdit || quickEditing);
  // The dock sits right-aligned just above the slide-number chip, which the
  // scaled slide draws at bottom 16 (about 20 high, slide units): 44 slide
  // units over the slide's bottom edge, plus 8 px. Numbers only.
  useLayoutEffect(() => {
    if (!aiDockOn) return;
    const measure = () => {
      const slide = slideRef.current, dock = aiDockRef.current, area = dock?.offsetParent;
      if (!slide || !dock || !area || !slide.offsetWidth) return;
      const r = slide.getBoundingClientRect(), a = area.getBoundingClientRect();
      const bottom = Math.round(Math.max(0, a.bottom - r.bottom) + 44 * (r.width / slide.offsetWidth) + 8);
      const h = dock.offsetHeight;
      setAiDockLift((p) => (p && p.bottom === bottom && p.h === h ? p : { bottom, h }));
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  });
  // Undo by any path (toast button, Ctrl/Cmd+Z): the lanes object is the one
  // from before the action. Close the toast and show the restored slide (the
  // UNDO clamp does not know the title-card offset). Any other deck change
  // closes the toast, so its button never undoes a different change.
  useEffect(() => {
    const m = undoMarkRef.current;
    if (!m) return;
    if (lanes === m.before) {
      closeUndoToast();
      if (!fullscreen) return;
      if (m.at.id !== concept.id) dispatch({ type: "SELECT", id: m.at.id });
      dispatch({ type: "SET_SLIDE_INDEX", index: m.at.index });
      setDetour(m.detour);
      setDetourKept(m.kept || null);
      return;
    }
    if (m.after === null) { m.after = lanes; return; }
    if (lanes !== m.after) closeUndoToast();
  }, [lanes]);

  // Touch swipe for mobile slide navigation (crosses module boundaries like keyboard)
  // A modal over the slide (session dialog, any ModalBackdrop) owns the swipe.
  const swipeBlocked = (e) => sessionDialogOpenRef.current || !!e?.target?.closest?.("[data-vela-modal]");
  // goNext / goPrev: one step forward / back (story image, slide, then module).
  // A swipe and the phone Present bar use the same two functions.
  // In Present both go through the arrow-key handler: it is the one place that
  // knows hidden slides, title cards, empty modules and the detour return. (The
  // index steps below are the editor path, which must reach hidden slides.)
  const presentStep = (dir) => { window.dispatchEvent(new KeyboardEvent("keydown", { key: dir > 0 ? "ArrowRight" : "ArrowLeft", bubbles: true, cancelable: true })); };
  const goNext = useCallback((e) => {
      if (swipeBlocked(e)) return;
      if (fullscreen) { presentStep(1); return; }
      if (storyStepRef.current(1)) return;
      const navSlides = fullscreen ? presSlides : slides;
      if (navSlides.length > 0 && slideIndex < navSlides.length - 1) {
        dispatch({ type: "SET_SLIDE_INDEX", index: slideIndex + 1 });
      } else {
        const mods = flatModules();
        const curIdx = mods.findIndex((m) => m.id === concept.id);
        if (curIdx >= 0 && curIdx + 1 < mods.length) {
          const next = mods[curIdx + 1];
          dispatch({ type: "SELECT", id: next.id });
          dispatch({ type: "SET_SLIDE_INDEX", index: 0 });
          const changedLane = next.laneId !== mods[curIdx].laneId;
          showNavToast(next.title, changedLane ? next.laneTitle : null);
        }
      }
    }, [slideIndex, slides.length, presSlides.length, fullscreen, dispatch, concept.id, flatModules, showNavToast]);
  const goPrev = useCallback((e) => {
      if (swipeBlocked(e)) return;
      if (fullscreen) { presentStep(-1); return; }
      if (storyStepRef.current(-1)) return;
      if (slideIndex > 0) {
        storyEnterBack();
        dispatch({ type: "SET_SLIDE_INDEX", index: slideIndex - 1 });
      } else {
        const mods = flatModules();
        const curIdx = mods.findIndex((m) => m.id === concept.id);
        if (curIdx >= 0 && curIdx - 1 >= 0) {
          const prev = mods[curIdx - 1];
          storyEnterBack();
          dispatch({ type: "SELECT", id: prev.id });
          const prevPresOffset = prev.presentCard && fullscreen ? 1 : 0;
          dispatch({ type: "SET_SLIDE_INDEX", index: Math.max(0, (prev.slideCount || 1) - 1 + prevPresOffset) });
          const changedLane = prev.laneId !== mods[curIdx].laneId;
          showNavToast(prev.title, changedLane ? prev.laneTitle : null);
        }
      }
    }, [slideIndex, dispatch, fullscreen, concept.id, flatModules, showNavToast]);
  useSwipe(containerRef, { onLeft: goNext, onRight: goPrev });

  // Paste-detection heuristic: a DISTINCTIVE subset of SAFE_SLIDE_KEYS
  // (part-imports.jsx) — not the whole allowlist, because keys shared with
  // blocks (color, gap, padding, align…) would make a copied BLOCK look like a
  // slide. Filtered through SAFE_SLIDE_KEYS so it can never name a key that deck
  // ingress strips: the two lists cannot drift apart.
  const SLIDE_KEYS = new Set(
    ["title","subtitle","blocks","bullets","bg","layout","duration","quote","author","timeLock","speakerNotes"]
      .filter((k) => SAFE_SLIDE_KEYS.has(k))
  );
  const looksLikeSlide = (obj) => obj && typeof obj === "object" && !Array.isArray(obj) && Object.keys(obj).some((k) => SLIDE_KEYS.has(k));
  // ── Image intake: clipboard paste and OS file drop share one pipeline ──
  // Strict re-encode: an image that cannot be decoded, or is over the pixel cap,
  // resolves null and is skipped (never stored as the original bytes).
  // An animated GIF / WebP / APNG keeps its frames (keepAnimation); one over the
  // size or frame cap is stored still. `item` records what happened to this one
  // image; the batch counts it only when the image is really added.
  // item.raw is held only for a kept animation (it may be re-encoded later, at
  // the deck budget check); other images do not keep their input in memory.
  const compressImageStrict = (dataUrl, item) => compressImage(dataUrl, IMG_SETTINGS.maxWidth, IMG_SETTINGS.quality,
    { strict: true, keepAnimation: true, onStill: () => { item.still = true; }, onKeep: () => { item.kept = true; item.raw = dataUrl; } });
  // One paste or one drop. Counts what happened to its images for one notice.
  const newImageBatch = (kind) => ({ kind, epoch: deckEpochRef.current, here: 0, spill: 0, spillNum: 0, spilled: false, failed: 0, dropped: 0, rejected: 0, stilled: 0, overBudget: 0 });
  // Queue one image (getData() resolves the image data URL, or null: a
  // re-encode, or the original bytes of a kept animation; see item).
  const enqueueImage = useCallback((getData, batch, item) => {
    // Capture the target now. The image work below is async: the user can
    // undo, delete or edit slides, or paste again, before it ends. Pastes
    // apply one at a time, in paste order (pasteQueueRef). Each one finds its
    // target again just before its dispatch: the same slide object, or the
    // slide an earlier queued paste made from it (pasteResolveTarget). It then
    // builds the change from that CURRENT slide. If the target is gone, or the
    // user changed it, the paste is dropped. Never write back a stale copy.
    // HI8: the target is found in its own module's live slide list (lanesRef),
    // so a paste still lands on its target when the user switches to another
    // module before it applies, as it does for a slide switch.
    const moduleId = concept.id, epoch = deckEpochRef.current, empty = !slides.length;
    let target = empty ? null : slides[slideIndex];
    if (empty) { const keys = emptyPasteKeyRef.current; target = keys.get(moduleId) || {}; keys.set(moduleId, target); }
    else emptyPasteKeyRef.current.delete(moduleId);
    const bodyProbe = empty ? null : pasteBodyProbe(containerRef.current, target);
    const modSlides = () => { const it = findItem(lanesRef.current || [], moduleId); return it && Array.isArray(it.slides) ? it.slides : null; };
    const live = () => deckEpochRef.current === epoch && pasteMountedRef.current && !!modSlides();
    const onScreen = () => pasteLiveRef.current.moduleId === moduleId;
    // Wait until a dispatch below has rendered, then link the new slide object.
    const settle = async (from, before, src) => {
      for (let k = 0; k < 60 && modSlides() === before; k++) await new Promise((r) => setTimeout(r, 16));
      if (live()) pasteRecordSuccessor(from, before, modSlides(), src);
    };
    const apply = async () => {
      let raw = await getData();
      if (deckEpochRef.current !== epoch) return;
      // Deck budget (animatedDeckBudget): a kept animation that would take the
      // deck's embedded images past the budget is stored as a still image, so the
      // deck stays under the hosts' save size cap. Checked here, in the paste
      // queue, against the live deck, so earlier images of the burst count.
      if (raw && item && item.kept && !animatedFitsDeck(lanesRef.current, raw.length)) {
        raw = await compressImage(item.raw, IMG_SETTINGS.maxWidth, IMG_SETTINGS.quality, { strict: true });
        item.kept = false; item.overBudget = true;
        if (deckEpochRef.current !== epoch) return;
      }
      // Count a still fallback only for an image that is added (see added()).
      const added = () => { if (item && item.still) batch.stilled++; if (item && item.overBudget) batch.overBudget++; };
      // The reducer keeps an image src only in this canonical form (the same
      // chain sanitizeBlock runs). Use that same value here: an empty result
      // (undecodable type, canvas too large, read error) must not add an empty
      // image block, and a src the reducer changes would break the successor
      // link for the rest of the burst.
      let compressed = raw ? sanitizeImageDataUri(sanitizeUrl(raw, ["data:"])) : "";
      // HI4: an allowed MIME type with bytes that do not decode passes the
      // data-URI check (compressImage returns its input on a decode error
      // without opts.strict). Decode the result here: an image with no size is
      // not added.
      if (compressed) { const z = await imageNaturalSize(compressed); if (!(z.w > 0 && z.h > 0)) compressed = ""; }
      if (!compressed) { batch.failed++; return; }
      if (!live()) { batch.dropped++; return; }
      // Empty module → brand-new full-bleed solo-image slide (additive). Later
      // pastes of the same burst go onto that slide.
      if (empty && !pasteResolveTarget(target, modSlides())) {
        const before = modSlides();
        dispatch({ type: "ADD_SLIDE", id: moduleId, slide: { blocks: [{ type: "image", src: compressed }] } });
        batch.here++; added();
        await settle(target, before, compressed); return;
      }
      let cur = null, sizes = null;
      for (let tries = 0; tries < 4 && !cur; tries++) {
        const c = live() ? pasteResolveTarget(target, modSlides()) : null;
        if (!c) { batch.dropped++; return; }
        // Natural sizes give the aspects and the upscale caps for the layout choice.
        sizes = await Promise.all([...(c.blocks || []).filter((b) => b.type === "image").map((b) => b.src), compressed].map((src) => imageNaturalSize(src)));
        // Resolve again, in the same task as the dispatch below; start over if it moved on.
        if (live() && pasteResolveTarget(target, modSlides()) === c) cur = c;
      }
      if (!cur) { batch.dropped++; return; }
      const aspects = sizes.map((z) => (z.w > 0 && z.h > 0 ? z.w / z.h : 1)), aspect = aspects[aspects.length - 1];
      rememberImageAspect(compressed, aspect);
      const before = modSlides(), at = before.indexOf(cur);
      const curImgBlocks = (cur.blocks || []).filter((b) => b.type === "image");
      const curImgs = curImgBlocks.length;
      // Overflow cap: at most PASTE_MAX_IMAGES images per slide. One more spills onto a
      // new image-only slide inserted after this one (same story setting) rather
      // than over-packing the grid.
      if (curImgs >= PASTE_MAX_IMAGES) {
        dispatch({ type: "INSERT_SLIDES", id: moduleId, index: at + 1, slides: [{ blocks: [{ type: "image", src: compressed }], ...(cur.story === true ? { story: true } : {}) }] });
        if (onScreen()) dispatch({ type: "SET_SLIDE_INDEX", index: at + 1 });
        batch.spill++; batch.spilled = true; added();
        // The deck-wide number, as the slide badge shows it (not the index in this module).
        if (!batch.spillNum) batch.spillNum = deckSlideNumber(lanesRef.current, moduleId, before, at + 1);
        await settle(cur, before, compressed); return;
      }
      const patch = { blocks: [...(cur.blocks || []), { type: "image", src: compressed }] };
      const n = curImgs + 1; // image count after this paste
      // The body height is measured on screen. Measure again while the slide is
      // on screen (an earlier paste of the burst can have changed its layout).
      const probe = (onScreen() && pasteLiveRef.current.index === at && pasteBodyProbe(containerRef.current, cur)) || bodyProbe;
      // Layout-aware paste: place the image beside existing body content rather
      // than always stacking it below. pasteImageLayout() respects an explicit
      // author layout and otherwise keeps the layout (stack or image-right) that
      // shows the most image area, from the body height measured on screen.
      // CR23: a split that an earlier paste set (the slide still carries the exact
      // layout signature that paste left) is re-evaluated for the new image count
      // and aspects. A split the author set is kept.
      const pasteOwned = !!cur.layout && cur.layout !== "stack" && curImgBlocks.some((b) => PASTE_LAYOUT_OWNED.get(b.src) === pasteLayoutSig(cur));
      const basis = pasteOwned ? { ...cur, layout: undefined, contentFlex: undefined, imageFlex: undefined } : cur;
      const layout = pasteImageLayout(basis, aspect, n, aspects, probe, sizes.map((z) => z.w));
      if (pasteOwned && layout === "stack") { patch.layout = undefined; patch.contentFlex = undefined; patch.imageFlex = undefined; }
      else if (layout !== "stack" && (pasteOwned || layout !== cur.layout)) {
        patch.layout = layout;
        // Balance the split. A single square/portrait side image is tall; at the
        // default 1:1 split it squeezes the body text into a half-width column
        // where it wraps past the slide height and gets auto-scaled smaller — give
        // the content column the larger share. Two or more images grid inside their
        // half, so an even 1:1 split gives that grid the room it needs. Only when
        // the author hasn't pinned a ratio.
        if (basis.contentFlex == null && basis.imageFlex == null) {
          [patch.contentFlex, patch.imageFlex] = pasteSplitFlex(n, aspect);
        }
        rememberPasteLayout(compressed, { ...cur, ...patch });
      }
      if (batch.spilled) batch.spill++; else batch.here++;
      added();
      dispatch({ type: "UPDATE_SLIDE", id: moduleId, index: at, patch, merge: true });
      await settle(cur, before, compressed);
    };
    // Log a fault (never swallow it silently); the catch keeps the queue alive.
    pasteQueueRef.current = pasteQueueRef.current.then(apply).catch((err) => { console.warn("Vela: image paste failed", err); });
  }, [concept.id, slideIndex, slides, dispatch]);
  // Runs after the batch's images in the same queue. The notice has counts only
  // (never a file name). A plain paste or drop that fits says nothing, as before.
  const finishImageBatch = useCallback((batch) => {
    pasteQueueRef.current = pasteQueueRef.current.then(() => {
      if (deckEpochRef.current !== batch.epoch) return;
      const lost = batch.failed + batch.rejected + (batch.kind === "drop" ? batch.dropped : 0);
      let msg = null;
      if (batch.spill > 0) msg = `Added ${batch.here} here · ${batch.spill} on new slide ${batch.spillNum}` + (lost > 0 ? ` · ${lost} not added` : "");
      else if (lost > 0 && batch.kind === "paste") msg = "This image could not be pasted";
      else if (lost > 0) msg = batch.here > 0 ? `Added ${batch.here} · ${lost} not added` : `${lost} image${lost === 1 ? "" : "s"} not added`;
      if (batch.stilled > 0) msg = (msg ? msg + " · " : "") + `${batch.stilled} animated image${batch.stilled === 1 ? "" : "s"} too large to animate, added as still`;
      if (batch.overBudget > 0) msg = (msg ? msg + " · " : "") + `${batch.overBudget} animated image${batch.overBudget === 1 ? "" : "s"} added as still: deck image limit reached`;
      if (msg) showNavToast(msg, null, true);
    });
  }, [showNavToast]);

  const handlePaste = useCallback((e) => {
    const tag = e.target?.tagName?.toLowerCase(); if (tag === "textarea" || tag === "input" || e.target?.isContentEditable) return;
    const items = e.clipboardData?.items; if (!items) return;
    // Check for text/plain first — try to detect slide JSON
    const textItem = Array.from(items).find((i) => i.type === "text/plain");
    if (textItem) {
      textItem.getAsString((text) => {
        const trimmed = text.trim();
        if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) return;
        try {
          const parsed = JSON.parse(trimmed);
          const incoming = Array.isArray(parsed) ? parsed : [parsed];
          const validSlides = incoming.filter(looksLikeSlide).map((s) => sanitizeSlide(s)).filter(Boolean);
          if (validSlides.length === 0) return;
          // Insert after current slide. getAsString is async: insert into the live
          // list (INSERT_SLIDES), never write back the captured slide list.
          const insertAt = slides.length === 0 ? 0 : slideIndex + 1;
          dispatch({ type: "INSERT_SLIDES", id: concept.id, index: insertAt, slides: validSlides });
          dispatch({ type: "SET_SLIDE_INDEX", index: insertAt });
        } catch { /* not valid JSON, ignore */ }
      });
      // Don't return here — if it's not JSON, let image paste proceed
    }
    // HI6: one paste event can carry several images. Queue every one, in order,
    // as one batch (one notice for the event).
    let batch = null;
    for (const item of items) {
      if (item.type.startsWith("image/")) {
        e.preventDefault(); const blob = item.getAsFile(); const reader = new FileReader();
        if (!batch) batch = newImageBatch("paste");
        const rec = {}; // this image's record (see compressImageStrict); not the clipboard item
        const data = new Promise((res) => { reader.onload = () => res(compressImageStrict(reader.result, rec)); reader.onerror = () => res(null); });
        reader.readAsDataURL(blob);
        enqueueImage(() => data, batch, rec);
      }
    }
    if (batch) finishImageBatch(batch);
  }, [concept.id, slideIndex, slides, dispatch, enqueueImage, finishImageBatch]);

  useEffect(() => { const el = containerRef.current; if (el) { el.addEventListener("paste", handlePaste); return () => el.removeEventListener("paste", handlePaste); } }, [handlePaste]);

  // ── OS file drop: image files dropped on the editor slide panel ──
  // Only a drag of image files is taken here; anything else (a deck
  // file) bubbles to the app shell, which loads decks. Never stopPropagation:
  // the shell's drop handler must run to clear its overlay; it sees
  // isDefaultPrevented() and does not load the files as a deck.
  const [imageDragRect, setImageDragRect] = useState(null);
  const imageDragTimer = useRef(null);
  useEffect(() => () => clearTimeout(imageDragTimer.current), []);
  const handleImageDragOver = useCallback((e) => {
    if (!dragHasOnlyImageFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    const el = containerRef.current;
    setImageDragRect((r) => r || (el ? el.getBoundingClientRect() : null));
    // dragover repeats while the pointer stays; a stop (cancelled drag) clears it.
    clearTimeout(imageDragTimer.current);
    imageDragTimer.current = setTimeout(() => setImageDragRect(null), 400);
  }, []);
  const handleImageDragLeave = useCallback((e) => {
    if (e.currentTarget.contains(e.relatedTarget)) return;
    clearTimeout(imageDragTimer.current);
    setImageDragRect(null);
  }, []);
  const handleImageDrop = useCallback((e) => {
    clearTimeout(imageDragTimer.current);
    setImageDragRect(null);
    const list = e.dataTransfer?.files;
    if (!list || !list.length) return;
    // Only a drop of image files is ours. A drop with any other file (a deck
    // file, also mixed with images) falls through to the shell, which loads the
    // deck, as its "Drop deck to load" overlay said (dragover was not taken).
    const all = Array.prototype.slice.call(list);
    if (!all.every((f) => f && typeof f.type === "string" && f.type.startsWith("image/"))) return;
    // Type, size and count caps run before any file is read (imageDropFiles).
    const { files, rejected } = imageDropFiles(list);
    if (!files.length) {
      // Nothing usable (an SVG, an oversize file): still ours and reported.
      e.preventDefault();
      showNavToast(`${all.length} image${all.length === 1 ? "" : "s"} not added`, null, true);
      return;
    }
    e.preventDefault();
    const batch = newImageBatch("drop");
    batch.rejected = rejected;
    // Read one file at a time, in drop order, as a data URL (no object URLs).
    const read = (file, item) => () => new Promise((res) => {
      const r = new FileReader();
      r.onload = () => res(typeof r.result === "string" ? compressImageStrict(r.result, item) : null);
      r.onerror = () => res(null);
      try { r.readAsDataURL(file); } catch { res(null); }
    });
    for (const f of files) { const item = {}; enqueueImage(read(f, item), batch, item); }
    finishImageBatch(batch);
  }, [enqueueImage, finishImageBatch, showNavToast]);
  useEffect(() => {
    const handler = (e) => {
      if (presentGridKeyRef.current && e.key !== "Escape") { presentGridKeyRef.current(); return; }
      if (canvasHiddenRef.current && e.key !== "f" && e.key !== "F5") return; // Present keys stay, as the Present button does
      if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA" || e.target.isContentEditable) return;
      // An open zoom owns Esc and the step keys, also when focus is not on its
      // overlay (for example after Tab). Esc closes only the zoom. A step key goes
      // to the overlay's own handler, so the slide behind the zoom never moves.
      if (VELA_OPEN_CHROME.zooms.size > 0) {
        if (e.key === "Escape") { e.preventDefault(); window.dispatchEvent(new Event("vela-close-zoom")); return; }
        if (["ArrowRight", "ArrowDown", "ArrowLeft", "ArrowUp", "PageDown", "PageUp", " "].includes(e.key)) {
          e.preventDefault();
          const overlay = [...VELA_OPEN_CHROME.zooms].pop();
          if (e.key !== " " && overlay && e.target !== overlay) { overlay.focus(); overlay.dispatchEvent(new KeyboardEvent("keydown", { key: e.key, bubbles: true, cancelable: true })); }
          return;
        }
      }
      // CR2: the TOC left rail is a roving-tabindex ARIA tree. While one of its
      // treeitems holds DOM focus, arrow/space keys are its own disclosure/navigation
      // keys (expand/collapse/move-focus/select) — never global slide-advance. The
      // treeitem's onKeyDown already stopPropagation's real bubbling events; this guard
      // is belt-and-suspenders and also covers synthetic document-level keydowns.
      if ((e.key === " " || (typeof e.key === "string" && e.key.startsWith("Arrow"))) && typeof document !== "undefined" && document.activeElement && document.activeElement.closest && document.activeElement.closest("[role=tree]")) return;

      // Alternatives grid: 1-4 apply variant live, 0 back to original, Enter done, ESC close.
      // Applying keeps the grid open so each variant can be viewed full-size before settling.
      if (altLoading || alternatives) {
        if (e.key === "Escape") { e.preventDefault(); stopAlternatives(); }
        if (alternatives && e.key >= "1" && e.key <= "4") {
          const idx = parseInt(e.key) - 1;
          if (alternatives[idx]?.slide) { e.preventDefault(); applyAlternative(idx); }
        }
        if (e.key === "0") { e.preventDefault(); revertToOriginal(); }
        if (e.key === "Enter") { e.preventDefault(); stopAlternatives(); }
        return;
      }

      const mods = flatModules();
      const curIdx = mods.findIndex((m) => m.id === concept.id);

      // Arrow keys + Space: move through slides, crossing to next/prev module at boundaries
      // Up/Down behave the same as Left/Right (like PowerPoint)
      const navSlides = fullscreen ? presSlides : slides;
      // In fullscreen, step over hidden slides so a draft never appears on screen
      // (editor nav keeps reaching them so they can be edited/unhidden).
      const nextVisible = (from) => { for (let i = from + 1; i < navSlides.length; i++) if (!fullscreen || !navSlides[i].hidden) return i; return -1; };
      const prevVisible = (from) => { for (let i = from - 1; i >= 0; i--) if (!fullscreen || !navSlides[i].hidden) return i; return -1; };
      // Present detour bar (v13.84): B or Alt+← goes back, K keeps this slide.
      // Ignored with other modifiers, in a text field, while a dialog, zoom or
      // the gallery is open; a held key acts once. Step keys move on as normal.
      if (fullscreen && detourRef.current && !e.ctrlKey && !e.metaKey && !e.shiftKey && ((!e.altKey && ["b", "B", "k", "K"].includes(e.key)) || (e.altKey && e.key === "ArrowLeft"))) {
        const ae = document.activeElement;
        if (!(VELA_OPEN_CHROME.modals.size > 0 || VELA_OPEN_CHROME.zooms.size > 0 || sessionDialogOpenRef.current || showGalleryRef.current || (ae && (["INPUT", "TEXTAREA", "SELECT"].includes(ae.tagName) || ae.isContentEditable)))) {
          e.preventDefault();
          if (e.repeat) return;
          stopAlternatives();
          if (e.key === "k" || e.key === "K") detourKeep(); else detourBackRef.current();
          return;
        }
      }
      // CR07: editor review cycle — step through unreviewed slides across modules.
      // The current slide stays in the order (even if reviewed) only to anchor the step.
      const reviewNav = !fullscreen && reviewCycle;
      if (reviewNav && ["ArrowRight", "ArrowDown", " ", "ArrowLeft", "ArrowUp"].includes(e.key)) {
        e.preventDefault();
        stopAlternatives();
        const dir = (e.key === "ArrowLeft" || e.key === "ArrowUp") ? -1 : 1;
        const order = [];
        // A collapsed lane is skipped, except the current module: without the
        // anchor, findIndex is -1 and the step jumps to the start of the deck.
        for (const lane of (lanes || [])) {
          for (const item of lane.items) if (!lane.collapsed || item.id === concept.id) (item.slides || []).forEach((sl, i) => { if (!sl.reviewed || (item.id === concept.id && i === slideIndex)) order.push({ id: item.id, i, title: item.title }); });
        }
        const t = order[order.findIndex((o) => o.id === concept.id && o.i === slideIndex) + dir];
        if (t) {
          if (t.id !== concept.id) { dispatch({ type: "SELECT", id: t.id }); showNavToast(t.title, null); }
          dispatch({ type: "SET_SLIDE_INDEX", index: t.i });
        }
      }
      // Story slide in Present: arrow/space keys step through its images first.
      if (!reviewNav && ["ArrowRight", "ArrowDown", " ", "ArrowLeft", "ArrowUp"].includes(e.key) && storyStepRef.current((e.key === "ArrowLeft" || e.key === "ArrowUp") ? -1 : 1)) { e.preventDefault(); stopAlternatives(); return; }
      if (!reviewNav && (e.key === "ArrowRight" || e.key === "ArrowDown" || e.key === " ")) {
        e.preventDefault();
        stopAlternatives(); // keep a running Improve alive across navigation
        const ni = navSlides.length > 0 ? nextVisible(slideIndex) : -1;
        if (ni >= 0) {
          dispatch({ type: "SET_SLIDE_INDEX", index: ni });
        } else {
          // Cross to the next module. In fullscreen, skip modules that have
          // nothing to present (all slides hidden, no title card) so a draft
          // module never flashes on screen, and land on the first VISIBLE slide.
          let ti = curIdx + 1;
          if (fullscreen) while (ti < mods.length && !mods[ti].presentCard && mods[ti].firstVisible < 0) ti++;
          if (ti >= 0 && ti < mods.length) {
            const next = mods[ti];
            dispatch({ type: "SELECT", id: next.id });
            const target = fullscreen ? (next.presentCard ? 0 : Math.max(0, next.firstVisible)) : 0;
            dispatch({ type: "SET_SLIDE_INDEX", index: target });
            const changedLane = next.laneId !== mods[curIdx].laneId;
            showNavToast(next.title, changedLane ? next.laneTitle : null);
          }
        }
      }
      if (!reviewNav && (e.key === "ArrowLeft" || e.key === "ArrowUp")) {
        e.preventDefault();
        stopAlternatives(); // keep a running Improve alive across navigation
        const pi = navSlides.length > 0 ? prevVisible(slideIndex) : -1;
        if (pi >= 0) {
          storyEnterBack();
          dispatch({ type: "SET_SLIDE_INDEX", index: pi });
        } else {
          let ti = curIdx - 1;
          if (fullscreen) while (ti >= 0 && !mods[ti].presentCard && mods[ti].lastVisible < 0) ti--;
          if (ti >= 0) {
            const prev = mods[ti];
            storyEnterBack();
            dispatch({ type: "SELECT", id: prev.id });
            const prevPresOffset = prev.presentCard ? 1 : 0;
            // Fullscreen: last VISIBLE content slide (+ title-card offset), or the
            // title card if the module has only a card. Editor: the real last slide.
            const target = fullscreen
              ? (prev.lastVisible >= 0 ? prev.lastVisible + prevPresOffset : 0)
              : Math.max(0, (prev.slideCount || 1) - 1);
            dispatch({ type: "SET_SLIDE_INDEX", index: Math.max(0, target) });
            const changedLane = prev.laneId !== mods[curIdx].laneId;
            showNavToast(prev.title, changedLane ? prev.laneTitle : null);
          }
        }
      }

      // Font scale: +/- in fullscreen (0 resets)
      if (fullscreen && !showGalleryRef.current && (e.key === "+" || e.key === "=")) { e.preventDefault(); { const v = Math.min(fontScale + 0.1, 2.0); dispatch({ type: "SET_FONT_SCALE", value: Math.round(v*10)/10 }); showNavToast("FONT " + Math.round(v * 100) + "%"); }; }
      if (fullscreen && !showGalleryRef.current && e.key === "-") { e.preventDefault(); { const v = Math.max(fontScale - 0.1, 0.5); dispatch({ type: "SET_FONT_SCALE", value: Math.round(v*10)/10 }); showNavToast("FONT " + Math.round(v * 100) + "%"); }; }
      if (fullscreen && !showGalleryRef.current && e.key === "0" && !e.metaKey && !e.ctrlKey) { e.preventDefault(); dispatch({ type: "SET_FONT_SCALE", value: 1 }); showNavToast("FONT 100%"); }
      if (e.key === "f" && !e.metaKey && !e.ctrlKey && !["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName)) { stopAlternatives(); dispatch({ type: "SET_FULLSCREEN", value: !fullscreen }); }
      // F5 → fullscreen (prevent page reload)
      if (e.key === "F5") { e.preventDefault(); e.stopPropagation(); if (!fullscreen) { stopAlternatives(); dispatch({ type: "SET_FULLSCREEN", value: true }); } }
      // E → quick edit current slide (not in input/textarea)
      if (e.key === "e" && !e.metaKey && !e.ctrlKey && !e.shiftKey && slides.length > 0 && !["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName)) {
        e.preventDefault();
        // Present / Presenter: the AI Edit dock or box. Not while a dialog or
        // the gallery is open; a held key acts once.
        if (fullscreen) {
          if (!e.altKey && !e.repeat && VELA_OPEN_CHROME.modals.size === 0 && !sessionDialogOpenRef.current && !showGalleryRef.current && !document.activeElement?.isContentEditable) aiEditToggleRef.current?.();
          return;
        }
        setShowNewSlide(false); setShowQuickEdit((v) => !v); setQuickEditPrompt(""); setQuickEditImage(null);
      }
      // N → new slide by prompt
      if (e.key === "n" && !e.metaKey && !e.ctrlKey && !e.shiftKey && !["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName)) {
        e.preventDefault(); setShowQuickEdit(false); setShowNewSlide((v) => !v); setNewSlidePrompt(""); setNewSlideImage(null);
      }
      // G → gallery view toggle
      if (e.key === "g" && !e.metaKey && !e.ctrlKey && !e.shiftKey && !["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName)) {
        e.preventDefault(); setGallery((v) => !v);
      }
      // T → hide/show the session edge bar (Present only; no modifiers; not
      // in a text field; not while a dialog is open). Memory only (v13.80).
      // A held key (e.repeat) toggles once. No action while the Presenter View or
      // the gallery covers the slide (the bar is hidden there: no feedback).
      if (fullscreen && (e.key === "t" || e.key === "T") && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && VELA_OPEN_CHROME.modals.size === 0 && !sessionDialogOpenRef.current && !showPresenterViewRef.current && !showGalleryRef.current) {
        const ae = document.activeElement;
        if (!(ae && (["INPUT", "TEXTAREA", "SELECT"].includes(ae.tagName) || ae.isContentEditable))) {
          e.preventDefault(); if (e.repeat) return; setSessionBarHidden((v) => { VELA_SESSION_BAR.hidden = !v; return !v; }); return;
        }
      }
      // C → show/hide the clock chip (Present only). No modifiers, so Ctrl/Cmd+C
      // (slide copy) keeps working; not in a text field; not while a dialog is open.
      // A held key (e.repeat) toggles once. No action while the Presenter View or
      // the gallery covers the slide (the chip is hidden there: no feedback).
      if (fullscreen && (e.key === "c" || e.key === "C") && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && VELA_OPEN_CHROME.modals.size === 0 && !sessionDialogOpenRef.current && !showPresenterViewRef.current && !showGalleryRef.current) {
        const ae = document.activeElement;
        if (!(ae && (["INPUT", "TEXTAREA", "SELECT"].includes(ae.tagName) || ae.isContentEditable))) {
          e.preventDefault(); if (!e.repeat) toggleClock(); return;
        }
      }
      // S → presenter view toggle (Present mode only)
      if (fullscreen && e.key === "s" && !e.metaKey && !e.ctrlKey && !e.shiftKey && !["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName)) {
        e.preventDefault(); setPresenterView((v) => !v);
      }
      // Shift+E → toggle inline edit while presenting (Present mode only). Kept
      // distinct from plain 'e' (AI quick-edit dialog). Toasts the new state
      // since the key, unlike the ✎ button, has no persistent visual cue.
      if (fullscreen && e.key === "E" && e.shiftKey && !e.metaKey && !e.ctrlKey && !["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName)) {
        e.preventDefault(); setPresentEdit((v) => { showNavToast(v ? "Edit mode OFF" : "Edit mode ON"); return !v; });
      }
      // An open AI Edit dock / box closes first; Present and the Presenter View stay.
      // (The gallery hides the dock, so with the gallery open Esc closes the gallery first.)
      if (e.key === "Escape" && fullscreen && showQuickEditRef.current && !showGalleryRef.current && VELA_OPEN_CHROME.modals.size === 0) { e.preventDefault(); closeAiEdit(); return; }
      // An open Present TOC panel closes first; Present stays.
      if (e.key === "Escape" && fullscreen && VELA_OPEN_CHROME.panels.size > 0) { e.preventDefault(); window.dispatchEvent(new Event("vela-close-panel")); return; }
      if (e.key === "Escape" && showGalleryRef.current) { e.preventDefault(); setGallery(false); return; }
      if (e.key === "Escape" && showPresenterViewRef.current) { e.preventDefault(); setPresenterView(false); return; }
      // Esc leaves Present mode. Browser fullscreen normally does this itself, but in a
      // sandboxed iframe (Claude.ai artifact) requestFullscreen fails, so the key lands here.
      // An open modal takes Esc first (it closes on the same keydown).
      // A story slide zoomed on an image: Esc zooms out to the grid first and Present stays.
      // Then a Present detour bar: Esc goes back to the return slide, and Present stays.
      if (e.key === "Escape" && fullscreen && VELA_OPEN_CHROME.modals.size === 0 && storyEscRef.current()) { e.preventDefault(); return; }
      if (e.key === "Escape" && fullscreen && VELA_OPEN_CHROME.modals.size === 0 && detourBackRef.current()) { e.preventDefault(); return; }
      if (e.key === "Escape" && fullscreen && VELA_OPEN_CHROME.modals.size === 0) { e.preventDefault(); stopAlternatives(); dispatch({ type: "SET_FULLSCREEN", value: false }); return; }
      // Ctrl+C → copy ALL selected slides (multi-select) to system clipboard,
      // in slide order. Falls back to the active slide when nothing is multi-selected.
      if ((e.ctrlKey || e.metaKey) && e.key === "c" && slidesRef.current.length > 0 && !["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName) && !window.getSelection()?.toString()) {
        const curSlides = slidesRef.current;
        const realIdx = fullscreen && presOffset ? slideIndex - presOffset : slideIndex;
        const multi = (state.selectedSlideIndices && state.selectedSlideIndices.length) ? [...state.selectedSlideIndices].sort((a, b) => a - b) : [realIdx];
        const toCopy = multi.filter((i) => i >= 0 && i < curSlides.length).map((i) => curSlides[i]);
        if (toCopy.length > 0) {
          e.preventDefault();
          velaClipboardWriteSlides(toCopy).then((ok) => { if (ok) showNavToast(toCopy.length > 1 ? `${toCopy.length} slides copied` : "Slide copied"); });
        }
      }
      // Ctrl+V → paste slide(s) from system clipboard, inserted sequentially after
      // the active slide (order preserved). Accepts old single-slide clipboards too.
      if ((e.ctrlKey || e.metaKey) && e.key === "v" && !["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName)) {
        velaClipboardReadSlides().then((arr) => {
          if (!arr || arr.length === 0) return;
          const realIdx = fullscreen && presOffset ? slideIndex - presOffset : slideIndex;
          const insertAt = slides.length === 0 ? 0 : realIdx + 1;
          dispatch({ type: "INSERT_SLIDES", id: concept.id, index: insertAt, slides: arr });
          dispatch({ type: "SET_SLIDE_INDEX", index: insertAt + arr.length - 1 });
          showNavToast(arr.length > 1 ? `${arr.length} slides pasted` : "Slide pasted");
        });
      }
      // Present (v13.83): Del / Backspace delete the current slide, H hides it
      // (H on a hidden slide, e.g. a detour, shows it again and stays). One undo
      // step each, then an undo toast. Main Present view only: the gallery and
      // the Presenter View keep the Del path below. The deck index removes the
      // title-card offset. Ignored with Ctrl/Cmd/Alt (and Shift for H), in a text
      // field, or while a dialog or zoom is open; a held key acts once.
      if (fullscreen && !showGalleryRef.current && !showPresenterViewRef.current && (e.key === "Delete" || e.key === "Backspace" || e.key === "h" || e.key === "H")) {
        const hide = e.key === "h" || e.key === "H";
        const ae = document.activeElement;
        if (studentRef.current) return; // student mode: no editing (as E)
        if (e.ctrlKey || e.metaKey || e.altKey || (hide && e.shiftKey) || VELA_OPEN_CHROME.modals.size > 0 || VELA_OPEN_CHROME.zooms.size > 0 || sessionDialogOpenRef.current || (ae && (["INPUT", "TEXTAREA", "SELECT"].includes(ae.tagName) || ae.isContentEditable))) return;
        e.preventDefault();
        if (e.repeat) return;
        const cur = presSlides[slideIndex];
        if (!cur) return;
        if (cur._virtual) { showNavToast("Title card — nothing to remove"); return; }
        const real = slideIndex - presOffset;
        if (real < 0 || real >= slides.length) return;
        const mark = { before: lanes, at: { id: concept.id, index: slideIndex }, detour: detourRef.current, kept: detourKeptRef.current };
        if (hide && cur.hidden) {
          // A jump slide shown again: a normal visible slide (slide number, pace).
          setDetour((d) => d && d.at && d.at.id === concept.id && d.at.index === slideIndex ? { ...d, at: { ...d.at, off: false } } : d);
          setDetourKept(null);
          dispatch({ type: "TOGGLE_SLIDE_HIDDEN", id: concept.id, index: real });
          showUndoToast("Slide shown", mark);
          return;
        }
        // Never remove the last visible slide of the presentation.
        if (!cur.hidden && !slides.some((s, i) => i !== real && !s.hidden) && !mods.some((m) => m.id !== concept.id && m.firstVisible >= 0)) {
          showNavToast("Can't remove the last visible slide"); return;
        }
        // Land on the next visible slide (across modules, like →), else on the
        // previous one (like ←). A delete moves the later slides up by one.
        const shift = hide ? 0 : 1;
        let land = null;
        for (let i = real + 1; i < slides.length && !land; i++) if (!slides[i].hidden) land = { id: concept.id, index: i - shift + presOffset };
        if (!land) {
          let ti = curIdx + 1;
          while (ti < mods.length && !mods[ti].presentCard && mods[ti].firstVisible < 0) ti++;
          if (ti < mods.length) land = { id: mods[ti].id, index: mods[ti].presentCard ? 0 : mods[ti].firstVisible };
        }
        for (let i = real - 1; i >= 0 && !land; i--) if (!slides[i].hidden) land = { id: concept.id, index: i + presOffset };
        if (!land && presOffset) land = { id: concept.id, index: 0 };
        if (!land) {
          let ti = curIdx - 1;
          while (ti >= 0 && !mods[ti].presentCard && mods[ti].lastVisible < 0) ti--;
          if (ti >= 0) land = { id: mods[ti].id, index: mods[ti].lastVisible >= 0 ? mods[ti].lastVisible + (mods[ti].presentCard ? 1 : 0) : 0 };
        }
        if (!land) land = { id: concept.id, index: Math.max(0, slideIndex - shift) };
        setDetour((d) => d && { ...d, at: null }); // the bar stays while its return slide exists
        dispatch(hide ? { type: "TOGGLE_SLIDE_HIDDEN", id: concept.id, index: real } : { type: "REMOVE_SLIDE", id: concept.id, index: real });
        if (land.id !== concept.id) dispatch({ type: "SELECT", id: land.id });
        dispatch({ type: "SET_SLIDE_INDEX", index: land.index });
        showUndoToast(hide ? "Slide hidden" : "Slide deleted", mark);
        return;
      }
      // Delete key → remove current slide (not in input/textarea)
      if (e.key === "Delete" && slides.length > 0 && !["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName)) {
        e.preventDefault();
        dispatch({ type: "REMOVE_SLIDE", id: concept.id, index: slideIndex });
        dispatch({ type: "SET_SLIDE_INDEX", index: Math.max(0, slideIndex - 1) });
      }
      // Shift+I: quick improve current slide (same as ✨ on single slide)
      if (e.key === "I" && e.shiftKey && !e.metaKey && !e.ctrlKey && slides.length > 0 && !improving && !altLoading && aiOk) { e.preventDefault(); runImproveRef.current?.(null, "slide"); }
    };
    window.addEventListener("keydown", handler); return () => window.removeEventListener("keydown", handler);
  }, [slideIndex, slides, presSlides, fullscreen, dispatch, concept.id, flatModules, showNavToast, stopAll, altLoading, alternatives, altOriginal, fontScale, state.selectedSlideIndices, reviewCycle, lanes]);

  // ── Browser back button → exit fullscreen instead of leaving the page ──
  useEffect(() => {
    if (fullscreen) {
      history.pushState({ velaFullscreen: true }, "");
      const onPop = () => { dispatch({ type: "SET_FULLSCREEN", value: false }); };
      window.addEventListener("popstate", onPop);
      return () => window.removeEventListener("popstate", onPop);
    }
  }, [fullscreen, dispatch]);

  // ── Browser Fullscreen API sync ──
  useEffect(() => {
    if (!fullscreen) {
      // Exiting Vela fullscreen → exit browser fullscreen if active
      if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
      return;
    }
    // The product tour uses Vela's stable in-app stage and must not depend on
    // browser Fullscreen API permission or timing.
    const demoStage = document.documentElement?.dataset.velaDemoRunning === "true";
    // Entering Vela fullscreen → request browser fullscreen
    const el = containerRef.current || document.documentElement;
    if (!demoStage && !document.fullscreenElement) {
      // Try requestFullscreen — may fail in sandboxed iframes (artifacts), that's OK
      el.requestFullscreen?.().catch(() => {});
    }
    // Listen for browser-level fullscreen exit (e.g. user presses Esc at browser level)
    // The browser eats that Esc, so the keydown handler never sees it. Apply the same
    // layering here: a zoom, gallery or presenter view closes first and Present stays.
    const onFsChange = () => {
      if (document.fullscreenElement || !fullscreen) return;
      if (sessionDialogOpenRef.current) { setSessionDialogOpen(false); return; } // browser Esc: the session dialog closes first
      if (showQuickEditRef.current && !showGalleryRef.current) { setShowQuickEdit(false); setQuickEditImage(null); return; } // then the AI Edit dock / box
      if (VELA_OPEN_CHROME.zooms.size > 0) { window.dispatchEvent(new Event("vela-close-zoom")); return; }
      if (VELA_OPEN_CHROME.panels.size > 0) { window.dispatchEvent(new Event("vela-close-panel")); return; }
      if (showGalleryRef.current) { setGallery(false); return; }
      if (showPresenterViewRef.current) { setPresenterView(false); return; }
      if (storyEscRef.current()) return;
      if (detourBackRef.current()) return; // then the detour bar: Back, Present stays
      dispatch({ type: "SET_FULLSCREEN", value: false });
    };
    document.addEventListener("fullscreenchange", onFsChange);
    return () => document.removeEventListener("fullscreenchange", onFsChange);
  }, [fullscreen, dispatch]);

  // ── Scroll wheel navigation (medium sensitivity, crosses modules like arrows) ──
  const scrollAccum = useRef(0);
  const scrollTimer = useRef(null);
  const SCROLL_THRESHOLD = 120; // ~1 notch on most mice
  useEffect(() => {
    const el = containerRef.current;
    // No guard on an empty module: the wheel must still leave it (as the keys do).
    if (!el) return;
    const handler = (e) => {
      if (["INPUT", "TEXTAREA"].includes(document.activeElement?.tagName)) return;
      // A modal over the slide (session dialog, any ModalBackdrop) owns the wheel.
      if (sessionDialogOpenRef.current || e.target.closest?.("[data-vela-modal]")) return;
      if (presentGridKeyRef.current) return; // the Present result grid scrolls; the slide behind it stays
      if (!fullscreen && e.target.closest?.("[data-scroll-container]")) return;
      // Present: a scroll area of an overlay (Presenter View column, notes)
      // scrolls when it can; elsewhere the wheel changes slides.
      if (fullscreen) { const sc = e.target.closest?.("[data-scroll-container]"); if (sc && sc.scrollHeight > sc.clientHeight + 1) return; }
      if (e.target.closest?.("[data-teacher-panel]")) return;
      e.preventDefault();
      scrollAccum.current += e.deltaY;
      clearTimeout(scrollTimer.current);
      scrollTimer.current = setTimeout(() => { scrollAccum.current = 0; }, 200);
      if (Math.abs(scrollAccum.current) >= SCROLL_THRESHOLD) {
        const dir = scrollAccum.current > 0 ? 1 : -1;
        scrollAccum.current = 0;
        // Present: one notch = one arrow key (same path as swipe), so the wheel
        // skips hidden slides and modules with nothing to present, as the keys do.
        if (fullscreen) { presentStep(dir); return; }
        if (storyStepRef.current(dir)) return; // one story step per notch
        const navSlides = fullscreen ? presSlides : slides;
        if (dir > 0) {
          // Scroll down → next slide or cross to next module
          if (navSlides.length > 0 && slideIndex < navSlides.length - 1) {
            dispatch({ type: "SET_SLIDE_INDEX", index: slideIndex + 1 });
          } else {
            const mods = flatModules();
            const curIdx = mods.findIndex((m) => m.id === concept.id);
            if (curIdx >= 0 && curIdx + 1 < mods.length) {
              const next = mods[curIdx + 1];
              dispatch({ type: "SELECT", id: next.id });
              dispatch({ type: "SET_SLIDE_INDEX", index: 0 });
              const changedLane = next.laneId !== mods[curIdx].laneId;
              showNavToast(next.title, changedLane ? next.laneTitle : null);
            }
          }
        } else {
          // Scroll up → prev slide or cross to prev module
          if (navSlides.length > 0 && slideIndex > 0) {
            storyEnterBack();
            dispatch({ type: "SET_SLIDE_INDEX", index: slideIndex - 1 });
          } else {
            const mods = flatModules();
            const curIdx = mods.findIndex((m) => m.id === concept.id);
            if (curIdx >= 0 && curIdx - 1 >= 0) {
              const prev = mods[curIdx - 1];
              storyEnterBack();
              dispatch({ type: "SELECT", id: prev.id });
              const prevPresOffset = prev.presentCard && fullscreen ? 1 : 0;
              dispatch({ type: "SET_SLIDE_INDEX", index: Math.max(0, (prev.slideCount || 1) - 1 + prevPresOffset) });
              const changedLane = prev.laneId !== mods[curIdx].laneId;
              showNavToast(prev.title, changedLane ? prev.laneTitle : null);
            }
          }
        }
      }
    };
    el.addEventListener("wheel", handler, { passive: false });
    return () => el.removeEventListener("wheel", handler);
  }, [slideIndex, slides.length, presSlides, fullscreen, dispatch, concept.id, flatModules, showNavToast]);

  const addSlide = () => { dispatch({ type: "ADD_SLIDE", id: concept.id, slide: { blocks: [{ type: "heading", text: "New Slide", size: "2xl" }] } }); dispatch({ type: "SET_SLIDE_INDEX", index: slides.length }); };

  // ── Quick Edit (single slide, prompt-based) ──
  const runQuickEdit = async () => {
    // The deck index: in Present, slideIndex counts the title card (presOffset).
    // The edit belongs to the slide where it started (module id + slide object).
    const real = slideIndex - presOffset;
    const origin = real >= 0 ? slides[real] : null;
    const originId = concept.id;
    if (!aiOk || !quickEditPrompt.trim() || quickEditing || !origin) return;
    const operationEpoch = state._deckEpoch;
    const operationOwner = claimOperation("quickEdit");
    const operationIsCurrent = () => ownsOperation("quickEdit", operationOwner, operationEpoch);
    setQuickEditing(true);
    dispatch({ type: "SET_AI_WORK", value: { itemId: concept.id, slideIdx: slideIndex } }); // CR5
    try {
      const layoutStats = computeSlideLayoutStats(slideRef.current);
      const result = await quickEditSlide(origin, concept.title, real + 1, slides.length, quickEditPrompt.trim(), branding, guidelines, quickEditImage?.base64 || null, layoutStats);
      if (!operationIsCurrent()) return;
      if (result) {
        // Find the origin slide again in the live lanes, by identity
        // (detourReturnFind). Gone or replaced while the AI worked: drop the
        // result. It must never go to another slide.
        const live = lanesRef.current;
        const found = detourReturnFind(live, { id: originId, slide: origin });
        if (!found) {
          // Present: the Present toast; the editor: its own toast (paste-notice).
          showNavToast("Slide changed — AI edit discarded", null, !fullscreenRef.current);
          setShowQuickEdit(false); setQuickEditPrompt(""); setQuickEditImage(null);
          return;
        }
        if (quickEditImage) replacePastedImage(result, quickEditImage.preview);
        const ts = new Date().toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
        const logEntry = `[✏️ ${ts}] prompt: "${quickEditPrompt.trim()}"${quickEditImage ? " 📎" : ""}`;
        const existing = origin?.notes?.trim() || "";
        result.notes = existing ? `${existing}\n${logEntry}` : logEntry;
        setRevealKey(`qe-${Date.now()}`);
        // UPDATE_SLIDE runs sanitizeSlide on the result (part-reducer.jsx).
        dispatch({ type: "UPDATE_SLIDE", id: originId, index: found.raw, patch: result });
        // Present: undo toast; the undo goes to the origin slide (Present index), to show it restored.
        if (fullscreenRef.current) showUndoToast("Slide updated", { before: live, at: { id: originId, index: found.idx }, detour: detourRef.current, kept: detourKeptRef.current });
        setShowQuickEdit(false);
        setQuickEditPrompt("");
        setQuickEditImage(null);
      }
    } catch (e) {
      console.error("Quick edit failed:", e);
    } finally {
      if (operationIsCurrent()) {
        setQuickEditing(false);
        dispatch({ type: "SET_AI_WORK", value: null }); // CR5
        setTimeout(() => { if (operationIsCurrent()) setRevealKey(null); }, 1200);
      }
    }
  };

  // ── Block-Targeted Edit (single block, prompt-based) ──
  // slot = [key, array, index] from SlideContent's blockSlot: a cols slide
  // numbers its L/R column blocks after `blocks`, so the edit goes to that array.
  const runBlockEdit = async (blockIndex, prompt, slot) => {
    const key = slot && (slot[0] === "L" || slot[0] === "R") ? slot[0] : "blocks";
    const j = key === "blocks" ? blockIndex : slot[2];
    if (!prompt || blockEditing || !slides[slideIndex]?.[key]?.[j]) return;
    const operationEpoch = state._deckEpoch;
    const operationOwner = claimOperation("blockEdit");
    const operationIsCurrent = () => ownsOperation("blockEdit", operationOwner, operationEpoch);
    setBlockEditing(true);
    dispatch({ type: "SET_AI_WORK", value: { itemId: concept.id, slideIdx: slideIndex } }); // CR5
    try {
      const newBlocks = await blockEditSlide(
        slides[slideIndex], j, prompt,
        concept.title, slideIndex + 1, slides.length, branding, guidelines, key
      );
      if (!operationIsCurrent()) return;
      if (newBlocks && newBlocks.length > 0) {
        const curBlocks = [...(slides[slideIndex][key] || [])];
        curBlocks.splice(j, 1, ...newBlocks);
        const ts = new Date().toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
        const logEntry = `[🎯 ${ts}] ${key === "blocks" ? "block" : key}[${j}] "${prompt}"`;
        const existing = slides[slideIndex]?.notes?.trim() || "";
        setRevealKey(`be-${Date.now()}`);
        dispatch({ type: "UPDATE_SLIDE", id: concept.id, index: slideIndex, patch: { [key]: curBlocks, notes: existing ? `${existing}\n${logEntry}` : logEntry }, merge: true });
      }
    } catch (e) {
      console.error("Block edit failed:", e);
    } finally {
      if (operationIsCurrent()) {
        setBlockEditing(false);
        dispatch({ type: "SET_AI_WORK", value: null }); // CR5
        setTimeout(() => { if (operationIsCurrent()) setRevealKey(null); }, 1200);
      }
    }
  };

  // ── Generate New Slide (prompt-based) ──
  const runNewSlide = async () => {
    if (!aiOk || !newSlidePrompt.trim() || newSlideGenerating) return;
    const operationEpoch = state._deckEpoch;
    const operationOwner = claimOperation("newSlide");
    const operationIsCurrent = () => ownsOperation("newSlide", operationOwner, operationEpoch);
    setNewSlideGenerating(true);
    dispatch({ type: "SET_AI_WORK", value: { itemId: concept.id, slideIdx: slides.length } }); // CR5 (future new-slide index)
    try {
      const result = await generateSlide(concept.title, slides.length, newSlidePrompt.trim(), branding, guidelines, newSlideImage?.base64 || null);
      if (!operationIsCurrent()) return;
      if (result) {
        if (newSlideImage) replacePastedImage(result, newSlideImage.preview);
        const ts = new Date().toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
        const logEntry = `[➕ ${ts}] prompt: "${newSlidePrompt.trim()}"${newSlideImage ? " 📎" : ""}`;
        result.notes = result.notes?.trim() ? `${result.notes.trim()}\n${logEntry}` : logEntry;
        dispatch({ type: "ADD_SLIDE", id: concept.id, slide: result });
        dispatch({ type: "SET_SLIDE_INDEX", index: slides.length });
        setRevealKey(`ns-${Date.now()}`);
        setShowNewSlide(false);
        setNewSlidePrompt("");
        setNewSlideImage(null);
      }
    } catch (e) {
      console.error("Generate slide failed:", e);
    } finally {
      if (operationIsCurrent()) {
        setNewSlideGenerating(false);
        dispatch({ type: "SET_AI_WORK", value: null }); // CR5
        setTimeout(() => { if (operationIsCurrent()) setRevealKey(null); }, 1200);
      }
    }
  };

  const runImprove = async (prompt, scopeOverride) => {
    if (improving) { stopImprove(); return; }
    if (!aiOk) return;
    const operationEpoch = state._deckEpoch;
    const operationOwner = claimOperation("improve");
    const operationIsCurrent = () => ownsOperation("improve", operationOwner, operationEpoch);
    improveCancelRef.current = false;
    setShowImproveInput(false);
    const scope = scopeOverride || improveScope;

    // Build job list based on scope: [{itemId, itemTitle, slideIdx, slideData}]
    let jobs = [];
    if (scope === "slide" && slides.length > 0) {
      jobs = [{ itemId: concept.id, itemTitle: concept.title, slideIdx: slideIndex, slideData: slides[slideIndex] }];
    } else if (scope === "all") {
      for (const lane of lanes) {
        for (const item of lane.items) {
          (item.slides || []).forEach((s, i) => jobs.push({ itemId: item.id, itemTitle: item.title, slideIdx: i, slideData: s }));
        }
      }
    } else if (scope === "section" && currentLane) {
      for (const item of currentLane.items) {
        (item.slides || []).forEach((s, i) => jobs.push({ itemId: item.id, itemTitle: item.title, slideIdx: i, slideData: s }));
      }
    } else {
      // "module" — all slides of current concept
      slides.forEach((s, i) => jobs.push({ itemId: concept.id, itemTitle: concept.title, slideIdx: i, slideData: s }));
    }
    if (jobs.length === 0) return;

    try {
      // Improve uses computeSlideLayoutStats (not a screenshot), so html2canvas
      // is not needed here — loading it would hang the desktop (CDN blocked).
      // Snapshot all slides being improved for before/after comparison
      const snapshots = {};
      jobs.forEach((j) => { snapshots[`${j.itemId}-${j.slideIdx}`] = JSON.parse(JSON.stringify(j.slideData)); });
      setBeforeSlides(snapshots);
      setShowBefore(false);
      setCapturedThumb(null);
      setImproving({ current: 0, total: jobs.length, status: "Starting..." });
      let successes = 0, failures = 0;

      for (let j = 0; j < jobs.length; j++) {
        if (improveCancelRef.current || !operationIsCurrent()) break;
        const job = jobs[j];
        // CR5: mark the active job's slide as the one Vera is working on — the scan
        // shows only when THIS job's slide is the one currently on screen (batch
        // never mass-animates off-screen slides).
        dispatch({ type: "SET_AI_WORK", value: { itemId: job.itemId, slideIdx: job.slideIdx } });
        setImproving({ current: j + 1, total: jobs.length, status: `Reviewing ${job.itemTitle} #${job.slideIdx + 1}...` });

        // Measure layout in a hidden offscreen host — Improve no longer navigates
        // the visible view, so it keeps running while the user browses elsewhere.
        const layoutStats = await measureSlideLayout(job.slideData);
        if (improveCancelRef.current || !operationIsCurrent()) break;

        try {
          const improved = await improveSlide(null, job.slideData, job.itemTitle, job.slideIdx + 1, (scope === "section" ? jobs.length : slides.length), prompt, branding, guidelines, layoutStats);
          if (improveCancelRef.current || !operationIsCurrent()) break;
          // Don't clobber a slide the user (or another action) changed while we worked,
          // and skip ones whose module/slide was removed meanwhile.
          const cur = findItem(lanesRef.current, job.itemId)?.slides?.[job.slideIdx];
          if (!cur) {
            failures++;
            setImproving({ current: j + 1, total: jobs.length, status: `⚠ ${job.itemTitle} #${job.slideIdx + 1} gone — skipping` });
            await new Promise((r) => setTimeout(r, 1200));
            if (!operationIsCurrent()) break;
            continue;
          }
          if (JSON.stringify(cur) !== JSON.stringify(snapshots[`${job.itemId}-${job.slideIdx}`])) {
            setImproving({ current: j + 1, total: jobs.length, status: `↪ ${job.itemTitle} #${job.slideIdx + 1} edited — skipping` });
            await new Promise((r) => setTimeout(r, 1200));
            if (!operationIsCurrent()) break;
            continue;
          }
          console.log(`[IMPROVE] ${job.itemTitle} #${job.slideIdx + 1} → bg=${improved.bg || "(none)"} bgGradient=${improved.bgGradient || "(none)"} color=${improved.color || "(none)"}`);
          // Animate the reveal only when the improved slide is the one on screen.
          if (job.itemId === conceptIdRef.current && job.slideIdx === slideIndexRef.current) setRevealKey(`${job.itemId}-${job.slideIdx}-${Date.now()}`);
          dispatch({ type: "UPDATE_SLIDE", id: job.itemId, index: job.slideIdx, patch: improved });
          successes++;

          setImproving({ current: j + 1, total: jobs.length, status: `${job.itemTitle} #${job.slideIdx + 1} ✓ improved` });
          await new Promise((r) => setTimeout(r, 800));
          if (!operationIsCurrent()) break;
        } catch (slideErr) {
          if (!operationIsCurrent()) break;
          failures++;
          console.warn(`Improve failed for ${job.itemTitle} #${job.slideIdx + 1}:`, slideErr?.message || slideErr);
          setImproving({ current: j + 1, total: jobs.length, status: `⚠ ${job.itemTitle} #${job.slideIdx + 1} failed — skipping` });
          await new Promise((r) => setTimeout(r, 1500));
          if (!operationIsCurrent()) break;
        }
      }
      if (!operationIsCurrent()) return;
      setMeasureSlide(null);
      dispatch({ type: "SET_AI_WORK", value: null }); // CR5: batch done — clear the scan

      // Background-friendly: leave the user wherever they navigated — don't snap the view back.
      setImproving(failures > 0 ? { current: jobs.length, total: jobs.length, status: `Done — ${successes}✓ ${failures}⚠` } : null);
      if (failures > 0) setTimeout(() => { if (operationIsCurrent()) setImproving(null); }, 3000);
      setCapturedThumb(null);
      setTimeout(() => { if (operationIsCurrent()) setRevealKey(null); }, 1200);
    } catch (e) {
      console.error("Improve setup error:", e);
      if (operationIsCurrent()) {
        setImproving(null);
        setCapturedThumb(null);
        setRevealKey(null);
        dispatch({ type: "SET_AI_WORK", value: null }); // CR5
      }
    }
  };
  runImproveRef.current = runImprove;

  // ── Alternatives ──
  const runAlternatives = async () => {
    if (!aiOk || altLoading || !slides[slideIndex]) return;
    const operationEpoch = state._deckEpoch;
    const operationOwner = claimOperation("alternatives");
    const operationIsCurrent = () => ownsOperation("alternatives", operationOwner, operationEpoch);
    altCancelRef.current = false;
    setAltLoading(true);
    setAlternatives(null);
    setAltPreview(null);
    dispatch({ type: "SET_AI_WORK", value: { itemId: concept.id, slideIdx: slideIndex } });
    try {
      const el = slideRef.current;
      if (!el) return;
      // Use the fail-safe loader so the desktop (CDN-blocked) doesn't hang;
      // without html2canvas we send no screenshot and rely on layout stats.
      const h2c = await loadHtml2Canvas();
      if (!operationIsCurrent()) return;
      // No screenshot of the narrow (portrait) view: the AI edits the 16:9 slide.
      const base64 = h2c && !el.querySelector("[data-vela-narrow]") ? await captureSlide(el, h2c) : null;
      if (altCancelRef.current || !operationIsCurrent()) return;

      const slideJson = slides[slideIndex];
      const layoutStats = computeSlideLayoutStats(el);
      const alts = ALT_DIRECTIONS.map((d) => ({ slide: null, label: d.label, emoji: d.emoji, error: null }));
      setAlternatives([...alts]);

      // Sequential to avoid rate limits — progressive display as each lands
      for (let i = 0; i < ALT_DIRECTIONS.length; i++) {
        if (altCancelRef.current || !operationIsCurrent()) break;
        try {
          const result = await generateAlternative(base64, slideJson, concept.title, slideIndex + 1, slides.length, ALT_DIRECTIONS[i].prompt, branding, guidelines, layoutStats);
          if (!operationIsCurrent()) break;
          alts[i] = { slide: result, label: ALT_DIRECTIONS[i].label, emoji: ALT_DIRECTIONS[i].emoji, error: null };
        } catch (e) {
          if (!operationIsCurrent()) break;
          alts[i] = { slide: null, label: ALT_DIRECTIONS[i].label, emoji: ALT_DIRECTIONS[i].emoji, error: e?.message || "failed" };
        }
        if (!altCancelRef.current && operationIsCurrent()) setAlternatives([...alts]);
      }
    } catch (e) {
      dbg("Alternatives error:", e);
    } finally {
      if (operationIsCurrent()) {
        setAltLoading(false);
        dispatch({ type: "SET_AI_WORK", value: null });
      }
    }
  };

  // Apply a variant live to the slide but keep the grid open, so the user can click
  // through each variant and see it full-size before settling. Snapshot the original
  // once (on first apply) so the Original tile can revert.
  const applyAlternative = (i) => {
    const alt = alternatives?.[i];
    if (!alt?.slide) return;
    setAltOriginal((prev) => prev ?? slides[slideIndex]);
    setRevealKey(`alt-${Date.now()}`);
    dispatch({ type: "UPDATE_SLIDE", id: concept.id, index: slideIndex, patch: alt.slide });
    setAltPreview(i);
    setTimeout(() => setRevealKey(null), 1200);
  };
  // Revert to the pre-variant snapshot, keeping the grid open.
  const revertToOriginal = () => {
    if (altOriginal == null) { setAltPreview(null); return; }
    setRevealKey(`alt-orig-${Date.now()}`);
    dispatch({ type: "UPDATE_SLIDE", id: concept.id, index: slideIndex, patch: altOriginal });
    setAltPreview(null);
    setTimeout(() => setRevealKey(null), 1200);
  };
  // Clear alternatives when slide changes
  useEffect(() => {
    clearOwnedAiWork("alternatives");
    altCancelRef.current = true;
    setAlternatives(null);
    setAltLoading(false);
    setAltPreview(null);
    setAltOriginal(null);
  }, [concept.id, slideIndex]);

  const isStudent = state?.veraMode === "student";
  // Editor toolbar: the story toggle shows only on a slide with >= 2 images.
  // The Present list (hidden images left out): the toggle shows only when Present can step a story.
  const editStoryImages = fullscreen ? 0 : storyImageList(slides[slideIndex], true).length;
  const editStoryOn = slides[slideIndex]?.story === true;
  // Slide toolbar labels, left to right; auto-compact hides them from the right.
  const tbRef = useRef(null);
  const [tbFontGen, setTbFontGen] = useState(0);
  useEffect(() => { let live = true; document.fonts?.ready?.then(() => { if (live) setTbFontGen((g) => g + 1); }); return () => { live = false; }; }, []);
  const tbKeys = ["ai", "improve", "variants", "new", "dup", "move", "delete", "review", ...(editStoryImages >= 2 ? ["story"] : []), ...(editStoryImages >= 2 && editStoryOn ? ["preview"] : []), "overview"];
  const tbHide = useToolbarCompact(tbRef, `${fullscreen}|${slides.length > 0}|${isMobile}|${tbKeys.join()}|${!!improving}|${!!altLoading}|${tbFontGen}`);
  const tbShow = (k) => !isMobile && tbKeys.indexOf(k) < tbKeys.length - tbHide;
  const tbAria = (k, label) => (isMobile || tbShow(k)) ? undefined : label;
  const tbCompact = !isMobile && tbHide === tbKeys.length + 1;
  const tbWrap = tbHide > (isMobile ? 0 : tbKeys.length + 1);
  const tbPad = tbCompact ? `5px ${TB_COMPACT_PAD_X}px` : "5px 12px";

  // Hidden offscreen host used to measure a slide's layout without disturbing the
  // visible view, so Improve can run in the background across navigation.
  const measureHarness = measureSlide ? (
    <div aria-hidden style={{ position: "fixed", left: -99999, top: 0, width: VIRTUAL_W, pointerEvents: "none", opacity: 0, zIndex: -1 }}>
      <ThumbNoZoomContext.Provider value={true}><VirtualSlide slide={measureSlide} index={0} total={1} innerRef={measureRef} branding={branding} /></ThumbNoZoomContext.Provider>
    </div>
  ) : null;

  // Present toasts. With the Presenter View open they render inside it (it
  // covers the Present overlay), so they stay visible there.
  const presentToasts = <>
        {navToast && <div className={navToast.phase === "in" ? "nav-toast-in" : "nav-toast-out"} style={{ position: "absolute", bottom: 20, left: 0, right: 0, display: "flex", justifyContent: "center", zIndex: 20, pointerEvents: "none" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 20px", borderRadius: 8, background: "rgba(0,0,0,0.78)", backdropFilter: "blur(8px)", border: `1px solid ${T.accent}30` }}>
            {navToast.section && <span style={{ fontFamily: FONT.mono, fontSize: 10, color: T.accent, fontWeight: 600, letterSpacing: "0.05em", textTransform: "uppercase" }}>{navToast.section}</span>}
            {navToast.section && <span style={{ color: T.textDim, fontSize: 13 }}>›</span>}
            <span style={{ fontFamily: FONT.display, fontSize: 14, color: "#fff", fontWeight: 600 }}>{navToast.module}</span>
          </div>
        </div>}
        {undoToast && <div data-testid="present-undo-toast" role="status" className={undoToast.phase === "in" ? "nav-toast-in" : "nav-toast-out"} style={{ position: "absolute", bottom: aiDockOn && aiDockLift ? aiDockLift.bottom + aiDockLift.h + 8 : navToast ? 64 : 20, left: 0, right: 0, display: "flex", justifyContent: "center", zIndex: 21, pointerEvents: "none" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "6px 10px 6px 20px", borderRadius: 8, background: "rgba(0,0,0,0.78)", backdropFilter: "blur(8px)", border: `1px solid ${T.accent}30` }}>
            <span data-testid="present-undo-msg" style={{ fontFamily: FONT.display, fontSize: 14, color: "#fff", fontWeight: 600 }}>{undoToast.msg}</span>
            <button data-testid="present-undo-btn" onClick={(e) => { e.stopPropagation(); e.currentTarget.blur(); dispatch({ type: "UNDO" }); }} style={{ pointerEvents: "auto", cursor: "pointer", background: T.accent + "30", border: `1px solid ${T.accent}60`, borderRadius: 6, padding: "3px 10px", fontFamily: FONT.display, fontSize: 13, fontWeight: 600, color: "#fff" }}>Undo</button>
            <span data-testid="present-undo-hint" style={{ fontFamily: FONT.mono, fontSize: 12, color: "rgba(255,255,255,0.6)" }}>{typeof navigator !== "undefined" && /Mac|iPhone|iPad|iPod/.test(navigator.platform || "") ? "⌘Z" : "Ctrl+Z"}</span>
          </div>
        </div>}
  </>;
  const aiBoxProps = { prompt: quickEditPrompt, image: quickEditImage, running: quickEditing, onPrompt: setQuickEditPrompt, onImage: setQuickEditImage, onClearImage: () => setQuickEditImage(null), onApply: runQuickEdit, onClose: closeAiEdit };

  if (fullscreen) return (
    <div ref={containerRef} tabIndex={0} style={{ position: "fixed", inset: 0, zIndex: 9999, background: T.bg, display: "flex", flexDirection: "row", outline: "none" }}>
      {measureHarness}
      <div style={{ flex: 1, position: "relative", display: "flex", flexDirection: "column" }}>
      <div style={{ flex: 1, position: "relative", display: "flex", alignItems: "center", justifyContent: "center", overflow: "hidden" }}>
        {/* Deck-level transition (CR-09): key on slideIndex remounts this wrapper
            on every slide advance, replaying the subtle fade/scale-in defined by
            .slide-transition-fade (part-imports.jsx). Independent of the per-block
            .stg-N stagger reveal inside SlideContent, which keeps working as-is. */}
        <div key={slideIndex} className="slide-transition-fade" style={{ position: "relative", width: "100%", height: "100%" }}>
          <FullscreenSlide key={`deck-${state._deckEpoch}`} slide={presSlides[slideIndex]} index={slideIndex} total={presSlides.length} innerRef={slideRef} branding={presSlides[slideIndex]?._virtual ? null : branding} editable={!isStudent && !presSlides[slideIndex]?._virtual} onEdit={isStudent || presSlides[slideIndex]?._virtual ? undefined : handleSlideEdit} onBlockEdit={isStudent || presSlides[slideIndex]?._virtual ? undefined : runBlockEdit} blockEditing={isStudent ? null : blockEditing} fontScale={fontScale} mode="fill" forceEdit={presentEdit && !isStudent} displayIndex={globalSlideIndex - presOffset} displayTotal={globalSlideTotal} hideSlideNumber={detourOff} story={story} onStoryJump={story ? onStoryJump : undefined} onStoryZoomOut={story ? onStoryZoomOut : undefined} />
          {quickEditing && aiWorkingHere && <div data-testid="present-ai-shimmer" className="vera-thinking" aria-hidden="true" style={{ position: "absolute", inset: 0, pointerEvents: "none", zIndex: 14 }} />}
        </div>
        {/* Session edge bar (v13.80): neutral fill up to the first of YOU / SHOULD
            BE, pace-colour gap between them, white tick = YOU (sessionBarGeom).
            Numbers are clamped percents; colours are static. It
            takes no clicks and hides under the presenter view and the gallery. */}
        {sessionPace && !sessionBarHidden && !showPresenterView && !showGallery && (() => {
          // sessionBarGeom: clamped percent numbers + a static colour key. A dark
          // backing keeps the neutral parts visible on light and dark slides.
          const g = sessionBarGeom(sessionPace);
          if (!g) return null;
          return <div data-testid="present-session-bar" data-pace={g.key} aria-hidden="true" style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 5, zIndex: 15, pointerEvents: "none", background: "rgba(0,0,0,0.35)" }}>
            <div style={{ position: "absolute", left: 0, top: 0, bottom: 0, width: `${g.lo}%`, background: "rgba(255,255,255,0.45)", pointerEvents: "none" }} />
            <div data-testid="present-session-gap" style={{ position: "absolute", top: 0, bottom: 0, left: `min(${g.lo}%, calc(100% - 6px))`, width: `max(6px, ${g.gap}%)`, background: SESSION_PACE_COLORS[g.key], pointerEvents: "none" }} />
            <div data-testid="present-session-you" style={{ position: "absolute", bottom: 0, height: 12, width: 4, boxSizing: "border-box", left: `${g.you}%`, transform: `translateX(-${g.you}%)`, background: "#fff", border: "1px solid rgba(0,0,0,0.75)", pointerEvents: "none" }} />
          </div>;
        })()}
        {/* Clock chip (v13.80, C key): bottom-left twin of the slide-number
            chip. Static colours only; the text is built from numbers by
            fmtClock / fmtCountdown (no deck string). With branding on, it sits
            above the footer strip and a bottom-left logo (presentClockBottom:
            booleans and clamped numbers only; no branding string reaches the
            chip). */}
        {clockOn && !showPresenterView && !showGallery && (() => {
          const branded = !!branding?.enabled && !presSlides[slideIndex]?._virtual;
          const p = sessionPace;
          const tk = p ? (Object.prototype.hasOwnProperty.call(SESSION_PACE_COLORS, p.timeLeftKey) ? p.timeLeftKey : "white") : null;
          const rest = !p ? "" : p.over ? `+${fmtCountdown(p.timeLeftSec)} over` : p.before ? `starts in ${fmtCountdown((sessionLive.start - nowMs) / 1000)}` : `${fmtCountdown(p.timeLeftSec)} left`;
          return <div data-testid="present-clock-chip" data-time-key={tk || undefined} aria-hidden="true" style={{ position: "absolute", left: 24, bottom: presentClockBottom(branded ? branding : null), zIndex: 15, pointerEvents: "none", fontFamily: FONT.mono, fontSize: 15, fontWeight: 600, letterSpacing: "0.04em", lineHeight: 1.3, whiteSpace: "nowrap", color: "#e2e8f0", background: "rgba(0,0,0,0.4)", padding: "4px 12px", borderRadius: 20, opacity: 0.85 }}>
            <span data-testid="present-clock-time">{fmtClock(nowMs)}</span>
            {p && <><span style={{ color: "#94a3b8" }}>{" · "}</span><span data-testid="present-clock-left" style={{ color: SESSION_PACE_COLORS[tk] }}>{rest}</span></>}
          </div>;
        })()}
        {!isMobile && <PresenterTOC slides={presSlides} slideIndex={slideIndex} onJump={(i) => dispatch({ type: "SET_SLIDE_INDEX", index: i })} lanes={lanes} currentConceptId={concept.id} dispatch={dispatch} branding={branding} gridKeyRef={presentGridKeyRef} onDetour={onDetour} />}
                {fontScale !== 1 && <div style={{ position: "absolute", top: 12, right: 16, fontFamily: FONT.mono, fontSize: 13, fontWeight: 700, color: T.accent, background: T.bgPanel + "e0", padding: "3px 10px", borderRadius: 4, border: `1px solid ${T.accent}40`, zIndex: 20, letterSpacing: "0.05em", pointerEvents: "none" }}>FONT {Math.round(fontScale * 100)}%</div>}
        {improving && <div style={{ position: "absolute", bottom: 0, left: 0, right: 0, padding: "10px 20px", background: "rgba(0,0,0,0.82)", backdropFilter: "blur(6px)", display: "flex", alignItems: "center", gap: 12, zIndex: 20 }}>
          <div style={{ fontSize: 18, animation: "spin 1.5s linear infinite", display: "inline-block" }}>✨</div>
          <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ fontFamily: FONT.mono, fontSize: 13, color: "#fff", fontWeight: 700 }}>{improving.status}</div>
            <div style={{ width: "100%", height: 3, background: "rgba(255,255,255,0.2)", borderRadius: 2, overflow: "hidden" }}>
              <div style={{ height: "100%", background: T.accent, borderRadius: 2, width: `${(improving.current / improving.total) * 100}%`, transition: "width 0.3s" }} />
            </div>
          </div>
          <div style={{ fontFamily: FONT.mono, fontSize: 10, color: "rgba(255,255,255,0.5)" }}>{improving.current}/{improving.total}</div>
        </div>}
        {/* Present toolbar: one group, kept faint so it does not distract the
            audience. Pointing at any button shows the whole group. The group
            itself takes no clicks, so the slide under it stays clickable. */}
        <div className={isMobile ? undefined : "vela-fs-toolbar"} style={{ position: "absolute", top: 0, right: 0, width: "100%", height: 0, zIndex: 46 }}>
        {!isMobile && <div className="slide-nav-btn" onClick={() => dispatch({ type: "SET_FULLSCREEN", value: false })} style={{ position: "absolute", top: 16, right: 16, padding: 8 }}><Minimize2 size={18} color="#fff" /></div>}
        {!isMobile && <div data-testid="student-toggle" className="slide-nav-btn" onClick={() => dispatch({ type: "SET_VERA_MODE", mode: isStudent ? "editor" : "student" })} title={isStudent ? "Exit student mode" : "Student mode — Vera teaches"} style={{ position: "absolute", top: 16, right: 52, padding: 8, background: isStudent ? T.accent + "30" : undefined, borderRadius: 6 }}><span style={{ fontSize: 16, color: "#fff" }}>🎓</span></div>}
        {/* Gallery is reached through the view switch (fs-view-switch), so it has no separate icon here. */}
        {!isMobile && <div data-testid="presenter-toggle" className="slide-nav-btn" onClick={() => setPresenterView((v) => !v)} title={showPresenterView ? "Exit presenter view (S)" : "Presenter view — notes, next slide, timer (S)"} style={{ position: "absolute", top: 16, right: 88, padding: 8, background: showPresenterView ? T.accent + "30" : undefined, borderRadius: 6 }}><span style={{ fontSize: 16, color: "#fff" }}>{"\u{1F5D2}\uFE0F"}</span></div>}
        {/* Clock chip toggle (C). A real button; mousedown keeps focus on the
            Present root, so after a click Space / Enter still go to slide
            navigation. With keyboard focus on the button, Space / Enter toggle
            the chip here and stop at the button: the window key handler would
            change the slide and cancel the click. preventDefault: no second
            toggle from the native click. A held key toggles once. */}
        {!isMobile && <button type="button" data-testid="present-clock-toggle" className="slide-nav-btn" aria-pressed={clockOn} aria-label="Clock on slide (C)" title="Clock on slide (C)" onMouseDown={(e) => e.preventDefault()} onClick={toggleClock} onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); e.stopPropagation(); if (!e.repeat) toggleClock(); } }} style={{ position: "absolute", top: 16, right: 124, padding: 8, border: "none", borderRadius: 6, display: "flex", background: clockOn ? T.accent + "30" : undefined }}>{getIcon("Clock", { size: 18, color: "#fff" })}</button>}
        {/* Present Edit toggle (Shift+E): restore inline click-to-edit while
            presenting. Uses the Lucide pencil (SVG), NOT the ✏ emoji, so the
            CR-03 "no edit chrome" test still passes when edit mode is off.
            Hidden in student mode, where editing is disabled by design. */}
        {!isMobile && !isStudent && <div data-testid="present-edit-toggle" className="slide-nav-btn" onClick={() => setPresentEdit((v) => !v)} title={presentEdit ? "Editing on — click text/icons to edit (Shift+E)" : "Edit mode — click text/icons to edit while presenting (Shift+E)"} style={{ position: "absolute", top: 16, right: 160, padding: 8, background: presentEdit ? T.accent + "30" : undefined, borderRadius: 6 }}>{getIcon("edit", { size: 18, color: "#fff" })}</div>}
        {/* CR13: the same view switch as the top bar, left of the icon row. */}
        {!isMobile && <ViewSwitch testid="fs-view-switch" mode={viewMode} onSet={setView} compact onDark style={{ position: "absolute", top: 16, right: VELA_LOCAL_MODE ? 200 : 236 }} />}
        {/* Browser fullscreen toggle removed — Vela fullscreen (F key / minimize button) is sufficient */}
        {!isMobile && !VELA_LOCAL_MODE && <>
          <div className="slide-nav-btn" onClick={() => setShowCinemaTip((v) => !v)} title="Cinema mode — fullscreen in browser" style={{ position: "absolute", top: 16, right: 196, padding: 8 }}><VelaIcon size={18} /></div>
        </>}
        </div>
        {!isMobile && !VELA_LOCAL_MODE && showCinemaTip && <CinemaTip onClose={() => setShowCinemaTip(false)} />}
        {!showPresenterView && presentToasts}
        {detour && (() => {
          // Clear the branding footer strip and a bottom-left logo (the same rule
          // as the clock chip), then the clock chip itself, then any toast.
          // presentClockBottom reads only booleans and clamped numbers.
          const branded = !!branding?.enabled && !presSlides[slideIndex]?._virtual;
          const base = branded ? presentClockBottom(branding) : "20px";
          const lift = (clockOn && !showPresenterView && !showGallery ? 40 : 0) + (navToast ? 44 : 0) + (undoToast ? 44 : 0);
          const bottom = lift ? `calc(${base} + ${lift}px)` : base;
          return <DetourBar title={detourReturnName(lanes, detour.ret)} hints={!isMobile} bottom={bottom} onBack={() => detourBackRef.current()} onKeep={detourKeep} />;
        })()}
        {aiDockOn && <AiEditBox testid="present-ai-dock" boxRef={aiDockRef} {...aiBoxProps} style={{ position: "absolute", right: 20, bottom: aiDockLift ? aiDockLift.bottom : 72, width: 400, maxWidth: "90vw", zIndex: 23 }} />}
        {/* Floating Edit + New Slide cluster — REMOVED from the fullscreen/Present
            view (CR-03): this branch is the audience-facing Present surface, and a
            pencil/+ edit cluster here is edit chrome that must never be visible to
            an audience. Equivalent Quick Edit / New Slide / Improve / Variants
            controls already exist in the non-fullscreen editor's dialog zone and
            SLIDE TOOLBAR strip below — exit Present (F) to reach them. */}
      </div>
      {/* Phone Present bar: previous, slide count, next and exit in one row under
          the slide, in thumb reach. Nothing floats over the slide, and a step
          does not need a swipe across slide content (links, zoom, story tiles). */}
      {isMobile && !showGallery && (() => {
        const virtual = !!presSlides[slideIndex]?._virtual || detourOff;
        const at = globalSlideIndex - presOffset, total = Math.max(1, globalSlideTotal);
        const noPrev = !virtual && at <= 0 && !(presOffset && slideIndex > 0);
        const btn = (dim) => ({ border: "none", background: "transparent", color: "#e2e8f0", opacity: dim ? 0.3 : 0.9, display: "flex", alignItems: "center", justifyContent: "center", padding: 0, cursor: "pointer", touchAction: "manipulation", WebkitTapHighlightColor: "transparent" });
        const keep = (e) => e.preventDefault(); // focus stays on the slide (keyboard)
        return <nav data-testid="present-nav-bar" aria-label="Slide navigation" style={{ flexShrink: 0, position: "relative", display: "flex", alignItems: "stretch", height: 46, boxSizing: "content-box", paddingBottom: "env(safe-area-inset-bottom, 0px)", background: "#0a0f1a", borderTop: "1px solid rgba(255,255,255,0.08)", userSelect: "none", WebkitUserSelect: "none" }}>
          <div aria-hidden="true" style={{ position: "absolute", top: -1, left: 0, height: 2, width: `${Math.min(100, Math.max(0, (at + 1) / total * 100))}%`, background: T.accent, opacity: virtual ? 0 : 0.85 }} />
          <button type="button" data-testid="present-nav-exit" aria-label="Exit Present" title="Exit Present" onMouseDown={keep} onClick={() => dispatch({ type: "SET_FULLSCREEN", value: false })} style={{ ...btn(false), width: 52, opacity: 0.6 }}><Minimize2 size={18} /></button>
          <button type="button" data-testid="present-nav-prev" aria-label="Previous" title="Previous" onMouseDown={keep} onClick={() => goPrev()} style={{ ...btn(noPrev), flex: 1 }}><ChevronLeft size={24} /></button>
          <div data-testid="present-nav-count" aria-live="off" style={{ minWidth: 84, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: FONT.mono, fontSize: 13, fontWeight: 600, color: "#94a3b8", fontVariantNumeric: "tabular-nums", letterSpacing: "0.04em" }}>{virtual ? "\u00b7" : `${at + 1} / ${total}`}</div>
          <button type="button" data-testid="present-nav-next" aria-label="Next" title="Next" onMouseDown={keep} onClick={() => goNext()} style={{ ...btn(!virtual && at + 1 >= total), flex: 1 }}><ChevronRight size={24} /></button>
        </nav>;
      })()}
      </div>
      {isStudent && <StudentPanel state={state} dispatch={dispatch} lanes={lanes} selectedId={concept.id} slideIndex={slideIndex} />}
      {showGallery && <GalleryView lanes={lanes} currentConceptId={concept.id} slideIndex={slideIndex} dispatch={dispatch} onClose={() => setGallery(false)} branding={branding} headerExtra={<ViewSwitch testid="gallery-view-switch" mode={viewMode} onSet={setView} />} />}
      {showPresenterView && (() => {
        let nextIdx = -1;
        for (let i = slideIndex + 1; i < presSlides.length; i++) if (!presSlides[i].hidden) { nextIdx = i; break; }
        // NEXT on a story slide is its next step; after the last step, the next slide.
        const nextStory = story ? storyNext(story, storyN) : null;
        return <PresenterView current={presSlides[slideIndex]} next={nextStory ? presSlides[slideIndex] : nextIdx >= 0 ? presSlides[nextIdx] : null} currentStory={story} nextStory={nextStory || undefined} index={globalSlideIndex - presOffset} total={globalSlideTotal} duration={presSlides[slideIndex]?.duration || 0} elapsed={presentElapsed} branding={branding} onClose={() => setPresenterView(false)} detourReturn={detour ? detourReturnTitle(lanes, detour.ret) : null}
          aiBox={showQuickEdit || quickEditing ? <AiEditBox testid="presenter-ai-box" {...aiBoxProps} style={{ flexShrink: 0 }} /> : null} aiThinking={quickEditing && aiWorkingHere} onAiEdit={isStudent ? undefined : () => aiEditToggleRef.current?.()} toasts={presentToasts}
          sessionCard={{ nowMs, session: sessionLive, pace: sessionPace, estimated: sessionSeq.est.estimated, youNum: sessionSeq.seq[paceIdx]?.num, shouldNum: sessionPace ? sessionSeq.seq[sessionPace.shouldIdx]?.num : undefined, onEditSession: () => setSessionDialogOpen(true) }} />;
      })()}
      {/* Session dialog INSIDE the Present root: App-level modals are outside the
          browser-fullscreen element and would be invisible here. */}
      {sessionDialogOpen && <SessionEndDialog session={sessionLive} stored={!!sanitizeSession(state.session)} lanes={lanes}
        onSet={(s) => { const v = sanitizeSession(s); if (v) dispatch({ type: "SET_SESSION", session: v }); closeSessionDialog(); }}
        onClear={() => { dispatch({ type: "SET_SESSION", session: null }); closeSessionDialog(); }}
        onClose={closeSessionDialog} />}
    </div>
  );

  return (
    <div ref={containerRef} tabIndex={0} className="fade-in" onDragOver={handleImageDragOver} onDragLeave={handleImageDragLeave} onDrop={handleImageDrop} style={{ flex: 1, display: "flex", flexDirection: "column", background: T.bg, borderLeft: isMobile ? "none" : `1px solid ${T.border}`, outline: "none", minWidth: 0 }}>
      {measureHarness}
      {imageDragRect && <div data-testid="image-drop-overlay" style={{ position: "fixed", left: imageDragRect.left, top: imageDragRect.top, width: imageDragRect.width, height: imageDragRect.height, zIndex: 99999, background: "rgba(59,130,246,0.12)", border: `2px dashed ${T.accent}`, boxSizing: "border-box", display: "flex", alignItems: "center", justifyContent: "center", pointerEvents: "none" }}>
        <span style={{ background: T.bgPanel, borderRadius: 12, padding: "16px 28px", fontFamily: FONT.display, fontSize: 18, fontWeight: 700, color: T.text, boxShadow: "0 20px 60px rgba(0,0,0,0.4)" }}>Drop images to add to this slide</span>
      </div>}
      {/* The toast in the editor view: only notices raised for it (image paste). */}
      {navToast?.editor && <div data-testid="paste-notice" role="status" className={navToast.phase === "in" ? "nav-toast-in" : "nav-toast-out"} style={{ position: "fixed", bottom: 24, left: 0, right: 0, display: "flex", justifyContent: "center", zIndex: 1000, pointerEvents: "none" }}>
        <div style={{ padding: "8px 20px", borderRadius: 8, background: "rgba(0,0,0,0.78)", backdropFilter: "blur(8px)", border: `1px solid ${T.accent}30`, fontFamily: FONT.display, fontSize: 14, color: "#fff", fontWeight: 600 }}>{navToast.module}</div>
      </div>}


      {/* ── TOP PANELS — deck-level dialogs from top bar ──── */}
      {showBranding && isMobile && <div style={{ flexShrink: 0 }}><BrandingPanel branding={branding} guidelines={guidelines} dispatch={dispatch} isMobile={isMobile} onClose={() => setShowBranding(false)} /></div>}
      {showImproveInput && <div data-testid="batch-edit-panel" style={{ flexShrink: 0, borderBottom: `1px solid ${T.border}`, background: T.accent + "08", padding: "8px 12px" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 6 }}>
          <span style={{ fontFamily: FONT.mono, fontSize: 10, fontWeight: 700, color: T.accent, letterSpacing: "0.05em" }}>🔄 BATCH EDIT</span>
          <button data-testid="batch-edit-close" onClick={() => setShowImproveInput(false)} style={{ marginLeft: "auto", background: "none", border: "none", color: T.textDim, cursor: "pointer", fontSize: 13, padding: 0 }}>✕</button>
        </div>
        <ScopeSelector icon="🔄" scope={improveScope} setScope={setImproveScope} concept={concept} slideIndex={slideIndex} slides={slides} currentLane={currentLane} lanes={lanes} isMobile={isMobile} />
        <div style={{ display: "flex", gap: 6, alignItems: "center", marginTop: 6 }}>
          <input autoFocus value={improvePrompt} onChange={(e) => setImprovePrompt(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") runImprove(improvePrompt.trim() || null); if (e.key === "Escape") setShowImproveInput(false); }} placeholder="What to change across slides? (leave empty for auto-improve)..." style={S.input({ fontSize: 13 })} />
          <button onClick={() => runImprove(improvePrompt.trim() || null)} style={S.primaryBtn({ padding: "5px 14px" })}>Go</button>
        </div>
        {improving && <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6 }}>
          <span style={{ fontSize: 14, animation: "spin 1.5s linear infinite", display: "inline-block" }}>🔄</span>
          <span style={{ fontFamily: FONT.mono, fontSize: 13, color: T.accent, fontWeight: 600, flex: 1 }}>{improving.status}</span>
          <div style={{ width: 80, height: 3, background: T.border, borderRadius: 2, overflow: "hidden" }}><div style={{ height: "100%", background: T.accent, borderRadius: 2, width: `${(improving.current / improving.total) * 100}%`, transition: "width 0.3s" }} /></div>
          <button onClick={stopAll} style={S.btn({ padding: "2px 8px", fontSize: 10, color: T.red })}>stop</button>
        </div>}
      </div>}

      {/* ── MAIN ROW — preview column + right-docked branding pane (CR09) ── */}
      <div data-testid="editor-main-row" style={{ flex: 1, display: "flex", flexDirection: "row", minHeight: 0, overflow: "hidden" }}>
      {/* ── MAIN PREVIEW ───────────────────────────────────── */}
      <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden", minWidth: 0 }}>
        {slides.length === 0 ? (
          <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 12 }}>
            <div style={{ fontSize: 32, opacity: 0.15 }}>🎬</div>
            <div style={{ fontFamily: FONT.mono, fontSize: 13, color: T.textDim, textAlign: "center", lineHeight: 1.7 }}>No slides yet. Add one or paste an image.</div>
          </div>
        ) : (
          <div style={{ flex: 1, position: "relative", display: "flex", alignItems: "center", justifyContent: "center", padding: isMobile ? 6 : 12, overflow: "hidden" }}>
            <div style={{ width: "100%", height: "100%", position: "relative" }}>
              {(() => {
                const { vw, vh, isAuto } = computeVirtualDims(previewRatio);
                const beforeKey = `${concept.id}-${slideIndex}`;
                const displaySlide = showBefore && beforeSlides?.[beforeKey] ? beforeSlides[beforeKey] : slides[slideIndex];
                // CR5: one working scan for EVERY AI op on this on-screen slide.
                // aiWorkingHere is the unified reducer signal (chat/Vera engine +
                // toolbar); the local flags keep the scan up for toolbar ops even
                // before their dispatch lands. --vera-accent tints the sweep to the
                // slide's accent (see part-imports.jsx). data-testid drives verify.
                // Routed through cssColor() (part-imports.jsx) — the same CSS-context
                // output encoder used at every other color-scalar render sink — so this
                // custom property can only ever carry a strict color token, never a
                // deck-supplied string; see part-imports.jsx getCss() for the paired
                // @property type registration (belt + suspenders on the same value).
                return <div key={revealKey || "static"} data-testid="slide-fx-wrapper" data-ai-working={aiWorkingHere ? "1" : undefined} className={revealKey ? "magic-reveal" : (improving || aiWorkingHere || quickEditing || blockEditing || newSlideGenerating || altLoading) ? "vera-thinking" : ""} style={{ borderRadius: 6, width: "100%", height: "100%", "--vera-accent": cssColor(displaySlide?.accent) || T.accent }}>
                  {/* CR3: always letterbox-fit to a fixed aspect box (960×540 for the
                      default "auto"/Fit ratio) so the editor viewport height is
                      content-independent and the toolbar below stays put. Elastic
                      container-shaped "fill" is reserved for fullscreen/present, and
                      for the phone editor ("Fit" ratio): there the tall slide tab
                      takes the narrow portrait layout, not a small 16:9 letterbox. */}
                  <VirtualSlide key={`deck-${state._deckEpoch}`} slide={displaySlide} index={slideIndex} total={slides.length} innerRef={slideRef} branding={branding} editable onEdit={handleSlideEdit} mode={isMobile && isAuto ? "fill-portrait" : "fit-viewport"} onBlockEdit={runBlockEdit} blockEditing={blockEditing} virtualW={isAuto ? VIRTUAL_W : vw} virtualH={isAuto ? VIRTUAL_H : vh} bordered reviewMode={state.reviewMode} itemId={concept.id} dispatch={dispatch} displayIndex={globalSlideIndex} displayTotal={globalSlideTotal}
                    flashBlock={searchFlash && !fullscreen && !showGallery && displaySlide === slides[slideIndex] && searchFlash.id === concept.id && searchFlash.index === slideIndex ? searchFlash.block : -1} />
                  {/* Comment badge overlay (top-right) — hidden when comments panel or popover is open */}
                  {!fullscreen && !state.commentsPanelOpen && !showCommentPopover && (() => {
                    const sc = (slides[slideIndex]?.comments || []).filter((c) => c.status === "open");
                    if (sc.length === 0) return null;
                    return <div data-editor-overlay="comments" onClick={(e) => { e.stopPropagation(); dispatch({ type: "SET_COMMENTS_PANEL", open: true }); dispatch({ type: "SET_REVIEW_MODE", value: true }); }} style={{ position: "absolute", top: 8, right: 8, zIndex: 10, minWidth: 22, height: 22, borderRadius: 11, background: T.amber, color: "#fff", fontFamily: FONT.mono, fontSize: 10, fontWeight: 700, display: "flex", alignItems: "center", justifyContent: "center", padding: "0 6px", cursor: "pointer", boxShadow: "0 2px 8px rgba(0,0,0,0.3)" }} title={`${sc.length} open comment${sc.length > 1 ? "s" : ""}`}>{sc.length}</div>;
                  })()}
                  {/* CR07: reviewed checkmark (editor only; an overlay, so exports never render it) */}
                  {!fullscreen && slides[slideIndex] && (() => {
                    const rv = !!slides[slideIndex].reviewed;
                    return <button data-testid="reviewed-toggle" data-editor-overlay="reviewed" data-reviewed={rv ? "1" : "0"} aria-pressed={rv} onClick={(e) => { e.stopPropagation(); dispatch({ type: "TOGGLE_SLIDE_REVIEWED", id: concept.id, index: slideIndex }); }} title={rv ? "Reviewed — click to mark not reviewed" : "Mark slide reviewed"} style={{ position: "absolute", top: 8, right: 44, zIndex: 10, width: 24, height: 24, borderRadius: 12, border: `1.5px solid ${rv ? T.green : "rgba(255,255,255,0.7)"}`, background: rv ? T.green : "rgba(0,0,0,0.35)", color: "#fff", fontSize: 13, fontWeight: 700, lineHeight: 1, display: "flex", alignItems: "center", justifyContent: "center", cursor: "pointer", padding: 0, opacity: rv ? 1 : 0.75, boxShadow: "0 2px 8px rgba(0,0,0,0.3)" }}>✓</button>;
                  })()}
                  {/* Study notes badge (top-left) — pure indicator in editor mode */}
                  {!fullscreen && slides[slideIndex]?.studyNotes?.text && (
                    <div data-study-marker title="This slide has offline study notes — open student mode (🎓) to view" style={{ position: "absolute", top: 8, left: 8, zIndex: 10, width: 22, height: 22, borderRadius: 11, background: T.accent, color: "#fff", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, boxShadow: "0 2px 8px rgba(0,0,0,0.3)", pointerEvents: "none" }}>🎓</div>
                  )}
                  {/* Review mode visual border indicator */}
                  {state.reviewMode && !fullscreen && <div style={{ position: "absolute", inset: 0, zIndex: 8, border: `2px solid ${T.amber}40`, borderRadius: 6, pointerEvents: "none" }} />}
                  {/* Comment popover */}
                  {showCommentPopover && !fullscreen && <CommentPopover itemId={concept.id} slideIndex={slideIndex} slide={slides[slideIndex]} dispatch={dispatch} onClose={() => setShowCommentPopover(false)} anchor="right" />}
                </div>;
              })()}
              {improving && <div style={{ position: "absolute", bottom: 0, left: 0, right: 0, padding: "8px 12px", background: "rgba(0,0,0,0.82)", backdropFilter: "blur(6px)", display: "flex", alignItems: "center", gap: 10, zIndex: 10, borderRadius: "0 0 6px 6px" }}>
                {capturedThumb && <img src={capturedThumb} alt="sent" style={{ width: 48, height: 27, borderRadius: 3, border: "1px solid rgba(255,255,255,0.15)", objectFit: "cover", flexShrink: 0 }} />}
                <div style={{ fontSize: 16, animation: "spin 1.5s linear infinite", display: "inline-block" }}>✨</div>
                <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 3 }}>
                  <div style={{ fontFamily: FONT.mono, fontSize: 10, color: "#fff", fontWeight: 700 }}>{improving.status}</div>
                  <div style={{ width: "100%", height: 3, background: "rgba(255,255,255,0.2)", borderRadius: 2, overflow: "hidden" }}>
                    <div style={{ height: "100%", background: T.accent, borderRadius: 2, width: `${(improving.current / improving.total) * 100}%`, transition: "width 0.3s" }} />
                  </div>
                </div>
                <div style={{ fontFamily: FONT.mono, fontSize: 9, color: "rgba(255,255,255,0.5)" }}>{improving.current}/{improving.total}</div>
              </div>}
              {!improving && beforeSlides && <div data-editor-overlay="before-after" style={{ position: "absolute", top: 8, right: 8, display: "flex", gap: 4, zIndex: 10 }}>
                <button onClick={() => setShowBefore((v) => !v)} style={S.btn({ background: showBefore ? T.amber + "30" : "rgba(0,0,0,0.5)", color: showBefore ? T.amber : "#fff", border: `1px solid ${showBefore ? T.amber : "rgba(255,255,255,0.2)"}`, fontSize: 9, padding: "2px 8px" })}>{showBefore ? "◀ Before" : "After ▶"}</button>
                <button onClick={() => setBeforeSlides(null)} style={S.btn({ background: "rgba(0,0,0,0.5)", color: "rgba(255,255,255,0.6)", border: "1px solid rgba(255,255,255,0.15)", fontSize: 9, padding: "2px 6px" })}>✕</button>
              </div>}
            </div>
            {/* Alternatives grid — click a tile to apply it live; grid stays open so each variant can be viewed full-size */}
            {(alternatives || altLoading) && <div style={{ position: "absolute", bottom: isMobile ? 6 : 10, left: isMobile ? 6 : 10, right: isMobile ? 50 : 70, zIndex: 15 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 8, marginBottom: 4 }}>
                <span style={{ fontFamily: FONT.mono, fontSize: 9, color: T.textDim, background: "rgba(0,0,0,0.5)", padding: "2px 8px", borderRadius: 10 }}>Click to apply · Esc to close</span>
                <button onClick={stopAlternatives} title="Close variants (Esc)" style={S.btn({ background: "rgba(0,0,0,0.5)", color: "rgba(255,255,255,0.7)", border: "1px solid rgba(255,255,255,0.15)", fontSize: 10, padding: "2px 7px", borderRadius: 10 })}>✕</button>
              </div>
              <div style={{ display: "flex", gap: 6, justifyContent: "center", flexWrap: "nowrap", overflowX: "auto" }}>
                {/* Original — revert to the pre-variant slide */}
                {(() => {
                  const origSlide = altOriginal ?? slides[slideIndex];
                  const isOrig = altPreview === null;
                  if (!origSlide) return null;
                  return (
                    <div key="orig" onClick={revertToOriginal}
                      style={{ flex: "0 0 auto", width: isMobile ? 80 : 110, cursor: "pointer", borderRadius: 8, overflow: "hidden", border: `2px solid ${isOrig ? T.accent : "transparent"}`, background: T.bgPanel, transition: "border-color 0.2s, transform 0.2s", transform: isOrig ? "scale(1.05)" : "scale(1)" }}>
                      <div style={{ aspectRatio: "16/9", overflow: "hidden", position: "relative" }}>
                        <div style={{ transform: `scale(${(isMobile ? 80 : 110) / VIRTUAL_W})`, transformOrigin: "top left", width: VIRTUAL_W, height: VIRTUAL_H, pointerEvents: "none" }}>
                          <ThumbNoZoomContext.Provider value={true}><SlideContent slide={origSlide} index={slideIndex} total={slides.length} branding={branding} /></ThumbNoZoomContext.Provider>
                        </div>
                      </div>
                      <div style={{ padding: "2px 4px", textAlign: "center" }}>
                        <span style={{ fontSize: 9 }}>↩</span>
                        <span style={{ fontFamily: FONT.mono, fontSize: 9, color: isOrig ? T.accent : T.textMuted, marginLeft: 2, fontWeight: isOrig ? 700 : 400 }}>Original</span>
                      </div>
                    </div>
                  );
                })()}
                {ALT_DIRECTIONS.map((d, i) => {
                  const alt = alternatives?.[i];
                  const ready = alt?.slide;
                  const failed = alt?.error;
                  const isApplied = altPreview === i;
                  return (
                    <div key={i} onClick={() => { if (ready) applyAlternative(i); }}
                      style={{ flex: "0 0 auto", width: isMobile ? 80 : 110, cursor: ready ? "pointer" : "default", opacity: failed ? 0.4 : 1, borderRadius: 8, overflow: "hidden", border: `2px solid ${isApplied ? T.accent : "transparent"}`, background: T.bgPanel, transition: "border-color 0.2s, transform 0.2s", transform: isApplied ? "scale(1.05)" : "scale(1)" }}>
                      {ready ? (
                        <>
                          <div style={{ aspectRatio: "16/9", overflow: "hidden", position: "relative" }}>
                            <div style={{ transform: `scale(${(isMobile ? 80 : 110) / VIRTUAL_W})`, transformOrigin: "top left", width: VIRTUAL_W, height: VIRTUAL_H, pointerEvents: "none" }}>
                              <ThumbNoZoomContext.Provider value={true}><SlideContent slide={alt.slide} index={slideIndex} total={slides.length} branding={branding} /></ThumbNoZoomContext.Provider>
                            </div>
                          </div>
                          <div style={{ padding: "2px 4px", textAlign: "center" }}>
                            <span style={{ fontSize: 9 }}>{d.emoji}</span>
                            <span style={{ fontFamily: FONT.mono, fontSize: 9, color: isApplied ? T.accent : T.textMuted, marginLeft: 2, fontWeight: isApplied ? 700 : 400 }}>{isApplied ? "applied ✓" : d.label}</span>
                          </div>
                        </>
                      ) : failed ? (
                        <div style={{ aspectRatio: "16/9", display: "flex", alignItems: "center", justifyContent: "center" }}>
                          <span style={{ fontFamily: FONT.mono, fontSize: 9, color: T.red }}>✕</span>
                        </div>
                      ) : (
                        <div style={{ aspectRatio: "16/9", display: "flex", alignItems: "center", justifyContent: "center" }}>
                          <span style={{ fontSize: 13, animation: "pulse 1.5s ease-in-out infinite", display: "inline-block" }}>{d.emoji}</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>}
          </div>
        )}

        {/* ── DIALOG ZONE — all slide dialogs render here ──── */}
        {slides.length > 0 && (showQuickEdit || showNewSlide || showTimingScope || estimating || quickEditing || newSlideGenerating) && <div style={{ flexShrink: 0, borderTop: `1px solid ${T.border}`, background: T.bgPanel, padding: "8px 12px", maxHeight: 220, overflowY: "auto" }}>
          {/* Quick Edit */}
          {showQuickEdit && !quickEditing && <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontFamily: FONT.mono, fontSize: 10, fontWeight: 700, color: T.accent, letterSpacing: "0.05em" }}>✏️ QUICK EDIT</span>
              {quickEditImage && <span style={{ fontFamily: FONT.mono, fontSize: 9, color: T.green }}>📎 img</span>}
              <button onClick={() => { setShowQuickEdit(false); setQuickEditImage(null); }} style={{ marginLeft: "auto", background: "none", border: "none", color: T.textDim, cursor: "pointer", fontSize: 13, padding: 0 }}>✕</button>
            </div>
            <textarea data-testid="quick-edit-input" autoFocus value={quickEditPrompt} onChange={(e) => setQuickEditPrompt(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter" && !e.shiftKey && quickEditPrompt.trim()) { e.preventDefault(); runQuickEdit(); } if (e.key === "Escape") { setShowQuickEdit(false); setQuickEditImage(null); } }} onPaste={(e) => { const items = e.clipboardData?.items; if (!items) return; for (const item of items) { if (item.type.startsWith("image/")) { e.preventDefault(); e.stopPropagation(); const file = item.getAsFile(); const reader = new FileReader(); reader.onload = () => { setQuickEditImage({ base64: reader.result.split(",")[1], preview: reader.result }); }; reader.readAsDataURL(file); break; } } }} placeholder={"What to change? (paste image)\nE.g.: Add bullet, change colors"} style={{ ...S.input({ fontSize: 13 }), minHeight: 44, maxHeight: 80, resize: "vertical", lineHeight: 1.4, background: T.bg }} />
            {quickEditImage && <div style={{ display: "flex", alignItems: "center", gap: 6 }}><img src={quickEditImage.preview} alt="ref" style={{ height: 28, borderRadius: 4, border: `1px solid ${T.border}`, objectFit: "cover" }} /><button onClick={() => setQuickEditImage(null)} style={S.btn({ fontSize: 9, color: T.red, padding: "1px 5px" })}>✕</button></div>}
            <button data-testid="quick-edit-apply" onClick={runQuickEdit} disabled={!aiOk || !quickEditPrompt.trim()} title={!aiOk ? VELA_AI_UNAVAILABLE_MSG : undefined} style={S.primaryBtn({ padding: "5px 14px", fontSize: 13, width: "100%", opacity: aiOk && quickEditPrompt.trim() ? 1 : 0.4 })}>{aiOk ? "Apply edit" : "AI not enabled"}</button>
          </div>}
          {/* New Slide */}
          {showNewSlide && !newSlideGenerating && <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontFamily: FONT.mono, fontSize: 10, fontWeight: 700, color: T.green, letterSpacing: "0.05em" }}>+ NEW SLIDE</span>
              {newSlideImage && <span style={{ fontFamily: FONT.mono, fontSize: 9, color: T.green }}>📎 img</span>}
              <button onClick={() => { setShowNewSlide(false); setNewSlideImage(null); }} style={{ marginLeft: "auto", background: "none", border: "none", color: T.textDim, cursor: "pointer", fontSize: 13, padding: 0 }}>✕</button>
            </div>
            <textarea autoFocus value={newSlidePrompt} onChange={(e) => setNewSlidePrompt(e.target.value)} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter" && !e.shiftKey && newSlidePrompt.trim()) { e.preventDefault(); runNewSlide(); } if (e.key === "Escape") { setShowNewSlide(false); setNewSlideImage(null); } }} onPaste={(e) => { const items = e.clipboardData?.items; if (!items) return; for (const item of items) { if (item.type.startsWith("image/")) { e.preventDefault(); e.stopPropagation(); const file = item.getAsFile(); const reader = new FileReader(); reader.onload = () => { setNewSlideImage({ base64: reader.result.split(",")[1], preview: reader.result }); }; reader.readAsDataURL(file); break; } } }} placeholder={"Describe the slide... (paste image)"} style={{ ...S.input({ fontSize: 13 }), minHeight: 44, maxHeight: 80, resize: "vertical", lineHeight: 1.4, background: T.bg }} />
            {newSlideImage && <div style={{ display: "flex", alignItems: "center", gap: 6 }}><img src={newSlideImage.preview} alt="ref" style={{ height: 28, borderRadius: 4, border: `1px solid ${T.border}`, objectFit: "cover" }} /><button onClick={() => setNewSlideImage(null)} style={S.btn({ fontSize: 9, color: T.red, padding: "1px 5px" })}>✕</button></div>}
            <button onClick={runNewSlide} disabled={!aiOk || !newSlidePrompt.trim()} title={!aiOk ? VELA_AI_UNAVAILABLE_MSG : undefined} style={S.primaryBtn({ padding: "5px 14px", fontSize: 13, width: "100%", opacity: aiOk && newSlidePrompt.trim() ? 1 : 0.4 })}>{aiOk ? "Generate slide" : "AI not enabled"}</button>
          </div>}
          {/* Timing */}
          {showTimingScope && <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontFamily: FONT.mono, fontSize: 10, fontWeight: 700, color: T.amber, letterSpacing: "0.05em" }}>⏱ TIMING</span>
              <button onClick={() => setShowTimingScope(false)} style={{ marginLeft: "auto", background: "none", border: "none", color: T.textDim, cursor: "pointer", fontSize: 13, padding: 0 }}>✕</button>
            </div>
            <ScopeSelector icon="⏱" scope={timingScope} setScope={setTimingScope} concept={concept} slideIndex={slideIndex} slides={slides} currentLane={currentLane} lanes={lanes} isMobile={isMobile}>
              <button onClick={runEstimate} disabled={!aiOk} title={!aiOk ? VELA_AI_UNAVAILABLE_MSG : undefined} style={S.primaryBtn({ padding: "5px 14px", marginLeft: 4, flexShrink: 0, opacity: aiOk ? 1 : 0.4 })}>Estimate</button>
            </ScopeSelector>
          </div>}
          {/* Estimating progress */}
          {estimating && <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 14, animation: estimating.error ? "none" : "spin 1.5s linear infinite", display: "inline-block" }}>{estimating.error ? "⚠️" : "⏱"}</span>
            <span style={{ fontFamily: FONT.mono, fontSize: 13, color: estimating.error ? T.red : T.amber, fontWeight: 600, flex: 1 }}>{estimating.status}</span>
            {!estimating.error && <div style={{ width: 80, height: 3, background: T.border, borderRadius: 2, overflow: "hidden" }}><div style={{ height: "100%", background: T.amber, borderRadius: 2, width: `${(estimating.current / estimating.total) * 100}%`, transition: "width 0.3s" }} /></div>}
            {!estimating.error && <button onClick={stopEstimate} style={S.btn({ padding: "2px 8px", fontSize: 10, color: T.amber })}>stop</button>}
          </div>}
          {/* Generating spinner */}
          {(quickEditing || newSlideGenerating) && <div data-testid={quickEditing ? "quick-edit-loading" : "new-slide-loading"} style={{ display: "flex", alignItems: "center", gap: 8, padding: "4px 0" }}>
            <span style={{ fontSize: 14, animation: "spin 1.5s linear infinite", display: "inline-block" }}>✨</span>
            <span style={{ fontFamily: FONT.mono, fontSize: 13, color: T.accent }}>{quickEditing ? "Editing slide..." : "Generating slide..."}</span>
          </div>}
        </div>}

        {/* ── SLIDE TOOLBAR — centered strip between preview & notes ── */}
        {slides.length > 0 && <div ref={tbRef} data-testid="slide-toolbar" style={{ flexShrink: 0, borderTop: `1px solid ${T.border}`, background: T.bgPanel, padding: "4px 12px", display: "flex", flexWrap: tbWrap ? "wrap" : "nowrap", whiteSpace: tbWrap ? undefined : "nowrap", justifyContent: "center", alignItems: "center", gap: tbCompact ? TB_COMPACT_GAP : 3 }}>
          <button data-testid="quick-edit-open" onClick={() => { if (aiOk) setShowQuickEdit((v) => !v); }} disabled={!aiOk} aria-label={tbAria("ai", "AI Edit")} title={aiOk ? "AI Edit slide (E)" : VELA_AI_UNAVAILABLE_MSG} style={S.btn({ padding: tbPad, fontSize: 14, color: !aiOk ? T.textDim + "60" : showQuickEdit ? T.accent : T.textDim, background: showQuickEdit ? T.accent + "20" : "transparent", borderRadius: 4, display: "flex", alignItems: "center", gap: 5, cursor: aiOk ? "pointer" : "not-allowed" })}>⚡{tbShow("ai") && <span style={{ fontSize: 13, fontFamily: FONT.mono }}>AI Edit</span>}</button>
          <button onClick={() => improving ? stopAll() : runImproveRef.current?.(null, "slide")} disabled={!aiOk || slides.length === 0 || altLoading} aria-label={tbAria("improve", improving ? "Stop" : "Improve")} title={aiOk ? "Auto-improve this slide (⇧I)" : VELA_AI_UNAVAILABLE_MSG} style={S.btn({ padding: tbPad, fontSize: 14, color: !aiOk ? T.textDim + "60" : improving ? T.red : T.textDim, background: improving ? T.accent + "20" : "transparent", borderRadius: 4, display: "flex", alignItems: "center", gap: 5, opacity: !aiOk || slides.length === 0 ? 0.35 : 1, cursor: aiOk ? "pointer" : "not-allowed" })}>{improving ? "⏹" : "✨"}{tbShow("improve") && <span style={{ fontSize: 13, fontFamily: FONT.mono }}>{improving ? "Stop" : "Improve"}</span>}</button>
          <button onClick={() => altLoading ? stopAlternatives() : runAlternatives()} disabled={!aiOk || slides.length === 0 || improving} aria-label={tbAria("variants", altLoading ? "Stop" : "Variants")} title={aiOk ? "Generate design variants — click a tile to apply, ↩ Original to revert, Esc to close" : VELA_AI_UNAVAILABLE_MSG} style={S.btn({ padding: tbPad, fontSize: 14, color: !aiOk ? T.textDim + "60" : altLoading ? T.red : (alternatives ? T.accent : T.textDim), background: altLoading || alternatives ? T.accent + "20" : "transparent", borderRadius: 4, display: "flex", alignItems: "center", gap: 5, opacity: !aiOk || slides.length === 0 ? 0.35 : 1, cursor: aiOk ? "pointer" : "not-allowed" })}>{altLoading ? "⏹" : "🎲"}{tbShow("variants") && <span style={{ fontSize: 13, fontFamily: FONT.mono }}>{altLoading ? "Stop" : "Variants"}</span>}</button>
          <div style={{ width: 1, height: 22, background: T.border + "60" }} />
          <button onClick={() => { setShowNewSlide((v) => !v); setShowQuickEdit(false); }} aria-label={tbAria("new", "New")} title="New slide (N)" style={S.btn({ padding: tbPad, fontSize: 14, color: showNewSlide ? T.green : T.textDim, background: showNewSlide ? T.green + "20" : "transparent", borderRadius: 4, display: "flex", alignItems: "center", gap: 5 })}>+{tbShow("new") && <span style={{ fontSize: 13, fontFamily: FONT.mono }}>New</span>}</button>
          <button onClick={() => { dispatch({ type: "DUPLICATE_SLIDE", id: concept.id, index: slideIndex }); dispatch({ type: "SET_SLIDE_INDEX", index: slideIndex + 1 }); }} aria-label={tbAria("dup", "Duplicate")} title="Duplicate slide" style={S.btn({ padding: tbPad, fontSize: 14, color: T.textDim, borderRadius: 4, display: "flex", alignItems: "center", gap: 5 })}>📋{tbShow("dup") && <span style={{ fontSize: 13, fontFamily: FONT.mono }}>Duplicate</span>}</button>
          <button ref={moveRef} onClick={() => setShowMoveToModule((v) => !v)} aria-label={tbAria("move", "Move")} title="Move to module" style={S.btn({ padding: tbPad, fontSize: 14, color: showMoveToModule ? T.accent : T.textDim, background: showMoveToModule ? T.accent + "20" : "transparent", borderRadius: 4, display: "flex", alignItems: "center", gap: 5 })}>📦{tbShow("move") && <span style={{ fontSize: 13, fontFamily: FONT.mono }}>Move</span>}</button>
          <button onClick={() => { dispatch({ type: "REMOVE_SLIDE", id: concept.id, index: slideIndex }); dispatch({ type: "SET_SLIDE_INDEX", index: Math.max(0, slideIndex - 1) }); }} aria-label={tbAria("delete", "Delete")} title="Delete slide (Del)" style={S.btn({ padding: tbPad, fontSize: 14, color: T.red + "90", borderRadius: 4, display: "flex", alignItems: "center", gap: 5 })}>🗑{tbShow("delete") && <span style={{ fontSize: 13, fontFamily: FONT.mono }}>Delete</span>}</button>
          <button data-testid="review-cycle-toggle" aria-pressed={reviewCycle} onClick={() => setReviewCycle((v) => !v)} aria-label={tbAria("review", "Review cycle")} title={reviewCycle ? "Review cycle on — arrow keys skip reviewed slides" : "Review cycle — arrow keys skip reviewed slides"} style={S.btn({ padding: tbPad, fontSize: 14, color: reviewCycle ? T.green : T.textDim, background: reviewCycle ? T.green + "20" : "transparent", borderRadius: 4, display: "flex", alignItems: "center", gap: 5 })}>✓{tbShow("review") && <span style={{ fontSize: 13, fontFamily: FONT.mono }}>Review cycle</span>}</button>
          {editStoryImages >= 2 && <button data-testid="story-toggle" aria-pressed={editStoryOn} onClick={() => handleSlideEdit({ story: editStoryOn ? undefined : true })} aria-label={tbAria("story", "Story")} title={editStoryOn ? "Story on — Present shows the images one by one" : "Story — present the images one by one"} style={S.btn({ padding: tbPad, fontSize: 14, color: editStoryOn ? T.accent : T.textDim, background: editStoryOn ? T.accent + "20" : "transparent", borderRadius: 4, display: "flex", alignItems: "center", gap: 5 })}>🎞{tbShow("story") && <span style={{ fontSize: 13, fontFamily: FONT.mono }}>Story</span>}</button>}
          {editStoryImages >= 2 && editStoryOn && <button data-testid="story-preview" onClick={() => { stopAll(); dispatch({ type: "SET_FULLSCREEN", value: true }); }} title="Preview story — present from this slide" aria-label="Preview story" style={S.btn({ padding: tbPad, fontSize: 14, color: T.textDim, background: "transparent", borderRadius: 4, display: "flex", alignItems: "center", gap: 5 })}>▶{tbShow("preview") && <span style={{ fontSize: 13, fontFamily: FONT.mono }}>Preview</span>}</button>}
          <div style={{ width: 1, height: 22, background: T.border + "60" }} />
          <button data-testid="editor-gallery-toggle" onClick={() => setGallery((v) => !v)} aria-label={tbAria("overview", "Overview")} title="Overview — all slides (G)" style={S.btn({ padding: tbPad, fontSize: 14, color: showGallery ? T.accent : T.textDim, background: showGallery ? T.accent + "20" : "transparent", borderRadius: 4, display: "flex", alignItems: "center", gap: 5 })}>🗂{tbShow("overview") && <span style={{ fontSize: 13, fontFamily: FONT.mono }}>Overview</span>}</button>
        </div>}

        {/* ── NOTES BAR ──────────────────────────────────────── */}
        {slides.length > 0 && (() => {
          const curSlide = slides[slideIndex];
          const hasNotes = curSlide?.notes?.trim();
          // CR3: do NOT auto-expand the notes textarea just because a slide has
          // notes — that made the notes bar a per-slide height changer, shrinking
          // the elastic preview and pushing the slide toolbar (AI Edit / Improve)
          // out of view when switching slides. The NOTES header stays a constant
          // height for every slide (accent-coloured when notes exist); the user
          // clicks it to reveal/edit. Keeps the toolbar position stable.
          const notesOpen = showNotes;
          return <div style={{ flexShrink: 0, borderTop: `1px solid ${T.border}`, background: T.bgPanel }}>
            <div onClick={() => setShowNotes((v) => !v)} style={{ padding: "3px 12px", display: "flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
              <span style={{ fontSize: 10 }}>📝</span>
              <span style={{ fontFamily: FONT.mono, fontSize: 9, fontWeight: 600, color: hasNotes ? T.accent : T.textDim, letterSpacing: "0.05em" }}>NOTES</span>
              {curSlide && (curSlide.duration > 0 || editingDuration) && <span style={{ display: "inline-flex", alignItems: "center", gap: 0, fontFamily: FONT.mono, fontSize: 9 }}>{editingDuration ? <input autoFocus type="number" min="5" max="3600" defaultValue={curSlide.duration || 60} onBlur={(e) => { const v = parseInt(e.target.value); if (!isNaN(v)) handleSlideEdit({ duration: Math.max(5, Math.min(3600, v)) }); setEditingDuration(false); }} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Enter") e.target.blur(); if (e.key === "Escape") setEditingDuration(false); }} onClick={(e) => e.stopPropagation()} style={{ width: 48, padding: "1px 4px", fontSize: 9, fontFamily: FONT.mono, background: T.bg, color: T.text, border: `1px solid ${T.accent}`, borderRadius: 3, outline: "none", textAlign: "center" }} /> : <span onClick={(e) => { e.stopPropagation(); setEditingDuration(true); }} style={{ color: curSlide.timeLock ? T.amber : T.accent, background: (curSlide.timeLock ? T.amber : T.accent) + "15", padding: "1px 5px", borderRadius: curSlide.duration > 0 ? "3px 0 0 3px" : 3, cursor: "pointer" }} title="Click to edit duration">⏱ {curSlide.duration > 0 ? fmtTime(curSlide.duration) : "set"}</span>}{!editingDuration && curSlide.duration > 0 && <span onClick={(e) => { e.stopPropagation(); handleSlideEdit({ timeLock: !curSlide.timeLock }); }} style={{ color: curSlide.timeLock ? T.amber : T.textDim, background: (curSlide.timeLock ? T.amber : T.accent) + "10", padding: "1px 4px", borderRadius: "0 3px 3px 0", cursor: "pointer", borderLeft: `1px solid ${T.border}` }} title={curSlide.timeLock ? "Locked" : "Lock from AI"}>{curSlide.timeLock ? "🔒" : "🔓"}</span>}</span>}
              {curSlide && !curSlide.duration && !editingDuration && <span onClick={(e) => { e.stopPropagation(); setEditingDuration(true); }} style={{ fontFamily: FONT.mono, fontSize: 9, color: T.textDim, padding: "1px 5px", cursor: "pointer", opacity: 0.6 }}>⏱ set</span>}
              <span style={{ marginLeft: "auto", fontSize: 9, color: T.textDim }}>{notesOpen ? "▾" : "▸"}</span>
            </div>
            {notesOpen && <textarea id="vela-notes-area" autoFocus={!hasNotes && showNotes} value={curSlide.notes || ""} onChange={(e) => handleSlideEdit({ notes: e.target.value })} onKeyDown={(e) => e.stopPropagation()} placeholder="Speaker notes, timing cues, demo instructions..." style={{ width: "100%", minHeight: 60, maxHeight: 200, padding: "6px 12px", fontSize: 13, fontFamily: FONT.body, background: T.bg, border: "none", borderTop: `1px solid ${T.border}`, color: T.textMuted, outline: "none", resize: "vertical", boxSizing: "border-box", lineHeight: 1.5 }} />}
          </div>;
        })()}
        {/* Move-to-module popover */}
        {showMoveToModule && (() => { const allMods = []; for (const l of lanes) for (const it of l.items) if (it.id !== concept.id) allMods.push({ id: it.id, title: it.title, lane: l.title }); const rect = moveRef.current?.getBoundingClientRect(); const popH = Math.min(300, allMods.length * 32 + 72); const flipUp = rect && (rect.bottom + popH + 8 > window.innerHeight); const top = rect ? (flipUp ? Math.max(8, rect.top - popH - 4) : rect.bottom + 4) : 40; const left = rect ? Math.max(8, Math.min(rect.left, window.innerWidth - 220)) : 8; return <><div onClick={() => setShowMoveToModule(false)} style={{ position: "fixed", inset: 0, zIndex: 9998 }} /><div data-testid="move-picker" style={{ position: "fixed", top, left, background: T.bgPanel, border: `1px solid ${T.border}`, borderRadius: 8, padding: 4, zIndex: 9999, boxShadow: "0 4px 20px rgba(0,0,0,0.5)" }}><SectionPicker mods={allMods} emptyLabel="No other modules" onPick={(toId, e) => { dispatch({ type: "MOVE_SLIDE_TO_MODULE", fromId: concept.id, toId, index: slideIndex }); if (e && (e.ctrlKey || e.metaKey)) { const remaining = slides.length - 1; if (slideIndex < remaining) { dispatch({ type: "SELECT", id: concept.id, slideIndex }); } else { const flat = []; for (const l of lanes) for (const it of l.items) flat.push(it); const pos = flat.findIndex((it) => it.id === concept.id); const nextMod = pos >= 0 ? flat[pos + 1] : null; if (nextMod) dispatch({ type: "SELECT", id: nextMod.id, slideIndex: 0 }); else if (remaining > 0) dispatch({ type: "SELECT", id: concept.id, slideIndex: remaining - 1 }); } } setShowMoveToModule(false); }} /></div></>; })()}
      </div>
      {showBranding && !isMobile && <BrandingPanel docked branding={branding} guidelines={guidelines} dispatch={dispatch} isMobile={isMobile} onClose={() => setShowBranding(false)} />}
      </div>
      {showGallery && <GalleryView lanes={lanes} currentConceptId={concept.id} slideIndex={slideIndex} dispatch={dispatch} onClose={() => setGallery(false)} branding={branding} headerExtra={<ViewSwitch testid="gallery-view-switch" mode={viewMode} onSet={setView} />} />}
    </div>
  );
}
