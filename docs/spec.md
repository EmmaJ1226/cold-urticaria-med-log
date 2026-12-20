# 冷因性過敏抗組織胺用藥記錄表 — 技術規格書 (Spec)

- **文件版本**：`v1.0.0`
- **專案路徑**：`D:\Gemini_CLI\用藥記錄`
- **目標平台**：純前端靜態網頁（支援離線瀏覽與 GitHub Pages 部署，零外部 CDN 依賴）
- **語系規範**：繁體中文（zh-Hant-TW）

---

## 1. 系統定位與架構原則

本應用專為「冷因性過敏／冷因性蕁麻疹」使用者設計，協助記錄抗組織胺服藥時間、用藥原因、環境誘發因子與癢感程度，並自動計算服藥間隔與週期統計。

- **純前端架構**：僅包含 `index.html`、`style.css`、`app.js`，無需後端伺服器或資料庫。
- **本機優先（Local-First）**：所有個人用藥紀錄僅存於瀏覽器 `localStorage`，不主動發送任何網路請求。
- **零外部依賴**：禁止載入外部 CDN（字體、圖表庫、CSS 框架），圖表一律使用純 SVG 或 CSS 實作，確保離線可用且無第三方追蹤風險。

---

## 2. 資料結構定義 (Data Schema)

### 2.1 單筆用藥紀錄 (`MedicationRecord`)

每筆紀錄為一個 JSON 物件，欄位定義如下：

| 欄位名稱 | 型別 | 必填 | 預設值 | 允許值／格式說明 |
| :--- | :--- | :---: | :--- | :--- |
| `id` | `string` | 是 | 自動產生 | 唯一識別碼（建議 `crypto.randomUUID()`，無則退回 `rec_${Date.now()}_${rand}`） |
| `takenAt` | `string` | 是 | 當前時間 | ISO 8601 時間字串（建議含時區偏移或統一 UTC ISO 字串，如 `2026-12-20T08:00:00+08:00` 或 `2026-12-20T00:00:00.000Z`） |
| `medName` | `string` | 是 | `"抗組織胺"` | 藥品名稱，去除前後空白後不得為空 |
| `dose` | `string` | 是 | `"1 顆"` | 劑量文字描述（例如 `"1 顆"`、`"半顆"`、`"5mg"`） |
| `reasons` | `string[]` | 是 | `["癢得受不了"]` | 用藥原因陣列，至少 1 項；允許值：`"癢得受不了"`、`"運動前預防"`、`"其他"` |
| `tempC` | `number \| null` | 否 | `null` | 當時氣溫（攝氏 °C），建議合理範圍 `-20` 至 `50`，未填寫時存 `null` |
| `trigger` | `string \| null` | 否 | `null` | 接觸冷源；允許值：`"冷氣"`、`"吹風"`、`"冷水"`、`"溫差"`、`"其他"`，未選填存 `null` |
| `severity` | `number \| null` | 否 | `null` | 癢感／不適程度，整數 `1`–`5`（1=極輕微，5=極劇烈），未選填存 `null` |
| `note` | `string` | 否 | `""` | 補充備註（例如部位、持續時間、運動類型），未填寫存 `""` |

#### TypeScript 參考介面

```ts
export type ReasonOption = "癢得受不了" | "運動前預防" | "其他";
export type TriggerOption = "冷氣" | "吹風" | "冷水" | "溫差" | "其他";

export interface MedicationRecord {
  id: string;
  takenAt: string; // ISO 8601 字串
  medName: string; // 預設 "抗組織胺"
  dose: string; // 預設 "1 顆"
  reasons: ReasonOption[]; // 至少 1 項
  tempC?: number | null; // 選填，攝氏溫度
  trigger?: TriggerOption | null; // 選填，接觸冷源
  severity?: 1 | 2 | 3 | 4 | 5 | null; // 選填，1-5
  note?: string; // 選填，備註
}
```

#### 範例 JSON

```json
{
  "id": "rec_1766217600000_a1b2c3",
  "takenAt": "2026-12-20T08:00:00.000Z",
  "medName": "抗組織胺",
  "dose": "1 顆",
  "reasons": ["癢得受不了"],
  "tempC": 16.5,
  "trigger": "冷氣",
  "severity": 4,
  "note": "（範例）進入冷氣房後手臂起紅疹"
}
```

### 2.2 `localStorage` 儲存鍵值與格式

- **建議 Key**：`cold_allergy_med_records_v1`
- **儲存格式**：`MedicationRecord[]` 的 JSON 序列化字串（或含版本包覆物件；匯入時建議同時相容「純陣列」與「含 `records` 陣列的物件」）。

### 2.3 JSON 匯出／匯入格式

```json
{
  "schemaVersion": 1,
  "exportedAt": "2026-12-20T16:15:00.000+08:00",
  "appName": "冷因性過敏抗組織胺用藥記錄表",
  "records": []
}
```

- **匯入驗證規則**：
  1. 解析 JSON 失敗時顯示明確錯誤訊息，不得清空現有資料。
  2. 檢查每筆 `takenAt` 是否為可解析的合法日期字串；`reasons` 若非陣列則嘗試轉為陣列或過濾不合法紀錄並提示跳過筆數。
  3. 預設提供「覆蓋」或「依 `id` 合併去重」策略（若僅提供一種，建議以 `id` 去重合併最安全）。

### 2.4 CSV 匯出格式規範

- **編碼**：UTF-8 含 BOM（檔案開頭必須加上 `\uFEFF`），確保 Windows Excel 開啟不亂碼。
- **換行與跳脫**：遵循 RFC 4180；任何欄位值若包含逗號 `,`、雙引號 `"`、換行 `\n` 或 `\r`，必須以雙引號包裹，並將內部 `"` 跳脫為 `""`。
- **陣列欄位**：`reasons` 多選項目以中文頓號 `、` 或分號 `;` 串接（建議使用 `;`，例如 `癢得受不了;運動前預防`，避免與逗號分隔混淆）。
- **欄位順序**：

| 順序 | 欄位名稱（表頭） | 對應屬性 |
| :---: | :--- | :--- |
| 1 | `id` | `record.id` |
| 2 | `takenAt` | `record.takenAt` |
| 3 | `medName` | `record.medName` |
| 4 | `dose` | `record.dose` |
| 5 | `reasons` | `record.reasons.join(";")` |
| 6 | `tempC` | `record.tempC ?? ""` |
| 7 | `trigger` | `record.trigger ?? ""` |
| 8 | `severity` | `record.severity ?? ""` |
| 9 | `note` | `record.note ?? ""` |
| 10 | `intervalHoursFromPrev` | 計算欄位：與前一次服藥間隔（小時，保留 1 位小數；首筆為空） |

---

## 3. 「自動吃藥週期」演算法與邊界條件

所有統計計算均以 **純函式（Pure Function）** 實作，輸入 `(records, now = new Date())`，避免副作用，方便單元測試與驗證。

### 3.1 排序與基礎時間轉換

1. 將所有紀錄的 `takenAt` 解析為毫秒時間戳 `ts = Date.parse(record.takenAt)`，過濾掉 `Number.isNaN(ts)` 的無效資料。
2. **依時間由舊到新排序（升冪）**：
   - 主排序鍵：`ts` 升冪（`a.ts - b.ts`）。
   - 次排序鍵（同時間戳時穩定排序）：`a.id.localeCompare(b.id)`。
3. 令排序後陣列為 $R = [r_0, r_1, \dots, r_{n-1}]$，其中 $n$ 為有效紀錄總數。
4. 介面清單顯示時通常由新到舊（降冪）呈現，但每筆的「與前一次間隔」**必須使用升冪排序後的計算結果**，不可依顯示順序計算。

### 3.2 相鄰間隔計算 (`intervalsHours`)

- 當 $n < 2$ 時，`intervalsHours = []`。
- 當 $n \ge 2$ 時，對於 $i = 1, \dots, n-1$：
  $$\Delta h_i = \frac{\text{ts}(r_i) - \text{ts}(r_{i-1})}{3{,}600{,}000}$$
- 其中 $\Delta h_i$ 為第 $i$ 筆紀錄「與前一次服藥間隔（小時）」。
- 第一筆紀錄 $r_0$ 無前次服藥紀錄，其 `intervalFromPrevHours` 為 `null`（介面顯示 `—` 或 `首次紀錄`）。
- 若有浮點數誤差，計算時保留原始浮點精度，**僅在顯示時四捨五入至小數點後 1 位**（如 `12.5 小時`）。

### 3.3 距上次服藥時間 (`timeSinceLast`)

- 取排序後最後一筆 $r_{n-1}$ 與參考時間 `now`（預設當前時間）計算：
  $$\Delta h_{\text{last}} = \frac{\text{now.getTime()} - \text{ts}(r_{n-1})}{3{,}600{,}000}$$
- 換算天數：
  $$\Delta d_{\text{last}} = \frac{\Delta h_{\text{last}}}{24}$$
- **防呆**：若最後一筆 `takenAt` 位於未來（$\Delta h_{\text{last}} < 0$，例如使用者誤填未來時間），介面應顯示「尚未到服藥時間（未來紀錄）」或將負值特別標註，不可當作正常已間隔時數顯示。

### 3.4 整體與滾動視窗平均週期

定義輔助函式 `averageInterval(sortedSubset)`：對傳入已升冪排序的紀錄子集，計算相鄰間隔的算術平均；若子集筆數 $< 2$，回傳 `null`。

- **整體平均週期 (`overallAvgHours`)**：`averageInterval(R)`。
- **近 7 天平均週期 (`avg7dHours`)**：
  - 視窗起始時間 $T_7 = \text{now.getTime()} - 7 \times 24 \times 3{,}600{,}000$。
  - 篩選 `ts >= T_7 && ts <= now.getTime()` 的紀錄子集 $R_7$。
  - `avg7dHours = averageInterval(R_7)`。
- **近 30 天平均週期 (`avg30dHours`)**：
  - 視窗起始時間 $T_{30} = \text{now.getTime()} - 30 \times 24 \times 3{,}600{,}000$。
  - 篩選 `ts >= T_30 && ts <= now.getTime()` 的紀錄子集 $R_{30}$。
  - `avg30dHours = averageInterval(R_{30})`。

### 3.5 最短／最長間隔 (`minIntervalHours` / `maxIntervalHours`)

- 當 `intervalsHours.length === 0`（即 $n < 2$）時，皆回傳 `null`。
- 當 $n \ge 2$ 時：
  - `minIntervalHours = Math.min(...intervalsHours)`
  - `maxIntervalHours = Math.max(...intervalsHours)`

### 3.6 依原因分類統計 (`byReason`)

針對每個標準原因 $c \in \{\text{"癢得受不了"}, \text{"運動前預防"}, \text{"其他"}\}$：

- **次數 (`count`)**：$R$ 中 `reasons` 包含 $c$ 的紀錄筆數。
- **佔比 (`ratio`)**：
  - `count / n`（以「總服藥次數 $n$」為分母，顯示為百分比，保留 0–1 位小數）。
  - *註：由於 `reasons` 支援複選，各原因佔比總和可能大於 100%，介面須標註「可複選，合計可能超過 100%」。*
  - 若 $n = 0$，佔比為 `0`（或顯示 `—`）。
- **各原因個別間隔 (`avgIntervalHours`, `minIntervalHours`, `maxIntervalHours`)**：
  - 取出所有 `reasons` 包含 $c$ 的紀錄，依 `takenAt` 升冪排序得到 $R_c$。
  - 計算 $R_c$ 相鄰兩次間隔（同類別內兩次服藥的間隔，單位：小時）。
  - 若 $|R_c| < 2$，各間隔統計回傳 `null`（介面顯示 `資料不足`）。

### 3.7 邊界條件處理表

| 邊界情境 | 預期行為 |
| :--- | :--- |
| **0 筆紀錄** | 距上次服藥、整體／7 天／30 天平均、最短／最長間隔、各原因間隔皆回傳 `null`（介面顯示 `—` 或 `尚無紀錄`）；次數為 `0`，佔比為 `0%`；不得出現 `NaN`、`Infinity` 或除以零錯誤。 |
| **1 筆紀錄** | 可正常顯示「距上次服藥時間」；因無相鄰兩筆紀錄，所有間隔與平均週期皆回傳 `null`（介面提示「再新增 1 筆即可計算週期」）。 |
| **同日多筆紀錄** | 以完整時間戳（含時分秒）計算真實小時間隔（如 08:00 與 14:00 間隔 `6.0` 小時）；若兩筆時間完全相同，間隔為 `0.0` 小時，不應捨棄或覆蓋任何一筆。 |
| **補登過去日期** | 每次新增、編輯、刪除或匯入後，**必須重新執行升冪排序並重算全部間隔**。例如原本有 12/10 與 12/20（間隔 240 小時），補登 12/15 後，間隔必須自動重算為 `12/10→12/15 (120 小時)` 與 `12/15→12/20 (120 小時)`。 |
| **跨月／跨年計算** | 一律以毫秒時間戳 `Date.parse(takenAt)` 相減後除以 `3_600_000`，不可使用日期數字 (`getDate()`) 相減，確保跨月（如 1/31→2/1）、閏年（2/28→3/1）與跨年（12/31→1/1）皆精準無誤。 |
| **篩選條件影響範圍** | 月份或原因篩選僅影響「清單顯示」（可選擇是否標註整體或篩選後筆數）；頂部「距上次服藥」與「全域平均週期」應維持基於全部紀錄計算，避免誤導使用者。 |
| **時區一致性** | 使用者透過 `<input type="datetime-local">` 選擇本地時間時，轉為 ISO 字串應保留當地語意，顯示時統一使用瀏覽器本地時區格式化，避免 UTC 偏移造成日期差一天。 |

---

## 4. 隱私與 GitHub 上傳規範

### 4.1 資料零硬編碼原則

- 原始碼（`index.html`、`style.css`、`app.js`）與 `docs/` 中**嚴禁寫死任何真實個人姓名、病歷號、就診醫院或真實用藥歷史**。
- 應用程式預設載入時必須為**空白狀態（0 筆）**，僅可提供由使用者主動點擊的「載入範例資料」按鈕，且範例資料須明確標註 `（範例）`。
- `data/sample_template.csv` 僅存放欄位表頭與 2 筆標註「範例」的虛構資料。

### 4.2 本機儲存與備份策略

- 個人實際紀錄僅存於使用者瀏覽器的 `localStorage`，不會同步至 GitHub 或任何遠端伺服器。
- 提醒使用者：清除瀏覽器快取、更換裝置或使用無痕視窗會遺失 `localStorage` 資料，建議定期使用「匯出 JSON」或「匯出 CSV」自行備份至本機私人目錄。

### 4.3 `.gitignore` 排除規範

為避免使用者誤將個人用藥匯出檔提交至公開 GitHub 儲存庫，`.gitignore` 必須排除以下模式，並保留範例範本：

```gitignore
# 個人用藥匯出備份檔（禁止上傳 GitHub）
*.local.json
backup_*.csv
backup_*.json
my_records*
export_*.csv
export_*.json

# 保留範例範本
!data/sample_template.csv
```

### 4.4 非醫療診斷免責提醒

網頁底部與 `README.md` 均須包含簡短免責聲明，明確告知：
- 本工具僅供個人紀錄與整理用藥資訊使用，**不構成醫療建議或診斷**。
- 抗組織胺劑量調整、預防性用藥時機與冷因性過敏治療計畫，請務必諮詢醫師或藥師。
