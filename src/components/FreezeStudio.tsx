import { useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Check,
  Download,
  Eye,
  ImagePlus,
  MapPin,
  Mountain,
  RotateCcw,
  Share2,
  SlidersHorizontal,
} from 'lucide-react'
import type { TerrainStatus } from '../hooks/useTerrain'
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

function AngleInput({ label, value, min, max, onCommit }: {
  label: string
  value: number
  min: number
  max: number
  onCommit: (degrees: number) => void
}) {
  const display = value.toFixed(1)
  return (
    <label className="studio-angle">
      {label}°
      <input
        key={display}
        type="number"
        step={0.1}
        min={min}
        max={max}
        defaultValue={display}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
        onBlur={(e) => {
          const input = e.currentTarget
          if (!Number.isFinite(input.valueAsNumber)) {
            input.value = display
            return
          }
          if (input.value === display) return
          const next = Math.max(min, Math.min(max, Math.round(input.valueAsNumber * 10) / 10))
          input.value = next.toFixed(1)
          onCommit(next)
        }}
      />
    </label>
  )
}

interface FreezeStudioProps {
  photoCanvas: HTMLCanvasElement | null
  fallbackSrcSize: { width: number; height: number }
  initialPhotoHfovDeg: number
  initialHeadingDeg: number
  initialPitchDeg: number
  initialRollDeg: number
  isImportedPhoto?: boolean
  photoDateLabel?: string
  exifNotice?: string | null
  terrainStatus?: TerrainStatus
  candidates: PeakCandidate[]
  horizon: HorizonData | null
  initialOptions: DisplayOptions
  viewpoint: Viewpoint
  onOpenViewpoint?: () => void
  onImportAnotherPhoto?: () => void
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
  isImportedPhoto = false,
  photoDateLabel,
  exifNotice = null,
  terrainStatus = 'ready',
  candidates,
  horizon,
  initialOptions,
  viewpoint,
  onOpenViewpoint,
  onImportAnotherPhoto,
  onClose,
  onSyncOptions,
}: FreezeStudioProps) {
  const stageRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const placedRef = useRef<PlacedLabel[]>([])

  const [aspect, setAspect] = useState<AspectRatioKey>(() =>
    isImportedPhoto
      ? 'original'
      : fallbackSrcSize.width > fallbackSrcSize.height
        ? '16:9'
        : '9:16',
  )
  const [options, setOptions] = useState<DisplayOptions>(() => ({
    ...initialOptions,
    showCaptionBar: true,
    showRidgeline: isImportedPhoto ? true : initialOptions.showRidgeline,
  }))
  const [headingOffset, setHeadingOffset] = useState(0)
  const [pitchOffset, setPitchOffset] = useState(0)
  const [rollOffset, setRollOffset] = useState(0)
  const initialFov = Math.max(14, Math.min(112, initialPhotoHfovDeg))
  const [currentPhotoHfov, setPhotoHfov] = useState(initialFov)
  const [hiddenPeakIds, setHiddenPeakIds] = useState<Set<string>>(() => new Set())
  const [showCalibrateSliders, setShowCalibrateSliders] = useState(isImportedPhoto)
  const [frameSize, setFrameSize] = useState({ w: 320, h: 520 })
  const [exporting, setExporting] = useState(false)
  const [toast, setToast] = useState<string | null>(exifNotice)

  const srcW = photoCanvas?.width ?? fallbackSrcSize.width
  const srcH = photoCanvas?.height ?? fallbackSrcSize.height
  const currentHeading = normalizeDeg(initialHeadingDeg + headingOffset)
  const currentPitch = Math.max(-45, Math.min(55, initialPitchDeg + pitchOffset))
  const currentRoll = Math.max(-18, Math.min(18, initialRollDeg + rollOffset))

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
        rollDeg: currentRoll,
        hfovDeg,
      },
      candidates,
      horizon,
      options,
      hiddenPeakIds,
      paintBackdrop: !photoCanvas,
      photoSource: photoCanvas,
      viewpoint,
      dateLabel: photoDateLabel,
    })
  }, [
    frameSize,
    currentHeading,
    currentPitch,
    currentRoll,
    currentPhotoHfov,
    srcW,
    srcH,
    candidates,
    horizon,
    options,
    hiddenPeakIds,
    photoCanvas,
    viewpoint,
    photoDateLabel,
  ])

  // Single-finger drag to micro-align, two-finger pinch to scale FOV, tap label to hide
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map())
  const pinchStartRef = useRef<{ dist: number; hfov: number } | null>(null)
  const tapCandidateRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    moved: boolean
  } | null>(null)

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values())
      pinchStartRef.current = {
        dist: Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y),
        hfov: currentPhotoHfov,
      }
      if (tapCandidateRef.current) tapCandidateRef.current.moved = true
    } else if (pointersRef.current.size === 1) {
      tapCandidateRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        moved: false,
      }
    }
  }

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const prev = pointersRef.current.get(e.pointerId)
    if (!prev) return
    const next = { x: e.clientX, y: e.clientY }
    pointersRef.current.set(e.pointerId, next)

    if (pointersRef.current.size === 2 && pinchStartRef.current) {
      const pts = Array.from(pointersRef.current.values())
      const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)
      if (dist > 10 && pinchStartRef.current.dist > 10) {
        const ratio = pinchStartRef.current.dist / dist
        const clamped = Math.max(14, Math.min(112, pinchStartRef.current.hfov * ratio))
        setPhotoHfov(Math.round(clamped * 10) / 10)
      }
      return
    }

    if (pointersRef.current.size === 1) {
      const dx = next.x - prev.x
      const dy = next.y - prev.y
      const tap = tapCandidateRef.current
      if (tap && tap.pointerId === e.pointerId) {
        if (Math.hypot(next.x - tap.startX, next.y - tap.startY) > 6) {
          tap.moved = true
        }
      }
      if (!tap || tap.moved) {
        const hfov = computeCroppedHfov(currentPhotoHfov, srcW, srcH, frameSize.w, frameSize.h)
        const degPerPx = hfov / Math.max(120, frameSize.w)
        setHeadingOffset((p) => p - dx * degPerPx)
        setPitchOffset((p) => Math.max(-45 - initialPitchDeg, Math.min(55 - initialPitchDeg, p + dy * degPerPx)))
      }
    }
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId)
    if (pointersRef.current.size < 2) {
      pinchStartRef.current = null
    }

    const tap = tapCandidateRef.current
    if (tap && tap.pointerId === e.pointerId) {
      tapCandidateRef.current = null
      if (!tap.moved) {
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
  }

  useEffect(() => {
    if (!toast) return
    const duration = toast === exifNotice ? 4200 : 2200
    const t = setTimeout(() => setToast(null), duration)
    return () => clearTimeout(t)
  }, [toast, exifNotice])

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
          rollDeg: currentRoll,
        },
        candidates,
        horizon,
        options,
        hiddenPeakIds,
        viewpoint,
        dateLabel: photoDateLabel,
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
    Math.abs(headingOffset) > 0.1 ||
    Math.abs(pitchOffset) > 0.1 ||
    Math.abs(rollOffset) > 0.1 ||
    Math.abs(currentPhotoHfov - initialFov) > 0.01

  const canNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  const hintText =
    terrainStatus === 'loading'
      ? '正在載入此座標的地形稜線…'
      : toast ??
        `方位 ${Math.round(currentHeading)}° · 仰角 ${currentPitch >= 0 ? '+' : ''}${currentPitch.toFixed(1)}° · 廣角 ${currentPhotoHfov.toFixed(0)}° · 拖曳微調`

  const lensPresets = [
    { label: '超廣', fov: 88 },
    { label: '手機', fov: 68 },
    { label: '標準', fov: 46 },
    { label: '中長焦', fov: 34 },
    { label: '長焦', fov: 22 },
  ]

  return (
    <section className="studio-overlay" aria-label="IG 質感出圖編輯器">
      <header className="studio-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
          <button type="button" className="glass-pill" onClick={onClose} style={{ flexShrink: 0 }}>
            <ArrowLeft size={15} />
            返回
          </button>

          {onOpenViewpoint && (
            <button
              type="button"
              className="glass-pill location-chip"
              onClick={() => {
                setToast(null)
                onOpenViewpoint()
              }}
              title="切換拍攝地點或輸入 GPS 座標"
            >
              <MapPin size={13} color="var(--accent-teal)" style={{ flexShrink: 0 }} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {viewpoint.name}
              </span>
            </button>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
          {isImportedPhoto && onImportAnotherPhoto && (
            <button
              type="button"
              className="glass-pill"
              onClick={onImportAnotherPhoto}
              title="載入其他照片"
            >
              <ImagePlus size={14} />
              換照片
            </button>
          )}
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
                setRollOffset(0)
                setPhotoHfov(initialFov)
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
          onPointerCancel={(e) => {
            pointersRef.current.delete(e.pointerId)
            pinchStartRef.current = null
            tapCandidateRef.current = null
          }}
        >
          <canvas ref={canvasRef} className="studio-canvas" />
        </div>
      </div>

      <div className="studio-controls">
        <div className="studio-hint-bar">{hintText}</div>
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
            className={`chip-btn ${showCalibrateSliders ? 'teal-active' : ''}`}
            onClick={() => setShowCalibrateSliders((v) => !v)}
          >
            <SlidersHorizontal size={13} />
            視角／水平
          </button>
        </div>

        {showCalibrateSliders && (
          <div className="studio-calibration">
            <div className="control-strip" role="group" aria-label="焦段快速切換" style={{ gridColumn: '1 / -1' }}>
              {lensPresets.map((lp) => (
                <button
                  key={lp.label}
                  type="button"
                  className={`chip-btn ${Math.abs(currentPhotoHfov - lp.fov) <= 4 ? 'teal-active' : ''}`}
                  style={{ padding: '4px 9px', fontSize: 11.5 }}
                  onClick={() => setPhotoHfov(lp.fov)}
                >
                  {lp.label} <span className="mono">{lp.fov}°</span>
                </button>
              ))}
            </div>
            <AngleInput label="方位" value={currentHeading} min={0} max={360}
              onCommit={(v) => setHeadingOffset(v - initialHeadingDeg)} />
            <AngleInput label="仰角" value={currentPitch} min={-45} max={55}
              onCommit={(v) => setPitchOffset(v - initialPitchDeg)} />
            <AngleInput label="視角" value={currentPhotoHfov} min={14} max={112}
              onCommit={setPhotoHfov} />
            <AngleInput label="水平" value={currentRoll} min={-18} max={18}
              onCommit={(v) => setRollOffset(v - initialRollDeg)} />
            <label className="studio-slider">視角
              <input type="range" aria-label="鏡頭廣角 (FOV)" min={14} max={112} step={0.1}
                value={currentPhotoHfov} onChange={(e) => setPhotoHfov(e.target.valueAsNumber)} />
            </label>
            <label className="studio-slider">水平
              <input type="range" aria-label="水平傾角 (Roll)" min={-18} max={18} step={0.1}
                value={currentRoll} onChange={(e) => setRollOffset(e.target.valueAsNumber - initialRollDeg)} />
            </label>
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
