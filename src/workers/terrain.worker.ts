import {
  DEM_BANDS,
  decodeTerrarium,
  latLonToTileFloat,
  terrariumTileUrl,
  tilesForRadius,
} from '../lib/dem'
import { EARTH_RADIUS_M, EFFECTIVE_RADIUS_M } from '../lib/geo'

const DEG2RAD = Math.PI / 180
const RAD2DEG = 180 / Math.PI
const TILE_SIZE = 256
const MAX_CACHED_TILES = 180

interface WorkerRequest {
  requestId: number
  lat: number
  lon: number
  eyeEle: number
}

interface WorkerResponse {
  requestId: number
  status: 'ready' | 'fallback'
  lat: number
  lon: number
  eyeEle: number
  stepDeg: number
  bins: number
  bandAngles: Float32Array[]
  horizonDistKm: Float32Array
  maxAngles: Float32Array
  tilesLoaded: number
}

/** Lightweight LRU cache of decoded 256x256 elevation tiles (Float32Array meters) */
const tileCache = new Map<string, Float32Array>()

function cacheSet(key: string, data: Float32Array) {
  if (tileCache.has(key)) {
    tileCache.delete(key)
  } else if (tileCache.size >= MAX_CACHED_TILES) {
    const oldest = tileCache.keys().next().value
    if (oldest) tileCache.delete(oldest)
  }
  tileCache.set(key, data)
}

async function fetchTileElevation(
  z: number,
  x: number,
  y: number,
  signal: AbortSignal,
): Promise<Float32Array | null> {
  const key = `${z}/${x}/${y}`
  const existing = tileCache.get(key)
  if (existing) return existing

  try {
    const res = await fetch(terrariumTileUrl(z, x, y), { mode: 'cors', signal })
    if (!res.ok) return null
    const blob = await res.blob()
    const bitmap = await createImageBitmap(blob)

    const canvas = new OffscreenCanvas(TILE_SIZE, TILE_SIZE)
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) {
      bitmap.close()
      return null
    }
    ctx.drawImage(bitmap, 0, 0, TILE_SIZE, TILE_SIZE)
    bitmap.close()

    const { data } = ctx.getImageData(0, 0, TILE_SIZE, TILE_SIZE)
    const elev = new Float32Array(TILE_SIZE * TILE_SIZE)
    for (let i = 0, p = 0; i < elev.length; i++, p += 4) {
      elev[i] = decodeTerrarium(data[p], data[p + 1], data[p + 2])
    }
    cacheSet(key, elev)
    return elev
  } catch {
    return null
  }
}

/** Bilinear sample elevation (meters) from cached tiles at given zoom */
function sampleElevation(lat: number, lon: number, z: number): number | null {
  const { tx, ty } = latLonToTileFloat(lat, lon, z)
  const x = Math.floor(tx)
  const y = Math.floor(ty)
  const tile = tileCache.get(`${z}/${x}/${y}`)
  if (!tile) return null

  const px = (tx - x) * (TILE_SIZE - 1)
  const py = (ty - y) * (TILE_SIZE - 1)
  const x0 = Math.floor(px)
  const y0 = Math.floor(py)
  const x1 = Math.min(TILE_SIZE - 1, x0 + 1)
  const y1 = Math.min(TILE_SIZE - 1, y0 + 1)
  const fx = px - x0
  const fy = py - y0

  const v00 = tile[y0 * TILE_SIZE + x0]
  const v10 = tile[y0 * TILE_SIZE + x1]
  const v01 = tile[y1 * TILE_SIZE + x0]
  const v11 = tile[y1 * TILE_SIZE + x1]

  return (
    v00 * (1 - fx) * (1 - fy) +
    v10 * fx * (1 - fy) +
    v01 * (1 - fx) * fy +
    v11 * fx * fy
  )
}

async function fetchTilesConcurrent(
  coords: Array<{ z: number; x: number; y: number }>,
  signal: AbortSignal,
  concurrency = 6,
): Promise<number> {
  let loaded = 0
  let cursor = 0

  async function worker() {
    while (cursor < coords.length && !signal.aborted) {
      const item = coords[cursor++]
      const res = await fetchTileElevation(item.z, item.x, item.y, signal)
      if (res) loaded++
    }
  }

  const runners = Array.from({ length: Math.min(concurrency, coords.length) }, () => worker())
  await Promise.all(runners)
  return loaded
}

let activeAbort: AbortController | null = null

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const { requestId, lat, lon, eyeEle: requestedEyeEle } = event.data

  if (activeAbort) activeAbort.abort()
  const abort = new AbortController()
  activeAbort = abort

  const stepDeg = 0.5
  const bins = Math.round(360 / stepDeg) // 720 bins

  // Gather all needed tiles across the 4 bands
  const allTiles: Array<{ z: number; x: number; y: number }> = []
  for (const band of DEM_BANDS) {
    allTiles.push(...tilesForRadius(lat, lon, band.maxDistM, band.zoom))
  }

  const tilesLoaded = await fetchTilesConcurrent(allTiles, abort.signal, 6)
  if (abort.signal.aborted) return

  // Determine accurate ground eye height so nearby ground doesn't block everything
  const groundEle = sampleElevation(lat, lon, 12) ?? sampleElevation(lat, lon, 11)
  const eyeEle =
    groundEle !== null ? Math.max(requestedEyeEle, groundEle + 2.0) : requestedEyeEle

  const bandAngles = DEM_BANDS.map(() => new Float32Array(bins).fill(-45))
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
      horizonDistKm,
      maxAngles,
      tilesLoaded: 0,
    }
    self.postMessage(response)
    return
  }

  // Precompute local degree-per-meter scale
  const degPerMeterLat = RAD2DEG / EARTH_RADIUS_M
  const degPerMeterLon = RAD2DEG / (EARTH_RADIUS_M * Math.cos(lat * DEG2RAD))

  for (let b = 0; b < bins; b++) {
    const azRad = b * stepDeg * DEG2RAD
    const sinAz = Math.sin(azRad)
    const cosAz = Math.cos(azRad)

    let overallMax = -45
    let bestDistKm = 0

    for (let bandIdx = 0; bandIdx < DEM_BANDS.length; bandIdx++) {
      const band = DEM_BANDS[bandIdx]
      let bandMax = -45

      for (let d = band.minDistM; d <= band.maxDistM; d += band.stepM) {
        const sLat = lat + d * cosAz * degPerMeterLat
        const sLon = lon + d * sinAz * degPerMeterLon
        const h = sampleElevation(sLat, sLon, band.zoom)
        if (h === null) continue

        const drop = (d * d) / (2 * EFFECTIVE_RADIUS_M)
        const angle = Math.atan2(h - eyeEle - drop, d) * RAD2DEG

        if (angle > bandMax) bandMax = angle
        if (angle > overallMax) {
          overallMax = angle
          bestDistKm = d / 1000
        }
      }

      bandAngles[bandIdx][b] = bandMax
    }

    maxAngles[b] = overallMax
    horizonDistKm[b] = bestDistKm
  }

  if (abort.signal.aborted) return

  const response: WorkerResponse = {
    requestId,
    status: 'ready',
    lat,
    lon,
    eyeEle,
    stepDeg,
    bins,
    bandAngles,
    horizonDistKm,
    maxAngles,
    tilesLoaded,
  }

  const transferables: Transferable[] = [
    horizonDistKm.buffer,
    maxAngles.buffer,
    ...bandAngles.map((a) => a.buffer),
  ]
  ;(self as unknown as { postMessage: (msg: WorkerResponse, transfer: Transferable[]) => void }).postMessage(
    response,
    transferables,
  )
}
