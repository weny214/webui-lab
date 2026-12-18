# Study Hub 期末驗收｜2026-12-17（2026-12-18 補驗）

依本人指定的桌面「web程式設計/web.md」W11（3340–3576）、W12（3577–3860），再回查 W01–W10。以下行號以docs/final-audit 的 69d0515 為準。已實測通過只適用於該列寫明的環境。缺項包含缺少交件證據，教材練習不列入產品分母。

## 版本與公開站證據

- 驗收工作目錄 docs/final-audit 以 69d0515 為基準，開始時乾淨。原工作目錄 docs/auth-flow-comments 的 6548e8d 只多 15 行登入註解。本次只移入 README 的驗收差異、.env.example 和本表，保留原目錄所有變更。
- GitHub [main](https://github.com/weny214/webui-lab/commit/69d05153fd218212091f999af4fabe7e6b9fcf10) 與 [Pages 部署 8562476489](https://api.github.com/repos/weny214/webui-lab/deployments/8562476489/statuses) 均為 69d0515，部署狀態 success。這只證明前端版本。
- **P1** 在全新 Chromium 開啟[正式站](https://weny214.github.io/webui-lab/)，首次等待網路閒置逾時。重試首頁 200，但 jsDelivr 的 Supabase SDK 出現 ERR_CONNECTION_RESET，瀏覽器內 SDK 未定義。登入表單可見不代表登入可用。這次失敗發生在 CDN 載入階段，尚未送出 Auth 請求。
- **P2** 新開 Chromium，停用 HTTP/2 和 QUIC 複測。TLS 1.3、有效 *.github.io 憑證、安全環境、首頁 200，登入表單可見且 SDK 已載入。39 筆 HTTPS 回應，Tailwind 302 後 200，其餘 200，0 失敗、0 頁面例外、0 Console error，僅 Tailwind CDN 正式使用警告。將同源回應內容與 git show 69d0515:對應路徑逐位元比較，35/35 相同。未登入時 Cookie、LocalStorage、SessionStorage 各 0。再次以預設 Chromium 開啟正式站，30 秒仍未取得首頁回應。未證明 P1 成因或一般網路穩定性，Demo 前應用現場網路重試。
- **P3** 只送 OPTIONS 到專案 HTTPS 的 /auth/v1/token 和 /rest/v1/todos，Origin 為 https://weny214.github.io，預告 POST 及 apikey、authorization、content-type、x-client-info。兩者均 200，允許上述標頭，Allow-Origin 為 *，未見 Allow-Credentials。未傳登入資料、未讀寫正式帳號資料。

## W11 Must Have

講義要求自行分類。依此次指定的操作拆成 11 個等權結果，至少 9 個通過才達 80%。本機以該步驟的 UI、替身或 SQL 行為為準，正式站要求同一展示帳號走完實際操作。以下先列正式操作，再列先前的本機分層測試。

### 正式站實測（P4，2026-12-17，臺北時間）

本人在獨立 Windows Chrome 視窗登入專用展示帳號，Playwright 透過網站 UI 操作。沿用 P2 的網路參數，停用 HTTP/2 和 QUIC。只使用本輪前綴「驗收1217-K7R3」的假課程、任務與計時。下列 API 路徑省略 /rest/v1/，Auth 除外。

| 編號與動作 | 正式站狀態 | 實際觀察 |
|---|---|---|
| 1 登入 | 已實測通過 | POST /auth/v1/token 200，登入表單隱藏，主畫面可見 |
| 2 新增課程 | 已實測通過 | POST courses 201，課程管理出現「驗收1217-K7R3課程」 |
| 3 讀回課程 | 已實測通過 | 整頁重整，GET courses 200，原課程只有一張卡片 |
| 4 新增待辦 | 已實測通過 | 選取該課程，POST todos 201，清單出現「驗收1217-K7R3任務」 |
| 5 查詢待辦 | 已實測通過 | 整頁重整，GET todos 200，清單中只有一筆相符任務 |
| 6 修改待辦 | 已實測通過 | PATCH todos 200，名稱加上「修訂」，計畫日由 12/18 改為 12/19 |
| 7 移除待辦 | 已實測通過 | 驗完兩個日期後點選該筆刪除，第二次 PATCH todos 200。重整後 GET todos 200，無讀取錯誤且相符筆數為 0 |
| 8 計畫日同步 | 已實測通過 | 月檢視原在 12/18，修改後 12/18 消失、12/19 顯示修訂任務及「計畫」 |
| 9 截止日同步 | 已實測通過 | 修改前後均在 12/21 顯示「截止」，名稱同步更新，沒有多餘日期 |
| 10 自由計時保存 | 已實測通過 | 確認沒有進行中計時，選本次課程，開始與結束儲存的 studyhub_start_timer、studyhub_change_timer RPC 均為 200。學習歷史顯示 18:30:17 至 18:30:26，專注 8 秒 |
| 11 整頁重整後讀回 | 已實測通過 | 執行 page.reload()，瀏覽器 Navigation Timing 類型為 reload。重開學習計時，GET study_sessions 200。相符歷史只有 1 筆，模式、課名、起訖時間和 8 秒均與整頁重整前一致 |

**正式站 11/11（100%），超過 W11 的 80% 門檻。** 秒數採學習歷史顯示值。第 11 項通過後才另外按「重新讀取紀錄」查 CORS，仍只有 1 筆。本輪假待辦已軟刪除，保留假課程和計時紀錄供展示。未操作既有資料。

#### P4 Console、Network 與儲存

- 首次載入登入頁有 1 則 Tailwind CDN 警告和 1 則未分類 Console error，未取得原因。登入開始後至流程結束，4 次整頁重整各出現 1 則 Tailwind 警告，未觀察到新的 Console error、未捕捉的頁面例外或失敗請求。
- 所見請求均走 HTTPS。登入後主要 API 狀態見表，未見 4xx、5xx 或瀏覽器 CORS 阻擋。只記錄請求類型、路徑、狀態與必要的 CORS 標頭，不記錄密碼、Cookie 值、授權標頭、查詢字串或回應本文。
- **CORS 待確認**　GET study_sessions 200 的 Access-Control-Allow-Origin 為 https://weny214.github.io，沒有 Access-Control-Allow-Credentials。P3 是不同端點的 OPTIONS，仍回傳 *。需另確認來源限制與萬用字元必要性，這次只驗證正式來源實際可用。
- **LINE 狀態查詢**　P4 的 studyhub_line_status RPC 200 僅證明網站可查綁定狀態。正式 5A 端到端實測另見下方「LINE 交件邊界」。
- 登入後 LocalStorage 1 項、SessionStorage 0 項，document.cookie 無可見內容。驗收腳本未讀取儲存值，不能判定 HttpOnly Cookie 或登出清理。測後關閉獨立視窗，未觸發全域登出。

#### P5 正式站登入、登出與重整（2026-12-18）

獨立 Windows Chrome 停用 HTTP/2 與 QUIC 開啟正式站。登入前 SDK 已載入，登入表單可見，帳號按鈕隱藏。LocalStorage、SessionStorage 未見名稱含 `auth-token` 的鍵，頁面未見可由 JavaScript 讀取的 Cookie，無法據此判定 HttpOnly Cookie。本人手動登入後，登入表單隱藏、帳號按鈕出現，LocalStorage 出現認證鍵。按登出後及整頁重整後，登入表單均可見、帳號按鈕隱藏，認證鍵均已消失。各階段 SessionStorage 均未見認證鍵，未記錄憑證值。未驗證伺服器端撤銷，也未重測 CORS，正式來源查詢與預檢結果見 P4、P3。

### 本機分層測試（前輪）

| 編號與驗收結果 | 本機狀態 | 證據與限制 |
|---|---|---|
| 1 登入後顯示功能 | 已實測通過 | navigation-browser.cjs:166–178，Auth 替身；features/auth.js:24–31 |
| 2 課程新增 | 已實測通過 | local-features-browser.cjs:109–129，模擬服務；services/courses.js:9–11 |
| 3 切回原帳號讀回課程 | 已實測通過 | auth-courses-unit.cjs:62–74，切回 A 後可操作原課程；正式重整見 P4 |
| 4 待辦新增 | 已實測通過 | local-features-browser.cjs:130–156，失敗重試後建立 |
| 5 查詢待辦清單 | 已實測通過 | local-features-unit.cjs:310–331，讀取重試與避免舊結果覆蓋；services/todos.js:41–46 |
| 6 修改待辦 | 已實測通過 | local-features-browser.cjs:130–156，修改後保留科目與截止日 |
| 7 移除待辦 | 已實測通過 | task-planning-db.cjs:59–61，PGlite 軟刪除後查無有效列，禁止實體刪除；services/todos.js:81 |
| 8 計畫日移動後同步 | 已實測通過 | local-features-unit.cjs:283–306，舊日消失、新日可見 |
| 9 截止日同步且與計畫日獨立 | 已實測通過 | local-features-unit.cjs:283–309、365 起，改計畫日保留截止日，同日合併 |
| 10 自由計時結束保存 | 已實測通過 | local-features-unit.cjs:250–267，排除暫停後重讀歷史為 6 秒；cloud-study-timer-db.cjs 驗證 RPC |
| 11 重整整頁後讀回計時 | 已實作但待實測 | services/study-timer.js:12–33、79–83；cloud-study-timer-browser.cjs 需隔離後端。重讀歷史按鈕與整頁重整分開計算 |

**本機分層驗證 10/11（90.9%）。** 本機第 11 項未跑隔離測試，正式站已實測通過。Should Have 包括週課表、倒數、目標與統計，LINE 列為延伸展示，皆不灌入分母。

### W11 整合及最小清單（3398–3404、3562–3570）

| 檢查 | 狀態 | 證據 |
|---|---|---|
| 公開入口 | 已實測通過 | P2，僅匿名登入頁 |
| 展示帳號可操作 ≥80%、主要流程及完整 Demo | 已實測通過 | P4 全部 11 項 |
| 新增、查詢、修改、刪除 | 已實測通過 | P4 第 2–7 項，待辦軟刪除 |
| 登入與權限 | 已實作但待實測 | 本機 1、task-planning-db.cjs:48–61；正式雙帳號隔離待證 |
| Frontend → API → DB | 已實測通過 | P4 第 2–11 項，寫入後跨整頁重整讀回 |
| API 失敗提示、保留輸入與重試 | 已實測通過 | features/courses.js:203–204、auth-courses-unit.cjs:52–55、local-features-browser.cjs:156 |
| .env 未追蹤、有範本 | 已實測通過 | git check-ignore .env、git log --all -- .env、根目錄 .env.example；範本為本輪本機新增 |
| 無明顯重複或超長函式 | 已實作但待實測 | 已拆分 core、features、services；app.js 的 initializeApp、features/calendar.js 的 createCalendar 仍是長型工廠函式，待人工審閱 |
| Console 無重大錯誤 | 已實測通過 | 限 P4 登入後。登入前曾有未分類錯誤，需現場再查 |

W11 AI 修改回顧（3548–3559）僅 README.md、.env.example、docs/final-audit.md。未改函式、API、產品相依套件或資料。測試工具放在暫存目錄。機密存放位置見 README 環境變數表。

## W12 部署與安全

| 檢查 | 狀態 | 證據及界線 |
|---|---|---|
| 前端 HTTPS、公開 URL | 已實測通過 | P2、P4，涵蓋登入前後 |
| API HTTPS、URL 與狀態碼 | 已實測通過 | P3 預檢及 P4 登入、課程、待辦、計時 API |
| 無 Mixed Content | 已實測通過 | P2 全為 HTTPS |
| 代理 TLS 終止、內網 HTTP 範圍、跨網 TLS、後端暴露與防火牆 | 教材練習 | W12:3622–3626 為自管代理情境。Pages 與 Supabase 託管，無自架 IIS 或主機管理證據 |
| Edge Secrets 與私鑰隔離 | 已實作但待實測 | supabase/functions/line-course-import/index.ts:3–13 讀取五個執行環境變數，未讀取正式 Secrets 或驗證部署值 |
| 前端公開設定、無明顯私鑰 | 已實測通過 | config/supabase.js 僅公開 URL 與 publishable key，P2 比對一致。HEAD 掃描私鑰標頭、secret key 前綴及 JWT 樣式未命中 |
| GitHub 無 .env、私鑰、資料庫 dump、正式 token | 已實測通過 | 限本機可見 Git refs。git log --all 檔名檢查未見 .env 或 .dump，歷史 cacert.pem 是套件 CA 憑證。常見私鑰及 token 樣式掃描未命中，不保證已刪除的遠端歷史 |
| Production Origin 預檢 | 已實測通過 | P3 允許正式來源，沒有證明只允許正式來源 |
| 僅開發環境允許 localhost、無不必要萬用字元 | 缺項 | P3 兩端均回傳 *，無來源限縮證據。需說明託管 API 是否必要，不能宣稱已限制來源 |
| CORS 實際跨來源操作 | 已實測通過 | P4 歷史查詢允許正式來源，未見瀏覽器阻擋。其他來源及 credentials 政策仍待確認 |
| 驗證身分、敏感操作授權 | 已實測通過 | 僅本機 PGlite。001_courses.sql:21–26、002_todos.sql:52–63 比對 auth.uid() 與 user_id；task-planning-db.cjs:48–61 拒絕越權。正式 RLS 待測 |
| LINE webhook 拒絕無效簽章與 RPC 權限 | 已實作但待實測 | protocol.mjs:131–139 僅處理 POST 並驗 HMAC，011_line_course_import.sql:245–252 分開授權。伺服器 webhook 與瀏覽器 CORS 分開驗收 |
| 公開頁無測試帳密、Debug 或管理員測試入口 | 已實測通過 | P2、index.html:70–82，測試替身位於 tests，未隨首頁載入 |
| 公開資料不含真實個資 | 缺項 | README.md:3 列有學號，公開 repo 需本人確認繳交要求與揭露範圍，未擅自刪除。匿名頁未見帳號內容 |
| 登入後 Console | 已實測通過 | P4 無新增 error，未全面審閱 Console 訊息內容，登入前另有一則待查 |
| Network 正常 | 已實測通過 | P4 登入與核心操作成功。未檢視完整敏感內容或 LINE 跳轉 |
| Cookie、LocalStorage、SessionStorage | 已實測通過 | P2 匿名新環境均空白 |
| 登入後儲存、登出清理 | 已實測通過 | P5 登出及整頁重整後均回到登入頁，瀏覽器認證鍵已清除。其他裝置的 session 狀態與伺服器端撤銷仍待驗證 |
| 完整公開 URL 操作 | 已實測通過 | P4 正式站 11/11，預設網路穩定性仍見 P1、P2 |

### LINE 交件邊界

- **已實測通過**　[5A PR #15](https://github.com/weny214/webui-lab/pull/15) 已合併。依既有驗收紀錄，真實 LINE 使用隔離 Supabase，非本次重跑。
- **已實測通過**　正式 LINE 5A webhook（2026-12-17，依本人實測回報）。LINE Verify Success，正式展示帳號完成綁定、預覽、確認匯入，網站重整後讀回一門課與兩組時段。未另驗證重送去重、無效簽章拒絕或 RPC 權限。
- **已實作但待實測**　[5B PR #16](https://github.com/weny214/webui-lab/pull/16) 查詢時 open、未合併，分支 8cc5936。PR 報告隔離 011 → 012 與 LINE 替身通過，真實訊息待測。正式 5A 不包含 5B。

## W01–W10 回查

| 週次與要求 | 狀態 | 證據 |
|---|---|---|
| W01 三個工具版本 | 已實測通過 | node --version、npm --version、git --version 分別為 v24.21.0、11.19.0、2.43.0 |
| W01 code 下的專案與編輯器 | 已實測通過 | 目前 IDE 開啟 ~/code/webui-lab/config/supabase.js |
| W01 .gitignore 最先建立 | 缺項 | git ls-tree 確認首筆 febf708 同時有 .gitignore、README.md、index.html，無法證明建立先後 |
| W01 首次 commit、GitHub repo 與 README | 已實測通過 | git log --reverse、febf708、GitHub contents/README.md 回傳檔案識別碼 |
| W02 語意標籤 | 已實測通過 | index.html:50、57、70、82 的 aside、nav、form、main，導覽測試驗證可操作 |
| W02 div 與語意元素比較 | 教材練習 | 講義 342–358；可用上述元素說明各區用途 |
| W03 本機與公開頁 | 已實測通過 | 本機 7777 兩套瀏覽器測試及 P2 |
| W03 Python 安裝、server.py、uvicorn、回報 IP、IIS 重寫、ARR 及班級網址 | 教材練習 | 講義 554–593 的選用架站流程，歷史 dd64e3f；本版使用 Pages |
| W04 手機、平板、桌機導覽 | 已實測通過 | navigation-browser.cjs 覆蓋 320、375、768、1440 px；未涵蓋所有登入後畫面 |
| W04 模擬教務卡片與 JSON 選單 | 教材練習 | 講義 695–716；Study Hub 入口見 core/navigation.js |
| W05 事件、Escape、帳號選單、導覽 | 已實測通過 | docs/navigation.md 第 6、48 行起，ea639a5、navigation-browser.cjs |
| W05 需求、Prompt、AI 修改、測試與 commit | 已實測通過 | docs/navigation.md 的需求、檔案與測試段，ea639a5；本輪 6 組導覽驗證 |
| W05 學生自己的事件與副作用解說 | 缺項 | docs/navigation.md:113、docs/learning-log.md:123–136 仍待本人填寫 |
| W05 hover、卡片、文字及詳細面板變體 | 教材練習 | 講義 1595–1692、1980 起為選題 |
| W06 API 呼叫、錯誤處理與除錯 | 已實測通過 | services/courses.js:3–17、features/courses.js:41–43；本機失敗保留輸入。P1 → P2 為網路層除錯紀錄 |
| W06 本人 F12 追蹤與 API Review | 缺項 | docs/learning-log.md:150–163 尚缺實際登入後請求及本人解釋 |
| W06 Google Cloud OAuth、W07 /api/root 清單、字典和卡片 | 教材練習 | 講義 2479–2600 的教務範例，不列作 Study Hub 已完成功能 |
| W08 表單、前端驗證與 XSS 防護 | 已實測通過 | index.html:70–78、auth-courses-unit.cjs:38–44 將 HTML 當文字、features/dashboard.js:64–77 轉義、task-planning-db.cjs 拒絕非法關聯。只涵蓋測試案例 |
| W08 姓名欄、逐欄訊息、FastAPI/Pydantic | 教材練習 | 講義 2775–2800。產品註冊只收 Email 和密碼 |
| W09 Email 登入、登出及狀態更新 | 已實測通過 | P4、P5 已驗證正式登入，P5 已驗證正式登出。features/auth.js:14–30、42–44、59–64；app.js:170–191 |
| W09 Google 按鈕、模擬 token、個資告知分析 | 教材練習 | 講義 2957–2967；正式隱私揭露待本人核對 |
| W10 Session 過期、切換帳號及登出 | 已實測通過 | navigation-browser.cjs:166 起、auth-courses-unit.cjs:60–84，僅替身 |
| W10 正式儲存與共用電腦登出 | 部分通過 | P5 已驗證登出及重整。關閉瀏覽器後再開與私人內容逐項檢查仍待驗證 |
| W10 三種儲存比較、FastAPI Cookie、跨子網域及 CSRF | 教材練習 | 講義 3267–3280，未將模擬 Cookie 作業當作正式認證證據 |

## 重跑方式和結果

下列為前輪本機結果，本輪 P4 使用獨立 Chrome 直接操作正式站。測試檔均在 tests/。Node 24.21.0，Playwright 1.65.2、Chromium headless shell 159 與 PGlite 0.6.1 在暫存目錄安裝，依 README 設定 NODE_PATH 和 PLAYWRIGHT_BROWSERS_PATH。環境缺少的 NSS、NSPR、ALSA 函式庫亦解壓到暫存目錄，以 LD_LIBRARY_PATH 指向其 usr/lib/x86_64-linux-gnu。未改專案套件或正式資料庫。

| 指令 | 結果 |
|---|---|
| `node --test --test-isolation=none tests/*-unit.cjs tests/local-todo-import.cjs` | 35/35，0 失敗、0 跳過，含 30 個 unit 和 5 個匯入案例 |
| `python3 -m http.server 7777 --bind 127.0.0.1` | 本機測試站，測後已停止 |
| `node tests/navigation-browser.cjs` | 6 組 PASS，模擬 Supabase |
| `node tests/local-features-browser.cjs` | 4 組 PASS，模擬 Supabase |
| `node tests/task-planning-db.cjs` | PGlite 1 組 PASS |
| `node tests/weekly-schedule-db.cjs` | PGlite 4 組 PASS |
| `node tests/cloud-study-timer-db.cjs` | PGlite 1 組 PASS |

以下各用 `node tests/<名稱>-browser.cjs`，隔離腳本共 9 支未執行。未提供可重建的隔離 Supabase 及測試站設定，不得以正式專案代替。部分腳本會建立帳號、修改資料或套用 migration。

- cloud-study-timer、weekly-schedule、study-heatmap、study-statistics、study-timeline 需要隔離 API，部分案例另需容器。
- daily-study-goal-upgrade、d-day、study-journal 需相應隔離資料庫版本，升級案例另需容器。
- line-course-import 另需隔離伺服器金鑰，測試以替身模擬 LINE。

## 後續現場重現與補證順序

1. 使用一般瀏覽器開啟正式站，確認 SDK 載入。只在登入頁輸入專用展示帳號資料。記下登入結果、Console 錯誤類型及 API 狀態碼，不保留密碼、授權標頭、完整 HAR 或 token。
2. 用當次時間作唯一前綴，新增一門假課程，重新整理後讀回。新增該課程的假待辦，計畫日和截止日選不同日。查詢、改名並移動計畫日，核對舊日消失、兩個新日期顯示正確。最後只軟刪本次假待辦並重整確認。
3. 確認沒有既有進行中計時才啟動自由計時。完成保存，記下秒數，整頁重整後核對歷史只有一筆。登入及登出前後只核對儲存類別與清理結果。
4. 依編號記錄時間、預期、實際與去識別截圖。正式雙帳號隔離另需授權的第二展示帳號與測試資料。補寫 W05、W06 本人紀錄。
