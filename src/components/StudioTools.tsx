import { ChevronDown, WandSparkles } from 'lucide-react'
import { ASPECT_PRESETS } from '../lib/exporter'
import { MIN_PHOTO_FOV, MAX_PHOTO_FOV } from '../lib/exif'
import type { AspectRatioKey, DisplayOptions } from '../types/peak'

export function AspectPanel({
  aspect,
  sourceRatio,
  onSelect,
}: {
  aspect: AspectRatioKey
  sourceRatio: number
  onSelect: (aspect: AspectRatioKey) => void
}) {
  return (
    <div className="studio-choices" role="group" aria-label="輸出比例">
      {ASPECT_PRESETS.map(({ key, label, ratio, sublabel }) => {
        const r = ratio ?? sourceRatio
        return (
          <button key={key} type="button" aria-pressed={aspect === key} onClick={() => onSelect(key)}>
            <span className="studio-ratio-icon" aria-hidden="true">
              <span style={{ width: Math.min(26, 26 * r), height: Math.min(26, 26 / r) }} />
            </span>
            {label}
            <small>{ratio ? sublabel : '不裁切'}</small>
          </button>
        )
      })}
    </div>
  )
}

function revealSettings(event: React.SyntheticEvent<HTMLDetailsElement>) {
  const details = event.currentTarget
  if (details.open) details.scrollIntoView({ block: 'nearest' })
}

export function StylePanel({
  options,
  taiwan,
  onUpdate,
}: {
  options: DisplayOptions
  taiwan: boolean
  onUpdate: <K extends keyof DisplayOptions>(key: K, value: DisplayOptions[K]) => void
}) {
  function toggle(
    key: 'showElevation' | 'showRidgeline' | 'showDistance' | 'showCaptionBar' | 'baiyueOnly',
    label: string,
  ) {
    return (
      <button
        type="button"
        className="studio-row"
        role="switch"
        aria-checked={options[key]}
        onClick={() => onUpdate(key, !options[key])}
      >
        {label}
        <span className="studio-switch" />
      </button>
    )
  }

  return (
    <>
      <div className="studio-choices studio-styles">
        {(['capsule', 'editorial'] as const).map((style) => (
          <button
            key={style}
            type="button"
            aria-pressed={options.style === style}
            onClick={() => onUpdate('style', style)}
          >
            <span aria-hidden="true" className={`studio-sample ${style}`}>
              {style === 'capsule' ? (
                <span className="sample-pill"><span>玉山</span><span>3,952m</span></span>
              ) : (
                <><span>玉山主峰</span><span>3,952m</span></>
              )}
            </span>
            {style === 'capsule' ? '膠囊風' : '極簡海報'}
          </button>
        ))}
      </div>
      {toggle('showRidgeline', '稜線')}
      {toggle('showElevation', '海拔')}
      {toggle('showDistance', '距離')}
      <details className="studio-details" onToggle={revealSettings}>
        <summary>
          更多顯示設定
          <ChevronDown size={16} />
        </summary>
        {toggle('showCaptionBar', '極簡落款')}
        {taiwan && toggle('baiyueOnly', '僅百岳')}
      </details>
    </>
  )
}

function AngleInput({
  label,
  value,
  min,
  max,
  onCommit,
}: {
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
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur()
        }}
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

const lensPresets = [
  { label: '超廣', fov: 88 },
  { label: '手機', fov: 68 },
  { label: '標準', fov: 46 },
  { label: '中長焦', fov: 34 },
  { label: '長焦', fov: 22 },
]

interface AlignmentPanelProps {
  heading: number
  pitch: number
  fov: number
  roll: number
  onAuto?: () => void
  busy: boolean
  onCancel: () => void
  onChange: (key: 'heading' | 'pitch' | 'fov' | 'roll', value: number) => void
}

export function AlignmentPanel({
  heading,
  pitch,
  fov,
  roll,
  onAuto,
  busy,
  onCancel,
  onChange,
}: AlignmentPanelProps) {
  return (
    <>
      {onAuto && (
        <button className="studio-auto" type="button" disabled={busy} onClick={onAuto}>
          <WandSparkles size={17} />
          自動對齊
        </button>
      )}
      <div onFocusCapture={onCancel} onPointerDownCapture={onCancel}>
        <label className="studio-slider">
          視角
          <input
            type="range"
            aria-label="鏡頭廣角 (FOV)"
            min={MIN_PHOTO_FOV}
            max={MAX_PHOTO_FOV}
            step={0.1}
            value={fov}
            onChange={(e) => onChange('fov', e.target.valueAsNumber)}
          />
          <span>{fov.toFixed(1)}°</span>
        </label>
        <label className="studio-slider">
          水平
          <input
            type="range"
            aria-label="水平傾角 (Roll)"
            min={-18}
            max={18}
            step={0.1}
            value={roll}
            onChange={(e) => onChange('roll', e.target.valueAsNumber)}
          />
          <span>{roll.toFixed(1)}°</span>
        </label>
        <details className="studio-details" onToggle={revealSettings}>
          <summary>
            進階校正
            <ChevronDown size={16} />
          </summary>
          <div className="studio-choices" role="group" aria-label="焦段快速切換">
            {lensPresets.map((lp) => (
              <button
                key={lp.label}
                type="button"
                aria-pressed={fov === lp.fov}
                onClick={() => onChange('fov', lp.fov)}
              >
                {lp.label}
                <small>{lp.fov}°</small>
              </button>
            ))}
          </div>
          <div className="studio-calibration">
            <AngleInput
              label="方位"
              value={heading}
              min={0}
              max={360}
              onCommit={(v) => onChange('heading', v)}
            />
            <AngleInput
              label="仰角"
              value={pitch}
              min={-45}
              max={55}
              onCommit={(v) => onChange('pitch', v)}
            />
            <AngleInput
              label="視角"
              value={fov}
              min={MIN_PHOTO_FOV}
              max={MAX_PHOTO_FOV}
              onCommit={(v) => onChange('fov', v)}
            />
            <AngleInput label="水平" value={roll} min={-18} max={18} onCommit={(v) => onChange('roll', v)} />
          </div>
        </details>
      </div>
    </>
  )
}
