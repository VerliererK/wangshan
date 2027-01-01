import { useState } from 'react'
import { Compass, Crosshair, MapPin, X } from 'lucide-react'
import { TAIWAN_PRESETS } from '../data/presets'
import type { GpsStatus } from '../hooks/useGeolocation'
import type { Viewpoint } from '../types/peak'

interface ViewpointSheetProps {
  current: Viewpoint
  gpsStatus: GpsStatus
  gpsError: string | null
  accuracyM: number | null
  onSelectGps: () => void
  onSelectPreset: (preset: Viewpoint) => void
  onClose: () => void
}

function parseLatLonInput(raw: string): { lat: number; lon: number } | null {
  const nums = raw.match(/-?\d+(?:\.\d+)?/g)
  if (!nums || nums.length < 2) return null
  const lat = parseFloat(nums[0])
  const lon = parseFloat(nums[1])
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return null
  return { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6 }
}

export function ViewpointSheet({
  current,
  gpsStatus,
  gpsError,
  accuracyM,
  onSelectGps,
  onSelectPreset,
  onClose,
}: ViewpointSheetProps) {
  const [coordInput, setCoordInput] = useState(
    current.id === 'photo-exif' || current.id === 'custom-coord'
      ? `${current.lat.toFixed(5)}, ${current.lon.toFixed(5)}`
      : '',
  )
  const [customName, setCustomName] = useState(
    current.id === 'photo-exif' || current.id === 'custom-coord' ? current.name : '',
  )
  const [customEle, setCustomEle] = useState(
    (current.id === 'photo-exif' || current.id === 'custom-coord') && current.ele > 10
      ? String(Math.round(current.ele))
      : '',
  )
  const [coordError, setCoordError] = useState<string | null>(null)

  const handleApplyCoords = (e: React.FormEvent) => {
    e.preventDefault()
    const parsed = parseLatLonInput(coordInput)
    if (!parsed) {
      setCoordError('請輸入有效座標，例如 24.06117, 121.27962')
      return
    }
    const eleNum = parseFloat(customEle)
    const hasEle = Number.isFinite(eleNum) && eleNum >= 0 && eleNum <= 9000
    onSelectPreset({
      id: 'custom-coord',
      name: customName.trim() || '自訂拍攝點',
      region: `${parsed.lat.toFixed(4)}°N, ${parsed.lon.toFixed(4)}°E`,
      lat: parsed.lat,
      lon: parsed.lon,
      ele: hasEle ? Math.round(eleNum) : 0,
      // When elevation is omitted, let DEM worker resolve exact MSL ground height
      isLiveGps: !hasEle,
    })
    onClose()
  }

  return (
    <div className="sheet-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="觀測點與定位">
      <div className="sheet-panel" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <div className="sheet-header">
          <h2 className="sheet-title">觀測位置</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="關閉">
            <X size={18} />
          </button>
        </div>

        <button
          type="button"
          className={`preset-card ${current.isLiveGps && current.id === 'live-gps' ? 'active' : ''}`}
          style={{ width: '100%', marginBottom: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
          onClick={() => {
            onSelectGps()
            onClose()
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Crosshair size={18} color="var(--accent-teal)" />
            <div>
              <div className="preset-name">使用手機即時 GPS 定位</div>
              <div className="preset-meta">
                {gpsStatus === 'locked' && accuracyM !== null
                  ? `已鎖定位置（精度 ±${accuracyM}m）`
                  : gpsStatus === 'locating'
                    ? '正在搜尋 GPS 衛星訊號…'
                    : gpsError ?? '上山現場認山頭請點此啟用'}
              </div>
            </div>
          </div>
          {current.isLiveGps && current.id === 'live-gps' && (
            <span className="mono" style={{ fontSize: 11, color: 'var(--accent-teal)' }}>
              LIVE
            </span>
          )}
        </button>

        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 8, letterSpacing: '0.04em' }}>
          台灣熱門山頂模擬展望（或套用於匯入照片）
        </div>

        <div className="preset-grid">
          {TAIWAN_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className={`preset-card ${current.id === preset.id ? 'active' : ''}`}
              onClick={() => {
                onSelectPreset(preset)
                onClose()
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                <MapPin size={13} color="var(--accent-teal)" />
                <span className="preset-name">{preset.name}</span>
              </div>
              <span className="preset-meta">{preset.region}</span>
              <span className="preset-meta mono">{preset.ele.toLocaleString()}m</span>
            </button>
          ))}
        </div>

        <form
          onSubmit={handleApplyCoords}
          style={{
            marginTop: 16,
            paddingTop: 14,
            borderTop: '1px solid var(--border-hairline)',
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-muted)' }}>
            <Compass size={13} color="var(--accent-teal)" />
            <span>自訂座標（可直接貼上 Google Maps 經緯度，海拔留空會自動查地形高程）</span>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              type="text"
              inputMode="decimal"
              value={coordInput}
              onChange={(e) => {
                setCoordInput(e.target.value)
                setCoordError(null)
              }}
              placeholder="緯度, 經度（如 24.06117, 121.27962）"
              aria-label="自訂經緯度座標"
              style={{
                flex: 1,
                background: 'rgba(255,255,255,0.06)',
                border: '1px solid var(--border-hairline)',
                borderRadius: 10,
                padding: '9px 11px',
                color: 'var(--text-primary)',
                fontSize: 13,
                fontFamily: 'var(--font-mono)',
              }}
            />
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              type="text"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder="地點名稱（選填，如 奇萊南峰）"
              aria-label="地點名稱"
              style={{
                flex: 1,
                background: 'rgba(255,255,255,0.06)',
                border: '1px solid var(--border-hairline)',
                borderRadius: 10,
                padding: '8px 11px',
                color: 'var(--text-primary)',
                fontSize: 13,
              }}
            />
            <input
              type="number"
              inputMode="numeric"
              value={customEle}
              onChange={(e) => setCustomEle(e.target.value)}
              placeholder="海拔 m"
              aria-label="海拔高度"
              style={{
                width: 92,
                background: 'rgba(255,255,255,0.06)',
                border: '1px solid var(--border-hairline)',
                borderRadius: 10,
                padding: '8px 10px',
                color: 'var(--text-primary)',
                fontSize: 13,
                fontFamily: 'var(--font-mono)',
              }}
            />
            <button
              type="submit"
              className="glass-pill active"
              style={{ padding: '0 14px', height: 36, flexShrink: 0 }}
            >
              套用
            </button>
          </div>
          {coordError && (
            <div style={{ fontSize: 12, color: '#f3a683' }}>{coordError}</div>
          )}
        </form>
      </div>
    </div>
  )
}
