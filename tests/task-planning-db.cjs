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
  await db.query('delete from auth.users where id=$1', [a]);
  assert.equal((await db.query('select * from todos where user_id=$1', [a])).rows.length, 0);
  await db.close();
  console.log('PASS: 001–003, existing 002 data, optional dates, grants, archive, cross-account course constraints, RLS, timestamps and soft delete');
}

verifyMigrations().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
