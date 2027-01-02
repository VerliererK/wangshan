# 望山開發指南

## 本地開發

請使用 Node.js 22.18 以上版本。

```bash
npm ci
npm run dev
```

執行 `npm test`，可在無網路下驗證山峰座標、地形圖磚、投影、遮蔽、照片對齊與匯出比例。另有[實照回測說明](photo-regression.md)。推送前請執行 `npm run build && npm run lint`。如要模擬 GitHub Pages 的子目錄部署，建置時設定 `BASE_PATH=/wangshan/`。

## 更新台灣山頭資料

執行以下指令重新抓取全台灣 OpenStreetMap 山頭並合併百岳／小百岳標籤。

```bash
npm run data:peaks
```

也可用 `npm run data:peaks -- /path/to/overpass.json` 重播 Overpass 查詢結果。比對依山名、別名、距離與高度篩選，保留基點與主峰的區別。查詢不完整或百岳、小百岳有缺漏時，腳本會失敗，部署沿用已核對的資料。

> 手機測試相機與羅盤功能必須透過 HTTPS（可直接開啟 GitHub Pages 網址，或在本地使用 `cloudflared tunnel --url http://localhost:5173`）。

## 即時 AR 與省電模式

即時 AR 將 GPS 和裝置姿態換算為拍攝位置與方向，支援手機直拍和橫拍。Web Worker 根據地形計算天際線與山脊遮蔽。

* 靜止畫面跳過重繪（Dirty-check），零 React 每幀重渲染。
* 內建 **省電模式**，向相機要求 `720p / 24fps`，實際規格由裝置決定。Canvas 更新頻率上限約 `30fps`。
* 進入定格編輯或切換背景分頁時自動暫停／釋放相機與 GPS 監聽。
* 即時 GPS 移動 150 公尺或高度變化 6 公尺才重新計算 DEM 天際線。Worker 保留最近使用的圖磚，匯入照片則依拍攝點重新計算。

## 地形資料與取樣

全台圖磚取自內政部 20m DTM，依觀測位置按需載入，不加入 PWA 預快取。近景 120m 至 3.8km 使用原始網格間距，中景至 18km、遠景至 120km 分別以 80m 和 320m 取樣。遠景混合區塊平均值和最高點，減少山脊被抹平的情況。全台圖磚以整數公尺儲存，大小霸和玉山保留原有的分米精度近景網格。地形只能近似峭壁，不含樹冠、建築和雲層。

即時 AR 使用 0.5° 方位間隔。匯入時若 EXIF 推估水平視角小於 20°，才會使用 0.125° 間隔，在台灣另把 20m 網格延伸到 9km。照片比對在獨立 Worker 內使用長邊最多 520px 的縮圖，結束後立即釋放。

加里山一帶有官方資料缺值，另有部分離島未涵蓋。遇到缺值或圖磚失效時，Worker 會向 Terrarium 取得備援資料。若地形來源都不可用，仍可使用山峰的方位與仰角。遮蔽只取山峰前方至少 80m 且距離至少縮短 4% 的累積地形角度，保留高度和角度容差。9km 外的遮蔽紀錄約每增加 1% 距離取一次，減少漏掉遠峰前方山脊的情形。

* 地形資料由內政部提供，取自[內政部 20 公尺網格數值地形模型資料](https://data.gov.tw/dataset/35430) 2025 年版，依[政府資料開放授權條款－第 1 版](https://data.gov.tw/license)利用。本站裁切、分級取樣並在顯示時內插。原始資料與衍生網格適用上述授權。
* 來源檔案為 `DEM_tawiwan_V2025.tif`，本次使用[公開鏡像](https://github.com/iche21-png/tw-moi-open-data-mirror/releases/tag/tgos-2025-pin)的全臺壓縮檔，SHA-256 為 `2e1cd738b3c3abbcfdbce79ac18a5818a6ec80aa32c2813f0e21cfd909be295c`。解壓後執行 `uv run --with rasterio python scripts/tile-dtm.py /path/to/DEM_tawiwan_V2025.tif` 可重建全台圖磚與投影係數，執行 `uv run --with rasterio python scripts/extract-dtm.py /path/to/DEM_tawiwan_V2025.tif` 可重建網格及座標轉換參數。
* 山頂與步道座標參考 [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright)，包括[大霸尖山](https://www.openstreetmap.org/node/4705115484)、[小霸尖山](https://www.openstreetmap.org/node/1529106726)、[中霸坪附近步道](https://www.openstreetmap.org/way/575977951)及[玉山北峰](https://www.openstreetmap.org/node/625239452)。步道預設點為估計的拍攝位置。
