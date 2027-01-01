import { useEffect, useMemo, useState } from 'react'
import { Compass, Crosshair, MapPin, Search, X } from 'lucide-react'
import { PRESET_GROUPS } from '../data/presets'
import { usePeakLookup } from '../hooks/usePeaks'
import { formatCoordinates } from '../lib/geo'
import { inTaiwanCatalog, peakSearchKey } from '../lib/peakIndex'
import { loadTaiwanPeaks, lookupFile } from '../lib/peaks'
import { findViewpoints, nearestPresetGroup, parseLatLonInput } from '../lib/viewpoints'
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
    (current.id === 'photo-exif' || current.id === 'custom-coord') && !current.isLiveGps
      ? String(Math.round(current.ele))
      : '',
  )
  const [coordError, setCoordError] = useState<string | null>(null)

  const [group, setGroup] = useState(() => nearestPresetGroup(current))
  const [taiwan, setTaiwan] = useState<PeakRecord[]>([])
  const file = lookupFile(peakSearchKey(searchQuery))
  const { rows, searching, failed, retry } = usePeakLookup(file)
  const local = inTaiwanCatalog(current.lat, current.lon)

  useEffect(() => {
    if (local) return
    const controller = new AbortController()
    loadTaiwanPeaks(controller.signal).then(rows => {
      if (!controller.signal.aborted) setTaiwan(rows)
    }).catch(() => {})
    return () => controller.abort()
  }, [local])

  const searchResults = useMemo(() =>
    findViewpoints(searchQuery, EXTRA_SPOTS, local ? peaks : peaks.concat(taiwan), rows ?? []),
  [searchQuery, peaks, local, taiwan, rows])

  const handleApplyCoords = (e: React.FormEvent) => {
    e.preventDefault()
    const parsed = parseLatLonInput(coordInput)
    if (!parsed) {
      setCoordError('請輸入有效座標，例如 24.06117, 121.27962')
      return
    }
    const eleNum = parseFloat(customEle)
    const hasEle = Number.isFinite(eleNum) && eleNum >= -500 && eleNum <= 9000
    if (customEle.trim() && !hasEle) {
      setCoordError('海拔請填入 −500 至 9,000 公尺，或留空自動查詢')
      return
    }
    onSelectPreset({
      id: 'custom-coord',
      name: customName.trim() || '自訂拍攝點',
      region: formatCoordinates(parsed.lat, parsed.lon),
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
            placeholder="搜尋山頭／拍攝點，如玉山、富士山、EBC"
            aria-label="搜尋山頭或展望點設為拍攝點"
          />
        </div>

        {searchQuery.trim() && (
          <div className="spot-results">
            {searchResults.map((spot) => (
              <button
                key={spot.id}
                type="button"
                className="preset-card spot-result"
                onClick={() => {
                  onSelectPreset(spot)
                  onClose()
                }}
              >
                <MapPin size={14} color="var(--accent-teal)" />
                <span className="spot-description">
                  <span className="preset-name">{spot.name}</span>
                  <span className="preset-meta">{spot.region}</span>
                </span>
                <span className="preset-meta mono">{spot.ele.toLocaleString()}m</span>
              </button>
            ))}
            <div className="preset-meta" role="status">
              {searching ? '搜尋海外山頭中…'
                : failed ? '無法載入海外搜尋資料，可選展望點或貼上座標'
                : !file ? '輸入至少兩個字可搜尋海外山頭'
                : !searchResults.length ? '找不到符合的山頭，可直接貼上經緯度座標'
                : '請選擇相機所在的位置'}
              {failed && <button type="button" className="calibration-reset" onClick={retry}>重試搜尋</button>}
            </div>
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

        <div className="preset-groups" role="group" aria-label="熱門展望點地區">
          {PRESET_GROUPS.map(({ name }, i) => (
            <button type="button" key={name} aria-pressed={group === i} onClick={() => setGroup(i)}>
              {name}
            </button>
          ))}
        </div>
        <div className="preset-grid">
          {PRESET_GROUPS[group].spots.map((preset) => (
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
              inputMode="decimal"
              className="coord-input mono"
              value={customEle}
              onChange={(e) => {
                setCustomEle(e.target.value)
                setCoordError(null)
              }}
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
