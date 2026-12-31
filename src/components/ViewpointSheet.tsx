import { Crosshair, MapPin, X } from 'lucide-react'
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

export function ViewpointSheet({
  current,
  gpsStatus,
  gpsError,
  accuracyM,
  onSelectGps,
  onSelectPreset,
  onClose,
}: ViewpointSheetProps) {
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
          className={`preset-card ${current.isLiveGps ? 'active' : ''}`}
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
          {current.isLiveGps && (
            <span className="mono" style={{ fontSize: 11, color: 'var(--accent-teal)' }}>
              LIVE
            </span>
          )}
        </button>

        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 8, letterSpacing: '0.04em' }}>
          台灣熱門山頂模擬展望（室內 / 電腦測試）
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
      </div>
    </div>
  )
}
