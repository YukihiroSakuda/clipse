import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

import { contrastRatio, flattenOver, parseColor } from './contrast'
import { findColorLiterals, findVarReferences, parseTokenBlock, stripComments } from './tokens'

/**
 * The design audit: the checks that hold the shipping stylesheets to the
 * system they claim to implement.
 *
 * It reads real files, so it lives apart from the pure helpers in `tokens.ts`
 * and `contrast.ts` and is imported only by `design.audit.test.ts`. That test
 * is the gate, which means `npm test` is the gate, which means CI already runs
 * it without a workflow step of its own.
 */

export type ModuleSource = { file: string; css: string }
export type TsxSource = { file: string; code: string }

const GLOBALS = join('src', 'styles', 'globals.css')

function walk(dir: string, suffix: string, out: string[]): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full, suffix, out)
    else if (entry.name.endsWith(suffix)) out.push(full)
  }
  return out
}

/**
 * Loads `globals.css` and every `*.module.css` under `src/`.
 *
 * `file` is repo-relative with forward slashes whatever the platform, so a
 * failure names the same path on Windows as it does in CI.
 */
export function readDesignSources(root: string): {
  globals: string
  modules: ModuleSource[]
  tsx: TsxSource[]
} {
  const rel = (f: string) => relative(root, f).split(sep).join('/')
  return {
    globals: readFileSync(join(root, GLOBALS), 'utf8'),
    modules: walk(join(root, 'src'), '.module.css', [])
      .sort()
      .map((f) => ({ file: rel(f), css: readFileSync(f, 'utf8') })),
    // TSX is read because several components set custom properties from inline
    // styles, which a CSS-only audit cannot see.
    tsx: walk(join(root, 'src'), '.tsx', [])
      .sort()
      .map((f) => ({ file: rel(f), code: readFileSync(f, 'utf8') })),
  }
}

/**
 * Every `var(--x)` in the module stylesheets whose `--x` no token defines.
 *
 * An undefined custom property does not error — the declaration is simply
 * dropped and the element inherits, which looks like a styling choice. Three
 * of these were shipping when this check was written.
 *
 * **References carrying a fallback are exempt.** `var(--swatch, #888)` in
 * `Toolbar.module.css` is fed at runtime from `ColorSwatchPicker`'s inline
 * style, so `--swatch` is correctly not a token; the fallback is the author
 * saying so. Only a bare `var(--x)` is required to resolve.
 *
 * Module CSS defines no tokens of its own (verified), so `globals.css` is the
 * only source consulted; a locally-defined token would show up here as a false
 * positive, and the failure names it, so it is diagnosable rather than
 * mysterious.
 */
export function auditUndefinedVars(
  globalsCss: string,
  modules: ModuleSource[],
): Array<{ file: string; line: number; name: string }> {
  const defined = parseTokenBlock(globalsCss)
  const out: Array<{ file: string; line: number; name: string }> = []
  for (const { file, css } of modules) {
    for (const { name, line, hasFallback } of findVarReferences(css)) {
      if (!hasFallback && !defined.has(name)) out.push({ file, line, name })
    }
  }
  return out
}

/**
 * The backgrounds every token is measured against.
 *
 * The first three are the solid surfaces. The fourth is `rgba(255,255,255,.08)`
 * — the hover tint used in Editor, Toast and Toolbar — flattened over
 * `--color-surface`. A hover tint *lightens*, so it is the lightest thing any
 * UI text sits on and therefore the worst case; it is included because
 * `--color-border` at 0.36 measured 2.82 there, failing the very floor it had
 * been raised to clear, in the one state where a control's boundary is doing
 * its job. Darkening the tint instead was rejected: over the near-black
 * `--color-panel` it computes to 1.017:1, which is invisible.
 */
export const SURFACES = ['#1E1E1E', '#2E2E2E', '#141414', '#3F3F3F'] as const

/**
 * The contrast floor each token must clear, on every surface.
 *
 * 4.5 is WCAG AA for normal text; 3 is the non-text floor for a boundary that
 * is the sole means of identifying a control. A token absent from this table is
 * deliberately exempt:
 *
 * - `color-text-disabled` — WCAG exempts disabled controls.
 * - `color-divider` — decorative separators, never the sole identifier of a
 *   control. That is the whole reason it was renamed from `border-subtle`,
 *   which read as "a quieter border" and got used as one.
 * - `color-danger-fill` — a fill. Its own contrast is not the requirement; its
 *   label's is.
 * - `color-accent-hover` — used once, as a `background` (Gallery.module.css:292),
 *   never as text.
 * - `color-bg` / `color-surface` / `color-panel` — they are the surfaces.
 * - `ann-*` — drawn onto the user's own screenshot, not onto app chrome, so
 *   there is no known background to measure against.
 */
export const TOKEN_FLOORS: Record<string, number> = {
  'color-text-primary': 4.5,
  'color-text-secondary': 4.5,
  'color-text-muted': 4.5,
  'color-accent': 4.5,
  'color-success': 4.5,
  'color-warning': 4.5,
  'color-danger': 4.5,
  'color-border': 3,
  'color-border-strong': 3,
}

/** Follows `var(--x)` aliases to the value they land on. */
function resolveToken(tokens: Map<string, string>, name: string, depth = 0): string | undefined {
  const value = tokens.get(name)
  if (value === undefined || depth > 8) return value
  const alias = /^var\(\s*--([A-Za-z0-9_-]+)\s*\)$/.exec(value.trim())
  return alias ? resolveToken(tokens, alias[1], depth + 1) : value
}

/**
 * Every (token, surface) pair where the token fails its floor.
 *
 * Aliases are resolved first — `--color-text-muted: var(--color-text-secondary)`
 * would otherwise be measured as the literal string and silently pass — and
 * translucent tokens are flattened onto the surface, since a border at 4% alpha
 * measured unflattened looks like pure white.
 */
export function auditContrastFloors(
  globalsCss: string,
): Array<{ token: string; against: string; ratio: number; floor: number }> {
  const tokens = parseTokenBlock(globalsCss)
  const out: Array<{ token: string; against: string; ratio: number; floor: number }> = []

  for (const [token, floor] of Object.entries(TOKEN_FLOORS)) {
    const raw = resolveToken(tokens, token)
    const colour = raw === undefined ? null : parseColor(raw)
    // A value this cannot read is reported, not skipped. `parseColor` returns
    // null for anything that is not a hex or rgb()/rgba() — correct for
    // ignoring non-colours elsewhere, but here it meant a token written as
    // `dimgray` or `color-mix(...)` voided its own floor in silence, which is
    // the one failure mode that would let this whole pass be undone quietly.
    if (!colour) {
      out.push({ token, against: raw === undefined ? 'undefined' : raw, ratio: 0, floor })
      continue
    }

    for (const surface of SURFACES) {
      const bg = parseColor(surface)!
      const ratio = contrastRatio(flattenOver(colour, bg), bg)
      if (ratio < floor) {
        out.push({ token, against: surface, ratio: Math.round(ratio * 100) / 100, floor })
      }
    }
  }
  return out
}

/**
 * Colour literals that may stay, keyed by the file allowed to hold them.
 *
 * Keyed by literal rather than by line number: the substitution work that
 * emptied these files moves every line, so a line-keyed allowlist would be
 * stale before it was first run.
 *
 * Only two things earn a place here. A scrim or outline that sits over
 * arbitrary pixels — a capture thumbnail, a pinned screenshot, a colour the
 * user picked — where there is no known background and therefore no contrast
 * to hold to. And one literal inside a `data:image/svg+xml` URI, where a custom
 * property cannot be interpolated at all; tokenising that one means rebuilding
 * the control around mask-image, which is JSX work and does not belong in the
 * low-risk half of this pass.
 */
export const LITERAL_ALLOWLIST: Record<string, string[]> = {
  // Swatch outlines drawn over whatever colour the user picked, and the
  // fallback inside `var(--swatch, #888)` for the frame before React supplies
  // one — a token there would be a token for "no colour chosen yet".
  'src/components/Toolbar.module.css': [
    'rgba(255, 255, 255, 0.85)',
    'rgba(0, 0, 0, 0.4)',
    '#888',
  ],
  // `.editHintOverlay`: white text on a scrim, both over a capture thumbnail.
  'src/routes/Gallery.module.css': ['#fff', 'rgba(0, 0, 0, 0.55)'],
  // The floating toolbar sits on the pinned image itself.
  'src/routes/Pin.module.css': ['rgba(16, 16, 20, 0.72)'],
  // stroke='%23888' inside a background-image data URI.
  'src/routes/Recorder.module.css': ['%23888'],
}

/**
 * Every colour literal in the module stylesheets that no token covers.
 *
 * `globals.css` is not audited — it is where the literals belong.
 */
export function auditColorLiterals(
  modules: ModuleSource[],
  allowlist: Record<string, string[]>,
): Array<{ file: string; line: number; literal: string }> {
  const out: Array<{ file: string; line: number; literal: string }> = []
  for (const { file, css } of modules) {
    const allowed = allowlist[file] ?? []
    for (const { literal, line } of findColorLiterals(css)) {
      if (!allowed.includes(literal)) out.push({ file, line, literal })
    }
  }
  return out
}

/**
 * Every `font-size` set in raw pixels.
 *
 * There were 28 — 17 at 10px and 7 at 9px, with no token to reach for, plus
 * four that bypassed a token holding their exact value. The sizes themselves
 * did not change; only where they come from.
 */
export function auditFontSizeLiterals(
  modules: ModuleSource[],
): Array<{ file: string; line: number; size: string }> {
  const out: Array<{ file: string; line: number; size: string }> = []
  for (const { file, css } of modules) {
    const clean = stripComments(css)
    for (const m of clean.matchAll(/font-size:\s*(\d+(?:\.\d+)?px)/g)) {
      let line = 1
      for (let i = 0; i < m.index; i++) if (clean.charCodeAt(i) === 10) line++
      out.push({ file, line, size: m[1] })
    }
  }
  return out
}

/**
 * Every rule that sets both a `color` and a `background` from tokens — i.e. a
 * label drawn on a coloured fill — with the contrast between them.
 *
 * Derived from the stylesheets, never declared: a hand-written list of pairs
 * measures what the tokens *would* give, not what the CSS *does*, and so cannot
 * fail for the defect it exists to catch.
 *
 * `SURFACES` knows only the four dark backgrounds, so these pairs were measured
 * against nothing at all — and both of this pass's worst contrast defects were
 * of exactly this shape: a Record button whose label fell to 1.92:1 when the
 * danger token was re-valued, and a Capture button edited from 1.81:1 to
 * 1.60:1 without anyone noticing it was a fill.
 *
 * Only fills that are themselves coloured are checked. A label on
 * `--color-surface` or `--color-panel` is already covered by `SURFACES`.
 */
const SURFACE_TOKENS = new Set([
  'color-bg', 'color-surface', 'color-panel', 'color-panel-hover', 'color-hover',
])

export function auditFillPairs(
  globalsCss: string,
  modules: ModuleSource[],
): Array<{ where: string; fill: string; label: string; ratio: number }> {
  const tokens = parseTokenBlock(globalsCss)
  const out: Array<{ where: string; fill: string; label: string; ratio: number }> = []

  for (const { file, css } of modules) {
    const clean = stripComments(css)
    // Each `selector { ... }` block, non-greedy, one level deep.
    for (const block of clean.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const body = block[2]
      const bg = /(?:^|;)\s*background(?:-color)?\s*:\s*var\(\s*--([A-Za-z0-9_-]+)\s*\)/.exec(body)
      const fg = /(?:^|;)\s*color\s*:\s*var\(\s*--([A-Za-z0-9_-]+)\s*\)/.exec(body)
      if (!bg || !fg) continue
      if (SURFACE_TOKENS.has(bg[1])) continue

      const fill = parseColor(resolveToken(tokens, bg[1]) ?? '')
      const label = parseColor(resolveToken(tokens, fg[1]) ?? '')
      if (!fill || !label || fill.a < 1) continue

      const ratio = contrastRatio(flattenOver(label, fill), fill)
      if (ratio < 4.5) {
        out.push({
          where: `${file.replace(/^src\/(routes|components)\//, '')} ${block[1].trim().split(/\s+/).pop()}`,
          fill: bg[1],
          label: fg[1],
          ratio: Math.round(ratio * 100) / 100,
        })
      }
    }
  }
  return out
}
