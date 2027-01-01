const DEG2RAD = Math.PI / 180

export interface DemBandSpec {
  zoom: number
  minDistM: number
  maxDistM: number
  stepM: number
}

/**
 * 4-tier progressive distance bands balancing skyline sharpness vs low bandwidth & battery:
 * ~40-50 Terrarium tiles total (~4-6 MB), cached by both Worker LRU and PWA Service Worker.
 */
export const DEM_BANDS: DemBandSpec[] = [
  { zoom: 12, minDistM: 280, maxDistM: 3500, stepM: 45 },
  { zoom: 11, minDistM: 3500, maxDistM: 14000, stepM: 200 },
  { zoom: 10, minDistM: 14000, maxDistM: 45000, stepM: 500 },
  { zoom: 9, minDistM: 45000, maxDistM: 120000, stepM: 1100 },
]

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
