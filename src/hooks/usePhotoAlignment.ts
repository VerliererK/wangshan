import { useCallback, useEffect, useRef, useState } from 'react'
import type { AlignmentHints, AlignmentSolution } from '../lib/photoAlignment'
import type { HorizonData, Viewpoint } from '../types/peak'
import type { AlignmentRequest } from '../workers/alignment.worker'

interface AlignmentOptions {
  photo: HTMLCanvasElement | null
  horizon: HorizonData | null
  viewpoint: Viewpoint
  automatic: boolean
  hints?: AlignmentHints
  onResult: (solution: AlignmentSolution | null) => void
}

function downsample(source: HTMLCanvasElement) {
  const scale = Math.min(1, 520 / Math.max(source.width, source.height))
  const small = document.createElement('canvas')
  small.width = Math.max(1, Math.round(source.width * scale))
  small.height = Math.max(1, Math.round(source.height * scale))
  const ctx = small.getContext('2d')
  if (!ctx) throw new Error('Unable to read photo')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(source, 0, 0, small.width, small.height)
  return ctx.getImageData(0, 0, small.width, small.height)
}

/** Run once per photo/location, off the AR loop. Manual input always wins. */
export function usePhotoAlignment({
  photo, horizon, viewpoint, automatic, hints, onResult,
}: AlignmentOptions) {
  const [running, setRunning] = useState(false)
  const workerRef = useRef<Worker | null>(null)
  const handled = useRef<Viewpoint | null>(null)

  const stop = useCallback(() => {
    workerRef.current?.terminate()
    workerRef.current = null
    setRunning(false)
  }, [])

  const cancel = useCallback(() => {
    // Also suppress a pending auto-start while the terrain is loading.
    handled.current = viewpoint
    stop()
  }, [viewpoint, stop])

  const start = useCallback(() => {
    if (!photo || !horizon || document.hidden) return
    stop()
    try {
      const { width, height, data } = downsample(photo)
      const worker = new Worker(new URL('../workers/alignment.worker.ts', import.meta.url), {
        type: 'module',
      })
      workerRef.current = worker
      setRunning(true)
      const finish = (solution: AlignmentSolution | null) => {
        if (workerRef.current !== worker) return
        cancel()
        onResult(solution)
      }
      worker.onmessage = e => finish(e.data)
      worker.onerror = () => finish(null)
      const { maxAngles, stepDeg, bandAngles } = horizon
      const request: AlignmentRequest = {
        photo: { width, height, data },
        terrain: { maxAngles, stepDeg, bandAngles },
        hints: hints ?? {},
      }
      worker.postMessage(request, [data.buffer])
    } catch {
      cancel()
      onResult(null)
    }
  }, [photo, horizon, hints, cancel, stop, onResult])

  useEffect(() => {
    if (!photo || !horizon) return
    const onVisibility = () => {
      if (document.hidden) stop()
      else if (automatic && handled.current !== viewpoint) start()
    }
    document.addEventListener('visibilitychange', onVisibility)
    onVisibility()
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      stop()
    }
  }, [photo, horizon, viewpoint, automatic, start, stop])

  return { running, start, cancel }
}
