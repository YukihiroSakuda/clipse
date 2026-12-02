# Design System — Techy Solid

## Status

**This describes what ships.** The previous version of this file described
"Studio Dark" — `#0F1117`, Electric Blue `#4F8EF7`, Inter, 4–14px radii — a
design that had never shipped. The app has always been near-black, cyan and
monospace. The two shared only token names, and nothing noticed, because a
document is not a check.

So the values below are **enforced**, not advised. `src/lib/__tests__/design.audit.test.ts`
reads the real stylesheets on every `npm test` — which CI already runs — and
fails on:

- a `var(--x)` in module CSS that no token defines (unless it carries a fallback)
- a token below the contrast floor its job requires, on any of four surfaces
- a token in that table whose value it cannot parse — reported, not skipped
- a label on a coloured fill below 4.5:1 against that fill, with the pairs read
  out of the stylesheets rather than declared
- a colour literal in module CSS outside a four-file allowlist
- a `font-size` set in raw pixels

Changing a value here means changing `TOKEN_FLOORS` in `src/lib/design/audit.ts`
deliberately. That is the point.

## Concept

A dark, dense, monospace workspace — the register of a developer's tool, not of
a consumer app. The screenshot is the subject; the chrome is quiet around it.

## Colour

Every figure is the **worst** contrast across four backgrounds: the three solid
surfaces and the hovered one (`rgba(255,255,255,.08)` over `--color-surface`,
which flattens to `#3F3F3F`). The hovered surface is included because a hover
tint *lightens*, making it the lightest thing any UI text sits on — and because
`--color-border` at 0.36 measured 2.82 there, failing the floor it had just been
raised to clear, in the one state where a control's boundary is doing its job.

### Surfaces

```css
--color-bg:           #1E1E1E;  /* app background */
--color-surface:      #2E2E2E;  /* cards, raised rows */
--color-panel:        #141414;  /* header bars, toolbars */
--color-panel-hover:  #1E1E1E;
--color-hover: rgba(var(--color-white-rgb), 0.08);  /* the hover tint, named */
```

### Text — three tiers plus disabled

| Token | Value | Worst | Job |
|---|---|---|---|
| `--color-text-primary` | `#E0F4FF` | 9.30 | Body, labels, values |
| `--color-text-secondary` | `#8FC4D6` | 5.53 | Hints, prose, metadata, dates, counts |
| `--color-text-muted` | alias of secondary | 5.53 | Older call sites; new code uses `secondary` |
| `--color-text-disabled` | `#54768F` | 2.82 | **Disabled controls only** (WCAG exempts them) |

There is no fourth tier, and the reason is arithmetic rather than taste: two
visually distinguishable steps will not fit above a 4.5-on-hover floor. `#5C9FB8`,
the obvious middle step, measures 3.56 there.

`--color-text-disabled` currently has **no users**. All 17 sites of the token it
replaced turned out to be live content — placeholder text, empty-state icons,
two spinners, the gallery's pending-thumbnail icon — and disabled controls in
this app are styled with opacity rather than a colour. It is declared so the job
has a home.

### Borders — split by whether they identify a control

| Token | Value | Worst | Job |
|---|---|---|---|
| `--color-border` | `rgba(255,255,255,0.40)` | 3.13 | The boundary of a control: inputs, buttons, segments |
| `--color-divider` | `rgba(255,255,255,0.09)` | — | Decorative separators **only** |
| `--color-border-strong` | `rgba(255,255,255,0.52)` | 4.17 | Emphasis |

WCAG 1.4.11 asks 3:1 only of a boundary that is the sole means of identifying a
control, which is why `--color-divider` may stay decorative and is exempt from
the gate. Its name is load-bearing: as `--color-border-subtle` it read as "a
quieter border" and got used as one, on controls that then had no visible edge.

### Accent and semantic

| Token | Value | Worst | Note |
|---|---|---|---|
| `--color-accent` | `#22D3EE` | 5.83 | **Interactive, and currently active or selected** — nothing else |
| `--color-accent-hover` | `#06B6D4` | — | Used once, as a background; no text floor |
| `--color-accent-dim` | `rgba(34,211,238,0.12)` | — | Selected-row backgrounds |
| `--color-success` | `#00FF88` | 7.85 | |
| `--color-warning` | `#FFB800` | 6.07 | |
| `--color-danger` | `#FF9090` | 4.84 | Danger **text and icons** |
| `--color-danger-fill` | `#FF3B3B` | — | Filled destructive buttons (the Recorder's Record button); its *label's* contrast is the requirement, and the gate measures it |

Dark text on an accent fill measures 10.19 (`#141414` on `#22D3EE`), so
accent-filled primary buttons keep dark labels.

**What the accent rule can and cannot do.** Every "neutral" token here is itself
cyan-tinted, so moving something off `--color-accent` onto
`--color-text-secondary` changes its *emphasis*, not its *hue*. Re-hueing the
neutrals to grey was considered and declined — it would be the largest visual
change available and would cost the identity. The consequence, accepted
knowingly: **colour alone does not tell the user what is interactive;
brightness does.**

### Channel triplets

CSS cannot build an `rgba()` from a hex custom property, and ~70 of the module
CSS's literals were an existing token's colour at a different alpha — the accent
at nine of them, the danger red at eight. So the channels are the token:

```css
--color-white-rgb:  255, 255, 255;
--color-black-rgb:  0, 0, 0;
--color-panel-rgb:  20, 20, 20;   /* collapsed three near-identical blacks */
--color-accent-rgb: 34, 211, 238;
--color-danger-rgb: 255, 59, 59;
--color-success-rgb: 0, 255, 136;
```

Usage is `rgba(var(--color-accent-rgb), 0.3)`. The audit does not report these:
an `rgba()` built from a custom property is the system working.

### Annotation colours

`--ann-{red,orange,yellow,green,blue,purple,white,black}` are drawn onto the
user's own screenshot, not onto app chrome, so there is no known background and
no contrast floor. They are not the UI palette and should not be borrowed for it.

## Typography

```css
--font-ui:   'JetBrains Mono', 'BIZ UDGothic', 'Yu Gothic UI', Meiryo,
             'Cascadia Code', Consolas, monospace;
--font-mono: 'JetBrains Mono', 'Cascadia Code', Consolas, monospace;
```

**JetBrains Mono is bundled** (`@fontsource/jetbrains-mono`, Latin, weights
400/500/600/700, ~87KB, self-hosted). It was named in `--font-ui` for a long
time while being neither installed on Windows nor shipped, so the app actually
rendered in Cascadia Code or Consolas depending on the machine.

700 is included because five module-CSS rules ask for it; without the real face
a monospace bold is synthesised, which widens the advance and breaks the columns
the font is there to keep.

**`font-display: block`, never `swap`.** The overlay's hint text uses
`--font-ui`, so a swap reflow would land at the moment of capture — the one
window where latency is a feature. `block` holds the first paint briefly
instead, and its block period is bounded, so a woff2 that never arrives degrades
to Cascadia Code rather than leaving the UI blank. The gate asserts this.

**Japanese is a second face, chosen rather than inherited.** None of JetBrains
Mono, Cascadia Code or Consolas carries a Japanese glyph, so a mixed-script
label has always been set in two faces with different metrics — the change is
that the pairing is now ours. A monospace CJK face (Sarasa Gothic, UDEV Gothic)
would suit the identity better but costs megabytes against a 4.6MB app and a
Store listing.

`--font-mono` deliberately has **no** Japanese face: it is for file paths, hex
values, dimensions and OCR output, where a proportional fallback would break
the alignment it exists for.

### Scale

`--fs-3xs` 9px · `--fs-2xs` 10px · `--fs-xs` 11px · `--fs-sm` 12px ·
`--fs-base` 13px · `--fs-md` 14px · `--fs-lg` 16px · `--fs-xl` 20px

The two smallest steps exist because module CSS set those sizes in raw pixels 24
of the 28 times it bypassed the scale, with no token to reach for. Whether 9px is too small for a monospace face
at Windows scaling is a separate question, deliberately not answered here.

Weights: `--fw-normal` / `--fw-regular` (both 400, two names for one value, both
in use) · `--fw-medium` 500 · `--fw-semibold` 600.

## Spacing

8px grid: `--sp-1` 4 · `--sp-2` 8 · `--sp-3` 12 · `--sp-4` 16 · `--sp-5` 20 ·
`--sp-6` 24 · `--sp-8` 32 · `--sp-10` 40 · `--sp-12` 48.

## Radius

```css
--radius-sm:   2px;   /* inputs, tool buttons */
--radius-md:   4px;   /* cards, panels */
--radius-lg:   6px;   /* modals, floating windows */
--radius-full: 9999px;
```

Three distinct steps, all sharp. There used to be four tokens holding two
values (`sm`/`md` both 2px, `lg`/`xl` both 4px), so picking `md` over `sm`
changed nothing. `--radius-xl` is gone; it had zero uses.

## Shadows

```css
--shadow-1: 0 0 0 1px rgba(0, 0, 0, 0.5);
--shadow-2: 0 2px 12px rgba(0, 0, 0, 0.6);
--shadow-3: 0 4px 24px rgba(0, 0, 0, 0.7), 0 0 0 1px rgba(0, 0, 0, 0.5);
--shadow-4: 0 8px 40px rgba(0, 0, 0, 0.8), 0 0 20px rgba(0, 0, 0, 0.45);
```

Black only. `--shadow-1` used to be nothing *but* a cyan ring, and 3 and 4
carried cyan glows, which made every floating surface read as tinted — a second
accent competing with the first. Elevation is depth, not colour.

## Motion

`--t-fast` 80ms · `--t-normal` 150ms · `--t-slow` 240ms.

`globals.css` zeroes transition and animation **duration** under
`prefers-reduced-motion: reduce`. Note what that does and does not buy: a
`transform: scale()` on hover still happens, it just happens instantly. Motion
that must not occur has to be a property the query can neutralise, or be wrapped
in `@media (prefers-reduced-motion: no-preference)`.

## Z-index

`--z-canvas` 10 · `--z-toolbar` 20 · `--z-panel` 30 · `--z-overlay` 40 ·
`--z-toast` 50 · `--z-modal` 60.

## Icons

[Lucide React](https://lucide.dev/), `strokeWidth={1.5}`, `currentColor`.
`size={16}` in toolbars, `size={20}` in headers.

Per CLAUDE.md's UI language rules: icons first, English for any caption or
`title`, and prose through `t(key, lang)`.

## Seeing it

`npm run ui:harness` then `npm run ui:shots` renders every route at its real
window size (`scripts/ui-harness/`). On a Windows-only app with no Windows
runner, that is the only way to look at these screens — and looking is how the
undefined token, the inert `loading="lazy"` and the rest were found.
