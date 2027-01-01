import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  BatteryCharging,
  Camera,
  CameraOff,
  Compass,
  MapPin,
  SlidersHorizontal,
} from 'lucide-react'
import { FreezeStudio } from './components/FreezeStudio'
import { SettingsSheet } from './components/SettingsSheet'
import { ViewpointSheet } from './components/ViewpointSheet'
import { useCamera } from './hooks/useCamera'
import { useGeolocation } from './hooks/useGeolocation'
import { useOrientation } from './hooks/useOrientation'
import { useTerrain } from './hooks/useTerrain'
import { viewportHfovToPhotoHfov } from './lib/exporter'
import { cardinalZh, computePeakCandidates, normalizeDeg } from './lib/geo'
import { loadTaiwanPeaks } from './lib/peaks'
import { renderPeakScene } from './lib/renderer'
import type { DisplayOptions, PeakRecord } from './types/peak'

interface FrozenShot {
  photoCanvas: HTMLCanvasElement | null
  fallbackSrcSize: { width: number; height: number }
  photoHfovDeg: number
  headingDeg: number
  pitchDeg: number
  rollDeg: number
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

  const [peaks, setPeaks] = useState<PeakRecord[]>([])
  const [options, setOptions] = useState<DisplayOptions>(DEFAULT_OPTIONS)
  const [powerSaver, setPowerSaver] = useState(false)
  const [showHudCompass, setShowHudCompass] = useState(true)
  const [hfovDeg, setHfovDeg] = useState<number>(() =>
    typeof window !== 'undefined' && window.innerWidth > window.innerHeight ? 68 : 54,
  )

  const [frozenShot, setFrozenShot] = useState<FrozenShot | null>(null)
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
  const { horizon, status: terrainStatus } = useTerrain(viewpoint)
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

  // Load compact Taiwan peaks JSON once
  useEffect(() => {
    let active = true
    loadTaiwanPeaks()
      .then((dataset) => {
        if (active) setPeaks(dataset.peaks)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [])

  // Pre-compute spatial & occlusion peak candidates ONLY when viewpoint/horizon/range changes
  const candidates = useMemo(
    () => computePeakCandidates(peaks, viewpoint, options.maxDistanceKm, horizon),
    [peaks, viewpoint, options.maxDistanceKm, horizon],
  )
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
    optionsRef.current = options
    renderRevRef.current++
  }, [options])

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

  // Update starting heading when picking a Taiwan preset viewpoint
  const handleSelectPreset = useCallback(
    (preset: typeof viewpoint) => {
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
    const sensorPromise = requestSensorPermission()
    const camOk = await startCamera()
    await sensorPromise
    if (camOk && !viewpoint.isLiveGps) {
      startLiveGps()
    }
  }, [cameraStatus, stopCamera, requestSensorPermission, startCamera, viewpoint.isLiveGps, startLiveGps])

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
      photoCanvas,
      fallbackSrcSize: { width: cssW, height: cssH },
      photoHfovDeg,
      headingDeg: heading,
      pitchDeg: pitch,
      rollDeg: roll,
    })
  }, [captureFrame, orientationRef])

  const resetManualOffset = () => {
    manualOffsetRef.current = { heading: 0, pitch: 0 }
    setOffsetDisplay({ heading: 0, pitch: 0 })
    renderRevRef.current++
  }

  const hasManualOffset =
    compassActive && (Math.abs(offsetDisplay.heading) >= 0.4 || Math.abs(offsetDisplay.pitch) >= 0.4)

  return (
    <main className="app-shell">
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
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{viewpoint.name}</span>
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
        {cameraError && <div className="calibration-pill">{cameraError}</div>}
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
        {cameraStatus !== 'active' && !cameraError && (
          <div className="calibration-pill">
            模擬視野 · 左右拖曳探索群山，或開啟實景 AR 相機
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

          <button
            type="button"
            className={`glass-pill ${options.baiyueOnly ? 'gold-active' : ''}`}
            onClick={() => setOptions((o) => ({ ...o, baiyueOnly: !o.baiyueOnly }))}
          >
            僅百岳
          </button>
        </div>

        <div className="shutter-row">
          <div className="shutter-side left">
            <button
              type="button"
              className={`glass-pill ${cameraStatus === 'active' ? 'active' : ''}`}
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
              className={`glass-pill ${options.showRidgeline ? 'active' : ''}`}
              onClick={() => setOptions((o) => ({ ...o, showRidgeline: !o.showRidgeline }))}
            >
              稜線
            </button>
          </div>
        </div>
      </footer>

      {/* Viewpoint & GPS Sheet */}
      {openSheet === 'viewpoint' && (
        <ViewpointSheet
          current={viewpoint}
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
          terrainStatus={terrainStatus}
          onClose={() => setOpenSheet('none')}
        />
      )}

      {/* Freeze-Frame Micro-Alignment & Clean IG Export Studio */}
      {frozenShot && (
        <FreezeStudio
          photoCanvas={frozenShot.photoCanvas}
          fallbackSrcSize={frozenShot.fallbackSrcSize}
          initialPhotoHfovDeg={frozenShot.photoHfovDeg}
          initialHeadingDeg={frozenShot.headingDeg}
          initialPitchDeg={frozenShot.pitchDeg}
          initialRollDeg={frozenShot.rollDeg}
          candidates={candidates}
          horizon={horizon}
          initialOptions={options}
          viewpoint={viewpoint}
          onClose={() => setFrozenShot(null)}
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
