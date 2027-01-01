import { useCallback, useEffect, useRef, useState } from 'react'
import { geoOffsetM } from '../lib/geo'
import type { HorizonData, TerrainSource, Viewpoint } from '../types/peak'

export type TerrainStatus = 'idle' | 'loading' | 'ready' | 'partial' | 'fallback'

interface TerrainState {
  horizon: HorizonData | null
  status: TerrainStatus
  tilesLoaded: number
  sources?: TerrainSource[]
}

interface TerrainQuery {
  viewpoint: Viewpoint
  telephoto: boolean
}

function canReuse(query: TerrainQuery, viewpoint: Viewpoint, telephoto: boolean) {
  const prev = query.viewpoint
  if (query.telephoto !== telephoto || prev.id !== viewpoint.id || prev.isLiveGps !== viewpoint.isLiveGps) {
    return false
  }
  // Only continuous GPS updates need jitter suppression. Nearby photos can
  // have very different foreground silhouettes.
  if (viewpoint.id === 'live-gps') {
    const movedM = geoOffsetM(prev.lat, prev.lon, viewpoint.lat, viewpoint.lon).dist
    return movedM < 150 && Math.abs(prev.ele - viewpoint.ele) < 6
  }
  return prev.lat === viewpoint.lat && prev.lon === viewpoint.lon && prev.ele === viewpoint.ele
}

/** Compute terrain on demand, keeping the worker's tile cache between locations. */
export function useTerrain(viewpoint: Viewpoint | null, telephoto = false) {
  const [state, setState] = useState<(TerrainState & TerrainQuery) | null>(null)
  const workerRef = useRef<Worker | null>(null)
  const lastQueryRef = useRef<TerrainQuery | null>(null)
  const reqIdRef = useRef(0)
  const [revision, setRevision] = useState(0)
  const retry = useCallback(() => {
    lastQueryRef.current = null
    setRevision(r => r + 1)
  }, [])

  useEffect(() => {
    const worker = new Worker(new URL('../workers/terrain.worker.ts', import.meta.url), {
      type: 'module',
    })
    workerRef.current = worker

    worker.onmessage = (event) => {
      const msg = event.data
      const query = lastQueryRef.current
      if (!query || msg.requestId !== reqIdRef.current) return
      if (msg.status === 'ready') {
        setState({
          ...query,
          horizon: {
            lat: msg.lat,
            lon: msg.lon,
            eyeEle: msg.eyeEle,
            stepDeg: msg.stepDeg,
            bins: msg.bins,
            bandAngles: msg.bandAngles,
            occlusionShells: msg.occlusionShells,
            occlusionShellRadiiKm: msg.occlusionShellRadiiKm,
            horizonDistKm: msg.horizonDistKm,
            maxAngles: msg.maxAngles,
          },
          status: msg.incomplete ? 'partial' : 'ready',
          tilesLoaded: msg.tilesLoaded,
          sources: msg.sources,
        })
      } else {
        setState({ ...query, horizon: null, status: 'fallback', tilesLoaded: 0 })
      }
    }

    worker.onerror = () => {
      const query = lastQueryRef.current
      if (query) setState({ ...query, horizon: null, status: 'fallback', tilesLoaded: 0 })
    }

    return () => {
      lastQueryRef.current = null
      worker.terminate()
      workerRef.current = null
    }
  }, [])

  useEffect(() => {
    if (!viewpoint || !workerRef.current) return
    const prev = lastQueryRef.current
    if (prev && canReuse(prev, viewpoint, telephoto)) return

    lastQueryRef.current = { viewpoint, telephoto }
    setState(null)
    workerRef.current.postMessage({
      dtmBase: new URL('dtm/2025/', document.baseURI).href,
      telephoto,
      requestId: ++reqIdRef.current,
      lat: viewpoint.lat,
      lon: viewpoint.lon,
      eyeEle: viewpoint.ele,
      isLiveGps: Boolean(viewpoint.isLiveGps),
    })
  }, [viewpoint, telephoto, revision])

  // A new photo can render before the effect above runs. Never pair it with
  // the previous site's horizon, even for a single frame or worker request.
  const current = viewpoint && state && canReuse(state, viewpoint, telephoto) ? state : null
  const status: TerrainStatus = current?.status ?? (viewpoint ? 'loading' : 'idle')
  useEffect(() => {
    if (status === 'fallback' || status === 'partial') {
      window.addEventListener('online', retry)
      return () => window.removeEventListener('online', retry)
    }
  }, [status, retry])
  return {
    horizon: current?.horizon ?? null, tilesLoaded: current?.tilesLoaded ?? 0,
    sources: current?.sources ?? [], status, retry,
  }
}
