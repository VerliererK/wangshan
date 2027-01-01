#!/usr/bin/env node
/**
 * Fetches all named natural=peak nodes in Taiwan from OpenStreetMap Overpass API,
 * snaps curated 百岳 / 小百岳 coordinates to exact surveyed OSM peak coordinates,
 * and writes compact public/data/peaks-tw.json.
 *
 * Usage: npm run data:peaks
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const CURATED_PATH = path.join(ROOT, 'scripts/curated-taiwan-peaks.json')
const OUT_PATH = path.join(ROOT, 'public/data/peaks-tw.json')

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
]

// Bounding box covering Taiwan main island + Penghu + Green Island + Orchid Island
const QUERY = `[out:json][timeout:60];
(
  node["natural"="peak"]["name"](21.85,119.35,25.35,122.05);
);
out body;`

const round5 = (n) => Math.round(n * 1e5) / 1e5

function haversineM(lat1, lon1, lat2, lon2) {
  const R = 6371000
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLon = ((lon2 - lon1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(a))
}

function parseElevation(raw) {
  if (!raw) return null
  const match = String(raw).replace(/,/g, '').match(/-?\d+(?:\.\d+)?/)
  if (!match) return null
  const val = Math.round(parseFloat(match[0]))
  if (!Number.isFinite(val) || val < 10 || val > 4200) return null
  return val
}

/** Normalize common Taiwan mountain naming variants for reliable OSM matching */
function canonicalPeakName(raw) {
  const s = String(raw || '')
    .trim()
    .replace(/（[^）]*）|\([^)]*\)/g, '')
    .replace(/\s+/g, '')
    .replace(/臺/g, '台')
  const aliases = {
    玉山: '玉山主峰',
    玉山前山: '玉山前峰',
    雪山: '雪山主峰',
    合歡山: '合歡山主峰',
    合歡主峰: '合歡山主峰',
    合歡東峰: '合歡山東峰',
    北合歡山: '合歡山北峰',
    合歡北峰: '合歡山北峰',
    西合歡山: '合歡山西峰',
    合歡西峰: '合歡山西峰',
    奇萊北峰: '奇萊主山北峰',
    奇萊主峰: '奇萊主山',
    奇萊山: '奇萊主山',
    奇萊主山南峰: '奇萊南峰',
    南湖東峰: '南湖大山東峰',
    南湖南峰: '南湖大山南峰',
    能高主峰: '能高山',
    能高山主峰: '能高山',
    能高南峰: '能高山南峰',
    能高山北峰: '南華山',
    能高北峰: '南華山',
    中央尖: '中央尖山',
    大武山: '北大武山',
    七星山: '七星山主峰',
    大霸尖: '大霸尖山',
    品田: '品田山',
    小劍山: '劍山',
    火山: '萬東山西峰',
    盆駒山: '駒盆山',
    甘藷峰: '甘薯峰',
    大關山: '塔關山',
    柏南山: '馬西山',
    白狗大山: '白姑大山',
    小南山: '東小南山',
  }
  return aliases[s] || s
}

async function fetchOverpass() {
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      console.log(`Querying ${endpoint} ...`)
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 55000)
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          Accept: 'application/json, */*;q=0.8',
          'User-Agent': 'Wangshan-PWA/1.0 (+https://github.com/VerliererK/wangshan)',
        },
        body: `data=${encodeURIComponent(QUERY)}`,
        signal: controller.signal,
      })
      clearTimeout(timer)
      if (!res.ok) {
        console.warn(`HTTP ${res.status} from ${endpoint}`)
        continue
      }
      const data = await res.json()
      if (Array.isArray(data?.elements) && data.elements.length > 500) {
        console.log(`Fetched ${data.elements.length} OSM peak nodes from ${endpoint}`)
        return data.elements
      }
    } catch (err) {
      console.warn(`Overpass fetch failed (${endpoint}):`, err.message)
    }
  }
  return null
}

async function main() {
  const curated = JSON.parse(fs.readFileSync(CURATED_PATH, 'utf8'))
  const elements = await fetchOverpass()

  if (!elements) {
    console.warn('Could not fetch live OSM peaks; keeping curated Taiwan dataset.')
    fs.writeFileSync(
      OUT_PATH,
      JSON.stringify({
        version: new Date().toISOString().slice(0, 10),
        source: 'curated-official-taiwan-baiyue-xiaobaiyue-3000',
        count: curated.length,
        peaks: curated,
      }),
    )
    return
  }

  // Parse valid OSM peaks first
  const osmPeaks = []
  const osmByCanon = new Map()
  for (const el of elements) {
    if (el.type !== 'node' || !el.tags) continue
    const name = (el.tags['name:zh-Hant'] || el.tags['name:zh'] || el.tags.name || '').trim()
    if (!name || name.length > 16) continue
    const ele = parseElevation(el.tags.ele)
    const lat = round5(el.lat)
    const lon = round5(el.lon)
    const canon = canonicalPeakName(name)
    const rec = {
      osmId: el.id,
      name,
      canon,
      ele,
      lat,
      lon,
      prom: parseElevation(el.tags.prominence),
    }
    osmPeaks.push(rec)
    if (!osmByCanon.has(canon)) osmByCanon.set(canon, [])
    osmByCanon.get(canon).push(rec)
  }

  // Step 1: Snap curated 百岳 / 小百岳 / 3000m+ peaks to exact surveyed OSM coordinates!
  let snappedCount = 0
  let baiyueSnapped = 0
  let xiaoSnapped = 0
  const unsnappedBaiyue = []
  const unsnappedXiao = []
  const matchedOsmIds = new Set()

  const merged = curated.map((item) => {
    const copy = { ...item }
    const canon = canonicalPeakName(copy.n)
    const candidates = osmByCanon.get(canon) || []

    let best = null
    for (const o of candidates) {
      const dist = haversineM(copy.la, copy.lo, o.lat, o.lon)
      const eleOk = o.ele === null || Math.abs(copy.e - o.ele) <= 150
      if (dist < 15000 && eleOk) {
        if (!best || dist < best.dist) {
          best = { o, dist }
        }
      }
    }

    // Fallback: closest OSM peak within 700m and ±60m elevation (handles minor alternate names)
    if (!best) {
      for (const o of osmPeaks) {
        if (matchedOsmIds.has(o.osmId)) continue
        const dist = haversineM(copy.la, copy.lo, o.lat, o.lon)
        if (dist < 700 && (o.ele === null || Math.abs(copy.e - o.ele) <= 60)) {
          if (!best || dist < best.dist) {
            best = { o, dist }
          }
        }
      }
    }

    if (best) {
      copy.la = best.o.lat
      copy.lo = best.o.lon
      matchedOsmIds.add(best.o.osmId)
      snappedCount++
      if (copy.t === 'b') baiyueSnapped++
      if (copy.t === 'x') xiaoSnapped++
    } else {
      if (copy.t === 'b') unsnappedBaiyue.push(copy.n)
      if (copy.t === 'x') unsnappedXiao.push(copy.n)
    }
    return copy
  })

  console.log(`Audit: Baiyue snapped ${baiyueSnapped}/100${unsnappedBaiyue.length ? ` (unmatched: ${unsnappedBaiyue.join(', ')})` : ''}`)
  console.log(`Audit: Xiaobaiyue snapped ${xiaoSnapped}/100${unsnappedXiao.length ? ` (unmatched: ${unsnappedXiao.join(', ')})` : ''}`)

  // Step 2: Spatial bucket index (0.02 deg ~ 2.2km) for fast O(1) dedup of remaining OSM peaks
  const buckets = new Map()
  const addBucket = (p) => {
    const key = `${Math.floor(p.la * 50)}:${Math.floor(p.lo * 50)}`
    if (!buckets.has(key)) buckets.set(key, [])
    buckets.get(key).push(p)
  }
  for (const p of merged) addBucket(p)

  const hasNearby = (lat, lon, canon) => {
    const bx = Math.floor(lat * 50)
    const by = Math.floor(lon * 50)
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const list = buckets.get(`${bx + dx}:${by + dy}`)
        if (!list) continue
        for (const item of list) {
          const dist = haversineM(item.la, item.lo, lat, lon)
          if (dist < 180) return true
          if (dist < 1500 && canonicalPeakName(item.n) === canon) return true
        }
      }
    }
    return false
  }

  let added = 0
  for (const o of osmPeaks) {
    if (matchedOsmIds.has(o.osmId)) continue
    if (!o.ele) continue
    if (hasNearby(o.lat, o.lon, o.canon)) continue

    const rec = {
      id: `o${o.osmId}`,
      n: o.name,
      e: o.ele,
      la: o.lat,
      lo: o.lon,
    }
    if (o.prom) rec.p = o.prom

    merged.push(rec)
    addBucket(rec)
    added++
  }

  // Sort: Baiyue first, then Xiao-Baiyue, then highest elevation
  merged.sort((a, b) => {
    const rank = (x) => (x.t === 'b' ? 3 : x.t === 'x' ? 2 : 1)
    const diff = rank(b) - rank(a)
    if (diff !== 0) return diff
    return b.e - a.e
  })

  fs.writeFileSync(
    OUT_PATH,
    JSON.stringify({
      version: new Date().toISOString().slice(0, 10),
      source: 'osm-overpass+curated-taiwan',
      count: merged.length,
      peaks: merged,
    }),
  )
  console.log(
    `Merged ${merged.length} Taiwan peaks (${curated.length} curated [${snappedCount} snapped to OSM] + ${added} OSM) -> ${OUT_PATH}`,
  )
}

main()
