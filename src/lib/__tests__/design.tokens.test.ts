import { describe, expect, it } from 'vitest'
import {
  findColorLiterals,
  findVarReferences,
  parseTokenBlock,
  stripComments,
} from '../design/tokens'

describe('parseTokenBlock', () => {
  it('parses a :root block into name -> value', () => {
    const m = parseTokenBlock(':root {\n  --color-bg: #1E1E1E;\n  --sp-1: 4px;\n}')
    expect(m.get('color-bg')).toBe('#1E1E1E')
    expect(m.get('sp-1')).toBe('4px')
    expect(m.size).toBe(2)
  })

  it('keeps a value that is itself a var() reference', () => {
    // --color-text-muted becomes an alias of --color-text-secondary in Task 3.
    const m = parseTokenBlock(':root { --a: var(--b); }')
    expect(m.get('a')).toBe('var(--b)')
  })

  it('ignores comments and declarations that are not custom properties', () => {
    const m = parseTokenBlock(':root {\n  /* --not-a-token: #fff; */\n  color: red;\n  --real: #000;\n}')
    expect([...m.keys()]).toEqual(['real'])
  })
})

describe('findVarReferences', () => {
  it('finds var() references with their line numbers', () => {
    const refs = findVarReferences('.a { color: var(--color-bg); }\n.b { gap: var(--sp-1); }')
    expect(refs).toEqual([
      { name: 'color-bg', line: 1, hasFallback: false },
      { name: 'sp-1', line: 2, hasFallback: false },
    ])
  })

  it('ignores the fallback inside var(--x, #fff) when finding references', () => {
    expect(findVarReferences('.a { color: var(--x, #fff); }')).toEqual([
      { name: 'x', line: 1, hasFallback: true },
    ])
  })

  // The distinction the audit turns on: `var(--swatch, #888)` in
  // Toolbar.module.css is fed at runtime from ColorSwatchPicker's inline style,
  // so --swatch is deliberately not a token. A reference with no fallback has
  // no such excuse — those are the ones that silently inherit.
  it('records whether a reference carries a fallback', () => {
    const refs = findVarReferences('.a { background: var(--swatch, #888); color: var(--color-bg); }')
    expect(refs).toEqual([
      { name: 'swatch', line: 1, hasFallback: true },
      { name: 'color-bg', line: 1, hasFallback: false },
    ])
  })

  it('finds every reference on one line', () => {
    expect(findVarReferences('.a { box-shadow: 0 0 0 var(--sp-1) var(--color-accent); }')).toEqual([
      { name: 'sp-1', line: 1, hasFallback: false },
      { name: 'color-accent', line: 1, hasFallback: false },
    ])
  })
})

describe('findColorLiterals', () => {
  it('finds colour literals but not var() or non-colour hashes', () => {
    const found = findColorLiterals(
      '.a { color: #E0F4FF; background: rgba(0,0,0,0.5); border-color: var(--color-border); }',
    )
    expect(found.map((f) => f.literal)).toEqual(['#E0F4FF', 'rgba(0,0,0,0.5)'])
  })

  it('finds a literal encoded inside a data URI', () => {
    // Recorder.module.css:214 — stroke='%23888' inside a background-image, where
    // a custom property cannot be interpolated. The audit has to see it anyway.
    const found = findColorLiterals(
      '.s { background-image: url("data:image/svg+xml,<path stroke=\'%23888\'/>"); }',
    )
    expect(found.map((f) => f.literal)).toEqual(['%23888'])
  })

  it('reports the line each literal sits on', () => {
    const found = findColorLiterals('.a {\n  color: #fff;\n}\n.b {\n  color: #000;\n}')
    expect(found).toEqual([
      { literal: '#fff', line: 2 },
      { literal: '#000', line: 5 },
    ])
  })

  it('does not mistake a CSS id selector or a unit for a colour', () => {
    expect(findColorLiterals('#root { width: 100px; z-index: 60; }')).toEqual([])
  })

  // The channel-triplet pattern the token system uses: an rgba() built from a
  // custom property is the fix, not the defect. Matching only up to the first
  // `)` reported all 83 of them as literals the moment they were introduced.
  it('does not report an rgba() built from a token', () => {
    expect(findColorLiterals('.a { color: rgba(var(--color-accent-rgb), 0.3); }')).toEqual([])
    expect(findColorLiterals('.a { box-shadow: 0 0 0 1px rgba(var(--color-black-rgb), 0.5); }')).toEqual([])
  })

  it('still reports a literal sitting next to a tokenised one', () => {
    const found = findColorLiterals(
      '.a { color: rgba(var(--color-white-rgb), 0.4); background: rgba(1, 2, 3, 0.5); }',
    )
    expect(found.map((f) => f.literal)).toEqual(['rgba(1, 2, 3, 0.5)'])
  })
})

describe('stripComments', () => {
  it('blanks comments without moving any byte', () => {
    const css = '.a { color: red; } /* note */ .b { color: blue; }'
    const out = stripComments(css)
    expect(out.length).toBe(css.length)
    expect(out).not.toContain('note')
    expect(out.indexOf('.b')).toBe(css.indexOf('.b'))
  })

  it('keeps every newline so reported line numbers still match the file', () => {
    const css = 'a\n/* one\ntwo */\nb'
    const out = stripComments(css)
    expect(out.length).toBe(css.length)
    // Same newlines in the same places — that is what line numbers depend on.
    const newlines = (s: string) => [...s].flatMap((c, i) => (c === '\n' ? [i] : []))
    expect(newlines(out)).toEqual(newlines(css))
    expect(out).not.toContain('one')
    expect(out).not.toContain('two')
    expect(out.trim().startsWith('a')).toBe(true)
    expect(out.trim().endsWith('b')).toBe(true)
  })
})
