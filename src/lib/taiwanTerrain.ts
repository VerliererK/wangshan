import { coefficients, tileIds } from '../data/dtm/tiles.ts'
import { latLonToTileFloat } from './dem.ts'

const side = 256
const stride = side + 1
const cache = new Map<string, Int16Array>()

// The MOI 2025 raster has an interior NoData block around 加里山. Fetch
// only intersecting Terrarium tiles, also for rays from outside this block.
export function intersectsDtmVoid({ z, x, y }: { z: number; x: number; y: number }) {
  const nw = latLonToTileFloat(24.575, 121.003, z)
  const se = latLonToTileFloat(24.443, 121.138, z)
  return x + 1 >= nw.tx && x <= se.tx && y + 1 >= nw.ty && y <= se.ty
}

// Evaluate the fitted transverse Mercator transform in Horner form.
export function dtmPixel(lat: number, lon: number) {
  const u = lon - 121
  const v = lat - 23.5
  let x = 0
  let y = 0
  let k = coefficients.length
  for (let i = 4; i >= 0; i--) {
    let a = 0
    let b = 0
    for (let j = 4 - i; j >= 0; j--) {
      const c = coefficients[--k]
      a = a * v + c[0]
      b = b * v + c[1]
    }
    x = x * u + a
    y = y * u + b
  }
  return { x, y }
}

// The projected ray is smooth over 120 km. Interpolate four equally spaced
// points in Newton form to avoid a full WGS84 transform at every 10 m step.
export function projectDtmRay(location: (d: number) => { lat: number; lon: number }) {
  const points = [0, 40000, 80000, 120000].map(d => {
    const { lat, lon } = location(d)
    return dtmPixel(lat, lon)
  })
  function axis([a, b, c, d]: number[]) {
    const first = b - a
    const second = (c - 2 * b + a) / 2
    const third = (d - 3 * c + 3 * b - a) / 6
    return (t: number) => a + t * (first + (t - 1) * (second + (t - 2) * third))
  }
  const x = axis(points.map(p => p.x))
  const y = axis(points.map(p => p.y))
  return (d: number) => ({ x: x(d / 40000), y: y(d / 40000) })
}

async function loadTile(url: string, signal: AbortSignal) {
  let tile = cache.get(url)
  if (!tile) {
    const response = await fetch(url, { signal })
    if (!response.ok || !response.body) throw new Error('Missing DTM')
    const stream = response.body.pipeThrough(new DecompressionStream('gzip'))
    const bytes = await new Response(stream).arrayBuffer()
    if (bytes.byteLength !== stride * stride * 2) throw new Error('Invalid DTM')
    tile = new Int16Array(bytes)
    for (let i = 0; i < tile.length; i += stride) {
      for (let j = i + 1; j < i + stride; j++) tile[j] += tile[j - 1]
    }
  }
  cache.delete(url)
  cache.set(url, tile)
  if (cache.size > 48) cache.delete(cache.keys().next().value!)
  return tile
}

export async function loadTaiwanTerrain(
  base: string, lat: number, lon: number, signal: AbortSignal, telephoto = false,
) {
  if (typeof DecompressionStream === 'undefined' || lat < 21.5 || lat > 25.5 || Math.abs(lon - 121) > 1.2) return null
  const center = dtmPixel(lat, lon)
  const tiles = new Map<number, Int16Array>()
  const pending: number[] = []
  // Each scale covers a different distance band. Allow 2% for the local
  // tangent-plane approximation plus one sample for bilinear interpolation.
  for (const [scale, radius] of [[1, telephoto ? 9000 : 3800], [4, 18000], [16, 120000]]) {
    const span = scale * side
    for (const id of tileIds[scale]) {
      const dx = Math.abs(center.x - (id % 100 + 0.5) * span)
      const dy = Math.abs(center.y - (Math.floor(id / 100) + 0.5) * span)
      if (Math.hypot(Math.max(0, dx - span / 2), Math.max(0, dy - span / 2)) <= radius * 1.02 / 20 + scale) {
        pending.push(scale * 10000 + id)
      }
    }
  }
  if (!pending.some(key => key < 20000)) return null
  let complete = true
  async function load() {
    while (pending.length && !signal.aborted) {
      const key = pending.shift()!
      const path = Math.floor(key / 10000) + '-' + key % 10000 + '.dtm'
      try {
        tiles.set(key, await loadTile(base + path, signal))
      } catch {
        complete = false
      }
    }
  }
  await Promise.all(Array.from({ length: 6 }, load))
  if (signal.aborted || !tiles.size) return null

  function samplePixel(pixel: { x: number; y: number }, zoom: number) {
    const scale = zoom >= 12 ? 1 : zoom === 11 ? 4 : 16
    const x = (pixel.x + 0.5) / scale - 0.5
    const y = (pixel.y + 0.5) / scale - 0.5
    if (x < 0 || y < 0 || x * scale >= 10035 || y * scale >= 18852) return null
    const tile = tiles.get(scale * 10000 + Math.floor(y / side) * 100 + Math.floor(x / side))
    if (!tile) return null
    const i = Math.floor(y) % side * stride + Math.floor(x) % side
    const a = tile[i]
    const b = tile[i + 1]
    const c = tile[i + stride]
    const d = tile[i + stride + 1]
    if (Math.min(a, b, c, d) === -32768) return null
    const fx = x - Math.floor(x)
    const fy = y - Math.floor(y)
    return (a + fx * (b - a)) * (1 - fy) + (c + fx * (d - c)) * fy
  }
  const sample = (lat: number, lon: number, zoom: number) => samplePixel(dtmPixel(lat, lon), zoom)
  return { sample, samplePixel, count: tiles.size, complete: complete && samplePixel(center, 13) !== null }
}
