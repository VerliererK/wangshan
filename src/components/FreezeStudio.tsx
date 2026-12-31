import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Check,
  Download,
  Eye,
  Mountain,
  RotateCcw,
  Share2,
  SlidersHorizontal,
} from 'lucide-react'
import {
  ASPECT_PRESETS,
  computeCroppedHfov,
  exportCleanPeakImage,
  resolveExportDimensions,
} from '../lib/exporter'
import { normalizeDeg } from '../lib/geo'
import { renderPeakScene } from '../lib/renderer'
import type {
  AspectRatioKey,
  DisplayOptions,
  HorizonData,
  PeakCandidate,
  PlacedLabel,
  Viewpoint,
} from '../types/peak'

interface FreezeStudioProps {
  photoCanvas: HTMLCanvasElement | null
  fallbackSrcSize: { width: number; height: number }
  initialPhotoHfovDeg: number
  initialHeadingDeg: number
  initialPitchDeg: number
  initialRollDeg: number
  candidates: PeakCandidate[]
  horizon: HorizonData | null
  initialOptions: DisplayOptions
  viewpoint: Viewpoint
  onClose: () => void
  onSyncOptions: (opts: DisplayOptions) => void
}

export function FreezeStudio({
  photoCanvas,
  fallbackSrcSize,
  initialPhotoHfovDeg,
  initialHeadingDeg,
  initialPitchDeg,
  initialRollDeg,
  candidates,
  horizon,
  initialOptions,
  viewpoint,
  onClose,
  onSyncOptions,
}: FreezeStudioProps) {
  const stageRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const placedRef = useRef<PlacedLabel[]>([])

  const [aspect, setAspect] = useState<AspectRatioKey>(() =>
    fallbackSrcSize.width > fallbackSrcSize.height ? '16:9' : '9:16',
  )
  const [options, setOptions] = useState<DisplayOptions>(() => ({
    ...initialOptions,
    showCaptionBar: true,
  }))
  const [headingOffset, setHeadingOffset] = useState(0)
  const [pitchOffset, setPitchOffset] = useState(0)
  const [fovScale, setFovScale] = useState(1)
  const [hiddenPeakIds, setHiddenPeakIds] = useState<Set<string>>(() => new Set())
  const [showFovSlider, setShowFovSlider] = useState(false)
  const [frameSize, setFrameSize] = useState({ w: 320, h: 520 })
  const [exporting, setExporting] = useState(false)
  const [toast, setToast] = useState<string | null>(null)

  const srcW = photoCanvas?.width ?? fallbackSrcSize.width
  const srcH = photoCanvas?.height ?? fallbackSrcSize.height
  const currentHeading = normalizeDeg(initialHeadingDeg + headingOffset)
  const currentPitch = Math.max(-45, Math.min(55, initialPitchDeg + pitchOffset))
  const currentPhotoHfov = Math.max(24, Math.min(105, initialPhotoHfovDeg * fovScale))

  const updateOption = useCallback(
    <K extends keyof DisplayOptions>(key: K, val: DisplayOptions[K]) => {
      setOptions((prev) => {
        const next = { ...prev, [key]: val }
        onSyncOptions(next)
        return next
      })
    },
    [onSyncOptions],
  )

  // Fit preview frame neatly inside available stage area for any aspect ratio
  useEffect(() => {
    const computeFrame = () => {
      const el = stageRef.current
      if (!el) return
      const availW = Math.max(180, el.clientWidth - 24)
      const availH = Math.max(180, el.clientHeight - 24)
      const { width: targetW, height: targetH } = resolveExportDimensions(aspect, srcW, srcH)
      const ratio = targetW / targetH

      let w = availW
      let h = w / ratio
      if (h > availH) {
        h = availH
        w = h * ratio
      }
      setFrameSize({ w: Math.round(w), h: Math.round(h) })
    }

    computeFrame()
    const obs = new ResizeObserver(computeFrame)
    if (stageRef.current) obs.observe(stageRef.current)
    return () => obs.disconnect()
  }, [aspect, srcW, srcH])

  // Render frozen preview on-demand (zero continuous RAF loop -> zero battery burn!)
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    canvas.width = Math.round(frameSize.w * dpr)
    canvas.height = Math.round(frameSize.h * dpr)

    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

    const hfovDeg = computeCroppedHfov(currentPhotoHfov, srcW, srcH, frameSize.w, frameSize.h)
    placedRef.current = renderPeakScene({
      ctx,
      width: frameSize.w,
      height: frameSize.h,
      projection: {
        headingDeg: currentHeading,
        pitchDeg: currentPitch,
        rollDeg: initialRollDeg,
        hfovDeg,
      },
      candidates,
      horizon,
      options,
      hiddenPeakIds,
      paintBackdrop: !photoCanvas,
      photoSource: photoCanvas,
      viewpoint,
    })
  }, [
    frameSize,
    currentHeading,
    currentPitch,
    initialRollDeg,
    currentPhotoHfov,
    srcW,
    srcH,
    candidates,
    horizon,
    options,
    hiddenPeakIds,
    photoCanvas,
    viewpoint,
  ])

  // Pointer drag to micro-align + tap on a peak label to hide it cleanly
  const dragRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    lastX: number
    lastY: number
    moved: boolean
  } | null>(null)

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    dragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      lastX: e.clientX,
      lastY: e.clientY,
      moved: false,
    }
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    const dx = e.clientX - drag.lastX
    const dy = e.clientY - drag.lastY
    if (Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY) > 6) {
      drag.moved = true
    }
    drag.lastX = e.clientX
    drag.lastY = e.clientY

    if (drag.moved) {
      const hfov = computeCroppedHfov(currentPhotoHfov, srcW, srcH, frameSize.w, frameSize.h)
      const degPerPx = hfov / Math.max(120, frameSize.w)
      setHeadingOffset((prev) => prev - dx * degPerPx)
      setPitchOffset((prev) => Math.max(-35, Math.min(35, prev + dy * degPerPx)))
    }
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    dragRef.current = null

    if (!drag.moved) {
      // Tap hit-test on placed labels -> toggle hide that individual peak
      const rect = e.currentTarget.getBoundingClientRect()
      const lx = e.clientX - rect.left
      const ly = e.clientY - rect.top

      const hit = placedRef.current.find(
        (p) =>
          (lx >= p.hitX && lx <= p.hitX + p.hitW && ly >= p.hitY && ly <= p.hitY + p.hitH) ||
          Math.hypot(lx - p.anchorX, ly - p.anchorY) < 16,
      )

      if (hit) {
        setHiddenPeakIds((prev) => {
          const next = new Set(prev)
          next.add(hit.candidate.peak.id)
          return next
        })
        setToast(`已隱藏「${hit.candidate.peak.n}」`)
      }
    }
  }

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(null), 2200)
    return () => clearTimeout(t)
  }, [toast])

  const handleExport = async () => {
    setExporting(true)
    try {
      const res = await exportCleanPeakImage({
        aspect,
        photoCanvas,
        fallbackSrcSize,
        photoHfovDeg: currentPhotoHfov,
        projection: {
          headingDeg: currentHeading,
          pitchDeg: currentPitch,
          rollDeg: initialRollDeg,
        },
        candidates,
        horizon,
        options,
        hiddenPeakIds,
        viewpoint,
      })
      setToast(res.method === 'share' ? '已開啟系統分享' : '已儲存高清無雜訊圖檔')
    } catch (err) {
      if (!(err instanceof Error && err.name === 'AbortError')) {
        setToast('匯出失敗，請重試')
      }
    } finally {
      setExporting(false)
    }
  }

  const hasAlignmentEdit =
    Math.abs(headingOffset) > 0.1 || Math.abs(pitchOffset) > 0.1 || Math.abs(fovScale - 1) > 0.01

  const canNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  return (
    <section className="studio-overlay" aria-label="IG 質感出圖編輯器">
      <header className="studio-header">
        <button type="button" className="glass-pill" onClick={onClose}>
          <ArrowLeft size={15} />
          返回相機
        </button>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          {hiddenPeakIds.size > 0 && (
            <button
              type="button"
              className="glass-pill"
              onClick={() => setHiddenPeakIds(new Set())}
              title="顯示所有已隱藏山頭"
            >
              <Eye size={14} />
              還原 {hiddenPeakIds.size}
            </button>
          )}
          {hasAlignmentEdit && (
            <button
              type="button"
              className="glass-pill"
              onClick={() => {
                setHeadingOffset(0)
                setPitchOffset(0)
                setFovScale(1)
              }}
              title="重置微調對齊"
            >
              <RotateCcw size={14} />
              重置
            </button>
          )}
        </div>
      </header>

      <div ref={stageRef} className="studio-stage">
        <div
          className="studio-canvas-frame"
          style={{ width: frameSize.w, height: frameSize.h }}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={() => {
            dragRef.current = null
          }}
        >
          <canvas ref={canvasRef} className="studio-canvas" />
        </div>
      </div>

      <div className="studio-controls">
        <div className="studio-hint-bar">
          {toast ?? '拖曳畫面微調稜線對齊 · 點擊任一山名可單獨隱藏'}
        </div>
        {/* Aspect Ratio Strip */}
        <div className="control-strip" role="group" aria-label="輸出比例">
          {ASPECT_PRESETS.map((preset) => (
            <button
              key={preset.key}
              type="button"
              className={`chip-btn ${aspect === preset.key ? 'active' : ''}`}
              onClick={() => setAspect(preset.key)}
            >
              <span className="mono">{preset.label}</span>
              <span style={{ opacity: 0.72, fontSize: 11 }}>{preset.sublabel}</span>
            </button>
          ))}
        </div>

        {/* Style & Clean Layer Toggle Strip */}
        <div className="control-strip" role="group" aria-label="風格與圖層">
          <button
            type="button"
            className={`chip-btn ${options.style === 'capsule' ? 'teal-active' : ''}`}
            onClick={() => updateOption('style', 'capsule')}
          >
            膠囊風
          </button>
          <button
            type="button"
            className={`chip-btn ${options.style === 'editorial' ? 'teal-active' : ''}`}
            onClick={() => updateOption('style', 'editorial')}
          >
            極簡海報
          </button>
          <button
            type="button"
            className={`chip-btn ${options.showRidgeline ? 'teal-active' : ''}`}
            onClick={() => updateOption('showRidgeline', !options.showRidgeline)}
          >
            <Mountain size={13} />
            稜線
          </button>
          <button
            type="button"
            className={`chip-btn ${options.showElevation ? 'teal-active' : ''}`}
            onClick={() => updateOption('showElevation', !options.showElevation)}
          >
            海拔
          </button>
          <button
            type="button"
            className={`chip-btn ${options.showDistance ? 'teal-active' : ''}`}
            onClick={() => updateOption('showDistance', !options.showDistance)}
          >
            距離
          </button>
          <button
            type="button"
            className={`chip-btn ${options.baiyueOnly ? 'teal-active' : ''}`}
            onClick={() => updateOption('baiyueOnly', !options.baiyueOnly)}
          >
            僅百岳
          </button>
          <button
            type="button"
            className={`chip-btn ${options.showCaptionBar ? 'teal-active' : ''}`}
            onClick={() => updateOption('showCaptionBar', !options.showCaptionBar)}
          >
            極簡落款
          </button>
          <button
            type="button"
            className={`chip-btn ${showFovSlider ? 'teal-active' : ''}`}
            onClick={() => setShowFovSlider((v) => !v)}
          >
            <SlidersHorizontal size={13} />
            鏡頭廣角
          </button>
        </div>

        {showFovSlider && (
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              padding: '2px 4px',
              fontSize: 12,
              color: 'var(--text-secondary)',
            }}
          >
            <span>鏡頭視角校正 (FOV)</span>
            <input
              type="range"
              min={0.65}
              max={1.45}
              step={0.01}
              value={fovScale}
              onChange={(e) => setFovScale(parseFloat(e.target.value))}
              style={{ flex: 1, maxWidth: 220 }}
            />
            <span className="mono" style={{ width: 42, textAlign: 'right' }}>
              {Math.round(currentPhotoHfov)}°
            </span>
          </div>
        )}

        <div className="studio-actions">
          <button
            type="button"
            className="btn-primary"
            disabled={exporting}
            onClick={handleExport}
          >
            {exporting ? (
              <>
                <Check size={17} />
                正在合成高清圖…
              </>
            ) : canNativeShare ? (
              <>
                <Share2 size={17} />
                分享 / 儲存高清圖
              </>
            ) : (
              <>
                <Download size={17} />
                下載高清無雜訊圖檔
              </>
            )}
          </button>
        </div>
      </div>
    </section>
  )
}
