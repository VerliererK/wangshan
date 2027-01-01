import { grids, size } from '../data/dtm/index.ts'
import { dolomites } from '../data/dtm/dolomites.ts'
import { decodeDtm } from './dem.ts'

type Grid = (typeof grids)[number] & { side?: number }
type Fallback = (lat: number, lon: number, zoom: number) => number | null
const localGrids = [
  ...grids.map(g => ({ ...g, side: size, source: 'taiwan' as const, compressed: false })),
  ...dolomites.map(g => ({ ...g, source: 'southTyrol' as const, compressed: true })),
]

function pixel(grid: Grid, lat: number, lon: number) {
  const dx = lon - grid.lon
  const dy = lat - grid.lat
  return {
    x: grid.x + dx * grid.xLon + dy * grid.xLat,
    y: grid.y + dx * grid.yLon + dy * grid.yLat,
  }
}

function edgeDistance(x: number, y: number, side: number) {
  return Math.min(x, y, side - 1 - x, side - 1 - y)
}

/** Local posts in decimetres, row-major, north to south. */
export function createTerrainSampler(grid: Grid, buffer: ArrayBuffer, fallback: Fallback) {
  const side = grid.side ?? size
  if (buffer.byteLength !== side * side * 2) throw new Error('Unexpected DTM size')
  const data = new DataView(buffer)
  const height = (index: number) => data.getUint16(index * 2, true)
  return (lat: number, lon: number, zoom: number): number | null => {
    const { x, y } = pixel(grid, lat, lon)
    const margin = edgeDistance(x, y, side)
    if (margin <= 0) return fallback(lat, lon, zoom)
    const col = Math.floor(x)
    const row = Math.floor(y)
    const i = row * side + col
    const fx = x - col
    const fy = y - row
    const a = height(i), b = height(i + 1), c = height(i + side), d = height(i + side + 1)
    if (Math.max(a, b, c, d) === 65535) return fallback(lat, lon, zoom)
    const north = a * (1 - fx) + b * fx
    const south = c * (1 - fx) + d * fx
    const local = (north * (1 - fy) + south * fy) / 10
    // Feather the outer five cells so dataset boundaries don't form a cliff.
    if (margin >= 5) return local
    const other = fallback(lat, lon, zoom)
    return other === null ? local : other + (local - other) * margin / 5
  }
}

export function localGridAt(lat: number, lon: number) {
  return localGrids.find((g) => {
    const { x, y } = pixel(g, lat, lon)
    return edgeDistance(x, y, g.side) > 0
  })
}

export async function loadLocalTerrain(
  grid: (typeof localGrids)[number], signal: AbortSignal, fallback: Fallback, cache: Map<URL, ArrayBuffer>,
) {
  try {
    let buffer = cache.get(grid.url)
    if (!buffer) {
      const response = await fetch(grid.url, { signal })
      if (!response.ok) return null
      buffer = grid.compressed ? (await decodeDtm(response, grid.side)).buffer : await response.arrayBuffer()
    }
    const sample = createTerrainSampler(grid, buffer, fallback)
    cache.set(grid.url, buffer)
    return sample
  } catch {
    return null
  }
}
