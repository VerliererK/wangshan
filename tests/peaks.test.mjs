import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { TAIWAN_PRESETS } from '../src/data/presets.ts'
import { computePeakCandidates } from '../src/lib/geo.ts'

const { peaks, count } = JSON.parse(readFileSync(new URL('../public/data/peaks-tw.json', import.meta.url)))

test('both nearby Daba summits get label space before the distant Xueshan range', () => {
  const viewpoint = TAIWAN_PRESETS.find(p => p.id === 'zhongba-trail')
  const peaksInFrame = peaks.filter(p => ['大霸尖山', '小霸尖山', '雪山主峰'].includes(p.n))
  const candidates = computePeakCandidates(peaksInFrame, viewpoint, 80, null)
  assert.deepEqual(candidates.map(c => c.peak.n), ['大霸尖山', '小霸尖山', '雪山主峰'])
})

test('the published dataset retains distinct OSM nodes for all tagged summits', () => {
  assert.equal(peaks.length, count)
  assert.ok(count > 4000)
  assert.equal(new Set(peaks.map(p => p.id)).size, count)
  const ids = new Set()
  for (const peak of peaks) {
    const osmId = peak.osmId ?? (peak.id.startsWith('o') ? Number(peak.id.slice(1)) : undefined)
    if (peak.t) assert.ok(Number.isInteger(osmId), peak.n)
    if (!osmId) continue
    assert.ok(!ids.has(osmId), peak.n)
    ids.add(osmId)
  }
  for (const tag of ['b', 'x']) assert.equal(peaks.filter(p => p.t === tag).length, 100)
})

test('survey markers, local aliases and homonymous peaks keep their own coordinates', () => {
  for (const [id, la, lo] of [
    ['b54', 24.35778, 121.25133], ['b65', 23.58672, 121.15326],
    ['b68', 23.59101, 121.05715], ['e16', 25.10636, 121.86594],
    ['x12', 25.05090, 121.66815], ['x56', 23.59001, 120.62314],
    ['x98', 26.15015, 119.92345], ['x99', 24.46164, 118.41767],
  ]) {
    const p = peaks.find(p => p.id === id)
    assert.ok(Math.hypot(p.la - la, p.lo - lo) < 0.0002, p.n)
  }
})
