import type { Viewpoint } from '../types/peak'

/**
 * Curated Taiwan viewpoints with surveyed WGS84 coordinates for instant preview & summit lookup.
 */
export const TAIWAN_PRESETS: Viewpoint[] = [
  {
    id: 'hehuanshan-main',
    name: '合歡山主峰',
    region: '南投・中央山脈',
    lat: 24.14261,
    lon: 121.27120,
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
    id: 'yushan-north',
    name: '玉山北峰',
    region: '南投・玉山主峰展望',
    lat: 23.48757,
    lon: 120.95950,
    ele: 3858,
    defaultHeading: 186,
    defaultPitch: 0,
  },
  {
    id: 'zhongba-trail',
    name: '中霸坪步道',
    region: '新竹・大小霸展望',
    lat: 24.46354,
    lon: 121.25750,
    ele: 3377,
    defaultHeading: 194,
    defaultPitch: -1,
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

// Camera sites, not the summits they look towards. Coordinates and source
// OSM IDs are documented in docs/world-peaks.md.
export const JAPAN_PRESETS: Viewpoint[] = [
  {
    id: 'kawaguchiko', name: '河口湖大石公園', region: '日本・富士山展望',
    aliases: ['Kawaguchiko', 'Oishi Park', 'Mount Fuji', '富士山'],
    lat: 35.52327, lon: 138.74654, ele: 835, defaultHeading: 185, defaultPitch: 5,
  },
  {
    id: 'murodo', name: '立山室堂', region: '日本・立山黑部',
    aliases: ['Murodo', 'Tateyama', '立山黒部'],
    lat: 36.57710, lon: 137.59564, ele: 2450, defaultHeading: 92, defaultPitch: 9,
  },
  {
    id: 'kappabashi', name: '上高地河童橋', region: '日本・穗高連峰',
    aliases: ['Kamikochi', 'Kappa Bridge', 'Kappabashi', '穂高連峰'],
    lat: 36.24884, lon: 137.63784, ele: 1500, defaultHeading: 11, defaultPitch: 14,
  },
]

export const DOLOMITES_PRESETS: Viewpoint[] = [
  {
    id: 'locatelli', name: '三尖峰山屋', region: '多洛米蒂・Tre Cime',
    aliases: ['Rifugio Locatelli', 'Locatelli', 'Dreizinnenhütte', 'Tre Cime', 'Drei Zinnen', 'Dolomites', 'Dolomiti', '義大利'],
    lat: 46.63694, lon: 12.31049, ele: 2405, defaultHeading: 195, defaultPitch: 9,
  },
  {
    id: 'seceda', name: 'Seceda 刀鋒山', region: '多洛米蒂・Odle 群峰',
    aliases: ['Secëda', 'Monte Seceda', 'Geisler', 'Dolomites', 'Dolomiti', '義大利'],
    lat: 46.60059, lon: 11.72578, ele: 2519, defaultHeading: 87, defaultPitch: 5,
  },
]

export const NEPAL_PRESETS: Viewpoint[] = [
  {
    id: 'kala-patthar', name: 'Kala Patthar', region: '尼泊爾・聖母峰展望',
    aliases: ['卡拉帕塔', '卡拉帕塔峰', '聖母峰', '珠穆朗瑪峰', 'Everest', 'EBC 健行'],
    lat: 27.99580, lon: 86.82844, ele: 5645, defaultHeading: 94, defaultPitch: 12,
  },
  {
    id: 'everest-base-camp', name: 'EBC 南坡基地營', region: '尼泊爾・昆布冰河',
    aliases: ['EBC', 'Everest Base Camp', '聖母峰基地營', '珠峰大本營', '聖母峰大本營', '珠穆朗瑪峰基地營'],
    lat: 27.99967, lon: 86.84880, ele: 5364, defaultHeading: 50, defaultPitch: 13,
  },
  {
    id: 'tengboche', name: 'Tengboche', region: '尼泊爾・Ama Dablam',
    aliases: ['天波切', '騰波切', '阿瑪達布朗峰', 'Ama Dablam', 'EBC 健行'],
    lat: 27.83581, lon: 86.76461, ele: 3867, defaultHeading: 57, defaultPitch: 10,
  },
  {
    id: 'namche', name: '南池展望點', region: '尼泊爾・Namche',
    aliases: ['南崎巴札', 'Namche Bazaar', 'Everest View', 'EBC 健行'],
    lat: 27.81162, lon: 86.71825, ele: 3885, defaultHeading: 55, defaultPitch: 7,
  },
]

export const PRESET_GROUPS = [
  { name: '台灣', spots: TAIWAN_PRESETS },
  { name: '日本', spots: JAPAN_PRESETS },
  { name: '多洛米蒂', spots: DOLOMITES_PRESETS },
  { name: '尼泊爾 EBC', spots: NEPAL_PRESETS },
]
export const ALL_PRESETS = PRESET_GROUPS.flatMap(group => group.spots)
