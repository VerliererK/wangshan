import assert from 'node:assert/strict'
import test from 'node:test'
import { hitTestLabel } from '../src/lib/labelHitTest.ts'
import { drawCaption, wrapCaptionName } from '../src/lib/caption.ts'
import { exportScale } from '../src/lib/exporter.ts'

test('overlapping diagonal bounding boxes hit the displayed capsule across preview sizes', () => {
  const a = { hitX: 200, hitY: 300, hitW: 160, hitH: 160, diagonalHeight: 30, anchorX: 210, anchorY: 530 }
  const b = { ...a, hitX: 260, anchorX: 270 }
  for (const [sx, sy] of [[1, 1], [0.32, 0.321], [0.15, 0.149]]) {
    const tap = (x, y) => hitTestLabel([a, b], x * sx, y * sy, sx, sy)
    assert.equal(tap(300, 360), a)
    assert.equal(tap(300, 420), b)
    assert.equal(tap(208, 310), undefined)
    assert.equal(tap(270, 530), b)
  }
})

test('label text wins over a nearby summit and pin radius stays in CSS pixels', () => {
  const a = { hitX: 30, hitY: 120, hitW: 100, hitH: 20, anchorX: 60, anchorY: 200 }
  const b = { ...a, hitY: 190, anchorX: 60, anchorY: 310 }
  assert.equal(hitTestLabel([a, b], 15, 50, 0.25, 0.25), b)
  assert.equal(hitTestLabel([a, b], 15, 92, 0.25, 0.25), b)
  assert.equal(hitTestLabel([a, b], 15, 94, 0.25, 0.25), undefined)
})

test('caption names wrap at words or character boundaries, with ellipsis only after two lines', () => {
  const fits = text => Array.from(text).length <= 6
  assert.deepEqual(wrapCaptionName('玉山北峰', fits), ['玉山北峰'])
  assert.deepEqual(wrapCaptionName('Monte Rosa', fits), ['Monte', 'Rosa'])
  assert.deepEqual(wrapCaptionName('玉山北峰氣象站', fits), ['玉山北峰氣象', '站'])
  assert.deepEqual(wrapCaptionName('玉山北峰旁📷測試很長的觀景點', fits), ['玉山北峰旁📷', '測試很長的…'])
})

test('caption keeps altitude, direction and date in bounds for a long location', () => {
  for (const [w, h] of [[1080, 1920], [1920, 1080], [1080, 1080], [720, 1680]]) {
    const scale = exportScale(w, h)
    const rows = []
    const ctx = {
      save() {}, restore() {}, fillRect() {},
      createLinearGradient: () => ({ addColorStop() {} }),
      measureText(text) { return { width: Array.from(text).length * parseFloat(this.font.split(' ')[1]) * 0.6 } },
      fillText(text, x, y, maxWidth) {
        const width = Math.min(this.measureText(text).width, maxWidth ?? w)
        const left = this.textAlign === 'right' ? x - width : x
        assert.ok(left >= 0 && left + width <= w && y >= h - 74 * scale && y < h)
        rows.push(text)
      },
    }
    drawCaption(ctx, w, h, scale, 359.9, { name: 'A long place name '.repeat(12), ele: 3952 }, 3952, '2027.01.01', 1)
    assert.equal(rows.length, 4)
    assert.match(rows[2], /…$/)
    assert.equal(rows[3], '3,952m  ·  N 0°  ·  2027.01.01')
  }
})
