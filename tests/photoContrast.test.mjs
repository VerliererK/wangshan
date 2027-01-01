import assert from 'node:assert/strict'
import test from 'node:test'
import { labelContrast } from '../src/lib/photoContrast.ts'

const map = {
  width: 200, height: 100,
  values: Float32Array.from({ length: 20000 }, (_, i) => i % 200 < 75 ? 1 : 0.02),
}

test('editorial ink follows local light, mixed terrain and centered crops at any DPI', () => {
  for (const scale of [1, 4]) {
    const sample = (x, width = 200) => labelContrast(map, width * scale, 100 * scale,
      { x: x * scale, y: 40 * scale, w: 20 * scale, h: 15 * scale })
    assert.deepEqual(sample(30), { dark: true, outline: false })
    assert.deepEqual(sample(110), { dark: false, outline: false })
    assert.deepEqual(sample(65), { dark: true, outline: true })
    assert.deepEqual(sample(30, 100), { dark: false, outline: false })
  }
})

test('no readable photo keeps light ink with a contrasting outline', () => {
  assert.deepEqual(labelContrast(null, 320, 240, { x: 0, y: 0, w: 20, h: 10 }), { dark: false, outline: true })
})
