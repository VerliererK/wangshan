import type { PlacedLabel } from '../types/peak'

/** Map a CSS-pixel tap back to output space. The empty corners of a rotated
 * capsule's screen bounds often contain other labels or summit pins. */
export function hitTestLabel(
  labels: PlacedLabel[], x: number, y: number, sx: number, sy: number,
): PlacedLabel | undefined {
  if (sx <= 0 || sy <= 0) return
  const px = x / sx
  const py = y / sy
  let nearest: PlacedLabel | undefined
  let distance = 16
  for (const label of labels) {
    const { hitX, hitY, hitW, hitH, diagonalHeight } = label
    const dx = px - hitX - hitW / 2
    const dy = py - hitY - hitH / 2
    if (diagonalHeight) {
      const length = hitW * Math.SQRT2 - diagonalHeight
      if (Math.abs(dx - dy) * Math.SQRT2 <= length &&
          Math.abs(dx + dy) * Math.SQRT2 <= diagonalHeight) return label
    } else if (Math.abs(dx) <= hitW / 2 && Math.abs(dy) <= hitH / 2) {
      return label
    }
    // Pin targets stay usable on small previews. Pick the closest pin if
    // several summits fall inside the same finger-sized radius.
    const d = Math.hypot(x - label.anchorX * sx, y - label.anchorY * sy)
    if (d < distance) {
      nearest = label
      distance = d
    }
  }
  return nearest
}
