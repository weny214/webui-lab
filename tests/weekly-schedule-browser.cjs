const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { chromium } = require('playwright');

// Serve the app with the normal Supabase SDK pointed at an isolated test project.
// The URL should include the repository subpath to exercise GitHub Pages routing.
const { STUDYHUB_TEST_URL, STUDYHUB_TEST_SUPABASE_URL, STUDYHUB_TEST_SUPABASE_KEY } = process.env;

async function main() {
  assert.ok(STUDYHUB_TEST_URL && STUDYHUB_TEST_SUPABASE_URL && STUDYHUB_TEST_SUPABASE_KEY,
    'Provide the test page URL and isolated Supabase URL/key.');
  const browsers = [];
  const suffix = randomUUID();
  const accountA = 'schedule-a-' + suffix + '@example.com';
  const accountB = 'schedule-b-' + suffix + '@example.com';
  const password = 'Aa1!' + randomUUID();
  const dataApi = async (path, { token, method = 'GET', body } = {}) => {
    const response = await fetch(STUDYHUB_TEST_SUPABASE_URL + path, {
      method,
      headers: {
        apikey: STUDYHUB_TEST_SUPABASE_KEY,
        Authorization: 'Bearer ' + (token || STUDYHUB_TEST_SUPABASE_KEY),
        'Content-Type': 'application/json',
        Prefer: 'return=representation'
      },
      body: body && JSON.stringify(body)
    });
    return { status: response.status, body: await response.json() };
  };
  for (const email of [accountA, accountB]) {
    const result = await dataApi('/auth/v1/signup', { method: 'POST', body: { email, password } });
    assert.ok(result.body.access_token, JSON.stringify({ status: result.status, message: result.body.msg }));
  }

  async function open(email, viewport, timezoneId) {
    const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
    browsers.push(browser);
    const page = await browser.newPage({ viewport, timezoneId });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', async dialog => {
      if (dialog.type() === 'confirm' && dialog.message().includes('撞課') && !page.acceptOverlap) {
        await dialog.dismiss();
      } else {
        await dialog.accept();
      }
    });
    // Monday 23:59 in Los Angeles is Tuesday 15:59 in Taiwan.
    await page.clock.setFixedTime(new Date('2026-12-08T07:59:00Z'));
    await page.route('**/config/supabase.js', route => route.fulfill({
      contentType: 'application/javascript',
      body: 'export const createSupabaseClient = sdk => sdk.createClient(' +
        JSON.stringify(STUDYHUB_TEST_SUPABASE_URL) + ',' + JSON.stringify(STUDYHUB_TEST_SUPABASE_KEY) + ');'
    }));
    await page.goto(STUDYHUB_TEST_URL);
    await page.locator('#auth-email').fill(email);
    await page.locator('#auth-password').fill(password);
    await page.locator('#auth-form button[value=login]').click();
    await page.locator('#account-panel').waitFor({ state: 'visible' });
    return { page, errors };
  }

  try {
    const a = await open(accountA, { width: 1440, height: 900 }, 'America/Los_Angeles');
    const { page } = a;
    const fill = (id, value) => page.locator('#' + id).fill(value);
    const click = id => page.locator('#' + id).click();
    await click('nav-courses');
    await fill('course-name', '資料結構');
    await fill('course-teacher', '林老師');
    await fill('course-classroom', 'A101');
    await click('course-submit');
    const card = page.locator('#course-list-container article').filter({ hasText: '資料結構' });
    await card.getByRole('button', { name: '每週時段' }).click();
    const first = { weekday: '2', start_time: '09:00', end_time: '10:00',
      starts_on: '2026-12-08', ends_on: '2026-12-22', classroom: '' };
    async function fillSlot(slot, target = page) {
      await target.locator('#schedule-weekday').selectOption(slot.weekday);
      for (const field of ['start_time', 'end_time', 'starts_on', 'ends_on', 'classroom']) {
        await target.locator('#schedule-' + field).fill(slot[field]);
      }
    }
    const stale = await open(accountA, { width: 1440, height: 900 }, 'Asia/Taipei');
    await stale.page.locator('#nav-courses').click();
    await stale.page.getByRole('button', { name: '每週時段' }).click();
    await stale.page.getByText('尚未設定每週時段。').waitFor();
    await fillSlot(first);
    await click('schedule-submit');
    await page.getByText('每週時段已儲存至雲端。').waitFor();
    await fillSlot(first);
    await click('schedule-submit');
    await page.getByText('此課程已存在相同的時段。').waitFor();

    await fillSlot({ ...first, start_time: '09:30' }, stale.page);
    await stale.page.locator('#schedule-submit').click();
    await stale.page.getByText('已取消儲存。').waitFor();
    assert.equal(await stale.page.locator('#schedule-list li').count(), 1);
    stale.page.acceptOverlap = true;
    await stale.page.locator('#schedule-submit').click();
    const conflict = stale.page.locator('#schedule-list li').filter({ hasText: '09:30' });
    await conflict.getByRole('button', { name: '移除時段' }).click();
    await conflict.waitFor({ state: 'detached' });

    await fillSlot({ ...first, weekday: '4', start_time: '10:30', end_time: '12:00',
      starts_on: '2026-12-10', ends_on: '2026-12-17', classroom: 'B205' });
    await click('schedule-submit');
    await page.locator('#schedule-list li').filter({ hasText: 'B205' }).waitFor();

    await click('nav-todos');
    await fill('todo-text', 'AVL Tree 作業');
    await fill('todo-plan', '2026-12-09');
    await fill('todo-date', '2026-12-11');
    await page.locator('#todo-course').selectOption({ label: '資料結構' });
    await page.locator('#todo-form button[type="submit"]').click();
    const todo = page.locator('#todo-list-container').getByText('AVL Tree 作業', { exact: true });
    await todo.waitFor();

    const login = await dataApi('/auth/v1/token?grant_type=password', {
      method: 'POST', body: { email: accountA, password }
    });
    const token = login.body.access_token;
    assert.ok(token);
    const tasks = '/rest/v1/todos?title=eq.AVL%20Tree%20%E4%BD%9C%E6%A5%AD';
    const original = (await dataApi(tasks, { token })).body[0];
    const completion = page.getByRole('checkbox', { name: '完成 AVL Tree 作業' });
    await completion.click();
    await completion.and(page.locator(':checked')).waitFor();
    assert.equal(await completion.isChecked(), true);

    await click('nav-courses');
    await card.getByRole('button', { name: '每週時段' }).click();
    await page.locator('#schedule-list li').filter({ hasText: 'B205' })
      .getByRole('button', { name: '編輯時段' }).click();
    page.acceptOverlap = false;
    await fill('schedule-classroom', 'B205 更新');
    await click('schedule-submit');
    await page.locator('#schedule-list li').filter({ hasText: 'B205 更新' }).waitFor();
    const after = (await dataApi(tasks, { token })).body[0];
    assert.equal(after.planned_date, original.planned_date);
    assert.equal(after.due_date, original.due_date);
    assert.equal(after.course_id, original.course_id);
    assert.equal(after.completed, true);
    const rulesApi = '/rest/v1/course_schedules';
    const { body: persistedRules } = await dataApi(rulesApi, { token });
    assert.equal(persistedRules.length, 2);
    const tuesday = persistedRules.find(rule => rule.weekday === 2);
    const { id, ...sameSlot } = tuesday;
    const duplicate = await dataApi(rulesApi, {
      token, method: 'POST', body: { ...sameSlot, classroom: 'Another room' }
    });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body.code, '23505');

    await page.reload();
    await page.locator('#account-panel').waitFor({ state: 'visible' });
    await click('nav-calendar');
    const lessons = page.locator('.calendar-lesson');
    await lessons.filter({ hasText: 'B205' }).waitFor();
    assert.equal(await lessons.count(), 2);
    assert.equal(await page.locator('.calendar-week-day:visible').count(), 7);
    await click('calendar-prev');
    assert.equal(await lessons.count(), 0);
    await click('calendar-next');
    await click('calendar-next');
    assert.equal(await lessons.count(), 2);
    await click('calendar-next');
    assert.equal(await lessons.count(), 1);
    await click('calendar-next');
    assert.equal(await lessons.count(), 0);

    const mobile = await open(accountA, { width: 390, height: 844 }, 'Asia/Taipei');
    // On mobile the primary navigation is in the drawer.
    await mobile.page.locator('#sidebar-toggle').click();
    await mobile.page.locator('#nav-calendar').click();
    const datePicker = mobile.page.locator('.calendar-week-picker');
    await datePicker.getByRole('button', { name: '週二 12/8' }).click();
    const visibleLesson = mobile.page.locator('.calendar-lesson:visible');
    await visibleLesson.filter({ hasText: 'A101' }).waitFor();
    await datePicker.getByRole('button', { name: '週四 12/10' }).click();
    await visibleLesson.filter({ hasText: '10:30–12:00' }).waitFor();
    assert.equal(await mobile.page.locator('.calendar-week-day:visible').count(), 1);
    assert.ok(await mobile.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));

    const b = await open(accountB, { width: 1440, height: 900 }, 'Asia/Taipei');
    await b.page.locator('#nav-calendar').click();
    assert.equal(await b.page.locator('.calendar-lesson').count(), 0);
    const loginB = await dataApi('/auth/v1/token?grant_type=password', {
      method: 'POST', body: { email: accountB, password }
    });
    const tokenB = loginB.body.access_token;
    assert.ok(tokenB);
    assert.deepEqual((await dataApi('/rest/v1/course_schedules', { token: tokenB })).body, []);
    const forbidden = await dataApi('/rest/v1/course_schedules', {
      token: tokenB, method: 'POST',
      body: { ...first, user_id: loginB.body.user.id, course_id: after.course_id, classroom: null }
    });
    assert.equal(forbidden.status, 403);
    assert.equal(forbidden.body.code, '42501');
    const ownCourseB = await dataApi('/rest/v1/courses', {
      token: tokenB, method: 'POST', body: { user_id: loginB.body.user.id, name: 'B 的課程' }
    });
    assert.equal(ownCourseB.status, 201);
    const forgedOwner = await dataApi(rulesApi, {
      token: tokenB, method: 'POST', body: { ...sameSlot, course_id: ownCourseB.body[0].id }
    });
    assert.equal(forgedOwner.status, 403);
    const reassignment = await dataApi(rulesApi + '?id=eq.' + id, {
      token, method: 'PATCH', body: { course_id: ownCourseB.body[0].id }
    });
    assert.equal(reassignment.status, 403);
    for (const method of ['PATCH', 'DELETE']) {
      const result = await dataApi(rulesApi + '?id=eq.' + id, {
        token: tokenB, method, body: method === 'PATCH' ? { classroom: 'forbidden' } : undefined
      });
      assert.deepEqual(result.body, []);
    }
    assert.equal((await dataApi(rulesApi)).status, 401);

    const { taipeiCalendarDate } = await import('../utils/schedule-dates.js');
    const day = 86400000;
    const now = Date.now();
    async function addArchiveFixture(instant, classroom) {
      const civilDate = taipeiCalendarDate(instant);
      const date = civilDate.toISOString().slice(0, 10);
      const result = await dataApi(rulesApi, {
        token, method: 'POST',
        body: { ...sameSlot, weekday: civilDate.getUTCDay(), starts_on: date, ends_on: date,
          start_time: '09:00', end_time: '10:00', classroom }
      });
      assert.equal(result.status, 201);
    }
    await addArchiveFixture(now - day, '封存前課堂');
    await addArchiveFixture(now + day, '封存後課堂');
    await page.clock.setFixedTime(new Date(now - 2 * day));
    await click('nav-courses');
    await card.getByRole('button', { name: '每週時段' }).click();
    await click('schedule-reload');
    await page.locator('#schedule-list li').filter({ hasText: '封存前課堂' }).waitFor();
    const beforeArchive = Date.now();
    await card.getByRole('button', { name: '封存課程' }).click();
    await card.waitFor({ state: 'detached' });
    const courseApi = '/rest/v1/courses?id=eq.' + after.course_id;
    const { body: [archivedCourse] } = await dataApi(courseApi, { token });
    const archiveInstant = Date.parse(archivedCourse.deleted_at);
    assert.ok(archiveInstant >= beforeArchive - 1000 && archiveInstant <= Date.now() + 1000);
    const repeated = await dataApi(courseApi, { token, method: 'PATCH', body: { deleted_at: '2035-01-01T00:00:00Z' } });
    assert.equal(repeated.body[0].deleted_at, archivedCourse.deleted_at);

    await click('nav-calendar');
    await click('view-btn-day');
    await page.clock.setFixedTime(new Date(now - day));
    await click('calendar-today');
    await lessons.filter({ hasText: '封存前課堂' }).waitFor();
    await page.clock.setFixedTime(new Date(now + day));
    await click('calendar-today');
    assert.equal(await lessons.filter({ hasText: '封存後課堂' }).count(), 0);
    assert.deepEqual((await dataApi(tasks, { token })).body[0], after);
    const archived = await dataApi(rulesApi + '?id=eq.' + id, {
      token, method: 'PATCH', body: { classroom: '封存後修改' }
    });
    assert.deepEqual(archived.body, []);

    assert.deepEqual([...a.errors, ...stale.errors, ...mobile.errors, ...b.errors], []);
    console.log('Isolated Supabase + desktop/mobile/subpath weekly schedule checks passed.');
  } finally {
    await Promise.all(browsers.map(browser => browser.close()));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
