import { useCallback, useEffect, useMemo, useState } from 'react'
import { loadLookup, loadPeakFiles, peakFilesNear, type LookupRow, type PeakStatus } from '../lib/peaks'
import type { PeakRecord, Viewpoint } from '../types/peak'

interface PeakState {
  key: string
  peaks: PeakRecord[]
  status: PeakStatus
}

const empty: PeakRecord[] = []
const timeoutMs = 15000

function useRetryOnline(failed: boolean, retry: () => void) {
  useEffect(() => {
    if (!failed) return
    window.addEventListener('online', retry)
    return () => window.removeEventListener('online', retry)
  }, [failed, retry])
}

/** Keep a stable request while GPS moves within the same set of cells. */
export function usePeaks({ lat, lon }: Viewpoint, radiusKm: number) {
  const key = useMemo(() => peakFilesNear(lat, lon, radiusKm).join(','), [lat, lon, radiusKm])
  const [state, setState] = useState<PeakState | null>(null)
  const [revision, setRevision] = useState(0)
  const retry = useCallback(() => {
    setState(s => s && { ...s, status: 'loading' })
    setRevision(r => r + 1)
  }, [])

  useEffect(() => {
    if (!key) return
    let active = true
    const controller = new AbortController()
    // Mountain connections can stall. Keep any cells that arrived before the timeout.
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    loadPeakFiles(key.split(','), controller.signal).then(result => {
      clearTimeout(timer)
      if (active) setState({ key, ...result })
    })
    return () => {
      active = false
      clearTimeout(timer)
      controller.abort()
    }
  }, [key, revision])

  // A new GPS photo may render before the effect runs. Do not mix locations.
  const current = state?.key === key ? state : null
  const status = current?.status ?? (key ? 'loading' : 'ready')
  useRetryOnline(status === 'partial' || status === 'error', retry)

  return { peaks: current?.peaks ?? empty, status, retry }
}

/** Keep prefix results local to the open sheet. Retry the same query after reconnecting. */
export function usePeakLookup(file: string | null) {
  const [lookup, setLookup] = useState<{ file: string; rows: LookupRow[]; failed?: boolean } | null>(null)
  const current = lookup?.file === file ? lookup : null
  const pending = current ? null : file
  const retry = useCallback(() => setLookup(null), [])
  useRetryOnline(Boolean(current?.failed), retry)

  useEffect(() => {
    if (!pending) return
    let active = true
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), timeoutMs)
    const debounce = setTimeout(() => {
      loadLookup(pending, controller.signal).then(rows => {
        if (active) setLookup({ file: pending, rows })
      }).catch(() => {
        if (active) setLookup({ file: pending, rows: [], failed: true })
      })
    }, 220)
    return () => {
      active = false
      clearTimeout(debounce)
      clearTimeout(timeout)
      controller.abort()
    }
  }, [pending])

  return { rows: current?.rows, searching: Boolean(pending), failed: current?.failed, retry }
}
