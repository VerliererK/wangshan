import { useCallback, useEffect, useRef, useState } from 'react'
import { normalizeDeg, smoothAngleDeg } from '../lib/geo'

const DEG2RAD = Math.PI / 180
const RAD2DEG = 180 / Math.PI

export interface OrientationSample {
  /** Compass azimuth in degrees [0, 360) where 0=North, 90=East */
  heading: number
  /** Camera elevation tilt in degrees (-90 straight down, 0 horizon, +90 straight up) */
  pitch: number
  /** Horizon roll angle in degrees */
  roll: number
  /** True once real hardware sensor data has been received */
  hasSensor: boolean
}

export type SensorPermission = 'idle' | 'granted' | 'denied' | 'unsupported'

interface DeviceOrientationEventWithWebkit extends DeviceOrientationEvent {
  webkitCompassHeading?: number
  webkitCompassAccuracy?: number
}

interface DeviceOrientationConstructorWithPermission {
  requestPermission?: () => Promise<'granted' | 'denied'>
}

/**
 * Computes true camera viewing (heading, pitch, roll) from W3C DeviceOrientation
 * Z-X'-Y'' Euler angles, properly compensating for both portrait and landscape screen rotation.
 */
function eulerToCameraAngles(
  alphaDeg: number,
  betaDeg: number,
  gammaDeg: number,
  webkitHeading?: number,
): { heading: number; pitch: number; roll: number } {
  const a = alphaDeg * DEG2RAD
  const b = betaDeg * DEG2RAD
  const g = gammaDeg * DEG2RAD

  const cA = Math.cos(a)
  const sA = Math.sin(a)
  const cB = Math.cos(b)
  const sB = Math.sin(b)
  const cG = Math.cos(g)
  const sG = Math.sin(g)

  // Camera looks along device -Z axis in world ENU (X=East, Y=North, Z=Up)
  // From W3C DeviceOrientation matrix R = Rz(a) * Rx(b) * Ry(g):
  // Third column R[:,2] is device +Z in world; forward = -R[:,2]
  const fx = -(cA * sG + sA * sB * cG)
  const fy = -(sA * sG - cA * sB * cG)
  const fz = -(cB * cG)

  const horiz = Math.hypot(fx, fy)
  const pitch = Math.atan2(fz, horiz) * RAD2DEG

  // Compute screen orientation angle (0 portrait, 90 landscape-left, -90/270 landscape-right)
  const screenAngle =
    typeof window.screen?.orientation?.angle === 'number'
      ? window.screen.orientation.angle
      : typeof (window as unknown as { orientation?: number }).orientation === 'number'
        ? ((window as unknown as { orientation: number }).orientation)
        : 0

  let heading: number
  if (typeof webkitHeading === 'number' && Number.isFinite(webkitHeading)) {
    // iOS Safari webkitCompassHeading already accounts for magnetic north along device top;
    // adjust for landscape screen rotation so the rear camera viewing direction stays accurate.
    heading = normalizeDeg(webkitHeading + screenAngle)
  } else {
    heading = normalizeDeg(Math.atan2(fx, fy) * RAD2DEG)
  }

  // Approximate roll relative to horizon for subtle horizon leveling
  // Device +X in world: R[:,0] = [cA*cG - sA*sB*sG, sA*cG + cA*sB*sG, -cB*sG]
  const rxZ = -cB * sG
  const ryZ = sB
  const sRad = screenAngle * DEG2RAD
  const screenRightZ = rxZ * Math.cos(sRad) - ryZ * Math.sin(sRad)
  const roll = Math.asin(Math.max(-1, Math.min(1, screenRightZ))) * RAD2DEG

  return { heading, pitch, roll }
}

interface UseOrientationOptions {
  paused: boolean
  initialHeading: number
}

export function useOrientation({ paused, initialHeading }: UseOrientationOptions) {
  const orientationRef = useRef<OrientationSample>({
    heading: initialHeading,
    pitch: 2,
    roll: 0,
    hasSensor: false,
  })

  const [permission, setPermission] = useState<SensorPermission>('idle')
  const [sensorEnabled, setSensorEnabled] = useState(false)
  const [compassActive, setCompassActive] = useState(false)

  // Allow caller (preset switch) to update fallback heading when sensor isn't driving
  const setManualBaseHeading = useCallback((heading: number, pitch = 2) => {
    if (!orientationRef.current.hasSensor) {
      orientationRef.current.heading = normalizeDeg(heading)
      orientationRef.current.pitch = pitch
    }
  }, [])

  const requestSensorPermission = useCallback(async () => {
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      setPermission('unsupported')
      return false
    }

    const ctor = window.DeviceOrientationEvent as unknown as DeviceOrientationConstructorWithPermission
    if (typeof ctor.requestPermission === 'function') {
      try {
        const res = await ctor.requestPermission()
        if (res === 'granted') {
          setPermission('granted')
          setSensorEnabled(true)
          return true
        }
        setPermission('denied')
        return false
      } catch {
        setPermission('denied')
        return false
      }
    }

    // Android Chrome & non-iOS browsers do not require explicit permission prompt
    setPermission('granted')
    setSensorEnabled(true)
    return true
  }, [])

  useEffect(() => {
    if (!sensorEnabled || paused) return

    let receivedAbsolute = false

    const handleEvent = (ev: DeviceOrientationEvent, isAbsolute: boolean) => {
      if (document.hidden) return
      if (!isAbsolute && receivedAbsolute) return
      if (isAbsolute) receivedAbsolute = true

      const e = ev as DeviceOrientationEventWithWebkit
      const hasAlpha = typeof e.alpha === 'number' && typeof e.beta === 'number' && typeof e.gamma === 'number'
      if (!hasAlpha) return

      const raw = eulerToCameraAngles(
        e.alpha!,
        e.beta!,
        e.gamma!,
        e.webkitCompassHeading,
      )

      const prev = orientationRef.current
      if (!prev.hasSensor) {
        orientationRef.current = {
          heading: raw.heading,
          pitch: raw.pitch,
          roll: raw.roll,
          hasSensor: true,
        }
        setCompassActive(true)
      } else {
        // Low-pass smoothing: crisp response without label jitter
        prev.heading = smoothAngleDeg(prev.heading, raw.heading, 0.22)
        prev.pitch = prev.pitch + (raw.pitch - prev.pitch) * 0.22
        prev.roll = prev.roll + (raw.roll - prev.roll) * 0.18
      }
    }

    const onAbsolute = (e: Event) => handleEvent(e as DeviceOrientationEvent, true)
    const onRelative = (e: Event) => handleEvent(e as DeviceOrientationEvent, false)

    window.addEventListener('deviceorientationabsolute', onAbsolute, true)
    window.addEventListener('deviceorientation', onRelative, true)

    return () => {
      window.removeEventListener('deviceorientationabsolute', onAbsolute, true)
      window.removeEventListener('deviceorientation', onRelative, true)
    }
  }, [sensorEnabled, paused])

  return {
    orientationRef,
    permission,
    compassActive,
    requestSensorPermission,
    setManualBaseHeading,
  }
}
