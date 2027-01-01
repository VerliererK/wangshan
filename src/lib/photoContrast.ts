type Photo = HTMLCanvasElement | HTMLImageElement
interface LuminanceMap {
  width: number
  height: number
  values: Float32Array
}

// Freeze Studio sources are immutable. Reuse the original (uncropped) map
// across pan, pinch, aspect changes and full-size PNG export.
const maps = new WeakMap<Photo, LuminanceMap | null>()

export function photoLuminance(photo: Photo) {
  if (maps.has(photo)) return maps.get(photo)
  const sw = photo instanceof HTMLImageElement ? photo.naturalWidth : photo.width
  const sh = photo instanceof HTMLImageElement ? photo.naturalHeight : photo.height
  if (!sw || !sh) return
  const scale = Math.min(1, 320 / Math.max(sw, sh))
  const canvas = document.createElement('canvas')
  const width = canvas.width = Math.max(1, Math.round(sw * scale))
  const height = canvas.height = Math.max(1, Math.round(sh * scale))
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  try {
    ctx.drawImage(photo, 0, 0, width, height)
    const { data } = ctx.getImageData(0, 0, width, height)
    const linear = Float32Array.from({ length: 256 }, (_, i) => {
      const c = i / 255
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    const values = new Float32Array(width * height)
    for (let i = 0; i < values.length; i++) {
      const p = 4 * i
      values[i] = 0.2126 * linear[data[p]] + 0.7152 * linear[data[p + 1]] + 0.0722 * linear[data[p + 2]]
    }
    const map = { width, height, values }
    maps.set(photo, map)
    return map
  } catch {
    // A browser may deny canvas reads. Keep the light ink with a dark outline.
    maps.set(photo, null)
  }
}

export function labelContrast(
  map: LuminanceMap | null | undefined, width: number, height: number,
  box: { x: number; y: number; w: number; h: number },
) {
  if (!map) return { dark: false, outline: true }
  // Invert the centered cover crop. Sample a fixed grid regardless of output DPI.
  const ratio = Math.min(map.width / width, map.height / height)
  let sum = 0
  let low = 1
  let high = 0
  for (let j = 0; j < 5; j++) {
    const y = map.height / 2 + (box.y + (j + 0.5) * box.h / 5 - height / 2) * ratio
    const row = Math.max(0, Math.min(map.height - 1, Math.floor(y))) * map.width
    for (let i = 0; i < 9; i++) {
      const x = map.width / 2 + (box.x + (i + 0.5) * box.w / 9 - width / 2) * ratio
      const luma = map.values[row + Math.max(0, Math.min(map.width - 1, Math.floor(x)))]
      sum += luma
      low = Math.min(low, luma)
      high = Math.max(high, luma)
    }
  }
  // Choose the stronger contrast, outlining text if part of the area falls below 4.5:1.
  const dark = sum / 45 > 0.19
  return { dark, outline: dark ? low < 0.20 : high > 0.18 }
}
