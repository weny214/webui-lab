const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');
const { PGlite } = require('@electric-sql/pglite');

const migrations = [
  '001_courses.sql',
  '002_todos.sql',
  '003_task_planning.sql',
  '004_import_local_todos.sql',
  '005_weekly_course_schedule.sql'
];
const account = 'a0000000-0000-0000-0000-000000000001';

async function verifyMigrations(upgrade) {
  const db = new PGlite();
  const apply = async file => db.exec(await readFile('supabase/migrations/' + file, 'utf8'));
  try {
    // PGlite supplies PostgreSQL only. A Supabase project already provides these Auth objects.
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable
        as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to authenticated;
    `);
    if (upgrade) {
      for (const file of migrations.slice(0, -1)) await apply(file);
      await db.query('insert into auth.users (id) values ($1)', [account]);
      await db.exec(`set request.jwt.claim.sub = '${account}'; set role authenticated;`);
      const { rows: [course] } = await db.query(
        "insert into courses (user_id, name, teacher, classroom) values ($1, '資料結構', '林老師', 'A101') returning *",
        [account]);
      await db.query(`
        insert into todos (title, course_id, planned_date, planned_time, due_date, due_time, completed)
        values ('既有作業', $1, '2026-12-09', '10:00', '2026-12-11', '23:59', true)
      `, [course.id]);
      await db.exec(`
        insert into courses (user_id, name) values ('${account}', '原已封存課程');
        update courses set deleted_at = '2026-11-01T00:00:00Z' where name = '原已封存課程';
        insert into todos (title, legacy_source_id, due_date, due_time, completed)
        values ('既有匯入', 'string:review-existing', '2026-12-10', '15:00', true);
        update todos set deleted_at = '2026-12-11T12:00:00Z' where legacy_source_id = 'string:review-existing';
        reset role;
      `);
      const snapshot = async () => ({
        courses: (await db.query('select * from courses order by id')).rows,
        todos: (await db.query('select * from todos order by id')).rows
      });
      const before = await snapshot();
      await apply(migrations.at(-1));
      assert.deepEqual(await snapshot(), before);
      // Bypass RLS as the test DB owner to exercise the composite foreign key itself.
      const other = 'b0000000-0000-0000-0000-000000000002';
      await db.query('insert into auth.users (id) values ($1)', [other]);
      await assert.rejects(db.query(`
        insert into course_schedules (user_id, course_id, weekday, start_time, end_time, starts_on, ends_on)
        values ($1, $2, 2, '09:00', '10:00', '2026-12-08', '2026-12-22')
      `, [other, course.id]), { code: '23503', constraint: 'course_schedules_course_owner_fk' });
      await db.exec(`set request.jwt.claim.sub = '${other}'; set role authenticated;`);
      assert.equal((await db.query("update courses set deleted_at = 'now' where id = $1", [course.id])).affectedRows, 0);
      await db.exec(`reset role; set request.jwt.claim.sub = '${account}'; set role authenticated;`);
      await db.exec("update courses set deleted_at = null where name = '原已封存課程'");
      const { rows: [oldArchive] } = await db.query("select deleted_at from courses where name = '原已封存課程'");
      assert.equal(oldArchive.deleted_at.toISOString(), '2026-11-01T00:00:00.000Z');
      const { rows: [{ beforeClock }] } = await db.query('select clock_timestamp() as "beforeClock"');
      const { rows: [archived] } = await db.query(
        "update courses set deleted_at = '2000-01-01T00:00:00Z' where id = $1 returning deleted_at", [course.id]);
      const { rows: [{ afterClock }] } = await db.query('select clock_timestamp() as "afterClock"');
      assert.ok(archived.deleted_at >= beforeClock && archived.deleted_at <= afterClock);
      const { rows: [retried] } = await db.query(
        "update courses set deleted_at = 'now' where id = $1 returning deleted_at", [course.id]);
      assert.deepEqual(retried, archived);
      await db.exec('reset role');
      assert.deepEqual((await snapshot()).todos, before.todos);
    } else {
      for (const file of migrations) await apply(file);
      assert.deepEqual((await db.query('select * from courses')).rows, []);
      assert.deepEqual((await db.query('select * from todos')).rows, []);
    }

    assert.deepEqual((await db.query('select * from course_schedules')).rows, []);
    const { rows: [table] } = await db.query("select relrowsecurity from pg_class where oid = 'public.course_schedules'::regclass");
    assert.equal(table.relrowsecurity, true);
    console.log(upgrade ? 'PASS: 004 → 005 preserves data, enforces owner links, and archives with stable database time'
      : 'PASS: empty database applies 001 → 005 in order');
    if (upgrade) await verifyExceptions(db, apply);
    else {
      await apply('006_course_schedule_exceptions.sql');
      assert.deepEqual((await db.query('select * from course_schedule_exceptions')).rows, []);
      console.log('PASS: empty database applies 001 → 006 in order');
    }

  } finally {
    await db.close();
  }
}

async function verifyExceptions(db, apply) {
  const other = 'b0000000-0000-0000-0000-000000000002';
  const useAccount = id => db.exec(`reset role; set request.jwt.claim.sub = '${id}'; set role authenticated;`);
  await useAccount(account);
  const { rows: [course] } = await db.query(
    "insert into courses (user_id, name) values ($1, '每週課程') returning id", [account]);
  const { rows: [slot] } = await db.query(`
    insert into course_schedules (user_id, course_id, weekday, start_time, end_time, starts_on, ends_on)
    values ($1, $2, 2, '09:00', '10:00', '2026-12-08', '2026-12-22') returning *
  `, [account, course.id]);
  await db.exec('reset role;');
  await apply('006_course_schedule_exceptions.sql');
  assert.deepEqual((await db.query('select * from course_schedules')).rows, [slot]);

  const cancel = (owner, date) => db.query(`
    insert into course_schedule_exceptions (user_id, schedule_id, original_date, cancelled)
    values ($1, $2, $3, true) returning *
  `, [owner, slot.id, date]);
  await useAccount(account);
  await assert.rejects(cancel(account, '2026-12-09'), { code: '42501' });
  await assert.rejects(cancel(account, '2026-12-01'), { code: '42501' });
  await assert.rejects(db.query(`
    insert into course_schedule_exceptions (user_id, schedule_id, original_date, cancelled, moved_date)
    values ($1, $2, '2026-12-08', false, '2026-12-18')
  `, [account, slot.id]), { code: '23514' });
  await cancel(account, '2026-12-08');
  await assert.rejects(cancel(account, '2026-12-08'), { code: '23505' });
  await useAccount(other);
  assert.deepEqual((await db.query('select * from course_schedule_exceptions')).rows, []);
  await assert.rejects(cancel(other, '2026-12-15'), { code: '42501' });
  assert.equal((await db.query('delete from course_schedule_exceptions')).affectedRows, 0);
  await db.exec('reset role;');
  await assert.rejects(cancel(other, '2026-12-15'), {
    code: '23503', constraint: 'course_schedule_exceptions_owner_schedule_fk'
  });
  await useAccount(account);
  assert.equal((await db.query('update courses set deleted_at = now() where id = $1', [course.id])).affectedRows, 1);
  assert.equal((await db.query('select * from course_schedule_exceptions')).rows.length, 1);
  assert.equal((await db.query('delete from course_schedule_exceptions')).affectedRows, 0);
  await assert.rejects(cancel(account, '2026-12-15'), { code: '42501' });
  await db.exec('reset role;');
  await db.query('delete from course_schedules where id = $1', [slot.id]);
  assert.deepEqual((await db.query('select * from course_schedule_exceptions')).rows, []);
  console.log('PASS: 005 → 006 retains existing rules and enforces date, uniqueness, owner, archive and cascade rules');
}

(async () => {
  await verifyMigrations(false);
  await verifyMigrations(true);
})().catch(error => { console.error(error); process.exitCode = 1; });
