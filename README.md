# Study Hub — 個人學習管理平台

網頁程式設計課程專案。學號：112321012。

## 本批範圍與真實進度

- 新增 Supabase Email／密碼註冊、登入、登出。
- 課程可在雲端新增、編輯與封存。每門課可設定多組每週時段，並在行事曆查看。
- 以 PostgreSQL grants + RLS 隔離帳號資料。
- 新待辦寫入 Supabase，可選科目、計畫日、截止日和預估分鐘。一般行程仍按帳號存於本機。
- 行事曆支援單次調課、停課與恢復原課表。
- 5A 帳號綁定與課程匯入已合併。[PR #15](https://github.com/weny214/webui-lab/pull/15) 的真實 LINE 訊息使用隔離 Supabase。依本人回報，2026-12-17 正式 5A webhook 已通過綁定與課程匯入實測。
- 5B 待辦與作業匯入見 [PR #16](https://github.com/weny214/webui-lab/pull/16)。截至 2026-12-17 仍開啟，隔離環境使用 LINE 替身，未納入正式版。
- [期末驗收表](docs/final-audit.md) 分列本機、隔離環境及正式站證據。
- 舊本機待辦標示「本機」，仍可勾選及刪除，保留原儲存鍵 `studyhub_local_<user-id>`。可從待辦頁預覽並匯入。
- 本機寫入成功後才更新清單與清空表單，失敗保留輸入與原資料。
- 日檢視顯示當日待辦；每日／每週新增選項暫停使用，舊資料保留。
- 學習計時支援 25 分鐘專注、5 分鐘休息和自由計時。進行中狀態與完成紀錄儲存在 Supabase，舊本機累計分開顯示。總覽可設定每日學習目標。熱力圖、其他統計與舊累計匯入留待後續。
- 共用 Sidebar 收納五個主要功能；桌機可收合，手機使用遮罩抽屜，帳號與登出移至 Navbar 右側選單。

本次變更、測試範圍與 W05／W06 待填紀錄見 [改善與學習紀錄](docs/learning-log.md)。
Navbar／Sidebar 的行為、鍵盤操作與驗證範圍見 [導覽改善紀錄](docs/navigation.md)。

### Project Milestone

- **Problem**：集中管理課程、學習待辦、行程與專注時間，減少分散紀錄。
- **Target Users**：需要管理個人課程與學習任務的使用者。
- **Core Features**：Email 帳號、雲端課程和待辦、本機行程與雲端學習計時。
- **Data**：課程、雲端待辦與學習紀錄位於 Supabase。舊待辦、一般行程與舊累計分鐘按帳號存於此瀏覽器。
- **External API**：Supabase Auth 與 Data API，透過前端 SDK 使用。
- **Security / Privacy**：課程與雲端待辦由 grants／RLS 授權；本機按帳號分鍵不等於存取權限或加密。雙帳號隔離已在本機 Supabase 驗證。
- **MVP**：先完成可靠的課程讀寫與本機流程及其驗收，再擴充重複排程、同步與統計；此為目前工程範圍，使用者可再確認產品優先順序。

## 1. Supabase 必要設定

### 1A 歷史升級路徑

以下是升級到 003 的歷史說明。部署目前版本請依下方 3A 步驟。

先在本機或獨立測試專案演練。正式部署前比對 migration 紀錄與實際 schema，可用 `select to_regclass('public.todos');` 確認 `public.todos` 是否存在。同時確認 `public.courses` 符合 [001_courses.sql](supabase/migrations/001_courses.sql)。比對待辦表時應包含欄位型別、可空性、預設值、constraints、索引、grants、RLS policies 和 triggers。

| 正式資料庫狀態 | 處理方式 |
| --- | --- |
| 沒有 `public.todos` | 全新資料庫依序套用 [001_courses.sql](supabase/migrations/001_courses.sql)、[002_todos.sql](supabase/migrations/002_todos.sql)、[003_task_planning.sql](supabase/migrations/003_task_planning.sql)。已有符合 001 的課程表時，從 002 開始，再套用 003。若 migration 紀錄顯示 002 已套用但表不存在，先查明原因。 |
| 已有 `public.todos` 且符合 002 | 保留既有表與資料，確認 migration 紀錄能對應既有 schema，只套用 003。若既有表是手動建立、紀錄中沒有 002，先依部署工具的流程對齊紀錄，再執行 003，避免工具重跑 002。 |
| 已有 `public.todos` 但結構不同 | 暫停套用 002 和 003。先記錄 schema、權限與資料差異，備份並在隔離環境演練對應的向前 migration。依實際差異調整欄位、處理舊資料並驗證 RLS 後，再決定正式部署順序。若已確認符合完整 003，核對紀錄即可，避免重跑。 |

002 要求 `due_date` 必填，且只允許更新 `completed` 和 `deleted_at`。003 將截止日改成選填，加入計畫日、計畫時間、預估分鐘和科目，並授權更新任務欄位。新增時帶入發起操作的帳號 ID，由 RLS 比對登入身分。既有截止日與截止時間原樣保留。複合外鍵驗證待辦與課程屬於同一帳號，trigger 要求新增或改選時使用有效課程。既有封存科目可保留關聯。每份 migration 都在交易內執行。正式前端發布前，先確認資料庫已完成所需 migration。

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

### 2A 資料庫部署

| 隔離專案狀態 | 套用順序 |
| --- | --- |
| 新建 Supabase，尚無 Study Hub 資料表 | 依序套用 `001_courses.sql`、`002_todos.sql`、`003_task_planning.sql`、`004_import_local_todos.sql`、`005_weekly_course_schedule.sql` |
| 已套用 001–004 | 只套用 [005_weekly_course_schedule.sql](supabase/migrations/005_weekly_course_schedule.sql)，保留原有課程、待辦與匯入資料 |
| migration 紀錄與實際結構有差異 | 先核對實際結構與紀錄，再在隔離環境演練向前升級 |

在 Supabase SQL Editor 依上表執行，或在 repo 根目錄用 `psql`。先把 `STUDYHUB_ISOLATED_DB_URL` 設成隔離專案的資料庫連線字串，連線字串只留在本機環境變數。

```bash
# 空白隔離專案
for migration in supabase/migrations/00{1,2,3,4,5}_*.sql; do
  psql "$STUDYHUB_ISOLATED_DB_URL" -v ON_ERROR_STOP=1 -f "$migration" || exit 1
done
```

改用已套用 004 的隔離專案時，在套用 005 前後可分別用同一查詢擷取課程與待辦快照。快照應用於測試資料，並留在暫存目錄。

```bash
studyhub_snapshot_dir="$(mktemp -d)"
studyhub_snapshot_sql='select to_jsonb(c) from public.courses c order by id;
select to_jsonb(t) from public.todos t order by id;'
psql "$STUDYHUB_ISOLATED_DB_URL" -v ON_ERROR_STOP=1 -Atc "$studyhub_snapshot_sql" \
  > "$studyhub_snapshot_dir/before.jsonl"
psql "$STUDYHUB_ISOLATED_DB_URL" -v ON_ERROR_STOP=1 \
  -f supabase/migrations/005_weekly_course_schedule.sql
psql "$STUDYHUB_ISOLATED_DB_URL" -v ON_ERROR_STOP=1 -Atc "$studyhub_snapshot_sql" \
  > "$studyhub_snapshot_dir/after.jsonl"
cmp "$studyhub_snapshot_dir/before.jsonl" "$studyhub_snapshot_dir/after.jsonl"
```

初次隔離驗收曾先裝 001–003 和 005。當時課表可載入，但目前的待辦查詢也會讀取 004 新增的 `todos.legacy_source_id`。當時直接在測試庫執行 repo 的 `004_import_local_todos.sql` 補齊基準。提交前已用空白庫重驗標準順序 001–005，並在另一個已有資料的 004 隔離庫只套用 005。

005 建立 `public.course_schedules` 和同帳號課程外鍵，加入以資料庫時間記錄首次封存的 trigger，並在交易提交時通知 Data API 重新載入結構快取。已封存課程的原時間由 trigger 保留。此分支的 005 尚未正式發布，部署時請使用工作區所附的最新版。

如畫面仍顯示資料表無法存取，先確認前端指向預期專案，再用下列 SQL 確認表是否存在。回傳 `NULL` 時請先核對 migration 紀錄。已存在時可重載 Data API 快取，再點「重新讀取雲端課表」。

```sql
select to_regclass('public.course_schedules');
notify pgrst, 'reload schema';
```

正式發布順序為先在隔離環境完成第 5、6 節驗收，審查後套用正式資料庫的 migration，再發布前端。隔離驗收時使用隔離專案的 URL 和公開金鑰。

### 2B 單次調課資料庫部署

已上線的 2A 環境只需套用 [006_course_schedule_exceptions.sql](supabase/migrations/006_course_schedule_exceptions.sql)。空白隔離 Supabase 則依序套用 001–006。先完成資料庫 migration，確認登入帳號可讀取 `course_schedule_exceptions`，再發布前端。

在已套用 2A 的隔離專案重現升級：

```bash
psql "$STUDYHUB_ISOLATED_DB_URL" -v ON_ERROR_STOP=1 \
  -f supabase/migrations/006_course_schedule_exceptions.sql
```

單次例外以每週時段 ID 和原上課日期識別。跨週調整只移動選取的課堂。取消後在原日期顯示「已停課」標記，可點選恢復。整組編輯會在儲存前提示將暫時失效及將重新生效的例外筆數。暫時失效的例外從行事曆隱藏，可在整組編輯的「單次例外」區塊個別移除。移除整組前會顯示將永久刪除的例外總數，包含失效例外。

單次調課會在儲存前重讀雲端課表和例外，再依目標日期及實際開始、結束時間提示撞課。正在編輯的堂次、已停課的堂次與時間首尾相接的堂次不會觸發提示。同組其他堂次及已移入該日期的課堂會納入比對。讀取失敗時會保留表單供重試。

### 3A 雲端學習計時部署

已上線的 2B 環境在確認具備 001–006 後，只需套用 [007_cloud_study_timer.sql](supabase/migrations/007_cloud_study_timer.sql)。空白隔離 Supabase 依序套用 001–007。先完成資料庫升級，再發布 3A 前端。

```bash
psql "$STUDYHUB_ISOLATED_DB_URL" -v ON_ERROR_STOP=1 \
  -f supabase/migrations/007_cloud_study_timer.sql
```

每個帳號同時可有一段雲端計時。資料庫記錄開始、暫停、繼續和結束的時間，同一筆計時以 ID 與版本防止重複結束。專注倒數在到期時自動結束。若當時已關閉頁面，重新開啟後會按原截止時間完成並儲存。自由計時需要手動結束，累計有效專注秒數。暫停和休息時間不列入學習紀錄。

雲端學習紀錄只讀取已結束、未捨棄且屬於專注或自由計時的資料列。後續統計可沿用相同條件，再加總 `focused_seconds`。

總覽的「雲端累計專注」依相同條件逐批讀取目前帳號的所有紀錄，加總有效秒數。學習紀錄每頁 20 筆，總覽累計獨立讀取。完成計時後會重讀累計，讀取失敗可在總覽重試。

舊本機累計仍保留在原瀏覽器，與雲端紀錄分開顯示。未完成的雲端待辦可直接啟動自由計時，帶入任務和科目。舊本機待辦可先使用現有的匯入功能，之後即可連結雲端計時。

### 3B 每日學習目標

已套用 007 的環境只需新增 [008_daily_study_goals.sql](supabase/migrations/008_daily_study_goals.sql)。空白隔離 Supabase 依序套用 001–008。總覽可以設定或修改今日的整數分鐘目標，範圍為 1 至 1,440 分鐘，每個帳號每天各有一筆。

今日進度依 `Asia/Taipei` 的完成日期計算。紀錄以資料庫保存的 `ended_at` 歸屬，從當天 00:00（含）到隔天 00:00（不含）。跨午夜的計時整筆計入結束當日。逾期補結算也使用保存的 `ended_at`，因此重新開頁的時間不影響歸屬。只加總已完成、未捨棄的專注與自由計時秒數。休息、進行中與舊本機累計均排除。畫面以整數分鐘顯示進度，並依實際秒數判斷是否達標。

### 4A 學習熱力圖

總覽顯示台灣今天與前 83 天，每欄 7 天，由舊到新排列。色階為 0、未滿 15、15 至未滿 30、30 至未滿 60、60 分鐘以上。選取日期可看精確到秒的有效專注時間。用 Tab 進入後，方向鍵移動，Home 和 End 跳到最早或最新日期。手機可橫向滑動並點選日期。

熱力圖沿用 3B 的日期歸屬及有效計時條件，依日期範圍分頁讀取現有的 `study_sessions`。已套用 008 的環境可直接使用。

### 4B 本週學習統計

總覽顯示台灣時間週一 00:00（含）到下週一 00:00（不含）的專注時間。本週專注時間依完成日分列週一至週日，無紀錄顯示零。本週各科專注時間依課程 ID 加總並按有效秒數排序。未選科目列為「未分類」，同名課程分列，並以課程 ID 開頭的字元區分，即使時間排名改變也能辨認。科目名稱採本週計時紀錄內最新可用的名稱，封存課程的歷史紀錄仍計入。

兩張圖使用同一批有效計時紀錄，先以秒數加總再換算顯示。日期歸屬和計時篩選沿用 3B。已套用 008 的環境可直接使用。

### 4C 十分鐘學習計畫表

行事曆日檢視顯示台灣時間的全天時間軸。每條格線相隔 10 分鐘，課堂與項目依原始時間定位。單次調課顯示在新日期，停課保留在當日課堂清單。待辦按計畫時間定位，有預估分鐘就顯示區塊，只有開始時間就顯示標記。未排時間的待辦及截止時間仍可在當日待辦清單查看。

計時區塊顯示完成紀錄的實際起訖。跨午夜時，每天只畫與所選日期重疊的區間。詳細資料另外顯示整筆有效專注秒數。時間軸不推測暫停位置，總覽仍依台灣的結束日期計算。第一版時間軸提供唯讀查看，原有新增行程表單可從日檢視的獨立按鈕開啟。沿用現有 migrations。

### 4D D-Day 倒數

在總覽新增、編輯或移除倒數。名稱與目標日期必填，科目選填。以台灣日曆日期計算剩餘天數，總覽開著跨過台灣午夜時會自動更新。封存科目後，既有倒數與科目關聯仍保留；新增倒數只可從啟用中的科目選擇。

已套用 008 的環境接著套用 [009_d_day_countdowns.sql](supabase/migrations/009_d_day_countdowns.sql)。空白隔離環境依序套用 001–009。009 建立獨立資料表，以 RLS 隔離帳號，並以複合外鍵驗證科目和倒數屬於同一帳號。

### 4E 學習日記

總覽的「學習日記」預設開啟台灣今天。可另選日期查看、儲存或刪除該日的日記。每個帳號每天一篇，內容以純文字儲存，保留換行。儲存失敗時可保留原輸入並重試。

選定日期旁的有效專注時間沿用每日目標和熱力圖的統計規則，依台灣完成日期計入已完成、未捨棄的專注及自由計時。切換日記日期不會改動每日目標或熱力圖的日期。

已套用 009 的環境接著套用 [010_study_journal.sql](supabase/migrations/010_study_journal.sql)。空白隔離環境依序套用 001–010。

### 5A LINE 帳號綁定與課程文字匯入

以下操作以已設定 webhook 的隔離測試環境為例。在 LINE 官方帳號的私聊傳送「綁定」，開啟連結並登入 Study Hub，再按「繼續 LINE 綁定」。LINE 完成配對後，回總覽重新讀取狀態。Study Hub 帳號與 LINE 帳號同一時間只能一對一綁定，總覽可解除綁定。連結有效約 9 分鐘，完成配對的 nonce 只能使用一次。

以固定文字格式匯入一門課及 1–12 組時段。教師和教室可省略，每組時段可覆寫教室。已有同名課程時，先選擇要加入的課程或另建，加入既有課程會沿用原教師與教室。預覽保留 10 分鐘，撞課情況或同名選擇變動時會再提供預覽。只有確認後才會寫入，任一時段重複會回滾整筆交易。解除綁定會使先前的預覽失效。

```text
匯入課程｜資料結構
教師｜王老師
教室｜資工系館 301
日期｜2026-09-07 ~ 2027-01-08
時段｜週二 09:00–12:00
時段｜週四 14:00–16:00｜資訊實驗室
```

隔離環境先套用 [011_line_course_import.sql](supabase/migrations/011_line_course_import.sql)。Edge Function 名稱為 `line-course-import`。在獨立測試管道設定 webhook 前，將 `LINE_CHANNEL_SECRET`、`LINE_CHANNEL_ACCESS_TOKEN` 和含 GitHub Pages 子路徑的 `STUDYHUB_WEB_URL` 設於伺服器端。函式使用 Supabase 的 `SUPABASE_URL` 和 `SUPABASE_SERVICE_ROLE_KEY`。LINE 不會帶 Supabase JWT，函式依原始位元組驗證 LINE 簽章後才處理私聊事件。 [LINE 帳號綁定](https://developers.line.biz/en/docs/messaging-api/linking-accounts/) · [LINE webhook 簽章](https://developers.line.biz/en/docs/messaging-api/verify-webhook-signature/)

LINE 重送由 `webhookEventId` 去重。若資料庫已處理但 LINE 未送達回覆，重送不會重複執行，使用者可查看網站資料或傳送新指令。未來的匯入入口可沿用正規化的課程資料、撞課檢查與交易寫入函式，並建立自己的預覽身分驗證。

### 環境變數設定位置

[.env.example](.env.example) 只列設定名稱及占位值。GitHub Pages 不載入此檔，前端只在 `config/supabase.js` 設定公開 URL 和 publishable key。不要把填有秘密的檔案放進網站目錄。

| 設定位置 | 變數與用途 |
| --- | --- |
| Supabase Edge Function Secrets | `LINE_CHANNEL_SECRET` 驗簽、`LINE_CHANNEL_ACCESS_TOKEN` 呼叫 LINE、`STUDYHUB_WEB_URL` 指向含子路徑的網站 HTTPS 網址 |
| Supabase 函式執行環境提供 | `SUPABASE_URL` 與 `SUPABASE_SERVICE_ROLE_KEY` 供伺服器呼叫 RPC。後者不可交給瀏覽器 |
| 隔離測試終端機 | `STUDYHUB_TEST_URL` 指測試網頁，`STUDYHUB_TEST_SUPABASE_URL` 和 `STUDYHUB_TEST_SUPABASE_KEY` 指隔離專案與公開金鑰。可選 `CHROMIUM_EXECUTABLE_PATH` 指向本機瀏覽器 |
| 隔離測試程序 | `STUDYHUB_TEST_SERVICE_ROLE_KEY` 只供 LINE 測試腳本，`STUDYHUB_TEST_DB_CONTAINER` 指可重建的測試資料庫容器 |
| 隔離升級測試終端機 | `STUDYHUB_TEST_UPGRADE_009`、`STUDYHUB_TEST_UPGRADE_010`、`STUDYHUB_TEST_UPGRADE_011` 分別控制倒數、日誌、LINE 升級測試。僅在對應前一版本的隔離庫將該項設為 1 |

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
| `core/state.js` | 保存目前帳號的舊本機待辦、行程與專注分鐘，寫入成功後才更新記憶體 |
| `services/courses.js`、`services/todos.js`、`services/schedules.js`、`services/local-storage.js` | 課程、待辦與時段的雲端 API，以及瀏覽器儲存介面 |
| `features/auth.js`、`features/courses.js` | 帳號表單與 Auth 訂閱、課程表單與清單 |
| `features/todos.js`、`features/calendar.js` | 共用作業建立流程、待辦清單與行事曆檢視 |
| `features/schedules.js`、`utils/schedule-dates.js` | 每週時段表單、撞課提示、台灣日期與封存截點 |
| `features/dashboard.js`、`features/pomodoro.js`、`services/study-timer.js` | 總覽、倒數與自由計時、雲端狀態和學習紀錄 |
| `utils/html.js` | 行事曆與總覽共用的模板文字跳脫 |
| `supabase/migrations/` | 課程與待辦資料結構、constraints、grants、RLS |

入口與模組匯入都使用相對路徑和 `.js` 副檔名。新增有獨立畫面的功能時，可在 `features/` 加入功能模組，在 `index.html` 加入區塊與側欄按鈕，再由 `app.js` 傳入需要的資料與回呼。功能自己的表單及暫存狀態留在該模組。

### 新增課程

課程表單通過原生驗證後，`features/courses.js` 的 `submit` 監聽器呼叫課程服務。Supabase 的 grants、RLS 和 CHECK 共同檢查寫入。成功後才清空表單並更新課程與總覽。失敗時保留輸入。

### 從行事曆新增作業

日檢視的時段可帶入任務的計畫日和計畫時間。行事曆作業與待辦頁使用同一個新增流程，成功寫入 Supabase 後才更新三個畫面並清空表單或關閉視窗。失敗保留表單。計畫日與截止日分別顯示，同日合併，點選行事曆中的雲端待辦可開啟同一筆任務。首頁按截止日排序，最多顯示三筆未完成任務並標記逾期。

### 登入與權限

- signUp 送出註冊；開啟信箱驗證時，通常不會立即取得 session。
- signInWithPassword 驗證成功後 SDK 管理 session／token。
- 前端隱藏畫面不是安全邊界；真正隔離在資料庫。
- INSERT、UPDATE、SELECT 各有 RLS；user_id、id、created_at 不授權修改。
- 課程和待辦使用 `deleted_at` 保留歷史。帳號可實體移除自己的活動課程時段，封存後的時段只供讀取。
- authEpoch 是登入世代；切換帳號後，舊請求結果不能寫入新畫面。
- Auth callback 用 setTimeout 排程，不在 callback 內等待其他 Supabase 請求。
- 登出清空課程、待辦、行事曆畫面並重設計時器。
- 本機課程行程尚未連到雲端課程；新增行程不再偷偷新增另一筆本機課程，畫面有說明。

## 5. 自動測試與目前證據

### 可用 repo 內腳本重現

在 repo 根目錄執行。單元測試只需 Node.js 22+，使用 DOM、時鐘、儲存與服務替身，涵蓋課程操作、登入切換、過期請求、本機儲存重試、行事曆及番茄鐘。

```bash
node --test tests/auth-courses-unit.cjs tests/local-features-unit.cjs
git diff --check
```

Node.js 24 可用以下指令列出個別測試。1A 基準為 20 個案例通過。

```bash
node --test --test-isolation=none tests/auth-courses-unit.cjs tests/local-features-unit.cjs
```

選跑瀏覽器與資料庫測試時，可在新建的暫存目錄安裝同版本依賴。這兩個版本已用於 1A 驗收。

```bash
studyhub_test_dir="$(mktemp -d)"
npm install --prefix "$studyhub_test_dir" playwright@1.65.2 @electric-sql/pglite@0.6.1
export NODE_PATH="$studyhub_test_dir/node_modules"
export PLAYWRIGHT_BROWSERS_PATH="$studyhub_test_dir/browsers"
"$studyhub_test_dir/node_modules/.bin/playwright" install chromium
```

瀏覽器測試需要 Chromium 的系統函式庫。精簡 Linux 環境可先使用 Playwright 的 `install-deps chromium` 安裝。也可設定 `CHROMIUM_EXECUTABLE_PATH` 指向既有 Chromium。另開終端機並在 repo 根目錄啟動 `python3 -m http.server 7777 --bind 127.0.0.1`，再回到設定好上述環境變數的終端機執行以下指令。測試預設使用 `http://127.0.0.1:7777/`，也可用 `STUDYHUB_TEST_URL` 指定本機測試網址。

```bash
node tests/local-features-browser.cjs
node tests/navigation-browser.cjs
node tests/task-planning-db.cjs
```

兩支瀏覽器測試使用 Supabase 替身與本機 CSS。資料庫測試使用 PGlite 的獨立 PostgreSQL 記憶體資料庫，可單獨安裝 PGlite 後執行，涵蓋 002 → 003、舊資料保留、雙帳號 RLS 與科目關聯。

### 1A 曾執行的本機 Supabase 驗收

本機 Supabase 曾通過 001–003 安裝、同帳號跨兩個 Chromium 程序讀回、完成切換、軟刪除，以及雙帳號的 Data API 讀寫與課程關聯隔離。這次驗收的臨時腳本與工具位於 `/tmp/studyhub-planning-tools`，未隨 repo 提供。可在獨立 Supabase 環境依第 6 節重做驗收。正式環境的資料表結構、Email 驗證、完整 CDN 樣式及公開部署仍待驗證。先前版本的測試結果收錄於 [改善與學習紀錄](docs/learning-log.md) 及 [導覽改善紀錄](docs/navigation.md)。

### 2A 自動驗收

沿用上面的 Node.js、PGlite 和 Playwright 設定。資料庫腳本使用兩個獨立的 PostgreSQL 記憶體資料庫，分別驗證空庫 001–005，以及 004 → 005 前後課程、既有作業與已軟刪除匯入待辦的完整資料比對。

```bash
TZ=Asia/Taipei node --test --test-isolation=none tests/*unit.cjs tests/local-todo-import.cjs
TZ=America/Los_Angeles node --test --test-isolation=none tests/weekly-schedule-unit.cjs
node tests/weekly-schedule-db.cjs
git diff --check
```

瀏覽器整合測試需使用已套用 008 的隔離 Supabase，並在隔離專案另外開啟 Email 註冊與自動確認。測試會生成兩組一次性帳號，在 Chromium 測試頁中改用指定的隔離專案連線。從 repo 根目錄開啟另一個終端機，建立對應 GitHub Pages 子路徑的本機伺服器。

```bash
studyhub_pages_root="$(mktemp -d)"
ln -s "$PWD" "$studyhub_pages_root/webui-lab"
python3 -m http.server 7777 --bind 127.0.0.1 --directory "$studyhub_pages_root"
```

在已設定 Playwright 的終端機執行測試。

```bash
export STUDYHUB_TEST_URL=http://127.0.0.1:7777/webui-lab/
# 先在終端機設定 STUDYHUB_TEST_SUPABASE_URL 與 STUDYHUB_TEST_SUPABASE_KEY
# 後者使用隔離專案的公開金鑰，兩個變數都需 export
node tests/weekly-schedule-browser.cjs
node tests/cloud-study-timer-browser.cjs
```

可用 `node tests/cloud-study-timer-db.cjs` 驗證 006 → 007、權限、狀態轉移及專注秒數。

如隔離 Supabase 使用本機 Docker，可在執行 `node tests/cloud-study-timer-browser.cjs` 前設定 `STUDYHUB_TEST_DB_CONTAINER` 為隔離 PostgreSQL 容器名稱。測試只會調整本次建立的計時資料列，把期限推近，以重現 Chromium 背景凍結與關頁後逾期恢復，並加入 225 筆有效紀錄，驗證總覽跨頁加總。未設定時仍執行雙分頁、雙帳號、總覽更新與寫入重試驗收。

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

### 雲端待辦

1. 在獨立 Supabase 專案套用對應的 migration，使用兩個測試帳號。以 A 建立「資料結構」及「AVL Tree 作業」，設定不同的計畫日與截止日。將計畫日往後移一天，確認清單與行事曆反映新日期，首頁的截止日維持原值。
2. 從行事曆時段各新增一筆有科目與無科目的任務。確認保留時間。完成、取消完成及刪除後，確認三個畫面及計數同步。改名再封存課程，確認舊待辦仍看得到科目、可編輯其他欄位，新表單的科目選單已移除它。
3. 用另一個瀏覽器登入 A，確認可讀回雲端任務。以 B 回到待辦頁及科目選單，並以 B 的 Data API 憑證確認指定 A 的待辦 ID 無法讀寫，也無法在 B 的待辦中指定 A 的課程 ID。
4. 模擬離線後重試讀取及儲存，確認寫入失敗時保留輸入。確認舊本機待辦仍可勾選及刪除，一般行程和舊本機專注累計仍存在原瀏覽器。

### 2A 每週課表與封存

1. 以 A 建立「資料結構」，預設教室填 A101，並新增週二 09:00–10:00、週四 10:30–12:00。把週四教室覆寫為 B205。確認起訖日當天顯示、範圍外無課，且重複時段被阻擋、撞課可選取消或確認。
2. 桌面檢查整週，手機切換週二與週四。重新整理，並在另一個瀏覽器用 A 登入確認時段仍在。用 B 登入及使用 B 的 Data API token，確認 B 無法讀取、更新或刪除 A 的時段，也無法替自己的時段指定 A 的科目。
3. 為課程建立作業，設定不同的計畫日和截止日，並標為完成。修改週四時段後，比對原作業的日期、完成狀態及科目。
4. 將其中一個測試瀏覽器的時鐘調早，再封存課程。比對 Data API 回傳的 `deleted_at` 與資料庫當前時間。以台灣時間顯示時，開始時間等於封存時間、或已開始但尚未結束的課堂會保留。開始時間晚於封存時間的下一堂課會從行事曆移除。封存後確認既有作業仍可讀取，時段規則仍可讀且無法修改。
5. 用同帳號開兩個瀏覽器。先在舊頁面開啟時段表單，再在另一個瀏覽器新增一筆相交時段。回到舊頁面直接儲存，應先跳出撞課確認。編輯一筆時段時，它本身應排除在撞課比較之外。
6. 模擬首次讀取課表失敗，確認仍可填表，重新讀取成功後保留輸入且可儲存。另測試儲存前的讀取失敗，確認沒有寫入、已輸入的值仍在，且可再次按儲存重試。

### 2B 單次調課與停課

1. 用 A 帳號點行事曆中的一堂課，選「僅修改這一次」，把它移到另一週並修改時間與教室。確認原週沒有這堂課，新週只顯示一次，其他課堂仍按原規則排列。
2. 重新整理確認調整仍在。點調整後的課堂並取消，回原日期點「已停課」標記，再選「恢復原課表」。確認原課堂恢復，調整後日期的課堂移除。
3. 點「編輯整組時段」，確認直接開啟該固定時段的表單。用另一個帳號確認看不到 A 的例外。驗收前後比對既有作業的計畫日、截止日與完成狀態。
4. 在同一組時段建立跨週調課和停課。改星期或縮短生效範圍時，核對確認視窗的兩種筆數及「單次例外」區塊。改回原設定驗證重新生效。再次使例外失效，個別移除一筆，再改回原設定確認該筆不再出現。最後移除整組，核對永久刪除總數及 Data API 的結果。
5. 嘗試調到同組另一堂或已移入目標日的時段。取消確認應保留輸入且不寫入，接受確認才保存。另測目標課堂已停課、時間首尾相接，以及儲存前讀取失敗後重試。
6. 另建一門測試課程，把封存前的原課移到封存後，再把封存後的原課移到封存前。封存後逐一查看兩筆例外的原日期和新日期，並比對封存前後的既有作業。

### 3A 雲端學習計時

1. 在隔離環境登入 A。在「學習計時」選一門課，開始專注。重新整理確認倒數繼續，暫停後再重新整理，確認時間維持暫停。繼續並結束，雲端紀錄應顯示起訖時間和有效秒數。
2. 點未完成雲端待辦的「開始計時」。確認自由計時帶入任務和科目。暫停數秒，再繼續、結束。比對紀錄排除暫停時間，待辦完成、計畫日和截止日仍維持原值。
3. 同帳號開兩個分頁，同時結束同一段計時，確認只有一筆紀錄。可用瀏覽器 Network 模擬阻擋寫入後按「重試同步」。自動驗收另測伺服器完成寫入但回應遺失，重試仍保留原紀錄。
4. 開始並結束休息，確認沒有新增專注紀錄。查看「舊本機專注累計」仍維持原值。切換至 B 帳號確認看不到 A 的計時與紀錄，也無法透過 API 關聯 A 的課程或待辦。
5. 在兩個分頁同時按開始，重新整理確認讀回同一筆計時。讓一個分頁先暫停或結束，再從尚未同步的分頁送出舊操作，確認它讀回較新的狀態。
6. 背景放置或關閉頁面直到專注倒數到期，再回到學習計時。確認紀錄的結束時間為原截止時間、有效專注為 1,500 秒，且每次專注只有一筆紀錄。
7. 完成一段計時後，查看總覽的雲端累計。重新整理或換瀏覽器登入同帳號，應讀到同一累計。隔離環境有超過 20 筆紀錄時，比對所有有效專注秒數，並確認讀取失敗可重試、切換帳號後清除舊畫面。

### 3B 每日學習目標

**007 → 008 升級驗收**。準備一個已套用 001–007 的獨立 Supabase。開啟 Email 註冊及自動確認，並沿用上方的 GitHub Pages 子路徑、Playwright、隔離 API URL 與公開金鑰設定。從 repo 根目錄執行下列指令，將容器名稱換成這個隔離環境的 PostgreSQL 容器。

```bash
export STUDYHUB_TEST_DB_CONTAINER=名稱
node tests/daily-study-goal-upgrade-browser.cjs
```

腳本會在 007 上建立兩個測試帳號，寫入課程、固定課表、單次停課、已完成待辦與兩筆已完成計時，執行 008，再比對五張表的完整資料列。它也會透過 Data API 驗證帳號隔離、單日唯一和分鐘數限制。重跑時請使用另一個尚未套用 008 的隔離資料庫。想手動升級同樣從 007 起步的隔離環境，可在 SQL Editor 執行 [008_daily_study_goals.sql](supabase/migrations/008_daily_study_goals.sql)。

1. 在隔離環境登入帳號 A，從總覽設定 90 分鐘，再修改目標。重新整理或使用另一個瀏覽器登入，確認只讀回同一天的最新目標。
2. 開始並完成專注或自由計時，回總覽確認有效專注與達成狀態更新。休息或捨棄計時後，確認有效專注時間沒有增加。
3. 在隔離環境準備一筆台灣時間午夜前開始、午夜後結束的紀錄。確認整段秒數計入結束當天。另比對原截止落在前一日的逾期補結算。
4. 模擬今日目標讀取失敗並按「重試讀取今日目標」。切換到 B 帳號，確認讀不到 A 的目標或進度。自動驗收使用 `tests/daily-study-goal-unit.cjs` 及已套用 008 的 `tests/cloud-study-timer-browser.cjs`。
5. 總覽保持開啟，跨過台灣午夜後確認日期、目標與有效專注時間切換。升級驗收腳本會模擬午夜前送出目標儲存，等畫面切換後才釋放回應。預期昨日的新目標已儲存，今日畫面及今日目標仍保有切換後的數值。

### 4A 學習熱力圖

1. 在隔離 Supabase 登入帳號 A。確認熱力圖有 84 天並包含台灣今天，選取今日，將有效專注分秒換算成秒後和每日學習目標明細比對。
2. 在同一天完成兩筆自由計時，確認今日格的秒數逐筆增加並等於學習歷史的合計。跨午夜的計時應整筆算在結束當日。
3. 用鍵盤方向鍵選取其他日期，再以手機橫向滑動及點選日期。確認選取的日期和時間有更新，圖例能讀出各色階對應的時間。
4. 重新整理，確認時間可讀回。模擬熱力圖請求失敗，使用「重試讀取學習熱力圖」恢復。切換到空白帳號 B，確認每日皆顯示 0 分鐘。
5. 保持總覽開啟並跨過台灣午夜。確認熱力圖維持 84 格，移除最早日期並新增今日格。確認今日格與每日學習目標都切換到新的一天，且有效專注秒數一致。

使用前述已套用 008 的隔離 Supabase 與 GitHub Pages 子路徑設定，將 `STUDYHUB_TEST_DB_CONTAINER` 指向隔離資料庫容器，再執行 `node tests/study-heatmap-browser.cjs`。腳本會建立兩個測試帳號並加入跨日、超過一批及範圍邊界的計時資料，也會用 Chromium 的時鐘模擬跨午夜。

### 4B 本週學習統計

1. 在隔離環境查看總覽，確認本週專注時間列出週一至週日。把今日分秒換算後和熱力圖今日格及每日目標的秒數比對。
2. 分別為兩門同名但 ID 不同的課程和未選科目完成計時，再封存其中一門課程。確認兩門課各有一列、未選科目列為「未分類」，並核對日期圖與科目圖的合計一致。
3. 準備台灣時間週日午夜前結束及週一午夜後結束的紀錄。保持總覽開啟跨過週界線，確認兩張圖一起切換到新的一週。
4. 模擬讀取失敗後重試，再重新整理，確認資料可讀回。切換到空白帳號時，確認七天均顯示零。用 Tab 聚焦兩張圖，並以手機核對全部標籤和數值。

使用前述已套用 008 的隔離 Supabase 與 GitHub Pages 子路徑設定，將 `STUDYHUB_TEST_DB_CONTAINER` 指向隔離資料庫容器，再執行 `node tests/study-statistics-browser.cjs`。腳本以 Chromium 模擬週日換週一，並驗證分頁加總和雙帳號隔離。

### 4C 十分鐘學習計畫表

1. 在隔離環境開啟行事曆日檢視。準備一堂固定課、一次跨週調課和一次停課。比對原日期與新日期，確認停課只在當日課堂清單標示。
2. 建立有計畫時間及預估分鐘、只有計畫時間、以及未排時間的待辦。核對時間軸的區塊、開始標記及當日清單。在另一日設定截止時間，確認只保留既有截止標示。
3. 查看一筆含暫停的完成計時和一筆跨午夜計時。用前後日期核對跨午夜區塊的裁切；選取區塊核對完整起訖及整筆有效專注秒數。
4. 以鍵盤聚焦時間軸及區塊，並在手機上跳到指定時段、滑動及點選。模擬計時讀取失敗後重試，登出後切換到空白帳號。

沿用隔離 Supabase 與測試網址設定，將 `STUDYHUB_TEST_DB_CONTAINER` 指向隔離資料庫容器，再執行 `node tests/study-timeline-browser.cjs`。

### 4D D-Day 倒數

1. 在已套用 009 的隔離 Supabase 登入帳號 A。各新增一筆有科目和無科目的倒數，修改其中一筆名稱及日期，重新整理確認讀回。
2. 保持總覽開啟並跨過台灣午夜，確認目標日到來時從「還有 1 天」變為「今天」，隔日變為「已過 1 天」。
3. 封存已連結的科目，確認原倒數仍顯示該科目，而新增選單已排除它。按移除後先取消，再確認移除，重新整理查核結果。
4. 切換至帳號 B，確認只看見 B 的倒數。使用前述隔離 API 和本機網站設定執行 `node tests/d-day-browser.cjs`，可重現午夜模擬及雙帳號讀、寫、刪除、跨帳號科目關聯的驗收。

如要重跑升級驗收，使用已套用 001–008 的隔離環境，設定 `STUDYHUB_TEST_DB_CONTAINER` 為該資料庫容器名稱，再執行 `STUDYHUB_TEST_UPGRADE_009=1 node tests/d-day-browser.cjs`。腳本先寫入課程、待辦、計時與每日目標，只套用 009 並比對完整資料列，最後以一般帳號執行瀏覽器驗收。

### 4E 學習日記

1. 在已套用 010 的隔離環境登入帳號 A。確認日記預設為台灣今天；輸入多行文字及字面上的 HTML 標籤，儲存後重新整理，比對文字與換行。
2. 切換到另一天新增日記，再回今天修改。模擬寫入失敗，確認輸入保留並可重試。按刪除先取消，再確認刪除，核對其他日期的日記。
3. 準備含跨午夜的有效計時紀錄，切換日記日期並比對熱力圖同日格的分秒。切換至帳號 B，確認只讀到 B 的日記與計時。

沿用隔離 Supabase 與測試網址設定，將 `STUDYHUB_TEST_DB_CONTAINER` 指向隔離資料庫容器，再執行 `node tests/study-journal-browser.cjs`。腳本也會延後日期讀取及儲存回應，確認切換日期或帳號後畫面仍顯示目前的資料。

從既有 009 重跑升級驗收時，使用一個已套用 001–009 的隔離環境，再執行 `STUDYHUB_TEST_UPGRADE_010=1 node tests/study-journal-browser.cjs`。腳本會先寫入課程、待辦、學習計時、每日目標與 D-Day，只套用 010 並比對完整資料列，再以一般帳號執行瀏覽器驗收。

### 5A LINE 課程匯入

1. 在已套用 011 的隔離 Supabase，沿用前述本機網站、Chromium 與測試 API 設定。另在測試終端機設定 `STUDYHUB_TEST_SERVICE_ROLE_KEY` 為隔離專案的伺服器金鑰，執行 `node tests/line-course-import-browser.cjs`。測試由替身簽署事件並模擬 LINE API，透過真實隔離 Auth 和 Data API 寫入。
2. 若有獨立 LINE 測試管道，使用該管道的官方帳號傳送「綁定」，由網站登入並繼續綁定。回網站核對狀態，傳送範例文字預覽。先取消，再重新送出並確認。
3. 在同一個帳號新增一門同名課程，再傳送匯入文字。依教師、教室和課程 ID 前綴辨認要加入的課程，或選另建。重複點選確認，核對時段只寫入一次。
4. 重新載入網站，核對課程管理、行事曆及待辦科目選單。解除綁定後再傳送文字，確認 Bot 引導重新綁定。另一帳號應只看見自己的課程。

#### 010 → 011 升級與 LINE 替身

在全新的隔離庫先套用 001–010，沿用前述測試網站與 API 設定。將 `STUDYHUB_TEST_DB_CONTAINER` 指向隔離 PostgreSQL 容器，再執行 `STUDYHUB_TEST_UPGRADE_011=1 node tests/line-course-import-browser.cjs`。腳本建立八類既有資料，只套用 011，比對完整資料列及權限，再執行 LINE 替身驗收。容器設定也啟用過期及交易回滾案例。

#### 獨立 LINE 管道的實測順序

1. 在隔離 Supabase 套用 001–011，建立可登入的測試帳號。將測試站副本的 `config/supabase.js` 指向同一個隔離專案 URL 與公開金鑰，並在該專案 Auth 的 Redirect URLs 加入測試站完整路徑，例如 `https://<test-site-host>/<test-path>/`。實際手機須能開啟這個 HTTPS 網址。
2. 建立獨立 LINE Messaging API 管道，從該管道取得 Channel Secret 與 Channel Access Token。只在隔離專案的 Edge Function Secrets 設定以下變數。

| 變數 | 設定位置與占位值 |
| --- | --- |
| `LINE_CHANNEL_SECRET` | 隔離 Edge Secrets，`<test-channel-secret>` |
| `LINE_CHANNEL_ACCESS_TOKEN` | 隔離 Edge Secrets，`<test-channel-access-token>` |
| `STUDYHUB_WEB_URL` | 隔離 Edge Secrets，`https://<test-site-host>/<test-path>/`。Bot 會在這個 URL 上附加綁定請求 ID。 |
| `SUPABASE_URL` | 隔離 Edge Function 執行環境提供，`https://<test-project-ref>.supabase.co` |
| `SUPABASE_SERVICE_ROLE_KEY` | 隔離 Edge Function 執行環境提供，`<isolated-service-role-key>` |

3. 將 `line-course-import` Edge Function 部署至隔離專案，沿用 `supabase/config.toml` 的 webhook 設定。在**獨立 LINE 管道**把 webhook 設為 `https://<test-project-ref>.supabase.co/functions/v1/line-course-import`，先按 Verify 再啟用 webhook。
4. 加入測試官方帳號為好友，私聊傳送「綁定」。登入測試網站並繼續 LINE 綁定，回到網站重新讀取狀態。貼上本節上方的課程範例，先按取消確認網站沒有新增，再重新送出並確認，預期只新增一門課及兩組時段。再傳送相同課名，確認 Bot 要求明確選擇。解除綁定後點擊先前預覽並再傳送文字，預期 Bot 引導重新綁定，原預覽不會匯入。

## 7. AI 協作紀錄

需求：保留原生 HTML/CSS/JS，加入 Email 登入與課程雲端管理；先實作可解釋的小範圍，再接其他模組。

限制：資料權限在 RLS；publishable key 在前端；安全呈現文字；失敗保留輸入；保留歷史；不將其他模組宣稱為已同步。

學生自行補上：實際測試結果、遇到的錯誤、自己的 Event → Function → API → Database → DOM 解釋及最後合併 commit。這份文件不代寫「已理解／已驗收」的證明。

官方依據：
- https://supabase.com/docs/guides/auth/passwords
- https://supabase.com/docs/guides/database/postgres/row-level-security
- https://supabase.com/docs/guides/auth/auth-smtp
- https://supabase.com/docs/guides/getting-started/api-keys
