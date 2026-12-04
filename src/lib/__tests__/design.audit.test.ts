import { describe, expect, it } from 'vitest'
import {
  auditColorLiterals,
  auditContrastFloors,
  auditFillPairs,
  auditFontSizeLiterals,
  auditUndefinedVars,
  LITERAL_ALLOWLIST,
  readDesignSources,
  SURFACES,
  TOKEN_FLOORS,
} from '../design/audit'
import { parseTokenBlock, stripComments } from '../design/tokens'

/**
 * The design gate. Unlike the rest of the suite these tests read the real
 * stylesheets, so they fail when the shipping CSS drifts rather than when a
 * unit of logic does — which is the point: `design-system/MASTER.md` had
 * drifted into describing a design that never shipped, and nothing noticed.
 *
 * It rides `npm test`, which CI already runs, so no separate CI step is needed.
 */
describe('CSS custom properties', () => {
  it('every var() the modules reference is defined in globals.css', () => {
    const { globals, modules } = readDesignSources(process.cwd())
    expect(auditUndefinedVars(globals, modules)).toEqual([])
  })

  it('reads every module stylesheet, not a subset', () => {
    // A gate that silently reads two files would pass for the wrong reason.
    const { modules } = readDesignSources(process.cwd())
    expect(modules.length).toBeGreaterThanOrEqual(14)
    expect(modules.every((m) => m.css.length > 0)).toBe(true)
    expect(modules.map((m) => m.file)).toContain('src/routes/Gallery.module.css')
  })

  it('reports an undefined reference with the file and line it is on', () => {
    expect(
      auditUndefinedVars(':root { --a: 1px; }', [
        { file: 'x.module.css', css: '.a { gap: var(--a); }\n.b { gap: var(--nope); }' },
      ]),
    ).toEqual([{ file: 'x.module.css', line: 2, name: 'nope' }])
  })

  it('exempts a reference that carries a fallback', () => {
    // Toolbar.module.css's `var(--swatch, #888)` is fed from ColorSwatchPicker's
    // inline style at runtime, so --swatch is correctly not a token. Without
    // this exemption the gate reports four such lines and the three real bugs
    // get lost among them.
    const css = '.a { background: var(--swatch, #888); }\n.b { color: var(--gone); }'
    expect(auditUndefinedVars(':root { --a: 1px; }', [{ file: 'x.module.css', css }])).toEqual([
      { file: 'x.module.css', line: 2, name: 'gone' },
    ])
  })
})

describe('contrast floors', () => {
  it('every text and border token clears its floor on all four surfaces', () => {
    const { globals } = readDesignSources(process.cwd())
    expect(auditContrastFloors(globals)).toEqual([])
  })

  it('measures against the hovered surface, not just the solid ones', () => {
    // rgba(255,255,255,.08) over --color-surface. A hover tint lightens the
    // surface, which is the state where --color-border was found failing the
    // floor it had been raised to clear.
    expect(SURFACES).toContain('#3F3F3F')
    expect(SURFACES).toEqual(['#1E1E1E', '#2E2E2E', '#141414', '#3F3F3F'])
  })

  it('exempts disabled text and holds the floors the spec sets', () => {
    expect(TOKEN_FLOORS['color-text-primary']).toBe(4.5)
    expect(TOKEN_FLOORS['color-text-secondary']).toBe(4.5)
    expect(TOKEN_FLOORS['color-border']).toBe(3)
    expect(TOKEN_FLOORS['color-border-strong']).toBe(3)
    expect(TOKEN_FLOORS['color-danger']).toBe(4.5)
    // WCAG exempts disabled controls; --color-divider is decorative and never
    // the sole thing identifying a control.
    expect(TOKEN_FLOORS).not.toHaveProperty('color-text-disabled')
    expect(TOKEN_FLOORS).not.toHaveProperty('color-divider')
  })

  it('resolves an alias to the value it points at', () => {
    // --color-text-muted becomes an alias of --color-text-secondary; measuring
    // the literal string "var(--color-text-secondary)" would silently pass.
    const css = ':root { --color-text-secondary: #000000; --color-text-muted: var(--color-text-secondary); }'
    const failures = auditContrastFloors(css)
    expect(failures.some((f) => f.token === 'color-text-muted')).toBe(true)
  })

  it('flattens a translucent token before measuring it', () => {
    // A border at rgba(255,255,255,0.04) is invisible; measured unflattened it
    // would look like pure white and pass.
    const css = ':root { --color-border: rgba(255, 255, 255, 0.04); }'
    expect(auditContrastFloors(css).some((f) => f.token === 'color-border')).toBe(true)
  })
})

describe('typeface', () => {
  it('names a Japanese face in the UI stack and none in the tabular one', () => {
    const { globals } = readDesignSources(process.cwd())
    const t = parseTokenBlock(globals)
    expect(t.get('font-ui')).toContain('BIZ UDGothic')
    expect(t.get('font-ui')).toContain('JetBrains Mono')
    // --font-mono is for columns that must line up, where no Japanese appears.
    expect(t.get('font-mono')).not.toContain('BIZ UDGothic')
  })

  it('never ships font-display: swap, which would reflow the overlay at capture time', () => {
    // Comment-stripped: globals.css documents *why* swap is forbidden, and the
    // explanation naming the value must not itself trip the check.
    const css = stripComments(readDesignSources(process.cwd()).globals)
    expect(css).not.toMatch(/font-display:\s*swap/)
    expect(css).toMatch(/font-display:\s*block/)
  })

  it('does not weaken the block period into optional or fallback', () => {
    // `block` has a bounded (~3s) block period and then falls back on its own,
    // so a woff2 that never arrives degrades to Cascadia Code rather than
    // leaving the UI blank. `optional`/`fallback` shorten that to ~100ms, which
    // on a cold start would silently ship the fallback metrics.
    const css = stripComments(readDesignSources(process.cwd()).globals)
    expect(css).not.toMatch(/font-display:\s*(optional|fallback)/)
  })

  it('declares the weights the module CSS actually asks for', () => {
    // Five `font-weight: 700` sites exist; without the real face a monospace
    // bold is synthesised, which widens the advance and breaks the columns.
    const css = stripComments(readDesignSources(process.cwd()).globals)
    for (const w of [400, 500, 600, 700])
      expect(css).toMatch(new RegExp(`font-weight:\\s*${w}\\b`))
  })
})

describe('literals', () => {
  it('module CSS carries no colour literal outside the allowlist', () => {
    const { modules } = readDesignSources(process.cwd())
    expect(auditColorLiterals(modules, LITERAL_ALLOWLIST)).toEqual([])
  })

  it('allowlists only what cannot be a token', () => {
    // Scrims over arbitrary image or user-chosen colour, where contrast is
    // indeterminate by construction, and one literal inside a data URI, where
    // a custom property cannot be interpolated at all.
    expect(Object.keys(LITERAL_ALLOWLIST).sort()).toEqual([
      'src/components/Toolbar.module.css',
      'src/routes/Gallery.module.css',
      'src/routes/Pin.module.css',
      'src/routes/Recorder.module.css',
    ])
  })

  it('module CSS sets no font-size in raw pixels', () => {
    const { modules } = readDesignSources(process.cwd())
    expect(auditFontSizeLiterals(modules)).toEqual([])
  })

  it('no longer references the retired token names anywhere', () => {
    const { globals, modules } = readDesignSources(process.cwd())
    for (const src of [globals, ...modules.map((m) => m.css)]) {
      expect(src).not.toContain('--color-text-faint')
      expect(src).not.toContain('--color-border-subtle')
    }
  })

  it('no TSX inline style reaches for a retired token', () => {
    // Gallery.tsx and Editor.tsx set custom properties from inline styles, which
    // the CSS-only audit cannot see — including the thumb:null placeholder.
    const { tsx } = readDesignSources(process.cwd())
    for (const { file, code } of tsx) {
      expect(code, file).not.toContain('--color-text-faint')
      expect(code, file).not.toContain('--color-border-subtle')
    }
  })
})

describe('motion', () => {
  it('no hover transform moves anything under prefers-reduced-motion', () => {
    // globals.css zeroes transition and animation *duration* globally, which
    // makes a `transform: scale()` on hover snap to its new size rather than
    // not happen. Motion that must not occur has to be a property the query can
    // neutralise, or be wrapped in `@media (prefers-reduced-motion: no-preference)`.
    const { modules } = readDesignSources(process.cwd())
    for (const m of modules) {
      const outsideGuard = stripComments(m.css).replace(
        /@media\s*\(\s*prefers-reduced-motion:\s*no-preference\s*\)\s*\{[\s\S]*?\n\}/g,
        '',
      )
      expect(outsideGuard, m.file).not.toMatch(/:hover[^{]*\{[^}]*transform:\s*(translate|scale)/)
    }
  })
})

describe('gate integrity', () => {
  it('reports a token it cannot parse instead of passing it', () => {
    // The one failure mode that would let this whole pass be undone quietly:
    // writing a token in a syntax parseColor does not read (a named colour,
    // color-mix(), hsl()) used to skip the floor silently.
    for (const value of ['dimgray', 'color-mix(in srgb, white 5%, transparent)', 'hsl(0 0% 20%)']) {
      const failures = auditContrastFloors(`:root { --color-text-primary: ${value}; }`)
      expect(failures.some((f) => f.token === 'color-text-primary'), value).toBe(true)
    }
  })

  it('reports a token in TOKEN_FLOORS that globals.css does not define', () => {
    expect(auditContrastFloors(':root { --unrelated: 1px; }').map((f) => f.token)).toContain(
      'color-text-primary',
    )
  })
})

describe('label on fill', () => {
  it('every label on a coloured fill clears 4.5 against it', () => {
    // SURFACES only knows the four dark backgrounds, so a button whose label
    // sits on an accent or danger fill was never measured by anything. Both of
    // this pass's worst contrast defects were pairs of this shape.
    const { globals, modules } = readDesignSources(process.cwd())
    expect(auditFillPairs(globals, modules)).toEqual([])
  })

  it('derives the pairs from the stylesheets rather than a declared list', () => {
    // A declared list measures what the tokens would give, not what the CSS
    // does, so it cannot fail for the defect it exists to catch.
    const { globals } = readDesignSources(process.cwd())
    const bad = auditFillPairs(globals, [
      { file: 'src/routes/X.module.css', css: '.b { background: var(--color-accent); color: var(--color-text-primary); }' },
    ])
    expect(bad).toHaveLength(1)
    expect(bad[0].ratio).toBeLessThan(2)
  })

  it('ignores a label on a plain surface, which SURFACES already covers', () => {
    const { globals } = readDesignSources(process.cwd())
    expect(auditFillPairs(globals, [
      { file: 'src/routes/X.module.css', css: '.r { background: var(--color-surface); color: var(--color-text-secondary); }' },
    ])).toEqual([])
  })
})
