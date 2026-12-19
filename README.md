# Apple 健康報表（第一至三階段）

這是一個靜態網站。使用者選擇 iPhone「健康」App 輸出的原始 ZIP 後，所有解析都在瀏覽器本機完成，沒有上傳、帳號或伺服器資料庫。分析後的統計結果存在瀏覽器 IndexedDB（`health-report`），重新整理或下次開啟直接顯示；按「清除」、換檔或匯入失敗時刪除。單日明細與切換時區需重讀原始 ZIP，從保存載入時會提示重新選檔。網頁的 CSP 設定為 `connect-src 'none'`，禁止任何網路傳送。

## 第一階段範圍（規格書 §9）

**已完成**
- ZIP 驗證：中央目錄、ZIP64、主檔 CRC、實際解壓量、路徑穿越、加密、多主檔、500 MiB／4 GiB／20,000 項上限。
- 以 Web Worker 串流解壓（瀏覽器內建 `DecompressionStream`），並以自寫的 XML 標籤掃描器處理。
  - 略過內嵌 DTD，不展開外部或自訂實體。
  - 不把整檔轉成字串，也不載入 DOM。
- 匯入進度、取消、清除、換檔。舊工作以 `terminate()` 終止，訊息另以 job id 過濾。
- 累計型指標：步數、步行跑步距離、騎車距離、爬樓層、活動與基礎熱量、運動時間、站立分鐘、飲水量、日照分鐘。
  - 每日擇一來源（自動選有效區間聯集最長者，也可手選）。
  - 重複紀錄只計一次，跨日紀錄依重疊秒數分攤並標記為估算。
- 睡眠：以當地中午至隔日中午為一晚，並以結束日標示。
  - 實睡 = 核心、深睡、REM、未分類睡眠的聯集，再扣除清醒時間。
  - 分期重疊的部分列為未分類，並標示衝突。
  - 另計入睡與醒來時間。
  - 每晚採用的來源可自動選，也可手選。
- 期間：7／28／90／365 天、本月、今年、全部、自訂。
- 比較：前一段等長期間、去年同期（2/29 取 2/28）、自訂起日、關閉。
- 總覽：比較表、指標卡、變化摘要、趨勢圖。
  - 趨勢圖本期為實線、前期為虛線，可切日／週／月，並有 7 日移動平均。
  - 可用滑鼠或方向鍵逐點查看。
- 每日資料表列出每日採用的來源、排除筆數與重複筆數。
- 資料品質報告與「所有指標」清單（可搜尋，未知類型不推測單位）。
- 報表時區可選「依紀錄」或「固定 Asia/Taipei」；切換後會重掃主檔。

## 第二階段範圍

- 頁籤依檔案內容啟用，無資料的頁籤會隱藏：總覽、活動、活動圓圈、運動、睡眠、心臟、呼吸與體能、身體組成、步態與跑姿、生活與環境、所有指標。點總覽的卡片會保留期間與來源，並跳到對應頁籤。
- 總覽卡片固定為八項優先指標（步數、活動熱量、運動時間、睡眠、靜止心率、HRV、體重、有氧適能），只顯示有資料者。
- 量測型指標（心率、HRV、血氧、體重、步態等）：
  - 同日先取樣本平均，期間再以有效日等權平均；另列筆數與極值。
  - 低頻量測（體重、體脂、VO₂ max 等）另列最近值、期間首末值與筆數。
  - 百分比以 0–1 小數輸出者換成百分數，差異以百分點表示。
  - lb、°F 等單位會換算；無法辨識的單位保留原值，不納入統計。
- 耳機與環境音量只取每日最高值，不做分貝算術平均。
- 事件（高／低心率、不規則心律、噪音、低心肺適能通知）按次數計。
- 活動圓圈：活動、運動、站立達標天數與三項同時達標率。分母只計實績存在且目標為正的日子。
- 運動：
  - 可依類型篩選，列出次數、每週頻率、時間、距離、熱量與單次清單。
  - 走路與跑步配速＝距離為正的場次總分鐘 ÷ 總公里。
  - 運動的距離與熱量不加入日常合計。
- 睡眠：分期堆疊圖、各分期平均與占比（以實睡為分母）、平均入睡與醒來時間、平均在床與清醒時間。
- 總覽的每週熱圖（缺值以斜紋表示）與星期一至日分布、平日與週末對比；活動類指標另有每週分布表。
- 單日明細：
  - 點資料表的日期或熱圖格子，會重掃主檔，可看進度並取消。
  - 顯示來源小計、納入或排除原因（重複、非採用來源、單位或數值錯誤）、原始值與換算值、跨日分攤值。
  - 原始紀錄依時間排序，每頁 50 筆。量測型另畫當日曲線，睡眠另畫夜間時間軸。
- 「所有指標」頁籤可搜尋；未知類型可開啟最後一日的原始明細。資料品質報告移到此頁。

## 第三階段範圍

- 驗收結果、測試環境與重現方式見 [ACCEPTANCE.md](ACCEPTANCE.md)。
- `tools/accept.mjs`：以無頭 Edge／Chrome 自動驗收。項目包括：
  - 大檔匯入時間與記憶體峰值、單日查詢。
  - 取消、換檔、清除、重整、兩分頁。
  - 損毀檔、來源含 HTML、網路請求檢查。
- `deploy.ps1`：只複製網站本體（`index.html`、`css/`、`js/`、`web.config`）到部署目錄。
- 降低分頁記憶體：解壓緩衝用完立即釋放；長期保存的字串複製成獨立字串。
- 取消即時生效：解析時每 50 ms 讓出事件迴圈，讓 `worker.terminate()` 不必等 2 秒的強制中止。

**尚未驗證**
- 以真實 ZIP 驗收（需持有人在本機執行）。
- 正式 IIS 站台。
- 16 GB 記憶體的電腦與手機瀏覽器。

## 本機啟動（Windows）

ES module 與 Worker 不能從 `file://` 開啟，必須經由 HTTP 提供。

最簡單的方式是雙擊 `start.bat`（需安裝 Node.js）：它會在 http://localhost:8080/ 啟動伺服器，並用預設瀏覽器開啟網頁。網頁全部關閉約 5 秒後伺服器會自動停止；重新整理不會中斷。只要命令視窗還開著，服務就還在跑。

也可以手動啟動（不會自動停止，按 Ctrl+C 結束）：

```powershell
powershell -ExecutionPolicy Bypass -File serve.ps1 -Port 8080
```

然後用 Edge 或 Chrome 開啟 http://localhost:8080/ 。這個伺服器只監聽 localhost，也只提供 html、js、css 等網頁檔，不會提供 zip。

## IIS 部署

1. 確認 IIS 已啟用「靜態內容」功能（Windows 功能 → Internet Information Services → World Wide Web 服務 → 一般 HTTP 功能 → 靜態內容）。
2. 以系統管理員身分在專案資料夾執行下面這行，只複製網站本體，不會帶到 ZIP、tests、tools：
   ```powershell
   powershell -ExecutionPolicy Bypass -File deploy.ps1 -Target C:\inetpub\apple-health
   ```
3. 在「IIS 管理員」新增網站：
   - 實體路徑：`C:\inetpub\apple-health`
   - 繫結：HTTPS，並選擇伺服器憑證
   - 也可以用命令列建立：
     ```powershell
     & "$env:windir\System32\inetsrv\appcmd.exe" add site /name:AppleHealth /physicalPath:C:\inetpub\apple-health /bindings:https/*:443:你的主機名稱
     ```
     HTTPS 憑證仍需在 IIS 管理員的繫結中指定。
4. `web.config` 已設定 `.js` 的 MIME 類型、CSP、`nosniff`、`no-referrer`，並隱藏 `tests`、`tools`。
5. 不需 ASP.NET 或任何伺服器端程式；網站沒有上傳端點。
6. 更新版本時重跑步驟 2 即可。

**部署前先在本機以 IIS Express 驗證**（不改動系統設定）：

```powershell
powershell -ExecutionPolicy Bypass -File deploy.ps1 -Target C:\temp\site
& "C:\Program Files\IIS Express\iisexpress.exe" /path:C:\temp\site /port:8792 /systray:false
```

然後開啟 http://localhost:8792/ 。

## 測試

需要 Node.js 22 以上（實測 v24.16.0）。

```powershell
node --test tests/core.test.mjs                    # 規格 §8 的案例（含體脂百分點、跑步配速）、單日重掃與安全拒絕案例
node --test tests/story.test.mjs                   # 重點故事的白話措辭，以及不出現好壞判斷或建議用語
node tools/synth.mjs C:\temp\synthetic.zip 1200    # 產生約 1.2 GB XML 的合成 ZIP（全為虛構資料）
node tools/bench.mjs C:\temp\synthetic.zip         # 用同一套解析程式碼量測耗時與記憶體峰值
node tools/accept.mjs edge http://localhost:8792/ C:\temp\synthetic.zip   # 瀏覽器驗收（需先啟動網站，見 ACCEPTANCE.md）
```

**用你的真實 ZIP 驗收**（只輸出筆數、耗時、記憶體與通過與否，不輸出健康內容）：

```powershell
node tools/bench.mjs 書き出したデータ.zip
node tools/accept.mjs edge http://localhost:8792/ E:\Code\健康數據\書き出したデータ.zip
```

**實測結果**
- Node v24.16.0，Windows 11：
  - 合成資料：XML 1,258,296,133 bytes，418 萬筆紀錄，其中 381 萬筆走累計型彙總（以每分鐘熱量為大宗），日期刻意打亂。
  - 結果：耗時 28.3 秒，RSS 峰值 367 MB。
- Edge 159／Chrome 159（同一份合成檔）：
  - 總覽約 21 秒呈現，分頁記憶體峰值 703–796 MB，取消在 250 ms 內停止。
  - 詳見 [ACCEPTANCE.md](ACCEPTANCE.md)。

## 套件與授權

沒有使用任何第三方套件。ZIP 解壓使用瀏覽器內建的 `DecompressionStream`，XML 掃描器、CRC32 與圖表皆為自寫，無需另附授權。

## 已知限制

- 累計型的去重鍵為「類型、來源、起訖、換算值」，不含裝置字串；量測、事件與運動的去重鍵則含裝置字串。
- 每日擇一來源的做法，可能漏算交替配戴的情形，或保留同一來源內的重疊紀錄。結果可能與 Apple「健康」App 不同。
- 缺時區的紀錄暫以 +08:00 分日，並列入品質報告。
- 需要支援 `DecompressionStream('deflate-raw')` 的 Edge／Chrome（約 103 版以上）。
- 1.26 GB 樣本的分頁記憶體峰值為 703–796 MB。主檔明顯更大時可能超過 1 GB，或在記憶體較小的電腦上失敗；失敗時會顯示原因，不會顯示部分結果。
- 跨日分攤的重複紀錄，在品質報告中會依分攤段數重複計數。
- 百分比換算依數值判斷：≤ 1 視為小數並乘以 100。若某來源以百分數寫入 1% 以下的值，會被誤判。
- Apple 匯出檔目前沒有 HRV RMSSD 類型；若出現，會列為未知類型。
- 檔案沒有睡眠目標，因此不顯示睡眠達成率。
- 單日明細最多列出 20,000 筆。
- 請勿將真實健康 ZIP 或截圖提交到版本庫。
