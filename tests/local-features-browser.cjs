const assert = require('node:assert/strict');
const fs = require('node:fs');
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
        const rows = [];
        return {
        auth: {
          onAuthStateChange(cb) {setTimeout(() => cb('INITIAL_SESSION', {user: {id: 'browser-fixture', email: 'fixture@example.invalid'}}), 0);},
          async signOut() {return {};}
        },
        from() {
          function result(row) { return { select() { return { async single() { return { data: { ...row } }; } }; } }; }
          return {
            select() { return { async order() { return { data: rows.map(row => ({ ...row })) }; } }; },
            insert(values) { const row = { id: String(rows.length + 1), ...values }; rows.push(row); return result(row); },
            update(values) { return { eq(_field, id) { return result(Object.assign(rows.find(row => row.id === id), values)); } }; }
          };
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
    await page.clock.install({time: new Date('2026-10-27T12:00:00')});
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
    await card.getByRole('button', { name: '刪除' }).click();
    await card.waitFor({ state: 'detached' });
    console.log('PASS: HTML validation and real course form create, edit and soft-delete with a mock service.');

    await page.locator('#nav-todos').click();
    await page.locator('#todo-text').fill('browser task');
    await page.locator('#todo-date').fill('2026-10-27');
    await page.evaluate(() => {window.__failLocalStorage = true;});
    await page.getByRole('button', {name: '新增任務', exact: true}).click();
    assert.equal(await page.locator('#todo-text').inputValue(), 'browser task');
    assert.equal((await persisted()).todos.length, 0);
    await page.evaluate(() => {window.__failLocalStorage = false;});
    await page.getByRole('button', {name: '新增任務', exact: true}).click();
    assert.equal(await page.locator('#todo-text').inputValue(), '');
    assert.equal((await persisted()).todos.length, 1);
    await page.evaluate(() => {window.__failLocalStorage = true;});
    await page.locator('#todo-list-container input[type=checkbox]').click();
    assert.equal(await page.locator('#todo-list-container input[type=checkbox]').isChecked(), false);
    console.log('PASS: real todo form preserves failed input, resets after success, and reverts a failed checkbox toggle.');

    await page.locator('#nav-calendar').click();
    await page.locator('#calendar-today').click();
    await page.locator('#view-btn-year').click();
    assert.match(await page.locator('#calendar-title').innerText(), /2026年/);
    await page.locator('#view-btn-month').click();
    assert.equal(await page.locator('#month-grid').count(), 1);
    await page.locator('#view-btn-week').click();
    assert.match(await page.locator('#calendar-title').innerText(), / - /);
    await page.locator('#view-btn-day').click();
    const slot = page.locator('#calendar-view-container [data-time="10:00"]');
    await slot.click();
    assert.equal(await page.locator('#modal-event-date').inputValue(), '2026-10-27');
    assert.equal(await page.locator('#modal-event-time').inputValue(), '10:00');
    await page.locator('#modal-event-title').fill('<img src=x onerror=alert(1)>');
    await page.locator('#modal-event-type').selectOption('task');
    await page.getByRole('button', {name: '儲存行程', exact: true}).click();
    assert.equal(await page.locator('#event-modal').isVisible(), true);
    assert.equal(await page.locator('#modal-event-title').inputValue(), '<img src=x onerror=alert(1)>');
    await page.evaluate(() => {window.__failLocalStorage = false;});
    await page.getByRole('button', {name: '儲存行程', exact: true}).click();
    assert.equal(await page.locator('#event-modal').isVisible(), false);
    assert.equal(await page.locator('#modal-event-title').inputValue(), '');
    assert.match(await page.locator('#calendar-view-container').innerText(), /browser task/);
    assert.match(await page.locator('#calendar-view-container').innerText(), /<img src=x onerror=alert\(1\)>/);
    assert.equal(await page.locator('#calendar-view-container img').count(), 0);
    assert.equal(await page.locator('#modal-event-repeat option[value=daily]').isDisabled(), true);
    assert.equal(await page.locator('#modal-event-repeat option[value=weekly]').isDisabled(), true);
    const before = await persisted();
    assert.equal(before.todos.length, 2);
    assert.equal(before.calendarEvents.length, 0);
    await slot.click();
    await page.locator('#modal-event-title').fill('unsupported repeat');
    await page.locator('#modal-event-repeat').evaluate(select => { select.value = 'daily'; });
    await page.getByRole('button', {name: '儲存行程', exact: true}).click();
    assert.deepEqual(await persisted(), before);
    assert.equal(await page.locator('#event-modal').isVisible(), true);
    assert.ok(dialogs.some(message => message.includes('重複排程尚未支援')));
    await page.locator('#event-form [data-close-event]').click();

    await page.locator('#nav-dashboard').click();
    assert.match(await page.locator('#dash-todo-list').innerText(), /browser task/);
    assert.equal(await page.locator('#stat-completed').innerText(), '0 / 2');
    await page.locator('#nav-todos').click();
    const checkboxes = page.locator('#todo-list-container input[type=checkbox]');
    await checkboxes.first().check();
    assert.equal((await persisted()).todos[0].completed, true);
    await page.getByRole('button', {name: '刪除待辦'}).first().click();
    assert.equal((await persisted()).todos.length, 1);
    console.log('PASS: actual modal retry saves once, day view renders todos as text, and recurrence is disabled and guarded.');

    await page.locator('#nav-pomodoro').click();
    await page.locator('#mode-focus').click();
    await page.evaluate(() => { window.__failLocalStorage = true; });
    await page.locator('#timer-toggle-btn').click();
    await page.clock.fastForward(1500_000);
    assert.equal(await page.locator('#timer-display').innerText(), '00:00');
    assert.equal(await page.locator('#timer-save-retry').isVisible(), true);
    assert.equal((await persisted()).focusMinutesTotal, 0);
    assert.match(await page.locator('#timer-save-status').innerText(), /25 分鐘尚未儲存/);
    await page.evaluate(() => {window.__failLocalStorage = false;});
    await page.locator('#timer-save-retry').click();
    assert.equal((await persisted()).focusMinutesTotal, 25);
    assert.equal(await page.locator('#timer-save-status').textContent(), '');
    assert.equal(await page.locator('#timer-save-retry').isVisible(), false);
    await page.clock.fastForward(60_000);
    assert.equal((await persisted()).focusMinutesTotal, 25);
    await page.locator('#account-toggle').click();
    await page.locator('#logout-button').click();
    assert.equal(await page.locator('#auth-panel').isVisible(), true);
    assert.equal(await page.locator('main').isVisible(), false);
    assert.deepEqual(errors, []);
    assert.equal(dialogs.some(message => message.includes('unsupported repeat')), false);
    console.log('PASS: deadline completion, visible retry control, one-time persisted credit, and logout in Chromium.');
    console.log('Scope: local browser interactions with mocked Supabase and production local CSS; no real Auth, RLS, CDN, or full-app RWD claim.');
  } finally {
    await browser.close();
  }
})().catch(error => {console.error(error); process.exitCode = 1;});
