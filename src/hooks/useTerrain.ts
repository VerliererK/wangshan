import { useEffect, useRef, useState } from 'react'
import { geoOffsetM } from '../lib/geo'
import type { HorizonData, Viewpoint } from '../types/peak'

export type TerrainStatus = 'idle' | 'loading' | 'ready' | 'fallback'

interface TerrainState {
  horizon: HorizonData | null
  status: TerrainStatus
  tilesLoaded: number
}

const RECOMPUTE_DISTANCE_M = 150

/**
 * Manages the DEM terrain Web Worker lifecycle.
 * Battery-friendly: only re-runs raymarch when viewpoint moves >150m or altitude changes >6m.
 */
export function useTerrain(viewpoint: Viewpoint | null): TerrainState {
  const [state, setState] = useState<TerrainState>({
    horizon: null,
    status: 'idle',
    tilesLoaded: 0,
  })

  const workerRef = useRef<Worker | null>(null)
  const lastQueryRef = useRef<Viewpoint | null>(null)
  const reqIdRef = useRef(0)

  useEffect(() => {
    const worker = new Worker(new URL('../workers/terrain.worker.ts', import.meta.url), {
      type: 'module',
    })
    workerRef.current = worker

    worker.onmessage = (event) => {
      const msg = event.data
      if (msg.requestId !== reqIdRef.current) return
      if (msg.status === 'ready') {
        setState({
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
          status: 'ready',
          tilesLoaded: msg.tilesLoaded,
        })
      } else {
        setState({
          horizon: null,
          status: 'fallback',
          tilesLoaded: 0,
        })
      }
    }

    worker.onerror = () => {
      setState((prev) => ({ ...prev, status: 'fallback' }))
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
    if (prev && prev.id === viewpoint.id && prev.isLiveGps === viewpoint.isLiveGps) {
      const movedM = geoOffsetM(prev.lat, prev.lon, viewpoint.lat, viewpoint.lon).dist
      const altDiff = Math.abs(prev.ele - viewpoint.ele)
      // Only continuous GPS updates need jitter suppression. Nearby photos can
      // have very different foreground silhouettes.
      const reuse = viewpoint.id === 'live-gps'
        ? movedM < RECOMPUTE_DISTANCE_M && altDiff < 6
        : movedM === 0 && altDiff === 0
      if (reuse) return
    }

    lastQueryRef.current = viewpoint
    const nextId = ++reqIdRef.current
    setState({ horizon: null, tilesLoaded: 0, status: 'loading' })
    workerRef.current.postMessage({
      dtmBase: new URL('dtm/2025/', document.baseURI).href,
      requestId: nextId,
      lat: viewpoint.lat,
      lon: viewpoint.lon,
      eyeEle: viewpoint.ele,
      isLiveGps: Boolean(viewpoint.isLiveGps),
    })
  }, [viewpoint])

  return state
}
