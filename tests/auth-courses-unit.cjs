const assert = require('node:assert/strict');
const test = require('node:test');
const { mountApp } = require('./app-fixture.cjs');

test('cloud course forms, logout, local isolation and stale course reads', async () => {
  const { initializeApp } = await import('../app.js');
  let owner = 'A', rows = [], fail = false, pending = null, counter = 0;
  const courseService = {
    list: async () => pending ? await pending : rows.filter(r => r.user_id === owner).map(r => ({ ...r })),
    create: async (user_id, values) => {
      if (fail) throw new Error('network failure');
      const row = { ...values, user_id, id: String(++counter), deleted_at: null };
      rows.push(row);
      return { ...row };
    },
    update: async (id, values) => {
      if (fail) throw new Error('network failure');
      const row = rows.find(r => r.id === id && r.user_id === owner);
      if (!row) throw new Error('not found');
      Object.assign(row, values);
      return { ...row };
    }
  };

  const h = mountApp(initializeApp, { courseService });
  const { get, gated } = h;

  function check(condition, message) {
    if (!condition) throw new Error(message);
  }

  await h.session({ id: 'A', email: 'a@example.com' });
  check(gated.every(e => !e.hidden), 'login gate');

  get('course-name').value = '<img src=x onerror=alert(1)>';
  get('course-color').value = '#8D7B68';
  get('course-teacher').value = '老師';
  get('course-classroom').value = '科三209';
  await h.submit('course-form');
  check(rows.length === 1, 'insert cloud');
  check(get('course-list-container').children[0].children[0].textContent === '<img src=x onerror=alert(1)>', 'text node rendering');

  await get('course-list-container').children[0].children[2].fire('click');
  get('course-name').value = 'OS';
  await h.submit('course-form');
  check(rows[0].name === 'OS', 'edit cloud');

  fail = true;
  get('course-name').value = 'keep input';
  await h.submit('course-form');
  check(get('course-name').value === 'keep input', 'failed save preserves input');
  check(get('course-status').textContent.includes('失敗'), 'failed save status');
  fail = false;

  get('todo-text').value = 'private A';
  get('todo-date').value = '2026-10-28';
  await h.submit('todo-form');
  get('calendar-view-container').textContent = 'private calendar';
  await h.session(null);
  check(gated.every(e => e.hidden), 'logout gate');
  check(get('calendar-view-container').textContent === '', 'logout calendar cleared');

  owner = 'B';
  await h.session({ id: 'B', email: 'b@example.com' });
  check(get('course-list-container').children.length === 0, 'B courses separate');
  check(get('todo-count').textContent === '共 0 項任務', 'B local data separate');

  owner = 'A';
  await h.session({ id: 'A' });
  check(get('todo-list-container').children[0].children[0].children[1].textContent === 'private A', 'A local data restored');

  await get('course-list-container').children[0].children[3].fire('click');
  check(!!rows[0].deleted_at, 'soft delete cloud');
  check(get('course-list-container').children.length === 0, 'soft delete hides active card');

  await h.session(null);
  let resolve;
  pending = new Promise(r => { resolve = r; });
  const oldRequest = h.session({ id: 'A' });
  await h.session(null);
  pending = null;
  owner = 'B';
  await h.session({ id: 'B', email: 'b@example.com' });
  resolve([{ id: 'old', name: 'stale A', user_id: 'A' }]);
  await oldRequest;
  check(get('course-list-container').children.length === 0, 'stale response rejected');
  check(get('account-email').textContent === 'b@example.com', 'stale response preserves user');

});

test('registration keeps the deployment subpath and initialization subscribes once', async () => {
  const { initializeApp } = await import('../app.js');
  let subscriptions = 0;
  let redirect;
  const h = mountApp(initializeApp, {
    pageUrl: 'https://example.invalid/teacher/study-hub/index.html?demo=1',
    auth: {
      onAuthStateChange() { subscriptions++; },
      async signUp({ options }) {
        redirect = options.emailRedirectTo;
        return { data: { session: null } };
      }
    }
  });
  assert.equal(h.get('timer-display').textContent, '25:00');
  assert.ok(h.gated.every(element => element.hidden));
  assert.equal(subscriptions, 1);
  await h.submit('auth-form', { submitter: { value: 'signup' } });
  assert.equal(redirect, 'https://example.invalid/teacher/study-hub/');
  assert.match(h.get('auth-message').textContent, /請查看驗證信/);
});

test('a stale course write cannot update the new account or unlock its loading form', async () => {
  const { initializeApp } = await import('../app.js');
  let resolveOldWrite;
  let resolveNewRead;
  const h = mountApp(initializeApp, {
    courseService: {
      list: async () => resolveOldWrite
        ? new Promise(resolve => { resolveNewRead = resolve; })
        : [],
      create: async () => new Promise(resolve => { resolveOldWrite = resolve; })
    }
  });

  await h.session({ id: 'A' });
  h.get('course-name').value = 'Previous account';
  const oldWrite = h.submit('course-form');
  const newRead = h.session({ id: 'B', email: 'b@example.com' });
  resolveOldWrite({ id: 'old', name: 'Previous account' });
  await oldWrite;

  assert.equal(h.get('course-list-container').children.length, 0);
  assert.equal(h.get('course-submit').disabled, true);
  assert.match(h.get('course-status').textContent, /正在從雲端讀取/);

  resolveNewRead([{ id: 'new', name: 'Current account' }]);
  await newRead;
  assert.equal(h.get('course-submit').disabled, false);
  assert.equal(h.get('course-list-container').children[0].children[0].textContent, 'Current account');
});
