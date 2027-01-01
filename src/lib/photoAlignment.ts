import { angleDiffDeg, normalizeDeg, sampleHorizonBand } from './geo.ts'
import type { CameraProjection } from './renderer.ts'
import { MIN_PHOTO_FOV, MAX_PHOTO_FOV } from './exif.ts'
import type { Skyline } from './skyline.ts'
import type { HorizonData } from '../types/peak.ts'

const rad = Math.PI / 180

export type AlignmentTerrain = Pick<HorizonData, 'maxAngles' | 'stepDeg'> & Partial<Pick<HorizonData, 'bandAngles'>>
export type AlignmentHints = Partial<Pick<CameraProjection, 'headingDeg' | 'hfovDeg'>>
export interface AlignmentSolution {
  projection: CameraProjection
  /** Number of foreground bands used when the distant skyline was hidden. */
  visibleBands?: number
}

type Fit = { projection: CameraProjection; cost: number }
interface AlignmentResult extends AlignmentSolution {
  cost: number
  confidence: boolean
  coverage: number
  shape: number
  margin: number
}

function prior(p: CameraProjection, hint: AlignmentHints) {
  let penalty = 0.03 * (p.rollDeg / 10) ** 2
  if (hint.headingDeg !== undefined) {
    penalty += Math.min(0.35, 0.04 * (angleDiffDeg(p.headingDeg, hint.headingDeg) / 15) ** 2)
  }
  if (hint.hfovDeg !== undefined) {
    const tolerance = Math.min(8, hint.hfovDeg * 0.18)
    penalty += Math.min(0.25, 0.04 * ((p.hfovDeg - hint.hfovDeg) / tolerance) ** 2)
  }
  return penalty
}

// Normalized image plane, +Y up. The horizontal field of view always refers
// to the full uncropped photo, including in portrait orientation.
function samples(sky: Skyline, n: number) {
  const result = []
  n = Math.min(n, sky.width)
  for (let i = 0; i < n; i++) {
    const j = Math.floor((i + 0.5) * sky.width / n)
    const weight = sky.quality[j]
    if (weight < 0.1 || sky.y[j] < 8 || sky.height - sky.y[j] < 8) continue
    result.push({ x: (j + 0.5) / sky.width - 0.5, y: (sky.height / 2 - sky.y[j]) / sky.width, weight })
  }
  return result
}

type Samples = ReturnType<typeof samples>

// At small pitch and roll, perspective elevation is a vertical offset
// plus a linear slope. Fit both for each heading and focal length, weighting
// outliers down to avoid following trees and clouds across a ridge.
function seeds(points: Samples, terrain: AlignmentTerrain, hint: AlignmentHints) {
  const { maxAngles, stepDeg } = terrain
  const tangent = maxAngles.map(e => e <= -44 ? NaN : Math.tan(e * rad))
  const starts: Fit[] = []
  const fovs = Array.from({ length: 25 }, (_, i) => 14 * (MAX_PHOTO_FOV / 14) ** (i / 24))
  if (hint.hfovDeg !== undefined) {
    fovs.push(hint.hfovDeg)
    if (hint.hfovDeg < 20) {
      for (let fov = MIN_PHOTO_FOV; fov < 14; fov++) fovs.push(fov)
    }
  }
  const gaps = new Float32Array(points.length)
  for (const hfovDeg of fovs) {
    const f = 0.5 / Math.tan(hfovDeg * rad / 2)
    const rays = points.map(({ x }) => ({ az: Math.atan2(x, f) / rad, length: Math.hypot(x, f) }))
    for (let headingDeg = 0; headingDeg < 360; headingDeg += hfovDeg < 20 ? 0.25 : 1) {
      let sum = 0
      for (let i = 0; i < points.length; i++) {
        const ray = rays[i]
        const t = sampleHorizonBand(tangent, stepDeg, headingDeg + ray.az)
        gaps[i] = points[i].y - ray.length * t
        if (Number.isFinite(t)) sum += points[i].weight
      }
      if (sum < points.length * 0.25) continue
      let offset = 0, slope = 0
      for (let pass = 0; pass < 3; pass++) {
        let sw = 0, sx = 0, sy = 0, sxx = 0, sxy = 0
        for (let i = 0; i < points.length; i++) {
          const { x, weight } = points[i]
          const y = gaps[i]
          if (!Number.isFinite(y)) continue
          const w = pass === 0 ? weight : weight / (1 + ((y - offset - slope * x) / 0.03) ** 2)
          sw += w
          sx += x * w
          sy += y * w
          sxx += x * x * w
          sxy += y * x * w
        }
        slope = (sxy * sw - sx * sy) / Math.max(1e-9, sxx * sw - sx * sx)
        offset = (sy - slope * sx) / sw
      }
      const pitchDeg = Math.max(-45, Math.min(55, -Math.atan(offset / f) / rad))
      const rollDeg = Math.max(-18, Math.min(18, Math.atan(slope) / rad))
      if (Math.abs(slope) > 0.48) continue
      let score = 0
      for (let i = 0; i < points.length; i++) {
        const d = (gaps[i] - offset - slope * points[i].x) / 0.025
        if (Number.isFinite(d)) score += points[i].weight / (1 + d * d)
      }
      const projection = { headingDeg, pitchDeg, rollDeg, hfovDeg }
      starts.push({ projection, cost: 1 - score / sum + prior(projection, hint) })
    }
  }
  starts.sort((a, b) => a.cost - b.cost)
  const unique: CameraProjection[] = []
  for (const { projection: p } of starts) {
    if (unique.some(q => Math.abs(angleDiffDeg(p.headingDeg, q.headingDeg)) < 4 &&
      Math.abs(p.hfovDeg - q.hfovDeg) < 9)) continue
    unique.push(p)
    if (unique.length === 16) break
  }
  return unique
}

// Invert the renderer's roll and pitch before querying the 360° terrain.
// A bounded loss stops a short foreground obstruction dominating the fit.
function measure(
  p: CameraProjection, points: Samples, terrain: AlignmentTerrain,
  hint: AlignmentHints, scale: number, errors?: Float32Array,
) {
  const f = 0.5 / Math.tan(p.hfovDeg * rad / 2)
  const cr = Math.cos(p.rollDeg * rad), sr = Math.sin(p.rollDeg * rad)
  const cp = Math.cos(p.pitchDeg * rad), sp = Math.sin(p.pitchDeg * rad)
  let sum = 0, support = 0
  for (const { x, y, weight } of points) {
    const right = x * cr + y * sr
    const up = y * cr - x * sr
    const forward = f * cp - up * sp
    const az = p.headingDeg + Math.atan2(right, forward) / rad
    const angle = sampleHorizonBand(terrain.maxAngles, terrain.stepDeg, az)
    sum += weight
    if (angle <= -44) continue
    const error = up * cp + f * sp - Math.tan(angle * rad) * Math.hypot(right, forward)
    if (errors) errors[Math.floor((x + 0.5) * errors.length)] = error
    support += weight / (1 + (error / scale) ** 2)
  }
  return 1 - support / sum + prior(p, hint)
}

function refine(
  seed: CameraProjection, points: Samples, terrain: AlignmentTerrain, hint: AlignmentHints,
  steps: number[],
) {
  let p = seed
  const axes = ['headingDeg', 'pitchDeg', 'rollDeg', 'hfovDeg'] as const
  for (const step of steps) {
    const scale = 0.012 + step * 0.01
    let best = measure(p, points, terrain, hint, scale)
    for (let iter = 0; iter < 6; iter++) {
      const start = best
      for (const axis of axes) {
        const center = p[axis]
        for (const sign of [-1, 1]) {
          const q = { ...p, [axis]: center + sign * step * (axis === 'hfovDeg' ? 2 : 1) }
          if (q.hfovDeg < MIN_PHOTO_FOV || q.hfovDeg > MAX_PHOTO_FOV ||
            q.pitchDeg < -45 || q.pitchDeg > 55 || Math.abs(q.rollDeg) > 18) continue
          const cost = measure(q, points, terrain, hint, scale)
          if (cost < best) {
            best = cost
            p = q
          }
        }
      }
      if (best === start) break
    }
  }
  return { ...p, headingDeg: normalizeDeg(p.headingDeg) }
}

// A sloping line can be fitted almost anywhere by changing roll and pitch.
// Compare local curvature at two scales so that only matching summits,
// notches and shoulders count as evidence of a unique view.
function checkShape(sky: Skyline, points: Samples, p: CameraProjection, terrain: AlignmentTerrain) {
  const errors = new Float32Array(sky.width).fill(Infinity)
  measure(p, points, terrain, {}, 0.012, errors)
  const valid = errors.map(e => Math.abs(e) < 0.016 ? 1 : 0)
  const coverage = valid.reduce((sum, value) => sum + value, 0) / sky.width
  function similarity(span: number) {
    let cross = 0, energy = 0, count = 0
    for (let i = span; i < sky.width - span; i++) {
      if (!valid[i] || !valid[i - span] || !valid[i + span]) continue
      const photo = (2 * sky.y[i] - sky.y[i - span] - sky.y[i + span]) / sky.width
      const expected = photo - (errors[i - span] + errors[i + span] - 2 * errors[i])
      cross += photo * expected
      energy += photo * photo + expected * expected
      count++
    }
    return count > sky.width * 0.1 && energy > count * 0.00004 ? 2 * cross / energy : 0
  }
  const shape = (similarity(Math.round(sky.width / 25)) + similarity(Math.round(sky.width / 12))) / 2
  return { shape, coverage }
}

function matchProfile(sky: Skyline, terrain: AlignmentTerrain, hint: AlignmentHints) {
  const points = samples(sky, 100)
  const coarse = samples(sky, 48)
  if (points.length < 35 || coarse.length < 16) return null
  // A sparse set is sufficient for optimisation. Score the finalists on
  // every reliable column so isolated trees and pixel rounding have less sway.
  const dense = samples(sky, sky.width)
  const fits = seeds(coarse, terrain, hint)
    .map(p => refine(p, points, terrain, hint, [2, 1, 0.5, 0.25, 0.125, 0.0625]))
    .map(projection => ({ projection, cost: measure(projection, dense, terrain, hint, 0.012) }))
    .sort((a, b) => a.cost - b.cost)
  const best = fits[0]
  if (!best) return null
  best.projection = refine(best.projection, dense, terrain, hint, [0.125, 0.0625, 0.03125, 0.015625])
  best.cost = measure(best.projection, dense, terrain, hint, 0.012)
  const next = fits.find(f =>
    Math.abs(angleDiffDeg(f.projection.headingDeg, best.projection.headingDeg)) > 7 ||
    Math.abs(f.projection.hfovDeg - best.projection.hfovDeg) > 0.3 * best.projection.hfovDeg)
  const margin = (next?.cost ?? 1) - best.cost
  const { shape, coverage } = checkShape(sky, dense, best.projection, terrain)
  // Demand both broad support and a distinct solution. A partly obstructed
  // ridge needs stronger curvature agreement and a larger lead over rivals.
  const minShape = hint.headingDeg === undefined && hint.hfovDeg === undefined ? 0.68 : 0.55
  const broad = coverage > 0.7 && shape > minShape && margin > 0.08 && best.cost < 0.30
  const partial = coverage > 0.55 && shape > 0.78 && margin > 0.15 && best.cost < 0.43
  // A small slice of the horizon can resemble many unrelated slopes.
  // Require stronger evidence across the frame for a long lens.
  const confidence = best.projection.hfovDeg < 20
    ? coverage > 0.85 && shape > 0.75 && margin > 0.1 && best.cost < 0.25
    : broad || partial
  return { ...best, confidence, coverage, shape, margin }
}

/** Fit the whole visible horizon first. Haze can conceal the distant bands. */
export function alignPhoto(
  sky: Skyline, terrain: AlignmentTerrain, hint: AlignmentHints = {},
): AlignmentResult | null {
  if (!terrain.maxAngles.length || terrain.stepDeg <= 0) return null
  const full = matchProfile(sky, terrain, hint)
  // The first four bands represent the foreground out to 18 km. Re-run
  // only when there is real background terrain to exclude.
  const visibleBands = 4
  if (full?.confidence || !terrain.bandAngles || terrain.bandAngles.length <= visibleBands) return full

  const bands = terrain.bandAngles.slice(0, visibleBands)
  const maxAngles = new Float32Array(terrain.maxAngles.length).fill(-45)
  for (const band of bands) {
    for (let i = 0; i < band.length; i++) maxAngles[i] = Math.max(maxAngles[i], band[i])
  }
  if (maxAngles.every((angle, i) => angle === terrain.maxAngles[i])) return full
  const near = matchProfile(sky, { maxAngles, stepDeg: terrain.stepDeg }, hint)
  if (near?.confidence && near.shape > 0.7 && near.cost + 0.04 < (full?.cost ?? 1)) {
    return { ...near, visibleBands }
  }
  return full
}
