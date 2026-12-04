/**
 * Reads CSS as data: what tokens a `:root` block defines, what `var()` the
 * stylesheets reference, and what colour literals bypass the tokens entirely.
 *
 * The audit built on this caught three custom properties that were referenced
 * but never defined (`--color-text-secondary` in two files,
 * `--fw-regular`) — each silently inheriting instead of applying, which is
 * invisible in review and invisible on screen until you know to look.
 *
 * Deliberately regex-based rather than a real CSS parser: it reads 15 module
 * files of known shape, and a parser dependency would be a larger surface than
 * the thing it checks.
 */

/**
 * Blanks out `/* ... *​/` comments while preserving every byte position, so
 * reported line numbers still match the file on disk and a commented-out
 * literal cannot fail the audit.
 */
export function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
}

function lineOf(css: string, index: number): number {
  let line = 1
  for (let i = 0; i < index; i++) if (css.charCodeAt(i) === 10) line++
  return line
}

/**
 * Every `--name: value` declaration, keyed without the leading `--`
 * (`--color-bg` → `color-bg`). A value that is itself a `var()` reference is
 * kept verbatim, since the token scale uses aliases.
 */
export function parseTokenBlock(css: string): Map<string, string> {
  const out = new Map<string, string>()
  for (const m of stripComments(css).matchAll(/--([A-Za-z0-9_-]+)\s*:\s*([^;}]+)/g)) {
    out.set(m[1], m[2].trim())
  }
  return out
}

/**
 * Every `var(--name)` use with its 1-based line, and whether it carries a
 * fallback. The fallback's *value* is not itself a reference and is not
 * reported as one.
 *
 * `hasFallback` is what lets the audit tell a bug from a deliberate hook.
 * `Toolbar.module.css` writes `var(--swatch, #888)` for a property
 * `ColorSwatchPicker` feeds from an inline style at runtime, so `--swatch` is
 * correctly absent from the token block. A reference with no fallback has no
 * such excuse: an undefined custom property there does not error, it drops the
 * declaration and inherits, which reads as a styling choice.
 */
export function findVarReferences(
  css: string,
): Array<{ name: string; line: number; hasFallback: boolean }> {
  const clean = stripComments(css)
  const out: Array<{ name: string; line: number; hasFallback: boolean }> = []
  for (const m of clean.matchAll(/var\(\s*--([A-Za-z0-9_-]+)\s*(,?)/g)) {
    out.push({ name: m[1], line: lineOf(clean, m.index), hasFallback: m[2] === ',' })
  }
  return out
}

/**
 * Colour literals, in source order, with their 1-based lines.
 *
 * `%23rrggbb` is matched as well as `#rrggbb`: `Recorder.module.css` encodes a
 * stroke colour inside a `data:image/svg+xml` background-image, where a custom
 * property cannot be interpolated, and a literal the audit cannot see is a
 * literal that never gets fixed. An id selector (`#root`) is not a colour and
 * does not match, because `r` is not a hex digit.
 */
export function findColorLiterals(css: string): Array<{ literal: string; line: number }> {
  const clean = stripComments(css)
  // The rgba() alternative allows one level of nesting so that
  // `rgba(var(--x-rgb), 0.3)` is matched whole rather than truncated at the
  // first `)` — and is then dropped, because an rgba() built from a custom
  // property is the token system working, not a literal. Without that, every
  // one of the 83 channel-triplet uses reported itself as a defect.
  const pattern =
    /#[0-9a-f]{3,8}(?![0-9a-z])|%23[0-9a-f]{3,8}(?![0-9a-z])|rgba?\((?:[^()]|\([^()]*\))*\)/gi
  const out: Array<{ literal: string; line: number }> = []
  for (const m of clean.matchAll(pattern)) {
    if (m[0].includes('var(')) continue
    out.push({ literal: m[0], line: lineOf(clean, m.index) })
  }
  return out
}
