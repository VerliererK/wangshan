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

/** Conservative bounds for the same mean-latitude projection used by geoOffsetM. */
export function radiusPadding(lat: number, radiusM: number) {
  const latDelta = radiusM / 110500
  const poleward = Math.min(90, Math.abs(lat) + latDelta / 2)
  const lonDelta = Math.min(180, latDelta / Math.cos(poleward * DEG2RAD))
  return { latDelta, lonDelta }
}

export function formatCoordinates(lat: number, lon: number, digits = 4) {
  return `${Math.abs(lat).toFixed(digits)}°${lat < 0 ? 'S' : 'N'}, ${Math.abs(lon).toFixed(digits)}°${lon < 0 ? 'W' : 'E'}`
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
  const dLonRad = angleDiffDeg(targetLon, originLon) * DEG2RAD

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
  // -45° marks an empty ray. Interpolating toward that sentinel would draw
  // a steep artificial cliff at the coastline or the edge of a missing tile.
  if (frac === 0) return band[i0]
  if (band[i0] <= -44 || band[i1] <= -44) return -45
  return band[i0] * (1 - frac) + band[i1] * frac
}

/**
 * Foreground ridge angle, or null for an unknown ray. Use cumulative
 * occlusion shells strictly in front of the peak (by >=4% and >=80m so a summit's own
 * front shoulder or the observer's immediate summit apron never falsely self-occludes).
 */
function foregroundAngleDeg(
  horizon: HorizonData | null,
  bearingDeg: number,
  distM: number,
): number | null {
  if (!horizon || distM < 180) return null
  const distKm = distM / 1000
  const maxCheckKm = Math.min(distKm * 0.96, distKm - 0.08)

  const shells = horizon.occlusionShells
  const radii = horizon.occlusionShellRadiiKm
  if (!shells || !radii || shells.length === 0) return null

  // Upper bound: never interpolate with a shell reaching behind this summit.
  let low = 0
  let high = radii.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (radii[mid] <= maxCheckKm) low = mid + 1
    else high = mid
  }
  const shellIdx = low - 1
  if (shellIdx < 0) return null

  const blockingAngle = sampleHorizonBand(shells[shellIdx], horizon.stepDeg, bearingDeg)
  return blockingAngle <= -44 ? null : blockingAngle
}

function blockedByRidge(blockingAngle: number | null, elevDeg: number, distM: number): boolean {
  if (blockingAngle === null) return false
  // Allow for grid smoothing at summits and angular sampling of distant terrain.
  const toleranceDeg = Math.max(0.1, Math.atan2(14, distM) * RAD2DEG)
  return elevDeg + toleranceDeg < blockingAngle
}

export function isPeakOccluded(
  horizon: HorizonData | null,
  bearingDeg: number,
  elevDeg: number,
  distM: number,
): boolean {
  return blockedByRidge(foregroundAngleDeg(horizon, bearingDeg, distM), elevDeg, distM)
}

function ramp(value: number, start: number, end: number): number {
  return Math.min(1, Math.max(0, (value - start) / (end - start)))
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
  const { latDelta, lonDelta } = radiusPadding(viewpoint.lat, maxDistM)

  for (let i = 0; i < peaks.length; i++) {
    const peak = peaks[i]
    if (Math.abs(peak.la - viewpoint.lat) > latDelta ||
      Math.abs(angleDiffDeg(peak.lo, viewpoint.lon)) > lonDelta) continue

    const { dist, bearingDeg } = geoOffsetM(viewpoint.lat, viewpoint.lon, peak.la, peak.lo)
    // Skip the peak the user is currently standing directly on (< 120m)
    if (dist < 120 || dist > maxDistM) continue

    const elevDeg = elevationAngleDeg(eyeEle, peak.e, dist)
    const ridgeAngle = foregroundAngleDeg(horizon, bearingDeg, dist)
    const clearance = ridgeAngle === null ? null : elevDeg - ridgeAngle
    const occluded = blockedByRidge(ridgeAngle, elevDeg, dist)

    // Preserve local 小百岳 priority. Fade it for distant foothills viewed
    // from high above, using relative relief so lowland views still work.
    const far = ramp(dist, 10000, 40000)
    const farBelow = far * ramp(eyeEle - peak.e, 500, 2200)
    const tagBonus = peak.t === 'b' ? 5000 : peak.t === 'x' ? 2800 * (1 - farBelow) : peak.landmark ? 1800 : 0

    // At distance, prefer peaks clearing the front ridge by half a degree.
    // A missing DEM ray gives no evidence either way.
    const ridgeBonus = clearance === null ? 0 : far * (1400 * ramp(clearance, 0, 0.5) - 900)
    const lowVisibility = !peak.landmark && peak.t !== 'b' &&
      (farBelow >= 0.65 || (dist >= 30000 && clearance !== null && clearance <= 0.1))

    const promBonus = (peak.p ?? 0) * 1.4
    const distDecay = 1 / (1 + dist / 18000)
    let nearBonus = 0
    if (!occluded && dist < 3800) {
      nearBonus = 4200 * (1 - dist / 3800)
      if (peak.landmark) {
        // Reserve space for skyline landmarks among nearby rock spires.
        // A foreground landmark well below the skyline (e.g. Kala Patthar
        // below Pumori) should not crowd out the mountain behind it.
        const ridge = horizon ? sampleHorizonBand(horizon.maxAngles, horizon.stepDeg, bearingDeg) : -45
        nearBonus = Math.min(nearBonus, ridge > elevDeg + 1 ? 1200 : 1800)
      }
    }
    const score =
      tagBonus + peak.e * 0.85 + promBonus + 650 * distDecay + nearBonus +
      ridgeBonus - 900 * farBelow - (occluded ? 2600 : 0)

    result.push({
      peak,
      distanceM: dist,
      bearingDeg,
      elevAngleDeg: elevDeg,
      score,
      occluded,
      lowVisibility,
    })
  }

  // Steep near-field rock spires (e.g. 大霸尖山, 小霸尖山) can be rounded down by DEM grids;
  // occlude distant peaks sitting directly behind a close visible tower's solid rock profile.
  if (horizon) {
    const foregroundTowers = result.filter((c) => {
      if (c.occluded || c.distanceM >= 2500) return false
      const demAngle = sampleHorizonBand(horizon.maxAngles, horizon.stepDeg, c.bearingDeg)
      return demAngle > -44 && c.elevAngleDeg > demAngle + 0.6
    })

    if (foregroundTowers.length > 0) {
      for (const tower of foregroundTowers) {
        const topHalfDeg = Math.min(4.5, Math.atan(42 / tower.distanceM) * RAD2DEG)
        const maxHalfDeg = topHalfDeg + 4.0
        for (const c of result) {
          if (c.occluded || c.distanceM <= tower.distanceM * 1.4) continue
          const dAz = Math.abs(angleDiffDeg(c.bearingDeg, tower.bearingDeg))
          if (dAz > maxHalfDeg) continue
          const cliffAngle =
            dAz <= topHalfDeg
              ? tower.elevAngleDeg - 0.4
              : tower.elevAngleDeg - 0.4 - (dAz - topHalfDeg) * 1.15
          if (c.elevAngleDeg < cliffAngle) {
            c.occluded = true
            c.score -= 2600
          }
        }
      }
    }
  }

  // Sort once descending by importance so per-frame greedy collision avoidance is O(visible)
  result.sort((a, b) => b.score - a.score)
  return result
}
