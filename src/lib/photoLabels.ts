import type { DisplayOptions, PeakCandidate } from '../types/peak'

type Point = { x: number; y: number }
export type Summit = Point & { candidate: PeakCandidate; primary?: boolean }
type Box = Point & { w: number; h: number }
export interface LabelPosition {
  rect: Box
  diagonal: boolean
  end: Point
}

// Both the -45° capsules and the leaders are oriented rectangles. Test
// separation along the local axes of each shape, including the capsule's
// (u,v) basis. This lets parallel labels share most of their screen bounds.
interface Shape extends Point {
  halfW: number
  halfH: number
  cos: number
  sin: number
}

function separated(a: Shape, b: Shape, pad: number) {
  const dx = a.x - b.x, dy = a.y - b.y
  const c = Math.abs(a.cos * b.cos + a.sin * b.sin)
  const s = Math.abs(a.cos * b.sin - a.sin * b.cos)
  return Math.abs(dx * a.cos + dy * a.sin) > a.halfW + c * b.halfW + s * b.halfH + pad ||
    Math.abs(dy * a.cos - dx * a.sin) > a.halfH + s * b.halfW + c * b.halfH + pad
}

function intersects(a: Shape, b: Shape, pad: number) {
  return !separated(a, b, pad) && !separated(b, a, pad)
}

function covers(shape: Shape, p: Point, pad: number) {
  const dx = p.x - shape.x, dy = p.y - shape.y
  return Math.abs(dx * shape.cos + dy * shape.sin) < shape.halfW + pad &&
    Math.abs(dy * shape.cos - dx * shape.sin) < shape.halfH + pad
}

/** Photo-only layout. All dimensions and summit positions are in output pixels. */
export function photoLabelLayout(
  visible: Summit[], width: number, height: number, scale: number, options: DisplayOptions,
  captionScale = scale,
) {
  const margin = 10 * scale
  const bottom = height - (options.showCaptionBar ? 74 * captionScale : margin)
  const occupied: { summit: Summit; text: Shape; leader: Shape }[] = []
  // The input already accounts for elevation, prominence and proximity.
  // Put curated landmarks before nearby spurs without losing that ordering.
  const featured = (s: Summit) => !s.candidate.occluded && !!s.candidate.peak.landmark
  const ranked = visible.filter(s => s.y <= bottom && s.y >= 3 * scale)
    .sort((a, b) => Number(featured(b)) - Number(featured(a)))

  // Only the part of the frame close to the summits is useful for labels.
  // Reserve breathing space around measured text. Narrow clusters, long
  // names and a low ceiling will exhaust this allowance sooner.
  const xs = ranked.map(s => s.x)
  const span = xs.length ? Math.max(...xs) - Math.min(...xs) : 0
  const air = ranked.reduce((sum, s) => sum + s.y, 0) / Math.max(1, ranked.length)
  const usableW = Math.min(width, width * 0.4 + span)
  const usableH = Math.min(bottom, 150 * scale + air)
  let room = 0.105 * usableW * usableH

  // Measure only plausible candidates. If the highlighted name doesn't fit,
  // try the normal type size before giving the space to another summit.
  function* trials(): Generator<Summit> {
    for (const summit of ranked) {
      if (occupied.length >= 8) break
      const dense = !featured(summit) && occupied.length >= 3
      if (dense && room <= 0) break
      // Two nearby pins must remain distinguishable.
      const gap = (dense ? 42 : 10) * scale
      if (occupied.some(p => Math.hypot(summit.x - p.summit.x, summit.y - p.summit.y) < gap)) continue
      if (!occupied.length) {
        yield { ...summit, primary: true }
        if (occupied.length) continue
      }
      yield summit
    }
  }

  function place(summit: Summit, w: number, h: number): LabelPosition | null {
    const { x, y } = summit
    const halfW = w / 2, halfH = h / 2
    const cost = (w + 8 * scale) * (h + 6 * scale)
    if (occupied.length >= 3 && room < cost && !featured(summit)) return null

    function attempt(cx: number, cy: number, diagonal: boolean, end: Point): LabelPosition | null {
      const cos = diagonal ? Math.SQRT1_2 : 1
      const sin = diagonal ? -Math.SQRT1_2 : 0
      const rx = halfW * cos - halfH * sin, ry = halfH * cos - halfW * sin
      // Allow subpixel rounding when fitting exactly against a crop edge.
      if (cx - rx < margin - 0.01 || cx + rx > width - margin + 0.01 ||
          cy - ry < margin - 0.01 || cy + ry > bottom + 0.01) return null
      const text = { x: cx, y: cy, cos, sin, halfW, halfH }
      const dx = end.x - x, dy = end.y - y
      const length = Math.hypot(dx, dy)
      const leader = {
        x: x + dx / 2, y: y + dy / 2, halfW: length / 2, halfH: scale,
        cos: dx / length, sin: dy / length,
      }
      for (const p of occupied) {
        if (intersects(text, p.text, 7 * scale) ||
            intersects(text, p.leader, 4 * scale) ||
            intersects(leader, p.text, 4 * scale) ||
            intersects(leader, p.leader, 4 * scale)) return null
      }
      // Protect summits before assigning their labels, too. Points within
      // the same pin are indistinguishable and must not block every leader.
      for (const p of visible) {
        if (covers(text, p, 8 * scale)) return null
        if (p !== summit && covers(leader, p, 4 * scale) &&
            Math.hypot(x - p.x, y - p.y) > 7 * scale) return null
      }
      occupied.push({ summit, text, leader })
      room -= cost
      return { rect: { x: cx - rx, y: cy - ry, w: rx * 2, h: ry * 2 }, diagonal, end }
    }

    // Prefer sky above the peak. If the crop or another label blocks it,
    // stagger the text and angle only the leader, keeping its pin fixed.
    const capsule = options.style === 'capsule'
    for (const side of [-1, 1]) {
      // Keep lower-priority labels off the mountain in a busy scene.
      if (side > 0 && ranked.length > 5 && occupied.length >= 3 && !featured(summit)) break
      if (capsule) {
        for (const tier of [26, 56, 90, 128]) {
          const end = { x, y: y + side * tier * scale }
          const shift = side * halfW * Math.SQRT1_2
          const result = attempt(x - shift, end.y + shift, true, end)
          if (result) return result
        }
      }
      for (const tier of [26, 52, 82, 116, 150]) {
        // Use the last strip of sky at the top of a shallow landscape crop.
        const distance = Math.min(tier * scale, side < 0 ? y - margin - h : bottom - y - h)
        if (distance < 15 * scale) break
        const edge = y + side * distance
        for (const offset of [0, -0.35, 0.35, -0.65, 0.65, -1, 1]) {
          const cx = Math.max(margin + halfW, Math.min(width - margin - halfW, x + offset * w))
          const end = {
            x: Math.max(cx - halfW * 0.75, Math.min(cx + halfW * 0.75, x + (cx - x) * 0.35)),
            y: edge - side * (capsule ? 0 : 3 * scale),
          }
          if (Math.abs(end.x - x) > distance) continue
          const result = attempt(cx, edge + side * halfH, false, end)
          if (result) return result
        }
        if (distance < tier * scale) break
      }
    }
    return null
  }

  return { trials, place }
}
