const assert = require('node:assert/strict');
const test = require('node:test');
const { mountApp } = require('./app-fixture.cjs');

const first = { id: 1001, text: '  已完成的功課 <b>  ', date: '2026-12-03', time: '08:09', completed: true };
const second = { id: 1002, text: '下一份功課', date: '2026-12-04', completed: false };
const invalid = { id: 1003, text: '無效日期', date: '2026-02-30', completed: false };
const initialData = {
  todos: [first, second, invalid],
  calendarEvents: [{ id: 1001, title: '行事曆活動', date: '2026-12-03' }],
  focusMinutesTotal: 25,
  extra: { retained: true }
};

async function mount(todoService) {
  const { initializeApp } = await import('../app.js');
  return mountApp(initializeApp, { initialData, todoService });
}

function cloudFixture() {
  const rows = new Map();
  const writes = [];
  return {
    rows, writes,
    async list(userId) {
      return [...rows.values()].filter(row => row.userId === userId);
    },
    async importLegacy({ sourceId, todo }, userId) {
      writes.push({ sourceId, userId });
      const key = userId + '/' + sourceId;
      if (!rows.has(key)) rows.set(key, {
        id: key, userId, legacySourceId: sourceId, text: todo.text, date: todo.date,
        dueTime: todo.time, completed: todo.completed, cloud: true
      });
    }
  };
}

test('previews before writing, preserves fields and storage, and verifies reruns and cleanup', async () => {
  const cloud = cloudFixture();
  const h = await mount(cloud);
  await h.session({ id: 'A' });
  await h.click('todo-import-open');
  assert.equal(cloud.writes.length, 0);
  assert.match(h.get('todo-import-summary').textContent, /待匯入 2 筆，已核對 0 筆.*1 筆/);
  assert.match(h.get('todo-import-list').children[0].textContent, /<b>.*2026-12-03 08:09.*已完成/);
  await h.click('todo-import-confirm');
  assert.match(h.get('todo-import-status').textContent, /已核對 2\/2/);
  const row = cloud.rows.get('A/number:1001');
  assert.deepEqual([row.text, row.date, row.dueTime, row.completed], [first.text, first.date, first.time, true]);
  assert.deepEqual(h.data(), initialData);
  assert.equal(h.get('todo-list-container').children.length, 3);
  assert.equal(h.get('todo-list-container').children.filter(row => row.id).length, 2);

  await h.session(null);
  await h.session({ id: 'A' });
  await h.click('todo-import-open');
  assert.equal(h.get('todo-import-confirm').hidden, true);
  await h.click('todo-import-confirm');
  assert.equal(cloud.writes.length, 2);
  // A local edit made after preview must survive even if its original ID was verified.
  h.stored.set('studyhub_local_A', JSON.stringify({
    ...initialData, todos: [first, { ...second, text: '另一分頁已修改' }, invalid], focusMinutesTotal: 50
  }));
  await h.click('todo-import-clear');
  assert.deepEqual(h.data(), {
    ...initialData, todos: [{ ...second, text: '另一分頁已修改' }, invalid], focusMinutesTotal: 50
  });
});

test('reconciles partial failure and lost responses before retrying', async () => {
  const cloud = cloudFixture();
  const insert = cloud.importLegacy;
  let fail = true;
  cloud.importLegacy = async (item, userId) => {
    if (fail && item.todo.id === second.id) throw new Error('request failed before commit');
    await insert(item, userId);
    if (fail) throw new Error('response lost after commit');
  };
  const h = await mount(cloud);
  await h.session({ id: 'A' });
  await h.click('todo-import-open');
  await h.click('todo-import-confirm');
  assert.match(h.get('todo-import-status').textContent, /已核對 1\/2.*重試/);
  assert.equal(h.get('todo-list-container').children.length, 3);
  fail = false;
  await h.click('todo-import-confirm');
  assert.match(h.get('todo-import-status').textContent, /已核對 1\/1/);
  assert.equal(cloud.rows.size, 2);
  assert.equal(cloud.writes.length, 2);
  assert.deepEqual(h.data(), initialData);
});

test('switching accounts closes preview and stops old work from writing or updating the new account', async () => {
  const cloud = cloudFixture();
  const insert = cloud.importLegacy;
  let release;
  const paused = new Promise(resolve => { release = resolve; });
  cloud.importLegacy = async (item, userId) => {
    if (userId === 'A') await paused;
    await insert(item, userId);
  };
  const h = await mount(cloud);
  const bData = { todos: [{ ...first, text: 'B 的待辦' }] };
  h.stored.set('studyhub_local_B', JSON.stringify(bData));
  h.stored.set('studyhub_local_another', JSON.stringify({ todos: [second] }));
  await h.session({ id: 'A' });
  await h.click('todo-import-open');
  const oldImport = h.click('todo-import-confirm');
  await h.session({ id: 'B' });
  assert.equal(h.get('todo-import-panel').hidden, true);
  await h.click('todo-import-open');
  assert.match(h.get('todo-import-list').children[0].textContent, /B 的待辦/);
  assert.equal(h.get('todo-import-list').children.length, 1);
  await h.click('todo-import-confirm');
  release();
  await oldImport;
  assert.deepEqual([...cloud.rows.keys()].sort(), ['A/number:1001', 'B/number:1001']);
  assert.match(h.get('todo-import-status').textContent, /已核對 1\/1/);
  assert.deepEqual(h.data('B'), bData);
});

test('two tabs can confirm the same preview and both reconcile one copy of each task', async () => {
  const cloud = cloudFixture();
  const a = await mount(cloud);
  const b = await mount(cloud);
  await Promise.all([a.session({ id: 'A' }), b.session({ id: 'A' })]);
  await Promise.all([a.click('todo-import-open'), b.click('todo-import-open')]);
  await Promise.all([a.click('todo-import-confirm'), b.click('todo-import-confirm')]);
  assert.equal(cloud.writes.length, 4);
  assert.equal(cloud.rows.size, 2);
  for (const tab of [a, b]) {
    assert.match(tab.get('todo-import-status').textContent, /已核對 2\/2/);
    assert.equal(tab.get('todo-list-container').children.filter(row => row.id).length, 2);
    assert.deepEqual(tab.data(), initialData);
  }
});

test('without a successful cloud read, cleanup stays unavailable and confirming again is safe', async () => {
  const cloud = cloudFixture();
  const list = cloud.list;
  let offline = false;
  cloud.list = userId => {
    if (offline) throw new Error('read failed');
    return list(userId);
  };
  const h = await mount(cloud);
  await h.session({ id: 'A' });
  await h.click('todo-import-open');
  offline = true;
  await h.click('todo-import-confirm');
  assert.match(h.get('todo-import-status').textContent, /無法核對/);
  assert.equal(h.get('todo-import-clear').hidden, true);
  assert.deepEqual(h.data(), initialData);
  offline = false;
  await h.click('todo-import-confirm');
  assert.equal(cloud.writes.length, 4);
  assert.equal(cloud.rows.size, 2);
  assert.match(h.get('todo-import-status').textContent, /已核對 2\/2/);
});
