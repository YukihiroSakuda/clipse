# UI Precision Pass — Design

**Date:** 2026-12-02
**Status:** Approved — ready to plan

## Intent

Clipse's UI has a deliberate identity: a dark, dense, monospace, cyan-accented
workspace that reads as a developer's tool. The user wants that identity kept
and the *execution* raised — "個性をもったまま精度を上げる". So this is not a
redesign. Nothing here changes what the app looks like *in kind*: it stays
monospace, stays near-black, stays cyan.

What it changes is that the identity is currently delivered by accident in
several places, and measurably broken in others. Three examples, all verified
rather than assumed:

- The UI font is `JetBrains Mono`, which **is not installed on Windows and is
  not bundled**, so the app actually renders in Cascadia Code or Consolas
  depending on the machine. And none of the three has Japanese glyphs, so every
  mixed-script label (`保存先フォルダ` + `デフォルト（アプリデータ）`) is set in
  two fonts with different metrics, chosen by the browser rather than by us.
- `--color-text-faint` is **1.88:1** against `--color-surface`. That is below
  even the 3:1 floor for non-text UI. It is why the Settings hints and the
  gallery's pending-thumbnail icon are hard to see.
- `--color-border`, the token that draws the boundary of nearly every control
  in the app, is **1.49:1**.

And the system that is supposed to prevent drift has drifted: `design-system/
MASTER.md` describes a different design ("Studio Dark", `#0F1117`, Electric
Blue `#4F8EF7`, Inter, 4–14px radii) than the one that ships ("Techy Solid",
`#1E1E1E`, cyan `#22D3EE`, monospace, 2–4px radii). They share only token
names. Meanwhile ~111 hardcoded colours sit in the module CSS, including the
previous system's `#0f1117` and three near-identical blacks
(`rgba(26,26,26,.85)`, `rgba(16,16,20,.72)`, `rgba(8,11,15,.72)`).

## Goals

1. The app's **CSS chrome** renders in the typeface we chose, on every machine,
   in both scripts. *(Canvas-drawn text is explicitly out of scope — see
   Non-goals. Goal 1 was originally written as "the app renders in the typeface
   we chose", which would have claimed more than this pass delivers.)*
2. Every colour that carries text or defines a control meets its contrast floor,
   **including in hover and selected states**.
3. The tokens are the single source of the values: no hardcoded colours, no
   `font-size` bypasses, and a radius scale whose steps differ.
4. The bright accent `#22D3EE` means one thing, so that **emphasis** tells the
   user what is active. *(See "The accent rule" for why this is narrower than
   "colour tells the user what is interactive", which this pass cannot deliver
   without re-hueing the neutrals — a change the user considered and declined.)*
5. `MASTER.md` describes the system that actually ships.
6. Each screen loses its one or two details that read as unfinished.

## Non-goals

- Changing the identity: monospace UI, near-black surfaces and a cyan accent all
  stay. No light theme. **The neutral text scale stays cyan-tinted.**
- Restructuring the CSS into a shared component layer (approach C below). The
  values are what is broken, not the structure.
- **Canvas-drawn text.** `draw/text.ts:27`, `text.ts:219`, `text.ts:240` and
  `draw/shapes.ts:85` hardcode `bold ${px}px "Inter"`, and Inter is neither
  installed on Windows nor bundled — the same bug the intent opens with, one
  layer down. It stays out because the fix is the riskiest edit available here:
  those same font strings feed `measureTextBounds` / `getBubbleBodyBox`, whose
  exact numbers the characterization tests pin; it changes the pixels of
  **already-saved images** and of documents re-rendered from their sidecars; and
  canvas text does not re-render when a webfont loads, so it would need
  `document.fonts.ready` gating before the first draw or the first paint after
  launch would take the fallback permanently. Worth its own project.
- Any change to capture, overlay, canvas or IPC behaviour. This pass touches
  stylesheets, tokens, and small amounts of JSX for the composition items.
- Japanese UI labels. CLAUDE.md's rule stands: structural labels stay English,
  prose stays translatable.

## Anti-goals

Things that would make this a failure even if every item shipped:

- **A slower hotkey.** Nothing here may touch the PrintScreen → overlay path.
  The bundled font must not add a blocking fetch or a reflow to the overlay,
  which is the one window where latency is a feature — see 1.1 on why
  `font-display` is `block`, not `swap`.
- **A UI that no longer looks like Clipse.** If the result could be mistaken for
  a generic Tailwind dashboard, the identity was lost even if contrast passes.
- **Contrast chased to the point of flatness.** Each token gets the floor its
  *job* requires; disabled controls are exempt, and so are scrims over
  arbitrary image pixels, where contrast is indeterminate by construction.
- **A feature removed to make a screen tidier.** This is a visual pass. See the
  withdrawn items.

## Constraints

- Windows-only app; fonts available without bundling are what Windows ships.
- Store build size matters (app is ~4.6MB). A full CJK font is megabytes.
- `npm` registry is reachable from this environment; `cdn.jsdelivr.net` is not.
  Fonts therefore come in as an npm dependency, not a CDN link — which is the
  better answer anyway, since it is versioned and in the lockfile.
- No CSP change is required: `tauri.conf.json` declares no `font-src`, so it
  falls back to `default-src 'self'`, and a bundled relative woff2 is
  same-origin. Vite will not inline it (well over the 4KB threshold).
- 15 CSS module files, ~3700 lines. Changes must be reviewable.

## Approaches

Three were considered. The user picked **B**.

**A — Tokens, font and contrast only.** Fix `globals.css`, fold the hardcoded
colours back into tokens, rewrite `MASTER.md`. No layout moves at all.
*Trade-off:* lowest risk and smallest diff, every screen improves at once — but
it does not answer what was asked. The user looked at the app and found it
unprofessional; the editor's permanent F-key legend and the gallery's useless
filename truncation are what they were looking at, and A leaves both.

**B — A, plus accent discipline, plus one or two composition fixes per screen.**
*(chosen)* Keeps the identity; changes what the screens feel like when opened.
*Trade-off:* needs a judgement call per screen, so review is longer.

**C — Extract a shared component layer first, then restyle.** Section header,
settings row, segmented control, toggle button, icon button and panel each get
one implementation. *Trade-off:* it is the only option that stops future drift,
but it spends its risk in the wrong place: the CSS structure is not what is
broken, and those 3700 lines include the overlay and canvas, where behaviour
lives. Taking a capture-path risk for a visual goal is the wrong trade. Worth
revisiting as its own project later.

B ships in two phases, A being phase 1 and independently releasable.

## Scope

**Ten routes plus one component**, not the "nine windows" an earlier draft
claimed: Editor, Gallery, Settings, Overlay, Toast, QuickMenu, FixedCapture,
Recorder, Pin, ScrollProgress, and `HelpModal` (which has its own 2.9KB
stylesheet, 5 colour literals and two `font-size` bypasses, and was missing
from the earlier draft entirely).

`Overlay.module.css` (31 lines), `ScrollProgress.module.css` and
`HelpModal.module.css` get phase-1 token substitution only — no composition
changes. The overlay in particular sits on the latency-critical path.

## Phase 1 — Foundation

### 1.1 Typeface

`npm i @fontsource/jetbrains-mono` (5.3.0 resolves), self-hosted, Latin subset,
weights **400/500/600/700**. 700 is included because module CSS uses
`font-weight: 700` in five places; without the real weight a monospace face is
synthesised into fake bold with wrong advance widths.

**`font-display: block`, not `swap`.** The anti-goals forbid a reflow in the
overlay, and the overlay's `.hint` uses `--font-ui` — a swap reflow would land
at exactly the moment of capture. `block` holds the first paint briefly instead,
which is correct for a local same-origin woff2.

The two font tokens get distinct jobs, which they do not have today (both are
currently the same stack):

```css
/* UI chrome. Latin from JetBrains Mono; Japanese from a named Windows face,
   chosen rather than fallen back into. */
--font-ui: 'JetBrains Mono', 'BIZ UDGothic', 'Yu Gothic UI', Meiryo,
           'Cascadia Code', Consolas, monospace;

/* Tabular data where columns must line up and no Japanese appears:
   file paths, hex values, dimensions, OCR output. */
--font-mono: 'JetBrains Mono', 'Cascadia Code', Consolas, monospace;
```

**Builder's call, stated here rather than agreed:** Japanese is set in
`BIZ UDGothic` → `Yu Gothic UI` → `Meiryo`. A monospace CJK face (Sarasa
Gothic, UDEV Gothic) would suit the identity better but costs megabytes against
a 4.6MB app and a Store listing. Latin and Japanese therefore remain two faces;
the change is that we pick the pairing instead of inheriting whatever the
machine has.

### 1.2 Colour tokens

Measured against the three solid surfaces (`--color-bg #1E1E1E`,
`--color-surface #2E2E2E`, `--color-panel #141414`) **and against the hovered
surface** `#3F3F3F` (`rgba(255,255,255,.08)` over `#2E2E2E`, the hover tint
used in Editor, Toast and Toolbar). The quoted figure is the worst of the four.

Including hover is a deliberate tightening: `--color-border` at 0.36 measures
**2.82** on a hovered control, i.e. it fails the 3:1 floor it was raised to
clear, in precisely the state where a control boundary is doing its job.
Darkening the hover tint instead was rejected — over the near-black
`--color-panel` it computes to 1.017:1, which is invisible.

**Text — three tiers plus disabled.** An earlier draft had four; there is not
room for two distinguishable tiers above a 4.5-on-hover floor (`#5C9FB8`
measures 3.56 hovered), so the two middle tiers merge.

| Token | Value | Worst | Job |
|---|---|---|---|
| `--color-text-primary` | `#E0F4FF` | 11.14 | Body, labels, values |
| `--color-text-secondary` *(new)* | `#8FC4D6` | **5.53** | Hints, explanatory prose, metadata, dates, counts |
| `--color-text-disabled` *(replaces `--color-text-faint`)* | `#54768F` | 2.82 | **Disabled controls only**, which WCAG exempts |

`--color-text-muted` is retained as an alias of `--color-text-secondary` so the
~40 existing references need not all change in one commit; new code uses
`secondary`. `--color-text-faint` is removed rather than re-valued — its failure
was its name as much as its value: "faint" invited use for anything
de-emphasized, including live placeholder text and the gallery's
pending-thumbnail icon, neither of which is disabled.

Note `--color-text-secondary` is **already referenced** from three places where
it is undefined and therefore inherited: `Settings.module.css:193` (`.btn`),
`:211` (`.value`), `Editor.module.css:327` (`.ocrConsentBody`). Defining it
changes those three elements — a latent bug fix, not a new token. Removing
`--color-text-faint` also requires JSX edits: it is referenced from four TSX
inline styles (`Gallery.tsx:584,588,598`, `Editor.tsx:1578`), which a
CSS-only check would not catch.

**Borders — split by whether they identify a control:**

| Token | Value | Worst | Job |
|---|---|---|---|
| `--color-border` | `rgba(255,255,255,0.40)` *(was 0.16, 1.49)* | **3.13** | The boundary of a control: inputs, buttons, segmented controls |
| `--color-divider` *(renames `--color-border-subtle`)* | `rgba(255,255,255,0.09)` | 1.25 | Decorative separators only — never the sole thing identifying a control |
| `--color-border-strong` | `rgba(255,255,255,0.52)` *(was 0.28)* | 4.17 | Emphasis, focus-adjacent |

WCAG 1.4.11 asks for 3:1 only where a boundary is the sole means of
identifying a control, which is why `--color-divider` may stay decorative. The
rename is the load-bearing part: `border-subtle` reads as "a quieter border"
and got used as one.

**Semantic:**

| Token | Value | Worst | Note |
|---|---|---|---|
| `--color-danger` | `#FF6B6B` *(was `#FF3B3B`, 3.84)* | 4.89 | Danger *text and icons* |
| `--color-danger-fill` *(new)* | `#FF3B3B` | — | Filled destructive buttons; a fill's own contrast is not the requirement — its label's is |
| `--color-accent` | `#22D3EE` *(unchanged)* | 7.51 | Already passes; identity preserved |
| `--color-success` / `--color-warning` | unchanged | 10.13 / 7.83 | Already pass |

Dark text on an accent fill measures 10.19:1 (`#141414` on `#22D3EE`), so
accent-filled primary buttons keep dark labels.

### 1.3 Radius

Four tokens currently hold two values (`sm:2 md:2 lg:4 xl:4`), so the scale
carries no information. Replaced with three distinct steps that stay sharp:

```css
--radius-sm:   2px;  /* inputs, tool buttons */
--radius-md:   4px;  /* cards, panels */
--radius-lg:   6px;  /* modals, floating windows */
--radius-full: 9999px;
```

`--radius-xl` is removed. It has **zero** uses outside its own definition, so
removal is free and the earlier draft's "every current `xl` use becomes `md` or
`lg`" was a no-op.

### 1.4 Shadows lose their cyan

`--shadow-1` is *only* a cyan ring today, and `--shadow-3`/`--shadow-4` carry
cyan glows. That is a second accent competing with the first, and it is why
floating surfaces read as tinted. Shadows become black-only; elevation is
depth, not colour.

### 1.5 Type scale

`--fs` is bypassed in **28 places**, not the one an earlier draft claimed —
including 9px in Toolbar, Gallery, Editor and Recorder, and three separate 10px
rules in Gallery alone (`.cardDate`, `.cardSize`, `.hintSub`). Add
`--fs-2xs: 10px` and `--fs-3xs: 9px` so each has a token. **Phase 1 does not
change any size**, only where the value comes from; whether 9px is too small for
a monospace face at Windows scaling is a separate question, deliberately not
bundled into this pass.

Also fix `--fw-regular`, referenced from `Gallery.module.css:458` and never
defined (the defined token is `--fw-normal`).

### 1.6 Hardcoded colours

Fold the ~111 literals in the module CSS back onto tokens. The three
near-identical blacks collapse onto `--color-panel` with an alpha token; the
14 inline `rgba(34,211,238,…)` accent variants collapse onto `--color-accent`
and `--color-accent-dim`; one-offs (`#f5c542` on the favourite star, `#0f1117`)
take the nearest semantic token.

**Verification:** a check that greps for colour literals and fails on any
outside an allowlist, run in CI alongside the existing jobs. Scope and
exemptions, all settled as builder's calls:

- **Module CSS only.** `globals.css` is excluded — it must hold the literals.
  TS is excluded by construction: canvas `fillStyle` cannot take a CSS custom
  property without `getComputedStyle`, so `palette.ts` (250 literals),
  `AnnotationCanvas.tsx`, `Overlay.tsx` and `useCropSession.ts` could never
  satisfy it.
- **Allowlisted:** scrims that sit over arbitrary image pixels, where contrast
  is indeterminate by construction — Pin's toolbar `rgba(16,16,20,0.72)` over a
  pinned image, Gallery's `.editHintOverlay` (`#fff` on `rgba(0,0,0,0.55)` over
  a thumbnail) — and the white hover tints.
- **`Recorder.module.css:214` is allowlisted too.** Its `#888` lives inside a
  `data:image/svg+xml` background-image as `stroke='%23888'`, where a custom
  property cannot be interpolated. Tokenising it means restructuring the control
  (mask-image plus background-color, or an inline SVG element), which is JSX
  work that does not belong in the low-risk half of the pass.

### 1.7 `MASTER.md`

Rewritten to describe the shipping system: the real palette with its measured
contrast figures, the font stacks and why Japanese is a separate face, the
radius scale, and the accent rule from phase 2. The point is that the next
person to open it is not told about a design that does not exist.

### 1.8 The render harness

Committed as part of phase 1, under `scripts/ui-harness/`. It is not optional
tooling: every phase's acceptance gate below requires before/after screenshots
of all ten routes at their real window sizes, and on a Windows-only app with no
Windows runner, rendering the routes with the Tauri API stubbed is the only way
anyone has seen these screens at all — it is how every finding in this document
was made.

It needs: Vite aliases replacing `@tauri-apps/api/{webviewWindow,event,window,
dpi,app,core}` and the two plugins with stubs; fixture state per route (gallery
captures, an editor image, a monitor list); and a Playwright script that visits
`?w=<label>` per route at the sizes from `window.rs`. Playwright and Chromium
are already available in this environment.

## Phase 2 — Accent discipline and composition

### 2.1 The accent rule

**The rule: the bright `--color-accent` `#22D3EE` marks "interactive, and
currently active or selected". Nothing else.**

What this rule can and cannot do has to be stated plainly, because an earlier
draft overclaimed it. Every "neutral" text token in this system is itself
cyan-tinted (`#E0F4FF`, `#8FC4D6`, `#54768F`), so moving something from
`--color-accent` to `--color-text-secondary` changes its *emphasis* but not its
*hue*. The user was asked whether to re-hue the neutrals to grey and **declined**
— that would be the largest visual change in the pass and sits against the
non-goal of keeping the identity. The consequence, accepted knowingly: **colour
alone will still not tell the user what is interactive; brightness will.** Goal
4 is written to match.

One prescribed edit from the earlier draft is therefore dropped as already
shipping: "quick-menu icons → muted" is what `QuickMenu.module.css:43` and
`QuickMenu.tsx:153` already do, with accent confined to the selected row.

Concrete edits that remain:

- Counts, dates and metadata → `--color-text-secondary`.
- Section headers (`LANGUAGE`, `COLOR`, `STROKE WIDTH`) → `--color-text-secondary`;
  the small cyan bar before Settings' headers stays, as the one deliberate
  accent flourish.
- Hint prose → `--color-text-secondary`.
- Control borders → the neutral border tokens; accent borders only on the
  active control.
- **One accent-emphasised element per window**, the primary action. In the
  editor, Save and Copy are both accent-*outlined* today (`.hBtnPrimary`; the
  editor has no accent fill at all) — Save keeps it, Copy goes neutral.
  `Editor.module.css:131` and `:421` already assert this intent in comments, so
  phase 2 is partly formalising what that file already says.

### 2.2 Per-screen composition

| Screen | Change | Why |
|---|---|---|
| **Editor** | Remove the permanent F-key legend from the left rail; the shortcut moves into the existing tooltip. | 13 key labels stacked vertically carry as much weight as the icons, and read as a keyboard chart rather than a toolbar. |
| **Gallery** | Truncate filenames in the middle, not the tail. | `clipse_261202_09123…` cuts exactly the part that distinguishes one capture from another, so all twelve read alike. |
| **Gallery** | Put the two filter groups on one row with clearer separation. | Six pills in two competing groups, both with counts, is the busiest thing on the screen. |
| **Settings** | Group the rows of a section into one bordered block with dividers, instead of one bordered card per row. | The page is currently a stack of single-row boxes, so rows that belong together do not group. |
| **Toast** | Rewrite the copy and centre the content. | It is the most-seen surface in the app; it is wordy, exclamatory ("Copied to clipboard!" / "Click here if you want to edit"), and its bottom third is empty. |
| **Fixed Capture** | One treatment for "selected" instead of three. | A 360px window shows a tinted fill, a cyan outline and a solid cyan fill for the same concept. |
| **Recorder** | Centre the content block. | A 540×210 window with its controls in a thin band and empty space above and below. |
| **Pin** | Give close a different weight from copy and crop. | Three same-weight cyan icons, one of which discards the pinned image. |

**Toast copy goes through `t()`.** It is the one prose-bearing window that never
reads `AppSettings.language`, while Editor, Overlay, FixedCapture, Recorder,
Settings and AnnotationCanvas all do, and CLAUDE.md makes explanatory prose
translatable. The window is prewarmed and reused, so the language is fetched
once at prewarm rather than per show, which also avoids a first-frame flash.

### 2.3 Withdrawn

Two items from the earlier draft are withdrawn, both because the premise was
wrong:

- **"Show the checkerboard only when the image has alpha."** The checkerboard is
  not decorative. `surface.ts:9-14,33-38` and `draw/pixels.ts:80`: the erase
  tool punches a `destination-out` hole and the checker is the only thing that
  reveals it — which is why annotations are composited through an offscreen
  buffer at all. An opaque PNG plus one erase stroke produces real transparency
  in the exported file, and against a flat field that reads as "I painted a grey
  rectangle". Pasted `image` annotations can carry alpha too. Relatedly, the
  image's drop shadow (`rgba(0,0,0,0.55)`, blur 28, `AnnotationCanvas.tsx:524`)
  is tuned to lift the screenshot off the checker and would mostly disappear
  against flat near-black.
- **"Make Important a single toggle."** `Gallery.tsx:39` is
  `'all' | 'important' | 'other'`, and "Other" carries its own count
  (`otherCount`, line 253). A toggle yields two states, so this would delete a
  filter in a visual pass. Only the one-row consolidation remains.

## What is left to the builder

- Exact spacing values within a screen, as long as they come from the `--sp-*`
  scale.
- Whether a given phase-1 literal maps to an existing token or earns a new one.
- Tooltip wording for the editor rail (English, per CLAUDE.md).
- The middle-truncation implementation for filenames (CSS or JS).
- Toast copy, within "terse, no exclamation mark, translatable prose".
- How the two gallery filter groups are separated on one row.

## Verification

Each phase must show, before being called done:

- `npx tsc --noEmit`, `npm test`, `cargo check --all-targets`, `cargo test` —
  all green. The CI added in #41 runs these, Rust on Windows.
- The colour-literal check from 1.6 passing.
- A contrast table in the PR, recomputed from the shipped tokens, for every text
  and border token against all three solid surfaces **and the hovered surface**.
- Before/after screenshots of all ten routes, rendered at their real sizes
  through the committed harness (1.8), in the PR.
