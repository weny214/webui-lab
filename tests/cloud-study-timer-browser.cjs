const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { chromium } = require('playwright');

const { STUDYHUB_TEST_URL: pageUrl, STUDYHUB_TEST_SUPABASE_URL: supabaseUrl,
  STUDYHUB_TEST_SUPABASE_KEY: key } = process.env;

async function main() {
  assert.ok(pageUrl && supabaseUrl && key, 'Provide the test page URL and isolated Supabase URL/key.');
  const suffix = randomUUID();
  const credentials = [
    { email: 'timer-a-' + suffix + '@example.com', password: 'Aa1!' + randomUUID() },
    { email: 'timer-b-' + suffix + '@example.com', password: 'Aa1!' + randomUUID() }
  ];
  async function api(path, token, body, method = 'POST') {
    const response = await fetch(supabaseUrl + path, {
      method, headers: {
        apikey: key, Authorization: 'Bearer ' + (token || key),
        'Content-Type': 'application/json', Prefer: 'return=representation'
      },
      body: body && JSON.stringify(body)
    });
    return { status: response.status, body: await response.json() };
  }
  const [a, b] = await Promise.all(credentials.map(async values => {
    const result = await api('/auth/v1/signup', null, values);
    assert.ok(result.body.access_token, JSON.stringify({ status: result.status, message: result.body.msg }));
    return result.body;
  }));
  const authA = a.access_token;
  const authB = b.access_token;
  const course = await api('/rest/v1/courses', authA, { user_id: a.user.id, name: '資料結構' });
  assert.equal(course.status, 201);
  const courseId = course.body[0].id;
  const task = await api('/rest/v1/todos', authA, {
    user_id: a.user.id, title: 'AVL 作業', course_id: courseId,
    planned_date: '2026-12-10', due_date: '2026-12-11'
  });
  assert.equal(task.status, 201);
  const taskId = task.body[0].id;
  const rpcPath = '/rest/v1/rpc/';
  const readRows = async token => {
    const result = await api('/rest/v1/study_sessions?order=started_at', token, undefined, 'GET');
    assert.equal(result.status, 200);
    return result.body;
  };
  function expectedTotal(rows) {
    const seconds = rows.filter(row => row.ended_at && !row.discarded && row.mode !== 'break')
      .reduce((sum, row) => sum + row.focused_seconds, 0);
    return Math.floor(seconds / 60) + ' 分 ' + (seconds % 60) + ' 秒';
  }

  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  try {
    const errors = [];
    async function context(instance = browser) {
      const result = await instance.newContext({ viewport: { width: 1440, height: 900 } });
      await result.route('**/config/supabase.js', route => route.fulfill({
        contentType: 'application/javascript',
        body: 'export const createSupabaseClient = sdk => sdk.createClient(' +
          JSON.stringify(supabaseUrl) + ',' + JSON.stringify(key) + ');'
      }));
      return result;
    }
    async function open(context, configure) {
      const page = await context.newPage();
      page.on('pageerror', error => errors.push(error.message));
      page.on('dialog', dialog => dialog.accept());
      await configure?.(page);
      await page.goto(pageUrl);
      return page;
    }
    async function login(page, credentials) {
      await page.locator('#auth-email').fill(credentials.email);
      await page.locator('#auth-password').fill(credentials.password);
      await page.locator('#auth-form button[value=login]').click();
      await page.locator('#account-panel').waitFor();
    }
    const button = (page, name) => page.getByRole('button', { name, exact: true });
    async function timerPage(page) {
      await page.locator('#nav-pomodoro').click();
      await page.locator('#timer-display').waitFor();
    }
    async function expectDashboard(page, text, local) {
      await page.locator('#nav-dashboard').click();
      await page.locator('#stat-focus-time').getByText(text, { exact: true }).waitFor();
      assert.equal(await page.locator('#stat-focus-local').textContent(), local);
    }
    const contextA = await context();
    const first = await open(contextA);
    await login(first, credentials[0]);
    const localKey = 'studyhub_local_' + a.user.id;
    await first.evaluate(key => localStorage.setItem(key, JSON.stringify({ focusMinutesTotal: 42 })), localKey);
    await first.reload();
    await first.locator('#account-panel').waitFor();
    await expectDashboard(first, '0 分 0 秒', '42 分鐘');
    await timerPage(first);
    await first.locator('#timer-course').selectOption(courseId);
    await button(first, '開始專注').click();
    await button(first, '暫停').click();
    await button(first, '繼續').waitFor();
    const [focus] = await readRows(authA);
    assert.equal(focus.mode, 'focus');
    assert.equal(focus.course_id, courseId);
    assert.equal(focus.running_since, null);

    await first.reload();
    await first.locator('#account-panel').waitFor();
    await timerPage(first);
    await button(first, '繼續').waitFor();
    assert.equal(await first.locator('#timer-course').inputValue(), courseId);
    await button(first, '繼續').click();
    await button(first, '暫停').waitFor();
    await first.reload();
    await first.locator('#account-panel').waitFor();
    await timerPage(first);
    await button(first, '暫停').waitFor();
    await button(first, '結束並儲存').click();
    await first.locator('#timer-history li').first().waitFor();
    assert.equal((await readRows(authA))[0].running_since, null);
    assert.ok((await readRows(authA))[0].ended_at);

    await first.locator('#mode-break').click();
    await button(first, '開始休息').click();
    await button(first, '結束休息').click();
    await button(first, '開始休息').waitFor();
    assert.equal((await readRows(authA)).find(row => row.mode === 'break').focused_seconds, 0);
    assert.equal(await first.locator('#timer-history li').count(), 1);

    await first.locator('#nav-todos').click();
    await first.locator('#todo-' + taskId).getByRole('button', { name: '開始計時' }).click();
    await button(first, '暫停').waitFor();
    assert.match(await first.locator('#timer-task').innerText(), /AVL 作業/);
    assert.equal(await first.locator('#timer-course').inputValue(), courseId);
    const running = (await readRows(authA)).find(row => row.todo_id === taskId);
    assert.equal(running.mode, 'free');
    await button(first, '暫停').click();
    await button(first, '繼續').waitFor();
    const paused = (await readRows(authA)).find(row => row.id === running.id);
    assert.equal(paused.running_since, null);
    await first.waitForTimeout(1300);
    await button(first, '繼續').click();
    await button(first, '暫停').waitFor();
    const resumed = (await readRows(authA)).find(row => row.id === running.id);
    assert.equal(resumed.active_ms, paused.active_ms);

    const second = await open(contextA);
    await second.locator('#account-panel').waitFor();
    await timerPage(second);
    await button(second, '暫停').waitFor();
    await first.waitForTimeout(1100);
    let lost = false;
    await first.route('**/rpc/studyhub_change_timer', async route => {
      if (lost || route.request().postDataJSON()?.p_action !== 'finish') return route.continue();
      lost = true;
      const server = await route.fetch();
      assert.equal(server.status(), 200);
      await route.abort();
    });
    await Promise.all([button(first, '結束並儲存').click(), button(second, '結束並儲存').click()]);
    await first.locator('#timer-save-retry').waitFor();
    assert.equal(lost, true);
    await button(second, '開始自由計時').waitFor();
    const saved = (await readRows(authA)).filter(row => row.todo_id === taskId);
    assert.equal(saved.length, 1);
    assert.ok(saved[0].ended_at);
    assert.equal(saved[0].revision, resumed.revision + 1);
    assert.ok(saved[0].active_ms >= paused.active_ms);
    const expectedMs = paused.active_ms + Date.parse(saved[0].ended_at) - Date.parse(resumed.running_since);
    assert.ok(Math.abs(saved[0].active_ms - expectedMs) <= 2);
    await first.locator('#timer-save-retry').click();
    await first.locator('#timer-history li').filter({ hasText: 'AVL 作業' }).waitFor();
    assert.deepEqual((await readRows(authA)).filter(row => row.todo_id === taskId), saved);
    assert.equal(await first.locator('#timer-history li').filter({ hasText: 'AVL 作業' }).count(), 1);
    assert.equal(await first.locator('#timer-local-minutes').textContent(), '42 分鐘');
    const totalAfterRetry = expectedTotal(await readRows(authA));
    await first.locator('#stat-focus-time').getByText(totalAfterRetry, { exact: true }).waitFor({ state: 'attached' });
    await second.locator('#stat-focus-time').getByText(totalAfterRetry, { exact: true }).waitFor({ state: 'attached' });
    await expectDashboard(first, totalAfterRetry, '42 分鐘');
    await expectDashboard(second, totalAfterRetry, '42 分鐘');
    await first.reload();
    await first.locator('#account-panel').waitFor();
    await expectDashboard(first, totalAfterRetry, '42 分鐘');
    const { taipeiStudyDay } = await import('../features/daily-study-goal.js');
    const today = taipeiStudyDay(Date.now());
    function todaySeconds(rows) {
      return rows.filter(row => row.ended_at && !row.discarded && row.mode !== 'break' &&
        Date.parse(row.ended_at) >= Date.parse(today.start) && Date.parse(row.ended_at) < Date.parse(today.end))
        .reduce((sum, row) => sum + row.focused_seconds, 0);
    }
    await first.locator('#daily-goal-detail').getByText('今日有效專注 ' + todaySeconds(await readRows(authA)) + ' 秒', { exact: true }).waitFor();
    await button(first, '設定今日目標').click();
    await first.locator('#daily-goal-minutes').fill('90');
    await button(first, '儲存今日目標').click();
    await button(first, '修改今日目標').waitFor();
    await first.reload();
    await first.locator('#account-panel').waitFor();
    await button(first, '修改今日目標').waitFor();
    assert.match(await first.locator('#daily-goal-progress').textContent(), /\/ 90 分鐘/);
    const goalsPath = '/rest/v1/daily_study_goals';
    assert.deepEqual((await api(goalsPath, authB, undefined, 'GET')).body, []);
    assert.equal((await api(goalsPath, authB, {
      user_id: a.user.id, goal_date: today.date, target_minutes: 10
    })).status, 403);
    assert.deepEqual((await api(goalsPath + '?user_id=eq.' + a.user.id, authB, { target_minutes: 10 }, 'PATCH')).body, []);
    await Promise.all([timerPage(first), timerPage(second)]);
    const sameTask = await api('/rest/v1/todos?id=eq.' + taskId, authA, undefined, 'GET');
    assert.deepEqual(sameTask.body[0], task.body[0]);

    const secondAccount = await open(await context());
    await login(secondAccount, credentials[1]);
    await timerPage(secondAccount);
    await button(secondAccount, '開始專注').waitFor();
    assert.deepEqual(await readRows(authB), []);
    for (const fields of [{ p_course_id: courseId, p_todo_id: null }, { p_course_id: null, p_todo_id: taskId }]) {
      const forbidden = await api(rpcPath + 'studyhub_start_timer', authB, {
        p_id: randomUUID(), p_mode: 'free', ...fields
      });
      assert.equal(forbidden.body.code, '23514');
    }
    assert.equal((await api(rpcPath + 'studyhub_change_timer', authB, {
      p_id: running.id, p_revision: resumed.revision, p_action: 'discard'
    })).body.active, null);
    assert.deepEqual((await readRows(authA)).filter(row => row.todo_id === taskId), saved);
    async function reloadTimer(page) {
      await page.reload();
      await page.locator('#account-panel').waitFor();
      await timerPage(page);
    }

    // Synchronize sends from two Chromium pages so neither can react to the other first.
    const simultaneous = [];
    let releaseStarts;
    const startsReady = new Promise(resolve => { releaseStarts = resolve; });
    const startPattern = '**/rpc/studyhub_start_timer';
    const alignStarts = async route => {
      simultaneous.push(route.request().postDataJSON());
      if (simultaneous.length === 2) releaseStarts();
      await startsReady;
      await route.continue();
    };
    for (const page of [first, second]) {
      await page.locator('#mode-focus').click();
      await page.route(startPattern, alignStarts);
    }
    await Promise.all([button(first, '開始專注').click(), button(second, '開始專注').click()]);
    await Promise.all([button(first, '暫停').waitFor(), button(second, '暫停').waitFor()]);
    await Promise.all([first.unroute(startPattern, alignStarts), second.unroute(startPattern, alignStarts)]);
    assert.equal(new Set(simultaneous.map(request => request.p_id)).size, 2);
    let openRows = (await readRows(authA)).filter(row => !row.ended_at);
    assert.equal(openRows.length, 1);
    const shared = openRows[0];
    const ignoredStart = simultaneous.find(request => request.p_id !== shared.id);
    await Promise.all([reloadTimer(first), reloadTimer(second)]);
    await Promise.all([button(first, '暫停').waitFor(), button(second, '暫停').waitFor()]);

    const secondChanges = [];
    await second.route('**/rpc/studyhub_change_timer', route => {
      secondChanges.push(route.request().postDataJSON());
      return route.continue();
    });
    // Keep the second page stale while the first has already changed the revision.
    const readPattern = '**/rpc/studyhub_read_timer';
    await second.route(readPattern, route => route.abort());
    await button(first, '暫停').click();
    await button(first, '繼續').waitFor();
    const latestPause = (await readRows(authA)).find(row => row.id === shared.id);
    assert.equal(latestPause.revision, shared.revision + 1);
    await button(second, '結束並儲存').click();
    await button(second, '繼續').waitFor();
    assert.deepEqual(secondChanges.at(-1), { p_id: shared.id, p_revision: shared.revision, p_action: 'finish' });
    assert.deepEqual((await readRows(authA)).find(row => row.id === shared.id), latestPause);

    await button(first, '結束並儲存').click();
    await button(first, '開始專注').waitFor();
    const latestFinish = (await readRows(authA)).find(row => row.id === shared.id);
    await button(second, '繼續').click();
    await button(second, '開始專注').waitFor();
    assert.deepEqual(secondChanges.at(-1), { p_id: shared.id, p_revision: latestPause.revision, p_action: 'resume' });
    assert.deepEqual((await readRows(authA)).find(row => row.id === shared.id), latestFinish);
    await second.unroute(readPattern);
    console.log('PASS: simultaneous start returns one shared session; stale finish/resume cannot overwrite pause/finish');

    if (process.env.STUDYHUB_TEST_DB_CONTAINER) {
      const container = process.env.STUDYHUB_TEST_DB_CONTAINER;
      const ownerId = a.user.id;
      function setDeadline(id, seconds) {
        execFileSync('docker', ['exec', '-i', container, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1',
          '-v', 'fixture_owner=' + ownerId, '-v', 'fixture_id=' + id, '-v', 'seconds=' + seconds],
        { input: `
          with fixture as (select clock_timestamp() + (:'seconds'::integer - 1500) * interval '1 second' as at)
          update public.study_sessions s set started_at = fixture.at, running_since = fixture.at
          from fixture where s.id = :'fixture_id'::uuid and s.user_id = :'fixture_owner'::uuid
            and s.ended_at is null and s.mode = 'focus' and s.revision = 0;
        `, stdio: ['pipe', 'pipe', 'pipe'] });
      }
      async function activeFocus() {
        await first.locator('#mode-focus').click();
        await button(first, '開始專注').click();
        await button(first, '暫停').waitFor();
        const active = (await readRows(authA)).filter(row => !row.ended_at);
        assert.equal(active.length, 1);
        assert.equal(active[0].mode, 'focus');
        return active[0].id;
      }
      async function verifyExpired(id) {
        const eligible = (await readRows(authA)).filter(row => row.id === id);
        assert.equal(eligible.length, 1);
        assert.equal(eligible[0].focused_seconds, 1500);
        assert.equal(eligible[0].active_ms, 1500000);
        assert.equal(eligible[0].revision, 1);
        assert.equal(Date.parse(eligible[0].ended_at) - Date.parse(eligible[0].started_at), 1500_000);
        return eligible[0];
      }

      // Keep other A tabs from finalizing the fixture.
      await second.close();
      const foreground = await contextA.newPage();
      await foreground.goto('about:blank');
      const cdp = await contextA.newCDPSession(first);
      await first.bringToFront();
      const backgroundId = await activeFocus();
      setDeadline(backgroundId, 15);
      await reloadTimer(first);
      await button(first, '暫停').waitFor();
      await foreground.bringToFront();
      await cdp.send('Page.setWebLifecycleState', { state: 'frozen' });
      const frozen = (await api(rpcPath + 'studyhub_read_timer', authA, {})).body;
      assert.equal(frozen.active.id, backgroundId, 'The tab must be moved to the background before the deadline');
      const untilDeadline = Date.parse(frozen.active.running_since) + 1500_000 - Date.parse(frozen.server_now);
      assert.ok(untilDeadline > 0);
      await new Promise(resolve => setTimeout(resolve, untilDeadline + 600));
      const settledInBackground = (await readRows(authA)).find(row => row.id === backgroundId).ended_at !== null;
      // Chromium may still execute a callback in a background tab. Either way it must settle at the deadline.
      if (settledInBackground) await verifyExpired(backgroundId);
      await cdp.send('Page.setWebLifecycleState', { state: 'active' });
      await first.bringToFront();
      await button(first, '開始專注').waitFor();
      const backgroundRecord = await verifyExpired(backgroundId);
      await first.getByText(/專注 1500 秒/).waitFor();
      assert.equal(await first.locator('#timer-display').textContent(), '25:00');
      console.log('PASS: background timer settled ' + (settledInBackground ? 'in the background' : 'on return') +
        ' with one 1500-second record at the deadline and 25:00 ready');

      const closedId = await activeFocus();
      await first.close();
      setDeadline(closedId, -30);
      assert.equal((await readRows(authA)).find(row => row.id === closedId).ended_at, null);
      let releaseHistory;
      const historyGate = new Promise(resolve => { releaseHistory = resolve; });
      const reopened = await open(contextA, page => page.route('**/rest/v1/study_sessions?*', async route => {
        await historyGate;
        await route.continue();
      }));
      await reopened.locator('#account-panel').waitFor();
      await timerPage(reopened);
      let closedRecord;
      try {
        await button(reopened, '開始專注').and(reopened.locator(':enabled')).waitFor();
        closedRecord = await verifyExpired(closedId);
      } finally {
        releaseHistory();
      }
      await reopened.locator('#timer-history').getByText(/專注 1500 秒/).nth(1).waitFor();

      const eligible = await api('/rest/v1/study_sessions?ended_at=not.is.null&discarded=eq.false&mode=neq.break',
        authA, undefined, 'GET');
      assert.equal(eligible.status, 200);
      assert.equal(eligible.body.filter(row => [backgroundId, closedId].includes(row.id))
        .reduce((total, row) => total + row.focused_seconds, 0), 3000);
      assert.equal(await reopened.locator('#timer-local-minutes').textContent(), '42 分鐘');
      assert.deepEqual(await verifyExpired(backgroundId), backgroundRecord);
      assert.deepEqual(await verifyExpired(closedId), closedRecord);
      console.log('PASS: reopen after deadline finalizes once at 1500 seconds; cloud statistics exclude local minutes');
    } else {
      console.log('SKIP: set STUDYHUB_TEST_DB_CONTAINER to run background and closed-page expiry fixtures');
    }

    const retriedIgnoredStart = await api(rpcPath + 'studyhub_start_timer', authA, ignoredStart);
    assert.equal(retriedIgnoredStart.status, 200);
    assert.equal(retriedIgnoredStart.body.active, null,
      'Replaying a start skipped by the concurrent winner must not open a new session after the winner ends');
    openRows = (await readRows(authA)).filter(row => !row.ended_at);
    assert.equal(openRows.length, 0);
    console.log('PASS: a retry of the ignored concurrent start does not create a new timer');
    if (process.env.STUDYHUB_TEST_DB_CONTAINER) {
      // Exercise both the 20-row history limit and the aggregate's 200-row fetch limit.
      const before = await readRows(authA);
      execFileSync('docker', ['exec', '-i', process.env.STUDYHUB_TEST_DB_CONTAINER, 'psql', '-U', 'postgres',
        '-v', 'ON_ERROR_STOP=1', '-v', 'fixture_owner=' + a.user.id], { input: `
          insert into public.study_sessions(id,user_id,mode,started_at,ended_at,active_ms,discarded)
          select gen_random_uuid(), :'fixture_owner'::uuid, 'free',
                 now() - interval '1 year', now() - interval '1 year' + interval '7 seconds', 7000, false
          from generate_series(1, 225);
          insert into public.study_sessions(id,user_id,mode,started_at,ended_at,active_ms,discarded)
          values (gen_random_uuid(), :'fixture_owner'::uuid, 'focus', now() - interval '1 minute', now(), 60000, true),
                 (gen_random_uuid(), :'fixture_owner'::uuid, 'break', now() - interval '1 minute', now(), 60000, false),
                 (gen_random_uuid(), :'fixture_owner'::uuid, 'free', now() - interval '1 minute', null, 60000, false);
        `, stdio: ['pipe', 'pipe', 'pipe'] });
      const allRows = await readRows(authA);
      assert.equal(allRows.length, before.length + 228);
      const seeded = allRows.filter(row => !before.some(old => old.id === row.id));
      assert.equal(seeded.filter(row => row.ended_at && !row.discarded && row.mode !== 'break').length, 225);
      assert.equal(expectedTotal(seeded), '26 分 15 秒');
      const otherBrowser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
      try {
        let failedRead = false;
        const fresh = await open(await context(otherBrowser), page => page.route('**/rest/v1/study_sessions?*', route => {
          if (!failedRead && new URL(route.request().url()).searchParams.get('select') === 'id,focused_seconds') {
            failedRead = true;
            return route.abort();
          }
          return route.continue();
        }));
        await login(fresh, credentials[0]);
        await fresh.locator('#stat-focus-status').getByText(/無法讀取雲端累計/).waitFor();
        assert.equal(await fresh.locator('#stat-focus-time').textContent(), '—');
        await fresh.locator('#stat-focus-retry').click();
        await expectDashboard(fresh, expectedTotal(allRows), '0 分鐘');
        await timerPage(fresh);
        await fresh.locator('#timer-history-more').waitFor();
        assert.equal(await fresh.locator('#timer-history li').count(), 20);
        await expectDashboard(fresh, expectedTotal(allRows), '0 分鐘');
        await button(fresh, '修改今日目標').waitFor();
        await button(fresh, '修改今日目標').click();
        assert.equal(await fresh.locator('#daily-goal-minutes').inputValue(), '90');
        await fresh.locator('#daily-goal-minutes').fill('1');
        await button(fresh, '儲存今日目標').click();
        await button(fresh, '修改今日目標').waitFor();
        const persistedGoals = (await api(goalsPath, authA, undefined, 'GET')).body;
        assert.equal(persistedGoals.length, 1);
        assert.equal(persistedGoals[0].target_minutes, 1);

        const todayBefore = todaySeconds(allRows);
        execFileSync('docker', ['exec', '-i', process.env.STUDYHUB_TEST_DB_CONTAINER, 'psql', '-U', 'postgres',
          '-v', 'ON_ERROR_STOP=1', '-v', 'fixture_owner=' + a.user.id,
          '-v', 'start_day=' + today.start, '-v', 'end_day=' + today.end], { input: `
            insert into public.study_sessions(id,user_id,mode,started_at,ended_at,active_ms)
            values (gen_random_uuid(), :'fixture_owner'::uuid, 'free',
                    :'start_day'::timestamptz - interval '2 minutes', :'start_day'::timestamptz, 120000),
                   (gen_random_uuid(), :'fixture_owner'::uuid, 'focus',
                    :'start_day'::timestamptz - interval '25 minutes', :'start_day'::timestamptz - interval '1 millisecond', 1500000),
                   (gen_random_uuid(), :'fixture_owner'::uuid, 'free',
                    :'end_day'::timestamptz - interval '3 minutes', :'end_day'::timestamptz, 180000);
          `, stdio: ['pipe', 'pipe', 'pipe'] });
        let failGoal = true;
        await fresh.route('**/rest/v1/daily_study_goals?*', route => failGoal ? route.abort() : route.continue());
        await fresh.reload();
        await fresh.locator('#account-panel').waitFor();
        await button(fresh, '重試讀取今日目標').waitFor();
        failGoal = false;
        await button(fresh, '重試讀取今日目標').click();
        await fresh.locator('#daily-goal-detail').getByText('今日有效專注 ' + (todayBefore + 120) + ' 秒', { exact: true }).waitFor();
        assert.equal(await fresh.locator('#daily-goal-state').textContent(), '已達標');
        assert.equal(failedRead, true);
      } finally {
        await otherBrowser.close();
      }
      console.log('PASS: dashboard totals every eligible row across 200+ records while history shows 20; a new browser reads the same total and retries errors');
    }
    await expectDashboard(secondAccount, '0 分 0 秒', '0 分鐘');
    await button(secondAccount, '設定今日目標').waitFor();
    console.log('PASS: daily goal settings, reload, retries, account isolation and Taipei end-time boundaries');
    assert.deepEqual(errors, []);
    console.log('PASS: isolated Supabase timer start/pause/resume/finish, active and paused reload, course/task links, lost response retry, two tabs, two accounts and legacy minutes');
  } finally {
    await browser.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
