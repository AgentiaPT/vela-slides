# Deck branding config — design spec

Status: **draft for review** · Scope: design only, no code in this change ·
Target: a future `VELA_VERSION` minor (one per phase, see §10)

This spec turns the "Feature flow" design canvas (Config, Theme, Background,
Per-slide override, Vera, Present, Export screens) into a deck-format and
runtime contract. It defines the new deck keys, their defaults, how they are
validated, and how each screen reads and writes them.

## 1. Goals and non-goals

**Goals**

- One place in the deck for the look: named colour tokens, fonts and a
  generated background ("motif"), instead of hex values repeated on every slide.
- Motifs that adapt to the slide's role (title, section, content, closing) and
  never sit on text.
- Old decks render exactly as today. Every new key is optional.
- The same values work in the editor, Present, PDF (both paths), PPTX and HTML.
- No new attack surface: the deck sends names, numbers and token references
  only. Vela owns all CSS, SVG and drawing code.

**Non-goals (v1)**

- Deck-supplied CSS, SVG, shader code, font files or font URLs.
- Token references inside individual blocks (for example `block.accent: "$accent2"`).
  Planned for v2 (phase 7, §10).
- Generating a theme from a logo image (the "New theme from logo" card on the
  Theme screen). Planned later; it only writes the keys below.
- Compact and Turbo formats. Like `branding` today, `theme` is a Full-format
  key (`references/formats.md`). The new slide keys (§3.4) travel in Full and
  Compact; Turbo drops them with a warning (§13).

## 2. Today (baseline)

- `branding` (top-level) holds the slide chrome: accent bar, logo, footer,
  image compression. One sanitizer, `sanitizeBranding(raw, fill)` in
  `part-imports.jsx`, guards the three doors (import, storage reload,
  `SET_BRANDING`).
- There is no deck-level theme. `references/themes.md` tells authors to repeat
  `bg` / `bgGradient` / `color` / `mutedColor` / `accent` on each slide.
  When a slide has none, `SlideContent` falls back to the app chrome palette
  `T.*`.
- App fonts are fixed (`FONT` = Sora, DM Sans, Space Mono) and load through a
  Google Fonts `@import`. The desktop CSP blocks that import, so the desktop
  build already shows system fallback fonts (`docs/SECURITY.md`).

## 3. Schema

All new keys are optional. Absent key = today's behaviour.

### 3.1 `theme` (new, top-level)

```jsonc
"theme": {
  "id": "agentia",            // base preset id
  "tokens": {
    "bg": "#0a0f1c", "fg": "#e3e8ff", "muted": "#8b9bc4",
    "accent": "#3b82f6", "accent2": "#a78bfa", "line": "#2a3756"
  },
  "fonts": { "display": "plus-jakarta", "body": "plus-jakarta", "mono": "jetbrains-mono" },
  "strokeWeight": 2
}
```

| Key | Type | Rule | Default |
|---|---|---|---|
| `id` | string | a known preset id (exact match): `agentia` `editorial` `health` `pop` `light` `dark`; the base that tokens, fonts and the default motif come from | `"dark"` |
| `tokens` | object | exactly the six names below; any other key is dropped | preset tokens |
| `tokens.bg` | colour | slide background | preset / `dark` |
| `tokens.fg` | colour | primary text | preset / `dark` |
| `tokens.muted` | colour | secondary text | preset / `dark` |
| `tokens.accent` | colour | highlights, accent bar, motif dots | preset / `dark` |
| `tokens.accent2` | colour | second accent | `accent` |
| `tokens.line` | colour | rules, borders, motif strokes (decorative) | preset / `dark` |
| `fonts.display` / `fonts.body` / `fonts.mono` | string | id from `THEME_FONTS` (§4.4) | preset fonts |
| `strokeWeight` | number | clamp `[0.5, 4]`, motif line width in canvas px | `2` |

**Colour values are hex only** (`#rgb` or `#rrggbb`, lower-cased on import).
This is stricter than `cssColor` on purpose: contrast math, PDF and PPTX colour
conversion all need an exact sRGB value, and a hex-only grammar has no
function syntax at all. The value still passes `cssColor` at the render sink.

**Merge order for tokens and fonts:** built-in default (`dark`) → preset named
by `id` → explicit values in the deck. A missing or invalid token falls back to
the previous layer, never to an empty string.

### 3.2 `branding.background` (new sub-object of `branding`)

```jsonc
"branding": {
  "logo": "data:image/png;base64,…",          // existing key, unchanged
  "background": {
    "motif": "orbits",
    "colors": { "stroke": "line", "dot": "accent" },
    "progress": true,
    "motion": { "type": "orbit", "speed": 0.3 },
    "roles": {
      "title":   { "anchor": [790, 190], "scale": 1,    "safeX": 620 },
      "section": { "anchor": [760, 300], "scale": 1.15, "safeX": 560 },
      "content": { "anchor": [900, 500], "scale": 0.7,  "opacity": 0.6 },
      "closing": { "anchor": [810, 150], "scale": 1 }
    }
  }
}
```

| Key | Type | Rule | Default |
|---|---|---|---|
| `motif` | enum | `none` `orbits` `contours` `waves` `dots` `grid` `mesh` | `none` (no `theme`) or preset motif |
| `colors` | object | keys from `stroke` `dot` `fill` `glow`; values are **token names** from §3.1, never colour values | per-motif default (§5.1) |
| `progress` | boolean | motif phase follows slide position (§5.3) | `false` |
| `motion.type` | enum | `none` `orbit` `drift` `scroll` `pulse` | `none` |
| `motion.speed` | number | clamp `[0, 1]` (0 = still) | `0.3` |
| `roles.<role>` | object | `<role>` from `title` `section` `content` `closing`; other keys dropped | per-motif default |
| `roles.<role>.anchor` | `[x, y]` | numbers, `x` clamp `[0, 960]`, `y` clamp `[0, 540]` | per-motif |
| `roles.<role>.scale` | number | clamp `[0.25, 2]` | `1` |
| `roles.<role>.opacity` | number | clamp `[0, 1]` | `1` (`content`: `0.6`) |
| `roles.<role>.safeX` | number | clamp `[480, 960]`; boundary between text (left) and dense motif (right), §5.2 | none |

`background` sits inside `branding` because it is chrome drawn behind the
slide, like the accent bar and footer, and it is stored, reloaded and exported
together with them. `branding.enabled` keeps its current meaning (overlay on /
off) and does **not** gate the background: a deck with a `background.motif`
draws it whether or not the footer overlay is on.

### 3.3 Existing `branding` keys

Unchanged, except for one coupling: the accent bar can follow `tokens.accent`.

Today `sanitizeBranding(raw, true)` fills every missing key from
`defaultBranding`, so after import an omitted `accentColor` cannot be told
apart from an explicit one, and a save writes the filled value back. To keep
the difference through import, save and reload:

- `accentColor` becomes **optional** in the sanitized branding object: import
  no longer fills it, and a missing or rejected value stays absent on every
  door. `SET_BRANDING` with `accentColor: null` removes it ("Follow theme").
- At render time the accent bar uses `branding.accentColor` if present, else
  `tokens.accent` if a `theme` is present, else `defaultBranding.accentColor`.
- Decks saved before this change carry an explicit `accentColor` and keep it.
  The Logo & footer tab shows a "Follow theme accent" toggle, which clears it.

### 3.4 Per-slide keys (new, on the slide object)

```jsonc
{ "role": "section", "blocks": [ … ] }
{ "role": "content", "background": { "motif": "none" }, "blocks": [ … ] }
{ "background": { "motif": "grid", "anchor": [480, 520], "scale": 0.8 }, "blocks": [ … ] }
{ "bg": "#ffffff", "blocks": [ … ] }      // legacy slide colour: still wins
```

| Key | Type | Rule | Default |
|---|---|---|---|
| `slide.role` | enum | `title` `section` `content` `closing` | inferred (§3.5) |
| `slide.background.motif` | enum | same enum as §3.2 | inherits deck motif |
| `slide.background.anchor` / `scale` / `opacity` / `safeX` | as §3.2 | same clamps | inherits the role's placement |
| `slide.theme` | object | same shape and rules as §3.1 `theme`, **any subset**; no `id` (a slide cannot switch preset, only override keys) | none |

`slide.theme` is a partial override: each token or font it sets replaces the
deck value for that slide only, per key (`{ "tokens": { "bg": "#0a0f1c",
"fg": "#e3e8ff" } }` makes one dark slide in a light deck). Motif colour slots
on that slide resolve against the merged tokens. A slide with `slide.theme`
gets the `custom` chip, and contrast is checked on the merged tokens.

A slide `background` with no keys is the same as no `background` ("Follow
theme"). **Clearing is explicit:** a patch value of `null` deletes the key
(`slide.background: null`, `slide.theme: null`, `branding.accentColor: null`);
an omitted key or `{}` changes nothing, and a rejected value keeps the old
one. The Per-slide screen's three options map to: Follow theme =
`background: null`;
Other motif = `background.motif: "<id>"`; No motif = `background.motif: "none"`.
"Custom placement…" writes the placement keys.

### 3.5 Role inference

When `slide.role` is absent:

1. the first visible slide of the deck → `title`;
2. a generated section title card (`buildTitleCardSlide`, from
   `item.presentCard`) → `section` (see §3.7);
3. the last visible slide of the deck → `closing`;
4. any other slide → `content`.

Inference runs at render time only; it is never written back to the deck.
The slide list shows the resolved role as a chip (Toc component on the canvas).

### 3.7 Generated section cards

Present and the PDF export insert section title cards built by
`buildTitleCardSlide`, with fixed light colours and `branding: null`. Rule:

- **No `theme` and no `branding.background`:** unchanged, same colours and
  look as today.
- **`branding.background` but no `theme`:** the card keeps today's colours
  and gets the section motif drawn with the default (`dark`) token colours
  only for the motif strokes; its fill and text stay as today.
- **`theme` present:** the builder leaves out its fixed fill and text colours, so
  the card resolves them from the tokens (§3.8 row 2/3); it is not a
  "legacy fill" slide. It gets role `section`, the section motif and
  placement. The caller passes the resolved theme and
  `branding.background`, but still no footer or logo overlay (today's
  `branding: null` keeps that meaning for the overlay only).

### 3.8 Precedence on one slide

From strongest to weakest:

| Concern | 1 (wins) | 2 | 3 | 4 |
|---|---|---|---|---|
| Slide background fill | `slide.bgImage` / `bgGradient` / `bg` (legacy) | `slide.theme.tokens.bg` | deck `tokens.bg` | app default `T.*` |
| Text colours | `slide.color` / `mutedColor` / `accent` | `T.*`, if the slide has a legacy fill (row 1; generated cards excepted, §3.7) | `slide.theme` tokens, then deck tokens (per key) | `T.*` |
| Block colours | block's own colour fields | slide colours (row above) | — | — |
| Motif | `slide.background.motif` | none, if the slide has a legacy fill (row 1) | `branding.background.motif` | `none` |
| Motif placement | `slide.background` placement keys | `background.roles[role]` | per-motif default for that role | — |

A slide with a legacy `bg` / `bgGradient` / `bgImage` therefore keeps its old
fill, its old text colours (theme tokens never apply to it, so contrast
against that fill is unchanged) and gets no motif, unless the author also sets
`slide.background.motif` on it. Theme fonts do apply to it: fonts carry no
contrast risk, and one deck in two font sets reads as a bug. The Theme screen counts these slides ("1 slide
keeps its own background") and the slide list marks them with a `custom` chip.

## 4. Validation

### 4.1 One sanitizer per object, every door

Follow the `sanitizeBranding(raw, fill)` pattern, with two independent
options: `scope` (`"deck"` or `"slide"`) picks the allowlist, a frozen
per-scope key set; `fill` picks the fallback (import fills defaults). The
caller always passes `scope` explicitly; a missing or unknown scope is the
stricter `"slide"` allowlist.

| Function (new) | Guards | Doors |
|---|---|---|
| `sanitizeTheme(raw, { scope, fill })` | `theme` (`scope: "deck"`) and `slide.theme` (`scope: "slide"`: no `id`, `fill` always false) | deck: `validateAndSanitizeDeck` (fill), storage reload (`resanitizeLoadedTheme`), new `SET_THEME` reducer action; slide: called by `sanitizeSlide`, so every slide door and every Vera slide edit |
| `sanitizeBackground(raw, { scope, fill })` | `branding.background` (`scope: "deck"`) and `slide.background` (`scope: "slide"`: no `colors` / `progress` / `motion` / `roles`) | called by `sanitizeBranding` and `sanitizeSlide`, so it inherits all their doors, including `SET_BRANDING` and every Vera slide edit |

Field rules:

- **Allowlist** keys at every level; unknown and `_`-prefixed keys are dropped.
  Plain objects only (`isPlainDeckObject`); arrays only where the schema says
  `[x, y]`, and those must be exactly two finite numbers.
- **Type check first, never coerce.** A colour that is not a string, a number
  that is not a finite number, an enum that is not an exact string match: all
  rejected.
- **Enums** (`motif`, `motion.type`, role names, colour-slot names, token
  names, font ids, `id`): exact match against a frozen `Set`. Unknown motif →
  the theme default (import) or dropped (reload / reducer), never passed on.
- **Numbers**: a new number-type-only clamp, `clampThemeNumber(v, min, max)`:
  `typeof v === "number"` and finite, else rejected (a numeric string is
  rejected, unlike `clampDeckNumber`); `0` is a valid value (never replaced
  by a default); `-0` becomes `0`. Bounds live in one `THEME_NUMERIC_BOUNDS`
  table; `validate.py` reads the same values (parity test).
- **Colours**: hex grammar of §3.1, then `cssColor` at the sink.
- **Fail closed, per key at every level**: an invalid value is dropped at
  the smallest level that holds it (one token, one role field, one number),
  never its valid siblings; a value that is not a plain object where an
  object is due is dropped whole. Fallback for a dropped key: import → the
  §3.1 merge layer below it (preset, then `dark`); reload and reducer → the
  previous value. Order on those doors: **sanitize the incoming patch
  first** (rejected keys simply vanish from it), **then deep-merge** only the
  accepted keys into the current value, then apply explicit `null` clears
  (§3.4). This applies to `theme`, `branding.background`, `slide.background`
  and `slide.theme` in `SET_THEME`, `SET_BRANDING`, the slide actions and
  `set_background` (today `SET_BRANDING` merges shallowly and sanitizes after,
  so a bad sub-object would replace a good one). An unknown motif is a dropped key like any other: theme default on
  import, previous value elsewhere.
- **Lookups never see prototype members.** `THEME_FONTS`, `MOTIF_DEFAULTS`,
  preset and bounds tables are frozen `Map`s (or `Object.create(null)`).
  Input objects are read only by iterating the allowlist with own-property
  checks; never `in`, never a truthy `obj[key]` on deck input. Tests use
  `__proto__`, `constructor` and `toString` as token, role, slot, font and
  preset values.

### 4.2 Door inventory

Every door by function, each with its sanitizer and its rule. The
`theme-doors` UI suite runs the same hostile vectors through each one.

| Door | Where | Sanitizer | Rule |
|---|---|---|---|
| File / paste import, startup patch | `validateAndSanitizeDeck` | `sanitizeTheme(…, true)`, `sanitizeBranding(…, true)` | returns `theme` **always** (value or `null`), like `session` |
| Live file update | `__velaReceiveDeckUpdate` (`part-app.jsx`) | same as import | sets `theme` explicitly (never inherits `...cur`); its `{ ...defaultBranding, ...branding }` re-fill must not re-add `accentColor` (§3.3) |
| Merge patch | `MergePatchDialog` | same as import on the incoming deck | the local deck's `theme` / `branding.background` win unless the user picks the incoming look; a per-key merge is never done silently |
| Storage reload (all format versions) | `resanitizeLoadedTheme`, `resanitizeLoadedBranding` | `fill = false` | a non-plain value gives `null` (theme) or today's default (branding) without `accentColor` |
| `LOAD`, `NEW_DECK`, `RESET` | `part-reducer.jsx` | payload already sanitized | `theme` key always set; a new or reset deck has `theme: null`, so nothing leaks from the previous deck |
| `SET_THEME`, `SET_BRANDING`, slide actions | `part-reducer.jsx` | `fill = false` on the patch, then deep merge of accepted keys | previous value on reject; `null` clears |
| Vera tools, in-loop | `executeTool` working state `ws` | the same sanitizers **before** writing `ws` | the prompt's `## BRANDING` / theme block and later tools (`check_contrast`) see only sanitized, resolved values |
| Vera result | applied to state | one compound reducer action, `APPLY_LOOK`, that runs every sanitizer | one undo step (see §6.5) |
| CLI `vela.py` edit / patch / insert | `skills/vela-slides/scripts/` | `validate.py` rules | the app re-sanitizes on load anyway |

A test switches from a themed deck to an unthemed deck on every door and
checks that no `theme` survives.

### 4.3 Deck plumbing that must change in the same change

- `validateAndSanitizeDeck` returns an explicit object, so `theme` must be
  added there (and to `LOAD`). Without that line the key is silently lost.
- Every save and export path carries `theme`, each with a round-trip test
  (save → reload, download → re-import): the artifact autosave effect in
  `part-app.jsx` adds `state.theme` to its dependency list (else a theme-only
  edit never schedules a save), and the `.vela` download (`exportDeck` in
  `part-app.jsx`) writes `theme` like it writes `branding`.
- `localDeckPayload` writes `theme` only when set, so decks without it stay
  byte-identical (same rule as `session`).
- `SAFE_SLIDE_KEYS` gains `role`, `background` and `theme`; the `lint.py` key-drift
  check then covers every renderer read.
- `skills/vela-slides/scripts/validate.py`: same enums, clamps and hex grammar
  (`re.fullmatch`, never `$`, which also matches before a trailing newline;
  a parity test runs one vector list through the JS and Python rules),
  plus warnings for low contrast (§4.5). Exit code 4 for a hard error only.
- `references/block-schema.md`, `references/formats.md`, `references/themes.md`
  (themes become a `theme` object, not per-slide repetition), compact key
  maps for `role`, `background` and `slide.theme`, Turbo drop warning (§13).
- `vela.py`: `deck stats` reports theme id, motif and the count of slides
  with their own background.

### 4.4 Fonts

`fonts.*` holds an **id**, never a family name, URL or `@font-face` rule. A
frozen table in `part-imports.jsx` maps each id to a CSS family stack with a
system fallback:

```js
const THEME_FONTS = {
  "sora":           { family: "'Sora', sans-serif",              roles: ["display", "body"] },
  "dm-sans":        { family: "'DM Sans', sans-serif",           roles: ["display", "body"] },
  "plus-jakarta":   { family: "'Plus Jakarta Sans', sans-serif", roles: ["display", "body"] },
  "fraunces":       { family: "'Fraunces', serif",               roles: ["display"] },
  "space-grotesk":  { family: "'Space Grotesk', sans-serif",     roles: ["display", "body"] },
  "space-mono":     { family: "'Space Mono', monospace",         roles: ["mono"] },
  "jetbrains-mono": { family: "'JetBrains Mono', monospace",     roles: ["mono"] },
};
```

An id used in the wrong slot (for example a mono font as `display`) falls back
to the preset font.

**Delivery per runtime** (decided, §12):

| Runtime | How the font arrives |
|---|---|
| Claude.ai artifact | the **one existing, constant** `@import` in `getCss()` is extended to list every `THEME_FONTS` family. The URL is a compile-time constant: it never depends on the deck, so a deck cannot choose what is fetched or when. No per-deck URL is ever built |
| `serve.py` preview | same constant `@import` (its CSP already allows the font host) |
| Desktop (Neutralino) | bundled woff2 files served from the app (`font-src 'self'`); the `@import` stays blocked by the existing CSP, as today; no CSP change, no external fetch |
| Standalone HTML export | the woff2 of the fonts the deck uses, inlined as `data:` URIs in code-authored `@font-face` rules |

Rules for the bundled files:

- Only fonts in `THEME_FONTS`, Latin + Latin-1 subsets, woff2 only. Each file
  is pinned by SHA-256 in a build manifest; the build fails on a mismatch.
- Licence checked (SIL OFL or Apache 2.0) and the licence text ships with the
  files.
- The `@font-face` rules are code-authored. The deck selects an id; it never
  supplies a family name, URL, `src`, `unicode-range` or bytes. This keeps the
  font-driven exfil class in `docs/SECURITY.md` closed.
- HTML export inlines only the families the deck resolves to, not the whole
  set, to bound file size. Weights: 400 and 700 (display 700/800 where the
  family has it). Budget: at most 4 font files and 400 KB of font data per
  export; over budget, the export uses the system fallback for the rest and
  says so in the dialog.
- **Bundled faces use theme-only aliases.** Each bundled `@font-face`
  registers a private family name (`"VelaTheme Sora"`, `"VelaTheme DM Sans"`,
  …), and only `THEME_FONTS` stacks name it. `FONT` (app chrome) and the
  stacks of unthemed decks keep their current family names, so the desktop
  app chrome and unthemed decks keep today's system fallback (§8). A test
  checks that no `FONT` stack resolves to a bundled face.
- **Where the HTML-export bytes come from.** The woff2 files are part of the
  build (the desktop bundle and the shipped monolith's font table). They are
  never fetched at export time. If a runtime does not carry them (decided per
  build in phase 2; measure the monolith size cost first), its HTML export
  uses the system fallback stack and the dialog says so.
- **The standalone HTML export** strips the `@import` line and adds a
  restrictive CSP `<meta>` (no `font-src` / `img-src` outside `data:`). It
  still loads React from its CDN today, so the spec does not claim it works
  offline; that is a separate follow-up.
- `docs/SECURITY.md` records the constant font `@import` as a named,
  deck-independent exception to "no new external fetch", with the list of
  families it may name.

### 4.5 Contrast

Computed (WCAG 2.x relative luminance) for `fg`, `muted`, `accent` and
`accent2` against `bg`. `line` is decorative and is not checked.

- ≥ 4.5 : 1 — pass (AA body text).
- 3 – 4.5 : 1 — "large text only" warning.
- < 3 : 1 — fail warning.

Contrast never blocks a value: the Theme screen shows a chip per token,
`validate.py` prints a warning, and the Vera `check_contrast` tool returns the
numbers. Only the sanitizer rules in §4.1 can reject a value.

## 5. Rendering contract

### 5.1 Motif engine

- One component, `MotifLayer` (new, `part-branding.jsx` next to
  `BrandingOverlay`), draws the motif as React SVG elements in the 960×540
  canvas. It sits above the slide fill and below the blocks; `BrandingOverlay`
  stays on top.
- Inputs: resolved motif id, resolved placement, resolved colours (token names
  → hex), `strokeWeight`, phase `t` (§5.3) and a `still` flag.
- Each motif is a pure function `(params) → SVG element tree` written in Vela
  code. The deck can choose which function and pass clamped numbers to it; it
  cannot supply path data, styles, filters or markup.
- Per-motif defaults (colour slots and role placements) live in one frozen
  table, `MOTIF_DEFAULTS`, which the Background screen reads for its "reset".
- `mesh` uses a blur filter that Vela defines; this is the one motif that
  exports as an image (§6.7). Blur radius is capped in code; `mesh` never
  animates (still only).
- **Budgets.** Exclusion boxes: top-level blocks only (grid-cell children are
  covered by their parent box), at most 32; more → the motif is hidden on that
  slide. Motif element count per motif is fixed in code (no deck number scales
  it past its bound). Thumbnails, gallery and slide strip render the still
  frame **with** the same block-exclusion mask (top-level boxes only, so it
  stays cheap); a view that cannot measure the boxes hides the motif instead.
  Dense motifs are hidden below 240 px width.
- **Motion is cheap by construction**: a CSS/SVG transform on one group, no
  React re-render per frame, no mask recomputation per frame; at most one
  animated instance on screen; `prefers-reduced-motion` and
  `visibilitychange` are subscribed to (not read once).
- **SVG ids are unique per instance.** `clipPath`, `mask` and `filter` ids use
  React `useId()` plus a reserved prefix (`vela-motif-`).
  `sanitizeSvgMarkup` refuses that prefix in deck `svg` block ids, so deck
  markup can neither collide with nor point at a motif definition.

### 5.2 Text-safe zone

`safeX` splits the canvas on roles that set it: text lives at `x < safeX`,
the dense motif at `x ≥ safeX`. Both sides are enforced:

- **Motif:** dense parts (rings, grid lines, contour fills) are clipped to
  `x ≥ safeX` with a Vela `clipPath`; a sparse element (one dot) may cross.
- **Text:** `SlideContent` reserves the right side by adding
  `960 − safeX` to the slide's right padding on that role, so blocks lay out
  to the left of the line. The existing fit/shrink logic handles overflow.

A role without `safeX` reserves nothing.

Guards, so the text region can never collapse:

- `safeX` is clamped to `[480, 960]`, so at least half the canvas stays for
  text.
- At render time the reserve is applied only when the content box left of
  the line is still at least 320 px wide after the slide's own padding;
  otherwise no reserve is added and the dense motif is drawn in its
  `content`-role corner placement instead.
- **Narrow canvas** (portrait / phone, `narrow: true`, 400–620 px wide): no
  side reserve at all. Every role uses its `content` placement (corner,
  reduced scale and opacity), and the motif is clipped below the last
  block when that leaves room, else hidden. Tests cover `safeX` 480, 960,
  the 320 px threshold and a 400 px narrow canvas.
- **Block exclusion (every canvas, every placement).** Whatever the role,
  `safeX` or fallback, `MotifLayer` receives the laid-out block boxes (the
  same measurement fit/shrink already takes) and clips the whole motif out
  of each box plus a 16 px margin. It subtracts the **union** of the
  expanded boxes: an SVG `<mask>` with a white slide rect and each expanded
  box painted black on top (painting unions overlaps; an even-odd path would
  re-include them). A corner motif behind a full-width or right-column
  block is therefore cut, not drawn under text. If less than 10% of the
  motif area stays visible, it is hidden. The still frame in exports uses
  the same boxes. Tests: a full-width block and a right-column block over
  the `content` corner placement, wide and narrow, and two blocks whose
  16 px margins overlap. `content` slides default to
a small, low-opacity motif in a corner instead of a safe line. The Background
screen draws the line dashed while the tab is open.

### 5.3 Progress and motion

- **Progress** (`progress: true`): `t = index / max(1, total − 1)` over the
  visible **authored** slides. Generated section cards are excluded from
  `index`, `total` and role inference (§3.5) on every surface (editor,
  Present, PDF), and take the `t` of the slide that follows them, so every
  surface computes the same value. The motif uses `t` for a fixed offset (for example the orbit
  dot angle). It is a still value per slide, so it renders in thumbnails,
  gallery and every export exactly as shown.
- **Ambient motion** (`motion.type` ≠ `none`, `speed` > 0): runs on the
  main stage of Present and of presenter view (the current slide), and in the
  editor only with the per-user toggle below. The
  presenter view's next-slide preview, thumbnails and strip draw the still
  frame (§6.6). It stops when
  `prefers-reduced-motion: reduce` matches (reuse the existing check in
  `part-canvas.jsx`), when the tab is hidden, and in every export.
  Thumbnails, gallery and exports always draw the still frame at phase `t`.
- **Editor motion toggle** (per user, not per deck): "Play motion while
  editing", default off, stored with the user's local app preferences and
  never in the deck, so a deck cannot turn it on. When on, only the main
  canvas of the slide being edited moves. The same stop rules apply, plus:
  paused while a block is being edited or dragged. Without the toggle the
  editor shows the still frame.

## 6. How each screen uses the config

### 6.1 Config (deck JSON)

The schema in §3. All keys optional; the canvas's six annotations map to
§3.1 (tokens), §4.4 (fonts), §5.1 (motif enum), §3.2 roles, §3.4 per-slide,
§4.1 (same rules on every door).

### 6.2 Brand pane › Theme

- Reads: `theme` (resolved), count of slides with a legacy fill.
- Preset cards write `theme.id` plus the preset's tokens and fonts in one
  `SET_THEME`. Editing one token keeps `id` (the base preset, which still supplies the
  default motif and any token not set) and stores the edited token; the card
  then shows "agentIA (edited)". There is no `"custom"` id.
- Token rows: colour picker (hex), value, contrast chip (§4.5).
- Font dropdowns list only ids from `THEME_FONTS` valid for that slot.
- Banner: "Theme applies to all N slides. M slides keep their own background."
- **Migration dialog (asked once).** When a deck goes from no `theme` to a
  theme (Theme tab, or a Vera `set_theme`) and M > 0 slides have their own
  fill, one dialog lists them with thumbnails and offers:
  **Keep as they are** (default, focused) or **Move to theme**. Move removes
  `bg`, `bgGradient`, `color`, `mutedColor` and `accent` from those slides in
  one undo step; a slide with `bgImage` is listed but kept (a picture is
  content, not a colour). It needs no stored flag: it fires only on the
  no-theme → theme change, which happens again only if the theme is removed. The
  banner keeps a "Move M slides to theme" link for later. Vera never moves
  them without this dialog or an explicit user ask.

### 6.3 Brand pane › Background

- Reads/writes `branding.background` through `SET_BRANDING` (so
  `sanitizeBranding` → `sanitizeBackground` guards it).
- Motif picker (enum), role tabs with a 3×3 anchor grid (each cell writes a
  preset `[x, y]`), scale and opacity sliders bound to the §3.2 clamps.
- Motion toggles: "Ambient motion in Present" (`motion.type`), "Move with
  slide number" (`progress`), "Stops for reduced motion (always)" shown as a
  fixed, disabled-on row: it is not a setting.

### 6.4 Per-slide override

- "Background ▾" in the slide toolbar. Writes `slide.background` through the
  existing slide update action (so `sanitizeSlide` guards it).
- "Apply to all content slides" writes the same `slide.background` to every
  slide whose resolved role is `content`, as **one** undo step.
- The slide list shows the role chip and a `custom` chip for any slide with
  `slide.background` or a legacy fill.

### 6.5 Vera

New tools in `part-engine.jsx` — the `executeTool` switch and the system
prompt's tool contract change together:

| Tool | Arguments | Effect |
|---|---|---|
| `set_theme` | `{ base?, tokens?, fonts?, strokeWeight? }` | `base` = preset id; merges, then `SET_THEME` |
| `set_background` | `{ motif?, colors?, progress?, motion?, roles? }` | merges into `branding.background`, then `SET_BRANDING` |
| `check_contrast` | `{}` | read-only; returns the §4.5 ratios |

- Tool results go through the same reducer actions, so the same sanitizers;
  a Vera result is as untrusted as a deck file.
- The `## BRANDING` state block in the system prompt also shows the resolved
  theme, so Vera does not re-apply colours per slide.
- One Vera turn that changes the look is **one** undo step ("Undo (one step)"
  on the canvas). Today each dispatch makes its own history entry and chat
  dispatches lanes and branding separately, so this needs a new compound
  reducer action, `APPLY_LOOK { theme?, branding?, slides? }`, that runs every
  sanitizer and makes one history entry. "Move to theme" (§6.2) and "Apply to
  all content slides" (§6.4) use the same action.
- Tool handlers run `sanitizeTheme` / `sanitizeBackground` **before** they
  write the in-loop working state. Today `set_branding` writes raw model
  arguments into it, and that state is echoed into the next system prompt;
  the new tools must not copy that pattern, and `set_branding` is moved to
  the same rule in phase 1.
- Vera keeps slides with a legacy fill unchanged unless the user asks; its
  closing summary says how many it kept.
- Tools that write raw per-slide colours (`edit_slide`, `batch_restyle`) stay, but the
  prompt prefers tokens.

### 6.6 Present

- Draws the motif with ambient motion on the current slide only (§5.3);
  progress-driven offsets step per slide.
- Presenter view: the main current-slide stage moves as in Present; the
  next-slide preview and the slide strip show the still frame.
- No change to navigation, clock or session code.

### 6.7 Export

| Background part | PDF vector | PDF image | PPTX | HTML |
|---|---|---|---|---|
| Line motifs | vector paths | in the image | native shapes | live SVG |
| Mesh (blur) | image, 2× | in the image | picture | live SVG |
| Ambient motion | still frame | still frame | still frame | plays in Present |
| Progress position | kept | kept | kept | kept |
| Theme fonts | embedded | in the image | mapped + warning | bundled (inline `data:` woff2, §4.4) |
| Text-safe zone | kept | kept | kept | kept |

- PDF vector: a path extractor reads `MotifLayer` geometry **after** the
  block-exclusion and `safeX` clipping has been applied to the geometry (or,
  when a mask is active and geometry cannot be pre-clipped, the motif is
  rasterised at 2× and placed as an image under the vector text). Every
  number written into a path operator goes through a fixed-decimal encoder
  (`pdfNum`, finite only, no exponent, clamped to the page box); every string
  still goes through `pdfStringEncode`.
- PPTX has no mask: when block exclusion or `safeX` clipping is active the
  motif is exported as one picture (still frame); otherwise as native shapes.
  "Text-safe zone: kept" in the table depends on this rule.
- PPTX: circles and lines become `p:sp` shapes; colours are the resolved hex
  tokens; text goes through `pptxEsc`. A theme font that PowerPoint may not
  have is mapped to a safe family and the export dialog lists the swaps.
- HTML: the standalone export carries `theme` and `branding.background` in the
  embedded deck JSON (via `escapeForScriptContext`) and draws with the same
  `MotifLayer`.
- Markdown: the embedded save JSON carries `theme` the way it carries
  `branding` today; the Markdown text itself ignores the look.
- The export dialog's "Include background" toggle (default on) draws the slide
  with motif `none` when off.

## 7. Security rules (from the Config screen)

1. **New colour values live only in `theme.tokens`.** The new keys
   (motif colour slots) hold token names, never colours. Existing colour
   fields (slide, block, `branding.footer*` / `accentColor`) keep accepting
   colours as today, through `cssColor`. Every token passes the hex grammar
   and `cssColor`.
2. **Fonts are allowlist ids.** No URL, family string or `@font-face` from the
   deck; artifact mode and both exporters keep working.
3. **Motif is an enum drawn by Vela.** The deck sends names, clamped numbers
   and token references. No CSS, SVG, filter or shader from the deck.
4. **Roles place the motif** with numbers only; role comes from `slide.role`
   or inference.
5. **Per-slide override** can switch the motif off or change it, never inject
   drawing code. An old per-slide `bg` still wins.
6. **Same rules on every door.** Import, storage reload, reducer and Vera
   results use one sanitizer per object; `validate.py` checks the same rules;
   fallbacks follow §4.1 (per key; import → defaults, other doors → previous
   value).

Plus, from `docs/SECURITY.md`: no new value may reach a sink that fetches on
render, and nothing here may restyle the app chrome — `MotifLayer` renders
inside the slide's clipped canvas only. Changelog and PR text for this work
follow the security-fix disclosure rules in `CLAUDE.md`.

## 8. Backward compatibility

- A deck with no `theme`, no `branding.background`, no `slide.role` and no
  `slide.background` renders pixel-identical to today. A UI-test suite pins
  this with the demo deck.
- Saving such a deck writes byte-identical JSON (no empty `theme: {}`).
- Older Vela builds ignore the new keys (the allowlists drop them), so a deck
  saved by a new build still opens in an old one, without the look.

## 9. Tests

- `tests/test_vela.py`: `validate.py` accepts the canvas example and rejects
  each malformed field (wrong type, numeric string, NaN/Infinity, unknown
  enum, colour with function syntax, extra key, `_` key, array where an
  object is due). Finite out-of-range numbers are **clamped**, not rejected:
  the tests assert the clamped value (for example `scale: 9` → `2`,
  `opacity: -1` → `0`), the same in JS and Python.
- UI-test suites (`part-uitest2.jsx`): `theme-tokens` (precedence table §3.8),
  `motif-roles` (inference §3.5, safe zone), `motif-motion` (moves on the Present
  and presenter main stage; in the editor only with the per-user toggle on,
  paused while a block is edited or dragged; stops for reduced motion and a
  hidden tab; thumbnails, gallery, presenter previews and every export always
  still), `theme-doors` (the same malformed
  input through import, reload, `SET_THEME` / `SET_BRANDING` and a Vera tool
  result: every door rejects the same fields and applies the same clamps;
  then each door's own fallback from §4.1 is asserted separately: import
  fills defaults, reload and reducer drop the field or keep the previous
  value).
- Browser-truth check (`vela-browser-test` skill): no network request when a
  deck carries hostile values in every new field.
- Export checks: one motif deck through PDF vector, PDF image, PPTX and HTML;
  PPTX opens and shapes carry the token colours.
- Back-compat: demo deck screenshot unchanged (section cards included); save
  round-trip byte-identical.
- Persistence: theme-only edit → autosave fires → reload keeps it; `.vela`
  download → re-import keeps `theme` and `branding.background`.

## 10. Delivery phases

Each phase is one PR with its own `VELA_VERSION` minor bump and changelog
bullets.

1. **Schema + sanitizers**: `sanitizeTheme`, `sanitizeBackground`, deck
   plumbing and door inventory (§4.2, §4.3), `validate.py`, docs. No rendering change.
2. **Tokens + fonts render**: precedence §3.8, Theme tab, accent-bar coupling.
3. **Motif engine**: `MotifLayer`, roles, safe zone, Background tab,
   per-slide override, slide-list chips.
4. **Present + motion**: ambient motion, reduced-motion stop, progress.
5. **Vera tools**: `set_theme`, `set_background`, `check_contrast`, one-step undo.
6. **Exporters**: PDF vector/image, PPTX, HTML, Markdown save JSON.
7. **Token links in blocks (v2)**: a block colour field may hold a token link,
   `"$accent"`, matching exactly `^\$(bg|fg|muted|accent|accent2|line)$`.
   One resolver, `resolveColorRef(value, tokens)`, runs before `cssColor` at
   every colour sink (a CI lint lists the sinks and fails on one that skips
   it); an unknown link resolves to nothing, never passes through. Vera writes
   links instead of hex once this ships. Old builds stay safe: today's
   `cssColor` rejects `$`, so a link is dropped, not rendered.

## 11. Rendering requirements from the first slice (PR 209 review)

The first implementation slice surfaced these rules. They apply to every
phase:

- **Every font sink reads the resolved theme fonts.** No renderer may keep a
  hard-coded `font-family` stack for deck content (SVG text in diagram blocks
  included). The fallback when no `theme` is set stays the stack each block uses
  today (Inter for funnel and cycle, §12). A lint check lists `font-family` / `fontFamily` literals in the
  block renderers and fails on a new one outside `THEME_FONTS` and `FONT`.
- **Secondary text follows `muted`, only where the theme applies.** The
  renderer's dim text colour (`textDim`) is `tokens.muted` when a `theme` is
  present **and** the slide has no legacy fill (§3.8). In every other case it
  stays `T.textDim`, as today; `slide.mutedColor` does not feed `textDim`
  (it never did). This keeps old decks pixel-identical and old-fill slides
  at their old contrast.
- **Auto-fit re-measures on font change.** The layout key that triggers
  fit/shrink includes the resolved fonts, so a font-only change re-fits.
- **Contrast checks use resolved values.** Any contrast warning or auto-fix
  compares the effective text colour with the effective background after
  §3.8, never a fixed default.

### 11.1 Alignment with the first slice (PR 209)

This spec is authoritative. PR 209 must match it, or this spec records the
change. Known gaps at the time of writing: the deck `theme.id` accepts any
well-formed id instead of the six presets (§3.1); there is no `fill` mode and
no `SET_THEME` action (§4.1); the door inventory (§4.2) and number rule
(§4.1) apply to it as well.

## 12. Decisions log

- **Presets (v1):** `agentia`, `editorial`, `health`, `pop`, `light`, `dark`.
  Decided by the product owner, 2026-12-12.
- **Per-slide theme:** a slide may carry a partial `slide.theme` (tokens and
  fonts, any subset), merged per key over the deck theme (§3.4). Decided by
  the product owner, 2026-12-12.
- **Motion while editing:** optional per-user toggle, default off (§5.3).
  The deck key `motion.presentOnly` is dropped. Decided by the product
  owner, 2026-12-12.
- **Old slides with their own fill:** keep their look, no motif, and the
  user is asked once when a theme is first applied (§6.2 migration dialog).
  Decided by the product owner, 2026-12-12.
- **Block colours and themes:** blocks follow theme changes through token
  links, shipped after v1 (phase 7). v1 blocks keep hex. Decided by the
  product owner, 2026-12-12.
- **Font delivery:** web fonts in the Claude.ai artifact; bundled files in the
  desktop app and the standalone HTML export (§4.4). Decided by the product
  owner, 2026-12-12.
- **Diagram fonts:** funnel and cycle diagrams follow the theme fonts. Decks
  without a `theme` keep Inter there, as today. Decided by the product
  owner, 2026-12-12.

## 13. Resolved technical questions

- **Q6 — Compact / Turbo.** Resolved as a tech choice: `theme` stays
  Full-only like `branding` (§1). Compact carries `slide.role`,
  `slide.background` and `slide.theme` under new short keys chosen in phase 1
  (not `t`, which compact already uses for a theme reference, and not `T`).
  Turbo is positional and already drops `branding` and unknown slide keys:
  it also drops `theme`, `role`, `background` and `slide.theme`, and
  `vela deck turbo` prints a warning when it does. Phase 7 token links use
  `$` names that are reserved against compact palette aliases, and the
  palette expansion must stop using substring replace on them.
