import { ALL_PRESETS, PRESET_GROUPS } from '../data/presets.ts'
import type { PeakRecord, Viewpoint } from '../types/peak.ts'
import { formatCoordinates, geoOffsetM } from './geo.ts'
import type { LookupRow } from './peaks.ts'
import { peakSearchKey } from './peakIndex.ts'

/** Signed decimal degrees or the hemisphere notation shown by formatCoordinates. */
export function parseLatLonInput(raw: string): { lat: number; lon: number } | null {
  const text = raw.trim().normalize('NFKC').replace(/−/g, '-')
  const match = text.match(/^([+-]?\d+(?:\.\d+)?)\s*°?\s*([NS])?(?:\s*,\s*|\s+)([+-]?\d+(?:\.\d+)?)\s*°?\s*([EW])?$/i)
  if (!match) return null
  const [, a, ns, b, ew] = match
  // Reject conflicting signs rather than silently moving the camera to a different continent.
  if ((ns && /^[+-]/.test(a)) || (ew && /^[+-]/.test(b))) return null
  const lat = Number(a) * (ns?.toUpperCase() === 'S' ? -1 : 1)
  const lon = Number(b) * (ew?.toUpperCase() === 'W' ? -1 : 1)
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  return { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6 }
}

export function nearestPresetGroup({lat, lon}: Viewpoint) {
  let nearest = 800000
  let active = 0
  PRESET_GROUPS.forEach(({spots}, i) => {
    for (const spot of spots) {
      const distance = geoOffsetM(lat, lon, spot.lat, spot.lon).dist
      if (distance < nearest) {
        nearest = distance
        active = i
      }
    }
  })
  return active
}

export function photoSpotName(lat: number, lon: number, peaks: PeakRecord[]) {
  let bestName = '照片拍攝點'
  let nearest = 800
  const check = (name: string, la: number, lo: number) => {
    if (Math.abs(la - lat) > 0.008) return
    const distance = geoOffsetM(lat, lon, la, lo).dist
    if (distance < nearest) {
      nearest = distance
      bestName = name
    }
  }
  for (const s of ALL_PRESETS) check(s.name, s.lat, s.lon)
  for (const p of peaks) check(p.n, p.la, p.lo)
  return nearest > 120 && nearest < 800 ? `${bestName}附近` : bestName
}

/** Presets describe camera sites. A peak result places the camera on that summit. */
export function findViewpoints(
  query: string, extra: Viewpoint[], peaks: PeakRecord[], overseas: LookupRow[],
) {
  const key = peakSearchKey(query)
  if (!key) return []
  const results: { spot: Viewpoint; rank: number }[] = []
  const seen = new Set<string>()
  const score = (text: string) => {
    const name = peakSearchKey(text)
    return name === key ? 0 : name.startsWith(key) ? 1 : name.includes(key) ? 2 : 3
  }
  const add = (spot: Viewpoint, rank: number) => {
    const coords = `${spot.lat.toFixed(5)},${spot.lon.toFixed(5)}`
    if (rank > 2 || (spot.id.startsWith('peak-') && seen.has(coords))) return
    seen.add(coords)
    results.push({ spot, rank })
  }
  for (const spot of [...ALL_PRESETS, ...extra]) {
    const names = [spot.name, spot.region, ...(spot.aliases ?? [])]
    add(spot, Math.min(...names.map(score)))
  }
  function addPeak(name: string, lat: number, lon: number, ele: number, aliases?: string[], tag?: string, prefixOnly = false) {
    let rank = score(name)
    for (const alias of aliases ?? []) rank = Math.min(rank, score(alias))
    // A prefix bucket may also contain unrelated names with the same hash.
    if (rank > (prefixOnly ? 1 : 2)) return
    const region = tag === 'b' ? '台灣百岳' : tag === 'x' ? '台灣小百岳' : '山頂・' + formatCoordinates(lat, lon, 3)
    add({ id: `peak-${lat}-${lon}`, name, lat, lon, ele, region }, rank)
  }
  for (const p of peaks) addPeak(p.n, p.la, p.lo, p.e, p.a, p.t)
  for (const [name, lat, lon, ele, ...aliases] of overseas) addPeak(name, lat, lon, ele, aliases, undefined, true)
  results.sort((a, b) => a.rank - b.rank ||
    Number(a.spot.id.startsWith('peak-')) - Number(b.spot.id.startsWith('peak-')) ||
    b.spot.ele - a.spot.ele)
  return results.slice(0, 8).map(r => r.spot)
}
