import {
  alignPhoto, type AlignmentHints, type AlignmentSolution, type AlignmentTerrain,
} from '../lib/photoAlignment.ts'
import { extractSkyline, type PhotoPixels } from '../lib/skyline.ts'

export interface AlignmentRequest {
  photo: PhotoPixels
  terrain: AlignmentTerrain
  hints: AlignmentHints
}

function matchPhoto(data: AlignmentRequest) {
  const skyline = extractSkyline(data.photo)
  const result = skyline && alignPhoto(skyline, data.terrain, data.hints)
  if (result?.confidence) return result

  // Bright snow and clouds can look similar. Only retry when a substantial
  // part of the path shows reversed contrast and demand a distinct match.
  const snow = extractSkyline(data.photo, 'snow')
  const alternate = snow && alignPhoto(snow, data.terrain, data.hints)
  return alternate && alternate.shape > 0.78 && alternate.margin > 0.15 ? alternate : null
}

self.onmessage = ({ data }: MessageEvent<AlignmentRequest>) => {
  const result = matchPhoto(data)
  const solution: AlignmentSolution | null = result?.confidence ? {
    projection: result.projection,
    visibleBands: result.visibleBands,
  } : null
  self.postMessage(solution)
}
