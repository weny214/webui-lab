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
    const credentials = { email: 'heatmap-' + label + '-' + randomUUID() + '@example.com', password: 'Aa1!' + randomUUID() };
    const session = await api('/auth/v1/signup', key, credentials);
    assert.ok(session.access_token, 'Isolated email signup must return a session');
    return { credentials, id: session.user.id, token: session.access_token };
  }));

  const { taipeiStudyDay } = await import('../utils/study-dates.js');
  const today = taipeiStudyDay(Date.now());
  const first = taipeiStudyDay(Date.parse(today.start) - 83 * 86400000);
  const yesterday = taipeiStudyDay(Date.parse(today.start) - 1).date;
  execFileSync('docker', ['exec', '-i', container, 'psql', '-X', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1',
    '-v', 'owner=' + a.id, '-v', 'today=' + today.start, '-v', 'first=' + first.start, '-v', 'end=' + today.end], {
    stdio: ['pipe', 'ignore', 'pipe'],
    input: `
      insert into public.study_sessions (id, user_id, mode, started_at, ended_at, active_ms)
      select gen_random_uuid(), :'owner', 'focus', :'today'::timestamptz - interval '1 second', :'today', 1000
      from generate_series(1, 205);
      insert into public.study_sessions (id, user_id, mode, started_at, ended_at, active_ms, discarded)
      select gen_random_uuid(), :'owner', mode, ended - make_interval(secs => seconds), ended, seconds * 1000, discarded
      from (values
        ('focus', :'today'::timestamptz, 120, false),
        ('free', :'today'::timestamptz + interval '1 second', 125, false),
        ('free', :'today'::timestamptz - interval '1 millisecond', 60, false),
        ('focus', :'first'::timestamptz, 30, false),
        ('focus', :'first'::timestamptz - interval '1 millisecond', 1000, false),
        ('focus', :'end'::timestamptz, 1000, false),
        ('free', :'today'::timestamptz, 1000, true),
        ('break', :'today'::timestamptz, 0, false)
      ) as fixtures(mode, ended, seconds, discarded);
    `
  });
  assert.deepEqual(await api('/rest/v1/study_sessions?user_id=eq.' + a.id, b.token), []);

  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 925 }, hasTouch: true });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('https://cdn.tailwindcss.com/**', route => route.abort());
    await page.route('**/config/supabase.js', route => route.fulfill({
      contentType: 'application/javascript',
      body: 'export const createSupabaseClient = sdk => sdk.createClient(' +
        JSON.stringify(apiUrl) + ',' + JSON.stringify(key) + ');'
    }));
    function isHeatmap(request) {
      const url = new URL(request.url());
      return url.pathname === '/rest/v1/study_sessions' &&
        url.searchParams.get('select') === 'id,ended_at,focused_seconds';
    }
    const queries = [];
    let failRead = true;
    await page.route('**/rest/v1/study_sessions?*', route => {
      if (isHeatmap(route.request())) {
        queries.push(new URL(route.request().url()).searchParams);
        if (failRead) return route.abort();
      }
      return route.continue();
    });
    const detail = page.locator('#heatmap-detail');
    const dailyGoal = page.locator('#daily-goal-detail');
    const days = page.locator('#heatmap-grid button');
    const day = date => page.locator('#heatmap-grid [data-date="' + date + '"]');
    const button = name => page.getByRole('button', { name, exact: true });
    async function login(account) {
      await page.locator('#auth-email').fill(account.credentials.email);
      await page.locator('#auth-password').fill(account.credentials.password);
      await page.locator('#auth-form button[value=login]').click();
      await page.locator('#account-panel').waitFor();
    }
    async function expectToday(seconds, date = today.date) {
      const duration = Math.floor(seconds / 60) + ' 分 ' + seconds % 60 + ' 秒';
      await detail.getByText(new RegExp('^' + date + '.*' + duration + '$')).waitFor();
      await dailyGoal.getByText('今日有效專注 ' + seconds + ' 秒', { exact: true }).waitFor();
      assert.match(await page.locator('#daily-goal-date').textContent(), new RegExp('^' + date));
    }

    await page.clock.install({ time: new Date() });
    await page.goto(pageUrl);
    await login(a);
    await button('重試讀取學習熱力圖').waitFor();
    assert.equal(await days.count(), 0);
    failRead = false;
    await button('重試讀取學習熱力圖').click();
    await expectToday(450);
    assert.equal(await days.count(), 84);
    assert.equal(await day(today.date).getAttribute('data-level'), '1');
    assert.equal(await day(today.date).getAttribute('tabindex'), '0');
    assert.equal(await day(first.date).count(), 1);
    assert.ok(queries.length >= 3);
    for (const query of queries) {
      assert.equal(query.get('user_id'), 'eq.' + a.id);
      assert.equal(query.get('discarded'), 'eq.false');
      assert.equal(query.get('mode'), 'neq.break');
      assert.deepEqual(query.getAll('ended_at'), ['not.is.null', 'gte.' + first.date + 'T00:00:00+08:00', 'lt.' + today.end]);
    }
    assert.ok(queries.some(query => query.get('id')?.startsWith('gt.')), 'Expected a second page of eligible rows');

    await day(today.date).focus();
    await page.keyboard.press('ArrowUp');
    assert.equal(await day(yesterday).getAttribute('aria-pressed'), 'true');
    assert.match(await detail.textContent(), /有效專注 1 分 0 秒$/);
    await page.keyboard.press('Home');
    assert.equal(await day(first.date).getAttribute('aria-pressed'), 'true');
    assert.match(await detail.textContent(), /有效專注 0 分 30 秒$/);
    await page.setViewportSize({ width: 320, height: 780 });
    await day(today.date).tap();
    await expectToday(450);
    assert.ok(await page.locator('.heatmap-scroll').evaluate(node => node.scrollWidth > node.clientWidth));
    assert.ok(await page.locator('.study-heatmap').evaluate(node => node.getBoundingClientRect().right <= innerWidth));
    await page.setViewportSize({ width: 1280, height: 925 });
    console.log('PASS: 84 days, bounded pagination, totals, Taipei midnight and both range boundaries, retry, keyboard and phone tap');

    await page.locator('#nav-pomodoro').click();
    await page.locator('#mode-free').click();
    await button('開始自由計時').click();
    await button('暫停').waitFor();
    await page.waitForTimeout(1250);
    const nextRead = page.waitForResponse(response => isHeatmap(response.request()) && response.ok());
    await button('結束並儲存').click();
    await nextRead;
    const saved = await api('/rest/v1/study_sessions?mode=eq.free&ended_at=gt.' +
      encodeURIComponent(today.start) + '&ended_at=lt.' + encodeURIComponent(today.end) +
      '&discarded=eq.false&order=ended_at.desc&limit=1', a.token);
    assert.equal(saved.length, 1);
    assert.ok(saved[0].focused_seconds >= 1);
    await page.locator('#nav-dashboard').click();
    await expectToday(450 + saved[0].focused_seconds);
    await page.reload();
    await expectToday(450 + saved[0].focused_seconds);

    // Use the last elapsed midnight so advancing the browser clock cannot expire the Auth token.
    const midnight = Date.parse(today.start);
    await page.clock.setFixedTime(midnight - 1000);
    await expectToday(60, yesterday);
    const readDates = () => days.evaluateAll(cells => cells.map(cell => cell.dataset.date));
    const previousDates = await readDates();
    const expiredDate = taipeiStudyDay(Date.parse(first.start) - 1).date;
    assert.equal(previousDates.length, 84);
    assert.equal(previousDates[0], expiredDate);
    assert.equal(previousDates.at(-1), yesterday);
    await page.clock.setFixedTime(midnight + 1000);
    await expectToday(450 + saved[0].focused_seconds);
    assert.deepEqual(await readDates(), [...previousDates.slice(1), today.date]);
    assert.equal(await day(expiredDate).count(), 0);
    assert.equal(await day(today.date).getAttribute('aria-pressed'), 'true');
    assert.equal(await day(yesterday).getAttribute('data-level'), '1');
    console.log('PASS: open dashboard rolls across Taipei midnight with 84 cells and matching daily goal seconds');

    await page.locator('#account-toggle').click();
    await page.locator('#logout-button').click();
    await page.locator('#auth-panel').waitFor();
    assert.equal(await days.count(), 0);
    assert.equal(await detail.textContent(), '');
    await login(b);
    await expectToday(0);
    assert.equal(await days.count(), 84);
    assert.equal(await page.locator('#heatmap-grid [data-level="0"]').count(), 84);
    assert.deepEqual(errors, []);
    console.log('PASS: finished timer triggers heatmap refresh; heatmap matches daily goal after save and reload; switching accounts clears data and displays 84 zero days');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
