import { BatteryCharging, X } from 'lucide-react'
import type { TerrainStatus } from '../hooks/useTerrain'
import { overseasPeakCount } from '../lib/peaks'
import type { DisplayOptions, TerrainSource } from '../types/peak'

const terrainNames: Record<TerrainSource, string> = {
  taiwan: '內政部 20 m DTM',
  southTyrol: '南蒂羅爾 10 m 網格',
  terrarium: 'Terrarium',
}

interface SettingsSheetProps {
  options: DisplayOptions
  onChangeOptions: (next: DisplayOptions) => void
  powerSaver: boolean
  onTogglePowerSaver: () => void
  showHudCompass: boolean
  onToggleHudCompass: () => void
  hfovDeg: number
  onChangeHfov: (deg: number) => void
  peakCount: number
  taiwan: boolean
  terrainStatus: TerrainStatus
  sources: TerrainSource[]
  onClose: () => void
}

export function SettingsSheet({
  options,
  onChangeOptions,
  powerSaver,
  onTogglePowerSaver,
  showHudCompass,
  onToggleHudCompass,
  hfovDeg,
  onChangeHfov,
  peakCount,
  taiwan,
  terrainStatus,
  sources,
  onClose,
}: SettingsSheetProps) {
  const toggle = (key: keyof DisplayOptions) => {
    onChangeOptions({ ...options, [key]: !options[key] })
  }

  return (
    <div className="sheet-backdrop" onClick={onClose} role="dialog" aria-modal="true" aria-label="顯示與效能設定">
      <div className="sheet-panel" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-handle" />
        <div className="sheet-header">
          <h2 className="sheet-title">顯示與省電設定</h2>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="關閉">
            <X size={18} />
          </button>
        </div>

        <div className="setting-row">
          <div className="setting-label">
            <strong style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <BatteryCharging size={15} color="var(--accent-teal)" />
              省電模式（推薦長程縱走）
            </strong>
            <span>限制相機 720p / 24fps 與畫面 30fps，大幅降低發熱耗電</span>
          </div>
          <button
            type="button"
            className={`glass-pill ${powerSaver ? 'active' : ''}`}
            onClick={onTogglePowerSaver}
          >
            {powerSaver ? '已開啟' : '標準'}
          </button>
        </div>

        <div className="setting-row">
          <div className="setting-label">
            <strong>鏡頭廣角校正 (FOV)</strong>
            <span>對齊手機主鏡頭或廣角鏡（也可雙指縮放）</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input
              type="range"
              min={36}
              max={90}
              step={1}
              value={Math.round(hfovDeg)}
              onChange={(e) => onChangeHfov(Number(e.target.value))}
            />
            <span className="mono" style={{ fontSize: 12, width: 32, textAlign: 'right' }}>
              {Math.round(hfovDeg)}°
            </span>
          </div>
        </div>

        <div className="setting-row">
          <div className="setting-label">
            <strong>最遠辨識距離</strong>
            <span>遠山過多時可縮短距離讓畫面更乾淨</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <input
              type="range"
              min={15}
              max={120}
              step={5}
              value={options.maxDistanceKm}
              onChange={(e) =>
                onChangeOptions({ ...options, maxDistanceKm: Number(e.target.value) })
              }
            />
            <span className="mono" style={{ fontSize: 12, width: 44, textAlign: 'right' }}>
              {options.maxDistanceKm}km
            </span>
          </div>
        </div>

        <div className="setting-row">
          <div className="setting-label">
            <strong>顯示地形稜線輪廓</strong>
            <span>以 DEM 高程繪製真實山脊線，方便對齊實景</span>
          </div>
          <button
            type="button"
            className={`glass-pill ${options.showRidgeline ? 'active' : ''}`}
            onClick={() => toggle('showRidgeline')}
          >
            {options.showRidgeline ? '顯示' : '隱藏'}
          </button>
        </div>

        <div className="setting-row">
          <div className="setting-label">
            <strong>顯示更多遠山</strong>
            <span>包含較難辨識的遠山，被山脊擋住的山峰以半透明標示</span>
          </div>
          <button
            type="button"
            className={`glass-pill ${options.showOccluded ? 'active' : ''}`}
            onClick={() => toggle('showOccluded')}
          >
            {options.showOccluded ? '顯示' : '隱藏'}
          </button>
        </div>

        <div className="setting-row">
          <div className="setting-label">
            <strong>顯示海拔與距離</strong>
            <span>標籤上附帶山峰海拔高度或距離資訊</span>
          </div>
          <div style={{ display: 'flex', gap: 6 }}>
            <button
              type="button"
              className={`glass-pill ${options.showElevation ? 'active' : ''}`}
              onClick={() => toggle('showElevation')}
            >
              海拔
            </button>
            <button
              type="button"
              className={`glass-pill ${options.showDistance ? 'active' : ''}`}
              onClick={() => toggle('showDistance')}
            >
              距離
            </button>
          </div>
        </div>

        <div className="setting-row">
          <div className="setting-label">
            <strong>取景畫面羅盤條</strong>
            <span>匯出 IG 圖時無論如何都會自動隱藏所有介面</span>
          </div>
          <button
            type="button"
            className={`glass-pill ${showHudCompass ? 'active' : ''}`}
            onClick={onToggleHudCompass}
          >
            {showHudCompass ? '顯示' : '隱藏'}
          </button>
        </div>

        <div
          style={{
            marginTop: 12,
            paddingTop: 10,
            borderTop: '1px solid rgba(255,255,255,0.08)',
            display: 'flex',
            flexWrap: 'wrap',
            gap: '4px 12px',
            justifyContent: 'space-between',
            fontSize: 11.5,
            color: 'var(--text-muted)',
          }}
        >
          <span>{taiwan ? '台灣山頭庫' : '海外分區已載入'} {peakCount.toLocaleString()} 座</span>
          <span>
            {terrainStatus === 'loading' ? '地形載入中…'
              : !sources.length ? '僅依山頂座標推估'
              : '已載入 ' + sources.map(s => terrainNames[s]).join('、')}
            {terrainStatus === 'partial' && '（部分缺圖）'}
          </span>
        </div>
        <div style={{ marginTop: 6, fontSize: 11.5, color: 'var(--text-muted)' }}>
          海外山頭庫共 {overseasPeakCount.toLocaleString()} 座，依拍攝位置載入。
          山頭座標 <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a>（ODbL）。
          台灣地形採用內政部 2025 年 20 公尺地形模型（政府資料開放授權條款第 1 版），經分級取樣及內插。
          海外與缺圖區域採用 Terrarium，三尖峰和 Seceda 近景使用南蒂羅爾地形資料（CC0）。
        </div>
      </div>
    </div>
  )
}
