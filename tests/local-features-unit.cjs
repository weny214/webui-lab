const assert = require('node:assert/strict');
const test = require('node:test');
const { mountApp } = require('./app-fixture.cjs');

async function setup(initialData) {
  const { initializeApp } = await import('../app.js');
  const h = mountApp(initializeApp, { initialData });
  await h.session({ id: 'A' });
  const { get } = h;
  return {
    ...h,
    submitTodo(text = '今天的作業', date = '2026-10-27') {
      get('todo-text').value = text;
      get('todo-date').value = date;
      return h.submit('todo-form');
    },
    toggleTodo() {
      const checkbox = get('todo-list-container').children[0].children[0].children[0];
      checkbox.checked = !checkbox.checked;
      return checkbox.fire('change');
    },
    deleteTodo() {
      return get('todo-list-container').children[0].children[1].children[1].fire('click');
    },
    prepareEvent(type = 'event', repeat = 'once') {
      h.click('nav-calendar');
      h.click('view-btn-day');
      const container = get('calendar-view-container');
      const slot = { dataset: { date: '2026-10-27', time: '10:00' } };
      container.children[1].append(slot);
      container.fire('click', { target: { closest: () => slot } });
      get('modal-event-title').value = '保留這筆行程';
      get('modal-event-type').value = type;
      get('modal-event-repeat').value = repeat;
    },
    submitEvent() { return h.submit('event-form'); },
    renderDay(date) {
      const offset = Number(date.slice(-2)) - 27;
      h.click('nav-calendar');
      h.click('view-btn-day');
      h.click('calendar-today');
      for (let day = 0; day < offset; day++) h.click('calendar-next');
      return get('calendar-view-container');
    }
  };
}

test('failed todo creation preserves input and committed state; retry creates one item', async () => {
  const h = await setup();
  h.failStorage(true);
  h.submitTodo();
  assert.equal(h.get('todo-text').value, '今天的作業');
  assert.equal(h.get('todo-form').resetCount, 0);
  assert.equal(h.data().todos.length, 0);
  assert.equal(h.stored.size, 0);
  assert.equal(h.get('todo-count').textContent, '共 0 項任務');
  h.failStorage(false);
  h.submitTodo();
  assert.equal(h.data().todos.length, 1);
  assert.equal(JSON.parse(h.stored.get('studyhub_local_A')).todos.length, 1);
  assert.equal(h.get('todo-text').value, '');
});

test('whitespace-only todos are rejected without storage changes', async () => {
  const h = await setup();
  h.submitTodo('   ');
  assert.equal(h.data().todos.length, 0);
  assert.equal(h.stored.size, 0);
  assert.equal(h.get('todo-form').resetCount, 0);
});

test('failed completion and deletion retain the previously saved todo', async () => {
  const h = await setup();
  h.submitTodo();
  const saved = h.stored.get('studyhub_local_A');
  const row = h.get('todo-list-container').children[0];
  h.failStorage(true);
  h.toggleTodo();
  assert.equal(h.data().todos[0].completed, false);
  assert.equal(h.get('todo-list-container').children[0], row);
  assert.equal(row.children[0].children[0].checked, false);
  h.deleteTodo();
  assert.equal(h.data().todos.length, 1);
  assert.equal(h.stored.get('studyhub_local_A'), saved);
  h.failStorage(false);
  h.toggleTodo();
  assert.equal(h.data().todos[0].completed, true);
  h.deleteTodo();
  assert.equal(h.data().todos.length, 0);
});

for (const type of ['task', 'event', 'course']) {
  test(`failed ${type} submission keeps the modal open and retry saves exactly once`, async () => {
    const h = await setup();
    h.prepareEvent(type);
    h.failStorage(true);
    h.submitEvent();
    assert.equal(h.get('event-modal').classList.contains('hidden'), false);
    assert.equal(h.get('modal-event-title').value, '保留這筆行程');
    assert.equal(h.data().todos.length + h.data().calendarEvents.length, 0);
    assert.equal(h.alerts.length, 1);
    assert.match(h.alerts[0], /儲存失敗/);
    h.failStorage(false);
    h.submitEvent();
    const data = JSON.parse(h.stored.get('studyhub_local_A'));
    assert.equal(data.todos.length, type === 'task' ? 1 : 0);
    assert.equal(data.calendarEvents.length, type === 'task' ? 0 : 1);
    if (type === 'task') {
      assert.equal(h.get('todo-count').textContent, '共 1 項任務');
      assert.equal(h.get('stat-completed').textContent, '0 / 1');
      assert.match(h.get('dash-todo-list').innerHTML, /保留這筆行程/);
      assert.equal(h.get('calendar-view-container').children[0].children[1].textContent,
        '○ 10:00 保留這筆行程');
    }
    assert.equal(h.get('event-modal').classList.contains('hidden'), true);
    assert.equal(h.get('modal-event-title').value, '');
  });
}

test('unsupported recurrence is rejected for every event type; legacy data stays intact', async () => {
  const legacy = { id: 1, title: '舊行程', date: '2026-10-27', time: '10:00', repeat: 'daily' };
  const h = await setup({ calendarEvents: [legacy] });
  for (const type of ['task', 'event', 'course']) {
    for (const repeat of ['daily', 'weekly']) {
      h.prepareEvent(type, repeat);
      h.submitEvent();
      assert.equal(h.get('event-modal').classList.contains('hidden'), false);
      assert.match(h.alerts.at(-1), /尚未支援/);
    }
  }
  assert.deepEqual(h.data(), { calendarEvents: [legacy] });
  assert.equal(h.get('todo-count').textContent, '共 0 項任務');
});

test('day view shows only that day’s todos with text nodes, time and completion state', async () => {
  const h = await setup({
    todos: [
      { id: 1, text: '<img src=x onerror=alert(1)>', date: '2026-10-27', time: '09:30', completed: true },
      { id: 2, text: '明天的作業', date: '2026-10-28', completed: false }
    ]
  });
  const section = h.renderDay('2026-10-27').children[0];
  assert.equal(section.children[0].textContent, '當日待辦');
  assert.equal(section.children.length, 2);
  assert.equal(section.children[1].textContent, '✓ 09:30 <img src=x onerror=alert(1)>');
  assert.match(section.children[1].className, /line-through/);
  assert.equal(section.children[1].innerHTML, '');
  assert.equal(h.renderDay('2026-10-29').children[0].children[1].textContent, '當日沒有待辦事項。');
});

test('focus completes at its deadline despite delayed callbacks and credits only once', async () => {
  const h = await setup();
  h.click('timer-toggle-btn');
  h.advance(1499_000);
  assert.equal(h.get('timer-display').textContent, '00:01');
  assert.equal(h.data().focusMinutesTotal, 0);
  h.advance(1000);
  assert.equal(h.get('timer-display').textContent, '00:00');
  assert.equal(h.data().focusMinutesTotal, 25);
  assert.equal(h.get('timer-toggle-btn').textContent, '開始專注');
  h.advance(60_000);
  assert.equal(h.data().focusMinutesTotal, 25);
  h.click('timer-toggle-btn');
  assert.equal(h.get('timer-display').textContent, '25:00');
  assert.equal(h.data().focusMinutesTotal, 25);
});

test('pause preserves fractional remaining time and excludes the paused duration', async () => {
  const h = await setup();
  h.click('timer-toggle-btn');
  h.advance(3250);
  h.click('timer-toggle-btn');
  h.advance(120_000);
  assert.equal(h.get('timer-display').textContent, '24:57');
  h.click('timer-toggle-btn');
  h.advance(1496_000);
  assert.equal(h.get('timer-display').textContent, '00:01');
  assert.equal(h.data().focusMinutesTotal, 0);
  h.advance(750);
  assert.equal(h.data().focusMinutesTotal, 25);
});

test('reset cancels the active timer; breaks never credit focus minutes', async () => {
  const h = await setup();
  h.click('timer-toggle-btn');
  h.advance(1000);
  h.click('timer-reset-btn');
  h.advance(1500_000);
  assert.equal(h.get('timer-display').textContent, '25:00');
  assert.equal(h.data().focusMinutesTotal, 0);
  h.click('mode-break');
  assert.equal(h.get('timer-toggle-btn').textContent, '開始休息');
  h.click('timer-toggle-btn');
  h.advance(300_000);
  assert.equal(h.get('timer-display').textContent, '00:00');
  assert.equal(h.data().focusMinutesTotal, 0);
});

test('unsaved focus progress remains retryable without duplicate credit', async () => {
  const h = await setup();
  h.failStorage(true);
  h.click('timer-toggle-btn');
  h.advance(1500_000);
  assert.equal(h.data().focusMinutesTotal, 0);
  assert.equal(h.get('stat-focus-time').textContent, '0 分鐘');
  assert.match(h.get('timer-save-status').textContent, /25 分鐘尚未儲存/);
  assert.equal(h.get('timer-save-retry').hidden, false);
  assert.match(h.get('timer-save-status').textContent, /尚未儲存/);
  assert.equal(h.alerts.length, 1);
  h.click('timer-save-retry');
  assert.equal(h.get('timer-save-retry').hidden, false);
  h.failStorage(false);
  h.click('timer-save-retry');
  h.click('timer-save-retry');
  assert.equal(h.data().focusMinutesTotal, 25);
  assert.equal(h.get('timer-save-status').textContent, '');
  assert.equal(h.get('timer-save-retry').hidden, true);
  assert.equal(JSON.parse(h.stored.get('studyhub_local_A')).focusMinutesTotal, 25);
});

test('logout cancels the timer and does not carry pending minutes to another account', async () => {
  const h = await setup();
  h.failStorage(true);
  h.click('timer-toggle-btn');
  h.advance(1500_000);
  assert.match(h.get('timer-save-status').textContent, /25 分鐘尚未儲存/);
  h.click('timer-toggle-btn');
  await h.session(null);
  h.failStorage(false);
  await h.session({ id: 'B' });
  h.advance(1500_000);
  assert.equal(h.get('timer-toggle-btn').textContent, '開始專注');
  assert.equal(h.data('B').focusMinutesTotal, 0);
  assert.equal(h.get('timer-save-status').textContent, '');
  assert.equal(h.get('timer-save-retry').hidden, true);
  h.click('timer-save-retry');
  assert.equal(h.stored.has('studyhub_local_B'), false);
});
