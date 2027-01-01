/**
 * Zero-dependency JPEG/TIFF EXIF parser for extracting camera GPS location,
 * altitude, compass heading, 35mm-equivalent focal length (HFOV), and capture date.
 */

export interface PhotoExifData {
  lat?: number
  lon?: number
  ele?: number
  headingDeg?: number
  focalLength35mm?: number
  focalLengthMm?: number
  make?: string
  model?: string
  dateLabel?: string
}

export interface LoadedPhoto {
  canvas: HTMLCanvasElement
  width: number
  height: number
  exif: PhotoExifData | null
  fileName: string
}

export const MIN_PHOTO_FOV = 6
export const MAX_PHOTO_FOV = 112

const MAX_IMPORT_DIM = 2400

function readUint16(view: DataView, offset: number, little: boolean): number {
  return view.getUint16(offset, little)
}

function readUint32(view: DataView, offset: number, little: boolean): number {
  return view.getUint32(offset, little)
}

function readRational(view: DataView, offset: number, little: boolean): number | null {
  if (offset + 8 > view.byteLength) return null
  const num = readUint32(view, offset, little)
  const den = readUint32(view, offset + 4, little)
  if (!den) return null
  return num / den
}

function readAscii(view: DataView, offset: number, count: number): string {
  if (offset < 0 || offset + count > view.byteLength) return ''
  let out = ''
  for (let i = 0; i < count; i++) {
    const code = view.getUint8(offset + i)
    if (code === 0) break
    out += String.fromCharCode(code)
  }
  return out.trim()
}

function readGpsDms(
  view: DataView, entry: { valueOffset: number; type: number; count: number }, little: boolean,
): number | null {
  const { valueOffset: offset, type, count } = entry
  // Some phones write nonnegative GPS values as SRATIONAL instead of RATIONAL.
  if ((type !== 5 && type !== 10) || count !== 3 || offset + 24 > view.byteLength) return null
  if (type === 10) {
    for (let i = 0; i < 24; i += 4) if (view.getInt32(offset + i, little) < 0) return null
  }
  const deg = readRational(view, offset, little)
  const min = readRational(view, offset + 8, little)
  if (deg === null || min === null || min >= 60) return null
  // Some cameras store fractional minutes and pad the unused seconds
  // component with 0/0. A nonzero numerator with no denominator is invalid.
  const sec = readRational(view, offset + 16, little) ??
    (readUint32(view, offset + 16, little) === 0 ? 0 : null)
  if (sec === null || sec >= 60) return null
  return deg + min / 60 + sec / 3600
}

function parseExifDateLabel(raw: string): string | undefined {
  // Standard EXIF format: "YYYY:MM:DD HH:MM:SS"
  const m = raw.match(/^(\d{4})[:/-](\d{2})[:/-](\d{2})/)
  if (!m) return undefined
  return `${m[1]}.${m[2]}.${m[3]}`
}

/**
 * Locate the TIFF header inside a JPEG APP1 (Exif) segment or raw TIFF buffer.
 */
function findTiffStart(view: DataView): number {
  if (view.byteLength < 12) return -1

  // Raw TIFF file check ("II\x2a\x00" or "MM\x00\x2a")
  const b0 = view.getUint16(0, false)
  if (b0 === 0x4949 || b0 === 0x4d4d) return 0

  // JPEG SOI check (0xFFD8)
  if (b0 !== 0xffd8) return -1

  let offset = 2
  while (offset + 4 <= view.byteLength) {
    if (view.getUint8(offset) !== 0xff) break
    const marker = view.getUint8(offset + 1)
    offset += 2

    // Stop at SOS (0xDA) or EOI (0xD9)
    if (marker === 0xda || marker === 0xd9) break
    // Standalone markers without length
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue

    if (offset + 2 > view.byteLength) break
    const segLen = view.getUint16(offset, false)
    if (segLen < 2 || offset + segLen > view.byteLength) break

    // APP1 marker (0xE1) starting with "Exif\0\0"
    if (
      marker === 0xe1 &&
      segLen >= 14 &&
      view.getUint32(offset + 2, false) === 0x45786966 &&
      view.getUint16(offset + 6, false) === 0x0000
    ) {
      return offset + 8
    }

    offset += segLen
  }

  return -1
}

function readIfdEntries(
  view: DataView,
  tiffStart: number,
  ifdOffset: number,
  little: boolean,
): Map<number, { type: number; count: number; valueOffset: number; rawValue: number }> {
  const entries = new Map<
    number,
    { type: number; count: number; valueOffset: number; rawValue: number }
  >()
  const abs = tiffStart + ifdOffset
  if (abs < tiffStart || abs + 2 > view.byteLength) return entries

  const numEntries = readUint16(view, abs, little)
  const typeSizes: Record<number, number> = {
    1: 1, // BYTE
    2: 1, // ASCII
    3: 2, // SHORT
    4: 4, // LONG
    5: 8, // RATIONAL
    7: 1, // UNDEFINED
    9: 4, // SLONG
    10: 8, // SRATIONAL
  }

  for (let i = 0; i < numEntries; i++) {
    const entryOffset = abs + 2 + i * 12
    if (entryOffset + 12 > view.byteLength) break

    const tag = readUint16(view, entryOffset, little)
    const type = readUint16(view, entryOffset + 2, little)
    const count = readUint32(view, entryOffset + 4, little)
    const byteLen = (typeSizes[type] ?? 1) * count
    const valueFieldOffset = entryOffset + 8

    let valueOffset = valueFieldOffset
    let rawValue = 0
    if (byteLen > 4) {
      valueOffset = tiffStart + readUint32(view, valueFieldOffset, little)
    } else if (type === 3) {
      rawValue = readUint16(view, valueFieldOffset, little)
    } else if (type === 4) {
      rawValue = readUint32(view, valueFieldOffset, little)
    } else if (type === 1) {
      rawValue = view.getUint8(valueFieldOffset)
    }

    entries.set(tag, { type, count, valueOffset, rawValue })
  }

  return entries
}

/**
 * Parse EXIF metadata (GPS, altitude, compass heading, focal length, date) from an ArrayBuffer.
 * Returns null if no EXIF block or relevant fields are present.
 */
export function parsePhotoExif(buffer: ArrayBuffer): PhotoExifData | null {
  const view = new DataView(buffer)
  const tiffStart = findTiffStart(view)
  if (tiffStart < 0 || tiffStart + 8 > view.byteLength) return null

  const byteOrder = view.getUint16(tiffStart, false)
  const little = byteOrder === 0x4949
  if (!little && byteOrder !== 0x4d4d) return null
  if (readUint16(view, tiffStart + 2, little) !== 0x002a) return null

  const ifd0Offset = readUint32(view, tiffStart + 4, little)
  const ifd0 = readIfdEntries(view, tiffStart, ifd0Offset, little)

  const result: PhotoExifData = {}

  const makeEntry = ifd0.get(0x010f)
  if (makeEntry) result.make = readAscii(view, makeEntry.valueOffset, makeEntry.count)
  const modelEntry = ifd0.get(0x0110)
  if (modelEntry) result.model = readAscii(view, modelEntry.valueOffset, modelEntry.count)
  const date0Entry = ifd0.get(0x0132)
  if (date0Entry) {
    result.dateLabel = parseExifDateLabel(readAscii(view, date0Entry.valueOffset, date0Entry.count))
  }

  // ExifIFD (0x8769)
  const exifPtr = ifd0.get(0x8769)
  if (exifPtr) {
    const exifIfd = readIfdEntries(view, tiffStart, exifPtr.rawValue, little)

    const dtoEntry = exifIfd.get(0x9003)
    if (dtoEntry) {
      const parsed = parseExifDateLabel(readAscii(view, dtoEntry.valueOffset, dtoEntry.count))
      if (parsed) result.dateLabel = parsed
    }

    const fl35Entry = exifIfd.get(0xa405)
    if (fl35Entry && fl35Entry.rawValue >= 8 && fl35Entry.rawValue <= 1200) {
      result.focalLength35mm = fl35Entry.rawValue
    }

    const flEntry = exifIfd.get(0x920a)
    if (flEntry) {
      const fl = readRational(view, flEntry.valueOffset, little)
      if (fl && fl > 1 && fl < 1200) {
        result.focalLengthMm = Math.round(fl * 100) / 100
      }
    }
  }

  // GPS IFD (0x8825)
  const gpsPtr = ifd0.get(0x8825)
  if (gpsPtr) {
    const gpsIfd = readIfdEntries(view, tiffStart, gpsPtr.rawValue, little)

    const latEntry = gpsIfd.get(0x0002)
    const latRefEntry = gpsIfd.get(0x0001)
    const lonEntry = gpsIfd.get(0x0004)
    const lonRefEntry = gpsIfd.get(0x0003)

    if (latEntry && lonEntry) {
      const rawLat = readGpsDms(view, latEntry, little)
      const rawLon = readGpsDms(view, lonEntry, little)
      if (rawLat !== null && rawLon !== null) {
        const latRef = latRefEntry
          ? readAscii(view, latRefEntry.valueOffset, latRefEntry.count).toUpperCase()
          : 'N'
        const lonRef = lonRefEntry
          ? readAscii(view, lonRefEntry.valueOffset, lonRefEntry.count).toUpperCase()
          : 'E'
        const lat = latRef === 'S' ? -rawLat : rawLat
        const lon = lonRef === 'W' ? -rawLon : rawLon
        if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && (Math.abs(lat) > 0.01 || Math.abs(lon) > 0.01)) {
          result.lat = Math.round(lat * 1e6) / 1e6
          result.lon = Math.round(lon * 1e6) / 1e6
        }
      }
    }

    const altEntry = gpsIfd.get(0x0006)
    const altRefEntry = gpsIfd.get(0x0005)
    if (altEntry) {
      const alt = readRational(view, altEntry.valueOffset, little)
      if (alt !== null && Number.isFinite(alt) && alt >= 0 && alt <= 9000) {
        const belowSea = altRefEntry && altRefEntry.rawValue === 1
        result.ele = Math.round(belowSea ? -alt : alt)
      }
    }

    const dirEntry = gpsIfd.get(0x0011)
    if (dirEntry) {
      const dir = readRational(view, dirEntry.valueOffset, little)
      if (dir !== null && Number.isFinite(dir) && dir >= 0 && dir <= 360) {
        result.headingDeg = Math.round((dir % 360) * 10) / 10
      }
    }
  }

  const hasAny =
    result.lat !== undefined ||
    result.ele !== undefined ||
    result.headingDeg !== undefined ||
    result.focalLength35mm !== undefined ||
    result.focalLengthMm !== undefined ||
    result.dateLabel !== undefined
  return hasAny ? result : null
}

/**
 * Return an optical field-of-view hint only when the focal length is usable.
 * A default UI value would bias the skyline search toward a phone lens.
 */
export function estimatePhotoHfovDeg(
  exif: PhotoExifData | null,
  width: number,
  height: number,
): number | undefined {
  let fl35 = exif?.focalLength35mm

  // Heuristic crop factor when only physical focal length is recorded
  if (!fl35 && exif?.focalLengthMm) {
    const modelStr = `${exif.make ?? ''} ${exif.model ?? ''}`.toLowerCase()
    if (modelStr.includes('om-') || modelStr.includes('olympus') || modelStr.includes('lumix') || modelStr.includes('panasonic')) {
      fl35 = exif.focalLengthMm * 2.0 // Micro Four Thirds
    } else if (
      modelStr.includes('ilce-7') ||
      modelStr.includes('ilce-9') ||
      modelStr.includes('ilce-1') ||
      modelStr.includes('eos r') ||
      modelStr.includes('5d') ||
      modelStr.includes('6d') ||
      modelStr.includes('d800') ||
      modelStr.includes('d850') ||
      modelStr.includes('nikon z')
    ) {
      fl35 = exif.focalLengthMm // Full-frame
    } else if (modelStr.includes('iphone') || modelStr.includes('apple')) {
      fl35 = exif.focalLengthMm * 6.2 // Typical modern iPhone main sensor
    } else if (modelStr.includes('dsc-hx')) {
      fl35 = exif.focalLengthMm * 5.6 // 1/2.3-inch compact superzoom
    } else if (exif.focalLengthMm >= 10 && exif.focalLengthMm <= 200) {
      fl35 = exif.focalLengthMm * 1.5 // APS-C default
    }
  }

  if (!fl35 || width <= 0 || height <= 0) return undefined
  // Equivalent focal length is based on the diagonal of a 36×24 mm frame.
  // Account for 4:3 phone sensors and assume wide crops retain the long edge.
  const long = Math.max(width, height)
  const longEdge = Math.min(36, Math.hypot(36, 24) * long / Math.hypot(width, height))
  const sensorW = longEdge * width / long
  const hfov = (2 * Math.atan(sensorW / (2 * fl35)) * 180) / Math.PI
  return Math.max(MIN_PHOTO_FOV, Math.min(MAX_PHOTO_FOV, Math.round(hfov * 10) / 10))
}

/**
 * Decode a user-selected photo File into an EXIF-oriented, memory-safe Canvas + extracted EXIF data.
 */
export async function loadPhotoFile(file: File): Promise<LoadedPhoto> {
  const buffer = await file.arrayBuffer()
  const exif = parsePhotoExif(buffer)

  let srcW = 0
  let srcH = 0
  let drawFn: (ctx: CanvasRenderingContext2D, w: number, h: number) => void
  let cleanup = () => {}

  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file)
      srcW = bitmap.width
      srcH = bitmap.height
      drawFn = (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h)
      cleanup = () => bitmap.close()
    } catch {
      // Fallback below
    }
  }

  if (srcW === 0 || srcH === 0) {
    const url = URL.createObjectURL(file)
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image()
        el.onload = () => resolve(el)
        el.onerror = () => reject(new Error('無法解碼圖片檔案'))
        el.src = url
      })
      srcW = img.naturalWidth
      srcH = img.naturalHeight
      drawFn = (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h)
      cleanup = () => URL.revokeObjectURL(url)
    } catch (err) {
      URL.revokeObjectURL(url)
      throw err
    }
  }

  // Cap max edge to 2400px to keep iOS Safari Canvas memory lean while staying crisp for IG export
  const scale = Math.min(1, MAX_IMPORT_DIM / Math.max(srcW, srcH))
  const outW = Math.max(1, Math.round(srcW * scale))
  const outH = Math.max(1, Math.round(srcH * scale))

  const canvas = document.createElement('canvas')
  canvas.width = outW
  canvas.height = outH
  const ctx = canvas.getContext('2d')
  if (!ctx) {
    cleanup()
    throw new Error('無法建立畫布')
  }
  drawFn!(ctx, outW, outH)
  cleanup()

  return {
    canvas,
    width: outW,
    height: outH,
    exif,
    fileName: file.name,
  }
}
