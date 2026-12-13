const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { chromium } = require('playwright');
const { STUDYHUB_TEST_URL: site, STUDYHUB_TEST_SUPABASE_URL: api, STUDYHUB_TEST_SUPABASE_KEY: key } = process.env;

async function request(path, token = key, method = 'GET', body) {
  const response = await fetch(api + path, {
    method, headers: { apikey: key, Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json', Prefer: 'return=representation', Connection: 'close' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: response.status, body: await response.json() };
}

async function signup() {
  const credentials = { email: 'dday-' + randomUUID() + '@example.com', password: 'Aa1!' + randomUUID() };
  const { status, body } = await request('/auth/v1/signup', key, 'POST', credentials);
  assert.ok(body.access_token, 'Isolated signup failed with status ' + status);
  return { credentials, id: body.user.id, token: body.access_token };
}

function verifyUpgrade(owner, course, date) {
  const container = process.env.STUDYHUB_TEST_DB_CONTAINER;
  assert.ok(container, 'Provide the isolated pre-009 database container.');
  function sql(input) {
    return execFileSync('docker', ['exec', '-i', container, 'psql', '-XAt', '-U', 'postgres',
      '-v', 'ON_ERROR_STOP=1', '-v', 'owner=' + owner, '-v', 'course=' + course, '-v', 'date=' + date],
    { input, encoding: 'utf8' }).trim();
  }
  assert.equal(sql("select to_regclass('public.daily_study_goals') is not null and to_regclass('public.d_day_countdowns') is null;"), 't');
  sql(String.raw`
    insert into public.todos(user_id,course_id,title,planned_date,planned_time,due_date,completed)
    values (:'owner',:'course','升級驗收作業',:'date','09:17',:'date',true) returning id as todo \gset
    insert into public.study_sessions(id,user_id,course_id,todo_id,course_name,todo_title,mode,started_at,ended_at,active_ms)
    values (gen_random_uuid(),:'owner',:'course',:'todo','資料結構','升級驗收作業','free',
            (:'date' || 'T09:00:00+08:00')::timestamptz,
            (:'date' || 'T09:15:00+08:00')::timestamptz,900000);
    insert into public.daily_study_goals(user_id,goal_date,target_minutes) values (:'owner',:'date',45);
  `);
  const tables = ['courses', 'todos', 'study_sessions', 'daily_study_goals'];
  const snapshot = () => tables.map(table => JSON.parse(sql(
    "select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)), '[]') from public." +
    table + " t where user_id = :'owner';"
  )));
  const before = snapshot();
  assert.deepEqual(before.map(rows => rows.length), [1, 1, 1, 1]);
  sql(readFileSync('supabase/migrations/009_d_day_countdowns.sql', 'utf8'));
  assert.deepEqual(snapshot(), before);
  console.log('PASS: isolated 008 → 009 preserves full course, todo, study-session and daily-goal rows');
}

async function main() {
  assert.ok(site && api && key, 'Provide site and isolated 009 Supabase settings.');
  const [a, b] = await Promise.all([signup(), signup()]);
  async function createCourse(account, name) {
    const result = await request('/rest/v1/courses', account.token, 'POST', { user_id: account.id, name });
    assert.equal(result.status, 201);
    return result.body[0].id;
  }
  const [courseA, courseB] = await Promise.all([createCourse(a, '資料結構'), createCourse(b, '其他帳號科目')]);
  const { taipeiStudyDay } = await import('../utils/study-dates.js');
  const today = taipeiStudyDay(Date.now());
  const midnight = Date.parse(today.start);
  const yesterday = taipeiStudyDay(midnight - 1).date;
  const path = '/rest/v1/d_day_countdowns';
  if (process.env.STUDYHUB_TEST_UPGRADE_009 === '1') {
    verifyUpgrade(a.id, courseA, yesterday);
    let ready = await request(path, a.token);
    for (let attempt = 0; ready.body.code === 'PGRST205' && attempt < 10; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 200));
      ready = await request(path, a.token);
    }
    assert.deepEqual(ready, { status: 200, body: [] });
  }
  assert.equal((await request(path, a.token, 'POST', {
    user_id: a.id, title: '錯誤關聯', target_date: today.date, course_id: courseB
  })).body.code, '23503');

  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('https://cdn.tailwindcss.com/**', route => route.abort());
    await page.route('**/config/supabase.js', route => route.fulfill({
      contentType: 'application/javascript',
      body: 'export const createSupabaseClient = sdk => sdk.createClient(' + JSON.stringify(api) + ',' + JSON.stringify(key) + ');'
    }));
    await page.clock.setFixedTime(new Date(midnight - 1000));
    await page.goto(site);
    const button = name => page.getByRole('button', { name, exact: true });
    const list = page.locator('#d-day-list');
    const title = page.locator('#d-day-title');
    const target = page.locator('#d-day-date');
    const select = page.locator('#d-day-course');
    async function login(account) {
      await page.locator('#auth-email').fill(account.credentials.email);
      await page.locator('#auth-password').fill(account.credentials.password);
      await page.locator('#auth-form button[value=login]').click();
      await page.locator('#account-panel').waitFor();
    }
    async function logout() {
      await page.locator('#account-toggle').click();
      await page.locator('#logout-button').click();
      await page.locator('#auth-panel').waitFor();
      assert.equal(await list.locator('li').count(), 0);
    }
    await login(a);
    await button('新增倒數').click();
    assert.equal(await title.getAttribute('required'), '');
    assert.equal(await target.getAttribute('required'), '');
    await title.fill('期末考');
    await target.fill(today.date);
    await select.selectOption(courseA);
    await button('儲存倒數').click();
    await list.getByText(/資料結構 · 還有 1 天/).waitFor();
    await page.clock.setFixedTime(new Date(midnight + 1000));
    await list.getByText(/資料結構 · 今天/).waitFor();
    const saved = (await request(path, a.token)).body;
    assert.equal(saved.length, 1);
    assert.equal(saved[0].course_id, courseA);
    const row = path + '?id=eq.' + saved[0].id;
    assert.deepEqual(await request(row, b.token), { status: 200, body: [] });
    assert.deepEqual(await request(row, b.token, 'PATCH', { title: '越權修改' }), { status: 200, body: [] });
    assert.deepEqual(await request(row, b.token, 'DELETE'), { status: 200, body: [] });
    assert.equal((await request(path, b.token, 'POST', {
      user_id: a.id, title: '越權新增', target_date: today.date
    })).status, 403);
    assert.equal((await request(row, a.token, 'PATCH', { course_id: courseB })).body.code, '23503');

    const archived = await request('/rest/v1/courses?id=eq.' + courseA, a.token, 'PATCH', {
      deleted_at: new Date().toISOString()
    });
    assert.equal(archived.status, 200);
    await page.reload();
    await list.getByText(/資料結構 · 今天/).waitFor();
    await button('新增倒數').click();
    assert.equal(await select.locator('option[value="' + courseA + '"]').count(), 0);
    await button('取消').click();
    await button('編輯 期末考').click();
    assert.equal(await select.inputValue(), courseA);
    assert.match(await select.locator('option:checked').textContent(), /已封存/);
    await title.fill('期末考改期');
    await target.fill(yesterday);
    await button('儲存倒數').click();
    await list.getByText(/資料結構 · 已過 1 天/).waitFor();
    await page.reload();
    await list.getByText('期末考改期', { exact: true }).waitFor();

    await logout();
    await login(b);
    await page.getByText('尚未設定倒數。', { exact: true }).waitFor();
    await button('新增倒數').click();
    await title.fill('不選科目');
    await target.fill(today.date);
    await button('儲存倒數').click();
    await list.getByText('不選科目', { exact: true }).waitFor();
    assert.equal((await request(path, b.token)).body[0].course_id, null);
    await logout();
    await login(a);
    await list.getByText('期末考改期', { exact: true }).waitFor();
    assert.equal(await list.getByText('不選科目', { exact: true }).count(), 0);
    page.once('dialog', dialog => dialog.dismiss());
    await button('移除 期末考改期').click();
    assert.equal(await list.locator('li').count(), 1);
    page.once('dialog', dialog => dialog.accept());
    await button('移除 期末考改期').click();
    await page.getByText('尚未設定倒數。', { exact: true }).waitFor();
    assert.deepEqual((await request(path, a.token)).body, []);
    assert.equal((await request(path, b.token)).body.length, 1);
    assert.deepEqual(errors, []);
    console.log('PASS: D-Day CRUD, reload, Taipei midnight, optional and archived courses, confirm removal and two-account RLS');
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
