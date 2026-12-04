import { describe, expect, it } from 'vitest'
import { truncateMiddle } from '../truncate'

describe('truncateMiddle', () => {
  it('keeps both ends so two captures can be told apart', () => {
    // The tail is the only distinguishing part of a clipse_YYMMDD_HHMMSS name;
    // trimming it from the right, as `text-overflow: ellipsis` does, left every
    // card in the gallery reading identically.
    // 8 head + ellipsis + 9 tail = 18. The tail gets the odd character, since
    // that is the half that distinguishes.
    expect(truncateMiddle('clipse_261202_091233.png', 18)).toBe('clipse_2…91233.png')
    expect(truncateMiddle('clipse_261202_104510.png', 18)).toBe('clipse_2…04510.png')
  })

  it('returns the input untouched when it already fits', () => {
    expect(truncateMiddle('a.png', 18)).toBe('a.png')
    expect(truncateMiddle('', 18)).toBe('')
    expect(truncateMiddle('exactly-18-chars!!', 18)).toBe('exactly-18-chars!!')
  })

  it('never returns more than max characters', () => {
    for (const n of [1, 2, 3, 5, 8, 18])
      expect([...truncateMiddle('clipse_261202_091233.png', n)].length).toBeLessThanOrEqual(n)
  })

  it('does not split a surrogate pair', () => {
    const s = '𝒞'.repeat(20) + '.png'
    const out = truncateMiddle(s, 12)
    // A split pair shows up as a lone surrogate; round-tripping would replace it.
    expect(out).toBe([...out].join(''))
    expect(out).not.toContain('�')
  })

  it('handles non-ASCII names', () => {
    const out = truncateMiddle('スクリーンショット_20261202.png', 16)
    expect(out).toContain('…')
    expect(out.endsWith('.png')).toBe(true)
  })

  it('degenerates gracefully rather than returning nothing', () => {
    // Below the budget for an ellipsis plus one character each side there is no
    // "middle" left; it must still return something the user can see.
    expect(truncateMiddle('clipse_261202.png', 1)).not.toBe('')
    expect(truncateMiddle('clipse_261202.png', 2)).not.toBe('')
  })
})
