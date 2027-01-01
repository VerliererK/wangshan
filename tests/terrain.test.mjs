import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { grids, size } from '../src/data/dtm/index.ts'
import { TAIWAN_PRESETS } from '../src/data/presets.ts'
import { createTerrainSampler } from '../src/lib/localTerrain.ts'
import { computePeakCandidates, sampleHorizonBand } from '../src/lib/geo.ts'
import { projectToScreen } from '../src/lib/renderer.ts'

test('DTM interpolates 20 m posts and blends into the surrounding terrain', () => {
  const grid = { lat: 0, lon: 0, x: 0, y: 0, xLon: 1, yLat: 1, xLat: 0, yLon: 0 }
  const buffer = new ArrayBuffer(size * size * 2)
  const view = new DataView(buffer)
  for (let i = 0; i < size * size; i++) view.setUint16(i * 2, 10000, true)
  view.setUint16((10 * size + 10) * 2, 12000, true)
  const sample = createTerrainSampler(grid, buffer, () => 500)
  assert.equal(sample(10.5, 10.5, 13), 1050)
  assert.equal(sample(30, 2.5, 13), 750)
  assert.equal(sample(size, 20, 13), 500)
  assert.throws(() => createTerrainSampler(grid, new ArrayBuffer(8), () => null))
})

test('local DTM supplies near ridges and visible summit markers without the network', async (t) => {
  const peaks = JSON.parse(readFileSync(new URL('../public/data/peaks-tw.json', import.meta.url))).peaks
  const curated = JSON.parse(readFileSync(new URL('../scripts/curated-taiwan-peaks.json', import.meta.url)))
  const worker = {}
  globalThis.self = worker
  t.after(() => { delete globalThis.self })
  t.mock.method(globalThis, 'fetch', async (url) => {
    if (grids.some(g => g.url.href === url.href)) return new Response(readFileSync(url))
    return new Response(null, { status: 503 })
  })
  await import('../src/workers/terrain.worker.ts')
  async function terrain(id) {
    const viewpoint = TAIWAN_PRESETS.find(v => v.id === id)
    let result
    worker.postMessage = (msg) => { result = msg }
    await worker.onmessage({ data: { ...viewpoint, eyeEle: viewpoint.ele, requestId: 1 } })
    return { viewpoint, result }
  }
  for (const [id, headingDeg, pitchDeg, hfovDeg, rollDeg, width, height, anchors] of [
    ['zhongba-trail', 194.4, -1.3, 64.1, -0.7, 1280, 720, [['大霸尖山', 293, 143], ['小霸尖山', 961, 299]]],
    ['yushan-north', 182.6, -5.6, 30.6, 1.2, 600, 400, [['玉山主峰', 371, 42]]],
  ]) {
    const { viewpoint, result } = await terrain(id)
    assert.equal(result.status, 'ready')
    const candidates = computePeakCandidates(peaks, viewpoint, 80, result)
    for (const [name, x, y] of anchors) {
      const c = candidates.find(item => item.peak.n === name)
      const source = curated.find(p => p.n === name)
      assert.deepEqual([c.peak.la, c.peak.lo], [source.la, source.lo])
      assert.equal(c.occluded, false, name)
      const camera = { headingDeg, pitchDeg, hfovDeg, rollDeg }
      const project = el => projectToScreen(c.bearingDeg, el, camera, width, height)
      const marker = project(c.elevAngleDeg)
      const ridge = project(sampleHorizonBand(result.maxAngles, result.stepDeg, c.bearingDeg))
      assert.ok(Math.hypot(marker.x - x, marker.y - y) < 10, name + ' marker')
      assert.ok(Math.abs(ridge.y - y) < 16, name + ' ridge at ' + ridge.y)
    }
  }
  assert.equal((await terrain('songxuelou')).result.status, 'fallback')
})
