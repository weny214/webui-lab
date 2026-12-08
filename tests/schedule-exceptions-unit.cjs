const test = require('node:test');
const assert = require('node:assert/strict');
const { mountApp } = require('./app-fixture.cjs');

const course = { id: 'course', name: '資料結構', classroom: 'A101' };
const rule = { id: 'slot', course_id: course.id, weekday: 2, start_time: '09:00', end_time: '10:00',
  starts_on: '2026-12-08', ends_on: '2026-12-22' };
const move = { schedule_id: rule.id, original_date: '2026-12-08', cancelled: false,
  moved_date: '2026-12-18', start_time: '14:00', end_time: '15:00', classroom: 'E301' };

test('an exception replaces only its occurrence and evaluates archive at its actual start', async () => {
  const { createOccurrenceLookup } = await import('../utils/schedule-occurrences.js');
  const lookup = exceptions => createOccurrenceLookup([rule], [course], exceptions);
  const moved = lookup([move]);
  assert.deepEqual(moved('2026-12-08'), []);
  assert.equal(moved('2026-12-15')[0].classroom, 'A101');
  assert.equal(moved('2026-12-18').length, 1);
  assert.equal(moved('2026-12-18')[0].originalDate, '2026-12-08');
  assert.equal(moved('2026-12-18')[0].classroom, 'E301');
  assert.equal(lookup([{ ...move, moved_date: '2026-12-08' }])('2026-12-08').length, 1);
  assert.equal(lookup([{ ...move, cancelled: true }])('2026-12-08')[0].exception.cancelled, true);
  assert.equal(lookup([])('2026-12-08')[0].classroom, 'A101');
  const changedRule = { ...rule, weekday: 3 };
  assert.deepEqual(createOccurrenceLookup([changedRule], [course], [move])('2026-12-18'), []);
  const archived = { ...course, deleted_at: '2026-12-18T06:00:00Z' };
  assert.equal(createOccurrenceLookup([rule], [archived], [move])('2026-12-18').length, 1);
  archived.deleted_at = '2026-12-18T05:59:59Z';
  assert.deepEqual(createOccurrenceLookup([rule], [archived], [move])('2026-12-18'), []);
});

test('failed single-occurrence save preserves inputs and retries against the same original date', async () => {
  const { initializeApp } = await import('../app.js');
  const octoberRule = { ...rule, starts_on: '2026-10-27', ends_on: '2026-11-10' };
  let shouldFail = true;
  const calls = [];
  let failScheduleRead = false;
  const h = mountApp(initializeApp, {
    courseService: { list: async () => [course] },
    scheduleService: { async list() {
      if (failScheduleRead) throw new Error('offline');
      return [octoberRule];
    } },
    exceptionService: {
      list: async () => [],
      async save(userId, scheduleId, originalDate, values, existing) {
        calls.push({ userId, scheduleId, originalDate, existing });
        if (shouldFail) throw new Error('offline');
        return { ...values, user_id: userId, schedule_id: scheduleId, original_date: originalDate };
      }
    }
  });
  await h.session({ id: 'A' });
  await h.click('nav-calendar');
  function findLesson(node) {
    if (node.className?.startsWith('calendar-lesson')) return node;
    for (const child of node.children || []) {
      const found = findLesson(child);
      if (found) return found;
    }
  }
  await findLesson(h.get('calendar-view-container')).fire('click');
  await h.click('exception-edit-once');
  h.get('exception-date').value = '2026-11-06';
  h.get('exception-classroom').value = 'E301';
  failScheduleRead = true;
  await h.submit('exception-form');
  assert.match(h.get('exception-status').textContent, /無法讀取最新課表/);
  assert.equal(h.get('exception-date').value, '2026-11-06');
  assert.equal(calls.length, 0);
  failScheduleRead = false;
  await h.submit('exception-form');
  assert.equal(h.get('exception-dialog').open, true);
  assert.match(h.get('exception-status').textContent, /輸入已保留/);
  assert.equal(h.get('exception-date').value, '2026-11-06');
  assert.equal(h.get('exception-classroom').value, 'E301');
  shouldFail = false;
  await h.submit('exception-form');
  assert.equal(h.get('exception-dialog').open, false);
  assert.deepEqual(calls, Array(2).fill({
    userId: 'A', scheduleId: 'slot', originalDate: '2026-10-27', existing: false
  }));
  assert.equal(findLesson(h.get('calendar-view-container')), undefined);
});
