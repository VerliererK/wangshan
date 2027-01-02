export type PeakTag = 'b' | 'x' // 'b' = 百岳, 'x' = 小百岳
export type TerrainSource = 'taiwan' | 'southTyrol' | 'terrarium'

export interface PeakRecord {
  id: string
  /** Source node for curated summits snapped to OpenStreetMap */
  osmId?: number
  /** Display name in Traditional Chinese or a local/international name */
  n: string
  /** Search aliases in other languages and scripts */
  a?: string[]
  /** Elevation in meters */
  e: number
  /** Latitude (WGS84) */
  la: number
  /** Longitude (WGS84) */
  lo: number
  /** Optional curated badge: b=百岳, x=小百岳 */
  t?: PeakTag
  /** Optional topographic prominence in meters */
  p?: number
  /** A named target of a featured overseas viewpoint, for label priority only */
  landmark?: true
  /** Optional mountain range or region */
  r?: string
}

export interface PeaksDataset {
  version: string
  source: string
  count: number
  peaks: PeakRecord[]
}

export interface Viewpoint {
  id: string
  name: string
  aliases?: string[]
  region: string
  lat: number
  lon: number
  /** Eye altitude in meters (ground + 1.6m, or GPS/manual altitude) */
  ele: number
  /** Suggested starting compass heading in degrees (0-360) for preset demo */
  defaultHeading?: number
  /** Suggested starting pitch angle in degrees for steep presets */
  defaultPitch?: number
  isLiveGps?: boolean
}

export interface PeakCandidate {
  peak: PeakRecord
  /** Distance in meters */
  distanceM: number
  /** True azimuth bearing in degrees [0, 360) */
  bearingDeg: number
  /** Apparent elevation angle in degrees (earth curvature + refraction corrected) */
  elevAngleDeg: number
  /** Composite importance score for label collision priority */
  score: number
  /** True if DEM terrain raymarch indicates a closer ridge hides this summit */
  occluded: boolean
  /** Weak visual target at wide angles. Still available for zoom and explicit selection. */
  lowVisibility?: boolean
}

/**
 * 360-degree terrain skyline profile computed by Web Worker.
 * Bins cover [0, 360) at stepDeg (e.g. 0.5 deg -> 720 bins).
 */
export interface HorizonData {
  lat: number
  lon: number
  eyeEle: number
  stepDeg: number
  bins: number
  /** Maximum horizon elevation angle (deg) per visual depth band (nearest -> farthest) */
  bandAngles: Float32Array[]
  /** Cumulative max horizon angle (deg) up to each radius in occlusionShellRadiiKm */
  occlusionShells: Float32Array[]
  /** Upper distance limits (km) matching occlusionShells */
  occlusionShellRadiiKm: number[]
  /** Distance (km) of the ridge forming the overall horizon at each bin */
  horizonDistKm: Float32Array
  /** Overall maximum horizon angle across all bands */
  maxAngles: Float32Array
}

export type LabelStyle = 'capsule' | 'editorial'

export type AspectRatioKey = '9:16' | '4:5' | '1:1' | '16:9' | 'original'

export interface DisplayOptions {
  style: LabelStyle
  showRidgeline: boolean
  showElevation: boolean
  showDistance: boolean
  baiyueOnly: boolean
  showOccluded: boolean
  showCaptionBar: boolean
  maxDistanceKm: number
}

export interface PlacedLabel {
  candidate: PeakCandidate
  /** Summit anchor point on canvas (CSS px or export px) */
  anchorX: number
  anchorY: number
  /** Label bounding box for hit-testing in freeze studio */
  hitX: number
  hitY: number
  hitW: number
  hitH: number
  /** Unrotated thickness for a -45° capsule, in the same units as hitW. */
  diagonalHeight?: number
}
