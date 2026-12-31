# 望山 Wangshan

開源、免帳號、低耗電的 **台灣 AR 認山頭 PWA** —— 專為現場相機即時辨識台灣群山與 **Instagram 質感無雜訊出圖** 打造。

## 核心特色

* **即時 AR 相機認山頭**
  * 透過裝置 GPS 與 3D 歐拉角姿態換算（同時支援手機直拍與橫拍），搭配 AWS Open Data 高程圖磚（Terrarium DEM）在 Web Worker 計算真實地形天際線與山脊遮蔽。
  * **單指拖曳微調方位／仰角**、**雙指縮放校正鏡頭 FOV**，輕鬆克服山區手機羅盤偏移。
* **先定格微調，再輸出高清無雜訊 IG 圖**
  * 按下快門後立即定格畫面並暫停相機省電，可在靜止照片上細調稜線對齊，**點擊任一山名可單獨隱藏**不需要的小山頭。
  * 一鍵切換輸出比例：**`9:16`（IG 限動）**、**`4:5`（IG 貼文）**、**`1:1`**、**`16:9`（橫式風景）**、**原始比例**，光學自動換算 FOV 保持山名與實景精準貼合。
  * 輸出由 Canvas 高解析度向量重繪，**完全隱藏羅盤與控制按鈕**，並支援手機原生系統分享。
* **雙重質感視覺風格（即時切換）**
  * **膠囊風**：類 PeakVisor 45° 斜角膠囊標籤（百岳金色標記、小百岳松綠色標記、一般山峰青色標記）＋ 雙層高對比山稜線。
  * **極簡海報風**：日系山岳攝影排版（思源宋體＋等寬海拔字體＋極細垂直引線＋可選底部極簡落款）。
* **為登山設計的低耗電架構**
  * 靜止畫面跳過重繪（Dirty-check），零 React 每幀重渲染。
  * 內建 **省電模式**（限制相機 `720p / 24fps` 與 Canvas `30fps`）。
  * 進入定格編輯或切換背景分頁時自動暫停／釋放相機與 GPS 監聽。
  * 移動超過 150 公尺才重新計算 DEM 天際線，已載入圖磚透過 Worker LRU 與 Service Worker 快取。

## 台灣山頭資料庫

* 內建台灣 **百岳（100 座）**、**小百岳（100 座）** 與 3000 公尺級主要山峰優先權重，並附帶 OpenStreetMap Overpass 腳本（`npm run data:peaks`），於 GitHub Actions 部署時自動合併全台灣 `natural=peak` 山頭資料（約 4,000+ 座）。
* 內建 6 個台灣熱門山頂模擬展望（合歡山主峰、松雪樓、玉山主峰、阿里山小笠原山、七星山主峰、象山），在室內或電腦瀏覽器也能直接測試。

## 本地開發

```bash
npm install
npm run dev
```

重新抓取全台灣 OpenStreetMap 山頭並合併百岳／小百岳標籤：

```bash
npm run data:peaks
```

> 手機測試相機與羅盤功能必須透過 HTTPS（可直接開啟 GitHub Pages 網址，或在本地使用 `cloudflared tunnel --url http://localhost:5173`）。

## 授權與資料致謝

* 程式碼採 **MIT License** 開源。
* 高程圖磚：[AWS Open Data Terrain Tiles (Terrarium)](https://registry.opendata.aws/terrain-tiles/)
* 山頭資料：OpenStreetMap contributors（ODbL）、台灣百岳／小百岳公開資料集
