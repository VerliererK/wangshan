import {
  angleDiffDeg,
  cardinalEn,
  formatDistance,
  formatElevation,
  normalizeDeg,
  sampleHorizonBand,
} from './geo'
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
  /** Scale factor for typography/strokes (defaults to height-adaptive scaling) */
  uiScale?: number
}

interface Rect {
  x: number
  y: number
  w: number
  h: number
}

function rectsOverlap(a: Rect, b: Rect, pad = 4): boolean {
  return !(
    a.x + a.w + pad < b.x ||
    b.x + b.w + pad < a.x ||
    a.y + a.h + pad < b.y ||
    b.y + b.h + pad < a.y
  )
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

/** Project world (bearing, elevAngle) onto 2D canvas coordinates */
export function projectToScreen(
  bearingDeg: number,
  elevDeg: number,
  proj: CameraProjection,
  width: number,
  height: number,
): { x: number; y: number; inFront: boolean } {
  const dAz = angleDiffDeg(bearingDeg, proj.headingDeg)
  const dEl = elevDeg - proj.pitchDeg

  if (Math.abs(dAz) > 85) {
    return { x: -9999, y: -9999, inFront: false }
  }

  const f = (width * 0.5) / Math.tan((proj.hfovDeg * 0.5) * DEG2RAD)
  const rx = Math.tan(dAz * DEG2RAD) * f
  const ry = -Math.tan(dEl * DEG2RAD) * f

  // Apply gentle horizon roll compensation if non-zero
  if (Math.abs(proj.rollDeg) > 0.25) {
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

  // If real DEM horizon is available, paint filled layered alpine ranges back-to-front
  if (horizon) {
    // Indexed by band: 0 = nearest (3.5km, darkest), 3 = farthest (120km, lightest atmospheric mist)
    const fills = [
      'rgba(14, 24, 32, 0.96)', // band 0: 3.5km foreground
      'rgba(22, 37, 49, 0.92)', // band 1: 14km mid-near
      'rgba(34, 54, 69, 0.86)', // band 2: 45km mid-far
      'rgba(52, 77, 96, 0.78)', // band 3: 120km far alpine mist
    ]
    const samples = Math.max(90, Math.min(240, Math.round(width / 4)))
    for (let b = horizon.bandAngles.length - 1; b >= 0; b--) {
      const band = horizon.bandAngles[b]
      ctx.beginPath()
      let started = false
      for (let i = 0; i <= samples; i++) {
        const px = (i / samples) * width
        const azOffset =
          Math.atan(((px - width * 0.5) / ((width * 0.5) / Math.tan((proj.hfovDeg * 0.5) * DEG2RAD)))) /
          DEG2RAD
        const az = normalizeDeg(proj.headingDeg + azOffset)
        const el = sampleHorizonBand(band, horizon.stepDeg, az)
        if (el <= -44) continue
        const pt = projectToScreen(az, el, proj, width, height)
        if (!started) {
          ctx.moveTo(px, height + 2)
          ctx.lineTo(pt.x, pt.y)
          started = true
        } else {
          ctx.lineTo(pt.x, pt.y)
        }
      }
      if (started) {
        ctx.lineTo(width + 2, height + 2)
        ctx.closePath()
        ctx.fillStyle = fills[b]
        ctx.fill()
      }
    }
    return
  }

  // Graceful synthetic silhouette derived from real visible peak bearings/angles when DEM isn't loaded yet
  const f = (width * 0.5) / Math.tan((proj.hfovDeg * 0.5) * DEG2RAD)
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
      const px = (i / steps) * width
      const azOffset = Math.atan((px - width * 0.5) / f) / DEG2RAD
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
      ctx.lineTo(px, pt.y)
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

  const f = (width * 0.5) / Math.tan((proj.hfovDeg * 0.5) * DEG2RAD)
  const samples = Math.max(96, Math.min(260, Math.round(width / 3.5)))
  const bandCount = horizon.bandAngles.length

  // Indexed by band: 0 = nearest (crispest), 3 = farthest (softest atmospheric line)
  const capsuleStrokes = [
    { color: 'rgba(10, 15, 20, 0.80)', halo: 'rgba(255, 255, 255, 0.52)', w: 1.55 },
    { color: 'rgba(12, 18, 24, 0.68)', halo: 'rgba(255, 255, 255, 0.44)', w: 1.35 },
    { color: 'rgba(12, 18, 24, 0.54)', halo: 'rgba(255, 255, 255, 0.34)', w: 1.15 },
    { color: 'rgba(12, 18, 24, 0.38)', halo: 'rgba(255, 255, 255, 0.24)', w: 1.0 },
  ]

  const editorialStrokes = [
    { color: 'rgba(244, 247, 249, 0.68)', w: 1.35 },
    { color: 'rgba(244, 247, 249, 0.52)', w: 1.2 },
    { color: 'rgba(244, 247, 249, 0.38)', w: 1.05 },
    { color: 'rgba(244, 247, 249, 0.24)', w: 0.9 },
  ]

  // Pre-sample azimuths & elevations once so we can cull background ridgelines hidden behind nearer ridges
  const azList = new Float32Array(samples + 1)
  const sampled: Float32Array[] = Array.from({ length: bandCount }, () => new Float32Array(samples + 1))

  for (let i = 0; i <= samples; i++) {
    const px = (i / samples) * width
    const azOffset = Math.atan((px - width * 0.5) / f) / DEG2RAD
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
      if (!penDown) {
        ctx.moveTo(pt.x, pt.y)
        penDown = true
      } else {
        ctx.lineTo(pt.x, pt.y)
      }
    }

    if (style === 'capsule') {
      const spec = capsuleStrokes[b]
      ctx.strokeStyle = spec.halo
      ctx.lineWidth = (spec.w + 1.4) * scale
      ctx.stroke()

      ctx.strokeStyle = spec.color
      ctx.lineWidth = spec.w * scale
      ctx.stroke()
    } else {
      const spec = editorialStrokes[b]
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
): PlacedLabel[] {
  const placed: PlacedLabel[] = []
  const occupied: Rect[] = []
  const stems: Rect[] = []

  const fontSize = Math.round(12.5 * scale)
  const eleFontSize = Math.round(11 * scale)
  const pillH = Math.round(23 * scale)
  const padX = Math.round(9 * scale)
  const angleRad = -Math.PI / 4 // -45° iconic PeakVisor tilt
  const cos45 = Math.SQRT1_2

  const topSafe = Math.round(54 * scale)
  const bottomSafe = height - Math.round((options.showCaptionBar ? 74 : 28) * scale)
  const tiers = [36, 70, 106, 142, 178].map((t) => Math.round(t * scale))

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

    // Bounding box of a -45° rotated pill anchored at bottom-left (x, leaderTopY)
    const projW = (totalW + pillH) * cos45
    const projH = (totalW + pillH) * cos45

    let chosenTopY: number | null = null
    let chosenRect: Rect | null = null

    for (const tier of tiers) {
      const topY = y - tier
      const box: Rect = {
        x: x - pillH * 0.35,
        y: topY - projH + pillH * 0.35,
        w: projW,
        h: projH,
      }
      const stemRect: Rect = {
        x: x - 4 * scale,
        y: topY,
        w: 8 * scale,
        h: Math.max(4, y - topY + 4 * scale),
      }
      if (box.y < topSafe || box.x + box.w > width - 8 * scale || box.x < 6 * scale) continue
      if (y > bottomSafe) continue
      const hitsLabel = occupied.some((r) => rectsOverlap(r, box, 6 * scale))
      const hitsExistingStem = stems.some((s) => rectsOverlap(s, box, 4 * scale))
      const stemHitsLabel = occupied.some((r) => rectsOverlap(r, stemRect, 3 * scale))
      if (!hitsLabel && !hitsExistingStem && !stemHitsLabel) {
        chosenTopY = topY
        chosenRect = box
        break
      }
    }

    if (chosenTopY === null || !chosenRect) {
      // Quiet summit dot for peaks that couldn't claim clean whitespace
      ctx.beginPath()
      ctx.arc(x, y, 2.2 * scale, 0, Math.PI * 2)
      ctx.fillStyle = occluded ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.52)'
      ctx.fill()
      continue
    }

    occupied.push(chosenRect)
    stems.push({
      x: x - 4 * scale,
      y: chosenTopY,
      w: 8 * scale,
      h: Math.max(4, y - chosenTopY + 5 * scale),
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

    const alpha = occluded ? 0.54 : 1.0
    ctx.save()
    ctx.globalAlpha = alpha

    // Vertical leader line from summit to pill base
    ctx.beginPath()
    ctx.moveTo(x, y - 4 * scale)
    ctx.lineTo(x, chosenTopY + 2 * scale)
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.38)'
    ctx.lineWidth = 2.2 * scale
    ctx.stroke()

    ctx.beginPath()
    ctx.moveTo(x, y - 4 * scale)
    ctx.lineTo(x, chosenTopY + 2 * scale)
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)'
    ctx.lineWidth = 1.05 * scale
    ctx.stroke()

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

    // Rotated diagonal capsule pill
    ctx.translate(x, chosenTopY)
    ctx.rotate(angleRad)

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
): PlacedLabel[] {
  const placed: PlacedLabel[] = []
  const occupied: Rect[] = []
  const stems: Rect[] = []

  const nameSize = Math.round(14 * scale)
  const metaSize = Math.round(10 * scale)
  const topSafe = Math.round(52 * scale)
  const bottomSafe = height - Math.round((options.showCaptionBar ? 74 : 28) * scale)
  const tiers = [42, 86, 130, 174, 218].map((t) => Math.round(t * scale))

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

    for (const tier of tiers) {
      const topY = y - tier
      const box: Rect = {
        x: x - boxW * 0.5,
        y: topY - boxH - 4 * scale,
        w: boxW,
        h: boxH,
      }
      const stemRect: Rect = {
        x: x - 4 * scale,
        y: topY,
        w: 8 * scale,
        h: Math.max(4, y - topY + 5 * scale),
      }
      if (box.y < topSafe || box.x < 8 * scale || box.x + box.w > width - 8 * scale) continue
      if (y > bottomSafe) continue
      const hitsLabel = occupied.some((r) => rectsOverlap(r, box, 8 * scale))
      const hitsExistingStem = stems.some((s) => rectsOverlap(s, box, 5 * scale))
      const stemHitsLabel = occupied.some((r) => rectsOverlap(r, stemRect, 4 * scale))
      if (!hitsLabel && !hitsExistingStem && !stemHitsLabel) {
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
      y: chosenTopY,
      w: 8 * scale,
      h: Math.max(4, y - chosenTopY + 5 * scale),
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

    ctx.save()
    ctx.globalAlpha = occluded ? 0.48 : 0.96

    // Gradient vertical hairline rising from summit
    const lineGrad = ctx.createLinearGradient(x, y - 5 * scale, x, chosenTopY)
    lineGrad.addColorStop(0, 'rgba(244, 246, 247, 0.25)')
    lineGrad.addColorStop(1, 'rgba(244, 246, 247, 0.88)')

    ctx.beginPath()
    ctx.moveTo(x, y - 5 * scale)
    ctx.lineTo(x, chosenTopY)
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.32)'
    ctx.lineWidth = 2.0 * scale
    ctx.stroke()

    ctx.beginPath()
    ctx.moveTo(x, y - 5 * scale)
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
    ctx.fillStyle = peak.t === 'b' ? '#e6c072' : '#f4f6f7'
    ctx.fill()

    // Typography with refined shadow (no heavy opaque box!)
    ctx.shadowColor = 'rgba(0, 0, 0, 0.62)'
    ctx.shadowBlur = 7 * scale
    ctx.shadowOffsetY = 1.5 * scale

    const nameY = metaText ? chosenTopY - metaSize - 8 * scale : chosenTopY - 6 * scale
    ctx.font = `600 ${nameSize}px "Noto Serif TC", Georgia, serif`
    ctx.fillStyle = '#f8fafb'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'bottom'
    ctx.fillText(displayName, x, nameY)

    // Tiny gold diamond beside Baiyue peaks
    if (peak.t === 'b') {
      const tw = ctx.measureText(displayName).width
      const gx = x - tw * 0.5 - 7 * scale
      const gy = nameY - nameSize * 0.45
      ctx.beginPath()
      ctx.arc(gx, gy, 2.3 * scale, 0, Math.PI * 2)
      ctx.fillStyle = '#e6c072'
      ctx.fill()
    }

    if (metaText) {
      ctx.font = `500 ${metaSize}px "JetBrains Mono", monospace`
      ctx.fillStyle = 'rgba(235, 242, 246, 0.84)'
      ctx.textAlign = 'center'
      ctx.textBaseline = 'bottom'
      ctx.fillText(metaText, x, chosenTopY - 4 * scale)
    }

    ctx.restore()
  }

  return placed
}

/** Draw clean minimal editorial footer watermark (ONLY when showCaptionBar is true; zero HUD clutter) */
function drawEditorialCaptionBar(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  proj: CameraProjection,
  viewpoint: Viewpoint | undefined,
  scale: number,
) {
  const padX = Math.round(18 * scale)
  const brand = '望山'
  const locOnly = viewpoint
    ? viewpoint.ele > 10
      ? `${viewpoint.name} ${formatElevation(viewpoint.ele)}`
      : viewpoint.name
    : ''
  const now = new Date()
  const dateStr = `${now.getFullYear()}.${String(now.getMonth() + 1).padStart(2, '0')}.${String(now.getDate()).padStart(2, '0')}`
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

    if (locOnly) {
      ctx.textAlign = 'left'
      ctx.font = locFont
      ctx.fillStyle = 'rgba(244, 246, 247, 0.74)'
      ctx.fillText(locOnly, padX, row2Y)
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
  } = params

  const scale = params.uiScale ?? Math.max(0.85, Math.min(2.6, Math.min(width, height) / 420))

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
  const halfFov = projection.hfovDeg * 0.56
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
    if (pt.x < -12 || pt.x > width + 12 || pt.y < -12 || pt.y > height + 12) continue

    visible.push({ candidate: c, x: pt.x, y: pt.y })
  }

  const placed =
    options.style === 'capsule'
      ? drawCapsuleLabels(ctx, width, height, visible, options, scale)
      : drawEditorialLabels(ctx, width, height, visible, options, scale)

  if (options.showCaptionBar) {
    drawEditorialCaptionBar(ctx, width, height, projection, viewpoint, scale)
  }

  return placed
}
