/**
 * Zero-dependency, Canvas-free PNG decoder for bit-exact DEM tile decoding.
 *
 * Why Canvas-free?
 * Safari (especially Private Browsing / anti-fingerprinting), Brave Shields, and
 * Display-P3 color management can perturb `ctx.getImageData()` pixel bytes by ±1..±2.
 * In Terrarium elevation PNGs (`R*256 + G + B/256 - 32768`), a single +1 shift in R
 * creates a phantom +256m needle spike right across the mountain skyline!
 * Decoding PNG IDAT bytes directly via native DecompressionStream('deflate') guarantees
 * 100% bit-exact elevation values on every browser and device.
 */

const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10]

export interface DecodedPng {
  width: number
  height: number
  /** Compact RGB buffer (3 bytes per pixel: R, G, B) */
  rgb: Uint8Array
}

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

async function inflateZlib(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('DecompressionStream unavailable')
  }
  const copy = new Uint8Array(compressed.byteLength)
  copy.set(compressed)
  const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream('deflate'))
  const buf = await new Response(stream).arrayBuffer()
  return new Uint8Array(buf)
}

export async function decodePngRgb(buffer: ArrayBuffer): Promise<DecodedPng> {
  const bytes = new Uint8Array(buffer)
  if (bytes.length < 33) throw new Error('PNG too short')

  for (let i = 0; i < 8; i++) {
    if (bytes[i] !== PNG_SIG[i]) throw new Error('Invalid PNG signature')
  }

  const view = new DataView(buffer)
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  let interlace = 0
  let palette: Uint8Array | null = null
  const idatChunks: Uint8Array[] = []
  let totalIdatLen = 0

  let offset = 8
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset, false)
    const type =
      String.fromCharCode(bytes[offset + 4]) +
      String.fromCharCode(bytes[offset + 5]) +
      String.fromCharCode(bytes[offset + 6]) +
      String.fromCharCode(bytes[offset + 7])

    const dataStart = offset + 8
    const dataEnd = dataStart + length
    if (dataEnd + 4 > bytes.length) break

    if (type === 'IHDR') {
      width = view.getUint32(dataStart, false)
      height = view.getUint32(dataStart + 4, false)
      bitDepth = bytes[dataStart + 8]
      colorType = bytes[dataStart + 9]
      interlace = bytes[dataStart + 12]
    } else if (type === 'PLTE') {
      palette = bytes.subarray(dataStart, dataEnd)
    } else if (type === 'IDAT') {
      idatChunks.push(bytes.subarray(dataStart, dataEnd))
      totalIdatLen += length
    } else if (type === 'IEND') {
      break
    }

    offset = dataEnd + 4
  }

  if (width <= 0 || height <= 0 || bitDepth !== 8 || interlace !== 0) {
    throw new Error(`Unsupported PNG format: ${width}x${height} depth=${bitDepth} interlace=${interlace}`)
  }

  let bpp = 0
  if (colorType === 2) bpp = 3 // RGB (standard AWS Terrarium)
  else if (colorType === 6) bpp = 4 // RGBA
  else if (colorType === 3) bpp = 1 // Indexed palette
  else throw new Error(`Unsupported PNG colorType=${colorType}`)

  // Concatenate IDAT chunks
  const compressed = new Uint8Array(totalIdatLen)
  let cPos = 0
  for (const chunk of idatChunks) {
    compressed.set(chunk, cPos)
    cPos += chunk.length
  }

  const inflated = await inflateZlib(compressed)
  const rowBytes = width * bpp
  if (inflated.length < height * (rowBytes + 1)) {
    throw new Error('Truncated PNG scanline data')
  }

  const prevRow = new Uint8Array(rowBytes)
  const curRow = new Uint8Array(rowBytes)
  const rgb = new Uint8Array(width * height * 3)

  let inPos = 0
  let outPos = 0

  for (let y = 0; y < height; y++) {
    const filter = inflated[inPos++]
    for (let x = 0; x < rowBytes; x++) {
      const raw = inflated[inPos++]
      const a = x >= bpp ? curRow[x - bpp] : 0
      const b = y > 0 ? prevRow[x] : 0
      const c = x >= bpp && y > 0 ? prevRow[x - bpp] : 0

      let recon: number
      switch (filter) {
        case 0:
          recon = raw
          break
        case 1:
          recon = (raw + a) & 0xff
          break
        case 2:
          recon = (raw + b) & 0xff
          break
        case 3:
          recon = (raw + ((a + b) >> 1)) & 0xff
          break
        case 4:
          recon = (raw + paethPredictor(a, b, c)) & 0xff
          break
        default:
          throw new Error(`Invalid PNG filter type ${filter}`)
      }
      curRow[x] = recon
    }

    if (colorType === 2) {
      rgb.set(curRow, outPos)
      outPos += rowBytes
    } else if (colorType === 6) {
      for (let x = 0; x < rowBytes; x += 4) {
        rgb[outPos++] = curRow[x]
        rgb[outPos++] = curRow[x + 1]
        rgb[outPos++] = curRow[x + 2]
      }
    } else if (colorType === 3 && palette) {
      for (let x = 0; x < rowBytes; x++) {
        const idx = curRow[x] * 3
        rgb[outPos++] = palette[idx] ?? 0
        rgb[outPos++] = palette[idx + 1] ?? 0
        rgb[outPos++] = palette[idx + 2] ?? 0
      }
    }

    prevRow.set(curRow)
  }

  return { width, height, rgb }
}
