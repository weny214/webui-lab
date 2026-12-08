const assert = require('node:assert/strict');
const { readFile, readdir } = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { PGlite } = require('@electric-sql/pglite');

async function main() {
  const db = new PGlite();
  const a = randomUUID();
  const b = randomUUID();
  const as = id => db.exec(`reset role; set request.jwt.claim.sub = '${id}'; set role authenticated;`);
  const apply = async file => db.exec(await readFile('supabase/migrations/' + file, 'utf8'));
  const rpc = async (name, args) => {
    const params = args.map((_, index) => '$' + (index + 1)).join(',');
    const { rows: [row] } = await db.query('select public.' + name + '(' + params + ') as result', args);
    return row.result;
  };
  const start = (id, mode, courseId = null, todoId = null) => rpc('studyhub_start_timer', [id, mode, courseId, todoId]);
  const change = (id, revision, action) => rpc('studyhub_change_timer', [id, revision, action]);
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users (id uuid primary key);
      create function auth.uid() returns uuid language sql stable
        as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to authenticated;
      insert into auth.users values ('${a}'), ('${b}');
    `);
    const files = (await readdir('supabase/migrations')).filter(file => /^00[1-6]_/.test(file)).sort();
    assert.equal(files.length, 6);
    for (const file of files) await apply(file);
    await as(a);
    const { rows: [course] } = await db.query("insert into courses(user_id,name) values ($1,'資料結構') returning *", [a]);
    const { rows: [todo] } = await db.query(`
      insert into todos(title,course_id,planned_date,due_date) values ('AVL 作業',$1,'2026-12-10','2026-12-11') returning *
    `, [course.id]);
    await db.exec('reset role');
    await apply('007_cloud_study_timer.sql');

    await as(b);
    await assert.rejects(start(randomUUID(), 'free', course.id), { code: '23514' });
    await assert.rejects(start(randomUUID(), 'free', null, todo.id), { code: '23514' });
    await as(a);
    const id = randomUUID();
    const started = (await start(id, 'free', null, todo.id)).active;
    assert.equal(started.course_id, course.id);
    assert.equal(started.todo_id, todo.id);
    assert.equal(started.todo_title, todo.title);
    const ignoredStart = randomUUID();
    assert.equal((await start(ignoredStart, 'focus')).active.id, id);
    await assert.rejects(db.query('select * from study_timer_ignored_starts'), { code: '42501' });
    await assert.rejects(db.query("update study_sessions set active_ms = 99999"), { code: '42501' });

    await db.exec('reset role');
    await db.query(`
      update study_sessions set started_at=clock_timestamp()-interval '5 seconds',
        running_since=clock_timestamp()-interval '3.25 seconds' where id=$1
    `, [id]);
    await as(a);
    const paused = (await change(id, 0, 'pause')).active;
    assert.equal(paused.running_since, null);
    assert.ok(paused.active_ms >= 3250);
    assert.equal((await change(id, 0, 'resume')).active.revision, 1);
    await as(b);
    assert.deepEqual((await db.query('select * from study_sessions')).rows, []);
    assert.equal((await change(id, 1, 'finish')).active, null);
    await as(a);
    assert.equal((await rpc('studyhub_read_timer', [])).active.revision, 1);
    const resumed = (await change(id, 1, 'resume')).active;
    assert.equal(resumed.active_ms, paused.active_ms);
    assert.ok(resumed.running_since);
    assert.equal((await change(id, 2, 'finish')).active, null);
    const { rows: [finished] } = await db.query('select * from study_sessions where id=$1', [id]);
    await change(id, 2, 'finish');
    await start(id, 'free', null, todo.id);
    assert.equal((await start(ignoredStart, 'focus')).active, null,
      'Replaying a concurrent start ignored by an active timer must stay a no-op');
    assert.deepEqual((await db.query('select * from study_sessions')).rows, [finished]);
    assert.equal(Number(finished.focused_seconds), Math.floor(Number(finished.active_ms) / 1000));
    const { rows: [preserved] } = await db.query('select * from todos where id=$1', [todo.id]);
    assert.deepEqual(preserved, todo);
    assert.deepEqual((await db.query('select * from courses where id=$1', [course.id])).rows, [course]);

    for (const [mode, expected] of [['focus', 1500], ['break', 0]]) {
      const timedId = randomUUID();
      await start(timedId, mode);
      await db.exec('reset role');
      await db.query(`
        update study_sessions set started_at=clock_timestamp()-interval '30 minutes',
          running_since=clock_timestamp()-interval '30 minutes' where id=$1
      `, [timedId]);
      await as(a);
      await change(timedId, 0, 'expire');
      const { rows: [timed] } = await db.query('select * from study_sessions where id=$1', [timedId]);
      assert.equal(Number(timed.focused_seconds), expected);
      assert.equal(timed.ended_at - timed.started_at, (mode === 'focus' ? 1500 : 300) * 1000);
    }

    await db.exec('reset role; set role anon;');
    await assert.rejects(rpc('studyhub_read_timer', []), { code: '42501' });
    console.log('PASS: 006 → 007 preserves data, checks ownership, serializes revisions, caps focus, and excludes breaks');
  } finally {
    await db.close();
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
