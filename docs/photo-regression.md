# 實照回測

## 在本機重跑

用已安裝的 Chromium 或 Chrome 測試 production build。腳本只接受本機網址，預覽尺寸為 375 × 812。為了確保連線限制及本機圖磚回放生效，腳本會停用 Service Worker。測試 PWA 快取時另開瀏覽器，首次載入後約兩秒重新整理。請把原始照片放在專案以外的同一個目錄，不要提交照片、輸出圖或 EXIF 檔案。

```sh
npm run build
npm run preview -- --host 127.0.0.1 --port 4173
```

在另一個終端機指定照片目錄與瀏覽器執行檔。只需準備想測的照片。

```sh
uv run --with playwright python scripts/check-photos.py /path/to/photos --browser /path/to/chromium
```

若用 `BASE_PATH=/wangshan/` 建置，預覽伺服器也要帶同一個環境變數，並在腳本指令加上 `--url http://127.0.0.1:4173/wangshan/`。

腳本會依照手機編輯器的實際操作順序檢查每張照片。

1. 匯入後等待「已自動對齊」、「已對齊近景」或「找不到清楚的稜線」。前兩者計為自動套用，第三種須保留手動設定。沒有 GPS 的兩張本機參考照會各自重新載入頁面，再透過「選擇拍攝地點」指定位置。
2. 在編輯首頁確認角度欄位已收起。海外案例若有指定山名或峰頂參考點，先讀取此時的 Canvas，避免開啟面板後預覽縮小而改變標籤配置。
3. 進入「對齊 → 進階校正」，依序讀取方位、仰角、視角與水平，確認四項都是有效數值。首頁及面板均須無水平溢出。點「完成」後，海外固定案例還會開啟頂部拍攝地點，核對經緯度。

台灣表格前七組共 12 張照片和兩張本機參考照片須自動對齊，方位與參考值的最短角差須小於 12°。其中 `96539059` 須顯示「已對齊近景」。最後一組四張須保留手動設定。參考方位只用來發現大幅偏移。四項角度的數值回歸由 `npm test` 使用已知相機投影的合成影像測試。

## 預覽與匯出山名比對

把玉山群峰 [106069014](https://commons.wikimedia.org/?curid=106069014) 的原始 JPEG 存為 `/tmp/wangshan-photos/commons-106069014.jpg`。用以下指令加入三尖峰及 Kala Patthar 原圖，再對上方本機預覽執行測試。

```sh
npm run photos:world -- /tmp/wangshan-photos 62739568 32946777
uv run --with playwright python scripts/check-photos.py /tmp/wangshan-photos \
  --browser /path/to/chromium --tiles /path/to/terrarium \
  --exports --artifacts /tmp/wangshan-exports
```

沒有本機圖磚時，可把 `--tiles /path/to/terrarium` 換成 `--terrarium`，這會向 AWS 請求拍攝地附近的地形。腳本只測這三張原圖，缺任何一張就會報錯。省略 `--artifacts` 仍會下載並檢查 PNG，結束後只保留終端機輸出。

- 三張實照各自動對齊後，切換膠囊風與極簡海報，各測原始、`9:16`、`4:5`、`1:1`、`16:9`，共 30 組。檢查比例面板開關前後與匯出 Canvas 的山名，並核對下載檔的 PNG 格式和尺寸。腳本記錄 `fillText` 繪出的山名及其前一條單一直線的兩端，略過等寬字的海拔、距離與「望山」起始的落款，並在 `toBlob` 編碼前取樣。
- `labels.json` 逐組列出 `panel`、`preview` 和 `export`。以關閉面板後的預覽為準，`missing` 是匯出少了的山名，`added` 是多出的山名。兩邊山名非空且重複次數也相同才算 `match`。`shifted` 和 `panel_shifted` 分別列出匯出及面板內缺少或位置不同的預覽標籤。山名文字中心、引線兩端的橫向及縱向偏差都須小於畫面寬、高的 0.2%。
- 同張照片同種樣式的五組山名與位置均一致時，另在 `16:9` 將視窗切至 812 × 375 再轉回，點玉山主峰、Cima Piccola 或聖母峰測試隱藏及復原。再次隱藏後切回原始比例，確認面板、預覽及匯出都未再顯示該山名，最後從「更多」還原。
- 比對失敗時腳本以非零狀態結束。用 `-preview.png` 對照同名 PNG，另看 `-hidden.png` 檢查隱藏後的成品。文字重疊、引線是否指向真正的山頂、裁切與操作介面殘留仍須目視核對。

2027-01-02 用本機圖磚、Chromium 及離線備援字型回放 `v0.9.0`（`3dffba3`），預覽與匯出山名一致的組數為膠囊風 5/15、極簡海報 15/15。同環境的 `v0.10.0` 兩種風格各有 15/15 組山名、文字位置與引線比對通過，6 組旋轉與隱藏復原也通過。這項測試與下方的照片校準回測分開執行。

## 海外 GPS 照片

點選表中的 Wikimedia Commons 編號，從檔案頁下載原始 JPEG。在望山點「載入照片」即可測試。請保留 EXIF，縮圖及通訊軟體轉傳的照片可能移除 GPS。各張照片的作者與授權見原頁。

也可以用 Node.js 22.18 以上版本整批下載。以下指令會驗證檔案內的 GPS 是否符合預期。省略編號會下載 [18 張原圖](../scripts/world-photos.json)，約 33 MiB。重跑時會檢查既有檔案，僅下載缺少的照片。

```sh
npm run photos:world -- /tmp/wangshan-photos 52592661 62739568 32946777 162544086
npm run photos:world -- /tmp/wangshan-photos
uv run --with playwright python scripts/check-photos.py /tmp/wangshan-photos --browser /path/to/chromium --terrarium
```

預設只允許本機連線。`--terrarium` 另允許向 AWS 讀取地形圖磚，請求會透露大致區域。若已有 Terrarium 圖磚，可改用 `--tiles /path/to/terrarium` 離線重播，目錄結構為 `z/x/y.png`。照片本身不會上傳。

| 拍攝區域 | Commons 原圖 | 檢查重點 |
| --- | --- | --- |
| 日本河口湖 | [52592661](https://commons.wikimedia.org/?curid=52592661)、[156666750](https://commons.wikimedia.org/?curid=156666750) | 第一張無方位及高度。第二張為等效 178 mm 長焦，富士山與較近的白山岳分開標示 |
| 立山室堂 | [54263744](https://commons.wikimedia.org/?curid=54263744) | 立山大汝山、雄山 |
| 上高地河童橋 | [198049588](https://commons.wikimedia.org/?curid=198049588)、[53021776](https://commons.wikimedia.org/?curid=53021776) | 直幅與橫幅的奥穂高岳 |
| 多洛米蒂三尖峰 | [62739568](https://commons.wikimedia.org/?curid=62739568)、[62739569](https://commons.wikimedia.org/?curid=62739569)、[80023291](https://commons.wikimedia.org/?curid=80023291) | 山屋前的兩張與步道近照都應由左至右標出 Cima Piccola、Cima Grande、Cima Ovest |
| Seceda | [75681577](https://commons.wikimedia.org/?curid=75681577) | Ferméda di Sotto |
| 尼泊爾南池附近 | [32946246](https://commons.wikimedia.org/?curid=32946246) | 聖母峰與 Ama Dablam |
| Kala Patthar 一帶 | [32946777](https://commons.wikimedia.org/?curid=32946777)、[32946772](https://commons.wikimedia.org/?curid=32946772)、[79529035](https://commons.wikimedia.org/?curid=79529035) | 前兩張有聖母峰，第三張朝北看普莫里峰 |
| EBC 南坡基地營附近 | [162544086](https://commons.wikimedia.org/?curid=162544086) | 明亮雪稜與天空、章子峰與聖母峰、EXIF 高度偏低的落款 |
| Kala Patthar 其他畫面 | [32946774](https://commons.wikimedia.org/?curid=32946774)、[32946775](https://commons.wikimedia.org/?curid=32946775)、[32946779](https://commons.wikimedia.org/?curid=32946779) | 比對信心不足，應保留手調 |
| EBC 健行沿線長焦 | [59352849](https://commons.wikimedia.org/?curid=59352849) | GPS 以度與小數分儲存，秒數為 0/0，僅檢查座標及可編輯角度 |

前八組共 14 張會檢查自動對齊、參考方位角差小於 5° 及實際繪出的山名。所有 18 張會核對匯入後的經緯度。這是挑選過的回歸案例。另行試跑的 72 張海外 GPS 照片中有 28 張自動套用，其他保留手調，包含雲霧、近拍及全景接圖。這些數字無法代表實地準確率。詳見[海外地形與山頭資料](world-peaks.md)。

其中六張另在原圖等比例縮至寬 1,000 px 後，以左上角為原點，人工標出 11 個峰頂。腳本從預覽的 Canvas 讀回標籤引線端點，以相同尺度計算到參考點的直線距離，超過或等於 20 px 視為回歸。人工參考點受山頂輪廓、光影和拍攝角度影響，僅供重跑時比較。

| Chromium 回放 | 峰頂誤差中位數 | 最大誤差 |
| --- | ---: | ---: |
| 海外功能上線時（`b17ad2e`） | 7.0 px | 12.3 px |
| 2027-01-02 手機編輯器改版後，開啟面板前取樣 | 6.4 px | 11.8 px |
| v0.10.0 預覽改用匯出尺寸排版 | 6.6 px | 12.2 px |

2027-01-02 使用本機圖磚及 375 × 812 預覽重跑 118 張照片。海外 72 張中有 28 張自動套用，台灣 44 張及兩張本機參考照中有 14 張自動套用。v0.10.0 重跑後自動套用張數相同，11 個人工峰頂誤差均低於 20 px。不同版本的預覽取樣時機、尺寸與像素取整方式有所差異，無法單憑這些差異判斷對齊精度的變化。

## 台灣公開 GPS 照片

從 Wikimedia Commons 檔案頁的「原始檔案」下載 JPEG，保留 EXIF，命名為 `commons-<pageid>.jpg`。例如 [106069014](https://commons.wikimedia.org/?curid=106069014) 存為 `commons-106069014.jpg`。每張照片的作者和授權請見原頁。

| 觀測內容 | Commons 檔案頁 | 預期 |
| --- | --- | --- |
| 玉山群峰 | [106069014](https://commons.wikimedia.org/?curid=106069014)、[105965501](https://commons.wikimedia.org/?curid=105965501) | 玉山主峰標記在近景山頂 |
| 大小霸 | [154271644](https://commons.wikimedia.org/?curid=154271644) | 大霸在左、小霸在右 |
| 雪山東峰與圈谷 | [154285970](https://commons.wikimedia.org/?curid=154285970)、[60373937](https://commons.wikimedia.org/?curid=60373937) | 能處理不同拍攝高度及仰角 |
| 遠眺大霸和品田山 | [132005475](https://commons.wikimedia.org/?curid=132005475)、[132005476](https://commons.wikimedia.org/?curid=132005476) | 長焦視角約 10° 和 7°，方位跨北 |
| 合歡山直幅 | [71942470](https://commons.wikimedia.org/?curid=71942470) | 使用直幅原圖的水平視角 |
| 九份、金瓜石 | [116146622](https://commons.wikimedia.org/?curid=116146622)、[116147090](https://commons.wikimedia.org/?curid=116147090)、[93858987](https://commons.wikimedia.org/?curid=93858987) | 從不同視角辨識基隆山、茶壺山 |
| 大屯山看七星山 | [96539059](https://commons.wikimedia.org/?curid=96539059) | 忽略霧中的遠景 |
| 硫磺、人物、冰柱、濃霧 | [119934846](https://commons.wikimedia.org/?curid=119934846)、[192122497](https://commons.wikimedia.org/?curid=192122497)、[60571695](https://commons.wikimedia.org/?curid=60571695)、[104924439](https://commons.wikimedia.org/?curid=104924439) | 信心不足，保留原設定 |

其餘 28 張觀察樣本可將下列編號代入 `https://commons.wikimedia.org/?curid=<pageid>`。

```text
105965506 105965512 112233907 116037281 116037363 116037422 117743872
119798641 119937068 127144203 29284900 30218291 47068234 47104811
47104818 60145502 60145516 60571621 60571643 60571668 64689366
64689579 67312826 69702645 70421303 79226512 79526426 89817693
```

此版本在 Chromium 測試的 44 張公開原圖都有 EXIF GPS，其中 18 張有方向。12 張自動套用，32 張保留手調。樣本刻意包含沒有天際線的場景，部分可見山稜的照片也未達門檻。套用比例無法代表辨識準確率。GPS、高程、羅盤、裁切及雲霧都可能造成偏差，匯出前請核對山名與位置。

## 無 GPS 的本機參考照片

這兩張照片只供本機驗證。拍攝點為估計位置。下表的座標是原圖上人工標記的山頂，誤差為自動對齊後的山峰投影與人工標記之間的直線距離。手動更換位置後可按「對齊 → 自動對齊」重試。

| 檔名 | 拍攝點 | 原始尺寸 | 山頂標記 (x, y) | 本次誤差 |
| --- | --- | --- | --- | --- |
| `daba.jpg` | 中霸坪步道 | 1280 × 720 | 大霸尖山 (293, 143) | 約 9 px |
| `daba.jpg` | 中霸坪步道 | 1280 × 720 | 小霸尖山 (961, 299) | 約 4 px |
| `user.jpg` | 玉山北峰 | 600 × 400 | 玉山主峰 (371, 42) | 約 4 px |

## 地形對照

在 8 個預設觀測點停用 Terrarium 備援，將 Worker 結果對照原始 20m GeoTIFF。每隔 0.5° 取一條射線，從 120m 起每隔 15m 內插高程，沿用同一相機高度、地球曲率和折射修正。各觀測點 360° 天際線的絕對角差中位數介於 0.008° 和 0.044°。

另對 220m 至 80km 的山峰逐一沿方位每 20m 取樣，止於山峰前 80m 或全程的 4%，取較大間距。排除缺值與臨界情況後，山頂比前方稜線高出 0.05° 以上的 3,829 筆全都保留。前方稜線高出山頂 0.2° 以上且在山頂距離換算超過 12m 的 8,743 筆中，有 2 筆仍顯示，分別是松雪樓看合歡東峰與玉山主峰看火燒寮山。近距離仍保留 14m 的高度容差，以免網格平滑造成山頂被誤擋。這項對照衡量分級取樣與原始地形之間的差異，實地視線還受樹木、建物和大氣影響。

## 手動確認

- 在地形載入中及對齊中，分別從「對齊 → 進階校正」輸入角度，確認延遲回應不會覆寫角度。用「更多 → 換照片」連續匯入時只保留最後一張。
- 拖曳與雙指縮放後，從「更多 → 重置對齊」恢復初始角度。測試近景照片時也要確認遠景已恢復。
- 點山名隱藏，再點「復原」。另測隱藏多座山後等提示消失，再從「更多 → 還原隱藏的山名」一次還原。
- 切換直橫向與兩種標籤風格，檢查預覽比例和標記。極簡海報須在白雲和深色山壁上都能看清山名與海拔。
- 匯出原圖、1:1、4:5、9:16、16:9，核對山峰、裁切與落款。圖片不應有方向 HUD 或編輯按鈕。
- 進入編輯器時相機暫停，持續定位停止。切換背景再回來，離開編輯器後才恢復即時攝影。
