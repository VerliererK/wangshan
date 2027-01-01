import world from '../data/peaks-world.json' with { type: 'json' }
import type { PeakRecord, PeaksDataset } from '../types/peak.ts'
import { angleDiffDeg, radiusPadding } from './geo.ts'
import { inTaiwanCatalog, searchBucket } from './peakIndex.ts'

const base = import.meta.env?.BASE_URL || './'
const data = `${base.endsWith('/') ? base : base + '/'}data/`
const taiwan = 'peaks-tw.json'
const peakCache = new Map<string, PeakRecord[]>()
export const overseasPeakCount = world.count

/** Geographic cells and autocomplete buckets are immutable, content-versioned files. */
async function readPacked<T>(file: string, signal: AbortSignal): Promise<T[]> {
  const res = await fetch(data + 'world/' + file, { signal })
  if (!res.ok || !res.body) throw new Error(`Missing peak data (${res.status})`)
  const stream = res.body.pipeThrough(new DecompressionStream('gzip'))
  const rows = await new Response(stream).json()
  if (!Array.isArray(rows)) throw new Error('Invalid peak data')
  return rows
}

/** Match the candidate prefilter, including adjacent cells across 180° longitude. */
export function peakFilesNear(lat: number, lon: number, radiusKm: number): string[] {
  if (inTaiwanCatalog(lat, lon)) return [taiwan]
  const { latDelta, lonDelta } = radiusPadding(lat, radiusKm * 1000)
  const files = []
  for (const { file, bounds: [south, west, north, east] } of world.cells) {
    if (lat + latDelta < south || lat - latDelta > north) continue
    const dx = Math.abs(angleDiffDeg((west + east) / 2, lon))
    if (dx <= lonDelta + (east - west) / 2) files.push(file)
  }
  // Shooting from the sea or a neighbouring island can still put Taiwan in range.
  if (lat + latDelta >= 21.85 && lat - latDelta <= 26.19 &&
    lon + lonDelta >= 118.28 && lon - lonDelta <= 122.05) files.push(taiwan)
  return files
}

async function loadCell(file: string, signal: AbortSignal) {
  let peaks = peakCache.get(file)
  if (!peaks) {
    if (file === taiwan) {
      const res = await fetch(data + file, { signal })
      if (!res.ok) throw new Error(`Missing Taiwan peaks (${res.status})`)
      peaks = ((await res.json()) as PeaksDataset).peaks
    } else {
      peaks = await readPacked<PeakRecord>(file, signal)
    }
    if (!Array.isArray(peaks)) throw new Error('Invalid peak data')
  }
  peakCache.delete(file)
  peakCache.set(file, peaks)
  if (peakCache.size > 24) peakCache.delete(peakCache.keys().next().value!)
  return peaks
}

export type PeakStatus = 'loading' | 'ready' | 'partial' | 'error'

/** One missing cell (e.g. a partial offline cache) must not discard its neighbours. */
export async function loadPeakFiles(files: string[], signal: AbortSignal) {
  const results = await Promise.allSettled(files.map(file => loadCell(file, signal)))
  const peaks = results.flatMap(r => r.status === 'fulfilled' ? r.value : [])
  const failed = results.some(r => r.status === 'rejected')
  const status: PeakStatus = failed ? (peaks.length ? 'partial' : 'error') : 'ready'
  return { peaks, status }
}

// Same order as the generator. Only one small bucket is needed per prefix.
export type LookupRow = [name: string, lat: number, lon: number, ele: number, ...aliases: string[]]

export function lookupFile(key: string) {
  const bucket = searchBucket(key)
  return bucket === null ? null : world.search[bucket]
}

export function loadLookup(file: string, signal: AbortSignal) {
  return readPacked<LookupRow>(file, signal)
}

export function loadTaiwanPeaks(signal: AbortSignal) {
  return loadCell(taiwan, signal)
}
