# 驗收紀錄（第三階段）

紀錄日期：2026-12-18。所有測試只使用合成資料（`tools/synth.mjs` 產生或測試內建），未使用任何真實健康資料。

## 測試環境

| 項目 | 內容 |
|---|---|
| 作業系統 | Windows 11 Pro Education（10.0.26200） |
| CPU | Intel Core i7-12700（8 核 16 執行緒） |
| 記憶體 | 63 GB（規格建議的測試機為 16 GB，本機較大，記憶體數據僅供參考） |
| Edge | 159.0.4402.55（無頭模式，DevTools 協定驅動） |
| Chrome | 159.0.8154.59（無頭模式，DevTools 協定驅動） |
| Node.js | v24.16.0 |
| 網站伺服器 | IIS Express，站台內容由 `deploy.ps1` 複製，套用 `web.config` |

## 大檔樣本

| 項目 | 數值 |
|---|---|
| ZIP | 47,082,534 bytes（deflate、data descriptor，與 iPhone 輸出相同格式） |
| export.xml | 1,258,296,133 bytes，4,179,612 筆紀錄，日期刻意打亂 |
| 內容組成 | 每分鐘活動與基礎熱量、步數（手機與手錶）、心率、睡眠、Correlation、Workout、跨日與重複紀錄 |

## 規格 §7.6 效能目標

| 目標 | Edge 159 | Chrome 159 | Node（同一套解析程式） | 結果 |
|---|---:|---:|---:|---|
| 樣本 2 分鐘內呈現總覽 | 21.2 秒 | 21.9 秒 | 28.3 秒 | 通過 |
| 分頁記憶體峰值低於 1 GB | 703 MB | 796 MB | RSS 367 MB | 通過 |
| 取消 2 秒內生效 | 畫面 2 ms；CPU 在 250 ms 內停止 | 畫面 3 ms；CPU 在 250 ms 內停止 | — | 通過 |
| 大檔單日查詢（重掃主檔） | 8.2 秒 | 8.0 秒 | — | 完成 |

量測方式：
- **記憶體**：讀 Windows 記錄的分頁 renderer 行程（含 worker）真實工作集峰值 `PeakWorkingSet64`，不受取樣間隔影響。
- **取消**：匯入 5 秒後按取消，之後 3 秒內每 250 ms 記錄該分頁行程的累計 CPU，另做一組未匯入的對照。
- **環境**：大檔路徑使用日文檔名 `書き出したデータ_test.zip`，經 PowerShell 傳入，驗證非 ASCII 路徑可用。

第三階段量測後做的修正：
1. **取消原本壓在 2 秒上限**：修正前不論匯入 1 秒或 10 秒後取消，分頁都再滿載一個核心整整 2.02 秒。原因是解析迴圈只靠 microtask 接續、從不讓出事件迴圈，瀏覽器的 `terminate()` 要等約 2 秒才強制中止。改為每 50 ms 讓出一次後，CPU 在 250 ms 內停止。
2. **記憶體原本 1,129 MB（Edge），超過目標**：
   - 修正內容：解壓緩衝用完立即釋放；長期保存的字串複製成獨立字串；配合上一項讓出事件迴圈，回收能及時進行。
   - 修正後降到 703–796 MB。

## 規格 §8 驗收案例

| 測試 | 驗證方式 | 結果 |
|---|---|---|
| 同一 ZIP 改中英日檔名，含內嵌 DTD 與 CDA | `tests/core.test.mjs` | 通過，統計一致，CDA 不重計 |
| 三日步數 6,000、缺值、8,000，前期日均 5,000 | 同上 | 通過：日均 7,000、2/3 天、+2,000、+40% |
| 前期為 0 或缺值、體脂率 22% → 20% | 同上 | 通過：不顯示無限大、缺值無法比較、下降 2 個百分點 |
| 手機 08–10 時 3,000 步、手錶 08–11 時 4,000 步且重複一筆 | 同上（含單日重掃） | 通過：自動 4,000、手選手機 3,000、品質報告列重複 |
| 23:50 至 00:10 共 200 步 | 同上 | 通過：兩日各 100 並標記分攤 |
| 在床 22–07、未分類 23–07、深睡 01–02、清醒 03–03:30 | 同上 | 通過：在床 9 小時、實睡 7.5 小時、深睡 1 小時 |
| 跑步 2 km／10 分與 1 km／8 分 | 同上 | 通過：配速 6 分/km，距離不加入日常 |
| 只有手機步數 | 同上 | 通過：無其他指標零值或警告 |
| A 檔分析中換 B 檔、清除、重整、兩分頁各開一檔 | `tools/accept.mjs`（Edge、Chrome） | 通過：只顯示 B、清除無殘留、重整回首頁、兩分頁不混用 |
| 損毀 ZIP、多主檔、外部實體、超限、來源含 HTML | 單元測試＋`tools/accept.mjs` | 通過：安全拒絕；HTML 以純文字顯示，腳本不執行 |
| 超限與不信任檔頭 | 單元測試 | 通過：宣告解壓大小造假時依實際量停止；加密、項目數 > 20,000、ZIP 與主檔大小上限皆拒絕（大小上限以暫時調低門檻測試） |
| 網路面板無健康資料傳出 | `tools/accept.mjs` 監聽分頁與背景工作執行緒的所有請求 | 通過：39 個請求全為同源 GET（網站靜態檔），無對外請求；另有 CSP `connect-src 'none'` 封鎖連線 |
| 樣本等級大檔與未排序紀錄 | `tools/accept.mjs` | 通過：完成總覽、比較與單日查詢 |

## web.config（IIS Express）

- `.js` 以 `text/javascript; charset=utf-8` 提供。
- CSP、`X-Content-Type-Options: nosniff`、`Referrer-Policy: no-referrer` 標頭正確送出。
- `tools/` 回應 404。

## 未驗證

- 以持有人的真實 ZIP 驗收（需持有人在本機執行，見 README）。合成資料的來源名稱都是短的英數字，因此以下三項要等真實檔才能確認：
  - 真實的中日文來源名稱
  - 真實資料中的單位字串（是否出現「未支援單位」）
  - 真實檔的記憶體餘裕
- 正式 IIS 站台（本機已安裝 IIS，但建站會改動系統設定，尚未執行）。
- 16 GB 記憶體的電腦、有畫面（非無頭）的瀏覽器、手機瀏覽器。
- 結果與 Apple「健康」App 顯示值的一致性：本工具的計算規則與 Apple 不同，不宣稱一致。

## 重現方式

```powershell
node --test tests/core.test.mjs
node tools/synth.mjs C:\temp\synthetic.zip 1200
powershell -ExecutionPolicy Bypass -File deploy.ps1 -Target C:\temp\site
& "C:\Program Files\IIS Express\iisexpress.exe" /path:C:\temp\site /port:8792 /systray:false   # 另開視窗
node tools/accept.mjs edge   http://localhost:8792/ C:\temp\synthetic.zip
node tools/accept.mjs chrome http://localhost:8792/ C:\temp\synthetic.zip
```
