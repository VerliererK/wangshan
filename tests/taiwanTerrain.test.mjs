import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import { gunzipSync } from 'node:zlib'
import { tileIds } from '../src/data/dtm/tiles.ts'
import { TAIWAN_PRESETS } from '../src/data/presets.ts'
import { dtmPixel, intersectsDtmVoid, loadTaiwanTerrain, projectDtmRay } from '../src/lib/taiwanTerrain.ts'
import { computePeakCandidates, EARTH_RADIUS_M, isPeakOccluded, sampleHorizonBand } from '../src/lib/geo.ts'
import { latLonToTileFloat, OCCLUSION_SHELL_KM } from '../src/lib/dem.ts'

const base = new URL('../public/dtm/2025/', import.meta.url)
const peaks = JSON.parse(readFileSync(new URL('../public/data/peaks-tw.json', import.meta.url))).peaks

test('projected rays agree with full per-sample transforms within a centimetre to 120 km', () => {
  const rad = Math.PI / 180
  for (const [lat, lon] of [[21.95, 120.8], [23.47, 120.96], [24.36, 121.44], [25.17, 121.55]]) {
    for (let az = 0; az < 360; az += 5) {
      const location = distance => {
        const degrees = distance / EARTH_RADIUS_M / rad
        const y = lat + degrees * Math.cos(az * rad)
        return { lat: y, lon: lon + degrees * Math.sin(az * rad) / Math.cos((lat + y) * rad / 2) }
      }
      const ray = projectDtmRay(location)
      for (let d = 120; d < 120000; d += 785) {
        const p = location(d)
        const direct = dtmPixel(p.lat, p.lon)
        const fast = ray(d)
        assert.ok(20 * Math.hypot(fast.x - direct.x, fast.y - direct.y) < 0.01)
      }
    }
  }
})

test('every advertised DTM tile decompresses with its east and south borders', () => {
  const files = new Set(readdirSync(base))
  for (const [scale, ids] of Object.entries(tileIds)) {
    for (const id of ids) {
      const file = scale + '-' + id + '.dtm'
      assert.ok(files.delete(file), file)
      assert.equal(gunzipSync(readFileSync(new URL(file, base))).length, 257 * 257 * 2)
    }
  }
  assert.equal(files.size, 0)
})

test('WGS84 matches independent PROJ and bilinear MOI samples across Taiwan', async t => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url)
    return new Response(readFileSync(new URL(url)))
  })
  const signal = new AbortController().signal
  for (const [lat, lon, x, y, h] of [
    [25.17070, 121.55344, 7740.3679, 718.0290, 1115.797],
    [24.14217, 121.28422, 6395.2610, 6418.1252, 3126.697],
    [23.46999, 120.95727, 4732.7481, 10141.5652, 3943.944],
    [23.302, 121.33, 6638.6728, 11069.8219, 136],
    [22.627, 120.758, 3707.2168, 14807.9540, 2683.795],
    [22.62765, 120.30125, 1359.6658, 14796.9402, 3],
  ]) {
    const pixel = dtmPixel(lat, lon)
    assert.ok(Math.hypot(pixel.x - x, pixel.y - y) < 0.001)
    requests.length = 0
    const terrain = await loadTaiwanTerrain(base.href, lat, lon, signal)
    assert.equal(terrain.complete, true)
    assert.ok(Math.abs(terrain.sample(lat, lon, 13) - h) < 0.03)
    assert.ok(requests.length < 32)
    requests.length = 0
    await loadTaiwanTerrain(base.href, lat, lon, signal)
    assert.equal(requests.length, 0)
  }
  const lat = 23.82206446, lon = 121.08343065
  const seam = await loadTaiwanTerrain(base.href, lat, lon, signal)
  for (const dy of [-1e-7, 1e-7]) {
    for (const dx of [-1e-7, 1e-7]) {
      assert.ok(Math.abs(seam.sample(lat + dy, lon + dx, 12) - 1335) < 0.02)
    }
  }
})

test('missing, corrupt and cancelled tiles never become zero elevation', async t => {
  const controller = new AbortController()
  let n = 0
  t.mock.method(globalThis, 'fetch', async () => ++n % 2
    ? new Response('invalid')
    : new Response(null, { status: 404 }))
  const load = () => loadTaiwanTerrain('https://example.invalid/', 24.14217, 121.28422, controller.signal)
  assert.equal(await load(), null)
  assert.ok(n > 0)
  controller.abort()
  n = 0
  assert.equal(await load(), null)
  assert.equal(n, 0)
  for (const z of [9, 10, 11, 12, 13]) {
    const { tx, ty } = latLonToTileFloat(24.51081, 121.01243, z)
    assert.equal(intersectsDtmVoid({ z, x: Math.floor(tx), y: Math.floor(ty) }), true)
  }
})

test('near and far shells cannot use the summit itself or terrain behind it', () => {
  assert.equal(OCCLUSION_SHELL_KM[0], 0.12)
  assert.equal(OCCLUSION_SHELL_KM.at(-1), 120)
  for (let i = 1; i < OCCLUSION_SHELL_KM.length; i++) {
    const previous = OCCLUSION_SHELL_KM[i - 1]
    const current = OCCLUSION_SHELL_KM[i]
    assert.ok(current > previous)
    if (previous >= 9) assert.ok(current - previous <= 0.01 * current + 0.2)
  }
  const h = {
    stepDeg: 180,
    occlusionShellRadiiKm: [0.14, 0.24, 1, 19.3, 20],
    occlusionShells: [2, 10, 12, 20, 25].map(angle => Float32Array.of(angle, angle)),
  }
  assert.equal(isPeakOccluded(h, 359, 3, 250), false)
  assert.equal(isPeakOccluded(h, 359, -3, 250), true)
  assert.equal(isPeakOccluded(h, 0, 15, 20000), false)
  assert.equal(isPeakOccluded(h, 0, 8, 20000), true)
})

test('empty rays cannot create coastline cliffs or turn a missing peak profile into a tower', () => {
  const band = Float32Array.of(4, -45, 6, 8)
  assert.equal(sampleHorizonBand(band, 90, 0), 4)
  assert.equal(sampleHorizonBand(band, 90, 45), -45)
  assert.equal(sampleHorizonBand(band, 90, 135), -45)
  assert.equal(sampleHorizonBand(band, 90, 315), 6)
  const candidates = computePeakCandidates([
    { id: 'near', la: 24.005, lo: 121, e: 1400 },
    { id: 'far', la: 24.05, lo: 121, e: 1600 },
  ], { lat: 24, lon: 121, ele: 1000 }, 80,
  { eyeEle: 1000, stepDeg: 90, maxAngles: new Float32Array(4).fill(-45) })
  assert.equal(candidates.find(c => c.peak.id === 'far').occluded, false)
})

test('worker traces near spires, distant blockers and monotonic shells on real tiles', async t => {
  const worker = {}
  globalThis.self = worker
  t.after(() => { delete globalThis.self })
  const remote = []
  t.mock.method(globalThis, 'fetch', async url => {
    if (String(url).startsWith('file:')) return new Response(readFileSync(new URL(url)))
    remote.push(url)
    return new Response(null, { status: 503 })
  })
  await import('../src/workers/terrain.worker.ts')
  for (const [id, visible, hidden] of [
    ['songxuelou', ['合歡尖山', '合歡東峰', '合歡山主峰'], ['合歡山北峰', '合歡西峰', '文迷山']],
    ['qixingshan', ['七星山東峰', '大屯山'], ['坡內坑山']],
    ['xiangshan', ['拇指山'], ['清風崙']],
    ['ogasawara', ['大塔山'], ['砂連山']],
    ['yushan-main', ['玉山東峰'], ['赤門溪山東峰', '楓樹林山']],
  ]) {
    const v = TAIWAN_PRESETS.find(p => p.id === id)
    let h
    remote.length = 0
    worker.postMessage = (msg, transfer) => { h = structuredClone(msg, { transfer }) }
    await worker.onmessage({ data: { ...v, requestId: 1, eyeEle: v.ele, dtmBase: base.href } })
    assert.equal(h.status, 'ready')
    assert.equal(h.stepDeg, 0.5)
    assert.ok(remote.length < 10)
    const candidates = computePeakCandidates(peaks, v, 80, h)
    for (const name of [...visible, ...hidden]) {
      const c = candidates.find(c => c.peak.n === name)
      assert.equal(c?.occluded, hidden.includes(name), name)
    }
    for (let bin = 0; bin < h.bins; bin++) {
      let last = -45
      for (const shell of h.occlusionShells) {
        assert.ok(shell[bin] >= last && shell[bin] <= h.maxAngles[bin])
        last = shell[bin]
      }
      assert.equal(h.maxAngles[bin], Math.max(...h.bandAngles.map(b => b[bin])))
    }
  }

  // At 8.7 km from Xueshan the tip of Daba fills only a few regular rays.
  let tele
  worker.postMessage = (msg, transfer) => { tele = structuredClone(msg, { transfer }) }
  await worker.onmessage({ data: {
    lat: 24.383226, lon: 121.232651, eyeEle: 3874,
    telephoto: true, dtmBase: base.href, requestId: 2,
  } })
  assert.equal(tele.bins, 2880)
  assert.equal(tele.stepDeg, 0.125)
  const angle = az => sampleHorizonBand(tele.bandAngles[2], tele.stepDeg, az)
  assert.ok(angle(17.21) - angle(16.6) > 0.7)
  assert.ok(angle(17.21) - angle(17.65) > 0.25)
})
