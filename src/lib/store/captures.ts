import type { CaptureEntry, ReadyThumb } from '../ipc'

/**
 * Folds a `thumbnails-ready` batch into the gallery's entries.
 *
 * Thumbnails are generated after `list_captures` has already answered (see
 * `commands::storage::spawn_thumbnail_generation`), so the gallery renders
 * placeholders first and fills them in as batches arrive. This is that fill.
 *
 * Returns the **same array reference** when no entry changed, matching the rest
 * of the store: a batch can arrive for a capture that has since been deleted or
 * renamed, and a new array on every such batch would re-render the whole grid
 * for nothing. For the same reason an entry whose `thumb` is already what the
 * batch carries is left untouched rather than replaced with an equal object.
 */
export function mergeReadyThumbs(
  captures: CaptureEntry[],
  ready: ReadyThumb[],
): CaptureEntry[] {
  if (ready.length === 0) return captures

  const byPath = new Map(ready.map((r) => [r.path, r.thumb]))
  let changed = false
  const next = captures.map((entry) => {
    const thumb = byPath.get(entry.path)
    if (thumb === undefined || entry.thumb === thumb) return entry
    changed = true
    return { ...entry, thumb }
  })
  return changed ? next : captures
}
