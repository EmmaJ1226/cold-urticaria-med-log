# 冷因性過敏抗組織胺用藥記錄表

專為**冷因性過敏／冷因性蕁麻疹（Cold Urticaria）**族群設計的輕量級純前端網頁工具，協助您快速記錄每次服用抗組織胺的時間、原因與環境觸發條件，並自動計算吃藥週期與分類統計，方便日常追蹤與回診溝通。

- 零外部 CDN 依賴，支援離線開啟與 **GitHub Pages** 直接部署
- 全繁體中文介面，手機、平板與電腦皆可順暢使用（RWD）
- **預設純本機儲存**：個人用藥資料預設僅保留在您的瀏覽器；亦提供選用的 **GitHub Private Repo 跨裝置同步**（需自行設定 Token）

---

## 功能亮點

1. **快速勾選與記錄服藥日期時間**
   - 頂部顯眼「**現在吃藥（快速打卡）**」按鈕，一鍵新增抗組織胺 1 顆。
   - 手動表單支援日期與時間選擇，並提供常用時段快選（早上 `08:00` / 中午 `12:30` / 傍晚 `18:00` / 睡前 `23:00`）。
   - 內建抗組織胺常用廠牌快選（`艾來`、`舒敏寧`），支援手動新增與移除其他廠牌，並自訂劑量（預設 `1 顆`）。
   - 可記錄用藥原因（`癢得受不了` / `運動前預防` / `其他`），並選填氣溫 (°C)、接觸冷源（冷氣 / 吹風 / 冷水 / 溫差 / 其他）、癢感程度 (1–5) 與備註。
2. **自動計算吃藥週期與統計儀表板**
   - 自動依時間由舊到新排序（補登過去日期也能正確重算），即時計算：
     - **距離上次服藥時間**（小時／天）
     - **平均用藥週期**（全部、近 7 天、近 30 天）
     - **最短／最長間隔**
   - **分類統計**：對比「**癢得受不了**」與「**運動前預防**」的次數、佔比與各自平均間隔。
   - 內建純 SVG / CSS 視覺化圖表，一眼掌握用藥頻率與趨勢。
3. **紀錄管理與篩選**
   - 清單清楚顯示服藥時間、與前一次間隔、藥品劑量、原因標籤、冷源／溫度／嚴重度與備註。
   - 支援依原因、月份篩選，以及單筆編輯、刪除。
   - 預設為空白資料庫，提供「載入範例資料」與「清空所有資料」方便測試。
4. **備份、匯出與選用跨裝置同步**
   - **JSON 匯出／匯入**：方便完整備份或跨裝置（如電腦轉手機）移轉資料。
   - **CSV 匯出**：內建 **UTF-8 BOM**，Windows Excel 直接雙擊開啟不會亂碼，方便整理後交給醫師參考。
   - **GitHub Private Repo 同步（選用）**：搭配私人儲存庫與最小權限 Token，即可在電腦與手機之間安全雙向合併同步紀錄與自訂廠牌。

---

## 隱私保護說明

> **您的個人健康與用藥資料預設不會上傳到 GitHub；若啟用同步，也只會寫入您自己的 Private（私人）儲存庫！**

- 本工具為**純前端靜態網頁**（無第三方後端伺服器、無資料庫、無第三方追蹤碼）。
- 所有您輸入的用藥記錄，預設皆只儲存在您目前瀏覽器的本機空間（`localStorage`）中。
  - 若未啟用 GitHub 同步，**換裝置／換瀏覽器／清除瀏覽器快取**後資料不會自動同步，請定期透過網頁上的「**匯出 JSON**」功能自行備份。
  - 若啟用「GitHub 私人雲端同步」，您的 Token 與設定只會存在本機 `localStorage`（`cold_allergy_github_sync_v1`），瀏覽器會直接與 GitHub API 通訊，並將資料寫入您指定的 **Private Repo**。
  - 專案公開到 GitHub Pages 的只有網頁程式碼（`index.html`、`style.css`、`app.js`）與說明文件，**不包含任何真實個人資料或 Token**。
- 本專案的 `.gitignore` 已預先設定排除常見的個人匯出檔（例如 `*.local.json`、`backup_*.csv`、`backup_*.json`、`my_records*`、`records_*.csv`、`data/*.csv` 等），避免不小心將備份檔提交至公開儲存庫。
  - `data/sample_template.csv` 僅含 2 筆標註「`【範例】`」的假資料，供理解欄位格式使用。

---

## 檔案結構

```text
用藥記錄/
├── index.html                # 主頁面（RWD 介面）
├── style.css                 # 樣式表（純 CSS，無外部 CDN）
├── app.js                    # 前端互動、週期計算、localStorage 與匯出邏輯
├── README.md                 # 專案說明與 GitHub 部署教學（本檔）
├── .gitignore                # 排除個人匯出備份檔與系統暫存檔
├── data/
│   └── sample_template.csv   # 含 UTF-8 BOM 的 CSV 欄位範例檔（2 筆假資料）
└── docs/
    └── spec.md               # 技術規格書（資料結構、週期演算法、邊界條件）
```

---

## 手把手 GitHub 上傳與開啟 GitHub Pages 教學

先到 [GitHub](https://github.com/) 登入並建立一個新的 Repository（儲存庫）：

1. 點右上角 **`+`** → **`New repository`**。
2. 輸入儲存庫名稱（例如 `cold-urticaria-med-log`）。
3. 選擇 **`Public`**（免費帳號使用 GitHub Pages 需設為 Public）。
4. **不要**勾選 `Add a README file`（我們已經有 `README.md`）。
5. 點擊 **`Create repository`**，並記下您的網址：`https://github.com/<你的帳號>/<你的儲存庫名稱>.git`。

接下來可任選 **方式一（Git 指令）** 或 **方式二（網頁拖曳上傳）** 將檔案放上 GitHub：

### 方式一：使用 Windows Git 指令上傳（推薦）

1. 開啟 **PowerShell** 或 **命令提示字元（CMD）**，切換到專案資料夾：
   ```powershell
   cd "D:\Gemini_CLI\用藥記錄"
   ```
2. 初始化 Git 並檢查要上傳的檔案（確認沒有誤放個人 CSV/JSON 備份）：
   ```powershell
   git init
   git status
   ```
3. 加入所有檔案並建立第一次提交（Commit）：
   ```powershell
   git add .
   git commit -m "feat: 初始化冷因性過敏抗組織胺用藥記錄表"
   ```
4. 切換主分支為 `main` 並連結遠端 GitHub 儲存庫：
   ```powershell
   git branch -M main
   git remote add origin https://github.com/<你的帳號>/<你的儲存庫名稱>.git
   ```
5. 推送到 GitHub：
   ```powershell
   git push -u origin main
   ```

> 若之後有更新程式碼，只需執行：
> ```powershell
> git add .
> git commit -m "update: 說明修改內容"
> git push
> ```

### 方式二：使用 GitHub 網頁直接上傳（免裝 Git）

1. 進入您剛建立的空白 GitHub Repository 頁面。
2. 點擊 **`uploading an existing file`** 連結。
3. 開啟檔案總管，進入 `D:\Gemini_CLI\用藥記錄`，選取以下檔案與資料夾並拖曳到瀏覽器上傳區：
   - `index.html`、`style.css`、`app.js`
   - `README.md`、`.gitignore`
   - `data/`、`docs/`
   - ⚠️ **切勿**將您自己匯出的個人 `.csv` 或 `.json` 備份檔拖進去！
4. 在下方 `Commit changes` 填入訊息（例如 `初始化專案`），點擊 **`Commit changes`**。

### 開啟 GitHub Pages（取得專屬手機書籤網址）

1. 進入該 Repository 頁面，點選上方 **`Settings`**。
2. 在左側選單找到 **`Pages`**。
3. 在 **`Build and deployment`** → **`Source`** 選擇 **`Deploy from a branch`**。
4. 在 **`Branch`** 下拉選單選擇 **`main`**、資料夾選擇 **`/ (root)`**，然後點 **`Save`**。
5. 等待約 1–2 分鐘後重新整理頁面，上方就會出現您的專屬網址：
   ```text
   https://<你的帳號>.github.io/<你的儲存庫名稱>/
   ```
6. 用手機瀏覽器開啟該網址，即可「**加入主畫面**」當作日常 App 使用！

---

## 跨裝置雲端同步（方案 A：GitHub Private Repo）

如果您希望在**電腦與手機之間自動同步用藥紀錄與自訂廠牌**，同時保有完全的資料隱私，推薦採用 **雙 Repo 分離架構**：

- **Public Repo（公開）**：只放網頁程式碼（例如 `cold-urticaria-med-log`），用來免費開啟 GitHub Pages。
- **Private Repo（私人）**：只放您的個人用藥紀錄 JSON（例如 `cold-urticaria-data`），**只有您自己能讀取與寫入**。

### 步驟一：建立 Private 資料儲存庫

1. 登入 [GitHub](https://github.com/)，點右上角 **`+`** → **`New repository`**。
2. 輸入名稱（例如 `cold-urticaria-data`）。
3. **務必選擇 `Private`（私人）**。
4. 可選擇保持空白，或勾選 `Add a README file` 建立初始 `main` 分支（推薦勾選，避免首次同步時無分支）。
5. 點擊 **`Create repository`**，記下您的 Repo 路徑格式：`你的帳號/cold-urticaria-data`。

### 步驟二：申請最小權限 Fine-grained Personal Access Token

1. 點擊 GitHub 右上角大頭貼 → **`Settings`**。
2. 左側選單捲到最下方，點擊 **`Developer settings`**。
3. 展開 **`Personal access tokens`** → 選擇 **`Fine-grained tokens`** → 點擊 **`Generate new token`**。
4. 填寫設定：
   - **Token name**：例如 `cold-allergy-sync`
   - **Expiration**：依需求選擇到期日（建議 90 天或 1 年，到期後再重新產生即可）
   - **Repository access**：選擇 **`Only select repositories`**，並**只勾選剛剛建立的 Private Repo**（例如 `cold-urticaria-data`）
   - **Permissions** → 展開 **`Repository permissions`** → 找到 **`Contents`**，將權限設為 **`Read and write`**（其餘全部保持 `No access`）
5. 點擊底部 **`Generate token`**，立即複製顯示的 Token（格式通常為 `github_pat_...`，**關閉頁面後將無法再次查看**）。

### 步驟三：在電腦與手機瀏覽器各設定一次

1. 開啟您的 GitHub Pages 網頁，展開「**GitHub 私人雲端同步**」設定卡片（可點擊頁首同步狀態徽章快速跳轉）。
2. 填入以下欄位：
   - **Repo**：`你的帳號/cold-urticaria-data`
   - **分支（Branch）**：`main`
   - **檔案路徑**：`data/records.json`（預設值，可直接使用）
   - **Fine-grained Token**：貼上步驟二複製的 Token（預設以密碼遮罩顯示）
3. 點擊「**測試連線**」，確認顯示連線成功。
4. 點擊「**推送到 GitHub**」（或另一台裝置點「**從 GitHub 拉取**」）完成首次同步；系統會在推送前先讀取遠端內容並**安全雙向合併**紀錄與自訂廠牌。
5. 勾選「**自動同步**」：之後每次新增、編輯、刪除紀錄或增減自訂廠牌，網頁會自動延遲合併並推送至您的 Private Repo。
6. 在**手機瀏覽器**開啟同一個 GitHub Pages 網址，重複上述 1–5 步驟即可完成雙裝置同步！

### 同步資安提醒

- **Token 僅存本機瀏覽器**：Token 與同步設定獨立儲存在瀏覽器的 `localStorage`（`cold_allergy_github_sync_v1`），**不會寫入任何網頁程式碼或 GitHub Repo**。
- **切勿在公用電腦留存 Token**：若不得不在公用裝置使用，結束前請點擊「**清除本機 Token**」。
- **Token 遺失或懷疑外洩時如何撤銷**：隨時回到 GitHub → `Settings` → `Developer settings` → `Fine-grained tokens`，找到該 Token 點擊 **`Delete`** 立即失效，並重新產生新 Token。
- **絕對不要將個人紀錄放到 Public Repo**：每次推送前請再次確認設定的 Repo 欄位為您的 **`Private`** 資料儲存庫名稱，而非公開的網頁儲存庫。

---

## 就醫應用建議

在回診皮膚科、過敏免疫科或家醫科前，您可以這樣準備資料，讓看診更有效率：

1. **匯出 CSV 報表**
   - 在網頁上點擊「**匯出 CSV**」，下載的檔案已含 UTF-8 BOM，直接用 Microsoft Excel、Google 試算表或 Numbers 開啟都不會亂碼。
2. **整理 3 個醫師最關心的重點**
   - **整體發作頻率與週期**：近 7 天／近 30 天平均幾天吃一次藥？是否有明顯變頻繁？
   - **預防 vs. 緊急緩解的比例**：「`運動前預防`」與「`癢得受不了`」各佔多少？運動前預防是否能有效降低事後發作？
   - **常見觸發環境**：集中在哪種氣溫區間或冷源（冷氣直吹、冷水、進出溫差等）？
3. **提供的方式**
   - 您可以將匯出的 CSV 轉存為 PDF 存在手機裡，或列印成 1 頁表格帶去門診給醫師參考。

### 欄位格式範例（`data/sample_template.csv`）

| 欄位名稱 | 說明 | 範例值 |
| :--- | :--- | :--- |
| `id` | 唯一識別碼 | `sample-001` |
| `takenAt` | ISO 8601 日期時間 | `2026-12-01T08:00:00+08:00` |
| `medName` | 藥物名稱 | `抗組織胺` |
| `dose` | 服用劑量 | `1 顆` |
| `reasons` | 癢得受不了 / 運動前預防 / 其他（複選以 `;` 串接） | `運動前預防` |
| `tempC` | 選填，當時氣溫 (°C) | `16` |
| `trigger` | 選填，冷氣 / 吹風 / 冷水 / 溫差 / 其他 | `吹風` |
| `severity` | 選填，1 最輕、5 最嚴重 | `1` |
| `note` | 選填，補充說明 | `【範例】晨跑前 30 分鐘預防性服用，全程未發作` |
| `intervalHoursFromPrev` | 選填，與前一次服藥間隔（小時，第一筆空白） | `38.25` |

---

## 免責聲明

本工具僅供個人生活與用藥時間記錄之輔助用途，**不構成任何醫療建議、診斷或用藥指示**。抗組織胺的藥物選擇、劑量調整、預防性投藥時機及冷因性蕁麻疹相關處置，請務必諮詢專業醫師或藥師。
