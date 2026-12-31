#!/usr/bin/env node
/**
 * Fetches all named natural=peak nodes in Taiwan from OpenStreetMap Overpass API,
 * merges them with scripts/curated-taiwan-peaks.json (preserving 百岳 / 小百岳 tags
 * and prominence metadata), and writes compact public/data/peaks-tw.json.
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
  'https://overpass.kumi.systems/api/interpreter',
]

// Bounding box covering Taiwan main island + Penghu + Green Island + Orchid Island
const QUERY = `[out:json][timeout:45];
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

async function fetchOverpass() {
  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      console.log(`Querying ${endpoint} ...`)
      const controller = new AbortController()
      const timer = setTimeout(() => controller.abort(), 45000)
      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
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
        source: 'curated-taiwan-baiyue-xiaobaiyue-3000',
        count: curated.length,
        peaks: curated,
      }),
    )
    return
  }

  // Spatial bucket index (0.02 deg ~ 2.2km) for fast O(1) dedup
  const merged = [...curated]
  const buckets = new Map()
  const addBucket = (p) => {
    const key = `${Math.floor(p.la * 50)}:${Math.floor(p.lo * 50)}`
    if (!buckets.has(key)) buckets.set(key, [])
    buckets.get(key).push(p)
  }
  for (const p of merged) addBucket(p)

  const hasNearby = (lat, lon, name) => {
    const bx = Math.floor(lat * 50)
    const by = Math.floor(lon * 50)
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        const list = buckets.get(`${bx + dx}:${by + dy}`)
        if (!list) continue
        for (const item of list) {
          const dist = haversineM(item.la, item.lo, lat, lon)
          if (dist < 180) return true
          if (dist < 500 && item.n === name) return true
        }
      }
    }
    return false
  }

  let added = 0
  for (const el of elements) {
    if (el.type !== 'node' || !el.tags) continue
    const name = (el.tags['name:zh-Hant'] || el.tags['name:zh'] || el.tags.name || '').trim()
    if (!name || name.length > 16) continue
    const ele = parseElevation(el.tags.ele)
    if (!ele) continue
    const lat = round5(el.lat)
    const lon = round5(el.lon)
    if (hasNearby(lat, lon, name)) continue

    const rec = {
      id: `o${el.id}`,
      n: name,
      e: ele,
      la: lat,
      lo: lon,
    }
    const prom = parseElevation(el.tags.prominence)
    if (prom) rec.p = prom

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
  console.log(`Merged ${merged.length} Taiwan peaks (${curated.length} curated + ${added} OSM) -> ${OUT_PATH}`)
}

main()
