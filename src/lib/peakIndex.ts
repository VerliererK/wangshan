/** Same coverage as the curated snapshot in scripts/fetch-taiwan-peaks.mjs. */
export function inTaiwanCatalog(lat: number, lon: number) {
  return (lat >= 21.85 && lat <= 25.35 && lon >= 119.35 && lon <= 122.05) ||
    (lat >= 24.38 && lat <= 24.53 && lon >= 118.28 && lon <= 118.48) ||
    (lat >= 26.12 && lat <= 26.19 && lon >= 119.90 && lon <= 119.99)
}

/** Keep accents and native scripts in labels, fold common variants only for lookup. */
export function peakSearchKey(raw: string) {
  return raw.trim().normalize('NFKD').toLowerCase()
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/ß/g, 'ss')
    .replace(/臺/g, '台')
    .replace(/^(?:mount|mt)(?:\.\s*|\s+)/i, '')
    .replace(/[^\p{L}\p{M}\p{N}]/gu, '')
}

// The browser requests a single prefix bucket, never the entire global gazetteer.
// Keep this function shared with the generator so non-Latin names route identically.
export function searchBucket(key: string) {
  if (key.length < 2) return null
  return (key.charCodeAt(0) * 31 + key.charCodeAt(1)) % 256
}
