import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

import { contrastRatio, flattenOver, parseColor } from './contrast'
import { findVarReferences, parseTokenBlock } from './tokens'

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

const GLOBALS = join('src', 'styles', 'globals.css')

function walk(dir: string, out: string[]): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walk(full, out)
    else if (entry.name.endsWith('.module.css')) out.push(full)
  }
  return out
}

/**
 * Loads `globals.css` and every `*.module.css` under `src/`.
 *
 * `file` is repo-relative with forward slashes whatever the platform, so a
 * failure names the same path on Windows as it does in CI.
 */
export function readDesignSources(root: string): { globals: string; modules: ModuleSource[] } {
  const files = walk(join(root, 'src'), []).sort()
  return {
    globals: readFileSync(join(root, GLOBALS), 'utf8'),
    modules: files.map((f) => ({
      file: relative(root, f).split(sep).join('/'),
      css: readFileSync(f, 'utf8'),
    })),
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
    if (raw === undefined) continue
    const colour = parseColor(raw)
    if (!colour) continue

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
