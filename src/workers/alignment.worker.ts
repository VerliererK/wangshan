import {
  alignPhoto, type AlignmentHints, type AlignmentSolution, type AlignmentTerrain,
} from '../lib/photoAlignment.ts'
import { extractSkyline, type PhotoPixels } from '../lib/skyline.ts'

export interface AlignmentRequest {
  photo: PhotoPixels
  terrain: AlignmentTerrain
  hints: AlignmentHints
}

self.onmessage = ({ data }: MessageEvent<AlignmentRequest>) => {
  const skyline = extractSkyline(data.photo)
  const result = skyline && alignPhoto(skyline, data.terrain, data.hints)
  const solution: AlignmentSolution | null = result?.confidence ? {
    projection: result.projection,
    visibleBands: result.visibleBands,
  } : null
  self.postMessage(solution)
}
