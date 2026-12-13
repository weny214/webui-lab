const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { chromium } = require('playwright');
const { STUDYHUB_TEST_URL: site, STUDYHUB_TEST_SUPABASE_URL: api,
  STUDYHUB_TEST_SUPABASE_KEY: key, STUDYHUB_TEST_DB_CONTAINER: db } = process.env;

async function request(path, token = key, method = 'GET', body) {
  const response = await fetch(api + path, {
    method, headers: { apikey: key, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json',
      Prefer: 'return=representation', Connection: 'close' },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: response.status, body: await response.json() };
}

async function signup() {
  const credentials = { email: 'journal-' + randomUUID() + '@example.com', password: 'Aa1!' + randomUUID() };
  const result = await request('/auth/v1/signup', key, 'POST', credentials);
  assert.ok(result.body.access_token, 'Isolated signup failed with status ' + result.status);
  return { credentials, id: result.body.user.id, token: result.body.access_token };
}

function verifyUpgrade(owner) {
  function sql(input) {
    return execFileSync('docker', ['exec', '-i', db, 'psql', '-XAt', '-U', 'postgres',
      '-v', 'ON_ERROR_STOP=1', '-v', 'owner=' + owner], { input, encoding: 'utf8' }).trim();
  }
  assert.equal(sql("select to_regclass('public.d_day_countdowns') is not null and to_regclass('public.study_journal') is null;"), 't');
  sql(String.raw`
    insert into public.courses(user_id,name,classroom)
    values (:'owner','升級驗收科目','B302') returning id as course \gset
    insert into public.todos (user_id,title,course_id,planned_date,planned_time,due_date,completed)
    values (:'owner','升級驗收待辦',:'course','2000-01-01','09:00','2000-01-02',true) returning id as todo \gset
    insert into public.study_sessions (id,user_id,course_id,todo_id,mode,started_at,ended_at,active_ms)
    values (gen_random_uuid(),:'owner',:'course',:'todo','free',
      '2000-01-01T09:00:00+08:00','2000-01-01T09:15:00+08:00',900000);
    insert into public.daily_study_goals (user_id,goal_date,target_minutes)
    values (:'owner','2000-01-01',45);
    insert into public.d_day_countdowns (user_id,title,target_date,course_id)
    values (:'owner','升級驗收倒數','2000-01-02',:'course');
  `);
  const tables = ['courses', 'todos', 'study_sessions', 'daily_study_goals', 'd_day_countdowns'];
  const snapshot = () => tables.map(table => JSON.parse(sql(
    "select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)), '[]') from public." +
    table + " t where user_id = :'owner';"
  )));
  const before = snapshot();
  assert.deepEqual(before.map(rows => rows.length), [1, 1, 1, 1, 1]);
  sql(readFileSync('supabase/migrations/010_study_journal.sql', 'utf8'));
  assert.deepEqual(snapshot(), before);
  console.log('PASS: isolated 009 → 010 preserves full course, todo, study session, daily goal and D-Day rows');
}

async function main() {
  assert.ok(site && api && key && db, 'Provide the website and isolated Supabase settings.');
  const [a, b] = await Promise.all([signup(), signup()]);
  const { taipeiStudyDay } = await import('../utils/study-dates.js');
  const today = taipeiStudyDay(Date.now());
  const yesterday = taipeiStudyDay(Date.parse(today.start) - 1).date;
  const path = '/rest/v1/study_journal';
  if (process.env.STUDYHUB_TEST_UPGRADE_010 === '1') {
    verifyUpgrade(a.id);
    let ready = await request(path, a.token);
    for (let attempt = 0; ready.body.code === 'PGRST205' && attempt < 10; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 200));
      ready = await request(path, a.token);
    }
    assert.deepEqual(ready, { status: 200, body: [] });
  }
  const own = (id, date, content) => ({ user_id: id, entry_date: date, content });
  const original = '純文字 <strong>第一行</strong>\n\n第二段';
  const edited = original + '\n追加一行';
  assert.equal((await request(path, a.token, 'POST', own(a.id, yesterday, '昨天的日記'))).status, 201);

  execFileSync('docker', ['exec', '-i', db, 'psql', '-X', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1',
    '-v', 'owner=' + a.id, '-v', 'start=' + today.start, '-v', 'end=' + today.end], {
    stdio: ['pipe', 'ignore', 'pipe'], input: `
      insert into public.study_sessions (id,user_id,mode,started_at,ended_at,active_ms,discarded)
      values (gen_random_uuid(),:'owner','free',:'start'::timestamptz - interval '3 minutes',:'start',120000,false),
             (gen_random_uuid(),:'owner','focus',:'start'::timestamptz - interval '2 minutes',:'start'::timestamptz - interval '1 millisecond',45000,false),
             (gen_random_uuid(),:'owner','free',:'start',:'start'::timestamptz + interval '1 second',1000,false),
             (gen_random_uuid(),:'owner','free',:'start',:'end',1000,false),
             (gen_random_uuid(),:'owner','free',:'start',:'start'::timestamptz + interval '1 second',1000,true),
             (gen_random_uuid(),:'owner','break',:'start',:'start'::timestamptz + interval '1 second',0,false),
             (gen_random_uuid(),:'owner','free',:'start',null,60000,false);
    `
  });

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
    let failWrite = true;
    let holdRead;
    let holdWrite;
    await page.route('**/rest/v1/study_journal?*', async route => {
      const method = route.request().method();
      const url = new URL(route.request().url());
      if (method === 'POST' && failWrite) {
        failWrite = false;
        return route.abort();
      }
      if (method === 'POST' && holdWrite) {
        const gate = holdWrite;
        holdWrite = null;
        const stored = await route.fetch();
        gate.arrive(stored.status());
        await gate.wait;
        return route.fulfill({ response: stored });
      }
      if (method === 'GET' && holdRead && url.searchParams.get('entry_date') === 'eq.' + yesterday) {
        const gate = holdRead;
        holdRead = null;
        const response = await route.fetch();
        gate.arrive(response.status());
        await gate.wait;
        try { await route.fulfill({ response }); } catch (error) {
          if (!/aborted|interception|handled/i.test(error.message)) throw error;
        }
        return;
      }
      return route.continue();
    });

    const content = page.locator('#journal-content');
    const date = page.locator('#journal-date');
    const status = page.locator('#journal-status');
    const focus = page.locator('#journal-focus');
    const save = page.locator('#journal-save');
    const remove = page.locator('#journal-delete');
    function makeGate() {
      let release;
      let arrive;
      const arrived = new Promise(resolve => { arrive = resolve; });
      const wait = new Promise(resolve => { release = resolve; });
      return { arrive, arrived, wait, release };
    }
    async function pick(value) {
      await date.fill(value);
      await date.dispatchEvent('change');
    }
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
      assert.equal(await content.inputValue(), '');
    }

    await page.clock.setFixedTime(new Date(Date.parse(today.start) + 1000));
    await page.goto(site);
    await login(a);
    await status.getByText('這一天尚無日記。').waitFor();
    assert.equal(await date.inputValue(), today.date);
    await focus.getByText('有效專注 2 分 1 秒', { exact: true }).waitFor();
    await page.locator('#daily-goal-detail').getByText('今日有效專注 121 秒', { exact: true }).waitFor();
    const heatmapDay = page.locator('#heatmap-grid [data-date="' + today.date + '"]');
    await heatmapDay.click();
    assert.match(await page.locator('#heatmap-detail').textContent(), /有效專注 2 分 1 秒$/);
    await content.fill(original);
    await save.click();
    await status.getByText('無法儲存日記，請重試。').waitFor();
    assert.equal(await content.inputValue(), original);
    await save.click();
    await status.getByText('日記已儲存。').waitFor();
    await page.reload();
    await remove.and(page.locator(':enabled')).waitFor();
    assert.equal(await content.inputValue(), original);
    assert.equal(await request(path, a.token, 'POST', own(a.id, today.date, '重複')).then(r => r.status), 409);

    const lateRead = holdRead = makeGate();
    try {
      await pick(yesterday);
      assert.equal(await lateRead.arrived, 200);
      await pick(today.date);
      await remove.and(page.locator(':enabled')).waitFor();
      assert.equal(await content.inputValue(), original);
    } finally {
      lateRead.release();
    }
    const lateWrite = holdWrite = makeGate();
    try {
      await content.fill(edited);
      await save.click();
      assert.ok([200, 201, 204].includes(await lateWrite.arrived));
      await pick(yesterday);
      await focus.getByText('有效專注 0 分 45 秒', { exact: true }).waitFor();
      await remove.and(page.locator(':enabled')).waitFor();
    } finally {
      lateWrite.release();
    }
    assert.equal(await content.inputValue(), '昨天的日記');
    await pick(today.date);
    await remove.and(page.locator(':enabled')).waitFor();
    assert.equal(await content.inputValue(), edited);
    assert.equal((await request(path, a.token)).body.length, 2);

    const foreign = path + '?user_id=eq.' + a.id;
    for (const method of ['GET', 'PATCH', 'DELETE']) {
      assert.deepEqual(await request(foreign, b.token, method,
        method === 'PATCH' ? { content: '越權修改' } : undefined), { status: 200, body: [] });
    }
    assert.equal((await request(path, b.token, 'POST', own(a.id, today.date, '越權新增'))).status, 403);
    const otherAccountRead = holdRead = makeGate();
    try {
      await pick(yesterday);
      assert.equal(await otherAccountRead.arrived, 200);
      await logout();
      await login(b);
      await status.getByText('這一天尚無日記。').waitFor();
      await focus.getByText('有效專注 0 分 0 秒', { exact: true }).waitFor();
    } finally {
      otherAccountRead.release();
    }
    assert.equal(await content.inputValue(), '');
    await content.fill('B 帳號的同日日記');
    await save.click();
    await status.getByText('日記已儲存。').waitFor();
    await logout();
    await login(a);
    await remove.and(page.locator(':enabled')).waitFor();
    assert.equal(await content.inputValue(), edited);
    page.once('dialog', dialog => dialog.dismiss());
    await remove.click();
    assert.equal(await content.inputValue(), edited);
    page.once('dialog', dialog => dialog.accept());
    await remove.click();
    await status.getByText('日記已刪除。').waitFor();
    assert.deepEqual((await request(path, a.token)).body, [own(a.id, yesterday, '昨天的日記')]);
    assert.deepEqual((await request(path, b.token)).body, [own(b.id, today.date, 'B 帳號的同日日記')]);
    assert.deepEqual(errors, []);
    console.log('PASS: journal CRUD, exact plain text and newlines, failed save retry, stale reads and writes, Taipei focus parity, date uniqueness and two-account isolation');
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
