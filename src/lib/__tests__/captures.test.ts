import { describe, expect, it } from 'vitest'
import { mergeReadyThumbs } from '../store/captures'
import type { CaptureEntry, ReadyThumb } from '../ipc'

const entry = (over: Partial<CaptureEntry> = {}): CaptureEntry => ({
  path: 'C:\\captures\\clipse_261202_120000.png',
  filename: 'clipse_261202_120000.png',
  created_at: 1_765_000_000,
  thumb: null,
  width: 1920,
  height: 1080,
  file_type: 'image',
  favorite: false,
  ...over,
})

const ready = (path: string, thumb: string): ReadyThumb => ({ path, thumb })

describe('mergeReadyThumbs', () => {
  it('fills in the thumbnail of the capture a batch names', () => {
    const list = [entry({ path: 'a' }), entry({ path: 'b' })]
    const next = mergeReadyThumbs(list, [ready('b', 'beef.png')])
    expect(next[0].thumb).toBe(null)
    expect(next[1].thumb).toBe('beef.png')
  })

  it('applies every entry in one batch', () => {
    const list = [entry({ path: 'a' }), entry({ path: 'b' }), entry({ path: 'c' })]
    const next = mergeReadyThumbs(list, [ready('a', '1.png'), ready('c', '3.png')])
    expect(next.map((e) => e.thumb)).toEqual(['1.png', null, '3.png'])
  })

  it('leaves the entries it did not touch as the same objects', () => {
    const list = [entry({ path: 'a' }), entry({ path: 'b' })]
    const next = mergeReadyThumbs(list, [ready('a', '1.png')])
    expect(next[1]).toBe(list[1])
    expect(next[0]).not.toBe(list[0])
  })

  // Load-bearing, like the rest of the store: a batch that changes nothing must
  // not hand React a new array, or every such batch re-renders the whole grid.
  it('returns the same array reference when nothing changed', () => {
    const list = [entry({ path: 'a', thumb: '1.png' })]
    expect(mergeReadyThumbs(list, [])).toBe(list)
    // A capture deleted or renamed since the generation started.
    expect(mergeReadyThumbs(list, [ready('gone', 'x.png')])).toBe(list)
    // Already carries exactly what the batch reports.
    expect(mergeReadyThumbs(list, [ready('a', '1.png')])).toBe(list)
  })

  it('overwrites a stale thumbnail key', () => {
    // Re-saving a capture changes its mtime and size, so `thumb_key` changes
    // with it — the new batch has to win over the key the list came with.
    const list = [entry({ path: 'a', thumb: 'old.png' })]
    const next = mergeReadyThumbs(list, [ready('a', 'new.png')])
    expect(next).not.toBe(list)
    expect(next[0].thumb).toBe('new.png')
  })

  it('does not reorder or drop entries', () => {
    const list = [entry({ path: 'a' }), entry({ path: 'b' }), entry({ path: 'c' })]
    const next = mergeReadyThumbs(list, [ready('b', '2.png')])
    expect(next.map((e) => e.path)).toEqual(['a', 'b', 'c'])
  })
})
