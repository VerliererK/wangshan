import assert from 'node:assert/strict'
import test from 'node:test'
import { renderPeakScene } from '../src/lib/renderer.ts'

// Simulate the narrow cover crop of a wide source. Only the source field of
// view should change the eligibility of a low-visibility summit.
function displayed({ photoHfovDeg, options, candidate } = {}) {
  const ctx = {
    save() {}, restore() {}, clearRect() {}, beginPath() {}, stroke() {}, fill() {},
    moveTo() {}, lineTo() {}, arc() {}, arcTo() {}, closePath() {}, clip() {}, fillRect() {},
    fillText() {}, strokeText() {}, translate() {}, rotate() {},
    measureText: () => ({ width: 45 }),
  }
  const labels = renderPeakScene({
    ctx, width: 375, height: 812, photoHfovDeg,
    projection: { headingDeg: 0, pitchDeg: 0, rollDeg: 0, hfovDeg: 16 },
    options: { style: 'capsule', ...options },
    candidates: [{
      peak: { id: 'distant', n: '遠山', e: 900 }, bearingDeg: 0, elevAngleDeg: 0,
      distanceM: 65000, lowVisibility: true, ...candidate,
    }],
  })
  return labels.length
}

test('low-visibility peaks stay out of ordinary views and narrow crops even when space remains', () => {
  assert.equal(displayed(), 0)
  assert.equal(displayed({ photoHfovDeg: 65 }), 0)
  assert.equal(displayed({ photoHfovDeg: 20 }), 0)
  assert.equal(displayed({ photoHfovDeg: 16 }), 1)
  assert.equal(displayed({ candidate: { lowVisibility: false } }), 1)
})

test('explicit filters and telephoto views do not bypass other peak selection rules', () => {
  assert.equal(displayed({ options: { showOccluded: true } }), 1)
  assert.equal(displayed({ options: { baiyueOnly: true } }), 0)
  assert.equal(displayed({ photoHfovDeg: 16, candidate: { occluded: true } }), 0)
})
