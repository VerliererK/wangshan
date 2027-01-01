import assert from 'node:assert/strict'
import test from 'node:test'
import { estimatePhotoHfovDeg, MIN_PHOTO_FOV, MAX_PHOTO_FOV } from '../src/lib/exif.ts'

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
