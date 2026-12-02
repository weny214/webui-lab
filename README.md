# Study Hub — 個人學習管理平台

網頁程式設計課程專案。學號：112321012。

## 本批範圍與真實進度

- 新增 Supabase Email／密碼註冊、登入、登出。
- 課程雲端新增、編輯、軟刪除：名稱、顏色、教師、教室。
- 以 PostgreSQL grants + RLS 隔離帳號資料。
- 作業、行事曆、番茄鐘仍為既有本機功能，本批只按帳號隔離儲存，**尚未雲端同步**。
- 重複排程、單次例外、課程排程連動、自訂番茄鐘與各科統計為下一階段。
- LINE 僅為規劃。
- 舊版 studyhub_* 測試資料不刪除、不自動上傳。新版本機模組使用 studyhub_local_<user-id>。
- 本機寫入成功後才更新清單與清空表單，失敗保留輸入與原資料。
- 日檢視顯示當日待辦；每日／每週新增選項暫停使用，舊資料保留。
- 番茄鐘依截止時間計算，暫停不扣時間；專注分鐘儲存失敗時可重試。未儲存分鐘在重新整理或登出後會遺失，執行中的倒數仍不跨重新整理保存。
- 共用 Sidebar 收納五個主要功能；桌機可收合，手機使用遮罩抽屜，帳號與登出移至 Navbar 右側選單。

本次變更、測試範圍與 W05／W06 待填紀錄見 [改善與學習紀錄](docs/learning-log.md)。
Navbar／Sidebar 的行為、鍵盤操作與驗證範圍見 [導覽改善紀錄](docs/navigation.md)。

### Project Milestone

- **Problem**：集中管理課程、學習待辦、行程與專注時間，減少分散紀錄。
- **Target Users**：需要管理個人課程與學習任務的使用者。
- **Core Features**：Email 帳號、雲端課程管理、本機待辦／行事曆／番茄鐘。
- **Data**：課程屬於 Supabase；待辦、行程與專注分鐘按帳號存於此瀏覽器。
- **External API**：Supabase Auth 與 Data API，透過前端 SDK 使用。
- **Security / Privacy**：課程由 grants／RLS 授權；本機按帳號分鍵不等於存取權限或加密。真實雙帳號隔離仍待驗證。
- **MVP**：先完成可靠的課程讀寫與本機流程及其驗收，再擴充重複排程、同步與統計；此為目前工程範圍，使用者可再確認產品優先順序。

## 1. Supabase 必要設定

在 **SQL Editor → New query** 貼入 [001_courses.sql](supabase/migrations/001_courses.sql) 並執行一次。

SQL 建立 courses、索引、授權與 RLS，不刪除既有表。如果 courses 已存在，先檢查現有結構，不要自行 DROP 或重跑不同版本。DDL 使用 transaction，失敗時回滾該交易。

專案設定：
- Enable Data API 開啟。
- Automatically expose new tables 關閉。
- Enable automatic RLS 開啟；SQL 也明確啟用 RLS，不依賴介面預設。
- Email 登入、允許註冊、Confirm Email 開啟。
- Auth Site URL 開發階段為 http://localhost:7777/ ；Redirect URLs 加入相同網址。
- 如果使用 127.0.0.1 或其他 port，需加入實際網址。
- 註冊的回跳位置由目前頁面所在目錄計算；部署後須加入含子路徑的正式網址。

**寄信限制**：Supabase 預設寄信服務只寄給專案團隊成員信箱，且有嚴格速率限制。先用團隊帳號信箱測試註冊；對外開放註冊前需要自訂 SMTP。不要為了寄驗證信而把一般使用者加入管理團隊。

`config/supabase.js` 包含公開 Project URL 與 publishable key。資料庫密碼、secret／service_role key 不可放在前端或 repo。

## 2. 本機執行

用 VS Code Live Server 開啟專案根目錄，或在根目錄執行：

```bash
python -m http.server 7777
```

開啟 http://localhost:7777/ 。需要網路載入 Supabase SDK、Tailwind、圖示及連接雲端資料。這一版由瀏覽器直接連 Supabase，沒有本機 API 伺服器。

## 3. GitHub Pages

本分支仍為待驗收版本。合併並確認設定後，可在 repo Settings → Pages 選擇部署來源。

若部署 main 根目錄，預期網址形式是 https://weny214.github.io/webui-lab/ ，**不代表已部署或驗證成功**。正式網址可用後，把 Auth Site URL 更新為它，Redirect URLs 加入相同完整路徑，保留本機開發網址。

## 4. 架構與閱讀順序

| 檔案 | 工作 |
| --- | --- |
| `index.html`、`css/style.css` | 表單、五個功能頁面與樣式 |
| `app.js` | 組裝服務、掛載功能、協調登入狀態與跨功能更新 |
| `config/supabase.js` | 使用 CDN 提供的 SDK 建立 Supabase client |
| `core/navigation.js` | 切頁、手機抽屜、帳號選單與鍵盤焦點 |
| `core/state.js` | 保存目前帳號的待辦、行程與專注分鐘，寫入成功後才更新記憶體 |
| `services/courses.js`、`services/local-storage.js` | 課程雲端 API 與瀏覽器儲存介面 |
| `features/auth.js`、`features/courses.js` | 帳號表單與 Auth 訂閱、課程表單與清單 |
| `features/todos.js`、`features/calendar.js` | 共用作業建立流程、待辦清單與行事曆檢視 |
| `features/dashboard.js`、`features/pomodoro.js` | 總覽摘要、倒數與專注分鐘重試 |
| `utils/html.js` | 行事曆與總覽共用的模板文字跳脫 |
| `supabase/migrations/001_courses.sql` | 資料結構、CHECK、grants、RLS |

入口與模組匯入都使用相對路徑和 `.js` 副檔名。新增有獨立畫面的功能時，可在 `features/` 加入功能模組，在 `index.html` 加入區塊與側欄按鈕，再由 `app.js` 傳入需要的資料與回呼。功能自己的表單及暫存狀態留在該模組。

### 新增課程

課程表單通過原生驗證後，`features/courses.js` 的 `submit` 監聽器呼叫課程服務。Supabase 的 grants、RLS 和 CHECK 共同檢查寫入。成功後才清空表單並更新課程與總覽。失敗時保留輸入。

### 從行事曆新增作業

日檢視透過容器上的點擊監聽器取得時段並填入表單。表單送出「作業／任務」時，行事曆使用 `app.js` 傳入的待辦建立回呼。待辦模組組好一筆資料，經共用狀態和儲存服務寫入目前帳號的 `todos`。成功後更新待辦、總覽及開啟中的行事曆，再關閉表單。寫入失敗時保留表單和原有資料。

### 登入與權限

- signUp 送出註冊；開啟信箱驗證時，通常不會立即取得 session。
- signInWithPassword 驗證成功後 SDK 管理 session／token。
- 前端隱藏畫面不是安全邊界；真正隔離在資料庫。
- INSERT、UPDATE、SELECT 各有 RLS；user_id、id、created_at 不授權修改。
- 不授予實體 DELETE；刪除時更新 deleted_at，保留歷史。
- authEpoch 是登入世代；切換帳號後，舊請求結果不能寫入新畫面。
- Auth callback 用 setTimeout 排程，不在 callback 內等待其他 Supabase 請求。
- 登出清空課程、待辦、行事曆畫面並重設計時器。
- 本機課程行程尚未連到雲端課程；新增行程不再偷偷新增另一筆本機課程，畫面有說明。

## 5. 自動測試與目前證據

Node.js 22+ 可直接執行單元測試，無需安裝套件。

```bash
node --test tests/auth-courses-unit.cjs tests/local-features-unit.cjs
git diff --check
```

測試載入實際 ES Modules 入口，以 DOM、時鐘、儲存與服務替身驗證課程操作、登入切換、過期請求、本機儲存重試、行事曆及番茄鐘。

有 Playwright 與 Chromium 時，可先啟動本機靜態伺服器，再執行以下瀏覽器檢查。預設網址是 `http://127.0.0.1:7777/`，也可用 `STUDYHUB_TEST_URL` 傳入含子路徑的網址。

```bash
node tests/local-features-browser.cjs
node tests/navigation-browser.cjs
```

瀏覽器測試使用 Supabase 替身與本機 CSS。真實 Email 驗證、跨裝置讀寫、雙帳號 RLS、完整 CDN 樣式與公開部署仍需在實際環境驗收。先前版本的測試結果收錄於 [改善與學習紀錄](docs/learning-log.md) 及 [導覽改善紀錄](docs/navigation.md)。

## 6. 手動驗收（必要）

- 未登入只顯示登入介面；錯誤密碼有訊息。
- 團隊信箱註冊、收到驗證信、網站執行中完成驗證，再登入。
- 新增課程，重新整理後名稱、顏色、教師及教室仍正確。
- 編輯後重新整理仍保留；刪除前有提示，deleted_at 有值，活動清單不顯示。
- 輸入 HTML 樣式文字，只顯示文字，不執行。
- 模擬斷線儲存：不宣稱成功、不清空輸入。
- 另一台電腦以同帳號登入能讀到課程。
- 測試帳號 B 看不到 A 的課程；還要使用 B 的 API token 指定 A 的課程 ID 嘗試讀寫，確認 RLS 阻擋。
- B 以 A 的 user_id 新增資料應失敗；修改 user_id 或直接 DELETE 應被權限拒絕。
- 慢網路下登出或切換帳號，不殘留舊課程、行事曆或本機待辦。
- 手機／平板／桌面檢查登入表單、課程欄位與按鈕。

## 7. AI 協作紀錄

需求：保留原生 HTML/CSS/JS，加入 Email 登入與課程雲端管理；先實作可解釋的小範圍，再接其他模組。

限制：資料權限在 RLS；publishable key 在前端；安全呈現文字；失敗保留輸入；保留歷史；不將其他模組宣稱為已同步。

學生自行補上：實際測試結果、遇到的錯誤、自己的 Event → Function → API → Database → DOM 解釋及最後合併 commit。這份文件不代寫「已理解／已驗收」的證明。

官方依據：
- https://supabase.com/docs/guides/auth/passwords
- https://supabase.com/docs/guides/database/postgres/row-level-security
- https://supabase.com/docs/guides/auth/auth-smtp
- https://supabase.com/docs/guides/getting-started/api-keys
