# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 專案概要

純靜態網站（HTML／CSS／原生 ES module，**零第三方套件、無建置步驟、無 package.json**）。使用者選擇 iPhone「健康」輸出的 ZIP，全部在瀏覽器本機解析。需求來源是 `Apple健康報表網站規格書.md`（程式註解中的「規格 §x」指此檔），驗收紀錄在 `ACCEPTANCE.md`。介面、註解、commit 訊息都用繁體中文。

## 常用指令

需要 Node.js 22 以上。

```powershell
node --test                                         # 全部測試（自動找 tests/*.test.mjs；不要寫成 `node --test tests/`，會失敗）
node --test tests/core.test.mjs                     # 單一檔案
node --test --test-name-pattern="分攤"               # 依測試名稱篩選
start.bat                                           # 本機啟動 http://localhost:8080/，關閉 cmd 視窗即停止
powershell -ExecutionPolicy Bypass -File serve.ps1 -Port 8080   # PowerShell 版伺服器
node tools/demo.mjs C:\temp\demo.zip                # 產生約 18 個月的虛構展示 ZIP，用來試介面
node tools/synth.mjs C:\temp\synthetic.zip 1200     # 產生約 1.2 GB XML 的合成大檔
node tools/bench.mjs C:\temp\synthetic.zip          # 用同一套解析程式量測耗時與記憶體
node tools/accept.mjs edge http://localhost:8080/ C:\temp\synthetic.zip   # 無頭 Edge／Chrome 驗收（先用 start.bat 或 serve.ps1 起站）
```

不能從 `file://` 開啟（ES module 與 Worker 的限制），一定要經由 HTTP 提供。

## 架構

資料流：`app.js` 建立 `worker.js` → 在 worker 裡執行 `core.js` 的 `analyze()`（ZIP 目錄 → `DecompressionStream` 串流解壓 → 自寫 XML 標籤掃描器 → `createAggregator` 做日彙總）→ 結果傳回主執行緒 → `stats.js` 依期間／來源算出序列與比較 → `app.js` 繪製畫面。

- `js/core.js`：解析與日彙總，不碰 DOM，worker 和 Node 測試共用。`CATALOG` 定義每個 HealthKit 類型的 `kind`（`sum`／`dur`／`sleep`／`avg`／`max`／`event`）與單位換算表；`kind` 決定後續每一層的統計口徑。`scanDay()` 為單日明細重掃主檔（上限 `SCAN_LIMIT` 筆）。`LIMITS` 是 ZIP 的安全上限。睡眠一晚只算最長的一段（`mainSleep()`），同一天其他時段（例如午睡）放在 `other`；`asleep`、分期、`start`／`end` 都不含它。睡過中午的部分由 `joinPastNoon()` 併回前一晚，交界記在 `until`（這晚）與 `since`（隔晚），`scanDay()` 用同一範圍；醒來時刻一律用 `stats.js` 的 `wakeMin()`（可大於 1440）。步數每天每個來源另存 `hours`（24 小時，相加等於 `sum`），由 `stats.js` 的 `hourly()` 取平均。
- `js/stats.js`：期間、每日序列、比較、分桶，不碰 DOM。日期一律用「自 1970-01-01 起的整數日」（`parseDay`／`dayStr`）。累計型每天只採用一個來源（`cumSeries`，`auto` 會選有效區間聯集最長的來源）。
- `js/story.js`：白話句子（簡單模式與「重點故事」）。`SAME_PCT` 是全站共用的「差不多」門檻。
- `js/trend.js`：趨勢圖的視窗與分桶（純計算）。
- `js/trend-view.js`：可縮放趨勢圖 `trendExplorer()`（各指標共用）與「趨勢與比較」頁 `explorePanel()`。和 `workouts.js` 同一模式：由 `app.js` 呼叫 `bindTrend()` 傳入共用函式，`data` 每次以參數傳入。與日曆共用的 `explorerMetrics`、`trendValue`、`dailySummary` 等留在 `app.js`。
- `js/app.js`：整個 UI。`GROUPS` 定義指標群組與各群組的指標類型（決定顏色輪流與明細內容），`TABS` 定義頁籤及其包含的群組；沒有資料的頁籤與群組自動隱藏。
- `js/dom.js`：`$`、`h()`、`sv()`、`table`、`tint`，不依賴應用程式狀態。
- `js/format.js`：數字、時間、日期的顯示格式（`nf`、`dur`、`fmt`、`clock`、`md`、`wd` 等），不碰 DOM。
- `js/charts.js`：通用圖表（`hbars`（長條一律用它，每列都要寫出數值，不可只標最高）、`donut`（占比；使用者偏好圓形，占比類優先用它）、`clockRing`（24 小時鐘面）、`pointLine`、`ringsChart`、`gauge`、`meter`、`padOf`、`niceMax`），只吃傳入的數列，不讀應用程式狀態。與指標、期間、`st` 有關的圖（`spark` 等）留在 `app.js` 或各頁面模組。
- `js/workouts.js`：運動頁（簡單／專業、心率區間、單次運動、個人紀錄、節奏走勢）。需要 `app.js` 的 `st`、`render`、`action`、`simpleGran`、`granLbl`、`cmpRange`、`whenText`、`cmpLabel`，由 `app.js` 在「事件」區段呼叫 `bindWorkouts()` 傳入，不反向匯入 `app.js`；`data` 會被重新指派，所以每次繪製以 `workoutsPanel(data)` 傳入。新增拆出的頁面模組照這個模式。
- `js/year.js`：年度回顧（標題列按鈕開啟的全螢幕翻頁）。`buildYear()` 把某一年整理成頁面陣列（不碰 DOM，`tests/year.test.mjs` 測），沒有資料的頁略過；`openYear()` 只負責畫面。年份範圍獨立，不跟上方期間選擇器走。
- 運動心率：解析時把每筆心率打包進 typed array，`finish()` 才依運動時間窗配對（檔案中紀錄與運動的先後不固定）。每次運動只存平均／最低／最高、每 bpm 的秒數直方圖 `hr.hist` 與 ≤120 點曲線；區間（最大心率的 50–90%）在主執行緒用 `stats.js` 的 `hrZones` 依使用者可改的最大心率即時計算，不必重掃。
- 運動配速：只用每次運動的總時間 ÷ 總距離，不讀 GPX（規格明訂只列附件數）。
- 橫條清單 `hbars()` 的容器有 `.diary.hb`：桌面用 subgrid 讓各列欄寬一致且不換行，≤600px 改為「標籤＋數值一行、長條下一行」。表格儲存格的 `.text` 用 `overflow-wrap: anywhere`，不要改回 `break-all`。
- 指標顏色：`METRICS` 每個指標有 `color`（`COLOR_FIX` 固定總覽八項，其餘在同一群組內依 `SLOTS` 輪流；顏色跟著指標，不依排名）。用 `tint(el, color)` 設定 `--c`，圖表 CSS 一律寫 `var(--c, var(--s1))`，不要直接寫死 `--s1`。均線用中性色，避免和指標色撞色。網站固定深色，色階是越亮代表越多，說明文字不要寫「越深」。
- 運動頁顏色：`hbars()` 每列可帶 `color`（寫入 CSS 變數 `--bar`；CSP 擋內嵌 style，只能用 `style.setProperty`）。運動類型顏色固定對應類型（`TYPE_COLOR`），不依排名；心率區間用 `--z0`–`--z5`（藍、青、黃、洋紅、紫，已用驗證腳本確認相鄰色分得開，橙與紅相鄰會失敗，別換成冷→暖彩虹）。
- 簡單／專業模式：兩套內容都會渲染，再用 CSS class `simple-only`／`pro` 與 `body.simple` 切換顯示，切換時不重繪。
- 保存：只把分析後的結果存進 IndexedDB `health-report`（store `kv`，key `last`）。**分析結果的格式改變時，要把 `app.js` 的 `SAVE_V` 加一**，舊的保存才會被丟棄。單日明細和切換時區需要原始 ZIP，從保存載入時會提示重新選檔。
- 取消與換檔：用 `worker.terminate()` 加遞增的 `job` id 過濾過時訊息。解析迴圈每 50 ms 讓出一次事件迴圈，取消才會立即生效，不要移除這個機制。
- `tools/synth.mjs` 同時匯出測試用的建構函式（`buildZip`、`xmlDoc`、`rec`、`sleepRec`），測試在記憶體中組出 ZIP 給 `analyze()`。

## 必須維持的限制

- **隱私**：CSP 設定為 `connect-src 'none'`，不得新增任何網路請求、上傳或外部資源。CSP 字串在 `index.html`（meta）、`serve.ps1`、`tools/local-server.mjs` 三處各有一份，修改時要一起改（`tests/csp.test.mjs` 會檢查三份一致）。
- **XSS**：檔案內容（例如來源名稱）一律用 `textContent`／`h()` 輸出，不使用 `innerHTML`。
- **XML 安全**：略過內嵌 DTD，不展開外部或自訂實體；不把整個檔案轉成字串，也不載入 DOM。
- **記憶體**：大檔（1.2 GB XML）的分頁記憶體峰值要低於 1 GB。解壓緩衝用完立即釋放，長期保存的字串要複製成獨立字串。
- **用語**（規格限制，`tests/story.test.mjs` 會檢查）：只描述資料，不做診斷、不判斷好壞、不做因果推論、不給治療建議。可列出公開參考範圍並註明出處（例如成人睡眠 7～9 小時），但不據此判定使用者的數字。
- **提供檔案**：專案不做 IIS 部署（已移除 `web.config`、`deploy.ps1`），只在本機以 `start.bat`／`serve.ps1` 提供。新增網站檔案時放在 `index.html`、`css/`、`js/`，並確認 `local-server.mjs` 的 `allowed` 規則與 `serve.ps1` 的副檔名清單能提供該檔案。
- 不得提交真實健康 ZIP／XML 或截圖（`.gitignore` 已排除 `*.zip`、`*.xml`），測試只用合成資料。
