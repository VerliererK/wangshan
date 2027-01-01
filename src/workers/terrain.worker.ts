import {
  DEM_BANDS,
  MERCATOR_LIMIT,
  OCCLUSION_SHELL_KM,
  latLonToTileFloat,
  terrariumTileUrl,
  terrariumZoomOffset,
  terrainHeight,
  tilesForRadius,
  wrapTileX,
} from '../lib/dem.ts'
import { EARTH_RADIUS_M, EFFECTIVE_RADIUS_M } from '../lib/geo.ts'
import { loadLocalTerrain, localGridAt } from '../lib/localTerrain.ts'
import { decodePngRgb } from '../lib/png.ts'
import { intersectsDtmVoid, loadTaiwanTerrain, projectDtmRay } from '../lib/taiwanTerrain.ts'
import type { TerrainSource } from '../types/peak.ts'

const DEG2RAD = Math.PI / 180
const RAD2DEG = 180 / Math.PI
const TILE_SIZE = 256
const MAX_CACHED_TILES = 220

interface WorkerRequest {
  dtmBase?: string
  telephoto?: boolean
  requestId: number
  lat: number
  lon: number
  eyeEle: number
  isLiveGps?: boolean
}

interface WorkerResponse {
  requestId: number
  status: 'ready' | 'fallback'
  incomplete?: boolean
  sources?: TerrainSource[]
  lat: number
  lon: number
  eyeEle: number
  stepDeg: number
  bins: number
  bandAngles: Float32Array[]
  occlusionShells: Float32Array[]
  occlusionShellRadiiKm: number[]
  horizonDistKm: Float32Array
  maxAngles: Float32Array
  tilesLoaded: number
}

/** Lightweight LRU cache of decoded 256x256 elevation tiles (Float32Array meters) */
type Tiles = Map<number, Float32Array>
const tileCache: Tiles = new Map()
const localCache = new Map<URL, ArrayBuffer>()

// Interpolation performs hundreds of thousands of lookups per viewpoint.
// Reserve 14 bits per axis (the finest band is z13), including a spare
// boundary row, to avoid allocating a string for each terrain sample.
function tileKey(z: number, x: number, y: number) {
  return (z * 16384 + x) * 16384 + y
}

function cacheSet(key: number, data: Float32Array) {
  if (tileCache.has(key)) {
    tileCache.delete(key)
  } else if (tileCache.size >= MAX_CACHED_TILES) {
    const oldest = tileCache.keys().next().value
    if (oldest !== undefined) tileCache.delete(oldest)
  }
  tileCache.set(key, data)
}

/**
 * Fallback Canvas decoder for older browsers lacking DecompressionStream.
 */
async function decodeViaCanvas(buffer: ArrayBuffer): Promise<Float32Array | null> {
  const blob = new Blob([buffer], { type: 'image/png' })
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(blob, {
      colorSpaceConversion: 'none',
      premultiplyAlpha: 'none',
    })
  } catch {
    bitmap = await createImageBitmap(blob)
  }

  const canvas = new OffscreenCanvas(TILE_SIZE, TILE_SIZE)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) {
    bitmap.close()
    return null
  }
  ctx.drawImage(bitmap, 0, 0, TILE_SIZE, TILE_SIZE)
  bitmap.close()

  const { data } = ctx.getImageData(0, 0, TILE_SIZE, TILE_SIZE)
  const rawElev = new Float32Array(TILE_SIZE * TILE_SIZE)
  for (let i = 0, p = 0; i < rawElev.length; i++, p += 4) {
    const a = data[p + 3]
    rawElev[i] = a < 250 ? 0 : terrainHeight(data[p], data[p + 1], data[p + 2])
  }
  return rawElev
}

/**
 * Removes truly isolated 1-pixel DSM anomalies (radar glitches, lone skyscrapers)
 * while preserving genuine sharp mountain spires, rock towers, and knife-edge ridges.
 */
function despikeTile(elev: Float32Array, z: number): Float32Array {
  const out = new Float32Array(elev)
  const neighbors = new Float32Array(8)
  const spikeThreshold = z >= 13 ? 95 : z === 12 ? 120 : z === 11 ? 155 : 210

  for (let y = 1; y < TILE_SIZE - 1; y++) {
    const row = y * TILE_SIZE
    for (let x = 1; x < TILE_SIZE - 1; x++) {
      const idx = row + x
      const v = elev[idx]

      // Two neighbours within the threshold already prove that the
      // second-highest neighbour is high enough. Sort only the rare outliers.
      if (v <= Math.min(elev[idx - 1], elev[idx + 1]) + spikeThreshold) continue

      neighbors[0] = elev[idx - TILE_SIZE - 1]
      neighbors[1] = elev[idx - TILE_SIZE]
      neighbors[2] = elev[idx - TILE_SIZE + 1]
      neighbors[3] = elev[idx - 1]
      neighbors[4] = elev[idx + 1]
      neighbors[5] = elev[idx + TILE_SIZE - 1]
      neighbors[6] = elev[idx + TILE_SIZE]
      neighbors[7] = elev[idx + TILE_SIZE + 1]

      neighbors.sort()
      const secondHighest = neighbors[6]
      if (v > secondHighest + spikeThreshold) {
        out[idx] = secondHighest + spikeThreshold * 0.25
      }
    }
  }

  return out
}

/** Limit only a single isolated bin. Consecutive high samples may be real spires. */
function isolatedSpikeLimit(band: Float32Array, i: number, jump: number) {
  const left = band[(i + band.length - 1) % band.length]
  const right = band[(i + 1) % band.length]
  const high = Math.max(left, right)
  return Math.min(left, right) > -44 && band[i] - high > jump ? high + jump * 0.35 : Infinity
}

async function fetchTileElevation(
  z: number,
  x: number,
  y: number,
  signal: AbortSignal,
): Promise<Float32Array | null> {
  const key = tileKey(z, x, y)
  const existing = tileCache.get(key)
  if (existing) {
    cacheSet(key, existing)
    return existing
  }

  try {
    const res = await fetch(terrariumTileUrl(z, x, y), { mode: 'cors', signal })
    if (!res.ok) return null
    const buffer = await res.arrayBuffer()

    let rawElev: Float32Array | null = null
    try {
      const png = await decodePngRgb(buffer)
      if (png.width === TILE_SIZE && png.height === TILE_SIZE) {
        rawElev = new Float32Array(TILE_SIZE * TILE_SIZE)
        const rgb = png.rgb
        for (let i = 0, p = 0; i < rawElev.length; i++, p += 3) {
          rawElev[i] = terrainHeight(rgb[p], rgb[p + 1], rgb[p + 2])
        }
      }
    } catch {
      rawElev = await decodeViaCanvas(buffer)
    }

    if (!rawElev) return null

    const elev = despikeTile(rawElev, z)
    cacheSet(key, elev)
    return elev
  } catch {
    return null
  }
}

function edgePixel(tiles: Tiles, tile: Float32Array, z: number, x: number, y: number, col: number, row: number) {
  const dx = Math.floor(col / TILE_SIZE)
  const dy = Math.floor(row / TILE_SIZE)
  const neighbor = tiles.get(tileKey(z, wrapTileX(x + dx, z), y + dy))
  if (neighbor) return neighbor[(row - dy * TILE_SIZE) * TILE_SIZE + col - dx * TILE_SIZE]
  // At the edge of the downloaded area, clamp to the closest available pixel.
  const clamp = (v: number) => Math.max(0, Math.min(TILE_SIZE - 1, v))
  return tile[clamp(row) * TILE_SIZE + clamp(col)]
}

/** Bilinear sample elevation (meters) from cached tiles at given zoom */
function sampleElevation(tiles: Tiles, lat: number, lon: number, z: number, useFine: boolean): number | null {
  if (Math.abs(lat) > MERCATOR_LIMIT) return null
  let { tx, ty } = latLonToTileFloat(lat, lon, z)
  // The second band overlaps downloaded near tiles. Prefer the finer source
  // there. Some coarser tiles contain resampling artifacts over level water
  // (e.g. a 2,176 m pixel by Lake Kawaguchi at 830 m). Never request extra
  // tiles or depend on which other viewpoints happened to be cached.
  if (useFine) {
    const child = tileKey(z + 1, wrapTileX(Math.floor(tx * 2), z + 1), Math.floor(ty * 2))
    if (tiles.has(child)) {
      tx *= 2
      ty *= 2
      z++
    }
  }
  const x = wrapTileX(Math.floor(tx), z)
  const y = Math.floor(ty)
  const tile = tiles.get(tileKey(z, x, y))
  if (!tile) return null

  // Pixel centres lie half a cell inside the tile. Interpolate across tile seams.
  const px = (tx - Math.floor(tx)) * TILE_SIZE - 0.5
  const py = (ty - y) * TILE_SIZE - 0.5
  const x0 = Math.floor(px)
  const y0 = Math.floor(py)
  const fx = px - x0
  const fy = py - y0
  const edge = x0 < 0 || y0 < 0 || x0 >= TILE_SIZE - 1 || y0 >= TILE_SIZE - 1
  const offset = y0 * TILE_SIZE + x0
  const v00 = edge ? edgePixel(tiles, tile, z, x, y, x0, y0) : tile[offset]
  const v10 = edge ? edgePixel(tiles, tile, z, x, y, x0 + 1, y0) : tile[offset + 1]
  const v01 = edge ? edgePixel(tiles, tile, z, x, y, x0, y0 + 1) : tile[offset + TILE_SIZE]
  const v11 = edge ? edgePixel(tiles, tile, z, x, y, x0 + 1, y0 + 1) : tile[offset + TILE_SIZE + 1]

  return (
    v00 * (1 - fx) * (1 - fy) +
    v10 * fx * (1 - fy) +
    v01 * (1 - fx) * fy +
    v11 * fx * fy
  )
}

async function fetchTilesConcurrent(
  coords: Array<{ z: number; x: number; y: number }>,
  tiles: Tiles,
  signal: AbortSignal,
  concurrency = 6,
) {
  let cursor = 0

  async function worker() {
    while (cursor < coords.length && !signal.aborted) {
      const item = coords[cursor++]
      const res = await fetchTileElevation(item.z, item.x, item.y, signal)
      if (res) tiles.set(tileKey(item.z, item.x, item.y), res)
    }
  }

  const runners = Array.from({ length: Math.min(concurrency, coords.length) }, () => worker())
  await Promise.all(runners)
  return tiles.size
}

let activeAbort: AbortController | null = null

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { requestId, lat, lon, eyeEle: requestedEyeEle, isLiveGps } = event.data

  if (activeAbort) activeAbort.abort()
  const abort = new AbortController()
  activeAbort = abort

  // Only a long-lens import needs finer sampling. Live AR keeps 720 rays.
  const telephoto = event.data.telephoto === true
  const stepDeg = telephoto ? 0.125 : 0.5
  const bins = Math.round(360 / stepDeg)

  // Gather unique tiles across all 6 bands (bands 2 & 3 share z=11)
  const zoomOffset = terrariumZoomOffset(lat)
  const seenTiles = new Set<number>()
  // Retain just this request's tiles for interpolation, including seam
  // neighbours. A recent visit to a different location cannot change a ray.
  const tiles: Tiles = new Map()
  const remoteSample = (lat: number, lon: number, zoom: number) =>
    sampleElevation(tiles, lat, lon, zoom - zoomOffset, zoom === 12)
  const allTiles: Array<{ z: number; x: number; y: number }> = []
  for (const band of DEM_BANDS) {
    for (const t of tilesForRadius(lat, lon, band.maxDistM, band.zoom - zoomOffset)) {
      const key = tileKey(t.z, t.x, t.y)
      if (!seenTiles.has(key)) {
        seenTiles.add(key)
        allTiles.push(t)
      }
    }
  }

  // One hanging request on a weak connection should not hold back every
  // successful tile. A superseded location, in contrast, must never post.
  const timer = setTimeout(() => abort.abort(), 20000)
  const national = event.data.dtmBase
    ? await loadTaiwanTerrain(event.data.dtmBase, lat, lon, abort.signal, telephoto)
    : null
  if (activeAbort !== abort) {
    clearTimeout(timer)
    return
  }
  const remoteTiles = national?.complete ? allTiles.filter(intersectsDtmVoid) : allTiles
  const fallback = (lat: number, lon: number, zoom: number) =>
    national?.sample(lat, lon, zoom) ?? (remoteTiles.length ? remoteSample(lat, lon, zoom) : null)
  const grid = localGridAt(lat, lon)
  const [remoteCount, terrain] = await Promise.all([
    fetchTilesConcurrent(remoteTiles, tiles, abort.signal),
    grid ? loadLocalTerrain(grid, abort.signal, fallback, localCache) : null,
  ])
  clearTimeout(timer)
  if (activeAbort !== abort) return
  const tilesLoaded = (national?.count ?? 0) + remoteCount + (terrain ? 1 : 0)
  const sources: TerrainSource[] = []
  if (grid && terrain) sources.push(grid.source)
  if (national && !sources.includes('taiwan')) sources.push('taiwan')
  if (remoteCount) sources.push('terrarium')

  // Use DEM ground elevation (+2.5m eye height) in the same MSL datum for live GPS,
  // avoiding Taiwan's ~+22m WGS84 ellipsoidal geoid offset from browser coords.altitude.
  // For curated viewpoints, add +1.8m standing human camera height above summit ground.
  const groundEle =
    (terrain ?? fallback)(lat, lon, 13) ??
    remoteSample(lat, lon, 12) ??
    remoteSample(lat, lon, 11) ??
    remoteSample(lat, lon, 10) ??
    remoteSample(lat, lon, 9)
  const eyeEle =
    groundEle !== null
      ? isLiveGps
        ? groundEle + 2.5
        : Math.max(requestedEyeEle, groundEle) + 1.8
      : requestedEyeEle + 1.6

  const bandAngles = DEM_BANDS.map(() => new Float32Array(bins).fill(-45))
  // One backing store keeps transfer costs low even with closely spaced shells.
  const cumulative = new Float32Array(OCCLUSION_SHELL_KM.length * bins).fill(-45)
  const occlusionShells = OCCLUSION_SHELL_KM.map((_, i) => cumulative.subarray(i * bins, (i + 1) * bins))
  const shellLimitsM = OCCLUSION_SHELL_KM.map((km) => km * 1000)
  const maxAngles = new Float32Array(bins).fill(-45)
  const horizonDistKm = new Float32Array(bins).fill(0)

  if (tilesLoaded === 0) {
    const response: WorkerResponse = {
      requestId,
      status: 'fallback',
      lat,
      lon,
      eyeEle,
      stepDeg,
      bins,
      bandAngles,
      occlusionShells,
      occlusionShellRadiiKm: OCCLUSION_SHELL_KM,
      horizonDistKm,
      maxAngles,
      tilesLoaded: 0,
    }
    self.postMessage(response)
    return
  }

  const degPerMeterLat = RAD2DEG / EARTH_RADIUS_M

  function trace(b: number, nearLimit = Infinity, secondLimit = Infinity) {
    const azRad = b * stepDeg * DEG2RAD
    const east = Math.sin(azRad) * degPerMeterLat
    const north = Math.cos(azRad) * degPerMeterLat
    // Invert the same mean-latitude projection used by geoOffsetM for labels.
    const location = (d: number) => {
      const sLat = lat + d * north
      return { lat: sLat, lon: lon + d * east / Math.cos((lat + sLat) * 0.5 * DEG2RAD) }
    }
    const pixelAt = national && projectDtmRay(location)

    // Compare slopes in the inner loop. atan is monotone, so only convert to
    // degrees when storing a shell or band. A slope of -1 is the -45° floor.
    let overallMax = -1
    let bestDistKm = 0
    let shellIdx = 0

    for (let bandIdx = 0; bandIdx < DEM_BANDS.length; bandIdx++) {
      const band = DEM_BANDS[bandIdx]
      let bandMax = -1

      // Half-cell spacing captures steep crests between consecutive grid posts.
      const limit = bandIdx === 0 ? nearLimit : bandIdx === 1 ? secondLimit : Infinity
      const limitSlope = Number.isFinite(limit) ? Math.tan(limit * DEG2RAD) : Infinity
      const local = band.zoom >= 12 ? terrain : null
      const detailed = national && telephoto && bandIdx === 2
      const stepM = local || detailed ? 10 : national ? band.dtmStepM : band.stepM
      for (let d = band.minDistM; d <= band.maxDistM; d += stepM) {
        while (shellIdx < shellLimitsM.length && d > shellLimitsM[shellIdx]) {
          occlusionShells[shellIdx][b] = Math.atan(overallMax) * RAD2DEG
          shellIdx++
        }

        let h = !local && pixelAt ? national.samplePixel(pixelAt(d), detailed ? 12 : band.zoom) : null
        if (h === null && (local || detailed || remoteCount)) {
          const p = location(d)
          h = (local ?? (detailed ? fallback : remoteSample))(p.lat, p.lon, band.zoom)
        }
        if (h === null) continue

        const drop = (d * d) / (2 * EFFECTIVE_RADIUS_M)
        const slope = Math.min(limitSlope, (h - eyeEle - drop) / d)
        if (slope > bandMax) bandMax = slope
        if (slope > overallMax) {
          overallMax = slope
          bestDistKm = d / 1000
        }
      }

      bandAngles[bandIdx][b] = Math.atan(bandMax) * RAD2DEG
    }

    while (shellIdx < shellLimitsM.length) {
      occlusionShells[shellIdx][b] = Math.atan(overallMax) * RAD2DEG
      shellIdx++
    }

    maxAngles[b] = Math.atan(overallMax) * RAD2DEG
    horizonDistKm[b] = bestDistKm
  }

  for (let b = 0; b < bins; b++) trace(b)
  // Recompute rare affected rays so the drawn line, blocking angles and
  // reported horizon distance all refer to the same corrected profile.
  for (let b = 0; b < bins; b++) {
    const near = isolatedSpikeLimit(bandAngles[0], b, 6)
    const second = isolatedSpikeLimit(bandAngles[1], b, 5.5)
    if (near < Infinity || second < Infinity) trace(b, near, second)
  }

  const response: WorkerResponse = {
    requestId,
    status: 'ready',
    sources,
    incomplete: Boolean(grid && !terrain) || (!national?.complete && remoteCount < remoteTiles.length),
    lat,
    lon,
    eyeEle,
    stepDeg,
    bins,
    bandAngles,
    occlusionShells,
    occlusionShellRadiiKm: OCCLUSION_SHELL_KM,
    horizonDistKm,
    maxAngles,
    tilesLoaded,
  }

  const transferables: Transferable[] = [
    horizonDistKm.buffer,
    maxAngles.buffer,
    ...bandAngles.map((a) => a.buffer),
    cumulative.buffer,
  ]
  ;(self as unknown as { postMessage: (msg: WorkerResponse, transfer: Transferable[]) => void }).postMessage(
    response,
    transferables,
  )
}
