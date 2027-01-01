import type { Viewpoint } from '../types/peak'

/**
 * Curated Taiwan viewpoints for instant desktop/indoor testing & virtual summit lookup.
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
  },
  {
    id: 'songxuelou',
    name: '合歡山松雪樓',
    region: '花蓮・合歡東峰／奇萊展望',
    lat: 24.14217,
    lon: 121.28422,
    ele: 3150,
    defaultHeading: 196,
  },
  {
    id: 'yushan-main',
    name: '玉山主峰',
    region: '南投・玉山山脈',
    lat: 23.4705,
    lon: 120.9576,
    ele: 3954,
    defaultHeading: 42,
  },
  {
    id: 'ogasawara',
    name: '阿里山小笠原山',
    region: '嘉義・玉山群峰展望',
    lat: 23.5068,
    lon: 120.8235,
    ele: 2490,
    defaultHeading: 106,
  },
  {
    id: 'qixingshan',
    name: '七星山主峰',
    region: '臺北・陽明山國家公園',
    lat: 25.1707,
    lon: 121.5534,
    ele: 1122,
    defaultHeading: 268,
  },
  {
    id: 'xiangshan',
    name: '象山六巨石',
    region: '臺北・信義區',
    lat: 25.0273,
    lon: 121.5761,
    ele: 185,
    defaultHeading: 355,
  },
]
