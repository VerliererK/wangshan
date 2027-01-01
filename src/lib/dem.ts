const DEG2RAD = Math.PI / 180

export interface DemBandSpec {
  zoom: number
  minDistM: number
  maxDistM: number
  stepM: number
  dtmStepM: number
}

/**
 * 6-tier progressive distance bands balancing razor-sharp close summits (z=13, ~17.5m/px)
 * with low bandwidth & battery (~45-55 Terrarium tiles total, cached by Worker LRU & SW).
 */
export const DEM_BANDS: DemBandSpec[] = [
  { zoom: 13, minDistM: 120, maxDistM: 1500, stepM: 22, dtmStepM: 10 },
  { zoom: 12, minDistM: 1500, maxDistM: 3800, stepM: 50, dtmStepM: 10 },
  { zoom: 11, minDistM: 3800, maxDistM: 9000, stepM: 140, dtmStepM: 50 },
  { zoom: 11, minDistM: 9000, maxDistM: 18000, stepM: 240, dtmStepM: 50 },
  { zoom: 10, minDistM: 18000, maxDistM: 45000, stepM: 500, dtmStepM: 200 },
  { zoom: 9, minDistM: 45000, maxDistM: 120000, stepM: 1100, dtmStepM: 200 },
]

/** Cumulative line-of-sight distances, always strictly increasing. */
function occlusionRadiiKm() {
  const radii: number[] = []
  for (let d = 120; d < 9000; d *= 1.05) radii.push(d / 1000)
  // At long range, 5% steps can miss several km of blocking terrain ahead
  // of a summit. Use ~1% steps snapped to samples we already trace.
  let last = 0
  for (const { minDistM, maxDistM, dtmStepM } of DEM_BANDS) {
    if (minDistM < 9000) continue
    for (let d = minDistM; d <= maxDistM; d += dtmStepM) {
      if (d - last >= d * 0.01 || d === maxDistM) {
        radii.push(d / 1000)
        last = d
      }
    }
  }
  return radii
}

export const OCCLUSION_SHELL_KM = occlusionRadiiKm()

export function terrariumTileUrl(z: number, x: number, y: number): string {
  return `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`
}

/** Convert WGS84 lat/lon to fractional Web Mercator tile coordinates at zoom z */
export function latLonToTileFloat(
  lat: number,
  lon: number,
  z: number,
): { tx: number; ty: number } {
  const n = 1 << z
  const latRad = lat * DEG2RAD
  const tx = ((lon + 180) / 360) * n
  const ty =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) * 0.5) * n
  return { tx, ty }
}

/** Decode Terrarium RGB pixel into elevation in meters */
export function decodeTerrarium(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768
}

/** Compute list of unique (z, x, y) tiles covering a radius around (lat, lon) */
export function tilesForRadius(
  lat: number,
  lon: number,
  radiusM: number,
  zoom: number,
): Array<{ z: number; x: number; y: number }> {
  const latDelta = radiusM / 110500
  const lonDelta = radiusM / (111320 * Math.max(0.2, Math.cos(lat * DEG2RAD)))

  const nw = latLonToTileFloat(lat + latDelta, lon - lonDelta, zoom)
  const se = latLonToTileFloat(lat - latDelta, lon + lonDelta, zoom)
  const maxTile = (1 << zoom) - 1

  const x0 = Math.max(0, Math.floor(nw.tx))
  const x1 = Math.min(maxTile, Math.floor(se.tx))
  const y0 = Math.max(0, Math.floor(nw.ty))
  const y1 = Math.min(maxTile, Math.floor(se.ty))

  const tiles: Array<{ z: number; x: number; y: number }> = []
  for (let x = x0; x <= x1; x++) {
    for (let y = y0; y <= y1; y++) {
      tiles.push({ z: zoom, x, y })
    }
  }
  return tiles
}
