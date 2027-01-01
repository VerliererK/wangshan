#!/usr/bin/env node
// Fetch original GPS-tagged JPEGs for local verification. Keep photos outside
// the repository. Each Commons file page gives its author and license.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as pause } from 'node:timers/promises'
import { parsePhotoExif } from '../src/lib/exif.ts'
import samples from './world-photos.json' with { type: 'json' }

const [folder, ...ids] = process.argv.slice(2)
const selected = ids.length ? [...new Set(ids)] : Object.keys(samples)
if (!folder || selected.some(id => !Object.hasOwn(samples, id))) {
  throw new Error('Usage: npm run photos:world -- /path/to/photos [Commons page IDs from scripts/world-photos.json]')
}
mkdirSync(folder, { recursive: true })
const path = id => join(folder, 'commons-' + id + '.jpg')
const missing = selected.filter(id => !existsSync(path(id)))
async function get(url) {
  const response = await fetch(url, {
    headers: { 'User-Agent': 'Wangshan-PWA/1.0 (+https://github.com/VerliererK/wangshan)' },
    signal: AbortSignal.timeout(60000),
  })
  if (!response.ok) throw new Error('HTTP ' + response.status)
  return response
}

let pages = {}
if (missing.length) {
  const url = new URL('https://commons.wikimedia.org/w/api.php')
  url.search = new URLSearchParams({
    action: 'query', format: 'json', prop: 'imageinfo', iiprop: 'url|mime|size', pageids: missing.join('|'),
  })
  pages = (await (await get(url)).json()).query.pages
}
for (const id of selected) {
  const source = 'https://commons.wikimedia.org/?curid=' + id
  try {
    let bytes
    if (existsSync(path(id))) {
      bytes = readFileSync(path(id))
    } else {
      const photo = pages[id]?.imageinfo?.[0]
      if (photo?.mime !== 'image/jpeg' || new URL(photo.url).origin !== 'https://upload.wikimedia.org') {
        throw new Error('Missing original JPEG')
      }
      await pause(1100)
      bytes = new Uint8Array(await (await get(photo.url)).arrayBuffer())
      if (photo.size !== bytes.length) throw new Error('Incomplete JPEG')
    }
    const exif = parsePhotoExif(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length))
    const { lat, lon } = samples[id]
    if (exif?.lat === undefined || exif.lon === undefined ||
        Math.abs(exif.lat - lat) > 0.00002 || Math.abs(exif.lon - lon) > 0.00002) {
      throw new Error('Missing or unexpected EXIF GPS')
    }
    if (!existsSync(path(id))) writeFileSync(path(id), bytes, { flag: 'wx' })
    console.log(path(id), 'GPS OK', source)
  } catch (error) {
    console.error(source, error.message)
    process.exitCode = 1
  }
}
