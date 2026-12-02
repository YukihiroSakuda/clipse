/**
 * WCAG contrast arithmetic, used by the design audit
 * (`src/lib/__tests__/design.audit.test.ts`) to hold every token in
 * `globals.css` to the floor its job requires.
 *
 * This exists because the palette was previously tuned by eye: the token for
 * de-emphasized text measured 1.88:1 against the surface it sat on, and the
 * token drawing nearly every control boundary measured 1.49:1. Neither is
 * visible as a defect while picking colours — only as a number.
 *
 * Pure arithmetic, no I/O, so it is safe to import from anywhere. The audit's
 * file reading lives in `audit.ts`.
 */

/** `r`/`g`/`b` are 0–255; `a` is 0–1. */
export type RGBA = { r: number; g: number; b: number; a: number }

const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i
const FUNC = /^rgba?\(\s*([0-9.]+)\s*[, ]\s*([0-9.]+)\s*[, ]\s*([0-9.]+)\s*(?:[,/]\s*([0-9.]+%?)\s*)?\)$/i

/**
 * Parses the colour forms the stylesheets actually use. Anything else —
 * `inherit`, `transparent`, a `var()` reference, a truncated hex — is `null`
 * rather than a guess, so the audit skips it instead of measuring nonsense.
 */
export function parseColor(css: string): RGBA | null {
  const s = css.trim()
  if (!s) return null

  const hex = HEX.exec(s)
  if (hex) {
    const h = hex[1]
    const wide = h.length === 3 ? [...h].map((c) => c + c).join('') : h
    return {
      r: parseInt(wide.slice(0, 2), 16),
      g: parseInt(wide.slice(2, 4), 16),
      b: parseInt(wide.slice(4, 6), 16),
      a: wide.length === 8 ? parseInt(wide.slice(6, 8), 16) / 255 : 1,
    }
  }

  const fn = FUNC.exec(s)
  if (fn) {
    const alpha = fn[4] === undefined
      ? 1
      : fn[4].endsWith('%')
        ? Number(fn[4].slice(0, -1)) / 100
        : Number(fn[4])
    return { r: Number(fn[1]), g: Number(fn[2]), b: Number(fn[3]), a: alpha }
  }

  return null
}

/**
 * Composites a translucent colour onto an opaque one.
 *
 * The app's borders and hover states are white at low alpha, so their real
 * contrast depends on what they sit on — and a hover tint *lightens* the
 * surface, which is where `--color-border` was found failing its floor. An
 * already-opaque colour is returned unchanged.
 */
export function flattenOver(fg: RGBA, bg: RGBA): RGBA {
  if (fg.a >= 1) return fg
  const mix = (f: number, b: number) => Math.round(f * fg.a + b * (1 - fg.a))
  return { r: mix(fg.r, bg.r), g: mix(fg.g, bg.g), b: mix(fg.b, bg.b), a: 1 }
}

/** WCAG 2.x relative luminance. Alpha is ignored — flatten first. */
export function relativeLuminance(c: RGBA): number {
  const channel = (v: number) => {
    const u = v / 255
    return u <= 0.04045 ? u / 12.92 : ((u + 0.055) / 1.055) ** 2.4
  }
  return 0.2126 * channel(c.r) + 0.7152 * channel(c.g) + 0.0722 * channel(c.b)
}

/** WCAG 2.x contrast ratio, 1–21. Symmetric in its arguments. */
export function contrastRatio(a: RGBA, b: RGBA): number {
  const la = relativeLuminance(a)
  const lb = relativeLuminance(b)
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
}
