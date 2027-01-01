import { useMemo, useState } from 'react'
import { Compass, Crosshair, MapPin, Search, X } from 'lucide-react'
import { TAIWAN_PRESETS } from '../data/presets'
import type { GpsStatus } from '../hooks/useGeolocation'
import type { PeakRecord, Viewpoint } from '../types/peak'

interface ViewpointSheetProps {
  current: Viewpoint
  peaks: PeakRecord[]
  gpsStatus: GpsStatus
  gpsError: string | null
  accuracyM: number | null
  onSelectGps: () => void
  onSelectPreset: (preset: Viewpoint) => void
  onClose: () => void
}

/** Famous non-peak trailheads, passes, and alpine cabins hikers frequently shoot from */
const EXTRA_SPOTS: Viewpoint[] = [
  { id: 'spot-wuling', name: '武嶺', region: '南投・台14甲最高點', lat: 24.13706, lon: 121.27572, ele: 3275 },
  { id: 'spot-tataka', name: '塔塔加鞍部', region: '南投・玉山登山口', lat: 23.47406, lon: 120.90493, ele: 2610 },
  { id: 'spot-paiyun', name: '排雲山莊', region: '南投・玉山步道', lat: 23.46654, lon: 120.94980, ele: 3402 },
  { id: 'spot-tianchi', name: '天池山莊', region: '南投・能高越嶺', lat: 24.04682, lon: 121.27971, ele: 2860 },
  { id: 'spot-jiaming', name: '嘉明湖避難山屋', region: '臺東・向陽山腰', lat: 23.28562, lon: 121.00638, ele: 3350 },
  { id: 'spot-yushan-n', name: '玉山北峰氣象站', region: '南投・玉山群峰展望', lat: 23.48757, lon: 120.95950, ele: 3858, defaultHeading: 182, defaultPitch: -5 },
  { id: 'spot-zhongbaping', name: '中霸坪', region: '苗栗・大小霸經典展望點', lat: 24.46301, lon: 121.25756, ele: 3385, defaultHeading: 195, defaultPitch: -1 },
]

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
  peaks,
  gpsStatus,
  gpsError,
  accuracyM,
  onSelectGps,
  onSelectPreset,
  onClose,
}: ViewpointSheetProps) {
  const [searchQuery, setSearchQuery] = useState('')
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

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().replace(/台/g, '臺')
    const qAlt = searchQuery.trim().replace(/臺/g, '台')
    if (!q) return []

    const matches: Viewpoint[] = []
    const seen = new Set<string>()
    const matchText = (s: string) => s.includes(q) || s.includes(qAlt)

    for (const s of [...TAIWAN_PRESETS, ...EXTRA_SPOTS]) {
      if (matchText(s.name) || matchText(s.region)) {
        seen.add(s.name)
        matches.push(s)
      }
    }

    for (const p of peaks) {
      if (matches.length >= 10) break
      if (!matchText(p.n)) continue
      const key = `${p.n}-${p.e}`
      if (seen.has(key) || seen.has(p.n)) continue
      seen.add(key)
      matches.push({
        id: `peak-${p.id}`,
        name: p.n,
        region: p.t === 'b' ? '台灣百岳' : p.t === 'x' ? '台灣小百岳' : `${p.la.toFixed(3)}°N, ${p.lo.toFixed(3)}°E`,
        lat: p.la,
        lon: p.lo,
        ele: p.e,
      })
    }

    return matches.slice(0, 8)
  }, [searchQuery, peaks])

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

        {/* Instant search across all 4,400+ Taiwan peaks & famous passes/cabins */}
        <div style={{ position: 'relative', marginBottom: 12 }}>
          <Search
            size={15}
            color="var(--text-muted)"
            style={{ position: 'absolute', left: 12, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }}
          />
          <input
            type="search"
            className="coord-input"
            style={{ paddingLeft: 36 }}
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜尋任一台灣山頭當拍攝點（如 玉山北峰、武嶺）"
            aria-label="搜尋台灣山頭設為拍攝點"
          />
        </div>

        {searchQuery.trim() && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 14 }}>
            {searchResults.length === 0 ? (
              <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '6px 4px' }}>
                找不到符合的山頭，可直接於下方貼上 Google Maps 經緯度座標
              </div>
            ) : (
              searchResults.map((spot) => (
                <button
                  key={spot.id}
                  type="button"
                  className="preset-card"
                  style={{ width: '100%', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
                  onClick={() => {
                    onSelectPreset(spot)
                    onClose()
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0 }}>
                    <MapPin size={14} color="var(--accent-teal)" style={{ flexShrink: 0 }} />
                    <span className="preset-name">{spot.name}</span>
                    <span className="preset-meta">{spot.region}</span>
                  </div>
                  <span className="preset-meta mono" style={{ flexShrink: 0 }}>
                    {spot.ele.toLocaleString()}m
                  </span>
                </button>
              ))
            )}
          </div>
        )}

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

        <form onSubmit={handleApplyCoords} className="coord-form">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--text-muted)' }}>
            <Compass size={13} color="var(--accent-teal)" style={{ flexShrink: 0 }} />
            <span>自訂座標（可貼上 Google Maps 經緯度，海拔留空自動查地形）</span>
          </div>
          <input
            type="text"
            inputMode="decimal"
            className="coord-input mono"
            value={coordInput}
            onChange={(e) => {
              setCoordInput(e.target.value)
              setCoordError(null)
            }}
            placeholder="緯度, 經度（如 24.06117, 121.27962）"
            aria-label="自訂經緯度座標"
          />
          <div className="coord-row-two">
            <input
              type="text"
              className="coord-input"
              value={customName}
              onChange={(e) => setCustomName(e.target.value)}
              placeholder="地點名稱（選填）"
              aria-label="地點名稱"
            />
            <input
              type="number"
              inputMode="numeric"
              className="coord-input mono"
              value={customEle}
              onChange={(e) => setCustomEle(e.target.value)}
              placeholder="海拔 m"
              aria-label="海拔高度"
            />
          </div>
          <button type="submit" className="coord-submit-btn">
            套用自訂座標
          </button>
          {coordError && (
            <div style={{ fontSize: 12, color: '#f3a683' }}>{coordError}</div>
          )}
        </form>
      </div>
    </div>
  )
}
