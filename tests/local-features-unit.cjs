const assert = require('node:assert/strict');
const test = require('node:test');
const { mountApp } = require('./app-fixture.cjs');

async function setup(initialData, options) {
  const { initializeApp } = await import('../app.js');
  const cloud = [];
  let failCloud = false;
  const todoService = {
    list: async () => [...cloud],
    async create(values) {
      if (failCloud) throw new Error('network failure');
      const row = { ...values, id: String(cloud.length + 1), completed: false, cloud: true };
      cloud.push(row);
      return row;
    },
    async edit(id, values) {
      const row = cloud.find(todo => todo.id === id);
      Object.assign(row, values);
      return { ...row };
    }
  };
  const h = mountApp(initializeApp, { initialData, todoService, ...options });
  await h.session({ id: 'A' });
  const { get } = h;
  return {
    ...h, cloud,
    failCloud(value) { failCloud = value; },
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

test('failed cloud creation preserves input; retry writes one row and leaves local storage untouched', async () => {
  const h = await setup();
  h.failCloud(true);
  await h.submitTodo();
  assert.equal(h.get('todo-text').value, '今天的作業');
  assert.equal(h.cloud.length, 0);
  assert.equal(h.get('todo-count').textContent, '共 0 項任務');
  h.failCloud(false);
  await h.submitTodo();
  assert.equal(h.cloud.length, 1);
  assert.equal(h.stored.size, 0);
  assert.equal(h.get('todo-text').value, '');
});

test('whitespace-only todos are rejected without storage changes', async () => {
  const h = await setup();
  await h.submitTodo('   ');
  assert.equal(h.cloud.length, 0);
  assert.equal(h.stored.size, 0);
  assert.equal(h.get('todo-text').value, '   ');
});

test('failed completion and deletion retain the previously saved todo', async () => {
  const h = await setup({ todos: [{ id: 1, text: '舊待辦', completed: false }],
    calendarEvents: [], focusMinutesTotal: 0 });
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
    const fail = type === 'task' ? h.failCloud : h.failStorage;
    fail(true);
    await h.submitEvent();
    assert.equal(h.get('event-modal').classList.contains('hidden'), false);
    assert.equal(h.get('modal-event-title').value, '保留這筆行程');
    assert.equal(h.data().todos.length + h.data().calendarEvents.length, 0);
    assert.equal(h.alerts.length, 1);
    assert.match(h.alerts[0], /儲存失敗/);
    fail(false);
    await h.submitEvent();
    const data = h.data();
    assert.equal(data.todos.length, 0);
    assert.equal(h.cloud.length, type === 'task' ? 1 : 0);
    assert.equal(data.calendarEvents.length, type === 'task' ? 0 : 1);
    if (type === 'task') {
      assert.equal(h.get('todo-count').textContent, '共 1 項任務');
      assert.equal(h.get('stat-completed').textContent, '0 / 1');
      assert.doesNotMatch(h.get('dash-todo-list').innerHTML, /保留這筆行程/);
      assert.equal(h.get('calendar-view-container').children[0].children[1].textContent,
        '○ 計畫 10:00 · 保留這筆行程');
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
  assert.equal(section.children[1].textContent, '✓ 09:30 <img src=x onerror=alert(1)> · 本機');
  assert.match(section.children[1].className, /line-through/);
  assert.equal(section.children[1].innerHTML, '');
  assert.equal(h.renderDay('2026-10-29').children[0].children[1].textContent, '當日沒有待辦事項。');
});

test('focus completes at its deadline despite delayed callbacks without changing legacy minutes', async () => {
  const h = await setup({ focusMinutesTotal: 12 });
  await h.click('timer-toggle-btn');
  await h.advance(1499_000);
  assert.equal(h.get('timer-display').textContent, '00:01');
  await h.advance(2500);
  assert.equal(h.get('timer-toggle-btn').textContent, '開始專注');
  assert.equal(h.data().focusMinutesTotal, 12);
  await h.click('timer-history-reload');
  assert.equal(h.get('timer-history').children.length, 1);
  assert.match(h.get('timer-history').children[0].children[1].textContent, /專注 1500 秒/);
  assert.equal(h.get('stat-focus-time').textContent, '25 分 0 秒');
  assert.equal(h.get('stat-focus-local').textContent, '12 分鐘');
  assert.equal(h.get('daily-goal-detail').textContent, '今日有效專注 1500 秒');
});

test('dashboard clears the other account total, ignores late responses and retries failures', async () => {
  const { initializeApp } = await import('../app.js');
  let completeA;
  const pendingA = new Promise(resolve => { completeA = resolve; });
  let signalA;
  let failB = true;
  const h = mountApp(initializeApp, {
    initialData: { focusMinutesTotal: 12 },
    timerService: {
      read: async () => ({ active: null, server_now: new Date().toISOString() }),
      history: async () => [],
      async total(userId, signal) {
        if (userId === 'A') {
          if (signalA) return 720;
          signalA = signal;
          return pendingA;
        }
        if (failB) throw new Error('offline');
        return 67;
      }
    }
  });
  const loginA = h.session({ id: 'A' });
  assert.equal(h.get('stat-focus-local').textContent, '12 分鐘');
  const loginB = h.session({ id: 'B' });
  assert.equal(signalA.aborted, true);
  assert.equal(h.get('stat-focus-time').textContent, '—');
  assert.equal(h.get('stat-focus-local').textContent, '0 分鐘');
  await loginB;
  assert.match(h.get('stat-focus-status').textContent, /無法讀取/);
  assert.equal(h.get('stat-focus-retry').hidden, false);
  failB = false;
  await h.click('stat-focus-retry');
  assert.equal(h.get('stat-focus-time').textContent, '1 分 7 秒');
  assert.equal(h.get('stat-focus-retry').hidden, true);
  completeA(900);
  await loginA;
  assert.equal(h.get('stat-focus-time').textContent, '1 分 7 秒');
});

test('an expired timer can finish while the history request is still pending', async () => {
  const { initializeApp } = await import('../app.js');
  let resolveHistory;
  const history = new Promise(resolve => { resolveHistory = resolve; });
  const changes = [];
  const clock = '2026-10-27T08:00:00Z';
  const h = mountApp(initializeApp, {
    timerService: {
      read: async () => ({ server_now: clock, active: { id: 'focus', revision: 3, mode: 'focus',
        active_ms: 0, running_since: '2026-10-27T07:34:00Z' } }),
      history: () => history,
      async change(request) {
        changes.push(request);
        return { server_now: clock, active: null };
      }
    }
  });
  const signingIn = h.session({ id: 'A' });
  try {
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(changes, [{ type: 'change', id: 'focus', revision: 3, action: 'expire' }]);
    assert.equal(h.get('timer-display').textContent, '25:00');
  } finally {
    resolveHistory([]);
    await signingIn;
  }
});

test('free timer excludes the paused duration and logout clears the previous account', async () => {
  const h = await setup();
  await h.click('mode-free');
  await h.click('timer-toggle-btn');
  await h.advance(3250);
  await h.click('timer-toggle-btn');
  await h.advance(120_000);
  assert.equal(h.get('timer-display').textContent, '00:03');
  await h.click('timer-toggle-btn');
  await h.advance(2750);
  await h.click('timer-finish-btn');
  await h.click('timer-history-reload');
  assert.match(h.get('timer-history').children[0].children[1].textContent, /專注 6 秒/);
  await h.session(null);
  await h.session({ id: 'B' });
  assert.equal(h.get('timer-toggle-btn').textContent, '開始專注');
  assert.equal(h.get('timer-history').children.length, 0);
});

test('reset discards the active timer and a completed break creates no study record', async () => {
  const h = await setup();
  await h.click('timer-toggle-btn');
  await h.advance(1000);
  await h.click('timer-reset-btn');
  await h.click('mode-break');
  assert.equal(h.get('timer-toggle-btn').textContent, '開始休息');
  await h.click('timer-toggle-btn');
  await h.advance(300_000);
  await h.click('timer-history-reload');
  assert.equal(h.get('timer-history').children.length, 0);
  assert.equal(h.data().focusMinutesTotal, 0);
});

test('moving a plan keeps its deadline and links both dates to the same task', async () => {
  const courses = [{ id: 'ds', name: '資料結構' }];
  const h = await setup(undefined, { courseService: { list: async () => courses } });
  const { get } = h;
  get('todo-course').value = 'ds';
  get('todo-plan').value = '2026-10-27';
  await h.submitTodo('AVL Tree 作業', '2026-10-29');
  assert.equal(h.cloud[0].courseId, 'ds');
  assert.equal(get('stat-completed').textContent, '0 / 1');
  assert.match(get('dash-todo-list').innerHTML, /截止 2026-10-29/);
  await h.renderDay('2026-10-27').children[0].children[1].fire('click');
  courses[0].name = '進階資料結構';
  courses[0].deleted_at = '2026-10-27';
  await h.click('course-reload');
  assert.equal(get('todo-course').value, 'ds');
  assert.ok(get('todo-course').children.some(option => option.textContent === '進階資料結構（已封存）'));
  assert.ok(!get('modal-task-course').children.some(option => option.value === 'ds'));
  get('todo-plan').value = '2026-10-28';
  await h.submit('todo-form');
  assert.equal(h.cloud[0].date, '2026-10-29');
  assert.equal(h.cloud[0].courseId, 'ds');
  assert.match(get('todo-list-container').children[0].children[1].children[0].textContent, /計畫 2026-10-28.*截止 2026-10-29/);
  assert.match(h.renderDay('2026-10-27').children[0].children[1].textContent, /沒有待辦/);
  assert.match(h.renderDay('2026-10-28').children[0].children[1].textContent, /計畫 · AVL Tree/);
  assert.match(h.renderDay('2026-10-29').children[0].children[1].textContent, /截止 · AVL Tree/);
});

test('failed reads retry and an older list cannot overwrite an overlapping create', async () => {
  const { initializeApp } = await import('../app.js');
  let finishList;
  let reads = 0;
  const h = mountApp(initializeApp, { todoService: {
    async list() {
      if (++reads === 1) throw new Error('offline');
      return new Promise(resolve => { finishList = resolve; });
    },
    async create(values) { return { ...values, id: 'new', cloud: true }; }
  } });
  await h.session({ id: 'A' });
  assert.equal(h.get('todo-reload').hidden, false);
  const pending = h.click('todo-reload');
  h.get('todo-text').value = 'created while loading';
  await h.submit('todo-form');
  finishList([]);
  await pending;
  assert.equal(h.get('todo-count').textContent, '共 1 項任務');
  assert.equal(h.get('todo-reload').hidden, true);
});

test('late reads and modal writes from account A cannot change account B forms or list', async () => {
  let finishList, finishWrite;
  let reads = 0;
  const { initializeApp } = await import('../app.js');
  const h = mountApp(initializeApp, { todoService: {
    async list() {
      if (++reads === 1) return new Promise(resolve => { finishList = resolve; });
      return [];
    },
    async create(values) {
      return new Promise(resolve => {
        finishWrite = () => resolve({ ...values, id: 'a-write', cloud: true });
      });
    }
  } });
  const sessionA = h.session({ id: 'A' });
  h.get('modal-event-type').value = 'task';
  h.get('modal-event-repeat').value = 'once';
  h.get('modal-event-title').value = 'A modal';
  const write = h.submit('event-form');
  await h.session({ id: 'B' });
  h.get('todo-text').value = 'B task';
  h.get('modal-event-title').value = 'B modal';
  h.get('event-modal').classList.remove('hidden');
  finishWrite();
  finishList([{ id: 'a-read', text: 'A task', cloud: true }]);
  await Promise.all([sessionA, write]);
  assert.equal(h.get('todo-count').textContent, '共 0 項任務');
  assert.equal(h.get('todo-text').value, 'B task');
  assert.equal(h.get('modal-event-title').value, 'B modal');
  assert.equal(h.get('event-modal').classList.contains('hidden'), false);
});

test('dashboard shows the earliest three unfinished deadlines and calendar merges matching dates', async () => {
  const rows = [
    { id: 'third', text: '第三筆', date: '2026-10-29' },
    { id: 'complete', text: '已完成', date: '2026-10-24', completed: true },
    { id: 'late', text: '逾期待辦', date: '2026-10-26' },
    { id: 'same', text: '同日任務', date: '2026-10-27', plannedDate: '2026-10-27', time: '10:00' },
    { id: 'fourth', text: '第四筆', date: '2026-10-30' },
    { id: 'no-deadline', text: '無截止日' }
  ].map(todo => ({ cloud: true, ...todo }));
  const h = await setup(undefined, { todoService: { list: async () => rows } });
  const preview = h.get('dash-todo-list').innerHTML;
  assert.match(preview, /逾期待辦.*逾期.*同日任務.*第三筆/s);
  assert.doesNotMatch(preview, /已完成|第四筆|無截止日/);
  assert.equal(h.get('stat-completed').textContent, '1 / 6');
  const day = h.renderDay('2026-10-27').children[0];
  assert.equal(day.children.length, 2);
  assert.equal(day.children[1].textContent, '○ 計畫 10:00／截止 · 同日任務');
});
