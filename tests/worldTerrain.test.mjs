import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { crc32, deflateSync, gunzipSync } from 'node:zlib'
import { DOLOMITES_PRESETS } from '../src/data/presets.ts'
import { dolomites } from '../src/data/dtm/dolomites.ts'
import { DEM_BANDS, terrainHeight, terrariumZoomOffset, tilesForRadius } from '../src/lib/dem.ts'
import { computePeakCandidates, formatCoordinates, geoOffsetM, sampleHorizonBand } from '../src/lib/geo.ts'
import { peakFilesNear } from '../src/lib/peaks.ts'
import { captionLocation } from '../src/lib/renderer.ts'

test('captions flag estimated heights, retain signed user values and omit unknown GPS altitude', () => {
  assert.equal(captionLocation({ id: 'photo-exif', name: 'EBC', ele: 4942 }, 5368.84), 'EBC 約5,369m')
  assert.equal(captionLocation({ id: 'photo-exif', name: '山屋', ele: 2405 }, 2406.8), '山屋 2,405m')
  assert.equal(captionLocation({ id: 'custom-coord', name: '海岸', ele: -415 }, 10), '海岸 -415m')
  assert.equal(captionLocation({ isLiveGps: true, name: '目前位置', ele: 0 }), '目前位置')
})

// Exercise the same lossless PNG path as the worker, without network access.
function constantTile(meters) {
  const chunk = (type, data) => {
    const bytes = Buffer.alloc(data.length + 12)
    bytes.writeUInt32BE(data.length)
    bytes.write(type, 4)
    data.copy(bytes, 8)
    bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4)
    return bytes
  }
  const header = Buffer.from([0, 0, 1, 0, 0, 0, 1, 0, 8, 2, 0, 0, 0])
  const row = Buffer.alloc(1 + 256 * 3)
  for (let i = 1; i < row.length; i += 3) row.writeUInt16BE(32768 + meters, i)
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(Buffer.concat(Array(256).fill(row)))),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

test('Terrarium retains valid heights from the Dead Sea to Everest', () => {
  for (const height of [-430, 0, 3776, 5364, 7864, 8848.86, 9200, -1500]) {
    const value = Math.round((32768 + height) * 256)
    const decoded = terrainHeight(value >> 16, (value >> 8) & 255, value & 255)
    const expected = height < -500 || height > 9000 ? 0 : height
    assert.ok(Math.abs(decoded - expected) < 1 / 256)
  }
})

test('Khumbu high plateau and 8,000 m ridges survive decoding, despiking and occlusion', async t => {
  const plateau = constantTile(5364)
  const mountains = constantTile(8140)
  const worker = {}
  const urls = []
  globalThis.self = worker
  t.after(() => { delete globalThis.self })
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(url)
    if (url.includes('/terrarium/13/')) return new Response(plateau)
    if (url.includes('/terrarium/11/')) return new Response(mountains)
    return new Response(null, { status: 404 })
  })
  await import('../src/workers/terrain.worker.ts')
  let result
  worker.postMessage = msg => { result = msg }
  const v = { lat: 28.002, lon: 86.853, ele: 0, isLiveGps: true }
  await worker.onmessage({ data: { ...v, dtmBase: '/dtm/', eyeEle: 0, requestId: 1 } })
  for (const url of urls) assert.match(url, /^https:\/\/s3\.amazonaws\.com\/elevation-tiles-prod\/terrarium\//)
  assert.equal(result.status, 'ready')
  assert.equal(result.incomplete, true)
  assert.deepEqual(result.sources, ['terrarium'])
  assert.ok(Math.abs(result.eyeEle - 5366.5) < 0.01)
  assert.ok(result.maxAngles.every(angle => angle > 35 && angle < 37))
  const [near, far] = computePeakCandidates([
    { id: 'near', la: 28.02, lo: 86.853, e: 6350 },
    { id: 'far', la: 28.09, lo: 86.853, e: 7000 },
  ], v, 80, result)
  assert.equal(near.occluded, false)
  assert.equal(far.occluded, true)
})

test('a bad coarse lake pixel cannot become a false ridge where fine tiles overlap', async t => {
  let result
  globalThis.self = { postMessage: msg => { result = msg } }
  t.after(() => { delete globalThis.self })
  const fine = constantTile(830)
  const coarse = constantTile(2176)
  const urls = []
  t.mock.method(globalThis, 'fetch', async url => {
    urls.push(url)
    if (url.includes('/terrarium/13/')) return new Response(fine)
    if (url.includes('/terrarium/12/')) return new Response(coarse)
    return new Response(null, { status: 404 })
  })
  await import('../src/workers/terrain.worker.ts?lake')
  const lat = 35.518719, lon = 138.766924
  await globalThis.self.onmessage({ data: { lat, lon, eyeEle: 830, requestId: 1 } })
  const rays = result.occlusionShells
  const radius = result.occlusionShellRadiiKm.findIndex(r => r > 1.5)
  // At 1,500 m every ray is still inside the z13 footprint.
  assert.ok(rays[radius].every(a => a < 0 && a > -1))
  assert.equal(urls.filter(u => u.includes('/terrarium/13/')).length, tilesForRadius(lat, lon, 1500, 13).length)
  // The second band must still work beyond the finer footprint.
  assert.ok(result.bandAngles[1].some(a => a > 0))
})

test('South Tyrol grids retain the three Tre Cime summits and work without remote tiles', async t => {
  let result
  const local = []
  globalThis.self = { postMessage: msg => { result = msg } }
  t.after(() => { delete globalThis.self })
  t.mock.method(globalThis, 'fetch', async url => {
    if (url instanceof URL) {
      local.push(url.href)
      return new Response(readFileSync(url))
    }
    return new Response(null, { status: 503 })
  })
  await import('../src/workers/terrain.worker.ts?dolomites')
  for (const v of DOLOMITES_PRESETS) {
    await globalThis.self.onmessage({ data: { ...v, dtmBase: '/dtm/', eyeEle: v.ele, requestId: 1 } })
    assert.equal(result.status, 'ready')
    assert.equal(result.incomplete, true)
    assert.deepEqual(result.sources, ['southTyrol'])
    assert.equal(result.tilesLoaded, 1)
    assert.ok(result.eyeEle >= v.ele && result.eyeEle < v.ele + 15)
    assert.ok(result.bandAngles[0].some(angle => angle > -20))
    if (v.id !== 'locatelli') continue
    const cells = peakFilesNear(v.lat, v.lon, 5)
    const peaks = cells.flatMap(name => JSON.parse(gunzipSync(
      readFileSync(new URL('../public/data/world/' + name, import.meta.url)),
    )))
    const candidates = computePeakCandidates(peaks, v, 5, result)
    for (const n of ['Cima Grande', 'Cima Piccola', 'Cima Ovest']) {
      const c = candidates.find(c => c.peak.n === n)
      assert.equal(c.occluded, false, n)
      const ridge = sampleHorizonBand(result.maxAngles, result.stepDeg, c.bearingDeg)
      assert.ok(Math.abs(c.elevAngleDeg - ridge) < (n === 'Cima Grande' ? 0.9 : 2), n + ': ' + ridge)
    }
  }
  assert.deepEqual(local, dolomites.map(g => g.url.href))
})

test('a missing South Tyrol grid leaves Terrarium usable and is retried', async t => {
  let result
  globalThis.self = { postMessage: msg => { result = msg } }
  t.after(() => { delete globalThis.self })
  const plain = constantTile(2350)
  let offline = true
  let requests = 0
  t.mock.method(globalThis, 'fetch', async url => {
    if (url instanceof URL) {
      return offline ? new Response(null, { status: 404 }) : new Response(readFileSync(url))
    }
    requests++
    return new Response(plain)
  })
  await import('../src/workers/terrain.worker.ts?fallback')
  const site = DOLOMITES_PRESETS[0]
  const query = { data: { ...site, eyeEle: site.ele, requestId: 1 } }
  await globalThis.self.onmessage(query)
  assert.deepEqual(result.sources, ['terrarium'])
  assert.equal(result.incomplete, true)
  assert.equal(result.tilesLoaded, requests)
  const total = requests
  offline = false
  await globalThis.self.onmessage(query)
  assert.deepEqual(result.sources, ['southTyrol', 'terrarium'])
  assert.equal(result.incomplete, false)
  assert.equal(requests, total, 'keep the cached global tiles')
})

test('a stalled connection returns available terrain and a superseded location stays silent', async t => {
  const replies = []
  globalThis.self = { postMessage: msg => replies.push(msg) }
  t.after(() => { delete globalThis.self })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    if (url instanceof URL) return new Response(readFileSync(url))
    return new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true })
    })
  })
  await import('../src/workers/terrain.worker.ts?stalled')
  const first = globalThis.self.onmessage({ data: { lat: 28, lon: 86.8, eyeEle: 5300, requestId: 1 } })
  const second = globalThis.self.onmessage({ data: { ...DOLOMITES_PRESETS[0], eyeEle: 2405, requestId: 2 } })
  t.mock.timers.tick(21000)
  await Promise.all([first, second])
  assert.equal(replies.length, 1)
  assert.equal(replies[0].requestId, 2)
  assert.equal(replies[0].incomplete, true)
  assert.deepEqual(replies[0].sources, ['southTyrol'])
  assert.ok(replies[0].maxAngles.some(a => a > 10))
})

test('coordinate labels, candidate bounds and terrain tiles cross the antimeridian', () => {
  assert.equal(formatCoordinates(-43.5, -179.97, 2), '43.50°S, 179.97°W')
  assert.equal(formatCoordinates(35.5, 138.8), '35.5000°N, 138.8000°E')
  for (const sign of [-1, 1]) {
    const lon = 179.99 * sign
    const offset = geoOffsetM(-16, lon, -16, -lon)
    assert.ok(offset.dist > 2100 && offset.dist < 2150)
    assert.equal(offset.bearingDeg, sign === 1 ? 90 : 270)
    const found = computePeakCandidates([{ id: 'p', la: -16, lo: -lon, e: 1400 }],
      { lat: -16, lon, ele: 1000 }, 3, null)
    assert.equal(found.length, 1)
    const tiles = tilesForRadius(-16, lon, 3000, 13)
    assert.deepEqual(new Set(tiles.map(t => t.x)), new Set([0, 8191]))
  }
})

test('high latitudes keep valid Mercator rows and a bounded tile budget', () => {
  for (const lat of [0, 28, 46.64, 59.9, -72, 81, -85]) {
    const offset = terrariumZoomOffset(lat)
    const tiles = DEM_BANDS.flatMap(b => tilesForRadius(lat, 10, b.maxDistM, b.zoom - offset))
    assert.ok(tiles.length > 0 && tiles.length < 180)
    assert.ok(tiles.every(({ z, y }) => y >= 0 && y < 2 ** z))
  }
  assert.deepEqual(tilesForRadius(90, 0, 120000, 9), [])
})
