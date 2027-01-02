import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { computePeakCandidates, EARTH_RADIUS_M, elevationAngleDeg } from '../src/lib/geo.ts'

const { peaks } = JSON.parse(readFileSync(new URL('../public/data/peaks-tw.json', import.meta.url)))
const yushan = { lat: 23.48281389, lon: 120.95970833, ele: 3734 }

test('from Yushan North, nearby ridges outrank distant foothills before and after DEM loads', async t => {
  const worker = {}
  globalThis.self = worker
  t.after(() => { delete globalThis.self })
  t.mock.method(globalThis, 'fetch', async url => String(url).startsWith('file:')
    ? new Response(readFileSync(new URL(url)))
    : new Response(null, { status: 503 }))
  await import('../src/workers/terrain.worker.ts')
  let horizon
  worker.postMessage = msg => { horizon = msg }
  await worker.onmessage({ data: {
    ...yushan, requestId: 1, eyeEle: yushan.ele, dtmBase: new URL('../public/dtm/2025/', import.meta.url).href,
  } })
  assert.equal(horizon.status, 'ready')
  for (const h of [null, horizon]) {
    const candidates = computePeakCandidates(peaks, yushan, 80, h)
    for (const name of ['新望嶺', '四溪山']) {
      const near = candidates.find(c => c.peak.n === name)
      assert.equal(near.occluded, false)
      assert.equal(near.lowVisibility, false)
      for (const id of ['x70', 'x73', 'x69']) {
        const far = candidates.find(c => c.peak.id === id)
        assert.equal(far.occluded, false, far.peak.n)
        assert.equal(far.lowVisibility, true, far.peak.n)
        assert.ok(near.score > far.score, name + ' > ' + far.peak.n)
      }
    }
  }
})

test('小百岳 priority survives lowland views and nearby hills even from above', () => {
  for (const [ele, latitude] of [[50, 0.5], [3000, 0.06]]) {
    const [first] = computePeakCandidates([
      { id: 'hill', la: latitude, lo: 0, e: 800, t: 'x' },
      { id: 'other', la: latitude, lo: 0.01, e: 1600 },
    ], { lat: 0, lon: 0, ele }, 80, null)
    assert.equal(first.peak.id, 'hill')
    assert.equal(first.lowVisibility, false)
  }
})

test('only known foreground ridges affect clearance, independently of occlusion tolerance', () => {
  const angle = elevationAngleDeg(1000, 2000, EARTH_RADIUS_M * Math.PI / 360)
  const records = [
    { id: 'grazing', la: 0.5, lo: 0, e: 2000 },
    { id: 'clear', la: 0, lo: 0.5, e: 2000 },
    { id: 'unknown', la: -0.5, lo: 0, e: 2000 },
    { id: 'landmark', la: 0, lo: -0.5, e: 2000, landmark: true },
  ]
  const candidates = computePeakCandidates(records, { lat: 0, lon: 0, ele: 0 }, 80, {
    eyeEle: 1000, stepDeg: 90, occlusionShellRadiiKm: [50, 55],
    occlusionShells: [
      Float32Array.of(angle + 0.05, angle - 0.6, -45, angle + 0.05),
      new Float32Array(4).fill(10),
    ],
  })
  assert.deepEqual(candidates.map(c => c.peak.id), ['landmark', 'clear', 'unknown', 'grazing'])
  assert.deepEqual(candidates.filter(c => c.lowVisibility).map(c => c.peak.id), ['grazing'])
  assert.ok(candidates.every(c => !c.occluded))
})
