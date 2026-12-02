import { describe, expect, it } from 'vitest'
import { contrastRatio, flattenOver, parseColor } from '../design/contrast'

// The figures below are the ones the design spec was written from
// (docs/superpowers/specs/2026-12-02-ui-precision-design.md §1.2). They are
// asserted exactly, so a change to the companding or ratio formula shows up
// here rather than silently moving every token's measured contrast.
describe('contrastRatio', () => {
  const on = (c: string, bg: string) =>
    Math.round(contrastRatio(parseColor(c)!, parseColor(bg)!) * 100) / 100

  it('matches the spec contrast figures on the three solid surfaces', () => {
    expect(on('#E0F4FF', '#2E2E2E')).toBe(12.0)
    expect(on('#8FC4D6', '#2E2E2E')).toBe(7.14)
    expect(on('#5C9FB8', '#2E2E2E')).toBe(4.6)
    expect(on('#54768F', '#2E2E2E')).toBe(2.82)
    expect(on('#22D3EE', '#2E2E2E')).toBe(7.51)
    expect(on('#141414', '#22D3EE')).toBe(10.19)
  })

  it('is symmetric in its arguments', () => {
    expect(on('#E0F4FF', '#2E2E2E')).toBe(on('#2E2E2E', '#E0F4FF'))
  })
})

describe('flattenOver', () => {
  it('flattens a white alpha border onto its surface', () => {
    const flat = flattenOver(parseColor('rgba(255,255,255,0.40)')!, parseColor('#2E2E2E')!)
    expect(flat).toEqual({ r: 0x82, g: 0x82, b: 0x82, a: 1 })
  })

  it('measures the hovered surface the spec uses', () => {
    const hover = flattenOver(parseColor('rgba(255,255,255,0.08)')!, parseColor('#2E2E2E')!)
    expect(hover).toEqual({ r: 0x3f, g: 0x3f, b: 0x3f, a: 1 })
    const border = flattenOver(parseColor('rgba(255,255,255,0.40)')!, hover)
    expect(Math.round(contrastRatio(border, hover) * 100) / 100).toBe(3.13)
  })

  it('leaves an opaque colour alone', () => {
    const c = parseColor('#22D3EE')!
    expect(flattenOver(c, parseColor('#141414')!)).toEqual(c)
  })
})

describe('parseColor', () => {
  it('reads the hex and functional forms the stylesheets use', () => {
    expect(parseColor('#fff')).toEqual({ r: 255, g: 255, b: 255, a: 1 })
    expect(parseColor('#1E1E1E')).toEqual({ r: 30, g: 30, b: 30, a: 1 })
    expect(parseColor('#1E1E1E80')).toEqual({ r: 30, g: 30, b: 30, a: 128 / 255 })
    expect(parseColor('rgb(34, 211, 238)')).toEqual({ r: 34, g: 211, b: 238, a: 1 })
    expect(parseColor('rgba(0, 0, 0, 0.5)')).toEqual({ r: 0, g: 0, b: 0, a: 0.5 })
  })

  it('returns null for things that are not colours', () => {
    for (const s of ['', 'inherit', 'var(--color-bg)', '#12', 'transparent'])
      expect(parseColor(s)).toBeNull()
  })
})
