import assert from 'node:assert/strict'
import test from 'node:test'
import { angleDiffDeg, sampleHorizonBand } from '../src/lib/geo.ts'
import { alignPhoto } from '../src/lib/photoAlignment.ts'
import { projectToScreen } from '../src/lib/renderer.ts'
import { extractSkyline } from '../src/lib/skyline.ts'

function terrain(stepDeg = 0.5, repeat = 1) {
  const maxAngles = Float32Array.from({ length: 360 / stepDeg }, (_, i) => {
    const a = i * stepDeg * repeat * Math.PI / 180
    const ridges = 4 + 2.3 * Math.cos(7 * a) + 1.6 * Math.sin(13 * a) +
      1.4 * Math.cos(21 * a) + 0.67 * Math.sin(39 * a) + 0.12 * Math.cos(70 * a)
    return stepDeg < 0.5 ? ridges + 0.25 * Math.cos(173 * a) + 0.13 * Math.sin(289 * a) : ridges
  })
  return { stepDeg, maxAngles }
}

// Project rays through the actual rendering path, then rasterize a photo with
// a known camera. The solver has access only to the pixels and the 360° DTM.
function photo(h, camera, width = 512, height = 360) {
  const line = new Float32Array(width).fill(height)
  for (let a = -75; a < 75; a += 0.004) {
    const az = camera.headingDeg + a
    const angle = sampleHorizonBand(h.maxAngles, h.stepDeg, az)
    const { x, y, inFront } = projectToScreen(az, angle, camera, width, height)
    if (inFront && x >= 0 && x < width) line[Math.floor(x)] = Math.min(y, line[Math.floor(x)])
  }
  const data = new Uint8ClampedArray(width * height * 4)
  const sky = [171, 208, 247, 255]
  const ground = [65, 75, 87, 255]
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      data.set(y < line[x] ? sky : ground, 4 * (y * width + x))
    }
  }
  return { data, width, height }
}

function checkFit(fit, expected, tolerance = 0.25) {
  assert.ok(fit?.confidence, JSON.stringify(fit))
  for (const [key, value] of Object.entries(expected)) {
    const delta = angleDiffDeg(fit.projection[key], value)
    assert.ok(Math.abs(delta) < tolerance, key + ' error ' + delta)
  }
}

const camera = { headingDeg: 357.8, pitchDeg: 3, rollDeg: 2.6, hfovDeg: 66 }

test('recover heading, pitch, roll and uncropped FOV across north, portrait and wide angles', () => {
  const h = terrain()
  for (const [headingDeg, pitchDeg, rollDeg, hfovDeg, width, height] of [
    [357.8, 3, 2.6, 66, 512, 320],
    [50.6, -0.8, -6.5, 43, 340, 520],
    [107, 8, -9, 30, 520, 350],
    [22, 4, -16, 103, 520, 343],
    [231, 1.5, 5, 19, 520, 390],
    [176, 8.4, 1.5, 72, 510, 340],
    [298, -6, 3, 55, 512, 380],
  ]) {
    const expected = { headingDeg, pitchDeg, rollDeg, hfovDeg }
    const sky = extractSkyline(photo(h, expected, width, height))
    assert.ok(sky)
    checkFit(alignPhoto(sky, h), expected)
  }
})

test('use a narrow optical hint without locking the solution to EXIF', () => {
  const h = terrain(0.125)
  const expected = { headingDeg: 62, pitchDeg: 5, rollDeg: -2, hfovDeg: 8 }
  const sky = extractSkyline(photo(h, expected, 520, 390))
  checkFit(alignPhoto(sky, h, { hfovDeg: 8.4, headingDeg: 66 }), expected)
  // A smooth flank spans too few distinct features for a safe long-lens match,
  // even when the focal length happens to be exact.
  const smooth = terrain()
  const flank = extractSkyline(photo(smooth, expected, 520, 390))
  assert.ok(!alignPhoto(flank, smooth, { hfovDeg: 8 })?.confidence)
})

test('worker sends only verified camera parameters or null for manual calibration', async t => {
  const messages = []
  globalThis.self = { postMessage: data => messages.push(data) }
  t.after(() => { delete globalThis.self })
  await import('../src/workers/alignment.worker.ts')
  const h = terrain()
  const img = photo(h, camera)
  const run = () => globalThis.self.onmessage({ data: { photo: img, terrain: h, hints: {} } })
  run()
  assert.deepEqual(Object.keys(messages[0].projection).sort(),
    ['headingDeg', 'hfovDeg', 'pitchDeg', 'rollDeg'])
  img.data.fill(190)
  run()
  assert.equal(messages[1], null)
  // Bright snow beneath a darker blue sky has reversed edge polarity.
  const snowy = photo(h, camera)
  for (let i = 0; i < snowy.data.length; i += 4) {
    snowy.data.set(snowy.data[i] === 171 ? [52, 96, 163] : [232, 239, 244], i)
  }
  assert.equal(extractSkyline(snowy), null)
  assert.equal(extractSkyline(photo(h, camera), 'snow'), null)
  img.data.set(snowy.data)
  run()
  assert.ok(messages[2]?.projection)
  for (const [key, value] of Object.entries(camera)) {
    assert.ok(Math.abs(angleDiffDeg(messages[2].projection[key], value)) < 0.25, key)
  }
})

test('short foreground obstructions and compass noise do not pull the fit off the ridge', () => {
  const h = terrain()
  const img = photo(h, camera)
  for (let y = 45; y < img.height; y++) {
    img.data.fill(70, (y * img.width + 300) * 4, (y * img.width + 360) * 4)
  }
  const sky = extractSkyline(img)
  checkFit(alignPhoto(sky, h, { headingDeg: 6, hfovDeg: 63 }), camera, 0.4)
})

test('exclude distant terrain only when the foreground has a distinct, stronger fit', () => {
  const h = terrain()
  const sky = extractSkyline(photo(h, camera))
  const far = new Float32Array(h.maxAngles.length).fill(10)
  const near = Array.from({ length: 4 }, () => h.maxAngles)
  const fit = alignPhoto(sky, { ...h, maxAngles: far, bandAngles: [...near, far] })
  checkFit(fit, camera)
  assert.equal(fit.visibleBands, 4)
  const clear = alignPhoto(sky, { ...h, bandAngles: [...near, h.maxAngles] })
  checkFit(clear, camera)
  assert.equal(clear.visibleBands, undefined)
})

test('do not apply flat, repeated, unobservable or missing horizons', () => {
  const h = terrain()
  const img = photo(h, camera)
  assert.equal(extractSkyline({ ...img, data: new Uint8ClampedArray(img.data.length).fill(190) }), null)
  assert.equal(extractSkyline({ ...img, width: 10 }), null)
  const sky = extractSkyline(img)
  assert.equal(alignPhoto(sky, { ...h, maxAngles: h.maxAngles.map(() => -45) }), null)
  assert.equal(alignPhoto({ ...sky, quality: sky.quality.map(() => 0) }, h), null)
  const flat = { ...h, maxAngles: h.maxAngles.map(() => 2) }
  const repeated = terrain(0.5, 2)
  for (const profile of [flat, repeated]) {
    const fit = alignPhoto(extractSkyline(photo(profile, camera)), profile)
    assert.ok(!fit?.confidence)
  }
})
