import type { PeaksDataset } from '../types/peak'

let cachedDataset: PeaksDataset | null = null

export async function loadTaiwanPeaks(): Promise<PeaksDataset> {
  if (cachedDataset) return cachedDataset

  const base = import.meta.env.BASE_URL || './'
  const url = `${base.endsWith('/') ? base : `${base}/`}data/peaks-tw.json`
  const res = await fetch(url)
  if (!res.ok) {
    throw new Error(`Failed to load Taiwan peaks dataset (${res.status})`)
  }
  const data = (await res.json()) as PeaksDataset
  cachedDataset = data
  return data
}
