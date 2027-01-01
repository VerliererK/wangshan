import assert from 'node:assert/strict'
import test from 'node:test'
import { computeCroppedHfov, resolveExportDimensions } from '../src/lib/exporter.ts'

test('small originals preserve the whole photo and calibrated horizontal FOV', () => {
  for (const [w, h] of [[600, 400], [400, 600], [1280, 480], [4000, 3000]]) {
    const { width, height } = resolveExportDimensions('original', w, h)
    assert.equal(width / height, w / h)
    assert.ok(Math.max(width, height) <= 1920)
    assert.ok(Math.abs(computeCroppedHfov(30.6, w, h, width, height) - 30.6) < 1e-8)
  }
})
