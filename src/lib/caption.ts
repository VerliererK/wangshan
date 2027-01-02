import { cardinalEn, formatElevation, normalizeDeg } from './geo.ts'
import type { Viewpoint } from '../types/peak'

function captionElevation(viewpoint?: Viewpoint, eyeEle?: number) {
  if (!viewpoint) return ''
  const { id, ele, isLiveGps } = viewpoint
  // Some EXIF readings put the camera hundreds of metres below the terrain.
  // Label the estimate explicitly. Never overwrite a manual height.
  if (eyeEle !== undefined && (isLiveGps || (id === 'photo-exif' && eyeEle > ele + 100))) {
    return `約${formatElevation(eyeEle)}`
  }
  return isLiveGps && ele === 0 ? '' : formatElevation(ele)
}

export function captionLocation(viewpoint?: Viewpoint, eyeEle?: number) {
  return [viewpoint?.name, captionElevation(viewpoint, eyeEle)].filter(Boolean).join(' ')
}

/** Prefer a nearby word break, falling back to a Unicode character boundary
 * for CJK names. Only the name may be shortened, never the photo metadata. */
export function wrapCaptionName(name: string, fits: (text: string) => boolean): string[] {
  name = name.trim()
  if (!name || fits(name)) return [name]
  const chars = Array.from(name)
  function prefix(suffix: string) {
    let lo = 0, hi = chars.length
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2)
      if (fits(chars.slice(0, mid).join('') + suffix)) lo = mid
      else hi = mid - 1
    }
    return lo
  }
  const end = prefix('')
  const space = chars.lastIndexOf(' ', end)
  const split = space > end * 0.6 ? space : end
  const line = chars.splice(0, split).join('').trimEnd()
  const rest = chars.join('').trimStart()
  if (fits(rest)) return [line, rest]
  return [line, chars.slice(0, prefix('…')).join('').trim() + '…']
}

/** Keep the footer in the 74-unit strip reserved by both label styles. */
export function drawCaption(
  ctx: CanvasRenderingContext2D, width: number, height: number, scale: number,
  heading: number, viewpoint: Viewpoint | undefined, eyeEle: number | undefined,
  date: string | undefined, shadowScale: number,
) {
  const az = normalizeDeg(Math.round(heading))
  const elevation = captionElevation(viewpoint, eyeEle)
  const meta = [elevation, `${cardinalEn(az)} ${az}°`, date]
    .filter(Boolean).join('  ·  ')
  const name = viewpoint?.name ?? ''
  // A wide export is often viewed at the same phone width as a portrait.
  const unit = Math.min(scale * 1.5, width / 350, Math.max(scale, width / 510))
  const pad = 17 * unit
  const brand = '望山'
  const brandFont = `600 ${17 * unit}px "Noto Serif TC", Georgia, serif`
  const nameFont = (size: number) => `600 ${13 * size}px "Noto Sans TC", sans-serif`
  const metaFont = (size: number) => `500 ${11.5 * size}px "JetBrains Mono", monospace`
  ctx.save()
  ctx.font = brandFont
  const brandWidth = ctx.measureText(brand).width
  const divider = pad + brandWidth + 13 * unit
  const left = divider + 13 * unit
  const room = width - left - pad
  ctx.font = metaFont(unit)
  const metaWidth = ctx.measureText(meta).width
  ctx.font = nameFont(unit)
  const nameWidth = ctx.measureText(name).width
  const inline = width > height && nameWidth + metaWidth + 22 * unit <= room
  // If the name wraps, keep both lines and the metadata inside the reserved strip.
  const textUnit = nameWidth > room ? Math.min(unit, scale) : unit
  ctx.font = nameFont(textUnit)
  const lines = wrapCaptionName(name, text => ctx.measureText(text).width <= room)
  const rows = inline ? 1 : lines.length + 1
  // Long names may need three rows even in a landscape frame.
  const lineHeight = Math.min(17 * unit, 48 * scale / rows)
  const bottom = height - 13 * scale
  const top = bottom - rows * lineHeight
  const mid = (top + bottom) / 2
  const grad = ctx.createLinearGradient(0, top - 35 * scale, 0, height)
  grad.addColorStop(0, 'rgba(6, 12, 16, 0)')
  grad.addColorStop(0.65, 'rgba(6, 12, 16, 0.58)')
  grad.addColorStop(1, 'rgba(6, 12, 16, 0.8)')
  ctx.fillStyle = grad
  ctx.fillRect(0, top - 35 * scale, width, height - top + 35 * scale)
  const halfRule = Math.min(17 * unit, (bottom - top) / 2)
  ctx.fillStyle = 'rgba(255, 255, 255, 0.5)'
  ctx.fillRect(divider, mid - halfRule, 0.8 * unit, 2 * halfRule)
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  ctx.shadowColor = 'rgba(0, 0, 0, 0.75)'
  ctx.shadowBlur = 3 * unit * shadowScale
  ctx.fillStyle = '#fff'
  ctx.font = brandFont
  ctx.fillText(brand, pad, mid)
  ctx.font = nameFont(textUnit)
  for (const [i, line] of lines.entries()) {
    ctx.fillText(line, left, top + (i + 0.5) * lineHeight, room)
  }
  ctx.textAlign = inline ? 'right' : 'left'
  ctx.font = metaFont(textUnit)
  ctx.fillStyle = 'rgba(248, 250, 252, 0.92)'
  ctx.fillText(meta, inline ? width - pad : left, bottom - lineHeight / 2, room)
  ctx.restore()
}
