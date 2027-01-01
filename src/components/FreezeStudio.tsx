import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ChevronLeft,
  ChevronDown,
  Crop,
  Layers,
  Ellipsis,
  ScanLine,
  Check,
  Download,
  Eye,
  ImagePlus,
  Mountain,
  RotateCcw,
  Share2,
  SlidersHorizontal,
  WandSparkles,
} from 'lucide-react'
import { usePhotoAlignment } from '../hooks/usePhotoAlignment'
import type { TerrainStatus } from '../hooks/useTerrain'
import { DEM_BANDS } from '../lib/dem'
import { MIN_PHOTO_FOV, MAX_PHOTO_FOV } from '../lib/exif'
import {
  ASPECT_PRESETS,
  computeCroppedHfov,
  exportCleanPeakImage,
  exportScale,
  resolveExportDimensions,
} from '../lib/exporter'
import { normalizeDeg } from '../lib/geo'
import { inTaiwanCatalog } from '../lib/peakIndex'
import type { AlignmentHints, AlignmentSolution } from '../lib/photoAlignment'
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
  autoAlign?: boolean
  alignmentHints?: AlignmentHints
  photoDateLabel?: string
  exifNotice?: string | null
  terrainStatus?: TerrainStatus
  candidates: PeakCandidate[]
  horizon: HorizonData | null
  initialOptions: DisplayOptions
  viewpoint: Viewpoint
  spotName: string
  dataNotice: string
  peaksLoading: boolean
  onRetryData?: () => void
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
  autoAlign = false,
  alignmentHints,
  photoDateLabel,
  exifNotice = null,
  terrainStatus = 'ready',
  candidates,
  horizon,
  initialOptions,
  viewpoint,
  spotName,
  dataNotice,
  peaksLoading,
  onRetryData,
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
  // Resolving a name from a late cell must not restart alignment or undo a drag.
  const captionSpot = useMemo(() => ({ ...viewpoint, name: spotName }), [viewpoint, spotName])
  const taiwan = inTaiwanCatalog(viewpoint.lat, viewpoint.lon)
  const renderOptions = useMemo(() => taiwan ? options : { ...options, baiyueOnly: false }, [options, taiwan])
  const [headingOffset, setHeadingOffset] = useState(0)
  const [pitchOffset, setPitchOffset] = useState(0)
  const [rollOffset, setRollOffset] = useState(0)
  const initialFov = Math.max(MIN_PHOTO_FOV, Math.min(MAX_PHOTO_FOV, initialPhotoHfovDeg))
  const [currentPhotoHfov, setPhotoHfov] = useState(initialFov)
  const [hiddenPeakIds, setHiddenPeakIds] = useState<Set<string>>(() => new Set())
  const [panel, setPanel] = useState<'比例' | '樣式' | '對齊' | '更多' | null>(null)
  const [showCalibrateSliders, setShowCalibrateSliders] = useState(false)
  const [matched, setMatched] = useState<Viewpoint | null>(null)
  const [frameSize, setFrameSize] = useState({ w: 320, h: 520 })
  const [exporting, setExporting] = useState(false)
  const [toast, setToast] = useState<string | null>(exifNotice)
  const [foreground, setForeground] = useState<{ viewpoint: Viewpoint; bands: number } | null>(null)

  const srcW = photoCanvas?.width ?? fallbackSrcSize.width
  const srcH = photoCanvas?.height ?? fallbackSrcSize.height
  const currentHeading = normalizeDeg(initialHeadingDeg + headingOffset)
  const currentPitch = Math.max(-45, Math.min(55, initialPitchDeg + pitchOffset))
  const currentRoll = Math.max(-18, Math.min(18, initialRollDeg + rollOffset))

  const applyAlignment = useCallback((solution: AlignmentSolution | null) => {
    if (!solution) {
      setToast('稜線不明確，已保留設定 · 可換拍攝點或手動微調')
      return
    }
    const { projection: result, visibleBands } = solution
    setHeadingOffset(result.headingDeg - initialHeadingDeg)
    setPitchOffset(result.pitchDeg - initialPitchDeg)
    setRollOffset(result.rollDeg - initialRollDeg)
    setPhotoHfov(result.hfovDeg)
    setForeground(visibleBands ? { viewpoint, bands: visibleBands } : null)
    setMatched(viewpoint)
    setToast(null)
  }, [initialHeadingDeg, initialPitchDeg, initialRollDeg, viewpoint])

  const alignment = usePhotoAlignment({
    photo: photoCanvas, horizon, viewpoint, automatic: autoAlign,
    hints: alignmentHints, onResult: applyAlignment,
  })

  // If haze hid the distant skyline, preview and export exactly the bands
  // that matched. A new location, retry or reset always starts with all bands.
  const visibleBands = foreground?.viewpoint === viewpoint ? foreground.bands : undefined
  const scene = useMemo(() => {
    if (!visibleBands || !horizon) return { horizon, candidates }
    const limit = DEM_BANDS[visibleBands - 1].maxDistM
    return {
      horizon: { ...horizon, bandAngles: horizon.bandAngles.slice(0, visibleBands) },
      candidates: candidates.filter(c => c.distanceM <= limit),
    }
  }, [visibleBands, horizon, candidates])

  function updateOption<K extends keyof DisplayOptions>(key: K, val: DisplayOptions[K]) {
    const next = { ...options, [key]: val }
    setOptions(next)
    onSyncOptions(next)
  }

  // Fit preview frame neatly inside available stage area for any aspect ratio
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const { width, height } = resolveExportDimensions(aspect, srcW, srcH)
    const obs = new ResizeObserver(([{ contentRect }]) => {
      // Use the content box so CSS padding never squashes the calibrated image.
      const scale = Math.min(contentRect.width / width, contentRect.height / height)
      if (scale > 0) setFrameSize({
        w: Math.max(1, Math.round(width * scale)),
        h: Math.max(1, Math.round(height * scale)),
      })
    })
    obs.observe(stage)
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
    // Lay out poster text at export resolution so the same labels sample
    // the same background even if opening a sheet shrinks the preview.
    const poster = photoCanvas && renderOptions.style === 'editorial'
    const { width, height } = poster
      ? resolveExportDimensions(aspect, srcW, srcH)
      : { width: frameSize.w, height: frameSize.h }
    const sx = frameSize.w / width
    const sy = frameSize.h / height
    ctx.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0)
    const hfovDeg = computeCroppedHfov(currentPhotoHfov, srcW, srcH, width, height)
    const placed = renderPeakScene({
      ctx,
      width,
      height,
      uiScale: poster ? exportScale(width, height) : undefined,
      projection: {
        headingDeg: currentHeading,
        pitchDeg: currentPitch,
        rollDeg: currentRoll,
        hfovDeg,
      },
      ...scene,
      options: renderOptions,
      hiddenPeakIds,
      paintBackdrop: !photoCanvas,
      photoSource: photoCanvas,
      viewpoint: captionSpot,
      dateLabel: photoDateLabel,
    })
    placedRef.current = poster ? placed.map(p => ({
      ...p, anchorX: p.anchorX * sx, anchorY: p.anchorY * sy,
      hitX: p.hitX * sx, hitY: p.hitY * sy, hitW: p.hitW * sx, hitH: p.hitH * sy,
    })) : placed
  }, [
    aspect,
    frameSize,
    currentHeading,
    currentPitch,
    currentRoll,
    currentPhotoHfov,
    srcW,
    srcH,
    scene,
    renderOptions,
    hiddenPeakIds,
    photoCanvas,
    captionSpot,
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
    alignment.cancel()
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
        const clamped = Math.max(MIN_PHOTO_FOV, Math.min(MAX_PHOTO_FOV, pinchStartRef.current.hfov * ratio))
        setMatched(null)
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
        setMatched(null)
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
    alignment.cancel()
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
        ...scene,
        options: renderOptions,
        hiddenPeakIds,
        viewpoint: captionSpot,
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
    visibleBands !== undefined ||
    Math.abs(headingOffset) > 0.01 ||
    Math.abs(pitchOffset) > 0.01 ||
    Math.abs(rollOffset) > 0.01 ||
    Math.abs(currentPhotoHfov - initialFov) > 0.01

  const canNativeShare =
    typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  const aligned = matched === viewpoint
  const status = aligned ? (visibleBands ? '已對齊近景' : '已自動對齊') : '拖曳照片可微調山名位置'
  const hintText = alignment.running ? '正在比對照片與稜線…'
    : terrainStatus === 'loading' ? '正在載入地形…'
    : toast ?? status
  const tools = [
    { title: '比例', icon: Crop, value: aspect === 'original' ? '原始' : aspect },
    { title: '樣式', icon: Layers, value: options.style === 'capsule' ? '膠囊風' : '極簡海報' },
    { title: '對齊', icon: ScanLine, value: aligned ? '自動' : hasAlignmentEdit ? '手動' : '微調' },
  ] as const

  function closePanel() {
    setPanel(null)
    setShowCalibrateSliders(false)
  }

  const lensPresets = [
    { label: '超廣', fov: 88 },
    { label: '手機', fov: 68 },
    { label: '標準', fov: 46 },
    { label: '中長焦', fov: 34 },
    { label: '長焦', fov: 22 },
  ]

  return (
    <section className="studio-overlay" aria-label="照片編輯器">
      <header className="studio-header">
        <button type="button" onClick={onClose}><ChevronLeft size={19} />返回</button>
        <button type="button" className="studio-location" onClick={() => {
          closePanel()
          setToast(null)
          onOpenViewpoint?.()
        }} title="切換拍攝地點或輸入 GPS 座標">
          <span>{spotName}</span><ChevronDown size={15} />
        </button>
        <div className="studio-more">
          {((isImportedPhoto && onImportAnotherPhoto) || hiddenPeakIds.size > 0 || hasAlignmentEdit) && (
            <button type="button" aria-label="更多" aria-expanded={panel === '更多'}
              onClick={() => panel === '更多' ? closePanel() : setPanel('更多')}>
              <Ellipsis size={23} />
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
        <div className="studio-hint-bar" role="status">
          {dataNotice && (
            <div>
              {dataNotice}
              {onRetryData && <button type="button" className="calibration-reset" onClick={onRetryData}>重試</button>}
            </div>
          )}
          <div className={aligned && hintText === status ? 'studio-success' : ''}>
            {aligned && hintText === status && <Check size={15} />}{hintText}
          </div>
        </div>
        {!panel ? (
          <div className="studio-home">
            <div className="studio-tools">
              {tools.map(({ title, value, icon: Icon }) => (
                <button key={title} type="button" onClick={() => setPanel(title)}>
                  <Icon size={20} strokeWidth={1.7} />
                  <span>{title}</span>
                  <small>{value}</small>
                </button>
              ))}
            </div>
        <div className="studio-actions">
          <button
            type="button"
            className="btn-primary"
            disabled={exporting || peaksLoading || alignment.running}
            onClick={handleExport}
          >
            {peaksLoading ? '正在載入山頭…' : exporting ? (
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
                下載高清圖
              </>
            )}
          </button>
        </div>
          </div>
        ) : (
          <section className="studio-panel" aria-label={panel}>
            <div className="studio-panel-top">
              <strong>{panel}</strong>
              <button type="button" onClick={closePanel}>完成</button>
            </div>
            <div className="studio-panel-body">
            {panel === '更多' && (
        <div className="studio-menu">
          {isImportedPhoto && onImportAnotherPhoto && (
            <button
              type="button"
              className="studio-row"
              onClick={() => { closePanel(); onImportAnotherPhoto() }}
              title="載入其他照片"
              aria-label="換照片"
            >
              <ImagePlus size={14} />
              <span>換照片</span>
            </button>
          )}
          {hiddenPeakIds.size > 0 && (
            <button
              type="button"
              className="studio-row"
              onClick={() => { closePanel(); setHiddenPeakIds(new Set()) }}
              title="顯示所有已隱藏山頭"
            >
              <Eye size={14} />
              還原隱藏的山名（{hiddenPeakIds.size}）
            </button>
          )}
          {hasAlignmentEdit && (
            <button
              type="button"
              className="studio-row"
              onClick={() => {
                closePanel()
                setMatched(null)
                alignment.cancel()
                setHeadingOffset(0)
                setPitchOffset(0)
                setRollOffset(0)
                setPhotoHfov(initialFov)
                setForeground(null)
                setToast('已重置對齊')
              }}
              title="重置微調對齊"
              aria-label="重置"
            >
              <RotateCcw size={14} />
              <span>重置對齊</span>
            </button>
          )}
        </div>
            )}
            {panel === '比例' && (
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

            )}
            {panel === '樣式' && (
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
          {taiwan && (
            <button
              type="button"
              className={`chip-btn ${options.baiyueOnly ? 'teal-active' : ''}`}
              onClick={() => updateOption('baiyueOnly', !options.baiyueOnly)}
            >
              僅百岳
            </button>
          )}
          <button
            type="button"
            className={`chip-btn ${options.showCaptionBar ? 'teal-active' : ''}`}
            onClick={() => updateOption('showCaptionBar', !options.showCaptionBar)}
          >
            極簡落款
          </button>
        </div>
            )}
            {panel === '對齊' && (
              <>
                <div className="control-strip">
          {photoCanvas && (
            <button
              type="button"
              className="chip-btn"
              disabled={!horizon || alignment.running}
              onClick={alignment.start}
              title="依拍攝位置重新比對原始照片稜線"
            >
              <WandSparkles size={13} />
              自動對齊
            </button>
          )}
          <button
            type="button"
            className={`chip-btn ${showCalibrateSliders ? 'teal-active' : ''}`}
            onClick={() => setShowCalibrateSliders((v) => !v)}
          >
            <SlidersHorizontal size={13} />
            進階校正
          </button>
        </div>

        {showCalibrateSliders && (
          <div className="studio-calibration"
            onChangeCapture={() => setMatched(null)} onFocusCapture={alignment.cancel} onPointerDownCapture={alignment.cancel}>
            <div className="control-strip" role="group" aria-label="焦段快速切換" style={{ gridColumn: '1 / -1' }}>
              {lensPresets.map((lp) => (
                <button
                  key={lp.label}
                  type="button"
                  className={`chip-btn ${Math.abs(currentPhotoHfov - lp.fov) <= 4 ? 'teal-active' : ''}`}
                  style={{ padding: '4px 9px', fontSize: 11.5 }}
                  onClick={() => { setMatched(null); setPhotoHfov(lp.fov) }}
                >
                  {lp.label} <span className="mono">{lp.fov}°</span>
                </button>
              ))}
            </div>
            <AngleInput label="方位" value={currentHeading} min={0} max={360}
              onCommit={(v) => setHeadingOffset(v - initialHeadingDeg)} />
            <AngleInput label="仰角" value={currentPitch} min={-45} max={55}
              onCommit={(v) => setPitchOffset(v - initialPitchDeg)} />
            <AngleInput label="視角" value={currentPhotoHfov} min={MIN_PHOTO_FOV} max={MAX_PHOTO_FOV}
              onCommit={setPhotoHfov} />
            <AngleInput label="水平" value={currentRoll} min={-18} max={18}
              onCommit={(v) => setRollOffset(v - initialRollDeg)} />
            <label className="studio-slider">視角
              <input type="range" aria-label="鏡頭廣角 (FOV)" min={MIN_PHOTO_FOV} max={MAX_PHOTO_FOV} step={0.1}
                value={currentPhotoHfov} onChange={(e) => setPhotoHfov(e.target.valueAsNumber)} />
            </label>
            <label className="studio-slider">水平
              <input type="range" aria-label="水平傾角 (Roll)" min={-18} max={18} step={0.1}
                value={currentRoll} onChange={(e) => setRollOffset(e.target.valueAsNumber - initialRollDeg)} />
            </label>
          </div>
        )}

              </>
            )}
            </div>
          </section>
        )}
      </div>
    </section>
  )
}
