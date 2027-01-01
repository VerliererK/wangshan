import type { Viewpoint } from '../types/peak'

/**
 * Curated Taiwan viewpoints with surveyed WGS84 coordinates for instant preview & summit lookup.
 */
export const TAIWAN_PRESETS: Viewpoint[] = [
  {
    id: 'hehuanshan-main',
    name: '合歡山主峰',
    region: '南投・中央山脈',
    lat: 24.14264,
    lon: 121.27158,
    ele: 3417,
    defaultHeading: 96,
    defaultPitch: 2,
  },
  {
    id: 'songxuelou',
    name: '合歡山松雪樓',
    region: '花蓮・合歡東峰／奇萊展望',
    lat: 24.14217,
    lon: 121.28422,
    ele: 3150,
    defaultHeading: 204,
    defaultPitch: 15,
  },
  {
    id: 'yushan-main',
    name: '玉山主峰',
    region: '南投・玉山山脈',
    lat: 23.46999,
    lon: 120.95727,
    ele: 3952,
    defaultHeading: 42,
    defaultPitch: 0,
  },
  {
    id: 'ogasawara',
    name: '阿里山小笠原山',
    region: '嘉義・玉山群峰展望',
    lat: 23.50678,
    lon: 120.82353,
    ele: 2488,
    defaultHeading: 106,
    defaultPitch: 5,
  },
  {
    id: 'qixingshan',
    name: '七星山主峰',
    region: '臺北・陽明山國家公園',
    lat: 25.1707,
    lon: 121.55344,
    ele: 1120,
    defaultHeading: 268,
    defaultPitch: 0,
  },
  {
    id: 'xiangshan',
    name: '象山六巨石',
    region: '臺北・信義區',
    lat: 25.02735,
    lon: 121.57611,
    ele: 183,
    defaultHeading: 355,
    defaultPitch: 2,
  },
]
