import { grids, size } from '../data/dtm/index.ts'

type Grid = (typeof grids)[number]
type Fallback = (lat: number, lon: number, zoom: number) => number | null
const cache = new Map<Grid, ArrayBuffer>()

function pixel(grid: Grid, lat: number, lon: number) {
  const dx = lon - grid.lon
  const dy = lat - grid.lat
  return {
    x: grid.x + dx * grid.xLon + dy * grid.xLat,
    y: grid.y + dx * grid.yLon + dy * grid.yLat,
  }
}

function edgeDistance(x: number, y: number) {
  return Math.min(x, y, size - 1 - x, size - 1 - y)
}

/** MOI 20 m posts in decimetres, row-major, north to south. */
export function createTerrainSampler(grid: Grid, buffer: ArrayBuffer, fallback: Fallback) {
  if (buffer.byteLength !== size * size * 2) throw new Error('Unexpected DTM size')
  const data = new DataView(buffer)
  const height = (index: number) => data.getUint16(index * 2, true) / 10
  return (lat: number, lon: number, zoom: number): number | null => {
    const { x, y } = pixel(grid, lat, lon)
    const margin = edgeDistance(x, y)
    if (margin <= 0) return fallback(lat, lon, zoom)
    const col = Math.floor(x)
    const row = Math.floor(y)
    const i = row * size + col
    const fx = x - col
    const fy = y - row
    const north = height(i) * (1 - fx) + height(i + 1) * fx
    const south = height(i + size) * (1 - fx) + height(i + size + 1) * fx
    const local = north * (1 - fy) + south * fy
    // Feather the outer 100 m so differences between datasets don't form a cliff.
    if (margin >= 5) return local
    const other = fallback(lat, lon, zoom)
    return other === null ? local : other + (local - other) * margin / 5
  }
}

export async function loadLocalTerrain(lat: number, lon: number, signal: AbortSignal, fallback: Fallback) {
  const grid = grids.find((g) => {
    const { x, y } = pixel(g, lat, lon)
    return edgeDistance(x, y) > 0
  })
  if (!grid) return null
  try {
    let buffer = cache.get(grid)
    if (!buffer) {
      const response = await fetch(grid.url, { signal })
      if (!response.ok) return null
      buffer = await response.arrayBuffer()
    }
    const sample = createTerrainSampler(grid, buffer, fallback)
    cache.set(grid, buffer)
    return sample
  } catch {
    return null
  }
}
