#!/usr/bin/env node
/**
 * Build the on-demand ODbL gazetteer. Run separately from deployment:
 * npm run data:world [-- peaks.json volcanoes.json]
 */
import { mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, gzipSync } from 'node:zlib'
import { geoOffsetM } from '../src/lib/geo.ts'
import { inTaiwanCatalog, peakSearchKey, searchBucket } from '../src/lib/peakIndex.ts'

const root = fileURLToPath(new URL('../', import.meta.url))
const out = join(root, 'public/data/world')
const manifest = join(root, 'src/data/peaks-world.json')
const endpoints = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
]
const round = x => Math.round(x * 1e5) / 1e5

// Featured landmarks with their display names and common search aliases.
// Coordinates, heights and prominence always come from the corresponding node.
const names = new Map([
  [873531353, ['富士山', '富士山剣ヶ峰', 'Mount Fuji', '富士山劍峰']],
  [1851379301, ['立山', '大汝山', 'Tateyama']],
  [165028676, ['奥穂高岳', '奧穗高岳', '穗高岳', '穂高岳']],
  [582994395, ['槍ヶ岳', '槍岳', 'Yarigatake']],
  [11050889060, ['Cima Grande', 'Tre Cime di Lavaredo', 'Drei Zinnen', '三尖峰']],
  [2025315435, ['Cima Ovest', '三尖峰西峰']],
  [2025315453, ['Cima Piccola', '三尖峰小峰']],
  [534251275, ['Marmolada', 'Punta Penia', '馬爾莫拉達山']],
  [457032496, ['Seceda', '刀鋒山']],
  [164979149, ['聖母峰', '珠穆朗瑪峰', '珠峰', 'Everest', 'Sagarmatha']],
  [335376854, ['洛子峰', 'Lhotse']],
  [3696097628, ['努子峰', 'Nuptse', '努布策峰']],
  [477904058, ['Ama Dablam', '阿瑪達布朗峰', '阿瑪達布拉姆峰']],
  [565159946, ['馬卡魯峰', 'Makalu']],
  [2677892526, ['章子峰', 'Changtse']],
  [2677892533, ['普莫里峰', 'Pumori', '普莫里山']],
  [2677892528, ['孔布則峰', 'Khumbutse', '昆布策峰']],
  [2119333575, ['林禪峰', 'Lingtren']],
  [564117511, ['Kala Patthar', '卡拉帕塔', '卡拉帕塔峰']],
])
const nameTags = [
  'name', 'name:zh-Hant', 'name:zh', 'name:en', 'int_name', 'alt_name', 'alt_name:en',
  'alt_name:zh-Hant', 'name:ja-Latn', 'name:ja-Hira', 'name:it', 'name:de',
]

function validate(response, type) {
  const list = response.elements
  const tail = list?.at(-1)
  const minimum = type === 'peak' ? 450000 : 2500
  if (response.remark || !response.osm3s?.timestamp_osm_base || !Array.isArray(list) ||
      list.length <= minimum || tail.type !== 'count' || Number(tail.tags.nodes) !== list.length - 1) {
    throw new Error(`Incomplete OSM ${type} response`)
  }
  list.pop()
  if (list.some(el => el.type !== 'node' || el.tags?.natural !== type || !Number.isSafeInteger(el.id) ||
    !Number.isFinite(el.lat) || !Number.isFinite(el.lon) || Math.abs(el.lat) > 90 || Math.abs(el.lon) > 180)) {
    throw new Error(`Invalid OSM ${type} nodes`)
  }
  return response
}

async function getSource(type, file) {
  if (file) return validate(JSON.parse(readFileSync(file, 'utf8')), type)
  const query = `[out:json][timeout:150][maxsize:536870912];node["natural"="${type}"]["ele"]["name"];out body qt;out count;`
  for (const endpoint of endpoints) {
    try {
      const url = new URL(endpoint)
      url.searchParams.set('data', query)
      const res = await fetch(url, {
        signal: AbortSignal.timeout(180000),
        headers: {
          Accept: 'application/json, */*;q=0.8',
          'User-Agent': 'Wangshan-PWA/1.0 (+https://github.com/VerliererK/wangshan)',
        },
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      return validate(await res.json(), type)
    } catch (e) {
      console.warn(endpoint, e.message)
    }
  }
  throw new Error(`No complete OSM ${type} response, keeping existing snapshot`)
}

// OSM ele is in metres. Skip ambiguous units, lists, decimal commas and invalid readings.
function elevation(raw) {
  const meters = /^([0-9]+(?:\.[0-9]+)?)\s*m?$/i.exec(raw?.trim() ?? '')
  const value = meters ? Math.round(Number(meters[1])) : 0
  return value > 0 && value <= 8849 ? value : 0
}

function record({ id, lat, lon, tags }) {
  const e = elevation(tags.ele)
  const la = round(lat), lo = round(lon)
  if (!e || inTaiwanCatalog(la, lo)) return
  const labels = names.get(id)
  const local = tags.name?.trim()
  if (!local || /^\d+(?:\.\d+)?\s*m?$/i.test(local)) return
  // Short local labels fit mobile photos. Keep alternate scripts for search.
  const italian = la > 45 && la < 47.1 && lo > 10 && lo < 13.5 && tags['name:it']
  const japanese = la > 24 && la < 46 && lo > 123 && lo < 146 && /[\p{Script=Han}\p{Script=Katakana}\p{Script=Hiragana}]/u.test(local)
  const n = (labels?.[0] || (japanese && local) || tags['name:zh-Hant'] ||
    italian || tags['name:en'] || local).trim()
  if (!n || n.length > 90) return
  const p = elevation(tags.prominence)
  const aliases = [...new Set([...(labels ?? []), ...nameTags.map(k => tags[k])]
    .filter(Boolean).flatMap(v => v.split(/;|\s+[-/]\s+/)).map(v => v.trim())
    .filter(v => v && v !== n && v.length <= 90))]
  const peak = { id: 'o' + id, n, e, la, lo }
  if (labels) peak.landmark = true
  if (p && p <= e) peak.p = p
  if (aliases.length) peak.a = aliases
  return peak
}

function mergeNames(peak, other, useOtherName) {
  const aliases = new Set([peak.n, ...(peak.a ?? []), other.n, ...(other.a ?? [])])
  if (useOtherName) peak.n = other.n
  aliases.delete(peak.n)
  if (aliases.size) peak.a = [...aliases]
  if (other.p && other.p > (peak.p ?? 0)) peak.p = other.p
}

function makePeaks(nodes, volcanoes) {
  const buckets = new Map()
  const peaks = []
  const byId = new Set()
  // Process actual summit nodes first. A volcano's named point often marks
  // the crater centre (Fuji is ~400 m from 剣ヶ峰), not the survey summit.
  function add(el, volcano) {
    const p = record(el)
    if (!p) return
    if (byId.has(p.id)) throw new Error('Duplicate OSM node ' + p.id)
    byId.add(p.id)
    const x = Math.floor(p.lo * 50), y = Math.floor(p.la * 50)
    const range = volcano ? 2 : 1
    let best, nearest = Infinity
    for (let dx = -range; dx <= range; dx++) {
      for (let dy = -range; dy <= range; dy++) {
        const list = buckets.get((x + dx) * 10000 + y + dy)
        if (!list) continue
        for (const q of list) {
          const gap = Math.abs(q.e - p.e)
          const limit = volcano && gap <= 2 ? 1500 : p.n === q.n && gap < 30 ? 120 : 15
          const { dist } = geoOffsetM(p.la, p.lo, q.la, q.lo)
          if (dist < limit && dist < nearest) {
            best = q
            nearest = dist
          }
        }
      }
    }
    if (best) {
      mergeNames(best, p, volcano && !names.has(Number(best.id.slice(1))))
      return
    }
    const key = x * 10000 + y
    if (!buckets.has(key)) buckets.set(key, [])
    buckets.get(key).push(p)
    peaks.push(p)
  }
  const order = (a, b) => Number(names.has(b.id)) - Number(names.has(a.id)) || a.id - b.id
  for (const node of nodes.sort(order)) add(node, false)
  for (const node of volcanoes.sort(order)) add(node, true)
  const known = new Set(peaks.map(p => p.id))
  for (const id of names.keys()) {
    if (!known.has('o' + id)) throw new Error('Review missing landmark node ' + id)
  }
  return peaks.sort((a, b) => b.e - a.e || Number(a.id.slice(1)) - Number(b.id.slice(1)))
}

// Split busy regions more finely. Use actual extents, so empty ocean doesn't
// cause a download. Each file is a gzip-compressed JSON array.
function split(points, key, south, west, north, east, write) {
  if (!points.length) return
  if (points.length <= 3200) {
    const lat = points.map(p => p.la), lon = points.map(p => p.lo)
    const bounds = [Math.min(...lat), Math.min(...lon), Math.max(...lat), Math.max(...lon)]
    write(key, points, bounds)
    return
  }
  const horizontal = east - west > north - south
  const mid = horizontal ? (west + east) / 2 : (south + north) / 2
  const a = [], b = []
  for (const p of points) ((horizontal ? p.lo : p.la) < mid ? a : b).push(p)
  split(a, key + '0', south, west, horizontal ? north : mid, horizontal ? mid : east, write)
  split(b, key + '1', horizontal ? south : mid, horizontal ? mid : west, north, east, write)
}

function build(peaks, version) {
  const files = new Map()
  const cells = []
  const search = []
  function pack(key, data) {
    const bytes = gzipSync(JSON.stringify(data), { level: 6 })
    const file = key + '-' + crc32(bytes).toString(16) + '.peaks'
    files.set(file, bytes)
    return file
  }
  split(peaks, 'g', -90, -180, 90, 180, (key, points, bounds) => {
    cells.push({ file: pack(key, points), bounds, count: points.length })
  })
  // Prefix search needs no second network request to select a result. Store
  // only the label, camera coordinates, elevation and aliases in this bucket.
  const buckets = Array.from({ length: 256 }, () => [])
  for (const { n, la, lo, e, a } of peaks) {
    const entries = new Map()
    for (const name of [n, ...(a ?? [])]) {
      const bucket = searchBucket(peakSearchKey(name))
      if (bucket === null) continue
      if (!entries.has(bucket)) entries.set(bucket, [n, la, lo, e])
      if (name !== n) entries.get(bucket).push(name)
    }
    for (const [bucket, entry] of entries) buckets[bucket].push(entry)
  }
  buckets.forEach((list, i) => { search[i] = pack('n' + i, list) })
  const data = {
    version, source: '© OpenStreetMap contributors (ODbL 1.0)', count: peaks.length, cells, search,
  }
  mkdirSync(out, { recursive: true })
  // Publish the index only after all referenced files have been written.
  for (const [file, bytes] of files) writeFileSync(join(out, file), bytes)
  writeFileSync(manifest + '.tmp', JSON.stringify(data))
  renameSync(manifest + '.tmp', manifest)
  for (const file of readdirSync(out)) {
    if (/^[gn]\d+-[a-f0-9]+\.peaks$/.test(file) && !files.has(file)) unlinkSync(join(out, file))
  }
  console.log(`${peaks.length} overseas peaks, ${cells.length} geographic cells, ${search.length} search buckets`)
}

const args = process.argv.slice(2)
if (args.length !== 0 && args.length !== 2) throw new Error('Expected both peaks.json and volcanoes.json')
const summits = await getSource('peak', args[0])
const volcanoes = await getSource('volcano', args[1])
build(makePeaks(summits.elements, volcanoes.elements), summits.osm3s.timestamp_osm_base.slice(0, 10))
