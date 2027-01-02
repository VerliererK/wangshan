import assert from 'node:assert/strict'
import test from 'node:test'
import { exportScale } from '../src/lib/exporter.ts'
import { photoLabelLayout } from '../src/lib/photoLabels.ts'
import { renderPeakScene } from '../src/lib/renderer.ts'

function summit(x, y, landmark = false) {
  return { x, y, candidate: { peak: { n: '山', landmark }, occluded: false } }
}

function arrange(style, points, width, height = 26) {
  const plan = photoLabelLayout(points, 700, 405, 1, { style })
  const labels = []
  for (const pin of plan.trials()) {
    const position = plan.place(pin, width, height)
    if (position) labels.push({ pin, ...position })
  }
  return labels
}

test('space, name length and summit distribution control the density of each photo style', () => {
  const row = gap => Array.from({ length: 12 }, (_, i) => summit(35 + i * gap, 220 + 8 * (i % 3)))
  for (const style of ['capsule', 'editorial']) {
    const short = arrange(style, row(55), 75).length
    const long = arrange(style, row(55), 220).length
    const clustered = arrange(style, row(25), 75).length
    assert.ok(3 <= long && long < short && short <= 8)
    assert.ok(3 <= clustered && clustered < short)
    assert.equal(arrange(style, row(55).slice(0, 2), 75).length, 2)
  }
})

test('parallel -45° capsules can share screen bounds without overlapping text', () => {
  const labels = arrange('capsule', [summit(100, 240), summit(160, 240)], 150)
  assert.equal(labels.length, 2)
  const [a, b] = labels
  assert.ok(a.diagonal && b.diagonal)
  assert.ok(a.rect.x + a.rect.w > b.rect.x)
  assert.equal(a.end.y, b.end.y)
  assert.ok(a.end.y < a.pin.y)
})

test('narrow crops keep diagonal labels on the summit at either edge, clear of the HUD', () => {
  for (const x of [8, 367]) {
    for (const hud of [undefined, [{ x: 0, y: 0, w: 375, h: 72 }]]) {
      const pin = summit(x, 90, true)
      const plan = photoLabelLayout([pin], 375, 667, 1, { style: 'capsule' }, 1, hud)
      const position = plan.place(pin, 268, 26)
      assert.ok(position?.diagonal)
      const { rect, end } = position
      assert.ok(rect.x >= 7.99 && rect.x + rect.w <= 367.01)
      assert.ok(rect.y >= (hud ? 72 : 9.99) && rect.y + rect.h <= 657)
      assert.ok(Math.hypot(end.x - x, end.y - pin.y) >= 10)
    }
  }
})

test('adjacent landmarks with little sky keep separate vertical leaders below the skyline', () => {
  const labels = arrange('capsule', [summit(440, 43, true), summit(539, 38, true)], 108)
  assert.equal(labels.length, 2)
  for (const { pin, diagonal, end } of labels) {
    assert.ok(diagonal && end.y > pin.y)
    assert.equal(end.x, pin.x)
  }
})

test('a summit under the first choice of leader remains clear, even before it is labelled', () => {
  const primary = summit(300, 150, true)
  const neighbour = summit(300, 130)
  for (const style of ['capsule', 'editorial']) {
    const [label] = arrange(style, [neighbour, primary], 110)
    assert.equal(label.pin.candidate, primary.candidate)
    assert.ok(label.pin.primary)
    assert.ok(label.end.x !== primary.x || label.end.y > primary.y)
  }
})

test('crowded labels leave peaks and other leaders clear in both styles', () => {
  const points = [summit(500, 110, true), summit(600, 120, true), summit(430, 145, true),
    summit(401, 155), summit(383, 179), summit(9, 145), summit(80, 15)]
  for (const style of ['capsule', 'editorial']) {
    const labels = arrange(style, points, 148)
    assert.equal(labels.filter(l => l.pin.candidate.peak.landmark).length, 3)
    for (const { rect, diagonal, end, pin } of labels) {
      assert.equal(diagonal, style === 'capsule')
      const clear = ({ x, y }) => {
        const dx = x - rect.x - rect.w / 2, dy = y - rect.y - rect.h / 2
        return diagonal
          ? Math.abs(dx - dy) * Math.SQRT2 > 148 || Math.abs(dx + dy) * Math.SQRT2 > 26
          : Math.abs(dx) > rect.w / 2 || Math.abs(dy) > rect.h / 2
      }
      assert.ok(points.every(clear))
      for (const other of labels) {
        if (other.pin === pin) continue
        const side = p => (p.x - pin.x) * (end.y - pin.y) - (p.y - pin.y) * (end.x - pin.x)
        const opposite = p => (p.x - other.pin.x) * (other.end.y - other.pin.y) -
          (p.y - other.pin.y) * (other.end.x - other.pin.x)
        assert.ok(side(other.pin) * side(other.end) >= 0 || opposite(pin) * opposite(end) >= 0)
        for (let i = 0; i <= 100; i++) {
          assert.ok(clear({
            x: other.pin.x + i * (other.end.x - other.pin.x) / 100,
            y: other.pin.y + i * (other.end.y - other.pin.y) / 100,
          }))
        }
      }
    }
  }
})

// A photo with no readable pixels exercises the renderer's fallback ink.
// Use deterministic font metrics without requiring a browser.
function render(t, style, width, height, name, type = undefined, live = false) {
  if (!globalThis.HTMLImageElement) {
    globalThis.HTMLImageElement = class {}
    t.after(() => { delete globalThis.HTMLImageElement })
  }
  const sizes = new Set()
  const angles = []
  const fills = []
  const ctx = {
    save() {}, restore() {}, clearRect() {}, beginPath() {}, stroke() {}, fill() {},
    moveTo() {}, lineTo() {}, arc() {}, arcTo() {}, closePath() {}, clip() {},
    fillText() {}, strokeText() {}, translate() {},
    rotate(angle) { angles.push(angle) },
    fillRect() { fills.push(this.fillStyle) },
    createLinearGradient: () => ({ addColorStop() {} }),
    measureText(text) {
      const size = parseFloat(this.font.split(' ')[1])
      if (text === name) sizes.add(size)
      return { width: Array.from(text).length * size * 0.6 }
    },
  }
  const candidate = { peak: { id: 'main', n: name, e: 3952, t: type }, bearingDeg: 0, elevAngleDeg: 0 }
  const labels = renderPeakScene({
    ctx, width, height, uiScale: live ? 1 : exportScale(width, height),
    projection: { headingDeg: 0, pitchDeg: 0, rollDeg: 0, hfovDeg: 65 },
    options: { style, showCaptionBar: true, showElevation: true },
    photoSource: live ? null : { width: 0, height: 0 },
    avoidLiveHud: live,
    candidates: [{ ...candidate, peak: { id: 'hidden', n: '隱藏山', e: 3950 } }, candidate],
    hiddenPeakIds: new Set(['hidden']),
  })
  assert.deepEqual(labels.map(l => l.candidate.peak.id), ['main'])
  assert.deepEqual(angles, style === 'capsule' ? [-Math.PI / 4] : [])
  assert.equal(!!labels[0].diagonalHeight, style === 'capsule')
  return { label: labels[0], sizes, fills }
}

test('photo and live capsules share bright gold, green and cyan metadata fills', t => {
  for (const live of [false, true]) {
    for (const [type, color] of [['b', '#d4a853'], ['x', '#34b88d'], [undefined, '#1bb0c2']]) {
      const { fills } = render(t, 'capsule', 375, 667, '中央山', type, live)
      assert.equal(fills[0], color)
    }
  }
})

test('an enabled caption preserves a central summit on a 5:1 panorama', t => {
  for (const style of ['capsule', 'editorial']) {
    const { label } = render(t, style, 1920, 384, '中央山')
    assert.equal(label.anchorX, 960)
    assert.equal(label.anchorY, 192)
    assert.ok(label.hitY + label.hitH < label.anchorY)
  }
})

test('an oversized primary name retries at the standard size after another peak is hidden', t => {
  for (const style of ['capsule', 'editorial']) {
    const name = style === 'capsule' ? 'Monte Bellavista Centro-Occidentale II' : 'Monte Bellavista Centro-Occidentale'
    const { label, sizes } = render(t, style, 1080, 1080, name)
    assert.equal(sizes.size, 2)
    assert.ok(label && label.hitX > 0 && label.hitX + label.hitW < 1080)
  }
})
