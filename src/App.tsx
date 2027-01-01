import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  BatteryCharging,
  Camera,
  CameraOff,
  Compass,
  ImagePlus,
  MapPin,
  SlidersHorizontal,
} from 'lucide-react'
import { FreezeStudio } from './components/FreezeStudio'
import { SettingsSheet } from './components/SettingsSheet'
import { ViewpointSheet } from './components/ViewpointSheet'
import { useCamera } from './hooks/useCamera'
import { useGeolocation } from './hooks/useGeolocation'
import { useOrientation } from './hooks/useOrientation'
import { usePeaks } from './hooks/usePeaks'
import { useTerrain } from './hooks/useTerrain'
import { estimatePhotoHfovDeg, loadPhotoFile } from './lib/exif'
import { viewportHfovToPhotoHfov } from './lib/exporter'
import { cardinalZh, computePeakCandidates, formatCoordinates, normalizeDeg } from './lib/geo'
import { inTaiwanCatalog } from './lib/peakIndex'
import { photoSpotName } from './lib/viewpoints'
import type { AlignmentHints } from './lib/photoAlignment'
import { renderPeakScene } from './lib/renderer'
import type { DisplayOptions } from './types/peak'

interface FrozenShot {
  shotId: number
  photoCanvas: HTMLCanvasElement | null
  fallbackSrcSize: { width: number; height: number }
  photoHfovDeg: number
  headingDeg: number
  pitchDeg: number
  rollDeg: number
  isImportedPhoto?: boolean
  hasPhotoGps?: boolean
  alignmentHints?: AlignmentHints
  photoDateLabel?: string
  exifNotice?: string | null
}

const DEFAULT_OPTIONS: DisplayOptions = {
  style: 'capsule',
  showRidgeline: true,
  showElevation: true,
  showDistance: false,
  baiyueOnly: false,
  showOccluded: false,
  showCaptionBar: false,
  maxDistanceKm: 80,
}

export default function App() {
  const stageRef = useRef<HTMLDivElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const importIdRef = useRef(0)
  const [importError, setImportError] = useState<string | null>(null)

  const [options, setOptions] = useState<DisplayOptions>(DEFAULT_OPTIONS)
  const [powerSaver, setPowerSaver] = useState(false)
  const [showHudCompass, setShowHudCompass] = useState(true)
  const [hfovDeg, setHfovDeg] = useState<number>(() =>
    typeof window !== 'undefined' && window.innerWidth > window.innerHeight ? 68 : 54,
  )

  const [frozenShot, setFrozenShot] = useState<FrozenShot | null>(null)
  const [selectedLocation, setSelectedLocation] = useState(false)
  const [openSheet, setOpenSheet] = useState<'none' | 'viewpoint' | 'settings'>('none')
  const [hudHeading, setHudHeading] = useState(96)
  const [hudPitch, setHudPitch] = useState(2)
  const [offsetDisplay, setOffsetDisplay] = useState({ heading: 0, pitch: 0 })

  // Refs for zero-re-render 60fps/30fps Canvas loop
  const manualOffsetRef = useRef({ heading: 0, pitch: 0 })
  const hfovRef = useRef(hfovDeg)
  const optionsRef = useRef(options)
  const powerSaverRef = useRef(powerSaver)
  const renderRevRef = useRef(0)

  const isPaused = frozenShot !== null

  // Hardware & Data Hooks
  const { viewpoint, gpsStatus, gpsError, accuracyM, startLiveGps, selectPreset } =
    useGeolocation(isPaused)
  const telephoto = Boolean(frozenShot?.isImportedPhoto && frozenShot.photoHfovDeg < 20)
  const { horizon, status: terrainStatus, sources, retry: retryTerrain } = useTerrain(viewpoint, telephoto)
  const { videoRef, status: cameraStatus, errorMsg: cameraError, startCamera, stopCamera, captureFrame } =
    useCamera({ paused: isPaused, powerSaver })
  const {
    orientationRef,
    compassActive,
    requestSensorPermission,
    setManualBaseHeading,
  } = useOrientation({
    paused: isPaused,
    initialHeading: viewpoint.defaultHeading ?? 96,
  })

  const taiwan = inTaiwanCatalog(viewpoint.lat, viewpoint.lon)
  const { peaks, status: peakStatus, retry: retryPeaks } = usePeaks(viewpoint, options.maxDistanceKm)
  const spotName = useMemo(() => viewpoint.id === 'photo-exif'
    ? photoSpotName(viewpoint.lat, viewpoint.lon, peaks)
    : viewpoint.name, [viewpoint, peaks])

  // Pre-compute spatial & occlusion peak candidates ONLY when viewpoint/horizon/range changes
  const candidates = useMemo(
    () => computePeakCandidates(peaks, viewpoint, options.maxDistanceKm, horizon),
    [peaks, viewpoint, options.maxDistanceKm, horizon],
  )
  const peakNotice = peakStatus === 'loading' ? '載入附近山頭中…'
    : peakStatus === 'error' ? '無法載入山頭資料'
    : peakStatus === 'partial' ? '部分山頭資料未載入'
    : !taiwan && !candidates.length ? '範圍內沒有已收錄的山頭' : ''
  const canRetryPeaks = peakStatus === 'error' || peakStatus === 'partial'
  const terrainNotice = terrainStatus === 'fallback' ? '無法取得地形'
    : terrainStatus === 'partial' ? '部分地形未載入' : ''
  const dataNotice = [peakNotice, terrainNotice].filter(Boolean).join(' · ')
  const retryData = canRetryPeaks || terrainNotice ? () => {
    if (canRetryPeaks) retryPeaks()
    if (terrainNotice) retryTerrain()
  } : undefined
  const candidatesRef = useRef(candidates)
  const horizonRef = useRef(horizon)
  const cameraActiveRef = useRef(cameraStatus === 'active')

  useEffect(() => {
    candidatesRef.current = candidates
    renderRevRef.current++
  }, [candidates])

  useEffect(() => {
    horizonRef.current = horizon
    renderRevRef.current++
  }, [horizon])

  useEffect(() => {
    optionsRef.current = taiwan ? options : { ...options, baiyueOnly: false }
    renderRevRef.current++
  }, [options, taiwan])

  useEffect(() => {
    hfovRef.current = hfovDeg
    renderRevRef.current++
  }, [hfovDeg])

  useEffect(() => {
    powerSaverRef.current = powerSaver
  }, [powerSaver])

  useEffect(() => {
    cameraActiveRef.current = cameraStatus === 'active'
    renderRevRef.current++
  }, [cameraStatus])

  // Update starting heading when picking a preset viewpoint
  const handleSelectPreset = useCallback(
    (preset: typeof viewpoint) => {
      setSelectedLocation(true)
      selectPreset(preset)
      manualOffsetRef.current = { heading: 0, pitch: 0 }
      setOffsetDisplay({ heading: 0, pitch: 0 })
      if (typeof preset.defaultHeading === 'number') {
        setManualBaseHeading(preset.defaultHeading, preset.defaultPitch ?? 2)
      }
      renderRevRef.current++
    },
    [selectPreset, setManualBaseHeading],
  )

  // Launch AR Camera + Compass Sensor in a single user gesture (required by iOS Safari)
  const handleToggleCamera = useCallback(async () => {
    if (cameraStatus === 'active') {
      stopCamera()
      return
    }
    // Request iOS orientation permission immediately inside the click handler before awaiting camera
    void requestSensorPermission()
    const camOk = await startCamera()
    if (camOk && viewpoint.id !== 'live-gps') {
      startLiveGps()
    }
  }, [cameraStatus, stopCamera, requestSensorPermission, startCamera, viewpoint.id, startLiveGps])

  // High-efficiency dirty-checked Canvas render loop (skips redraw when steady!)
  useEffect(() => {
    if (isPaused) return

    let rafId = 0
    let lastDrawTime = 0
    let lastHudSync = 0
    let lastDrawnKey = ''
    let lastCanvasW = 0
    let lastCanvasH = 0

    const loop = (now: number) => {
      rafId = requestAnimationFrame(loop)
      if (document.hidden) return

      const minInterval = powerSaverRef.current ? 33 : 16
      if (now - lastDrawTime < minInterval) return

      const stage = stageRef.current
      const canvas = canvasRef.current
      if (!stage || !canvas) return

      const cssW = stage.clientWidth
      const cssH = stage.clientHeight
      if (cssW === 0 || cssH === 0) return

      const ori = orientationRef.current
      const off = manualOffsetRef.current
      const heading = normalizeDeg(ori.heading + off.heading)
      const pitch = Math.max(-45, Math.min(55, ori.pitch + off.pitch))
      const roll = ori.hasSensor ? ori.roll : 0
      const hfov = hfovRef.current

      // Round to 0.04° for dirty-check so holding phone steady consumes 0% Canvas CPU
      const drawKey = `${Math.round(heading * 25)}|${Math.round(pitch * 25)}|${Math.round(roll * 10)}|${Math.round(hfov * 10)}|${cssW}x${cssH}|${renderRevRef.current}`
      if (drawKey === lastDrawnKey) return

      lastDrawTime = now
      lastDrawnKey = drawKey

      const dpr = Math.min(window.devicePixelRatio || 1, powerSaverRef.current ? 1.5 : 2)
      const targetW = Math.round(cssW * dpr)
      const targetH = Math.round(cssH * dpr)
      if (lastCanvasW !== targetW || lastCanvasH !== targetH) {
        canvas.width = targetW
        canvas.height = targetH
        lastCanvasW = targetW
        lastCanvasH = targetH
      }

      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)

      renderPeakScene({
        ctx,
        width: cssW,
        height: cssH,
        projection: {
          headingDeg: heading,
          pitchDeg: pitch,
          rollDeg: roll,
          hfovDeg: hfov,
        },
        candidates: candidatesRef.current,
        horizon: horizonRef.current,
        options: {
          ...optionsRef.current,
          showCaptionBar: false,
        },
        paintBackdrop: !cameraActiveRef.current,
        avoidLiveHud: true,
      })

      // Throttled compass readout sync (~5 Hz) to avoid React churn
      if (now - lastHudSync > 180) {
        lastHudSync = now
        setHudHeading(Math.round(heading))
        setHudPitch(Math.round(pitch))
      }
    }

    rafId = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(rafId)
  }, [isPaused, orientationRef])

  // Single-finger drag to align azimuth/elevation + two-finger pinch to calibrate FOV
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map())
  const pinchStartRef = useRef<{ dist: number; hfov: number } | null>(null)

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId)
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values())
      pinchStartRef.current = {
        dist: Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y),
        hfov: hfovRef.current,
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
        const scale = pinchStartRef.current.dist / dist
        const clamped = Math.max(32, Math.min(92, pinchStartRef.current.hfov * scale))
        hfovRef.current = clamped
        setHfovDeg(clamped)
      }
      return
    }

    if (pointersRef.current.size === 1) {
      const dx = next.x - prev.x
      const dy = next.y - prev.y
      const cssW = stageRef.current?.clientWidth || 360
      const degPerPx = hfovRef.current / cssW
      manualOffsetRef.current.heading -= dx * degPerPx
      manualOffsetRef.current.pitch = Math.max(
        -40,
        Math.min(45, manualOffsetRef.current.pitch + dy * degPerPx),
      )
      setOffsetDisplay({
        heading: Math.round(manualOffsetRef.current.heading * 10) / 10,
        pitch: Math.round(manualOffsetRef.current.pitch * 10) / 10,
      })
    }
  }

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    pointersRef.current.delete(e.pointerId)
    if (pointersRef.current.size < 2) {
      pinchStartRef.current = null
    }
  }

  // Freeze frame & open IG Studio (pausing live camera stream immediately!)
  const handleShutter = useCallback(() => {
    importIdRef.current++
    const stage = stageRef.current
    const cssW = stage?.clientWidth || window.innerWidth
    const cssH = stage?.clientHeight || window.innerHeight
    const photoCanvas = captureFrame()

    const ori = orientationRef.current
    const off = manualOffsetRef.current
    const heading = normalizeDeg(ori.heading + off.heading)
    const pitch = Math.max(-45, Math.min(55, ori.pitch + off.pitch))
    const roll = ori.hasSensor ? ori.roll : 0

    const photoHfovDeg = photoCanvas
      ? viewportHfovToPhotoHfov(hfovRef.current, cssW, cssH, photoCanvas.width, photoCanvas.height)
      : hfovRef.current

    setFrozenShot({
      shotId: Date.now(),
      photoCanvas,
      fallbackSrcSize: { width: cssW, height: cssH },
      photoHfovDeg,
      headingDeg: heading,
      pitchDeg: pitch,
      rollDeg: roll,
      isImportedPhoto: false,
      alignmentHints: { headingDeg: heading, hfovDeg: photoHfovDeg },
    })
  }, [captureFrame, orientationRef])

  const handleTriggerPhotoImport = useCallback(() => {
    setImportError(null)
    if (fileInputRef.current) {
      fileInputRef.current.value = ''
      fileInputRef.current.click()
    }
  }, [])

  const handlePhotoFileChange = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0]
      if (!file) return
      const requestId = ++importIdRef.current
      setImportError(null)
      try {
        const loaded = await loadPhotoFile(file)
        if (requestId !== importIdRef.current) return
        const exif = loaded.exif
        const estimatedHfov = estimatePhotoHfovDeg(exif, loaded.width, loaded.height)

        let startHeading = exif?.headingDeg ?? normalizeDeg(
          orientationRef.current.heading + manualOffsetRef.current.heading,
        )
        let notice: string

        if (exif?.lat !== undefined && exif?.lon !== undefined) {
          setSelectedLocation(false)
          selectPreset({
            id: 'photo-exif',
            name: '照片拍攝點',
            region: formatCoordinates(exif.lat, exif.lon),
            lat: exif.lat,
            lon: exif.lon,
            ele: exif.ele ?? 0,
            // When EXIF omits altitude, let DEM worker resolve exact MSL ground height
            isLiveGps: exif.ele === undefined,
          })

          const parts = [`已讀取照片 GPS（${formatCoordinates(exif.lat, exif.lon)}）`]
          if (exif.headingDeg !== undefined) {
            parts.push(`方位 ${Math.round(exif.headingDeg)}°`)
          } else {
            startHeading = 180
          }
          if (exif.focalLength35mm) {
            parts.push(`${exif.focalLength35mm}mm`)
          } else if (exif.focalLengthMm) {
            parts.push(`${exif.focalLengthMm}mm`)
          }
          parts.push('拖曳可微調稜線對齊')
          notice = parts.join(' · ')
        } else {
          const focalPart = exif?.focalLength35mm ? `（${exif.focalLength35mm}mm）` : ''
          notice = `照片無 GPS 資訊${focalPart} · 請點上方「${spotName}」選擇拍攝點或輸入座標`
        }

        setFrozenShot({
          shotId: Date.now(),
          photoCanvas: loaded.canvas,
          fallbackSrcSize: { width: loaded.width, height: loaded.height },
          photoHfovDeg: estimatedHfov ?? (loaded.height > loaded.width ? 54 : 68),
          headingDeg: startHeading,
          pitchDeg: 0,
          rollDeg: 0,
          isImportedPhoto: true,
          hasPhotoGps: exif?.lat !== undefined && exif?.lon !== undefined,
          alignmentHints: { headingDeg: exif?.headingDeg, hfovDeg: estimatedHfov },
          photoDateLabel: exif?.dateLabel,
          exifNotice: notice,
        })
      } catch {
        if (requestId !== importIdRef.current) return
        setImportError('無法讀取此照片，請選擇 JPG / PNG / WebP 圖檔')
      }
    },
    [orientationRef, selectPreset, spotName],
  )

  const resetManualOffset = () => {
    manualOffsetRef.current = { heading: 0, pitch: 0 }
    setOffsetDisplay({ heading: 0, pitch: 0 })
    renderRevRef.current++
  }

  const hasManualOffset =
    compassActive && (Math.abs(offsetDisplay.heading) >= 0.4 || Math.abs(offsetDisplay.pitch) >= 0.4)

  return (
    <main className="app-shell">
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        style={{ display: 'none' }}
        onChange={handlePhotoFileChange}
        aria-label="選擇照片以辨識山頭"
      />

      {/* Fullscreen Interactive AR Stage */}
      <div
        ref={stageRef}
        className="ar-stage"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
      >
        <video
          ref={videoRef}
          className="ar-video"
          playsInline
          muted
          autoPlay
          style={{ opacity: cameraStatus === 'active' ? 1 : 0 }}
        />
        <canvas ref={canvasRef} className="ar-canvas" />
      </div>

      {/* Top Frosted Glass HUD */}
      <header className="hud-top">
        <div className="brand-group">
          <h1 className="brand-title">望山</h1>
          <button
            type="button"
            className="glass-pill location-chip"
            onClick={() => setOpenSheet('viewpoint')}
            title="切換觀測位置或 GPS"
          >
            <MapPin size={13} color="var(--accent-teal)" style={{ flexShrink: 0 }} />
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{spotName}</span>
          </button>
        </div>

        <div className="top-actions">
          <button
            type="button"
            className={`icon-btn ${powerSaver ? 'active' : ''}`}
            onClick={() => setPowerSaver((v) => !v)}
            title={powerSaver ? '省電模式：開' : '省電模式：關'}
            aria-label="切換省電模式"
          >
            <BatteryCharging size={18} />
          </button>
          <button
            type="button"
            className="icon-btn"
            onClick={() => setOpenSheet('settings')}
            title="顯示與效能設定"
            aria-label="開啟設定"
          >
            <SlidersHorizontal size={17} />
          </button>
        </div>
      </header>

      {/* Subtle Floating Status / Calibration Pills */}
      <div className="status-stack">
        {importError && <div className="calibration-pill">{importError}</div>}
        {cameraError && <div className="calibration-pill">{cameraError}</div>}
        {dataNotice && (
          <div className="calibration-pill" role="status">
            {dataNotice}
            {!peakNotice && terrainStatus === 'fallback' && '，僅依山頭座標推估'}
            {retryData && <button type="button" className="calibration-reset" onClick={retryData}>重試</button>}
          </div>
        )}
        {terrainStatus === 'loading' && (
          <div className="calibration-pill">載入地形高程稜線中…</div>
        )}
        {hasManualOffset && (
          <div className="calibration-pill">
            <span className="mono">
              微調 {offsetDisplay.heading >= 0 ? '+' : ''}
              {offsetDisplay.heading.toFixed(1)}°
            </span>
            <button type="button" className="calibration-reset" onClick={resetManualOffset}>
              重置
            </button>
          </div>
        )}
        {cameraStatus !== 'active' && !cameraError && !importError && (
          <div className="calibration-pill">
            模擬視野 · 左右拖曳探索群山，或載入照片／開相機認山頭
          </div>
        )}
      </div>

      {/* Bottom Viewfinder Controls */}
      <footer className="hud-bottom">
        {showHudCompass && (
          <div className="compass-strip" aria-live="off">
            <Compass size={14} color="var(--accent-teal)" />
            <span className="compass-heading mono">
              {cardinalZh(hudHeading)} {String(hudHeading).padStart(3, '0')}°
            </span>
            <span className="mono" style={{ opacity: 0.65 }}>
              仰角 {hudPitch >= 0 ? `+${hudPitch}` : hudPitch}°
            </span>
            <span style={{ opacity: 0.65 }}>
              {horizon ? `${Math.round(horizon.eyeEle)}m` : `${viewpoint.ele}m`}
            </span>
          </div>
        )}

        <div className="quick-bar">
          <div className="segmented" role="group" aria-label="視覺風格切換">
            <button
              type="button"
              className={`segmented-item ${options.style === 'capsule' ? 'active' : ''}`}
              onClick={() => setOptions((o) => ({ ...o, style: 'capsule' }))}
            >
              膠囊風
            </button>
            <button
              type="button"
              className={`segmented-item ${options.style === 'editorial' ? 'active' : ''}`}
              onClick={() => setOptions((o) => ({ ...o, style: 'editorial' }))}
            >
              極簡海報
            </button>
          </div>

          {taiwan && (
            <button
              type="button"
              className={`glass-pill ${options.baiyueOnly ? 'gold-active' : ''}`}
              onClick={() => setOptions((o) => ({ ...o, baiyueOnly: !o.baiyueOnly }))}
            >
              僅百岳
            </button>
          )}

          <button
            type="button"
            className={`glass-pill ${options.showRidgeline ? 'active' : ''}`}
            onClick={() => setOptions((o) => ({ ...o, showRidgeline: !o.showRidgeline }))}
          >
            稜線
          </button>
        </div>

        <div className="shutter-row">
          <div className="shutter-side left">
            <button
              type="button"
              className={`glass-pill ${cameraStatus === 'active' ? 'active' : ''}`}
              disabled={cameraStatus === 'requesting'}
              onClick={handleToggleCamera}
            >
              {cameraStatus === 'active' ? <CameraOff size={15} /> : <Camera size={15} />}
              {cameraStatus === 'active'
                ? '關相機'
                : cameraStatus === 'requesting'
                  ? '啟動中…'
                  : '開 AR 相機'}
            </button>
          </div>

          <button
            type="button"
            className="shutter-btn"
            onClick={handleShutter}
            aria-label="定格並進入 IG 出圖編輯"
            title="定格並進入 IG 出圖編輯"
          />

          <div className="shutter-side right">
            <button
              type="button"
              className="glass-pill"
              onClick={handleTriggerPhotoImport}
              title="從相簿載入照片並自動讀取 EXIF GPS 認山頭"
            >
              <ImagePlus size={15} />
              載入照片
            </button>
          </div>
        </div>
      </footer>

      {/* Viewpoint & GPS Sheet */}
      {openSheet === 'viewpoint' && (
        <ViewpointSheet
          current={{ ...viewpoint, name: spotName }}
          peaks={peaks}
          gpsStatus={gpsStatus}
          gpsError={gpsError}
          accuracyM={accuracyM}
          onSelectGps={startLiveGps}
          onSelectPreset={handleSelectPreset}
          onClose={() => setOpenSheet('none')}
        />
      )}

      {/* Display & Power Saver Settings Sheet */}
      {openSheet === 'settings' && (
        <SettingsSheet
          options={options}
          onChangeOptions={setOptions}
          powerSaver={powerSaver}
          onTogglePowerSaver={() => setPowerSaver((v) => !v)}
          showHudCompass={showHudCompass}
          onToggleHudCompass={() => setShowHudCompass((v) => !v)}
          hfovDeg={hfovDeg}
          onChangeHfov={setHfovDeg}
          peakCount={peaks.length}
          taiwan={taiwan}
          terrainStatus={terrainStatus}
          sources={sources}
          onClose={() => setOpenSheet('none')}
        />
      )}

      {/* Freeze-Frame Micro-Alignment & Clean IG Export Studio */}
      {frozenShot && (
        <FreezeStudio
          key={frozenShot.shotId}
          photoCanvas={frozenShot.photoCanvas}
          fallbackSrcSize={frozenShot.fallbackSrcSize}
          initialPhotoHfovDeg={frozenShot.photoHfovDeg}
          initialHeadingDeg={frozenShot.headingDeg}
          initialPitchDeg={frozenShot.pitchDeg}
          initialRollDeg={frozenShot.rollDeg}
          isImportedPhoto={frozenShot.isImportedPhoto}
          alignmentHints={frozenShot.alignmentHints}
          autoAlign={Boolean(frozenShot.isImportedPhoto && (
            selectedLocation || frozenShot.hasPhotoGps || viewpoint.id === 'live-gps'
          ))}
          photoDateLabel={frozenShot.photoDateLabel}
          exifNotice={frozenShot.exifNotice}
          terrainStatus={terrainStatus}
          candidates={candidates}
          horizon={horizon}
          initialOptions={options}
          viewpoint={viewpoint}
          spotName={spotName}
          dataNotice={dataNotice}
          peaksLoading={peakStatus === 'loading'}
          onRetryData={retryData}
          onOpenViewpoint={() => setOpenSheet('viewpoint')}
          onImportAnotherPhoto={handleTriggerPhotoImport}
          onClose={() => {
            importIdRef.current++
            setFrozenShot(null)
          }}
          onSyncOptions={(next) =>
            setOptions((prev) => ({
              ...prev,
              style: next.style,
              showRidgeline: next.showRidgeline,
              showElevation: next.showElevation,
              showDistance: next.showDistance,
              baiyueOnly: next.baiyueOnly,
            }))
          }
        />
      )}
    </main>
  )
}
