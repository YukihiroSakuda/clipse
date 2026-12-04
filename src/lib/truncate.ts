/**
 * Shortens `text` to at most `max` characters by removing the middle.
 *
 * The gallery's filenames are `clipse_YYMMDD_HHMMSS.png`: everything that tells
 * one apart from another is in the tail, which is exactly what CSS
 * `text-overflow: ellipsis` throws away. Twelve cards then read identically.
 *
 * Measured in **code points**, not UTF-16 units, so a name made of astral
 * characters cannot be cut through the middle of a surrogate pair.
 */
export function truncateMiddle(text: string, max: number): string {
  const chars = [...text]
  if (max <= 0) return ''
  if (chars.length <= max) return text

  // Below four there is no room for an ellipsis plus a character on each side,
  // so fall back to a plain head — something visible beats nothing.
  if (max < 4) return chars.slice(0, max).join('')

  const keep = max - 1 // the ellipsis costs one
  // The tail is the distinguishing half, so it gets the odd character.
  const head = Math.floor(keep / 2)
  const tail = keep - head
  return chars.slice(0, head).join('') + '…' + chars.slice(chars.length - tail).join('')
}
