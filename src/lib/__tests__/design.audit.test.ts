import { describe, expect, it } from 'vitest'
import { auditUndefinedVars, readDesignSources } from '../design/audit'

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
