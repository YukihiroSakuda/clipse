# UI Precision Pass — Design

**Date:** 2026-12-02
**Status:** Draft — awaiting approval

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
names. Meanwhile ~111 hardcoded colors sit in the module CSS, including the
previous system's `#0f1117` and three near-identical blacks
(`rgba(26,26,26,.85)`, `rgba(16,16,20,.72)`, `rgba(8,11,15,.72)`).

## Goals

1. The app renders in the typeface we chose, on every machine, in both scripts.
2. Every colour that carries text or defines a control meets its contrast floor.
3. The tokens are the single source of the values: no hardcoded colours, no
   `font-size: 10px` bypasses, and a radius scale whose steps differ.
4. Cyan means one thing, so that colour tells the user what is interactive.
5. `MASTER.md` describes the system that actually ships.
6. Each screen loses its one or two details that read as unfinished.

## Non-goals

- Changing the identity: monospace UI, near-black surfaces and a cyan accent all
  stay. No light theme.
- Restructuring the CSS into a shared component layer (approach C below). The
  values are what is broken, not the structure.
- Any change to capture, overlay, canvas or IPC behaviour. This pass touches
  stylesheets, tokens, and small amounts of JSX for the composition items.
- Japanese UI labels. CLAUDE.md's rule stands: structural labels stay English,
  prose stays translatable.

## Anti-goals

Things that would make this a failure even if every item shipped:

- **A slower hotkey.** Nothing here may touch the PrintScreen → overlay path.
  Bundling a font must not add a blocking download or a layout shift to the
  overlay, which is the one window where latency is a feature.
- **A UI that no longer looks like Clipse.** If the result could be mistaken for
  a generic Tailwind dashboard, the identity was lost even if contrast passes.
- **Contrast chased to the point of flatness.** Raising every token until it
  passes AA would wash out a deliberately dark, low-key workspace. Each token
  gets the floor its *job* requires, and disabled controls are exempt.

## Constraints

- Windows-only app; fonts available without bundling are what Windows ships.
- Store build size matters (app is ~4.6MB). A full CJK font is megabytes.
- `npm` registry is reachable from this environment; `cdn.jsdelivr.net` is not.
  Fonts therefore come in as an npm dependency, not a CDN link — which is the
  better answer anyway, since it is versioned and in the lockfile.
- CSP is `default-src 'self'`, so no remote font may be fetched at runtime.
  Self-hosted woff2 only.
- 15 CSS module files, ~3700 lines. Changes must be reviewable.

## Approaches

Three were considered. The user picked **B**.

**A — Tokens, font and contrast only.** Fix `globals.css`, fold the hardcoded
colours back into tokens, rewrite `MASTER.md`. No layout moves at all.
*Trade-off:* lowest risk and smallest diff, every screen improves at once — but
it does not answer what was asked. The user looked at the app and found it
unprofessional; the editor's permanent F-key legend and the checkerboard behind
an opaque image are what they were looking at, and A leaves both.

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

## Phase 1 — Foundation

### 1.1 Typeface

`npm i @fontsource/jetbrains-mono`, self-hosted, subset to Latin + punctuation,
`font-display: swap`, weights 400/500/600 only. Imported from `globals.css`.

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

Every value below was measured against all three surfaces
(`--color-bg #1E1E1E`, `--color-surface #2E2E2E`, `--color-panel #141414`); the
figure quoted is the worst of the three.

**Text — a four-step scale, each step with a stated job:**

| Token | Value | Worst | Job |
|---|---|---|---|
| `--color-text-primary` | `#E0F4FF` | 12.00 | Body, labels, values |
| `--color-text-secondary` *(new)* | `#8FC4D6` | 7.14 | Hints, explanatory prose |
| `--color-text-muted` | `#5C9FB8` *(was `#4A8FA8`, 3.74)* | **4.60** | Metadata, dates, counts — the lowest tier that may carry text |
| `--color-text-disabled` *(replaces `--color-text-faint`)* | `#54768F` | 2.82 | **Disabled controls only**, which WCAG exempts |

`--color-text-faint` is removed rather than re-valued. Its failure was not its
value but its name: "faint" invited use for anything de-emphasized, including
live placeholder text and the gallery's pending-thumbnail icon, neither of
which is disabled. Those move to `--color-text-muted`.

**Borders — split by whether they identify a control:**

| Token | Value | Worst | Job |
|---|---|---|---|
| `--color-border` | `rgba(255,255,255,0.36)` *(was 0.16, 1.49)* | **3.12** | The boundary of a control: inputs, buttons, segmented controls |
| `--color-divider` *(renames `--color-border-subtle`)* | `rgba(255,255,255,0.09)` | 1.25 | Decorative separators only — never the sole thing identifying a control |
| `--color-border-strong` | `rgba(255,255,255,0.48)` *(was 0.28)* | 4.36 | Emphasis, focus-adjacent |

WCAG 1.4.11 asks for 3:1 only where a boundary is the sole means of
identifying a control, which is why `--color-divider` may stay decorative. The
rename is the load-bearing part: `border-subtle` reads as "a quieter border"
and got used as one.

**Semantic:**

| Token | Value | Worst | Note |
|---|---|---|---|
| `--color-danger` | `#FF6B6B` *(was `#FF3B3B`, 3.84)* | **4.89** | For danger *text and icons* |
| `--color-danger-fill` *(new)* | `#FF3B3B` | — | Filled destructive buttons; the old value kept, since a fill's own contrast is not the requirement — its label's is |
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

`--radius-xl` is removed; nothing needs a fourth step. Every current `xl` use
becomes `md` or `lg` depending on whether it is a card or a window.

### 1.4 Shadows lose their cyan

`--shadow-1` is *only* a cyan ring today, and `--shadow-3`/`--shadow-4` carry
cyan glows. That is a second accent competing with the first, and it is why
floating surfaces read as tinted. Shadows become black-only; elevation is
depth, not colour.

### 1.5 Type scale

Add `--fs-2xs: 10px` for the one real need (`.cardDate`, which hardcodes 10px
today, below the `--fs-xs` floor), so the bypass has a token instead of being
deleted or left hardcoded.

### 1.6 Hardcoded colours

Fold the ~111 literals in the module CSS back onto tokens. The three
near-identical blacks collapse onto `--color-panel` with an alpha token; the
14 inline `rgba(34,211,238,…)` accent variants collapse onto `--color-accent`
and `--color-accent-dim`; one-offs (`#f5c542` on the favourite star, `#888`,
`#0f1117`) take the nearest semantic token. Where a literal turns out to encode
something no token covers, it gets a token rather than staying a literal.

**Verification:** a check that greps the module CSS for colour literals and
fails on any outside an allowlist, run in CI alongside the existing jobs. This
is the only thing that stops 1.6 from being undone a month later.

### 1.7 `MASTER.md`

Rewritten to describe the shipping system: the real palette with its measured
contrast figures, the font stacks and why Japanese is a separate face, the
radius scale, and the accent rule from phase 2. The point is that the next
person to open it is not told about a design that does not exist.

## Phase 2 — Accent discipline and composition

### 2.1 The accent rule

Today cyan marks: active state, counts, dates, section headers, every icon in
the quick menu, control borders, shadows and hint text. When everything is the
accent, colour no longer says what is interactive — which is the single largest
reason the UI reads as amateur despite being carefully tuned.

**The rule: `--color-accent` means "interactive, and currently active or
selected". Nothing else.**

Consequences, each a concrete edit:

- Counts, dates and metadata → `--color-text-muted`.
- Section headers (`LANGUAGE`, `COLOR`, `STROKE WIDTH`) → `--color-text-secondary`;
  the small cyan bar before Settings' headers stays, as the one deliberate
  accent flourish.
- Quick-menu icons → `--color-text-muted`, with accent only on the selected row.
- Hint prose → `--color-text-secondary` (it is currently accent-tinted, which
  makes explanation look like links).
- Control borders → the neutral border tokens; accent borders only on the
  active control.
- **One accent-filled element per window**, the primary action. Where two
  compete today (editor's Save *and* Copy are both cyan-outlined), Save keeps
  the emphasis and Copy becomes a neutral button.

### 2.2 Per-screen composition

One or two items each, chosen from what the rendered screens actually show.

| Screen | Change | Why |
|---|---|---|
| **Editor** | Remove the permanent F-key legend from the left rail; the shortcut moves into the existing tooltip. | 13 key labels stacked vertically carry as much weight as the icons, and read as a keyboard chart rather than a toolbar. |
| **Editor** | Show the transparency checkerboard only when the image actually has an alpha channel; otherwise a flat field. | The checkerboard currently fills the canvas behind fully opaque PNGs, which is noise representing nothing. |
| **Gallery** | Truncate filenames in the middle, not the tail. | `clipse_261202_09123…` cuts exactly the part that distinguishes one capture from another, so all twelve read alike. |
| **Gallery** | Collapse the two adjacent segmented filters into one row: keep All/Images/Videos as a segment, make Important a single toggle. | Six pills in two competing groups, both with counts, is the busiest thing on the screen. |
| **Settings** | Group the rows of a section into one bordered block with dividers, instead of one bordered card per row. | The page is currently a stack of single-row boxes, so rows that belong together do not group. |
| **Toast** | Rewrite the copy ("Copied to clipboard!" / "Click here if you want to edit") and centre the content. | It is the most-seen surface in the app; it is wordy, exclamatory, and its bottom third is empty. |
| **Fixed Capture** | One treatment for "selected" instead of three. | A 360px window shows a tinted fill, a cyan outline and a solid cyan fill for the same concept. |
| **Recorder** | Centre the content block. | A 540×210 window with its controls in a thin band and empty space above and below. |
| **Pin** | Give close a different weight from copy and crop. | Three same-weight cyan icons, one of which discards the pinned image. |
| **Quick menu** | Neutral icons, accent on the selected row only (2.1). | Every icon is cyan, so the selection is carried by background alone. |

### 2.3 Not in scope for phase 2

The overlay (`Overlay.module.css`, 31 lines) is deliberately almost styleless
and sits on the latency-critical path; it gets token substitution from phase 1
and nothing else.

## What is left to the builder

- Exact spacing values within a screen, as long as they come from the `--sp-*`
  scale.
- Whether a given phase-1 literal maps to an existing token or earns a new one.
- Tooltip wording for the editor rail (English, per CLAUDE.md).
- The middle-truncation implementation for filenames (CSS or JS).
- Toast copy, within "terse, no exclamation mark, English label".

## Verification

Each phase must show, before being called done:

- `npx tsc --noEmit`, `npm test`, `cargo check --all-targets`, `cargo test` —
  all green. The CI added in #41 runs these, Rust on Windows.
- The colour-literal check from 1.6 passing.
- A contrast table in the PR, recomputed from the shipped tokens, for every
  text and border token against all three surfaces.
- Before/after screenshots of all nine windows, rendered at their real sizes
  through the existing harness, in the PR.

The harness is throwaway tooling in a scratchpad today. If phase 1 lands, it is
worth committing — rendering every window at its real size without Windows is
how any of this was seen in the first place.
