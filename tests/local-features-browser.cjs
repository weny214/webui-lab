const assert = require('node:assert/strict');
const fs = require('node:fs');
const { createTimerFixture, timerRpc } = require('./timer-fixture.cjs');
let chromium;
try {
  ({chromium} = require('playwright'));
} catch {
  console.error('This optional check needs Playwright. See docs/learning-log.md for setup.');
  process.exit(1);
}

(async () => {
  const executablePath = process.env.CHROMIUM_EXECUTABLE_PATH ||
    (fs.existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined);
  const browser = await chromium.launch({executablePath, headless: true});
  try {
    const page = await browser.newPage({viewport: {width: 1280, height: 900}});
    const errors = [];
    const dialogs = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', async dialog => { dialogs.push(dialog.message()); await dialog.accept(); });
    // Deliberately isolate local UI behavior. No real login, CDN or database calls.
    await page.route('https://**/*', route => route.abort());
    await page.route('https://cdn.jsdelivr.net/**/supabase.js', route => route.fulfill({
      contentType: 'application/javascript',
      body: `window.supabase = {createClient() {
        const timer = (${createTimerFixture.toString()})();
        const tables = { courses: [], todos: [], course_schedules: [], course_schedule_exceptions: [] };
        return {
        auth: {
          onAuthStateChange(cb) {setTimeout(() => cb('INITIAL_SESSION', {user: {id: 'browser-fixture', email: 'fixture@example.invalid'}}), 0);},
          async signOut() {return {};}
        },
        rpc: (${timerRpc.toString()})(timer),
        from(table) {
          if (table === 'daily_study_goals') {
            const query = { select: () => query, eq: () => query, abortSignal: () => query,
              async maybeSingle() { return {data: null}; } };
            return query;
          }
          if (table === 'study_sessions') {
            let offset = 0;
            let limit = 20;
            let cursor;
            const query = { select: () => query, not: () => query, eq: () => query, neq: () => query,
              order: () => query, gte: () => query, lt: () => query, abortSignal: () => query, range(start) { offset = start; return query; },
              limit(count) { limit = count; return query; }, gt(field, id) { cursor = id; return query; },
              then: resolve => timer.history(offset, limit).then(rows => {
                resolve({data: cursor ? rows.filter(row => row.id > cursor) : rows});
              }) };
            return query;
          }
          const rows = tables[table];
          const filters = [];
          let operation = 'select';
          let values;
          let range;
          const query = {
            select() { return query; },
            order() { return query; },
            range(start, end) { range = [start, end + 1]; return query; },
            eq(key, value) { filters.push(row => row[key] === value); return query; },
            in(key, values) { filters.push(row => values.includes(row[key])); return query; },
            is(key, value) { filters.push(row => row[key] === value); return query; },
            insert(input) { operation = 'insert'; values = input; return query; },
            upsert(input, options) { operation = 'upsert'; values = { input, options }; return query; },
            update(input) { operation = 'update'; values = input; return query; },
            async single() {
              if (table === 'todos' && window.__failTodoWrite) return { error: new Error('offline') };
              if (operation === 'insert') {
                const row = { id: String(rows.length + 1), deleted_at: null, completed: false, ...values };
                rows.push(row);
                return { data: { ...row } };
              }
              const row = rows.find(row => filters.every(filter => filter(row)));
              return row ? { data: { ...Object.assign(row, values) } } : { error: new Error('missing row') };
            },
            then(resolve) {
              if (operation === 'upsert') {
                const { input, options } = values;
                if (options.onConflict !== 'user_id,legacy_source_id' || !options.ignoreDuplicates) {
                  resolve({ error: new Error('unexpected import conflict options') });
                  return;
                }
                if (!rows.some(row => row.user_id === input.user_id && row.legacy_source_id === input.legacy_source_id)) {
                  rows.push({ id: String(rows.length + 1), deleted_at: null, ...input });
                }
                resolve({ data: null });
                return;
              }
              const selected = rows.filter(row => filters.every(filter => filter(row)));
              resolve({ data: (range ? selected.slice(...range) : selected).map(row => ({ ...row })) });
            }
          };
          return query;
        }
      };}};`
    }));
    await page.addInitScript(() => {
      const original = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (window.__failLocalStorage) throw new DOMException('test quota failure', 'QuotaExceededError');
        return original.call(this, key, value);
      };
    });
    await page.clock.install({time: new Date('2026-10-27T16:00:00+08:00')});
    await page.goto(process.env.STUDYHUB_TEST_URL || 'http://127.0.0.1:7777/', {waitUntil: 'networkidle'});
    await page.locator('#account-panel').waitFor({state: 'visible'});
    const persisted = () => page.evaluate(() => JSON.parse(localStorage.getItem('studyhub_local_browser-fixture'))
      || { todos: [], calendarEvents: [], focusMinutesTotal: 0 });
    await page.locator('#nav-courses').click();
    const courseForm = page.locator('#course-form');
    await courseForm.locator('#course-submit').click();
    assert.equal(await courseForm.locator('#course-name').evaluate(input => input.validity.valueMissing), true);
    assert.equal(await page.locator('#course-list-container article').count(), 0);
    await courseForm.locator('#course-name').fill('Browser course');
    await courseForm.locator('#course-teacher').fill('Browser teacher');
    await courseForm.locator('#course-classroom').fill('Browser classroom');
    await courseForm.locator('#course-submit').click();
    const card = page.locator('#course-list-container article');
    assert.match(await card.innerText(), /Browser course/);
    assert.match(await card.innerText(), /Browser teacher.*Browser classroom/);
    await card.getByRole('button', { name: '編輯' }).click();
    await courseForm.locator('#course-name').fill('Edited course');
    await courseForm.locator('#course-submit').click();
    await card.getByRole('heading', { name: 'Edited course' }).waitFor();
    await card.getByRole('button', { name: '封存課程' }).click();
    await card.waitFor({ state: 'detached' });
    console.log('PASS: HTML validation and real course form create, edit and soft-delete with a mock service.');

    await page.locator('#nav-courses').click();
    await courseForm.locator('#course-name').fill('資料結構');
    await courseForm.locator('#course-submit').click();
    await card.getByRole('heading', { name: '資料結構' }).waitFor();

    await page.locator('#nav-todos').click();
    await page.locator('#todo-text').fill('AVL Tree 作業');
    await page.locator('#todo-course').selectOption({label: '資料結構'});
    await page.locator('#todo-date').fill('2026-10-29');
    await page.locator('#todo-plan').fill('2026-10-27');
    await page.evaluate(() => {window.__failTodoWrite = true;});
    await page.locator('#todo-submit').click();
    await page.locator('#todo-status').getByText('雲端待辦儲存失敗，請重試。').waitFor();
    assert.equal(await page.locator('#todo-text').inputValue(), 'AVL Tree 作業');
    assert.equal((await persisted()).todos.length, 0);
    await page.evaluate(() => {window.__failTodoWrite = false;});
    await page.locator('#todo-submit').click();
    const todoList = page.locator('#todo-list-container');
    await todoList.getByText('AVL Tree 作業', {exact: true}).waitFor();
    assert.equal(await page.locator('#todo-text').inputValue(), '');
    assert.equal((await persisted()).todos.length, 0);
    await todoList.getByRole('button', {name: '編輯'}).click();
    await page.locator('#todo-plan').fill('2026-10-28');
    await page.locator('#todo-submit').click();
    await todoList.getByText(/資料結構.*計畫 2026-10-28.*截止 2026-10-29/).waitFor();
    console.log('PASS: cloud todo failure preserves input, then create and edit preserve the deadline and course.');

    await page.locator('#nav-calendar').click();
    await page.locator('#calendar-today').click();
    await page.locator('#view-btn-year').click();
    assert.match(await page.locator('#calendar-title').innerText(), /2026年/);
    await page.locator('#view-btn-month').click();
    assert.equal(await page.locator('#month-grid').count(), 1);
    await page.locator('#view-btn-week').click();
    assert.match(await page.locator('#calendar-title').innerText(), / - /);
    await page.locator('#view-btn-day').click();
    assert.doesNotMatch(await page.locator('#calendar-view-container').innerText(), /AVL Tree/);
    await page.locator('#calendar-next').click();
    await page.getByRole('button', {name: /計畫.*AVL Tree/}).waitFor();
    await page.locator('#calendar-next').click();
    await page.getByRole('button', {name: /截止.*AVL Tree/}).waitFor();
    await page.locator('#calendar-today').click();
    const addEvent = page.locator('#calendar-add-event');
    await addEvent.click();
    assert.equal(await page.locator('#modal-event-date').inputValue(), '2026-10-27');
    await page.locator('#modal-event-time').fill('10:00');
    await page.locator('#modal-event-title').fill('<img src=x onerror=alert(1)>');
    await page.locator('#modal-event-type').selectOption('task');
    await page.locator('#modal-task-course').selectOption({label: '資料結構'});
    await page.evaluate(() => {window.__failTodoWrite = true;});
    await page.getByRole('button', {name: '儲存行程', exact: true}).click();
    assert.equal(await page.locator('#event-modal').isVisible(), true);
    assert.equal(await page.locator('#modal-event-title').inputValue(), '<img src=x onerror=alert(1)>');
    await page.evaluate(() => {window.__failTodoWrite = false;});
    await page.getByRole('button', {name: '儲存行程', exact: true}).click();
    await page.locator('#event-modal').waitFor({state: 'hidden'});
    assert.equal(await page.locator('#event-modal').isVisible(), false);
    assert.equal(await page.locator('#modal-event-title').inputValue(), '');
    assert.match(await page.locator('#calendar-view-container').innerText(), /<img src=x onerror=alert\(1\)>/);
    assert.equal(await page.locator('#calendar-view-container img').count(), 0);
    assert.equal(await page.locator('#modal-event-repeat option[value=daily]').isDisabled(), true);
    assert.equal(await page.locator('#modal-event-repeat option[value=weekly]').isDisabled(), true);
    const before = await persisted();
    assert.equal(before.todos.length, 0);
    assert.equal(before.calendarEvents.length, 0);
    await addEvent.click();
    await page.locator('#modal-event-time').fill('10:00');
    await page.locator('#modal-event-title').fill('unsupported repeat');
    await page.locator('#modal-event-repeat').evaluate(select => { select.value = 'daily'; });
    await page.getByRole('button', {name: '儲存行程', exact: true}).click();
    assert.deepEqual(await persisted(), before);
    assert.equal(await page.locator('#event-modal').isVisible(), true);
    assert.ok(dialogs.some(message => message.includes('重複排程尚未支援')));
    await page.locator('#event-form [data-close-event]').click();

    await addEvent.click();
    await page.locator('#modal-event-time').fill('10:00');
    await page.locator('#modal-event-title').fill('無科目任務');
    await page.locator('#modal-task-due').fill('2026-10-26');
    await page.locator('#event-submit').click();
    await page.locator('#event-modal').waitFor({state: 'hidden'});
    await page.getByRole('button', {name: /計畫 10:00.*無科目任務/}).waitFor();

    await page.locator('#nav-dashboard').click();
    assert.match(await page.locator('#dash-todo-list').innerText(), /無科目任務.*逾期/s);
    assert.equal(await page.locator('#stat-completed').innerText(), '0 / 3');
    await page.locator('#nav-todos').click();
    const checkbox = todoList.getByRole('checkbox', {name: '完成 無科目任務'});
    await checkbox.click();
    await todoList.locator('input:checked').waitFor();
    assert.equal(await page.locator('#stat-completed').textContent(), '1 / 3');
    assert.doesNotMatch(await page.locator('#dash-todo-list').textContent(), /無科目任務/);
    await page.locator('#nav-calendar').click();
    await page.getByRole('button', {name: /✓.*無科目任務/}).waitFor();
    await page.locator('#nav-todos').click();
    await checkbox.click();
    await todoList.locator('input:checked').waitFor({state: 'detached'});
    assert.equal(await page.locator('#stat-completed').textContent(), '0 / 3');
    assert.match(await page.locator('#dash-todo-list').textContent(), /無科目任務/);
    const unassignedRow = todoList.locator('div[id^="todo-"]').filter({hasText: '無科目任務'});
    await unassignedRow.getByRole('button', {name: '刪除待辦'}).click();
    await unassignedRow.waitFor({state: 'detached'});
    assert.equal(await page.locator('#stat-completed').textContent(), '0 / 2');
    assert.equal((await persisted()).todos.length, 0);
    await page.locator('#nav-calendar').click();
    assert.doesNotMatch(await page.locator('#calendar-view-container').innerText(), /無科目任務/);
    await page.evaluate(() => {
      const key = 'studyhub_local_browser-fixture';
      const original = JSON.parse(localStorage.getItem(key)) || { calendarEvents: [], focusMinutesTotal: 0 };
      original.todos = [{ id: 4000, text: '<b>舊待辦</b>', date: '2026-10-28', time: '09:20', completed: true }];
      localStorage.setItem(key, JSON.stringify(original));
    });
    const beforeImport = await persisted();
    await page.locator('#nav-todos').click();
    await page.locator('#todo-import-open').click();
    await page.getByText('待匯入 1 筆，已核對 0 筆', { exact: false }).waitFor();
    assert.equal(await page.locator('#todo-import-list b').count(), 0);
    assert.match(await page.locator('#todo-import-list').innerText(), /<b>舊待辦<\/b>.*09:20.*已完成/);
    assert.equal(await page.locator('#todo-list-container').getByText('<b>舊待辦</b>').count(), 0);
    await page.locator('#todo-import-confirm').click();
    await page.getByText('已核對 1/1 筆。').waitFor();
    const imported = page.locator('#todo-list-container').getByText('<b>舊待辦</b>');
    assert.equal(await imported.count(), 1);
    assert.equal(await page.locator('#todo-list-container').getByRole('checkbox', { name: '完成 <b>舊待辦</b>' }).isChecked(), true);
    assert.deepEqual(await persisted(), beforeImport);
    await page.locator('#todo-import-open').click();
    assert.equal(await page.locator('#todo-import-confirm').isVisible(), false);
    await page.locator('#todo-import-clear').click();
    await page.getByText('已清除 1 筆', { exact: false }).waitFor();
    assert.deepEqual(await persisted(), { ...beforeImport, todos: [] });
    assert.equal(await imported.count(), 1);
    assert.deepEqual(errors, []);
    console.log('PASS: browser modal retry, calendar, recurrence guard, and local todo import preview, verification and separate cleanup.');

    await page.locator('#nav-pomodoro').click();
    await page.locator('#mode-focus').click();
    await page.evaluate(() => { window.__failTimerWrite = true; });
    await page.locator('#timer-toggle-btn').click();
    await page.getByRole('button', {name: '暫停', exact: true}).waitFor();
    await page.clock.fastForward(1500_000);
    await page.locator('#timer-save-status').getByText(/尚未確認儲存/).waitFor();
    assert.equal((await persisted()).focusMinutesTotal, 0);
    await page.evaluate(() => {window.__failTimerWrite = false;});
    await page.locator('#timer-save-retry').click();
    await page.locator('#timer-history').getByText(/專注 1500 秒/).waitFor();
    assert.equal(await page.locator('#timer-save-retry').isVisible(), false);
    await page.clock.fastForward(60_000);
    assert.equal(await page.locator('#timer-history li').count(), 1);
    assert.equal((await persisted()).focusMinutesTotal, 0);
    await page.locator('#account-toggle').click();
    await page.locator('#logout-button').click();
    await page.locator('#auth-panel').waitFor({state: 'visible'});
    assert.equal(await page.locator('main').isVisible(), false);
    assert.deepEqual(errors, []);
    assert.equal(dialogs.some(message => message.includes('unsupported repeat')), false);
    console.log('PASS: deadline completion, visible retry control, one cloud record and unchanged local minutes, and logout in Chromium.');
    console.log('Scope: local browser interactions with mocked Supabase and production local CSS; no real Auth, RLS, CDN, or full-app RWD claim.');
  } finally {
    await browser.close();
  }
})().catch(error => {console.error(error); process.exitCode = 1;});
