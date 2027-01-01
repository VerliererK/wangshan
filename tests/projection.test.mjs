import assert from 'node:assert/strict'
import test from 'node:test'
import { projectToScreen, renderPeakScene } from '../src/lib/renderer.ts'

const camera = { headingDeg: 350, pitchDeg: 0, rollDeg: 0, hfovDeg: 90 }
const close = (actual, expected) => assert.ok(Math.abs(actual - expected) < 1e-8)

test('off-axis elevation scales with depth across north', () => {
  const p = projectToScreen(35, 30, camera, 800, 600)
  close(p.x, 800)
  close(p.y, 300 - 400 * Math.sqrt(2 / 3))
})

test('the level horizon remains straight under pitch and small roll', () => {
  const tilted = { ...camera, pitchDeg: 20, rollDeg: 0.2 }
  const roll = tilted.rollDeg * Math.PI / 180
  for (const az of [320, 350, 20]) {
    const p = projectToScreen(az, 0, tilted, 375, 812)
    close((p.x - 187.5) * Math.sin(roll) + (p.y - 406) * Math.cos(roll),
      187.5 * Math.tan(20 * Math.PI / 180))
  }
})

test('pitch affects horizontal perspective and rejects rays behind camera', () => {
  const tilted = { ...camera, pitchDeg: 45 }
  const p = projectToScreen(20, 0, tilted, 800, 600)
  close(p.x, 400 + 400 * Math.sqrt(2 / 3))
  assert.equal(projectToScreen(350, -50, tilted, 800, 600).inFront, false)
})

test('a summit just outside a square crop cannot leave a side label in the export', () => {
  const candidates = [[35.5, 0], [304.5, 0], [350, 45.5], [350, -45.5]].map(([bearingDeg, elevAngleDeg]) => ({
    peak: { id: 'cima', n: 'Cima Grande', e: 2999, landmark: true },
    bearingDeg, elevAngleDeg, distanceM: 2016, occluded: false,
  }))
  const ctx = { clearRect() {}, measureText() { assert.fail('outside labels should be culled before layout') } }
  for (const style of ['capsule', 'editorial']) {
    const placed = renderPeakScene({
      ctx, width: 400, height: 400, projection: camera, candidates,
      horizon: null, paintBackdrop: false, options: { style },
    })
    assert.deepEqual(placed, [])
  }
})
