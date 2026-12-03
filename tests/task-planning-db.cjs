const { PGlite } = require('@electric-sql/pglite');
const assert = require('node:assert/strict');
const { readFile } = require('node:fs/promises');

async function verifyMigrations() {
  const db = new PGlite();
  const a = 'a0000000-0000-0000-0000-000000000001';
  const b = 'b0000000-0000-0000-0000-000000000002';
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
  async function migration(name) {
    await db.exec(await readFile('supabase/migrations/' + name, 'utf8'));
  }
  async function as(id) {
    await db.exec(`reset role; set request.jwt.claim.sub = '${id}'; set role authenticated;`);
  }
  await migration('001_courses.sql');
  await migration('002_todos.sql');
  await as(a);
  const { rows: [legacy] } = await db.query("insert into todos(title,due_date,due_time) values ('existing','2026-12-02','10:00') returning *");
  await assert.rejects(db.query("insert into todos(title) values ('old date required')"), { code: '23502' });
  await assert.rejects(db.query("update todos set title = 'old edit denied'"), { code: '42501' });
  await db.exec('reset role');
  await migration('003_task_planning.sql');
  await as(a);
  const { rows: [preserved] } = await db.query('select * from todos');
  assert.equal(preserved.id, legacy.id);
  assert.equal(preserved.due_time, legacy.due_time);
  assert.equal(preserved.planned_date, null);
  const { rows: [course] } = await db.query('insert into courses(user_id,name) values ($1,$2) returning *', [a,'資料結構']);
  const { rows: [task] } = await db.query("insert into todos(title,course_id,planned_date,planned_time,estimated_minutes) values ('AVL Tree 作業',$1,'2026-12-02','11:00',25) returning *", [course.id]);
  assert.equal(task.due_date, null);
  await db.query('update courses set name = $1, deleted_at = now() where id = $2', ['進階資料結構',course.id]);
  await assert.rejects(db.query("insert into todos(title,course_id) values ('archived',$1)", [course.id]), { code: '23514' });
  const { rows: [edited] } = await db.query("update todos set course_id=$1, title='edited', planned_date='2026-12-03', due_date='2026-12-05' where id=$2 returning *", [course.id, task.id]);
  assert.equal(edited.course_id, course.id);
  await as(b);
  assert.equal((await db.query('select * from todos')).rows.length, 0);
  assert.equal((await db.query('update todos set completed=true where id=$1 returning *', [task.id])).rows.length, 0);
  await assert.rejects(db.query("insert into todos(title,course_id) values ('cross-user',$1)", [course.id]), { code: '23514' });
  await assert.rejects(db.query("insert into todos(title,user_id) values ('wrong session',$1)", [a]), { code: '42501' });
  const { rows: [bCourse] } = await db.query('insert into courses(user_id,name) values ($1,$2) returning *', [b,'B']);
  const { rows: [bTask] } = await db.query("insert into todos(title) values ('B task') returning *");
  await assert.rejects(db.query('update todos set course_id=$1 where id=$2', [course.id, bTask.id]), { code: '23514' });
  await as(a);
  await assert.rejects(db.query('update todos set course_id=$1 where id=$2', [bCourse.id, task.id]), { code: '23514' });
  const { rows: [done] } = await db.query('update todos set completed=true where id=$1 returning *', [task.id]);
  assert.ok(done.completed_at);
  const { rows: [undone] } = await db.query('update todos set completed=false where id=$1 returning *', [task.id]);
  assert.equal(undone.completed_at, null);
  await db.query('update todos set deleted_at=now() where id=$1 and deleted_at is null returning *', [task.id]);
  assert.equal((await db.query('select * from todos where id=$1 and deleted_at is null', [task.id])).rows.length, 0);
  await assert.rejects(db.query('delete from todos where id=$1', [task.id]), { code: '42501' });
  await db.exec('reset role');
  await migration('004_import_local_todos.sql');
  await as(a);
  const importTodo = (owner, source, title) => db.query(`
    insert into todos (user_id, legacy_source_id, title, due_date, due_time, completed)
    values ($1, $2, $3, '2026-12-03', '08:09', true)
    on conflict (user_id, legacy_source_id) do nothing returning *
  `, [owner, source, title]);
  const source = 'number:1001';
  const longTitle = '保留舊版任務內容'.repeat(35);
  const attempts = await Promise.all([importTodo(a, source, longTitle), importTodo(a, source, longTitle)]);
  assert.equal(attempts.reduce((sum, attempt) => sum + attempt.rows.length, 0), 1);
  const { rows: [imported] } = await db.query('select * from todos where legacy_source_id=$1', [source]);
  assert.equal(imported.title, longTitle);
  assert.equal(imported.due_date.toISOString().slice(0, 10), '2026-12-03');
  assert.equal(imported.due_time, '08:09:00');
  assert.equal(imported.completed, true);
  assert.ok(imported.completed_at);
  assert.equal(imported.planned_date, null);
  await assert.rejects(db.query("insert into todos(title) values (repeat('x', 201))"), { code: '23514' });
  await assert.rejects(db.query("update todos set legacy_source_id='number:1002' where id=$1", [imported.id]), { code: '42501' });
  await db.query("update todos set completed=false, deleted_at=now() where id=$1", [imported.id]);
  assert.equal((await importTodo(a, source, 'retry after deletion')).rows.length, 0);
  const { rows: [deletedImport] } = await db.query('select * from todos where legacy_source_id=$1', [source]);
  assert.equal(deletedImport.completed, false);
  assert.ok(deletedImport.deleted_at);
  await as(b);
  assert.equal((await db.query('select * from todos where legacy_source_id=$1', [source])).rows.length, 0);
  await assert.rejects(importTodo(a, 'number:1002', 'wrong owner'), { code: '42501' });
  assert.equal((await importTodo(b, source, 'B import with the same source ID')).rows.length, 1);
  await db.exec('reset role');
  await db.query('delete from auth.users where id=$1', [a]);
  assert.equal((await db.query('select * from todos where user_id=$1', [a])).rows.length, 0);
  await db.close();
  console.log('PASS: 001–004, task planning, import uniqueness, field preservation, soft-delete retry, grants and RLS');
}

verifyMigrations().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
