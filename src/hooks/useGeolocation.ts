import { useCallback, useEffect, useRef, useState } from 'react'
import { formatCoordinates } from '../lib/geo'
import { TAIWAN_PRESETS } from '../data/presets'
import type { Viewpoint } from '../types/peak'

export type GpsStatus = 'preset' | 'locating' | 'locked' | 'error'

export function useGeolocation(paused: boolean) {
  const [viewpoint, setViewpoint] = useState<Viewpoint>(TAIWAN_PRESETS[0])
  const [gpsStatus, setGpsStatus] = useState<GpsStatus>('preset')
  const [gpsError, setGpsError] = useState<string | null>(null)
  const [accuracyM, setAccuracyM] = useState<number | null>(null)

  const watchIdRef = useRef<number | null>(null)
  const requestRef = useRef(0)
  const useLiveGpsRef = useRef(false)

  const stopWatch = useCallback(() => {
    // getCurrentPosition cannot be cancelled. Ignore its callback if a new
    // photo or manual location was selected in the meantime.
    requestRef.current++
    if (watchIdRef.current !== null && 'geolocation' in navigator) {
      navigator.geolocation.clearWatch(watchIdRef.current)
      watchIdRef.current = null
    }
  }, [])

  const startLiveGps = useCallback(() => {
    if (document.hidden) return
    if (!('geolocation' in navigator)) {
      setGpsStatus('error')
      setGpsError('此裝置不支援 GPS 定位')
      return
    }

    useLiveGpsRef.current = true
    setGpsStatus('locating')
    setGpsError(null)
    stopWatch()

    const request = requestRef.current
    const success = ({ coords }: GeolocationPosition) => {
      if (request !== requestRef.current || document.hidden) return
      const { latitude, longitude, altitude, accuracy } = coords
      setAccuracyM(Math.round(accuracy))
      setGpsStatus('locked')
      setViewpoint({
        id: 'live-gps',
        name: '目前位置',
        region: formatCoordinates(latitude, longitude),
        lat: latitude,
        lon: longitude,
        ele: typeof altitude === 'number' && Number.isFinite(altitude) ? Math.round(altitude) : 0,
        isLiveGps: true,
      })
    }
    const failure = (err: GeolocationPositionError) => {
      if (request !== requestRef.current || document.hidden) return
      setGpsStatus('error')
      setGpsError(
        err.code === err.PERMISSION_DENIED
          ? '未取得定位權限，可先選擇熱門展望點模擬視野'
          : '暫時無法取得 GPS 訊號',
      )
    }
    const options = { enableHighAccuracy: true, maximumAge: 15000, timeout: 15000 }
    if (paused) {
      // Explicit location lookup inside Freeze Studio is a single fix.
      navigator.geolocation.getCurrentPosition(success, failure, options)
    } else {
      watchIdRef.current = navigator.geolocation.watchPosition(success, failure, options)
    }
  }, [paused, stopWatch])

  const selectPreset = useCallback(
    (preset: Viewpoint) => {
      useLiveGpsRef.current = false
      stopWatch()
      setGpsStatus('preset')
      setGpsError(null)
      setAccuracyM(null)
      setViewpoint(preset)
    },
    [stopWatch],
  )

  // Pause GPS watch when tab is hidden or user is in freeze studio to preserve battery
  useEffect(() => {
    if (paused) {
      stopWatch()
    } else if (useLiveGpsRef.current) {
      startLiveGps()
    }
  }, [paused, startLiveGps, stopWatch])

  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) {
        stopWatch()
      } else if (useLiveGpsRef.current && !paused) {
        startLiveGps()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      stopWatch()
    }
  }, [paused, startLiveGps, stopWatch])

  return {
    viewpoint,
    gpsStatus,
    gpsError,
    accuracyM,
    startLiveGps,
    selectPreset,
  }
}
