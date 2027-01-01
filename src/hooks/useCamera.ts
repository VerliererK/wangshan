import { useCallback, useEffect, useRef, useState } from 'react'

export type CameraStatus = 'idle' | 'requesting' | 'active' | 'denied' | 'unavailable'

interface UseCameraOptions {
  paused: boolean
  powerSaver: boolean
}

export function useCamera({ paused, powerSaver }: UseCameraOptions) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const wantActiveRef = useRef(false)
  const requestRef = useRef(0)

  const [status, setStatus] = useState<CameraStatus>('idle')
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const stopStream = useCallback(() => {
    requestRef.current++
    const stream = streamRef.current
    if (stream) {
      for (const track of stream.getTracks()) {
        track.stop()
      }
      streamRef.current = null
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null
    }
  }, [])

  const startCamera = useCallback(async () => {
    if (paused || document.hidden) return false
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('unavailable')
      setErrorMsg('此瀏覽器不支援相機存取（需使用 HTTPS 安全連線）')
      return false
    }

    wantActiveRef.current = true
    setStatus('requesting')
    setErrorMsg(null)

    stopStream()
    const request = requestRef.current
    try {
      const constraints: MediaStreamConstraints = {
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          // Cap resolution & fps to prevent thermal throttling and save battery on trails
          width: { ideal: powerSaver ? 1280 : 1920, max: 1920 },
          height: { ideal: powerSaver ? 720 : 1080, max: 1080 },
          frameRate: { ideal: powerSaver ? 24 : 30, max: 30 },
        },
      }
      const stream = await navigator.mediaDevices.getUserMedia(constraints)
      // Permission may resolve after the user has frozen or hidden the app.
      if (request !== requestRef.current || document.hidden) {
        for (const track of stream.getTracks()) track.stop()
        return false
      }
      streamRef.current = stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play().catch(() => {})
      }
      if (request !== requestRef.current) return false
      setStatus('active')
      return true
    } catch (err) {
      if (request !== requestRef.current) return false
      wantActiveRef.current = false
      const name = err instanceof Error ? err.name : ''
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setStatus('denied')
        setErrorMsg('未取得相機權限，請在瀏覽器設定中允許相機，或先使用模擬視野。')
      } else {
        setStatus('unavailable')
        setErrorMsg('找不到可用的後置鏡頭，已切換為模擬視野模式。')
      }
      return false
    }
  }, [paused, powerSaver, stopStream])

  const stopCamera = useCallback(() => {
    wantActiveRef.current = false
    stopStream()
    setStatus('idle')
  }, [stopStream])

  // Pause video tracks immediately when frozen or in studio to cut battery draw
  useEffect(() => {
    const stream = streamRef.current
    const video = videoRef.current
    if (!stream) {
      if (paused) stopStream()
      // The tab may have been hidden and restored while still in the editor.
      else if (wantActiveRef.current && !document.hidden) void startCamera()
      return
    }
    if (!video) return

    for (const track of stream.getVideoTracks()) {
      track.enabled = !paused
    }
    if (paused) {
      video.pause()
    } else {
      video.play().catch(() => {})
    }
  }, [paused, startCamera, stopStream])

  // Automatically release camera when app goes to background tab, resume when visible again
  useEffect(() => {
    const onVisibility = () => {
      if (document.hidden) {
        stopStream()
      } else if (wantActiveRef.current && !paused) {
        void startCamera()
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [paused, startCamera, stopStream])

  // Cleanup on unmount
  useEffect(() => stopStream, [stopStream])

  /**
   * Captures a crisp full-resolution snapshot of the current camera frame.
   * Returns null if camera is not active (caller falls back to rendered sky/terrain).
   */
  const captureFrame = useCallback((): HTMLCanvasElement | null => {
    const video = videoRef.current
    if (!video || status !== 'active' || video.videoWidth === 0 || video.videoHeight === 0) {
      return null
    }
    const canvas = document.createElement('canvas')
    canvas.width = video.videoWidth
    canvas.height = video.videoHeight
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
    return canvas
  }, [status])

  return {
    videoRef,
    status,
    errorMsg,
    startCamera,
    stopCamera,
    captureFrame,
  }
}
