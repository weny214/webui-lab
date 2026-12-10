const assert = require('node:assert/strict');
const test = require('node:test');
const { mountApp } = require('./app-fixture.cjs');

test('Taipei midnight selects a half-open window and the correct civil date', async () => {
  const { taipeiStudyDay } = await import('../features/daily-study-goal.js');
  const before = taipeiStudyDay(Date.parse('2026-12-31T15:59:59.999Z'));
  const after = taipeiStudyDay(Date.parse('2026-12-31T16:00:00Z'));
  assert.equal(before.date, '2026-12-31');
  assert.deepEqual(after, {
    date: '2027-01-01', start: '2026-12-31T16:00:00.000Z', end: '2027-01-01T16:00:00.000Z'
  });
  assert.equal(before.end, after.start);
});

test('goal retry, save, exact-second threshold and midnight reset', async () => {
  const { initializeApp } = await import('../app.js');
  let failRead = true;
  let seconds = 59;
  const goals = new Map();
  const h = mountApp(initializeApp, {
    goalService: {
      async read(owner, date) {
        if (failRead) throw new Error('offline');
        return goals.get(owner + date) ?? null;
      },
      async save(owner, date, minutes) { goals.set(owner + date, minutes); return minutes; }
    },
    timerService: {
      read: async () => ({ active: null, server_now: new Date().toISOString() }),
      history: async () => [], total: async () => 0,
      dailyTotal: async (_, day) => day.date === '2026-10-27' ? seconds : 0
    }
  });
  await h.session({ id: 'A' });
  assert.match(h.get('daily-goal-status').textContent, /無法讀取/);
  failRead = false;
  await h.click('daily-goal-retry');
  await h.click('daily-goal-edit');
  h.get('daily-goal-minutes').value = '1';
  await h.submit('daily-goal-form');
  assert.equal(h.get('daily-goal-state').textContent, '尚未達標');
  assert.equal(h.get('daily-goal-progress').textContent, '0 / 1 分鐘');
  seconds++;
  await h.click('daily-goal-retry');
  assert.equal(h.get('daily-goal-state').textContent, '已達標');
  await h.advance(8 * 3600_000);
  assert.equal(h.get('daily-goal-date').textContent, '2026-10-28（台灣時間）');
  assert.equal(h.get('daily-goal-edit').textContent, '設定今日目標');
  assert.equal(goals.get('A2026-10-27'), 1);
});

test('a delayed goal read cannot overwrite the next account', async () => {
  const { initializeApp } = await import('../app.js');
  let resolveA;
  const pendingA = new Promise(resolve => { resolveA = resolve; });
  const h = mountApp(initializeApp, {
    goalService: { read: owner => owner === 'A' ? pendingA : 10 }
  });
  const loginA = h.session({ id: 'A' });
  await h.session({ id: 'B' });
  resolveA(90);
  await loginA;
  assert.equal(h.get('daily-goal-progress').textContent, '0 / 10 分鐘');
});
