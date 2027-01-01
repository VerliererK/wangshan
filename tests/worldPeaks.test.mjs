import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import test from 'node:test'
import { crc32, gzipSync, gunzipSync } from 'node:zlib'
import world from '../src/data/peaks-world.json' with { type: 'json' }
import { ALL_PRESETS, PRESET_GROUPS, TAIWAN_PRESETS } from '../src/data/presets.ts'
import { computePeakCandidates, formatCoordinates, geoOffsetM } from '../src/lib/geo.ts'
import { inTaiwanCatalog, peakSearchKey } from '../src/lib/peakIndex.ts'
import { loadLookup, loadPeakFiles, lookupFile, peakFilesNear } from '../src/lib/peaks.ts'
import { findViewpoints, nearestPresetGroup, parseLatLonInput, photoSpotName } from '../src/lib/viewpoints.ts'

const root = new URL('../public/data/world/', import.meta.url)
const bytes = name => readFileSync(new URL(name, root))
const unpack = name => JSON.parse(gunzipSync(bytes(name)))
const near = (lat, lon, km = 80) => peakFilesNear(lat, lon, km).flatMap(unpack)

test('published cells match the manifest, with unique overseas OSM nodes in bounds', () => {
  const files = [...world.cells.map(c => c.file), ...world.search]
  assert.deepEqual(files.sort(), readdirSync(root).filter(name => name.endsWith('.peaks')).sort())
  assert.equal(world.search.length, 256)
  for (const name of files) {
    assert.ok(name.endsWith('-' + crc32(bytes(name)).toString(16) + '.peaks'), name)
  }
  const ids = new Set()
  for (const { file, bounds: [s, w, n, e], count } of world.cells) {
    const peaks = unpack(file)
    assert.ok(count > 0 && count <= 3200)
    assert.equal(peaks.length, count)
    for (const peak of peaks) {
      assert.ok(/^o\d+$/.test(peak.id) && !ids.has(peak.id), peak.id)
      ids.add(peak.id)
      assert.ok(peak.n.trim() && peak.e > 0 && peak.e <= 8849 && !peak.t, peak.id)
      assert.ok(peak.la >= s && peak.la <= n && peak.lo >= w && peak.lo <= e, peak.id)
      assert.ok(!inTaiwanCatalog(peak.la, peak.lo), peak.id)
    }
  }
  assert.ok(ids.size > 450000)
  assert.equal(ids.size, world.count)
})

test('Taiwan stays local. Nearby cells on either side of a seam are included', () => {
  for (const spot of TAIWAN_PRESETS) {
    assert.deepEqual(peakFilesNear(spot.lat, spot.lon, 120), ['peaks-tw.json'])
  }
  for (const p of [[24.45, 118.41], [26.15, 119.95]]) {
    assert.deepEqual(peakFilesNear(...p, 80), ['peaks-tw.json'])
  }
  assert.ok(peakFilesNear(24, 122.1, 80).includes('peaks-tw.json'))
  const dateline = peakFilesNear(-16, 179.99, 120)
  const bounds = world.cells.filter(c => dateline.includes(c.file)).map(c => c.bounds)
  assert.ok(bounds.some(b => b[1] < -178))
  assert.ok(bounds.some(b => b[3] > 178))
  assert.deepEqual(peakFilesNear(-16, -179.99, 120), dateline)
  for (const spot of ALL_PRESETS.slice(TAIWAN_PRESETS.length)) {
    const files = peakFilesNear(spot.lat, spot.lon, 120)
    assert.ok(files.length > 0 && files.length < 24 && !files.includes('peaks-tw.json'))
    assert.ok(files.reduce((sum, name) => sum + bytes(name).length, 0) < 1024 * 1024)
    assert.ok(PRESET_GROUPS[nearestPresetGroup(spot)].spots.includes(spot))
  }
})

test('Fuji uses the summit, Tre Cime retains three tips and Khumbu includes both sides of the border', () => {
  const japan = near(35.52327, 138.74654)
  const summit = japan.filter(p => p.e >= 3775 && geoOffsetM(35.36068, 138.72735, p.la, p.lo).dist < 1000)
  assert.equal(summit.length, 1)
  assert.equal(summit[0].id, 'o873531353')
  assert.equal(summit[0].n, '富士山')
  assert.ok(summit[0].a.includes('剣ヶ峰'))
  const dolomites = near(46.63694, 12.31049)
  const khumbu = near(27.9958, 86.82844)
  for (const [catalog, name, ele, lat, lon] of [
    [japan, '富士山', 3776, 35.36068, 138.72735],
    [dolomites, 'Cima Grande', 2999, 46.61944, 12.30254],
    [dolomites, 'Cima Piccola', 2857, 46.61939, 12.30613],
    [dolomites, 'Cima Ovest', 2973, 46.6195, 12.297],
    [khumbu, '聖母峰', 8849, 27.98806, 86.92521],
    [khumbu, '洛子峰', 8516, 27.961, 86.933],
    [khumbu, '努子峰', 7864, 27.96737, 86.88696],
    [khumbu, 'Ama Dablam', 6814, 27.861, 86.861],
  ]) {
    const peak = catalog.find(p => p.n === name && p.e === ele && p.landmark)
    assert.ok(peak, name)
    assert.ok(geoOffsetM(lat, lon, peak.la, peak.lo).dist < 220, name)
  }
  const site = ALL_PRESETS.find(s => s.id === 'locatelli')
  const order = computePeakCandidates(dolomites, site, 5, null).map(c => c.peak.n)
  assert.ok(order.indexOf('Cima Piccola') < order.indexOf('Punta di Frida'))
  const trail = { lat: 46.62753, lon: 12.31108, ele: 2442 }
  const inPhoto = computePeakCandidates(dolomites, trail, 5, null)
    .filter(c => Math.abs(c.bearingDeg - 218) < 35)
  assert.deepEqual(inPhoto.slice(0, 3).map(c => c.peak.n).sort(), ['Cima Grande', 'Cima Ovest', 'Cima Piccola'])
  assert.equal(photoSpotName(46.63677, 12.31030, dolomites), '三尖峰山屋')
  assert.equal(photoSpotName(27.9957, 86.8286, khumbu), 'Kala Patthar')
})

test('a low foreground landmark leaves space for the higher summit on the skyline', () => {
  const trail = { lat: 27.985575, lon: 86.831453, ele: 5304 }
  const peaks = near(trail.lat, trail.lon, 5)
  const order = ridge => computePeakCandidates(peaks, trail, 5, {
    eyeEle: 5305.8, stepDeg: 0.5, maxAngles: new Float32Array(720).fill(ridge), occlusionShells: [],
  }).filter(c => c.peak.n === '普莫里峰' || c.peak.n === 'Kala Patthar').map(c => c.peak.n)
  // Kala Patthar is at 16.1°, Pumori at 28.4°. Only change the background ridge.
  assert.deepEqual(order(21), ['普莫里峰', 'Kala Patthar'])
  assert.deepEqual(order(15), ['Kala Patthar', '普莫里峰'])
})

test('other overseas cameras can use the same index, including southern and western hemispheres', () => {
  for (const [lat, lon, name] of [
    [-43.7, 170.1, /Aoraki|Mount Cook/], [-1.5, -78.8, /Chimborazo/],
    [63, -151, /Denali/], [46, 7.7, /馬特洪峰|Matterhorn/],
  ]) {
    const peaks = computePeakCandidates(near(lat, lon), { lat, lon, ele: 1000 }, 80, null)
    assert.ok(peaks.some(c => name.test(c.peak.n)), name.source)
  }
})

test('lookup matches prefixes, multilingual names and accents across geographic cells', async t => {
  const seen = []
  t.mock.method(globalThis, 'fetch', async url => {
    seen.push(url)
    return new Response(bytes(url.split('/').at(-1)))
  })
  assert.equal(lookupFile(peakSearchKey('山')), null)
  assert.equal(peakSearchKey('臺灣'), peakSearchKey('台灣'))
  assert.equal(peakSearchKey('Große Zinne'), peakSearchKey('GROSSE ZINNE'))
  for (const [query, name] of [
    ['Mt. Fuji', '富士山'], ['Mt.Fuji', '富士山'], ['剣ヶ峰', '富士山'],
    ['立山', '立山'], ['奧穗高岳', '奥穂高岳'], ['Drei Zinnen', 'Cima Grande'],
    ['Tre Cime', 'Cima Grande'], ['Secëda', 'Seceda 刀鋒山'], ['Marmolada', 'Marmolada'],
    ['聖母峰', '聖母峰'], ['珠峰', '聖母峰'], ['Everest', '聖母峰'],
    ['Ama Dablam', 'Ama Dablam'], ['阿瑪達布朗峰', 'Ama Dablam'], ['Mt. Everest', '聖母峰'],
  ]) {
    const file = lookupFile(peakSearchKey(query))
    const rows = await loadLookup(file, new AbortController().signal)
    assert.equal(seen.pop(), './data/world/' + file)
    const spots = findViewpoints(query, [], [], rows)
    assert.ok(spots.some(s => s.name === name), query)
    assert.equal(new Set(spots.map(p => p.id)).size, spots.length)
  }
  assert.deepEqual(findViewpoints('xyz', [], [], [['Axyz', 1, 2, 3]]), [])
  assert.equal(findViewpoints('EBC', [], [], [])[0].id, 'everest-base-camp')
  assert.equal(findViewpoints('富士山', [], [], [])[0].id, 'kawaguchiko')
  const station = { ...TAIWAN_PRESETS.find(p => p.id === 'yushan-north'), id: 'station', name: '玉山北峰氣象站' }
  const results = findViewpoints('玉山北峰', [station], [], [])
  assert.ok(results.some(s => s.id === 'station') && results.some(s => s.id === 'yushan-north'))
})

test('partial cells, corrupt gzip, cancellation, retry and memory hits never leak an unrelated peak', async t => {
  const signal = new AbortController().signal
  const hits = []
  let fail = true
  t.mock.method(globalThis, 'fetch', async (url, opts) => {
    const file = url.split('/').at(-1)
    hits.push(file)
    opts.signal.throwIfAborted()
    if (file === 'broken') return new Response('<html>')
    if (fail && file === 'missing') return new Response(null, { status: 404 })
    return new Response(gzipSync(JSON.stringify([{ id: file }])))
  })
  assert.deepEqual(await loadPeakFiles([], signal), { peaks: [], status: 'ready' })
  assert.deepEqual(await loadPeakFiles(['good', 'missing'], signal), { peaks: [{ id: 'good' }], status: 'partial' })
  assert.deepEqual(await loadPeakFiles(['broken'], signal), { peaks: [], status: 'error' })
  const cancelled = new AbortController()
  cancelled.abort()
  assert.deepEqual(await loadPeakFiles(['aborted'], cancelled.signal), { peaks: [], status: 'error' })
  fail = false
  assert.deepEqual(await loadPeakFiles(['good', 'missing'], signal), {
    peaks: [{ id: 'good' }, { id: 'missing' }], status: 'ready',
  })
  assert.equal(hits.filter(f => f === 'good').length, 1)
})

test('camera coordinates round trip with signs and hemispheres and reject ambiguous input', () => {
  for (const [lat, lon] of [[27.9958, 86.82844], [-43.7, 170.1], [-32.65, -70.01], [0, 0]]) {
    assert.deepEqual(parseLatLonInput(formatCoordinates(lat, lon, 5)), { lat, lon })
    assert.deepEqual(parseLatLonInput(lat + '，' + lon), { lat, lon })
    assert.deepEqual(parseLatLonInput(lat + ' ' + lon), { lat, lon })
  }
  for (const bad of ['91,0', '0,-181', '20E, 25S', '-20N, 32E', '20°40′N 85°18′E', 'a,b']) {
    assert.equal(parseLatLonInput(bad), null, bad)
  }
})
