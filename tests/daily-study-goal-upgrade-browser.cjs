const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { chromium } = require('playwright');

const {
  STUDYHUB_TEST_URL: pageUrl, STUDYHUB_TEST_SUPABASE_URL: apiUrl,
  STUDYHUB_TEST_SUPABASE_KEY: key, STUDYHUB_TEST_DB_CONTAINER: container
} = process.env;
const goals = '/rest/v1/daily_study_goals';

async function api(path, token = key, method = 'GET', body) {
  const response = await fetch(apiUrl + path, {
    method,
    headers: {
      apikey: key, Authorization: 'Bearer ' + token,
      'Content-Type': 'application/json', Connection: 'close', Prefer: 'return=representation'
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  return { status: response.status, rows: await response.json() };
}

function sql(input, vars = {}) {
  return execFileSync('docker', ['exec', '-i', container, 'psql', '-XAt', '-U', 'postgres',
    '-v', 'ON_ERROR_STOP=1', ...Object.entries(vars).flatMap(([name, value]) => ['-v', name + '=' + value])],
  { input, encoding: 'utf8' }).trim();
}

async function main() {
  assert.ok(pageUrl && apiUrl && key && container, 'Provide the website and isolated pre-008 Supabase settings.');
  assert.equal(sql("select to_regclass('public.daily_study_goals') is null and to_regclass('public.study_sessions') is not null;"), 't');

  const accounts = await Promise.all(['a', 'b'].map(async label => {
    const credentials = { email: 'goal-' + label + '-' + randomUUID() + '@example.com', password: 'Aa1!' + randomUUID() };
    const result = await api('/auth/v1/signup', key, 'POST', credentials);
    assert.ok(result.rows.access_token, 'Isolated email signup must return a session');
    return { credentials, id: result.rows.user.id, token: result.rows.access_token };
  }));
  const [a, b] = accounts;
  const { taipeiStudyDay } = await import('../features/daily-study-goal.js');
  // Use the latest elapsed midnight so browser clock simulation cannot expire current Auth tokens.
  const next = taipeiStudyDay(Date.now());
  const midnight = Date.parse(next.start);
  const previous = taipeiStudyDay(midnight - 1000);
  sql(String.raw`
    insert into public.courses (user_id, name, classroom)
    values (:'owner', '資料結構', '101') returning id as course_id \gset
    insert into public.course_schedules
      (user_id, course_id, weekday, start_time, end_time, starts_on, ends_on)
    values (:'owner', :'course_id', 2, '09:00', '10:00', '2026-12-01', '2026-12-31')
    returning id as schedule_id \gset
    insert into public.course_schedule_exceptions (user_id, schedule_id, original_date, cancelled)
    values (:'owner', :'schedule_id', '2026-12-08', true);
    insert into public.todos (user_id, course_id, title, planned_date, due_date, completed)
    values (:'owner', :'course_id', 'AVL 作業', '2026-12-07', '2026-12-11', true)
    returning id as todo_id \gset
    insert into public.study_sessions (id, user_id, course_id, todo_id, mode, started_at, ended_at, active_ms)
    values (gen_random_uuid(), :'owner', :'course_id', :'todo_id', 'focus',
            :'boundary'::timestamptz - interval '21 minutes', :'boundary'::timestamptz - interval '1 minute', 1200000),
           (gen_random_uuid(), :'owner', :'course_id', :'todo_id', 'free',
            :'boundary'::timestamptz - interval '10 minutes', :'boundary', 600000);
  `, { owner: a.id, boundary: next.start });

  const tables = ['courses', 'course_schedules', 'course_schedule_exceptions', 'todos', 'study_sessions'];
  function snapshot() {
    return tables.map(table => JSON.parse(sql(
      'select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)), \'[]\') from public.' +
      table + ' t where user_id = :\'owner\';', { owner: a.id })));
  }
  const before = snapshot();
  assert.deepEqual(before.map(rows => rows.length), [1, 1, 1, 1, 2]);
  sql(readFileSync('supabase/migrations/008_daily_study_goals.sql', 'utf8'));
  assert.deepEqual(snapshot(), before);
  console.log('PASS: 007 → 008 preserved full row snapshots across all five existing tables');

  const own = (date, target) => ({ user_id: a.id, goal_date: date, target_minutes: target });
  for (const [date, minutes] of [[previous.date, 30], [next.date, 20]]) {
    assert.equal((await api(goals, a.token, 'POST', own(date, minutes))).status, 201);
  }
  const bGoal = { user_id: b.id, goal_date: next.date, target_minutes: 1 };
  assert.equal((await api(goals, b.token, 'POST', bGoal)).status, 201);
  const duplicate = await api(goals, a.token, 'POST', own(next.date, 31));
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.rows.code, '23505');
  const otherDate = taipeiStudyDay(midnight - 86400001).date;
  for (const invalid of [0, 1441, 1.5]) {
    assert.equal((await api(goals, a.token, 'POST', own(otherDate, invalid))).status, 400);
  }
  assert.equal((await api(goals, a.token, 'POST', own(otherDate, 1440))).status, 201);
  const bRead = await api(goals, b.token);
  assert.equal(bRead.status, 200);
  assert.deepEqual(bRead.rows, [bGoal]);
  assert.equal((await api(goals, b.token, 'POST', own(otherDate, 10))).status, 403);
  const foreign = goals + '?user_id=eq.' + a.id;
  assert.deepEqual(await api(foreign, b.token, 'PATCH', { target_minutes: 10 }), { status: 200, rows: [] });
  assert.equal((await api(goals + '?user_id=eq.' + b.id, b.token, 'PATCH', { user_id: a.id })).status, 403);
  console.log('PASS: Data API primary key, integer bounds, and two-account RLS');

  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  try {
    const page = await browser.newPage();
    await page.route('**/config/supabase.js', route => route.fulfill({
      contentType: 'application/javascript',
      body: 'export const createSupabaseClient = sdk => sdk.createClient(' +
        JSON.stringify(apiUrl) + ',' + JSON.stringify(key) + ');'
    }));
    await page.clock.setFixedTime(new Date(midnight - 1000));
    await page.goto(pageUrl);
    await page.locator('#auth-email').fill(a.credentials.email);
    await page.locator('#auth-password').fill(a.credentials.password);
    await page.locator('#auth-form button[value=login]').click();
    const progress = page.locator('#daily-goal-progress');
    const shownDate = page.locator('#daily-goal-date');
    await progress.getByText('20 / 30 分鐘', { exact: true }).waitFor();
    assert.match(await shownDate.textContent(), new RegExp(previous.date));

    let release;
    const gate = new Promise(resolve => { release = resolve; });
    let reportStored;
    const storedStatus = new Promise(resolve => { reportStored = resolve; });
    const pattern = '**/rest/v1/daily_study_goals?*';
    const intercept = async route => {
      if (route.request().method() !== 'POST') return route.continue();
      const stored = await route.fetch();
      reportStored(stored.status());
      await gate;
      await route.fulfill({ response: stored });
    };
    await page.route(pattern, intercept);
    const saving = page.waitForRequest(request => request.method() === 'POST' && request.url().includes(goals));
    await page.getByRole('button', { name: '修改今日目標', exact: true }).click();
    await page.locator('#daily-goal-minutes').fill('45');
    const received = page.waitForResponse(response => response.request().method() === 'POST' && response.url().includes(goals));
    await page.getByRole('button', { name: '儲存今日目標', exact: true }).click();
    try {
      assert.deepEqual((await saving).postDataJSON(), own(previous.date, 45));
      assert.equal(await storedStatus, 200);
      await page.clock.setFixedTime(new Date(midnight + 1000));
      await progress.getByText('10 / 20 分鐘', { exact: true }).waitFor();
      assert.match(await shownDate.textContent(), new RegExp(next.date));
    } finally {
      release();
    }
    assert.equal((await received).status(), 200);
    await page.unroute(pattern, intercept);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    assert.equal(await progress.textContent(), '10 / 20 分鐘');
    assert.equal(await page.locator('#daily-goal-status').textContent(), '');

    const readTargets = async account =>
      (await api(goals + '?order=goal_date.asc', account.token)).rows;
    assert.deepEqual(await readTargets(a), [own(otherDate, 1440), own(previous.date, 45), own(next.date, 20)]);
    assert.deepEqual(await readTargets(b), [bGoal]);
    await page.getByRole('button', { name: '修改今日目標', exact: true }).click();
    await page.locator('#daily-goal-minutes').fill('10');
    await page.getByRole('button', { name: '儲存今日目標', exact: true }).click();
    await progress.getByText('10 / 10 分鐘', { exact: true }).waitFor();
    assert.equal(await page.locator('#daily-goal-state').textContent(), '已達標');
    assert.deepEqual(await readTargets(a), [own(otherDate, 1440), own(previous.date, 45), own(next.date, 10)]);
    assert.deepEqual(await readTargets(b), [bGoal]);
    console.log('PASS: open Chromium dashboard rolls from 20/30 to 10/20 over Taipei midnight; late save leaves today intact; own-day edit reaches 10/10');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
