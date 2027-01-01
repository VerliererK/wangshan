import type { HorizonData, PeakCandidate, PeakRecord, Viewpoint } from '../types/peak'

const DEG2RAD = Math.PI / 180
const RAD2DEG = 180 / Math.PI
/** Mean Earth radius in meters */
export const EARTH_RADIUS_M = 6371000
/** Standard atmospheric refraction coefficient (k ≈ 0.13) */
export const REFRACTION_K = 0.13
/** Effective Earth radius accounting for atmospheric refraction */
export const EFFECTIVE_RADIUS_M = EARTH_RADIUS_M / (1 - REFRACTION_K)

/** Normalize any angle to [0, 360) */
export function normalizeDeg(deg: number): number {
  const m = deg % 360
  return m < 0 ? m + 360 : m
}

/** Shortest signed angular difference (target - current) in [-180, 180] */
export function angleDiffDeg(target: number, current: number): number {
  let d = (target - current) % 360
  if (d > 180) d -= 360
  if (d < -180) d += 360
  return d
}

/** Circular exponential low-pass filter to eliminate compass jitter */
export function smoothAngleDeg(prev: number, next: number, alpha: number): number {
  const delta = angleDiffDeg(next, prev)
  return normalizeDeg(prev + delta * alpha)
}

/** Fast local-tangent-plane offset (east, north) in meters — accurate within <0.05% up to 200km */
export function geoOffsetM(
  originLat: number,
  originLon: number,
  targetLat: number,
  targetLon: number,
): { east: number; north: number; dist: number; bearingDeg: number } {
  const meanLatRad = ((originLat + targetLat) * 0.5) * DEG2RAD
  const dLatRad = (targetLat - originLat) * DEG2RAD
  const dLonRad = (targetLon - originLon) * DEG2RAD

  const north = dLatRad * EARTH_RADIUS_M
  const east = dLonRad * EARTH_RADIUS_M * Math.cos(meanLatRad)
  const dist = Math.hypot(east, north)
  const bearingDeg = normalizeDeg(Math.atan2(east, north) * RAD2DEG)

  return { east, north, dist, bearingDeg }
}

/** Apparent elevation angle in degrees, corrected for Earth curvature + atmospheric refraction */
export function elevationAngleDeg(eyeEleM: number, targetEleM: number, distM: number): number {
  if (distM < 1) return 0
  const curvatureDrop = (distM * distM) / (2 * EFFECTIVE_RADIUS_M)
  const apparentDeltaH = targetEleM - eyeEleM - curvatureDrop
  return Math.atan2(apparentDeltaH, distM) * RAD2DEG
}

/** Format distance cleanly in Traditional Chinese alpine notation */
export function formatDistance(distM: number): string {
  if (distM < 1000) return `${Math.round(distM)}m`
  if (distM < 10000) return `${(distM / 1000).toFixed(1)}km`
  return `${Math.round(distM / 1000)}km`
}

/** Format elevation with thin space separator (e.g. "3,952m") */
export function formatElevation(eleM: number): string {
  return `${Math.round(eleM).toLocaleString('en-US')}m`
}

/** Traditional Chinese 8-point cardinal direction */
export function cardinalZh(deg: number): string {
  const dirs = ['北', '東北', '東', '東南', '南', '西南', '西', '西北']
  const idx = Math.round(normalizeDeg(deg) / 45) % 8
  return dirs[idx]
}

export function cardinalEn(deg: number): string {
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']
  const idx = Math.round(normalizeDeg(deg) / 45) % 8
  return dirs[idx]
}

/** Sample a horizon angle from HorizonData with linear interpolation across 0/360 wrap */
export function sampleHorizonBand(band: Float32Array, stepDeg: number, bearingDeg: number): number {
  const bins = band.length
  const exact = normalizeDeg(bearingDeg) / stepDeg
  const i0 = Math.floor(exact) % bins
  const i1 = (i0 + 1) % bins
  const frac = exact - Math.floor(exact)
  return band[i0] * (1 - frac) + band[i1] * frac
}

/**
 * Evaluate whether a peak is occluded by a closer terrain ridge based on the 4-band horizon profile.
 * Uses conservative tolerance (0.28° + ~15m DSM bias) so valid summits on ridgelines stay visible.
 */
export function isPeakOccluded(
  horizon: HorizonData | null,
  bearingDeg: number,
  elevDeg: number,
  distM: number,
): boolean {
  if (!horizon || distM < 150) return false
  const distKm = distM / 1000
  const bandLimitsKm = [3.5, 14, 45, 120]

  // Check only bands strictly closer than the peak itself
  let blockingAngle = -90
  for (let i = 0; i < bandLimitsKm.length; i++) {
    if (bandLimitsKm[i] < distKm * 0.94) {
      const a = sampleHorizonBand(horizon.bandAngles[i], horizon.stepDeg, bearingDeg)
      if (a > blockingAngle) blockingAngle = a
    }
  }

  // Also compare against overall horizon if peak is strictly beyond the blocking ridge
  const overallAngle = sampleHorizonBand(horizon.maxAngles, horizon.stepDeg, bearingDeg)
  const ridgeDistKm = sampleHorizonBand(horizon.horizonDistKm, horizon.stepDeg, bearingDeg)
  if (ridgeDistKm > 0.08 && ridgeDistKm < distKm * 0.88 && overallAngle > blockingAngle) {
    blockingAngle = overallAngle
  }

  // 15m canopy/DEM error tolerance + 0.28 deg angular floor
  const toleranceDeg = Math.max(0.28, (Math.atan2(18, distM) * RAD2DEG))
  return elevDeg + toleranceDeg < blockingAngle
}

/**
 * Pre-compute visible candidates around a viewpoint.
 * Runs ONLY when position, dataset, or horizon changes (never per-frame!).
 */
export function computePeakCandidates(
  peaks: PeakRecord[],
  viewpoint: Viewpoint,
  maxDistanceKm: number,
  horizon: HorizonData | null,
): PeakCandidate[] {
  const maxDistM = maxDistanceKm * 1000
  const eyeEle = horizon ? horizon.eyeEle : viewpoint.ele
  const result: PeakCandidate[] = []

  // Rough lat/lon degree bounding box pre-filter for ultra-fast culling
  const latPad = maxDistanceKm / 110.5
  const lonPad = maxDistanceKm / (111.3 * Math.cos(viewpoint.lat * DEG2RAD))
  const minLat = viewpoint.lat - latPad
  const maxLat = viewpoint.lat + latPad
  const minLon = viewpoint.lon - lonPad
  const maxLon = viewpoint.lon + lonPad

  for (let i = 0; i < peaks.length; i++) {
    const peak = peaks[i]
    if (peak.la < minLat || peak.la > maxLat || peak.lo < minLon || peak.lo > maxLon) continue

    const { dist, bearingDeg } = geoOffsetM(viewpoint.lat, viewpoint.lon, peak.la, peak.lo)
    // Skip the peak the user is currently standing directly on (< 120m)
    if (dist < 120 || dist > maxDistM) continue

    const elevDeg = elevationAngleDeg(eyeEle, peak.e, dist)
    const occluded = isPeakOccluded(horizon, bearingDeg, elevDeg, dist)

    // Importance scoring: 百岳 > 小百岳 > high elevation & prominence > angular prominence/closeness
    const tagBonus = peak.t === 'b' ? 5000 : peak.t === 'x' ? 2800 : 0
    const promBonus = (peak.p ?? 0) * 1.4
    const distDecay = 1 / (1 + dist / 18000)
    const score = tagBonus + peak.e * 0.85 + promBonus + 650 * distDecay - (occluded ? 2600 : 0)

    result.push({
      peak,
      distanceM: dist,
      bearingDeg,
      elevAngleDeg: elevDeg,
      score,
      occluded,
    })
  }

  // Sort once descending by importance so per-frame greedy collision avoidance is O(visible)
  result.sort((a, b) => b.score - a.score)
  return result
}
