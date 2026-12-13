const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { chromium } = require('playwright');
const { STUDYHUB_TEST_URL: site, STUDYHUB_TEST_SUPABASE_URL: api,
  STUDYHUB_TEST_SUPABASE_KEY: key, STUDYHUB_TEST_DB_CONTAINER: db } = process.env;

async function signup() {
  const credentials = { email: 'timeline-' + randomUUID() + '@example.com', password: 'Aa1!' + randomUUID() };
  const response = await fetch(api + '/auth/v1/signup', {
    method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json', Connection: 'close' },
    body: JSON.stringify(credentials)
  });
  const session = await response.json();
  assert.ok(response.ok && session.access_token);
  return { credentials, id: session.user.id };
}

async function main() {
  assert.ok(site && api && key && db, 'Provide the site and isolated Supabase settings.');
  const [a, b] = await Promise.all([signup(), signup()]);
  execFileSync('docker', ['exec', '-i', db, 'psql', '-X', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1',
    '-v', 'owner=' + a.id], { stdio: ['pipe', 'ignore', 'pipe'], input: String.raw`
      insert into public.courses(user_id,name) values (:'owner','資料結構') returning id as course \gset
      insert into public.course_schedules(user_id,course_id,weekday,start_time,end_time,starts_on,ends_on)
      values (:'owner', :'course', 1, '09:05', '10:15', '2026-10-01', '2026-10-31') returning id as schedule \gset
      insert into public.course_schedule_exceptions(user_id,schedule_id,original_date,cancelled,moved_date,start_time,end_time,classroom)
      values (:'owner', :'schedule', '2026-10-05', false, '2026-10-13', '10:07', '11:17', 'B302'),
             (:'owner', :'schedule', '2026-10-19', true, null, null, null, null);
      insert into public.todos(user_id,title,planned_date,planned_time,estimated_minutes,due_date,due_time)
      values (:'owner','預估作業','2026-10-12','09:17:23',25,'2026-10-13','12:34'),
             (:'owner','標記作業','2026-10-12','09:27',null,null,null),
             (:'owner','未定時間','2026-10-12',null,null,null,null);
      insert into public.study_sessions(id,user_id,mode,todo_title,started_at,ended_at,active_ms,discarded)
      values (gen_random_uuid(),:'owner','free','跨日專注','2026-10-12 23:47:13+08','2026-10-13 00:26:53+08',900000,false),
             (gen_random_uuid(),:'owner','focus','含暫停專注','2026-10-12 09:03:14+08','2026-10-12 09:33:24+08',720000,false),
             (gen_random_uuid(),:'owner','free','捨棄專注','2026-10-12 11:00+08','2026-10-12 11:20+08',600000,true),
             (gen_random_uuid(),:'owner','break','休息紀錄','2026-10-12 11:30+08','2026-10-12 11:40+08',0,false),
             (gen_random_uuid(),:'owner','free','進行中專注','2026-10-12 12:00+08',null,60000,false);
  ` });
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, hasTouch: true });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('https://cdn.tailwindcss.com/**', route => route.abort());
    await page.route('**/config/supabase.js', route => route.fulfill({
      contentType: 'application/javascript',
      body: 'export const createSupabaseClient = sdk => sdk.createClient(' + JSON.stringify(api) + ',' + JSON.stringify(key) + ');'
    }));
    let failTimeline = true;
    await page.route('**/rest/v1/study_sessions?*', route => {
      const query = new URL(route.request().url()).searchParams;
      if (failTimeline && query.has('started_at')) return route.abort();
      return route.continue();
    });
    await page.clock.setFixedTime(new Date('2026-10-12T09:00:00+08:00'));
    await page.goto(site);
    const button = name => page.getByRole('button', { name, exact: true });
    async function login(account) {
      await page.locator('#auth-email').fill(account.credentials.email);
      await page.locator('#auth-password').fill(account.credentials.password);
      await page.locator('#auth-form button[value=login]').click();
      await page.locator('#account-panel').waitFor();
    }
    async function dayView() {
      await page.locator('#nav-calendar').click();
      await page.locator('#view-btn-day').click();
    }
    const calendar = page.locator('#calendar-view-container');
    const entries = calendar.locator('.study-timeline-entry');
    const entry = name => entries.filter({ hasText: name });
    const detail = calendar.locator('.study-timeline-detail');
    const next = page.locator('#calendar-next');
    const prev = page.locator('#calendar-prev');

    await login(a);
    await dayView();
    await button('重試讀取學習計時').waitFor();
    failTimeline = false;
    await button('重試讀取學習計時').click();
    await entry('含暫停專注').waitFor();
    assert.equal(await entries.count(), 5);
    assert.match(await entry('資料結構').getAttribute('aria-label'), /09:05–10:15/);
    assert.match(await entry('預估作業').getAttribute('aria-label'), /09:17:23.*25 分鐘/);
    assert.ok(Math.abs(await entry('預估作業').evaluate(node => parseFloat(node.style.height)) - 25 / 1440 * 100) < .0001);
    assert.ok(await entry('標記作業').evaluate(node => node.classList.contains('study-timeline-marker')));
    assert.match(await calendar.innerText(), /未定時間/);
    assert.equal(await entry('未定時間').count(), 0);
    assert.doesNotMatch((await entries.allTextContents()).join(), /捨棄|休息|進行中/);
    await entry('含暫停專注').focus();
    assert.match(await detail.innerText(), /09:03:14.*09:33:24.*720 秒/);
    const geometry = node => [parseFloat(node.style.top), parseFloat(node.style.height)];
    const tail = await entry('跨日專注').evaluate(geometry);
    assert.ok(tail[0] > 99 && Math.abs(tail[0] + tail[1] - 100) < .001);
    await next.click();
    await entry('跨日專注').waitFor();
    const head = await entry('跨日專注').evaluate(geometry);
    assert.equal(head[0], 0);
    assert.ok(Math.abs(head[1] * 1440 / 100 - (26 + 53 / 60)) < .001);
    assert.match(await entry('跨日專注').getAttribute('aria-label'), /23:47:13.*00:26:53.*900 秒/);
    assert.match(await entry('資料結構').getAttribute('aria-label'), /10:07–11:17.*B302.*單次調整/);
    assert.equal(await entry('預估作業').count(), 0);
    assert.match(await calendar.innerText(), /截止 12:34 · 預估作業/);
    await page.setViewportSize({ width: 320, height: 780 });
    await calendar.getByLabel('跳到時段').selectOption('10');
    await entry('資料結構').tap();
    assert.match(await detail.innerText(), /B302/);
    assert.ok(await calendar.locator('.study-timeline-scroll').evaluate(node => node.getBoundingClientRect().right <= innerWidth));
    await page.setViewportSize({ width: 1280, height: 900 });
    for (let i = 0; i < 6; i++) await next.click();
    await calendar.getByText('已停課', { exact: true }).waitFor();
    assert.equal(await entry('資料結構').count(), 0);
    for (let i = 0; i < 14; i++) await prev.click();
    assert.equal(await entry('資料結構').count(), 0);
    await page.locator('#account-toggle').click();
    await page.locator('#logout-button').click();
    await page.locator('#auth-panel').waitFor();
    assert.equal(await entries.count(), 0);
    await login(b);
    await dayView();
    await calendar.getByText('當日沒有時間軸項目。', { exact: true }).waitFor();
    assert.equal(await entries.count(), 0);
    assert.doesNotMatch(await calendar.innerText(), /資料結構|作業|專注/);
    for (const [width, date, title] of [[1280, '2026-10-13', '桌面行程'], [320, '2026-10-14', '手機行程']]) {
      await page.setViewportSize({ width, height: 900 });
      await next.click();
      const add = button('新增行程');
      const modal = page.locator('#event-modal');
      const dateField = page.locator('#modal-event-date');
      const titleField = page.locator('#modal-event-title');
      await add.click();
      await modal.waitFor();
      assert.equal(await dateField.inputValue(), date);
      await titleField.fill('取消的行程');
      await page.locator('#event-form [data-close-event]').click();
      await modal.waitFor({ state: 'hidden' });
      assert.equal(await entry('取消的行程').count(), 0);
      await add.click();
      assert.equal(await dateField.inputValue(), date);
      assert.equal(await titleField.inputValue(), '');
      await titleField.fill(title);
      await page.locator('#modal-event-time').fill('09:17');
      await page.locator('#modal-event-type').selectOption('task');
      await page.locator('#event-submit').click();
      await modal.waitFor({ state: 'hidden' });
      await entry(title).waitFor();
      assert.match(await entry(title).getAttribute('aria-label'), /計畫 09:17/);
    }
    assert.deepEqual(errors, []);
    console.log('PASS: isolated timeline retry, fixed/moved/cancelled lessons, planned and due-only tasks, exact time and pauses, both midnight slices, mobile tap, keyboard focus and account isolation');
    console.log('PASS: add-event opens, prefills the selected date, cancels, reopens and saves visible items at 1280px and 320px');
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
