import { renderPeakScene } from './renderer.ts'
import type { CameraProjection } from './renderer.ts'
import type {
  AspectRatioKey,
  DisplayOptions,
  HorizonData,
  PeakCandidate,
  Viewpoint,
} from '../types/peak'

const DEG2RAD = Math.PI / 180
const RAD2DEG = 180 / Math.PI

export interface AspectPreset {
  key: AspectRatioKey
  label: string
  sublabel: string
  ratio: number | null // width / height, null = original
  exportW: number
  exportH: number
}

export const ASPECT_PRESETS: AspectPreset[] = [
  { key: '9:16', label: '9:16', sublabel: '限動', ratio: 9 / 16, exportW: 1080, exportH: 1920 },
  { key: '4:5', label: '4:5', sublabel: '貼文', ratio: 4 / 5, exportW: 1080, exportH: 1350 },
  { key: '1:1', label: '1:1', sublabel: '方形', ratio: 1, exportW: 1080, exportH: 1080 },
  { key: '16:9', label: '16:9', sublabel: '橫式', ratio: 16 / 9, exportW: 1920, exportH: 1080 },
  { key: 'original', label: '原始', sublabel: '原圖', ratio: null, exportW: 1440, exportH: 1440 },
]

/**
 * Computes exact optical horizontal FOV of the cropped destination frame so peak labels stay
 * locked onto the exact same mountain summits across 9:16, 4:5, 1:1, 16:9, and original crops.
 */
export function computeCroppedHfov(
  photoHfovDeg: number,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): number {
  if (srcW <= 0 || srcH <= 0 || dstW <= 0 || dstH <= 0) return photoHfovDeg
  const srcRatio = srcW / srcH
  const dstRatio = dstW / dstH
  // If destination is narrower than source, cover-crop trims horizontally -> narrower horizontal FOV
  const cropWidthFraction = srcRatio > dstRatio ? dstRatio / srcRatio : 1
  const halfRad = (photoHfovDeg * 0.5) * DEG2RAD
  return 2 * Math.atan(Math.tan(halfRad) * cropWidthFraction) * RAD2DEG
}

/**
 * Converts the live viewport's horizontal FOV (where video was object-fit: cover)
 * into the full captured photo's native horizontal FOV.
 */
export function viewportHfovToPhotoHfov(
  viewportHfovDeg: number,
  viewportW: number,
  viewportH: number,
  photoW: number,
  photoH: number,
): number {
  if (viewportW <= 0 || viewportH <= 0 || photoW <= 0 || photoH <= 0) return viewportHfovDeg
  const vpRatio = viewportW / viewportH
  const photoRatio = photoW / photoH
  // If photo was wider than viewport, viewport only showed (vpRatio / photoRatio) of photoW
  const visibleFraction = photoRatio > vpRatio ? vpRatio / photoRatio : 1
  const halfRad = (viewportHfovDeg * 0.5) * DEG2RAD
  return 2 * Math.atan(Math.tan(halfRad) / visibleFraction) * RAD2DEG
}

export function resolveExportDimensions(
  aspect: AspectRatioKey,
  srcW: number,
  srcH: number,
): { width: number; height: number } {
  const preset = ASPECT_PRESETS.find((p) => p.key === aspect)
  if (preset && preset.ratio !== null) {
    return { width: preset.exportW, height: preset.exportH }
  }
  // Original aspect ratio capped cleanly at 1920px long edge
  const safeW = srcW > 0 ? srcW : 1080
  const safeH = srcH > 0 ? srcH : 1920
  const maxEdge = 1920
  // A single scale keeps small originals uncropped, even below 720px.
  const scale = Math.min(maxEdge / Math.max(safeW, safeH), Math.max(1, 720 / Math.min(safeW, safeH)))
  return {
    width: Math.max(1, Math.round(safeW * scale)),
    height: Math.max(1, Math.round(safeH * scale)),
  }
}

export function exportScale(width: number, height: number) {
  return Math.max(1.35, Math.min(2.9, Math.min(width, height) / 420))
}

export interface ExportRenderParams {
  aspect: AspectRatioKey
  photoCanvas: HTMLCanvasElement | null
  fallbackSrcSize: { width: number; height: number }
  photoHfovDeg: number
  projection: Omit<CameraProjection, 'hfovDeg'>
  candidates: PeakCandidate[]
  horizon: HorizonData | null
  options: DisplayOptions
  hiddenPeakIds: Set<string>
  viewpoint: Viewpoint
  dateLabel?: string
}

export async function exportCleanPeakImage(
  params: ExportRenderParams,
): Promise<{ method: 'share' | 'download'; filename: string }> {
  const srcW = params.photoCanvas?.width ?? params.fallbackSrcSize.width
  const srcH = params.photoCanvas?.height ?? params.fallbackSrcSize.height
  const { width, height } = resolveExportDimensions(params.aspect, srcW, srcH)

  const outCanvas = document.createElement('canvas')
  outCanvas.width = width
  outCanvas.height = height
  const ctx = outCanvas.getContext('2d')
  if (!ctx) throw new Error('Canvas 2D context unavailable')

  const hfovDeg = computeCroppedHfov(params.photoHfovDeg, srcW, srcH, width, height)
  const uiScale = exportScale(width, height)

  renderPeakScene({
    ctx,
    width,
    height,
    projection: { ...params.projection, hfovDeg },
    candidates: params.candidates,
    horizon: params.horizon,
    options: params.options,
    hiddenPeakIds: params.hiddenPeakIds,
    paintBackdrop: !params.photoCanvas,
    photoSource: params.photoCanvas,
    viewpoint: params.viewpoint,
    dateLabel: params.dateLabel,
    uiScale,
  })

  const blob = await new Promise<Blob>((resolve, reject) => {
    outCanvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to encode export image'))),
      'image/png',
    )
  })

  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12)
  const ratioSlug = params.aspect.replace(':', 'x')
  const filename = `wangshan-${ratioSlug}-${stamp}.png`
  const file = new File([blob], filename, { type: 'image/png' })

  // Prefer native Web Share Sheet on mobile (direct share to Instagram Stories / Photos)
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof navigator.canShare === 'function' &&
    navigator.canShare({ files: [file] })
  ) {
    try {
      await navigator.share({
        files: [file],
        title: `望山 · ${params.viewpoint.name}`,
      })
      return { method: 'share', filename }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        throw err
      }
      // Fall through to direct download if share failed
    }
  }

  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 5000)

  return { method: 'download', filename }
}
