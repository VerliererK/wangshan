import assert from 'node:assert/strict'
import test from 'node:test'
import { estimatePhotoHfovDeg, MIN_PHOTO_FOV, MAX_PHOTO_FOV, parsePhotoExif } from '../src/lib/exif.ts'

// Tiny raw TIFF containing the GPS IFD only, without copying any photograph.
function gpsTiff(ns, ew) {
  const buf = Buffer.alloc(128)
  buf.write('II')
  buf.writeUInt16LE(42, 2)
  buf.writeUInt32LE(8, 4)
  buf.writeUInt16LE(1, 8)
  function entry(i, tag, type, count, value) {
    buf.writeUInt16LE(tag, i)
    buf.writeUInt16LE(type, i + 2)
    buf.writeUInt32LE(count, i + 4)
    buf.writeUInt32LE(value, i + 8)
  }
  entry(10, 0x8825, 4, 1, 26)
  buf.writeUInt16LE(4, 26)
  entry(28, 1, 2, 2, ns.charCodeAt(0))
  entry(40, 2, 5, 3, 80)
  entry(52, 3, 2, 2, ew.charCodeAt(0))
  entry(64, 4, 5, 3, 104)
  // Decimal minutes, 0/0 for the unused seconds, as on some geotagged JPEGs.
  const components = [27, 1, 506669, 10000, 0, 0, 86, 1, 460358, 10000, 0, 0]
  components.forEach((v, i) => buf.writeUInt32LE(v, 80 + i * 4))
  return buf
}

test('EXIF accepts decimal minutes, preserves S/W signs and rejects malformed rationals', () => {
  const buf = gpsTiff('N', 'E')
  assert.deepEqual(parsePhotoExif(buf.buffer), { lat: 27.844448, lon: 86.767263 })
  buf.writeUInt16LE(10, 42)
  buf.writeUInt16LE(10, 66)
  assert.deepEqual(parsePhotoExif(buf.buffer), { lat: 27.844448, lon: 86.767263 })
  assert.deepEqual(parsePhotoExif(gpsTiff('S', 'W').buffer), { lat: -27.844448, lon: -86.767263 })
  assert.equal(parsePhotoExif(buf.buffer.slice(0, -1)), null)
  buf.writeUInt32LE(1, 96)
  assert.equal(parsePhotoExif(buf.buffer), null)
  buf.writeUInt32LE(1, 100)
  assert.deepEqual(parsePhotoExif(buf.buffer), { lat: 27.844726, lon: 86.767263 })
  buf.writeUInt32LE(0, 92)
  assert.equal(parsePhotoExif(buf.buffer), null)
})

test('EXIF focal hints follow the sensor diagonal and photo orientation', () => {
  const fullFrame = { focalLength35mm: 35, focalLengthMm: 9.5 }
  assert.equal(estimatePhotoHfovDeg(fullFrame, 600, 400), 54.4)
  assert.equal(estimatePhotoHfovDeg(fullFrame, 400, 600), 37.8)
  assert.equal(estimatePhotoHfovDeg(fullFrame, 1600, 900), 54.4)
  const phone = { focalLength35mm: 26 }
  assert.equal(estimatePhotoHfovDeg(phone, 400, 300), 67.3)
  assert.equal(estimatePhotoHfovDeg(phone, 300, 400), 53.1)
})

test('long zooms can be narrower than 14° and unknown sensors supply no optical prior', () => {
  const compact = { model: 'DSC-HX400V', focalLengthMm: 34.82 }
  assert.equal(estimatePhotoHfovDeg(compact, 520, 390), 10.1)
  assert.equal(estimatePhotoHfovDeg({ focalLength35mm: 600 }, 520, 390), MIN_PHOTO_FOV)
  assert.equal(estimatePhotoHfovDeg({ focalLength35mm: 10 }, 520, 390), MAX_PHOTO_FOV)
  for (const exif of [null, {}, { focalLengthMm: 4.1 }]) {
    assert.equal(estimatePhotoHfovDeg(exif, 520, 390), undefined)
  }
})
