const test = require('node:test');
const assert = require('node:assert/strict');
const { mountApp } = require('./app-fixture.cjs');

test('Taiwan midnight, inclusive matching dates, archive cutoff and real overlap', async () => {
  const { taipeiCalendarDate, occursOn, overlaps } = await import('../utils/schedule-dates.js');
  assert.equal(taipeiCalendarDate(Date.parse('2026-12-07T16:00:00Z')).toISOString(),
    '2026-12-08T00:00:00.000Z');
  const slot = { weekday: 2, start_time: '09:00:00', end_time: '10:00:00',
    starts_on: '2026-12-08', ends_on: '2026-12-22' };
  assert.equal(occursOn(slot, {}, '2026-12-08', 2), true);
  assert.equal(occursOn(slot, {}, '2026-12-22', 2), true);
  assert.equal(occursOn(slot, {}, '2026-12-29', 2), false);
  assert.equal(occursOn(slot, { deleted_at: '2026-12-22T01:00:00Z' }, '2026-12-22', 2), true);
  assert.equal(occursOn(slot, { deleted_at: '2026-12-22T00:59:59Z' }, '2026-12-22', 2), false);
  assert.equal(occursOn(slot, { deleted_at: '2026-12-22T01:30:00Z' }, '2026-12-22', 2), true);
  assert.equal(overlaps(slot, { ...slot, start_time: '10:00', end_time: '11:00' }, {}), false);
  assert.equal(overlaps(slot, { ...slot, starts_on: '2026-12-09', ends_on: '2026-12-14' }, {}), false);
  assert.equal(overlaps(slot, { ...slot, start_time: '09:30' }, {}), true);
});

test('course page saves two rules, blocks duplicates and clears rules on account change', async () => {
  const { initializeApp } = await import('../app.js');
  const rows = [];
  const course = { id: 'course-a', name: '資料結構', teacher: '林老師', classroom: 'A101' };
  let owner = 'A';
  const h = mountApp(initializeApp, {
    courseService: { list: async () => owner === 'A' ? [course] : [] },
    scheduleService: {
      list: async () => rows.filter(row => row.user_id === owner),
      save: async (id, user_id, course_id, fields) => {
        const row = { id: rows.length + 1, user_id, course_id, ...fields };
        rows.push(row);
        return row;
      }
    }
  });
  await h.session({ id: 'A' });
  const card = h.get('course-list-container').children[0];
  await card.children.find(el => el.textContent === '每週時段').fire('click');
  const input = values => {
    for (const [field, value] of Object.entries(values)) h.get('schedule-' + field).value = value;
  };
  const tuesday = { weekday: '2', start_time: '09:00', end_time: '10:00',
    starts_on: '2026-10-27', ends_on: '2026-11-10' };
  input(tuesday);
  await h.submit('schedule-form');
  assert.equal(rows[0].classroom, null);
  input(tuesday);
  await h.submit('schedule-form');
  assert.match(h.get('schedule-status').textContent, /相同/);
  input({ ...tuesday, weekday: '4', classroom: 'B205' });
  await h.submit('schedule-form');
  assert.equal(rows.length, 2);
  assert.equal(rows[1].classroom, 'B205');
  h.get('nav-calendar').fire('click');
  const text = node => [node.textContent, ...node.children.flatMap(text)];
  const calendar = h.get('calendar-view-container');
  assert.ok(text(calendar).includes('林老師 · A101'));
  assert.ok(text(calendar).includes('林老師 · B205'));
  owner = 'B';
  await h.session({ id: 'B' });
  await h.get('nav-calendar').fire('click');
  assert.ok(!text(calendar).includes('資料結構'));
});

test('a missing schedule table explains migration 005 and allows retry', async () => {
  const { initializeApp } = await import('../app.js');
  let migrated = false;
  const h = mountApp(initializeApp, {
    courseService: { list: async () => [{ id: 'course-a', name: '資料結構' }] },
    scheduleService: {
      async list() {
        if (!migrated) throw Object.assign(new Error('Table missing from schema cache'), { code: 'PGRST205' });
        return [];
      }
    }
  });
  await h.session({ id: 'A' });
  const [card] = h.get('course-list-container').children;
  await card.children.find(el => el.textContent === '每週時段').fire('click');
  await h.get('nav-calendar').fire('click');
  assert.match(h.get('calendar-schedule-status').textContent, /migration 005/);
  assert.match(h.get('schedule-status').textContent, /migration 005/);
  assert.equal(h.get('schedule-fields').disabled, false);
  assert.equal(h.get('schedule-submit').disabled, true);
  h.get('schedule-start_time').value = '09:00';
  h.get('schedule-end_time').value = '10:00';
  migrated = true;
  await h.click('schedule-reload');
  assert.equal(h.get('schedule-fields').disabled, false);
  assert.equal(h.get('schedule-submit').disabled, false);
  assert.equal(h.get('schedule-start_time').value, '09:00');
  assert.equal(h.get('schedule-end_time').value, '10:00');
  assert.equal(h.get('calendar-schedule-status').textContent, '');
});

test('a failed pre-save refresh preserves the form and retries before writing', async () => {
  const { initializeApp } = await import('../app.js');
  let failRead = false;
  let writes = 0;
  const h = mountApp(initializeApp, {
    courseService: { list: async () => [{ id: 'course-a', name: '資料結構' }] },
    scheduleService: {
      async list() {
        if (failRead) throw new Error('offline');
        return [];
      },
      async save(id, user_id, course_id, values) {
        writes++;
        return { id: 'new-slot', user_id, course_id, ...values };
      }
    }
  });
  await h.session({ id: 'A' });
  const [card] = h.get('course-list-container').children;
  await card.children.find(el => el.textContent === '每週時段').fire('click');
  for (const [field, value] of Object.entries({
    weekday: '2', start_time: '09:00', end_time: '10:00',
    starts_on: '2026-10-27', ends_on: '2026-11-10', classroom: 'A101'
  })) h.get('schedule-' + field).value = value;
  failRead = true;
  await h.submit('schedule-form');
  assert.equal(writes, 0);
  assert.match(h.get('schedule-status').textContent, /儲存重試/);
  assert.equal(h.get('schedule-classroom').value, 'A101');
  assert.equal(h.get('schedule-submit').disabled, false);
  failRead = false;
  await h.submit('schedule-form');
  assert.equal(writes, 1);
  assert.equal(h.get('schedule-classroom').value, '');
});

test('calendar uses the returned archive timestamp, including a class starting at that instant', async () => {
  const { initializeApp } = await import('../app.js');
  const course = { id: 'course-a', name: '資料結構' };
  const cutoff = '2026-10-27T01:00:00Z';
  const h = mountApp(initializeApp, {
    courseService: {
      list: async () => [course],
      async update(id, changes) {
        assert.equal(id, course.id);
        assert.deepEqual(changes, { deleted_at: 'now' });
        return { ...course, deleted_at: cutoff };
      }
    },
    scheduleService: {
      list: async () => [
        ['ongoing', '08:30', '09:30'],
        ['exact', '09:00', '10:00'],
        ['future', '09:01', '10:01']
      ].map(([id, start_time, end_time]) => ({
        id, course_id: course.id, weekday: 2, start_time, end_time,
        starts_on: '2026-10-27', ends_on: '2026-10-27'
      }))
    }
  });
  await h.session({ id: 'A' });
  const [card] = h.get('course-list-container').children;
  await card.children.find(el => el.textContent === '封存課程').fire('click');
  await h.get('nav-calendar').fire('click');
  const text = node => [node.textContent, ...node.children.flatMap(text)];
  const entries = text(h.get('calendar-view-container'));
  assert.ok(entries.includes('08:30–09:30'));
  assert.ok(entries.includes('09:00–10:00'));
  assert.ok(!entries.includes('09:01–10:01'));
});
