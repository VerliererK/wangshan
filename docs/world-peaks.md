# 海外山頭與地形

## 哪些情況需要當地網格

相機位置和山頂的 WGS84 座標決定水平角度，雙方的高程、距離、地球曲率和折射影響仰角。手機方位、照片裁切和鏡頭視角也會改變標記落點。地形網格另用於估算地面高度、判斷遮蔽、繪製稜線，以及在沒有可靠方位時比對天際線。

河口湖看富士山、Kala Patthar 看聖母峰的實照，使用全球 Terrarium 就能對齊。若山頂很近、山體狹窄、兩峰間有陡峭缺口，或全球圖磚在水面與雪地有異常，再針對實測誤差補強特定區域。

* 河口湖遊船實照 [52592661](https://commons.wikimedia.org/?curid=52592661) 在南方約 1.5 km 的湖岸，Terrarium z12 出現 2,176 m 的異常像素，z13 約 830 m。第二段取樣優先沿用本次已涵蓋的細圖磚，不額外擴大下載半徑。
* 多洛米蒂三尖峰的岩塔在全球圖磚上明顯低於實際峰頂。下表用兩張照片的 GPS，分別固定相機高度、角度及視角，只更換近景網格。比較的是 Cima Grande 方位的稜線仰角。最右欄依山頂座標與海拔推算，供比對用。兩處結果只代表這條視線。

| 拍攝點 | 到主峰距離 | 固定相機海拔 | 全球 Terrarium | 補入南蒂羅爾 DTM | 山頂仰角 |
| --- | ---: | ---: | ---: | ---: | ---: |
| [三尖峰山屋](https://commons.wikimedia.org/?curid=62739568) | 2,016 m | 2,408 m | 9.79° | 15.92° | 16.33° |
| [三尖峰步道](https://commons.wikimedia.org/?curid=80023291) | 1,111 m | 2,445 m | 14.47° | 25.83° | 26.49° |

EBC 南坡基地營位於冰河附近，拍攝位置沿步道移動幾百公尺，前方遮蔽就可能不同。想看聖母峰可先試 Kala Patthar。當 EXIF 高度低於估計地面超過約 100 m，落款會用「約」標出投影採用的估計高度，保留原始資料供手動調整。

## 山頭快照

山頭、火山和展望點座標來自 [© OpenStreetMap contributors](https://www.openstreetmap.org/copyright)。山頭分區與索引依 [ODbL 1.0](https://opendatacommons.org/licenses/odbl/1-0/) 提供。資料庫可以從本專案取得，個別節點可將山峰 ID 開頭的 `o` 去除，再開啟 `https://www.openstreetmap.org/node/<id>` 查閱。

使用 Node.js 22.18 以上版本，從專案根目錄執行。一般建置及使用者裝置都直接讀取已建好的快照，不會呼叫 Overpass。

```sh
npm run data:world
# 或使用先前完整保存的兩個 JSON 回應
npm run data:world -- /path/to/peaks.json /path/to/volcanoes.json
```

腳本分兩次查詢全球範圍的 `node["natural"="peak"]["ele"]["name"]` 與 `node["natural"="volcano"]["ele"]["name"]`，使用 `out body qt; out count;` 檢查完整性。先讀取並驗證兩份來源，拒絕服務錯誤、回應截斷及已知地標消失，避免用不完整結果取代快照。全球查詢較大，重跑時建議優先使用已儲存的回應。改版後要一併提交索引與分區。

* 排除台灣既有範圍、純數字名稱、單位不明或不在 1 至 8,849 m 的高度。座標保留五位小數，公尺四捨五入，例如聖母峰 8,848.86 m 顯示為 8,849 m。只有 OSM 原本具備可用的 `prominence` 才寫入突起度。
* 同位置節點及鄰近同高的火山節點會合併別名，優先保留山頂。富士山使用 [剣ヶ峰](https://www.openstreetmap.org/node/873531353)，與火山中心相差約 390 m。三尖峰各有自己的山頂節點。常用展望點對應的代表山峰會優先安排標籤，同樣接受地形遮蔽判斷。
* 目前共有 519,263 座海外山頭，分成 307 個地理分區與 256 個搜尋索引檔。`src/data/peaks-world.json` 記錄來源日期、外框、筆數及檔名。`public/data/world/*.peaks` 是 gzip 壓縮的 UTF-8 JSON，瀏覽器以 `DecompressionStream` 解壓。檔名包含壓縮內容的 CRC32 版本碼。
* `g*.peaks` 依地理密度二分，每個分區最多 3,200 筆 `PeakRecord`，視野跨越換日線時也會讀取另一側。台灣沿用 `peaks-tw.json`。海外分區共用 24 格記憶體快取，切換拍攝點會中止過期請求。
* `n*.peaks` 每列是 `[顯示名稱, 緯度, 經度, 海拔, ...別名]`。以查詢字串正規化後的前兩個字索引，支援全半形、大小寫、重音、Mt.、Mount 及部分中英日義德別名。可對已載入的山頭和展望點做更短的局部搜尋。資料缺漏或別名未收錄時可貼上座標。
* OpenStreetMap 的完整度、命名和高度品質因區域而異。照片上的「附近」表示 120 至 800 m 內最近的已知位置，實際投影始終使用照片原有的 GPS。

### 預設拍攝位置

預設點採用以下節點或建物、園區範圍中心。海拔與預設視向僅供起始預覽。表中流量是預設 80 km 範圍需要的山頭檔案大小，未含地形、字體與搜尋索引。

| 拍攝點 | OSM 來源 | 觀察方向 | 山頭檔 |
| --- | --- | --- | ---: |
| 河口湖大石公園 | [way 1220560079](https://www.openstreetmap.org/way/1220560079) | 富士山 | 57 kB |
| 立山室堂 | [node 711976352](https://www.openstreetmap.org/node/711976352) | 大汝山、雄山 | 170 kB |
| 上高地河童橋 | [node 4439868073](https://www.openstreetmap.org/node/4439868073) | 穗高連峰 | 170 kB |
| 三尖峰山屋 | [way 84679331](https://www.openstreetmap.org/way/84679331) | Tre Cime | 428 kB |
| Seceda 刀鋒山 | [node 457032496](https://www.openstreetmap.org/node/457032496) | Odle 群峰 | 543 kB |
| 南池展望點 | [node 4502408491](https://www.openstreetmap.org/node/4502408491) | 聖母峰、Ama Dablam | 56 kB |
| Tengboche | [node 274018195](https://www.openstreetmap.org/node/274018195) | Ama Dablam、洛子峰 | 56 kB |
| Kala Patthar | [node 564117511](https://www.openstreetmap.org/node/564117511) | 聖母峰、努子峰 | 56 kB |
| EBC 南坡基地營 | [node 5225912921](https://www.openstreetmap.org/node/5225912921) | 昆布冰河、孔布則峰 | 56 kB |

## 地形與快取

使用 [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) 的 Terrarium 格式，從 PNG 原始通道還原公尺數。支援海平面以下至喜馬拉雅山，保留 120 m 起始近景、近距離尖峰與山前遮蔽餘裕。高緯度會調整 zoom 避免下載量隨 Mercator 投影急增。超出 Web Mercator 的約 ±85.05° 範圍時仍可使用山頭座標推估。

設定頁底部會列出實際載入的來源。全球圖磚分六段追蹤，每條射線的步長依距離為 22、50、70、120、250、550 m。步長代表沿射線的計算間距，原始資料精細度則取決於當地的測繪及圖磚來源。海外山頭請求超過 15 秒、地形請求超過 20 秒會先用已取得的資料。若缺少某地的近景網格，仍會使用全球圖磚並提示重試。

三尖峰與 Seceda 使用南蒂羅爾自治省 [Modello Digitale del Terreno (DTM 2,5m)](https://data.civis.bz.it/it/dataset/modello-digitale-del-terreno-dtm-25m)（[CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/)）。原始網格為 EPSG:25832，經 WCS 讀取 6 × 6 km 與 8 × 8 km 兩區，在 WGS84 上重取樣為約 10 m。以 60% 平均值及 40% 最高值保留窄峰，單位為分米，65535 代表缺值，逐列差分後以 gzip 壓縮。拍攝點需位在網格內，限 3.8 km 內近景使用，缺值和邊界外回到 Terrarium。

```sh
uv run --with rasterio python scripts/extract-dolomites.py
# 也可指定已下載的 tre-cime.tif 與 seceda.tif 所在目錄
uv run --with rasterio python scripts/extract-dolomites.py /path/to/geotiffs
```

PWA 只預快取應用程式及原台灣山頭庫等基本檔案。海外山頭、搜尋索引與這兩份高解析網格按需讀取，Service Worker 最多保留 80 份、90 天。Terrarium 最多保留 320 張圖磚、14 天。實際可用時間受瀏覽器儲存政策影響。未快取的分區會提示重試，已有資料的相鄰分區可繼續使用。若地形載入失敗，缺少遮蔽資訊的山頭可能透過前景顯示。連線恢復後會重試，使用者手動調過的角度會保留。

[實照回測](photo-regression.md#海外-gps-照片)記錄 GPS 原圖、角度與標籤的檢查方式。
