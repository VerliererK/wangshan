import { labelContrast, photoLuminance } from './photoContrast.ts'
import {
  angleDiffDeg,
  cardinalEn,
  formatDistance,
  formatElevation,
  normalizeDeg,
  sampleHorizonBand,
} from './geo.ts'
import type {
  DisplayOptions,
  HorizonData,
  PeakCandidate,
  PlacedLabel,
  Viewpoint,
} from '../types/peak'

const DEG2RAD = Math.PI / 180

export interface CameraProjection {
  headingDeg: number
  pitchDeg: number
  rollDeg: number
  /** Horizontal field of view in degrees (e.g. 52° typical smartphone portrait, 70° landscape) */
  hfovDeg: number
}

export interface RenderSceneParams {
  ctx: CanvasRenderingContext2D
  width: number
  height: number
  projection: CameraProjection
  candidates: PeakCandidate[]
  horizon: HorizonData | null
  options: DisplayOptions
  /** Hidden peak IDs manually toggled off by user in Freeze Studio */
  hiddenPeakIds?: Set<string>
  /** When true, paints an atmospheric scenic mountain sky backdrop (for preview without camera) */
  paintBackdrop: boolean
  /** Optional photo source drawn cover-fitted behind the AR overlay (for Freeze Studio & Export) */
  photoSource?: HTMLCanvasElement | HTMLImageElement | null
  /** Optional viewpoint metadata for the clean editorial caption bar */
  viewpoint?: Viewpoint
  /** Optional custom date string (e.g. from imported photo EXIF) for the editorial caption bar */
  dateLabel?: string
  /** Scale factor for typography/strokes (defaults to height-adaptive scaling) */
  uiScale?: number
  /** When true (live viewfinder only), avoid floating top/bottom HUD pills */
  avoidLiveHud?: boolean
}

interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** Axis-aligned rectangle in the +45° rotated basis (u = (x-y)*√2/2, v = (x+y)*√2/2) */
interface RotatedBox {
  uMin: number
  uMax: number
  vMin: number
  vMax: number
  /** Screen-space AABB for fast coarse culling & hit testing */
  aabb: Rect
}

interface StemSeg {
  x: number
  yTop: number
  yBot: number
}

const COS45 = Math.SQRT1_2

function rectsOverlap(a: Rect, b: Rect, pad = 4): boolean {
  return !(
    a.x + a.w + pad < b.x ||
    b.x + b.w + pad < a.x ||
    a.y + a.h + pad < b.y ||
    b.y + b.h + pad < a.y
  )
}

function rotatedOverlap(a: RotatedBox, b: RotatedBox, pad = 5): boolean {
  return !(
    a.uMax + pad < b.uMin ||
    b.uMax + pad < a.uMin ||
    a.vMax + pad < b.vMin ||
    b.vMax + pad < a.vMin
  )
}

/** Exact test for whether a vertical stem segment intersects a -45° rotated capsule */
function stemHitsRotated(stem: StemSeg, box: RotatedBox, pad = 4): boolean {
  const tLo = Math.max(
    stem.yTop,
    stem.x - (box.uMax + pad) / COS45,
    (box.vMin - pad) / COS45 - stem.x,
  )
  const tHi = Math.min(
    stem.yBot,
    stem.x - (box.uMin - pad) / COS45,
    (box.vMax + pad) / COS45 - stem.x,
  )
  return tLo <= tHi
}

/** Exact Separating Axis Theorem test between a screen-aligned UI rect and a -45° rotated capsule */
function rectHitsRotated(r: Rect, box: RotatedBox, pad = 4): boolean {
  if (!rectsOverlap(r, box.aabb, pad)) return false
  const x0 = r.x - pad
  const x1 = r.x + r.w + pad
  const y0 = r.y - pad
  const y1 = r.y + r.h + pad
  const rUMin = (x0 - y1) * COS45
  const rUMax = (x1 - y0) * COS45
  const rVMin = (x0 + y0) * COS45
  const rVMax = (x1 + y1) * COS45
  return !(rUMax < box.uMin || box.uMax < rUMin || rVMax < box.vMin || box.vMax < rVMin)
}

/** Draw rounded rectangle path */
function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rad = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + rad, y)
  ctx.arcTo(x + w, y, x + w, y + h, rad)
  ctx.arcTo(x + w, y + h, x, y + h, rad)
  ctx.arcTo(x, y + h, x, y, rad)
  ctx.arcTo(x, y, x + w, y, rad)
  ctx.closePath()
}

/** Project world (bearing, elevAngle) onto 2D canvas coordinates using exact 3D rectilinear pinhole optics */
export function projectToScreen(
  bearingDeg: number,
  elevDeg: number,
  proj: CameraProjection,
  width: number,
  height: number,
): { x: number; y: number; inFront: boolean } {
  // Rotate the world ray into camera space before the perspective divide.
  // Independent azimuth/elevation tangents flatten slopes near the frame edges.
  const az = angleDiffDeg(bearingDeg, proj.headingDeg) * DEG2RAD
  const pitch = proj.pitchDeg * DEG2RAD
  const el = elevDeg * DEG2RAD
  const forward = Math.cos(el) * Math.cos(az)
  const up = Math.sin(el)
  const depth = forward * Math.cos(pitch) + up * Math.sin(pitch)
  if (depth <= 1e-6) return { x: -9999, y: -9999, inFront: false }

  const f = (width * 0.5) / Math.tan((proj.hfovDeg * 0.5) * DEG2RAD)
  const rx = f * Math.cos(el) * Math.sin(az) / depth
  const ry = f * (forward * Math.sin(pitch) - up * Math.cos(pitch)) / depth

  if (proj.rollDeg !== 0) {
    const r = -proj.rollDeg * DEG2RAD
    const cosR = Math.cos(r)
    const sinR = Math.sin(r)
    return {
      x: width * 0.5 + rx * cosR - ry * sinR,
      y: height * 0.5 + rx * sinR + ry * cosR,
      inFront: true,
    }
  }

  return {
    x: width * 0.5 + rx,
    y: height * 0.5 + ry,
    inFront: true,
  }
}

/** Bound the azimuths of the four viewport corners after undoing roll and pitch. */
function azimuthExtent(proj: CameraProjection, width: number, height: number): number {
  const pitch = proj.pitchDeg * DEG2RAD
  const roll = proj.rollDeg * DEG2RAD
  const f = width / (2 * Math.tan(proj.hfovDeg * DEG2RAD / 2))
  const w = width / 2 + 12
  const h = height / 2 + 12
  const right = w * Math.abs(Math.cos(roll)) + h * Math.abs(Math.sin(roll))
  const up = h * Math.abs(Math.cos(roll)) + w * Math.abs(Math.sin(roll))
  const forward = f * Math.cos(pitch) - up * Math.abs(Math.sin(pitch))
  return forward <= 0 ? 180 : Math.atan2(right, forward) / DEG2RAD
}

/** Draw cover-cropped photo onto destination canvas without distortion */
function drawCoverImage(
  ctx: CanvasRenderingContext2D,
  source: HTMLCanvasElement | HTMLImageElement,
  dstW: number,
  dstH: number,
) {
  const srcW = source instanceof HTMLImageElement ? source.naturalWidth : source.width
  const srcH = source instanceof HTMLImageElement ? source.naturalHeight : source.height
  if (srcW === 0 || srcH === 0) return

  const srcRatio = srcW / srcH
  const dstRatio = dstW / dstH

  let sx = 0
  let sy = 0
  let sw = srcW
  let sh = srcH

  if (srcRatio > dstRatio) {
    sw = srcH * dstRatio
    sx = (srcW - sw) * 0.5
  } else {
    sh = srcW / dstRatio
    sy = (srcH - sh) * 0.5
  }

  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, dstW, dstH)
}

/** Paint refined alpine twilight/morning sky + synthetic mountain layers when camera isn't active */
function drawAlpineBackdrop(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  proj: CameraProjection,
  horizon: HorizonData | null,
  candidates: PeakCandidate[],
) {
  const horizonPt = projectToScreen(proj.headingDeg, 0, proj, width, height)
  const hY = Math.max(height * 0.25, Math.min(height * 0.82, horizonPt.y))

  // Alpine dawn/blue-hour sky gradient
  const skyGrad = ctx.createLinearGradient(0, 0, 0, height)
  skyGrad.addColorStop(0, '#0f2030')
  skyGrad.addColorStop(Math.max(0.15, (hY / height) * 0.62), '#264863')
  skyGrad.addColorStop(Math.max(0.25, Math.min(0.88, hY / height)), '#668fa3')
  skyGrad.addColorStop(Math.min(0.96, hY / height + 0.08), '#263944')
  skyGrad.addColorStop(1, '#10181f')
  ctx.fillStyle = skyGrad
  ctx.fillRect(0, 0, width, height)

  // Soft atmospheric mist glow right along the horizon
  const mist = ctx.createRadialGradient(
    width * 0.5,
    hY,
    height * 0.02,
    width * 0.5,
    hY,
    width * 0.75,
  )
  mist.addColorStop(0, 'rgba(218, 232, 238, 0.26)')
  mist.addColorStop(1, 'rgba(218, 232, 238, 0)')
  ctx.fillStyle = mist
  ctx.fillRect(0, 0, width, height)

  const extent = azimuthExtent(proj, width, height)
  // If real DEM horizon is available, paint filled layered alpine ranges back-to-front
  if (horizon) {
    // Indexed by band: 0 = nearest (1.5km, darkest), 5 = farthest (120km, lightest atmospheric mist)
    const fills = [
      'rgba(11, 20, 27, 0.97)', // band 0: 1.5km ultra-near foreground
      'rgba(17, 29, 39, 0.94)', // band 1: 3.8km near
      'rgba(24, 41, 54, 0.90)', // band 2: 9km near-mid
      'rgba(33, 53, 69, 0.85)', // band 3: 18km mid
      'rgba(44, 68, 86, 0.80)', // band 4: 45km mid-far
      'rgba(58, 85, 106, 0.74)', // band 5: 120km far alpine mist
    ]
    const samples = Math.max(Math.ceil(2 * extent / horizon.stepDeg), 90, Math.min(240, Math.round(width / 4)))
    for (let b = horizon.bandAngles.length - 1; b >= 0; b--) {
      const band = horizon.bandAngles[b]
      ctx.beginPath()
      let started = false
      for (let i = 0; i <= samples; i++) {
        const azOffset = (2 * i / samples - 1) * extent
        const az = normalizeDeg(proj.headingDeg + azOffset)
        const el = sampleHorizonBand(band, horizon.stepDeg, az)
        if (el <= -44) continue
        const pt = projectToScreen(az, el, proj, width, height)
        if (!pt.inFront) continue
        if (!started) {
          ctx.moveTo(pt.x, height + 2)
          ctx.lineTo(pt.x, pt.y)
          started = true
        } else {
          ctx.lineTo(pt.x, pt.y)
        }
      }
      if (started) {
        ctx.lineTo(width + 2, height + 2)
        ctx.closePath()
        ctx.fillStyle = fills[Math.min(b, fills.length - 1)]
        ctx.fill()
      }
    }
    return
  }

  // Graceful synthetic silhouette derived from real visible peak bearings/angles when DEM isn't loaded yet
  const layers = [
    { minDist: 25000, maxDist: 120000, fill: 'rgba(44, 67, 83, 0.72)', baseEl: -1.8 },
    { minDist: 8000, maxDist: 30000, fill: 'rgba(28, 45, 58, 0.84)', baseEl: -3.5 },
    { minDist: 0, maxDist: 10000, fill: 'rgba(17, 29, 38, 0.94)', baseEl: -5.5 },
  ]

  const steps = 110
  for (const layer of layers) {
    const layerPeaks = candidates.filter(
      (c) =>
        c.distanceM >= layer.minDist &&
        c.distanceM <= layer.maxDist &&
        Math.abs(angleDiffDeg(c.bearingDeg, proj.headingDeg)) < proj.hfovDeg * 0.85,
    )

    ctx.beginPath()
    ctx.moveTo(0, height + 2)
    for (let i = 0; i <= steps; i++) {
      const azOffset = (2 * i / steps - 1) * extent
      const az = normalizeDeg(proj.headingDeg + azOffset)
      // Gentle natural ridge baseline + Gaussian peaks at real summit positions
      let el =
        layer.baseEl +
        Math.sin(az * 0.17) * 0.45 +
        Math.cos(az * 0.41) * 0.25
      for (const c of layerPeaks) {
        const diff = Math.abs(angleDiffDeg(az, c.bearingDeg))
        if (diff < 12) {
          // Sharp triangular-Gaussian alpine ridge slope
          const ridgeSpread = Math.max(1.8, Math.min(6.0, 22000 / Math.max(2500, c.distanceM)))
          const contrib = c.elevAngleDeg - (diff / ridgeSpread) * 2.2
          if (contrib > el) el = contrib
        }
      }
      const pt = projectToScreen(az, el, proj, width, height)
      if (pt.inFront) ctx.lineTo(pt.x, pt.y)
    }
    ctx.lineTo(width, height + 2)
    ctx.closePath()
    ctx.fillStyle = layer.fill
    ctx.fill()
  }
}

/** Draw crisp multi-band terrain ridgeline contours with hidden-ridge occlusion */
function drawRidgelines(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  proj: CameraProjection,
  horizon: HorizonData | null,
  style: DisplayOptions['style'],
  scale: number,
) {
  if (!horizon) return

  const extent = azimuthExtent(proj, width, height)
  const samples = Math.max(Math.ceil(2 * extent / horizon.stepDeg), 96, Math.min(260, Math.round(width / 3.5)))
  const bandCount = horizon.bandAngles.length

  // Indexed by band: 0 = nearest (crispest), 5 = farthest (softest atmospheric line)
  const capsuleStrokes = [
    { color: 'rgba(10, 15, 20, 0.84)', halo: 'rgba(255, 255, 255, 0.56)', w: 1.6 },
    { color: 'rgba(11, 17, 23, 0.74)', halo: 'rgba(255, 255, 255, 0.48)', w: 1.45 },
    { color: 'rgba(12, 18, 24, 0.64)', halo: 'rgba(255, 255, 255, 0.41)', w: 1.3 },
    { color: 'rgba(12, 18, 24, 0.54)', halo: 'rgba(255, 255, 255, 0.34)', w: 1.15 },
    { color: 'rgba(12, 18, 24, 0.44)', halo: 'rgba(255, 255, 255, 0.27)', w: 1.05 },
    { color: 'rgba(12, 18, 24, 0.34)', halo: 'rgba(255, 255, 255, 0.21)', w: 0.95 },
  ]

  const editorialStrokes = [
    { color: 'rgba(244, 247, 249, 0.72)', w: 1.4 },
    { color: 'rgba(244, 247, 249, 0.60)', w: 1.28 },
    { color: 'rgba(244, 247, 249, 0.49)', w: 1.16 },
    { color: 'rgba(244, 247, 249, 0.39)', w: 1.05 },
    { color: 'rgba(244, 247, 249, 0.30)', w: 0.96 },
    { color: 'rgba(244, 247, 249, 0.22)', w: 0.88 },
  ]

  // Pre-sample azimuths & elevations once so we can cull background ridgelines hidden behind nearer ridges
  const azList = new Float32Array(samples + 1)
  const sampled: Float32Array[] = Array.from({ length: bandCount }, () => new Float32Array(samples + 1))

  for (let i = 0; i <= samples; i++) {
    const azOffset = (2 * i / samples - 1) * extent
    const az = normalizeDeg(proj.headingDeg + azOffset)
    azList[i] = az
    for (let b = 0; b < bandCount; b++) {
      sampled[b][i] = sampleHorizonBand(horizon.bandAngles[b], horizon.stepDeg, az)
    }
  }

  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'

  // Track highest elevation angle of nearer bands already closer than current band
  const frontMask = new Float32Array(samples + 1).fill(-45)

  for (let b = 0; b < bandCount; b++) {
    const bandVals = sampled[b]
    ctx.beginPath()
    let penDown = false

    for (let i = 0; i <= samples; i++) {
      const el = bandVals[i]
      // Skip hidden segments behind a closer mountain ridge (prevents tangled criss-crossing wires)
      if (el <= -44 || el < frontMask[i] - 0.04) {
        penDown = false
        continue
      }
      const pt = projectToScreen(azList[i], el, proj, width, height)
      if (!pt.inFront) {
        penDown = false
        continue
      }
      if (!penDown) {
        ctx.moveTo(pt.x, pt.y)
        penDown = true
      } else {
        ctx.lineTo(pt.x, pt.y)
      }
    }

    if (style === 'capsule') {
      const spec = capsuleStrokes[Math.min(b, capsuleStrokes.length - 1)]
      ctx.strokeStyle = spec.halo
      ctx.lineWidth = (spec.w + 1.4) * scale
      ctx.stroke()

      ctx.strokeStyle = spec.color
      ctx.lineWidth = spec.w * scale
      ctx.stroke()
    } else {
      const spec = editorialStrokes[Math.min(b, editorialStrokes.length - 1)]
      ctx.strokeStyle = spec.color
      ctx.lineWidth = spec.w * scale
      ctx.stroke()
    }

    // Update front occlusion mask for farther bands
    for (let i = 0; i <= samples; i++) {
      if (bandVals[i] > frontMask[i]) {
        frontMask[i] = bandVals[i]
      }
    }
  }
}

/** Draw PeakVisor-inspired 45° diagonal rounded capsule label */
function drawCapsuleLabels(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  visible: Array<{ candidate: PeakCandidate; x: number; y: number }>,
  options: DisplayOptions,
  scale: number,
  hudRects: Rect[],
): PlacedLabel[] {
  const placed: PlacedLabel[] = []
  const occupied: RotatedBox[] = []
  const occupiedHoriz: Rect[] = []
  const stems: StemSeg[] = []

  const fontSize = Math.round(12.5 * scale)
  const eleFontSize = Math.round(11 * scale)
  const pillH = Math.round(23 * scale)
  const padX = Math.round(9 * scale)
  const angleRad = -Math.PI / 4 // -45° iconic PeakVisor tilt
  const cos45 = COS45

  const topSafe = Math.round(28 * scale)
  const bottomSafe = height - Math.round((options.showCaptionBar ? 74 : 28) * scale)
  const tiers = [22, 48, 78, 112, 148, 186].map((t) => Math.round(t * scale))

  for (const item of visible) {
    const { candidate, x, y } = item
    const { peak, distanceM, occluded } = candidate

    // Measure pill width accurately
    ctx.font = `600 ${fontSize}px "Noto Sans TC", sans-serif`
    const nameW = ctx.measureText(peak.n).width

    let rightText = ''
    if (options.showElevation && options.showDistance) {
      rightText = `${formatElevation(peak.e)} · ${formatDistance(distanceM)}`
    } else if (options.showElevation) {
      rightText = formatElevation(peak.e)
    } else if (options.showDistance) {
      rightText = formatDistance(distanceM)
    }

    ctx.font = `600 ${eleFontSize}px "JetBrains Mono", monospace`
    const rightW = rightText ? ctx.measureText(rightText).width + padX * 1.45 : 0
    const leftW = nameW + padX * 1.65 + (peak.t === 'b' ? 8 * scale : 0)
    const totalW = leftW + rightW

    // Exact screen AABB of -45° rotated pill anchored at (x, topY)
    const halfH = pillH * 0.5
    const projW = (totalW + pillH) * cos45
    const projH = (totalW + pillH) * cos45

    let chosenTopY: number | null = null
    let chosenBox: RotatedBox | null = null
    let horizPlacement: { pillX: number; pillCy: number; rect: Rect; side: 'right' | 'left' } | null = null

    // Use the opposite end of the same -45° pill for shallow sky and for
    // long landmark names at the right edge of narrow portrait photos.
    const below = y - tiers[0] - (totalW + halfH) * cos45 < topSafe ||
      (peak.landmark && x + (totalW + halfH) * cos45 > width - 8 * scale)
    const positions = below && ((distanceM > 3800 && !peak.landmark) || occluded) ? [] : tiers
    const direction = below ? 1 : -1
    const shift = below ? totalW * cos45 : 0
    for (const tier of positions) {
      const topY = y + direction * tier
      const aabb: Rect = {
        x: x - shift - halfH * cos45,
        y: topY + shift - totalW * cos45 - halfH * cos45,
        w: projW,
        h: projH,
      }
      if (aabb.y < topSafe || aabb.x + aabb.w > width - 8 * scale || aabb.x < 6 * scale) continue
      if (y < 0 || y > bottomSafe || aabb.y + aabb.h > bottomSafe) continue

      const u0 = (x - topY) * cos45 - (below ? totalW : 0)
      const v0 = (x + topY) * cos45
      const rBox: RotatedBox = {
        uMin: u0,
        uMax: u0 + totalW,
        vMin: v0 - halfH,
        vMax: v0 + halfH,
        aabb,
      }
      const stem: StemSeg = { x, yTop: Math.min(y, topY), yBot: Math.max(y, topY) }

      const hitsLabel =
        occupied.some((r) => rotatedOverlap(r, rBox, 10 * scale)) ||
        occupiedHoriz.some((hr) => rectHitsRotated(hr, rBox, 8 * scale))
      const hitsHud = hudRects.some((hr) => rectHitsRotated(hr, rBox, 5 * scale))
      const hitsExistingStem = stems.some((s) => stemHitsRotated(s, rBox, 5 * scale))
      const stemHitsLabel =
        occupied.some((r) => stemHitsRotated(stem, r, 4.5 * scale)) ||
        occupiedHoriz.some((hr) =>
          rectsOverlap(
            hr,
            { x: stem.x - 4 * scale, y: stem.yTop, w: 8 * scale, h: stem.yBot - stem.yTop },
            4 * scale,
          ),
        )
      if (!hitsLabel && !hitsHud && !hitsExistingStem && !stemHitsLabel) {
        chosenTopY = topY
        chosenBox = rBox
        break
      }
    }

    // Edge fallback when neither end of the diagonal capsule fits.
    if (chosenTopY === null && below && y >= 10 * scale && y <= bottomSafe) {
      const gap = Math.round(16 * scale)
      const cy = Math.max(Math.round(12 * scale) + halfH, Math.min(bottomSafe - halfH, y))
      const sideAttempts: Array<{ side: 'right' | 'left'; pillX: number }> = [
        { side: 'right', pillX: x + gap },
        { side: 'left', pillX: x - gap - totalW },
      ]
      for (const attempt of sideAttempts) {
        const hRect: Rect = {
          x: attempt.pillX,
          y: cy - halfH,
          w: totalW,
          h: pillH,
        }
        if (hRect.x < 8 * scale || hRect.x + hRect.w > width - 8 * scale) continue
        if (hRect.y < 10 * scale || hRect.y + hRect.h > bottomSafe) continue
        const hitsLabel =
          occupiedHoriz.some((r) => rectsOverlap(r, hRect, 8 * scale)) ||
          occupied.some((r) => rectHitsRotated(hRect, r, 8 * scale))
        const hitsHud = hudRects.some((hr) => rectsOverlap(hr, hRect, 5 * scale))
        const hitsStem = stems.some((s) =>
          rectsOverlap(
            { x: s.x - 4 * scale, y: s.yTop, w: 8 * scale, h: s.yBot - s.yTop },
            hRect,
            4 * scale,
          ),
        )
        if (!hitsLabel && !hitsHud && !hitsStem) {
          horizPlacement = { pillX: attempt.pillX, pillCy: cy, rect: hRect, side: attempt.side }
          break
        }
      }
    }

    if (chosenTopY === null && !horizPlacement) {
      // Quiet summit dot for peaks that couldn't claim clean whitespace
      ctx.beginPath()
      ctx.arc(x, y, 2.2 * scale, 0, Math.PI * 2)
      ctx.fillStyle = occluded ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.52)'
      ctx.fill()
      continue
    }

    if (chosenBox && chosenTopY !== null) {
      occupied.push(chosenBox)
      stems.push({ x, yTop: Math.min(y, chosenTopY), yBot: Math.max(y, chosenTopY) })
      placed.push({
        candidate,
        anchorX: x,
        anchorY: y,
        hitX: chosenBox.aabb.x,
        hitY: chosenBox.aabb.y,
        hitW: chosenBox.aabb.w,
        hitH: chosenBox.aabb.h,
      })
    } else if (horizPlacement) {
      occupiedHoriz.push(horizPlacement.rect)
      placed.push({
        candidate,
        anchorX: x,
        anchorY: y,
        hitX: horizPlacement.rect.x,
        hitY: horizPlacement.rect.y,
        hitW: horizPlacement.rect.w,
        hitH: horizPlacement.rect.h,
      })
    }

    const alpha = occluded ? 0.54 : 1.0
    ctx.save()
    ctx.globalAlpha = alpha

    if (horizPlacement) {
      // Horizontal leader line from summit pin to side capsule
      const endX =
        horizPlacement.side === 'right'
          ? horizPlacement.pillX + 2 * scale
          : horizPlacement.pillX + totalW - 2 * scale
      const startX = horizPlacement.side === 'right' ? x + 4 * scale : x - 4 * scale
      ctx.beginPath()
      ctx.moveTo(startX, y)
      ctx.lineTo(endX, horizPlacement.pillCy)
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.38)'
      ctx.lineWidth = 2.2 * scale
      ctx.stroke()

      ctx.beginPath()
      ctx.moveTo(startX, y)
      ctx.lineTo(endX, horizPlacement.pillCy)
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)'
      ctx.lineWidth = 1.05 * scale
      ctx.stroke()
    } else if (chosenTopY !== null) {
      // Vertical leader line from summit to pill base
      ctx.beginPath()
      ctx.moveTo(x, y + direction * 4 * scale)
      ctx.lineTo(x, chosenTopY - direction * 2 * scale)
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.38)'
      ctx.lineWidth = 2.2 * scale
      ctx.stroke()

      ctx.beginPath()
      ctx.moveTo(x, y + direction * 4 * scale)
      ctx.lineTo(x, chosenTopY - direction * 2 * scale)
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)'
      ctx.lineWidth = 1.05 * scale
      ctx.stroke()
    }

    // Summit anchor pin
    const accentColor =
      peak.t === 'b' ? '#d4a853' : peak.t === 'x' ? '#34b88d' : '#1bb0c2'
    ctx.beginPath()
    ctx.arc(x, y, 3.2 * scale, 0, Math.PI * 2)
    ctx.fillStyle = accentColor
    ctx.fill()
    ctx.lineWidth = 1.3 * scale
    ctx.strokeStyle = '#ffffff'
    ctx.stroke()

    // Position capsule pill (either horizontal side fallback or -45° diagonal)
    if (horizPlacement) {
      ctx.translate(horizPlacement.pillX, horizPlacement.pillCy)
    } else if (chosenTopY !== null) {
      ctx.translate(x - shift, chosenTopY + shift)
      ctx.rotate(angleRad)
    }

    // Subtle elevation shadow
    ctx.save()
    ctx.shadowColor = 'rgba(0, 0, 0, 0.32)'
    ctx.shadowBlur = 8 * scale
    ctx.shadowOffsetY = 2.5 * scale
    roundRectPath(ctx, 0, -pillH * 0.5, totalW, pillH, pillH * 0.5)
    ctx.fillStyle = 'rgba(250, 252, 253, 0.95)'
    ctx.fill()
    ctx.restore()

    // Clip inside capsule to draw clean split color right segment
    ctx.save()
    roundRectPath(ctx, 0, -pillH * 0.5, totalW, pillH, pillH * 0.5)
    ctx.clip()

    if (rightW > 0) {
      ctx.fillStyle = accentColor
      ctx.fillRect(leftW, -pillH * 0.5, rightW + 2, pillH)
    }

    // Optional gold dot marker for 百岳
    let textX = padX * 0.95
    if (peak.t === 'b') {
      ctx.beginPath()
      ctx.arc(textX + 2.5 * scale, 0, 2.7 * scale, 0, Math.PI * 2)
      ctx.fillStyle = '#c8922d'
      ctx.fill()
      textX += 8.5 * scale
    }

    // Peak Name (dark slate)
    ctx.font = `600 ${fontSize}px "Noto Sans TC", sans-serif`
    ctx.fillStyle = '#101920'
    ctx.textBaseline = 'middle'
    ctx.textAlign = 'left'
    ctx.fillText(peak.n, textX, 0.5 * scale)

    // Elevation / distance text (crisp white on teal/gold pill)
    if (rightText) {
      ctx.font = `600 ${eleFontSize}px "JetBrains Mono", monospace`
      ctx.fillStyle = '#ffffff'
      ctx.textAlign = 'center'
      ctx.fillText(rightText, leftW + rightW * 0.5, 0.5 * scale)
    }

    ctx.restore()
    ctx.restore()
  }

  return placed
}

/** Draw Minimalist Japanese-Taiwanese Alpine Editorial Poster style */
function drawEditorialLabels(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  visible: Array<{ candidate: PeakCandidate; x: number; y: number }>,
  options: DisplayOptions,
  scale: number,
  hudRects: Rect[],
  photo: RenderSceneParams['photoSource'],
): PlacedLabel[] {
  const luminance = photo ? photoLuminance(photo) : null
  const placed: PlacedLabel[] = []
  const occupied: Rect[] = []
  const stems: Rect[] = []

  // Keep poster layout proportional across the phone preview and PNG.
  // Integer rounding at phone resolution can move a label across the skyline.
  if (photo) scale = Math.max(Math.min(width, height) / 335, Math.max(width, height) / 670)
  const nameSize = 14 * scale
  const metaSize = 10 * scale
  const topSafe = 28 * scale
  const bottomSafe = height - (options.showCaptionBar ? 74 : 28) * scale
  const tiers = [24, 56, 94, 136, 178].map(t => t * scale)
  const above = tiers.map(t => -t)
  const bothSides = [...above, ...tiers]

  for (const item of visible) {
    const { candidate, x, y } = item
    const { peak, distanceM, occluded } = candidate

    const displayName = peak.n
    ctx.font = `600 ${nameSize}px "Noto Serif TC", Georgia, serif`
    const nameW = ctx.measureText(displayName).width + (peak.t === 'b' ? 12 * scale : 0)

    const metaParts: string[] = []
    if (options.showElevation) metaParts.push(formatElevation(peak.e))
    if (options.showDistance) metaParts.push(formatDistance(distanceM))
    const metaText = metaParts.join(' · ')

    ctx.font = `500 ${metaSize}px "JetBrains Mono", monospace`
    const metaW = metaText ? ctx.measureText(metaText).width : 0

    const boxW = Math.max(nameW, metaW) + 12 * scale
    const boxH = metaText ? nameSize + metaSize + 10 * scale : nameSize + 8 * scale

    let chosenTopY: number | null = null
    let chosenRect: Rect | null = null

    // On a crowded skyline, stagger featured labels above and below. Keep
    // the pin and hairline on the summit when fitting the text near a crop.
    const landmark = peak.landmark && !occluded && x >= 0 && x <= width
    const shallow = y - tiers[0] - boxH - 4 * scale < topSafe
    const positions = landmark ? bothSides : !shallow ? above : distanceM <= 3800 && !occluded ? tiers : []
    const edge = 8 * scale + boxW / 2
    const textX = landmark ? Math.max(edge, Math.min(x, width - edge)) : x
    for (const offset of positions) {
      const topY = y + offset
      const box: Rect = {
        x: textX - boxW * 0.5,
        y: offset > 0 ? topY + 4 * scale : topY - boxH - 4 * scale,
        w: boxW,
        h: boxH,
      }
      const stemRect: Rect = {
        x: x - 4 * scale,
        y: Math.min(y, topY),
        w: 8 * scale,
        h: Math.abs(offset) + 5 * scale,
      }
      if (box.y < topSafe || box.x < 8 * scale || box.x + box.w > width - 8 * scale) continue
      if (y < 0 || y > bottomSafe || box.y + box.h > bottomSafe) continue
      const hitsLabel = occupied.some((r) => rectsOverlap(r, box, 8 * scale))
      const hitsHud = hudRects.some((hr) => rectsOverlap(hr, box, 4 * scale))
      const hitsExistingStem = stems.some((s) => rectsOverlap(s, box, 5 * scale))
      const stemHitsLabel = occupied.some((r) => rectsOverlap(r, stemRect, 4 * scale))
      if (!hitsLabel && !hitsHud && !hitsExistingStem && !stemHitsLabel) {
        chosenTopY = topY
        chosenRect = box
        break
      }
    }

    if (chosenTopY === null || !chosenRect) {
      ctx.beginPath()
      ctx.arc(x, y, 2 * scale, 0, Math.PI * 2)
      ctx.fillStyle = occluded ? 'rgba(255,255,255,0.2)' : 'rgba(255,255,255,0.45)'
      ctx.fill()
      continue
    }

    occupied.push(chosenRect)
    stems.push({
      x: x - 4 * scale,
      y: Math.min(y, chosenTopY),
      w: 8 * scale,
      h: Math.abs(y - chosenTopY) + 5 * scale,
    })
    placed.push({
      candidate,
      anchorX: x,
      anchorY: y,
      hitX: chosenRect.x,
      hitY: chosenRect.y,
      hitW: chosenRect.w,
      hitH: chosenRect.h,
    })

    const { dark, outline } = labelContrast(luminance, width, height, chosenRect)
    const ink = dark ? '#080e13' : '#fff'
    const halo = dark ? 'rgba(255,255,255,0.9)' : 'rgba(0,0,0,0.85)'
    const gold = dark ? '#845510' : '#ffdb88'
    ctx.save()
    ctx.globalAlpha = occluded ? 0.55 : 1

    // Gradient hairline from the summit towards the selected label.
    const direction = chosenTopY > y ? 1 : -1
    const lineGrad = ctx.createLinearGradient(x, y + direction * 5 * scale, x, chosenTopY)
    lineGrad.addColorStop(0, dark ? 'rgba(8,14,19,0.55)' : 'rgba(255,255,255,0.55)')
    lineGrad.addColorStop(1, ink)

    ctx.beginPath()
    ctx.moveTo(x, y + direction * 5 * scale)
    ctx.lineTo(x, chosenTopY)
    ctx.strokeStyle = dark ? 'rgba(255,255,255,0.55)' : 'rgba(0,0,0,0.42)'
    ctx.lineWidth = 2.0 * scale
    ctx.stroke()

    ctx.beginPath()
    ctx.moveTo(x, y + direction * 5 * scale)
    ctx.lineTo(x, chosenTopY)
    ctx.strokeStyle = lineGrad
    ctx.lineWidth = 0.95 * scale
    ctx.stroke()

    // Minimalist summit diamond marker
    const d = 3.2 * scale
    ctx.beginPath()
    ctx.moveTo(x, y - d)
    ctx.lineTo(x + d, y)
    ctx.lineTo(x, y + d)
    ctx.lineTo(x - d, y)
    ctx.closePath()
    ctx.lineWidth = 1.6 * scale
    ctx.strokeStyle = halo
    ctx.stroke()
    ctx.fillStyle = peak.t === 'b' ? gold : ink
    ctx.fill()

    // Typography with refined shadow (no heavy opaque box!)
    ctx.lineJoin = 'round'
    ctx.lineWidth = 2.4 * scale
    ctx.strokeStyle = halo
    ctx.shadowColor = halo
    ctx.shadowBlur = 3 * scale

    const textBottom = chosenRect.y + chosenRect.h
    const nameY = textBottom - (metaText ? metaSize + 4 * scale : 2 * scale)
    ctx.font = `600 ${nameSize}px "Noto Serif TC", Georgia, serif`
    ctx.fillStyle = ink
    ctx.textAlign = 'center'
    ctx.textBaseline = 'bottom'
    if (outline) ctx.strokeText(displayName, textX, nameY)
    ctx.fillText(displayName, textX, nameY)

    // Tiny gold diamond beside Baiyue peaks
    if (peak.t === 'b') {
      const tw = ctx.measureText(displayName).width
      const gx = textX - tw * 0.5 - 7 * scale
      const gy = nameY - nameSize * 0.45
      ctx.beginPath()
      ctx.arc(gx, gy, 2.3 * scale, 0, Math.PI * 2)
      ctx.fillStyle = gold
      ctx.fill()
    }

    if (metaText) {
      ctx.font = `500 ${metaSize}px "JetBrains Mono", monospace`
      ctx.fillStyle = ink
      ctx.textAlign = 'center'
      ctx.textBaseline = 'bottom'
      if (outline) ctx.strokeText(metaText, textX, textBottom)
      ctx.fillText(metaText, textX, textBottom)
    }

    ctx.restore()
  }

  return placed
}

/** Keep the caption consistent with the camera height used for projection. */
export function captionLocation(viewpoint?: Viewpoint, eyeEle?: number) {
  if (!viewpoint) return ''
  const { id, ele, name, isLiveGps } = viewpoint
  // Some EXIF readings put the camera hundreds of metres below the terrain.
  // Label the estimate explicitly. Never overwrite a manual height.
  if (eyeEle !== undefined && (isLiveGps || (id === 'photo-exif' && eyeEle > ele + 100))) {
    return `${name} 約${formatElevation(eyeEle)}`
  }
  return isLiveGps && ele === 0 ? name : `${name} ${formatElevation(ele)}`
}

/** Draw clean minimal editorial footer watermark (ONLY when showCaptionBar is true; zero HUD clutter) */
function drawEditorialCaptionBar(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  proj: CameraProjection,
  viewpoint: Viewpoint | undefined,
  scale: number,
  dateLabel?: string,
  fallbackEleM?: number,
) {
  const padX = Math.round(18 * scale)
  const brand = '望山'
  const locOnly = captionLocation(viewpoint, fallbackEleM)
  const now = new Date()
  const dateStr =
    dateLabel ??
    `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, '0')}.${String(now.getDate()).padStart(2, '0')}`
  const az = Math.round(normalizeDeg(proj.headingDeg))
  const azStr = `${cardinalEn(az)} ${az}°`

  const brandFont = `600 ${Math.round(14 * scale)}px "Noto Serif TC", Georgia, serif`
  const locFont = `400 ${Math.round(11 * scale)}px "Noto Sans TC", sans-serif`
  const metaFont = `500 ${Math.round(10.5 * scale)}px "JetBrains Mono", monospace`

  ctx.font = brandFont
  const brandW = ctx.measureText(brand).width
  ctx.font = locFont
  const singleLineLoc = locOnly ? `  ·  ${locOnly}` : ''
  const locW = singleLineLoc ? ctx.measureText(singleLineLoc).width : 0
  ctx.font = metaFont
  const singleLineRight = `${azStr}  ·  ${dateStr}`
  const rightW = ctx.measureText(singleLineRight).width

  const fitsSingleLine = brandW + locW + rightW + padX * 2 + 18 * scale <= width
  const barH = Math.round((fitsSingleLine ? 62 : 76) * scale)

  // Subtle legibility vignette at bottom edge
  const grad = ctx.createLinearGradient(0, height - barH * 1.45, 0, height)
  grad.addColorStop(0, 'rgba(8, 12, 16, 0)')
  grad.addColorStop(1, 'rgba(8, 12, 16, 0.66)')
  ctx.fillStyle = grad
  ctx.fillRect(0, height - barH * 1.45, width, barH * 1.45)

  const ruleY = height - Math.round((fitsSingleLine ? 42 : 56) * scale)

  // Delicate top hairline
  ctx.beginPath()
  ctx.moveTo(padX, ruleY)
  ctx.lineTo(width - padX, ruleY)
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)'
  ctx.lineWidth = Math.max(1, 0.8 * scale)
  ctx.stroke()

  ctx.save()
  ctx.shadowColor = 'rgba(0, 0, 0, 0.45)'
  ctx.shadowBlur = 6 * scale
  ctx.textBaseline = 'alphabetic'

  if (fitsSingleLine) {
    const y = height - Math.round(20 * scale)
    ctx.textAlign = 'left'
    ctx.font = brandFont
    ctx.fillStyle = 'rgba(248, 250, 252, 0.94)'
    ctx.fillText(brand, padX, y)

    if (singleLineLoc) {
      ctx.font = locFont
      ctx.fillStyle = 'rgba(244, 246, 247, 0.78)'
      ctx.fillText(singleLineLoc, padX + brandW, y)
    }

    ctx.textAlign = 'right'
    ctx.font = metaFont
    ctx.fillStyle = 'rgba(244, 246, 247, 0.74)'
    ctx.fillText(singleLineRight, width - padX, y)
  } else {
    // Clean 2-line alpine editorial layout for narrow portrait (9:16 / 4:5)
    const row1Y = height - Math.round(33 * scale)
    const row2Y = height - Math.round(15 * scale)

    ctx.textAlign = 'left'
    ctx.font = brandFont
    ctx.fillStyle = 'rgba(248, 250, 252, 0.95)'
    ctx.fillText(brand, padX, row1Y)

    ctx.textAlign = 'right'
    ctx.font = metaFont
    ctx.fillStyle = 'rgba(244, 246, 247, 0.78)'
    ctx.fillText(dateStr, width - padX, row1Y)

    const azWidth = ctx.measureText(azStr).width
    if (locOnly && viewpoint) {
      ctx.textAlign = 'left'
      ctx.font = locFont
      ctx.fillStyle = 'rgba(244, 246, 247, 0.74)'
      // Long international names can run into the bearing. Preserve the
      // altitude and truncate at a Unicode code point, even for emoji.
      const room = width - 2 * padX - azWidth - 10 * scale
      let label = locOnly
      if (ctx.measureText(label).width > room) {
        const name = Array.from(viewpoint.name)
        const suffix = '…' + locOnly.slice(viewpoint.name.length)
        let lo = 0, hi = name.length
        while (lo < hi) {
          const mid = Math.ceil((lo + hi) / 2)
          if (ctx.measureText(name.slice(0, mid).join('') + suffix).width <= room) lo = mid
          else hi = mid - 1
        }
        label = name.slice(0, lo).join('') + suffix
      }
      if (room > 0) ctx.fillText(label, padX, row2Y, room)
    }

    ctx.textAlign = 'right'
    ctx.font = metaFont
    ctx.fillStyle = 'rgba(244, 246, 247, 0.68)'
    ctx.fillText(azStr, width - padX, row2Y)
  }

  ctx.restore()
}

/**
 * Unified high-performance 2D Canvas renderer for BOTH Live AR View and High-DPI IG Export.
 * Returns placed label hit-boxes so Freeze Studio supports tap-to-hide individual peaks.
 */
export function renderPeakScene(params: RenderSceneParams): PlacedLabel[] {
  const {
    ctx,
    width,
    height,
    projection,
    candidates,
    horizon,
    options,
    hiddenPeakIds,
    paintBackdrop,
    photoSource,
    viewpoint,
    dateLabel,
    avoidLiveHud,
  } = params

  const minScale = photoSource ? 0.67 : 0.88
  const scale = params.uiScale ?? Math.max(minScale, Math.min(1.22, Math.min(width, height) / 480))

  ctx.clearRect(0, 0, width, height)

  if (photoSource) {
    drawCoverImage(ctx, photoSource, width, height)
  } else if (paintBackdrop) {
    drawAlpineBackdrop(ctx, width, height, projection, horizon, candidates)
  }

  if (options.showRidgeline) {
    drawRidgelines(ctx, width, height, projection, horizon, options.style, scale)
  }

  // Filter visible candidates inside current horizontal FOV (fast linear scan; already priority-sorted!)
  const halfFov = azimuthExtent(projection, width, height)
  const visible: Array<{ candidate: PeakCandidate; x: number; y: number }> = []
  const maxVisibleCheck = 75

  for (let i = 0; i < candidates.length && visible.length < maxVisibleCheck; i++) {
    const c = candidates[i]
    if (options.baiyueOnly && c.peak.t !== 'b') continue
    if (!options.showOccluded && c.occluded) continue
    if (hiddenPeakIds?.has(c.peak.id)) continue

    const dAz = angleDiffDeg(c.bearingDeg, projection.headingDeg)
    if (Math.abs(dAz) > halfFov) continue

    const pt = projectToScreen(c.bearingDeg, c.elevAngleDeg, projection, width, height)
    if (!pt.inFront) continue
    // A side label may fit even when its summit is outside the selected crop.
    if (pt.x < 0 || pt.x > width || pt.y < 0 || pt.y > height) continue

    visible.push({ candidate: c, x: pt.x, y: pt.y })
  }

  const hudRects: Rect[] = []
  if (avoidLiveHud) {
    // Top bar (left brand/viewpoint pill & right power/settings buttons)
    hudRects.push({ x: 0, y: 0, w: Math.min(220, width * 0.45), h: 52 })
    hudRects.push({ x: width - 104, y: 0, w: 104, h: 52 })
    // Top-center simulation banner (only shown when camera isn't active)
    if (paintBackdrop) {
      const bannerW = Math.min(316, width * 0.72)
      hudRects.push({ x: (width - bannerW) * 0.5, y: 48, w: bannerW, h: 40 })
    }
    // Bottom-center compass + style pills + shutter dock
    const dockW = Math.min(300, width * 0.74)
    const dockH = Math.min(182, height * 0.3)
    hudRects.push({ x: (width - dockW) * 0.5, y: height - dockH, w: dockW, h: dockH })
  }

  const placed =
    options.style === 'capsule'
      ? drawCapsuleLabels(ctx, width, height, visible, options, scale, hudRects)
      : drawEditorialLabels(ctx, width, height, visible, options, scale, hudRects, photoSource)

  if (options.showCaptionBar) {
    drawEditorialCaptionBar(
      ctx,
      width,
      height,
      projection,
      viewpoint,
      scale,
      dateLabel,
      horizon?.eyeEle,
    )
  }

  return placed
}
