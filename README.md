[![望山 Wangshan，認出眼前的山。喜馬拉雅山景上標示聖母峰與洛子峰。](public/wangshan-social.jpg)](https://verliererk.github.io/wangshan/)

# 望山 Wangshan

**[開啟望山](https://verliererk.github.io/wangshan/)** · [下載 GPS 範例照片](docs/photo-regression.md#海外-gps-照片) · [開發計畫](docs/roadmap.md) · [MIT 授權](LICENSE)

把手機對準群山，看看眼前是哪一座峰。也可以匯入帶 GPS 的照片，讓望山自動比對稜線、標出山名與海拔，再匯出山岳海報。全球約 **52 萬座山峰**，免安裝、免帳號。

Wangshan is an open-source AR peak finder for your browser. Identify mountains with your camera or match the skyline in a geotagged photo, then export a labeled mountain poster.

<p align="center">
  <img src="docs/images/hehuan.jpg" width="32%" alt="在合歡山主峰的模擬視野中查看附近山頭">
  <img src="docs/images/xueshan.jpg" width="32%" alt="匯入雪山東峰的照片，自動對齊後可調整比例、樣式或對齊">
  <img src="docs/images/style.jpg" width="32%" alt="在樣式面板選擇極簡海報，調整稜線、海拔與距離">
</p>

## 第一次使用

- **在室內試玩**　直接左右拖曳模擬視野，或點左上角地名，從合歡山主峰切換到河口湖大石公園、三尖峰山屋或 Kala Patthar。
- **在山上認山頭**　點「開 AR 相機」，依提示允許相機、定位與方向感測。若手機羅盤有偏差，單指拖曳微調，雙指縮放。
- **用相簿照片**　點「載入照片」，等候自動對齊。照片沒有 GPS 時，指定拍攝地點。若山名有偏移，可參考[照片校準](#照片校準)。

按下快門或匯入照片後，確認山名位置就能分享或下載高清 PNG。照片在裝置上處理。望山會依位置下載山頭分區與地形，搜尋時依山名前綴取用索引。請求不含照片、完整座標或搜尋原文，伺服器可從檔名推知大致範圍。

## 同一張照片，兩種樣式

| 膠囊風 | 極簡海報 |
| :---: | :---: |
| [![三尖峰的膠囊風標籤與稜線](docs/images/capsule.jpg)](docs/images/capsule.jpg) | [![三尖峰的極簡海報，山名在天空上使用深色，在岩壁上使用白色](docs/images/poster.jpg)](docs/images/poster.jpg) |

**膠囊風**統一向右上方傾斜 45°，百岳用金色、小百岳用綠色、一般山峰用青色。**極簡海報**維持水平排字，用細線指向峰頂，編輯和匯出時依每個標籤的背景亮度選用深色或白字，明暗交界加上描邊，白色天空也能看清山名。

照片會優先標出代表性山頭，依畫面空間和山名長度最多顯示 8 座。切換比例時，望山會依裁切範圍重新排版。開關面板時山名位置保持一致，匯出的 PNG 沿用預覽構圖。

從高山遠眺時，望山會優先標示附近山峰和明顯高出前方稜線的山頭。距離遠且比拍攝點低很多，或幾乎貼著前方稜線的山頭，預設可能略過。長焦照片會保留這些候選山頭。也可以在首頁設定開啟「顯示更多遠山」，其中被山脊遮住的山峰會以半透明標示。

- **比例**　匯入照片預設保留原始比例，也可選 `9:16` 限時動態、`4:5` 貼文、`1:1` 或 `16:9`。
- **樣式**　切換標籤、稜線、海拔與距離。「更多顯示設定」可開關極簡落款，在台灣還可選「僅百岳」。落款顯示拍攝點、可用的海拔、方向和日期，長地名最多顯示兩行。
- **對齊**　重試自動比對或微調角度。點「完成」回到編輯首頁，匯出圖會移除羅盤和操作按鈕。

## 照片校準

1. **確認拍攝點**。選「載入照片」。若照片沒有 GPS 且尚未指定位置，點「選擇拍攝地點」。例如在中霸坪步道往南拍大小霸，請選「中霸坪步道」。也可點上方地名更換位置或輸入座標，海拔留空時由地形估算。
2. **檢查自動對齊**。匯入照片或更換拍攝點後，系統會利用山形及可用的 EXIF 方向與焦距比對一次。「已對齊近景」表示預覽與匯出只顯示吻合的近景。若稜線不清楚，系統會保留設定，可選「對齊 → 自動對齊」重試。相機定格後也能用這個按鈕比對。
3. **手動微調**。單指拖曳調整方位與仰角，雙指縮放調整水平視角（FOV）。「對齊」面板提供視角與水平滑桿。開啟「對齊 → 進階校正」可選焦段或直接輸入四項角度。FOV 範圍為 6° 至 112°，以未裁切照片為準。開始微調會取消等待中的對齊。
4. **隱藏與復原**。點山名可隱藏該標籤，誤觸時點「復原」。提示消失後，可從右上角「⋯ 更多 → 還原隱藏的山名」一次顯示全部。若要恢復完整距離及初始角度，選「更多 → 重置對齊」。

## 山頭與展望點

台灣收錄約 **4,500 座**山頭，優先標示百岳、小百岳與 3,000 公尺級主要山峰。部署時會更新 OpenStreetMap 資料，實際數量隨之變動。內建 8 個展望點，包括合歡山主峰、松雪樓、玉山主峰、玉山北峰、中霸坪步道、阿里山小笠原山、七星山主峰與象山。

海外快照收錄 **519,263 座**有名稱和海拔的 OSM 山峰與火山。依即時 GPS、照片 EXIF 或手動拍攝點載入附近分區。支援直接搜尋「富士山」、「Tre Cime」、「Drei Zinnen」、「聖母峰」、「Ama Dablam」等名稱。選取山頂會把相機放在該山頂，若要遠看山峰，請選附近的展望點。

| 地區 | 可直接試看的拍攝點 |
| --- | --- |
| 日本 | 河口湖大石公園、立山室堂、上高地河童橋 |
| 義大利多洛米蒂 | 三尖峰山屋、Seceda 刀鋒山 |
| 尼泊爾 EBC 健行沿線 | 南池展望點、Tengboche、Kala Patthar、EBC 南坡基地營 |

其他地區可輸入兩個字以上的山名前綴或貼上 WGS84 十進位座標，南緯、西經用負數。海外會暫停「僅百岳」篩選，回到台灣自動恢復。行前請在有網路時先開啟預計造訪的區域，待地形和山名載入後，再測試離線重開。裝置可能清除快取，山頭資料與遮蔽判斷也可能有誤。**請勿將望山用於導航。**

## 參與開發

使用 Node.js 22.18 以上版本，在專案根目錄執行 `npm ci` 和 `npm run dev`。手機測試相機與羅盤需要 HTTPS。

[開發與地形取樣指南](docs/development.md) · [海外資料與重建方式](docs/world-peaks.md) · [實照回測](docs/photo-regression.md) · [開發計畫](docs/roadmap.md)

## 授權與資料致謝

* 程式碼採 [MIT License](LICENSE) 開源。
* 台灣地形取自內政部 [20 公尺網格數值地形模型資料](https://data.gov.tw/dataset/35430)，依[政府資料開放授權條款第 1 版](https://data.gov.tw/license)利用。詳見[取樣與衍生網格說明](docs/development.md#地形資料與取樣)。
* 全球高程圖磚取自 [AWS Open Data Terrain Tiles (Terrarium)](https://registry.opendata.aws/terrain-tiles/)
* 山頭資料來自 [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright)，台灣另合併百岳／小百岳名錄。衍生資料庫 `public/data/peaks-tw.json`、`public/data/world/` 與 `src/data/peaks-world.json` 依 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 提供。百岳與小百岳的 `osmId` 為對應節點，其他 OSM 山峰的 `id` 以 `o` 開頭。
* 三尖峰與 Seceda 近景網格取自南蒂羅爾自治省 [Modello Digitale del Terreno (DTM 2,5m)](https://data.civis.bz.it/it/dataset/modello-digitale-del-terreno-dtm-25m)，依 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) 提供。

### 圖片來源

下列第三方照片各自適用所列授權，程式碼的 MIT 授權不涵蓋這些照片。

* 封面由 Jason Freeman / GoWild Images Australia 的 [GoWildImages MtEverest NEP0555](https://commons.wikimedia.org/?curid=31573945) 製作，原圖採 [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)，經裁切、調色並加上品牌與山峰標示。
* 手機截圖中的 [Xueshan mountain](https://commons.wikimedia.org/?curid=154285970) 由 [Nihongarden](https://commons.wikimedia.org/wiki/User:Nihongarden) 拍攝，採 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)，經縮放並加上望山介面與山名。
* 兩種樣式的比較圖取自 [Friedrich-Karl Mohr](https://de.wikipedia.org/wiki/User:FkMohr) 的 [DreiZinnenP](https://commons.wikimedia.org/?curid=62739568)，採 [CC BY 3.0 DE](https://creativecommons.org/licenses/by/3.0/de/)，經望山標註、匯出並縮放。
