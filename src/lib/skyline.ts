export interface PhotoPixels {
  width: number
  height: number
  data: Uint8ClampedArray
}

export interface Skyline {
  width: number
  height: number
  y: Float32Array
  quality: Float32Array
}

/**
 * Find a continuous sky/land boundary, even across short gaps in a cliff
 * or cloud. Operates only on a downscaled photo, never on elevation tiles.
 */
export function extractSkyline(
  { width, height, data }: PhotoPixels, mode: 'standard' | 'snow' = 'standard',
): Skyline | null {
  if (width < 48 || height < 48 || data.length !== 4 * width * height) return null
  const y = new Float32Array(width)
  const quality = new Float32Array(width)
  const edge = new Float32Array(width * height)
  const snowEdges = mode === 'snow' ? new Uint8Array(edge.length) : null
  const back = new Int16Array(width * height)
  const border = 6
  const end = height - border
  const cost = new Float32Array(height)
  let prev = new Float32Array(height)
  let next = new Float32Array(height)
  const row = width * 4
  for (let x = 0; x < width; x++) {
    let texture = 0
    for (let j = border; j < end; j++) {
      const i = row * j + x * 4
      // Red and green usually darken even where a distant ridge looks blue.
      const above = i - row * 2
      const below = i + row
      const dr = data[above] - data[below]
      const dg = data[above + 1] - data[below + 1]
      const db = data[above + 2] - data[below + 2]
      const contrast = Math.hypot(dr, dg, db) / Math.sqrt(3)
      const sharp = (data[i - row] + data[i - row + 1] - data[i] - data[i + 1]) / 2
      const sky = i - row * 5
      const light = (data[sky] + 2 * data[sky + 1] + data[sky + 2]) / 4
      const blue = Math.max(0, data[sky + 2] - data[sky])
      const skyWeight = Math.min(1, (light + blue) / 150)
      const strength = Math.min(1, (contrast + Math.max(0, sharp)) / 95)
      const ground = i + 4 * row
      const shade = Math.min(1, (265 - (data[ground] + data[ground + 1]) / 2) / 86)
      let score = strength * skyWeight * shade * (dr + dg > 0 ? 1 : 0.15)
      // A sunlit snow crest can be brighter than a clear blue sky. Look
      // for an abrupt loss of blue saturation as well as reverse contrast.
      if (snowEdges && blue > 35 && dr + dg < -30) {
        const blueDrop = blue - (data[ground + 2] - data[ground])
        if (blueDrop > 22) {
          const snow = Math.min(1, (contrast + Math.max(0, -sharp)) / 125)
          score = Math.max(score, snow * skyWeight * Math.min(1, blueDrop / 50))
          snowEdges[x * height + j] = 1
        }
      }
      edge[x * height + j] = score
      // Accumulated high-frequency texture above the edge suggests that
      // this candidate is already inside the mountain or foreground.
      cost[j] = score - Math.min(1.1, texture / 145)
      texture += Math.max(0, Math.abs(sharp) - 8) * shade
    }
    // Viterbi path with a linear penalty on slope, computed in two passes.
    let best = -Infinity
    let from = 0
    for (let j = border; j < end; j++) {
      best -= 0.075
      if (prev[j] > best) {
        best = prev[j]
        from = j
      }
      next[j] = best
      back[x * height + j] = from
    }
    best = -Infinity
    for (let j = end - 1; j >= border; j--) {
      best -= 0.075
      if (prev[j] > best) {
        best = prev[j]
        from = j
      }
      if (best > next[j]) {
        next[j] = best
        back[x * height + j] = from
      }
      next[j] += cost[j]
    }
    const tmp = next
    next = prev
    prev = tmp
  }

  let at = border
  for (let j = border; j < end; j++) if (prev[j] > prev[at]) at = j
  let support = 0
  let snowSupport = 0
  for (let x = width - 1; x >= 0; x--) {
    y[x] = at
    quality[x] = edge[x * height + at]
    if (quality[x] > 0.15) {
      support++
      if (snowEdges?.[x * height + at]) snowSupport++
    }
    at = back[x * height + at]
  }
  if (support < width * 0.25 || (snowEdges && snowSupport < width * 0.25)) return null
  // Reduce one-pixel stair steps from the browser's image resampler before
  // comparing curvature. This five-tap binomial filter has a 1 px deviation.
  const smooth = y.map((value, i) => {
    if (i < 2 || i >= width - 2) return value
    return (y[i - 2] + y[i - 1] * 4 + value * 6 + y[i + 1] * 4 + y[i + 2]) / 16
  })
  return { width, height, y: smooth, quality }
}
