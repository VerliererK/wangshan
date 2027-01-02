# 望山 Wangshan

開源、免帳號的 **AR 認山頭 PWA**。在台灣和海外都能開啟相機或載入 GPS 照片，對照山名與稜線，再匯出適合 Instagram 的照片。

想先試海外山景，可以點左上角的地名，選「日本 → 河口湖大石公園」、「多洛米蒂 → 三尖峰山屋」或「尼泊爾 EBC → Kala Patthar」。也可以直接[下載帶 GPS 的實照](docs/photo-regression.md#海外-gps-照片)匯入。

[開啟望山](https://verliererk.github.io/wangshan/) · [照片校準](#照片校準) · [開發計畫](docs/roadmap.md)

## 核心特色

* **即時 AR 相機認山頭**
  * 透過裝置 GPS 與 3D 歐拉角姿態換算（同時支援手機直拍與橫拍），在 Web Worker 使用台灣內政部 20m DTM、全球 Terrarium 圖磚及部分地區的高解析度地形，計算天際線與山脊遮蔽。
  * **單指拖曳微調方位／仰角**、**雙指縮放校正鏡頭 FOV**，輕鬆克服山區手機羅盤偏移。
* **從相簿認山頭**
  * 匯入照片後讀取 EXIF GPS，從照片中的天空邊界與拍攝點四周的地形估算方位、仰角、水平傾角和水平視角（FOV）。缺少 GPS 時可搜尋山頭、選擇展望點或輸入座標。
  * 照片只在裝置上處理。網站依位置下載山頭分區與地形，搜尋時依山名前綴取用索引。請求不含照片、完整座標或搜尋原文，服務端可從檔名推知大致範圍。
* **定格編輯與分享**
  * 按下快門或匯入照片後，先確認山名位置。需要調整時再開啟「比例」、「樣式」或「對齊」面板。
  * 「比例」提供 `9:16`（限動）、`4:5`（貼文）、`1:1`、`16:9` 及原始比例。匯入照片預設保留原始比例。
  * 「樣式」可切換標籤風格、稜線、海拔與距離。「更多顯示設定」可切換極簡落款，在台灣還可選「僅百岳」。
  * 點「完成」回到編輯首頁，再分享或下載高清 PNG。匯出圖不含羅盤與控制按鈕。
* **雙重質感視覺風格（即時切換）**
  * **膠囊風**：類 PeakVisor 45° 斜角膠囊標籤（百岳金色標記、小百岳松綠色標記、一般山峰青色標記）＋ 雙層高對比山稜線。
  * **極簡海報**使用細引線與等寬海拔數字。編輯及匯出照片時，每個山名依背景亮度選擇深色或白字，明暗交界加上描邊。
* **為登山設計的低耗電架構**
  * 靜止畫面跳過重繪（Dirty-check），零 React 每幀重渲染。
  * 內建 **省電模式**，向相機要求 `720p / 24fps`，實際規格由裝置決定。Canvas 更新頻率上限約 `30fps`。
  * 進入定格編輯或切換背景分頁時自動暫停／釋放相機與 GPS 監聽。
  * 即時 GPS 移動 150 公尺或高度變化 6 公尺才重新計算 DEM 天際線。Worker 保留最近使用的圖磚，匯入照片則依拍攝點重新計算。

## 台灣山頭資料庫

* 內建台灣 **百岳（100 座）**、**小百岳（100 座）** 與 3000 公尺級主要山峰優先權重，並附帶 OpenStreetMap Overpass 腳本（`npm run data:peaks`），於 GitHub Actions 部署時自動合併全台灣 `natural=peak` 山頭資料。此版快照共 4,470 座。
* 內建 8 個台灣熱門展望點（合歡山主峰、松雪樓、玉山主峰、玉山北峰、中霸坪步道、阿里山小笠原山、七星山主峰、象山），在室內或電腦瀏覽器也能直接測試。

## 海外山頭與展望點

海外快照收錄 **519,263 座**有名稱和海拔的 OSM 山峰與火山。依即時 GPS、照片 EXIF 或手動拍攝點載入附近分區。支援直接搜尋「富士山」、「Tre Cime」、「Drei Zinnen」、「聖母峰」、「Ama Dablam」等名稱。選取山頂會把相機放在該山頂，若要遠看山峰，請選附近的展望點。

| 地區 | 可直接試看的拍攝點 |
| --- | --- |
| 日本 | 河口湖大石公園、立山室堂、上高地河童橋 |
| 義大利多洛米蒂 | 三尖峰山屋、Seceda 刀鋒山 |
| 尼泊爾 EBC 健行沿線 | 南池展望點、Tengboche、Kala Patthar、EBC 南坡基地營 |

其他地區可輸入兩個字以上的山名前綴或貼上 WGS84 十進位座標，南緯、西經用負數。海外會暫停「僅百岳」篩選，回到台灣自動恢復。行前請在有網路時先開啟預計造訪的區域，待地形和山名載入後，再測試離線重開。裝置可能清除快取，沒有收錄或遮蔽判斷有誤的山頭請勿用於導航。

詳見[海外資料來源、地形精度與重建方式](docs/world-peaks.md)。

## 本地開發

```bash
npm install
npm run dev
```

使用 Node.js 22.18 以上版本執行 `npm test`，可在無網路下驗證山峰座標、地形圖磚、投影、遮蔽、照片對齊與匯出比例。另有[實照回測說明](docs/photo-regression.md)。

重新抓取全台灣 OpenStreetMap 山頭並合併百岳／小百岳標籤：

```bash
npm run data:peaks
```

也可用 `npm run data:peaks -- /path/to/overpass.json` 重播 Overpass 查詢結果。比對依山名、別名、距離與高度篩選，保留基點與主峰的區別。查詢不完整或百岳、小百岳有缺漏時，腳本會失敗，部署沿用已核對的資料。

> 手機測試相機與羅盤功能必須透過 HTTPS（可直接開啟 GitHub Pages 網址，或在本地使用 `cloudflared tunnel --url http://localhost:5173`）。

## 授權與資料致謝

* 程式碼採 **MIT License** 開源。
* 高程圖磚：[AWS Open Data Terrain Tiles (Terrarium)](https://registry.opendata.aws/terrain-tiles/)
* 山頭資料來自 [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright)，台灣另合併百岳／小百岳名錄。衍生資料庫 `public/data/peaks-tw.json`、`public/data/world/` 與 `src/data/peaks-world.json` 依 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 提供。百岳與小百岳的 `osmId` 為對應節點，其他 OSM 山峰的 `id` 以 `o` 開頭。
* 三尖峰與 Seceda 近景網格取自南蒂羅爾自治省 [Modello Digitale del Terreno (DTM 2,5m)](https://data.civis.bz.it/it/dataset/modello-digitale-del-terreno-dtm-25m)，依 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) 提供。

## 照片校準

1. **確認拍攝點**。選「載入照片」。若照片沒有 GPS 且尚未指定位置，點「選擇拍攝地點」。例如在中霸坪步道往南拍大小霸，請選「中霸坪步道」。也可點上方地名更換位置或輸入座標，海拔留空時由地形估算。
2. **檢查自動對齊**。匯入照片或更換拍攝點後，系統會利用山形及可用的 EXIF 方向與焦距比對一次。「已對齊近景」表示預覽與匯出只顯示吻合的近景。若稜線不清楚，系統會保留設定，可選「對齊 → 自動對齊」重試。相機定格後也能用這個按鈕比對。
3. **手動微調**。單指拖曳調整方位與仰角，雙指縮放調整水平視角（FOV）。「對齊」面板提供視角與水平滑桿。開啟「對齊 → 進階校正」可選焦段或直接輸入四項角度。FOV 範圍為 6° 至 112°，以未裁切照片為準。開始微調會取消等待中的對齊。
4. **隱藏與復原**。點山名可隱藏該標籤，誤觸時點「復原」。提示消失後，可從右上角「⋯ 更多 → 還原隱藏的山名」一次顯示全部。若要恢復完整距離及初始角度，選「更多 → 重置對齊」。

## 地形資料與取樣

全台圖磚取自內政部 20m DTM，依觀測位置按需載入，不加入 PWA 預快取。近景 120m 至 3.8km 使用原始網格間距，中景至 18km、遠景至 120km 分別以 80m 和 320m 取樣。遠景混合區塊平均值和最高點，減少山脊被抹平的情況。全台圖磚以整數公尺儲存，大小霸和玉山保留原有的分米精度近景網格。地形只能近似峭壁，不含樹冠、建築和雲層。

即時 AR 使用 0.5° 方位間隔。匯入時若 EXIF 推估水平視角小於 20°，才會使用 0.125° 間隔，在台灣另把 20m 網格延伸到 9km。照片比對在獨立 Worker 內使用長邊最多 520px 的縮圖，結束後立即釋放。

加里山一帶有官方資料缺值，另有部分離島未涵蓋。遇到缺值或圖磚失效時，Worker 會向 Terrarium 取得備援資料。若地形來源都不可用，仍可使用山峰的方位與仰角。遮蔽只取山峰前方至少 80m 且距離至少縮短 4% 的累積地形角度，保留高度和角度容差。9km 外的遮蔽紀錄約每增加 1% 距離取一次，減少漏掉遠峰前方山脊的情形。

* 地形資料由內政部提供，取自[內政部 20 公尺網格數值地形模型資料](https://data.gov.tw/dataset/35430) 2025 年版，依[政府資料開放授權條款－第 1 版](https://data.gov.tw/license)利用。本站裁切、分級取樣並在顯示時內插。原始資料與衍生網格適用上述授權。
* 來源檔案為 `DEM_tawiwan_V2025.tif`，本次使用[公開鏡像](https://github.com/iche21-png/tw-moi-open-data-mirror/releases/tag/tgos-2025-pin)的全臺壓縮檔，SHA-256 為 `2e1cd738b3c3abbcfdbce79ac18a5818a6ec80aa32c2813f0e21cfd909be295c`。解壓後執行 `uv run --with rasterio python scripts/tile-dtm.py /path/to/DEM_tawiwan_V2025.tif` 可重建全台圖磚與投影係數，執行 `uv run --with rasterio python scripts/extract-dtm.py /path/to/DEM_tawiwan_V2025.tif` 可重建網格及座標轉換參數。
* 山頂與步道座標參考 [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright)，包括[大霸尖山](https://www.openstreetmap.org/node/4705115484)、[小霸尖山](https://www.openstreetmap.org/node/1529106726)、[中霸坪附近步道](https://www.openstreetmap.org/way/575977951)及[玉山北峰](https://www.openstreetmap.org/node/625239452)。步道預設點為估計的拍攝位置。
