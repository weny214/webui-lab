const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { chromium } = require('playwright');

const {
  STUDYHUB_TEST_URL: pageUrl, STUDYHUB_TEST_SUPABASE_URL: apiUrl,
  STUDYHUB_TEST_SUPABASE_KEY: key, STUDYHUB_TEST_DB_CONTAINER: container
} = process.env;

async function main() {
  assert.ok(pageUrl && apiUrl && key && container, 'Provide the website and isolated 008 Supabase settings.');
  async function api(path, token = key, body) {
    const response = await fetch(apiUrl + path, {
      method: body ? 'POST' : 'GET',
      headers: { apikey: key, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json', Connection: 'close' },
      body: body && JSON.stringify(body)
    });
    assert.ok(response.ok, path + ' returned ' + response.status);
    return response.json();
  }

  const [a, b] = await Promise.all(['a', 'b'].map(async label => {
    const credentials = { email: 'stats-' + label + '-' + randomUUID() + '@example.com', password: 'Aa1!' + randomUUID() };
    const session = await api('/auth/v1/signup', key, credentials);
    assert.ok(session.access_token, 'Isolated email signup must return a session');
    return { credentials, id: session.user.id, token: session.access_token };
  }));
  const { taipeiStudyDay, taipeiStudyWeek } = await import('../utils/study-dates.js');
  const week = taipeiStudyWeek(Date.now());
  const monday = Date.parse(week.start);
  const lastWeek = taipeiStudyWeek(monday - 1);
  const [firstCourse, secondCourse, archivedCourse] = Array.from({ length: 3 }, () => randomUUID());

  execFileSync('docker', ['exec', '-i', container, 'psql', '-X', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1',
    '-v', 'owner=' + a.id, '-v', 'start=' + week.start, '-v', 'end=' + week.end,
    '-v', 'first=' + firstCourse, '-v', 'second=' + secondCourse, '-v', 'archived=' + archivedCourse],
  {
    stdio: ['pipe', 'ignore', 'pipe'],
    input: `
      insert into public.courses (id, user_id, name, deleted_at)
      values (:'first', :'owner', '資料結構', null),
             (:'second', :'owner', '資料結構', null),
             (:'archived', :'owner', '封存科目', now());
      insert into public.study_sessions
        (id, user_id, course_id, course_name, mode, started_at, ended_at, active_ms)
      select gen_random_uuid(), :'owner', :'first', '資料結構', 'focus',
             :'start'::timestamptz - interval '2 seconds', :'start', 2000
      from generate_series(1, 205);
      insert into public.study_sessions
        (id, user_id, course_id, course_name, mode, started_at, ended_at, active_ms, discarded)
      select gen_random_uuid(), :'owner', course, label, mode,
             ended - make_interval(secs => seconds), ended, seconds * 1000, discarded
      from (values
        (:'second'::uuid, '資料結構', 'focus', :'start'::timestamptz, 320, false),
        (:'archived'::uuid, '封存科目', 'focus', :'start'::timestamptz, 90, false),
        (null, null, 'free', :'start'::timestamptz, 61, false),
        (null, null, 'free', :'start'::timestamptz - interval '1 millisecond', 179, false),
        (null, null, 'free', :'end'::timestamptz, 1200, false),
        (null, null, 'free', :'start'::timestamptz, 1200, true),
        (null, null, 'break', :'start'::timestamptz, 0, false)
      ) as fixtures(course, label, mode, ended, seconds, discarded);
    `
  });
  assert.deepEqual(await api('/rest/v1/study_sessions?user_id=eq.' + a.id, b.token), []);

  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 925 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('https://cdn.tailwindcss.com/**', route => route.abort());
    await page.route('**/config/supabase.js', route => route.fulfill({
      contentType: 'application/javascript',
      body: 'export const createSupabaseClient = sdk => sdk.createClient(' +
        JSON.stringify(apiUrl) + ',' + JSON.stringify(key) + ');'
    }));
    function isStatistics(request) {
      const url = new URL(request.url());
      return url.pathname === '/rest/v1/study_sessions' &&
        url.searchParams.get('select') === 'id,ended_at,focused_seconds,course_id,course_name';
    }
    const queries = [];
    let failRead = true;
    await page.route('**/rest/v1/study_sessions?*', route => {
      if (isStatistics(route.request())) {
        queries.push(new URL(route.request().url()).searchParams);
        if (failRead) return route.abort();
      }
      return route.continue();
    });
    const button = name => page.getByRole('button', { name, exact: true });
    const days = page.locator('#weekly-stats-days');
    const courses = page.locator('#weekly-stats-courses');
    const values = list => list.locator('meter').evaluateAll(bars => bars.map(bar => bar.value));
    const labels = list => list.locator('li span:first-child').allTextContents();
    const sum = list => list.reduce((total, seconds) => total + seconds, 0);
    async function login(account) {
      await page.locator('#auth-email').fill(account.credentials.email);
      await page.locator('#auth-password').fill(account.credentials.password);
      await page.locator('#auth-form button[value=login]').click();
      await page.locator('#account-panel').waitFor();
    }
    async function expectRange(range) {
      await page.locator('#weekly-stats-range').getByText(
        range.dates[0] + ' 至 ' + range.dates[6] + '（台灣時間）', { exact: true }
      ).waitFor();
    }
    async function expectDaySeconds(date, seconds) {
      await page.locator('#daily-goal-date').getByText(date + '（台灣時間）', { exact: true }).waitFor();
      await page.locator('#daily-goal-detail').getByText('今日有效專注 ' + seconds + ' 秒', { exact: true }).waitFor();
      const heatmap = page.locator('#heatmap-grid [data-date="' + date + '"]');
      await heatmap.waitFor();
      await heatmap.click();
      assert.match(await page.locator('#heatmap-detail').textContent(),
        new RegExp(Math.floor(seconds / 60) + ' 分 ' + seconds % 60 + ' 秒$'));
    }

    await page.clock.install({ time: new Date(monday - 1000) });
    await page.clock.setFixedTime(new Date(monday - 1000));
    await page.goto(pageUrl);
    await login(a);
    await button('重試讀取本週學習統計').waitFor();
    assert.equal(await days.locator('li').count(), 0);
    failRead = false;
    await button('重試讀取本週學習統計').click();
    await expectRange(lastWeek);
    await days.getByText('2 分 59 秒', { exact: true }).waitFor();
    assert.deepEqual(await values(days), [0, 0, 0, 0, 0, 0, 179]);
    assert.deepEqual(await values(courses), [179]);
    await expectDaySeconds(lastWeek.dates[6], 179);

    await page.clock.setFixedTime(new Date(monday + 1000));
    await expectRange(week);
    await days.getByText('14 分 41 秒', { exact: true }).waitFor();
    assert.deepEqual(await values(days), [881, 0, 0, 0, 0, 0, 0]);
    assert.deepEqual(await labels(days), week.dates.map((date, i) => '週' + '一二三四五六日'[i] + ' ' + date.slice(5)));
    assert.deepEqual(await values(courses), [410, 320, 90, 61]);
    assert.deepEqual(await labels(courses), [
      '資料結構（' + firstCourse.slice(0, 8) + '）',
      '資料結構（' + secondCourse.slice(0, 8) + '）',
      '封存科目', '未分類'
    ]);
    assert.equal(sum(await values(days)), sum(await values(courses)));
    assert.ok(queries.some(q => q.get('id')?.startsWith('gt.') &&
      q.getAll('ended_at').includes('gte.' + week.start)));
    for (const query of queries) {
      assert.equal(query.get('user_id'), 'eq.' + a.id);
      assert.equal(query.get('discarded'), 'eq.false');
      assert.equal(query.get('mode'), 'neq.break');
      const expected = query.getAll('ended_at').includes('gte.' + week.start) ? week : lastWeek;
      assert.deepEqual(query.getAll('ended_at'), ['not.is.null', 'gte.' + expected.start, 'lt.' + expected.end]);
    }
    await expectDaySeconds(week.dates[0], 881);
    await page.setViewportSize({ width: 320, height: 780 });
    assert.ok(await page.locator('.weekly-stats').evaluate(node => node.getBoundingClientRect().right <= innerWidth));
    await days.focus();
    await page.keyboard.press('Tab');
    assert.equal(await courses.evaluate(node => document.activeElement === node), true);
    await page.setViewportSize({ width: 1280, height: 925 });
    console.log('PASS: Sunday → Monday, 7 days, distinct duplicate-name courses, archived and uncategorized, pagination, equal chart totals, retry, mobile and keyboard');

    const actualToday = taipeiStudyDay(Date.now()).date;
    await page.clock.setFixedTime(new Date());
    await page.locator('#nav-pomodoro').click();
    await page.locator('#mode-free').click();
    await button('開始自由計時').click();
    await button('暫停').waitFor();
    const active = await api('/rest/v1/study_sessions?select=id&ended_at=is.null', a.token);
    assert.equal(active.length, 1);
    await page.waitForTimeout(1250);
    const nextRead = page.waitForResponse(response => isStatistics(response.request()) && response.ok());
    await button('結束並儲存').click();
    await nextRead;
    const saved = await api('/rest/v1/study_sessions?id=eq.' + active[0].id + '&ended_at=not.is.null', a.token);
    assert.equal(saved.length, 1);
    const added = saved[0].focused_seconds;
    assert.ok(added >= 1);
    await page.locator('#nav-dashboard').click();
    const todaySeconds = (actualToday === week.dates[0] ? 881 : 0) + added;
    await expectDaySeconds(actualToday, todaySeconds);
    const total = 881 + added;
    await page.locator('#weekly-stats-total').getByText(
      '本週合計 ' + Math.floor(total / 60) + ' 分 ' + total % 60 + ' 秒', { exact: true }
    ).waitFor();
    const dailyBars = await values(days);
    assert.equal(dailyBars[week.dates.indexOf(actualToday)], todaySeconds);
    assert.equal(sum(dailyBars), total);
    assert.equal(sum(await values(courses)), total);

    await page.reload();
    await page.locator('#weekly-stats-total').getByText(/本週合計/).waitFor();
    assert.equal(sum(await values(days)), total);
    await page.locator('#account-toggle').click();
    await page.locator('#logout-button').click();
    await page.locator('#auth-panel').waitFor();
    assert.equal(await days.locator('li').count(), 0);
    assert.equal(await courses.locator('li').count(), 0);
    await login(b);
    await page.locator('#weekly-stats-empty').waitFor();
    assert.deepEqual(await values(days), [0, 0, 0, 0, 0, 0, 0]);
    assert.deepEqual(await values(courses), []);
    assert.deepEqual(errors, []);
    console.log('PASS: finished timer refresh, daily goal and heatmap parity, reload, account isolation and zero week');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
