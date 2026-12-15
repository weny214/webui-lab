const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { createHmac, randomUUID } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { chromium } = require('playwright');
const { STUDYHUB_TEST_URL: site, STUDYHUB_TEST_SUPABASE_URL: api,
  STUDYHUB_TEST_SUPABASE_KEY: anon, STUDYHUB_TEST_SERVICE_ROLE_KEY: serviceKey,
  STUDYHUB_TEST_DB_CONTAINER: container } = process.env;

const sample = [
  '匯入課程｜資料結構', '教師｜王老師', '教室｜資工系館 301', '日期｜2026-09-07 ~ 2027-01-08',
  '時段｜週二 09:00–12:00', '時段｜週四 14:00–16:00｜資訊實驗室'
].join('\n');

function sql(input, vars = {}) {
  return execFileSync('docker', ['exec', '-i', container, 'psql', '-XAt', '-U', 'postgres',
    '-v', 'ON_ERROR_STOP=1', ...Object.entries(vars).flatMap(([name, value]) => ['-v', name + '=' + value])],
  { input, encoding: 'utf8' }).trim();
}

function verifyUpgrade(owner) {
  assert.ok(container);
  assert.equal(sql("select to_regclass('public.study_journal') is not null and to_regnamespace('studyhub_line') is null;"), 't');
  sql(String.raw`
    insert into public.courses(user_id,name) values (:'owner','升級測試') returning id as course \gset
    insert into public.course_schedules(user_id,course_id,weekday,start_time,end_time,starts_on,ends_on)
    values (:'owner',:'course',1,'09:00','10:00','2026-09-01','2026-10-01') returning id as schedule \gset
    insert into public.course_schedule_exceptions(user_id,schedule_id,original_date,cancelled,moved_date,start_time,end_time)
    values (:'owner',:'schedule','2026-09-07',false,'2026-09-08','10:00','11:00');
    insert into public.todos(user_id,title,course_id,planned_date,due_date,completed)
    values (:'owner','升級待辦',:'course','2026-09-07','2026-09-10',true) returning id as todo \gset
    insert into public.study_sessions(id,user_id,course_id,todo_id,mode,started_at,ended_at,active_ms)
    values (gen_random_uuid(),:'owner',:'course',:'todo','free','2026-09-07T09:00+08:00','2026-09-07T09:10+08:00',600000);
    insert into public.daily_study_goals(user_id,goal_date,target_minutes) values (:'owner','2026-09-07',30);
    insert into public.d_day_countdowns(user_id,title,target_date,course_id) values (:'owner','考試','2026-09-10',:'course');
    insert into public.study_journal(user_id,entry_date,content) values (:'owner','2026-09-07','日記資料');
  `, { owner });
  const tables = ['courses','course_schedules','course_schedule_exceptions','todos','study_sessions',
    'daily_study_goals','d_day_countdowns','study_journal'];
  const snapshot = () => tables.map(table => JSON.parse(sql(
    "select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)), '[]') from public." + table +
    " t where user_id = :'owner';", { owner })));
  const before = snapshot();
  assert.deepEqual(before.map(rows => rows.length), tables.map(() => 1));
  sql(readFileSync('supabase/migrations/011_line_course_import.sql', 'utf8'));
  assert.deepEqual(snapshot(), before);
  for (const role of ['anon', 'authenticated']) {
    assert.equal(sql("select has_schema_privilege(:'role','studyhub_line','usage');", { role }), 'f');
    assert.equal(sql("select has_function_privilege(:'role','public.studyhub_line_event(text,text,text,jsonb)','execute');", { role }), 'f');
    assert.equal(sql("select has_function_privilege(:'role','public.studyhub_line_challenge(text,text)','execute');", { role }), 'f');
  }
  console.log('PASS: 010 → 011 preserves eight existing tables, and private schema/webhook RPC grants are restricted');
}

async function main() {
  assert.ok(site && api && anon && serviceKey, 'Provide isolated Supabase and server test credentials.');
  const { createWebhook, parseImport, parseTask } = await import('../supabase/functions/line-course-import/protocol.mjs');
  assert.equal(parseImport(sample).slots.length, 2);
  assert.throws(() => parseImport(sample.replace('2026-09-07', '2026-02-30')), /日期/);
  assert.throws(() => parseImport(sample + '\n時段｜週二 09:00–12:00'), /重複/);
  assert.throws(() => parseImport(sample.replace('09:00–12:00', '24:00–24:01')), /時段/);
  const testTasks = process.env.STUDYHUB_TEST_LINE_TASKS === '1';
  if (testTasks) {
    assert.throws(() => parseTask('待辦｜任務\n計畫日｜2026-02-29'), /日期/);
    assert.throws(() => parseTask('待辦｜任務\n截止日｜2026-12-15\n截止日｜2026-12-16'), /各填一次/);
    assert.equal(parseTask('待辦｜任務\n截止日｜2026-12-15').planned_date, null);
  }

  async function apiRequest(path, token, method = 'GET', body) {
    const response = await fetch(api + path, {
      method, headers: { apikey: token === serviceKey ? serviceKey : anon, Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json', Prefer: 'return=representation', Connection: 'close' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null };
  }
  async function signup() {
    const credentials = { email: 'line-' + randomUUID() + '@example.com', password: 'Aa1!' + randomUUID() };
    const { body, status } = await apiRequest('/auth/v1/signup', anon, 'POST', credentials);
    assert.ok(body.access_token, 'Isolated signup failed: ' + status);
    return { credentials, id: body.user.id, token: body.access_token };
  }
  const [a, b] = await Promise.all([signup(), signup()]);
  let upgradeAccount;
  if (process.env.STUDYHUB_TEST_UPGRADE_012 === '1') {
    assert.ok(container);
    upgradeAccount = { ...await signup(), line: 'U' + randomUUID().replaceAll('-', '') };
    const vars = { owner: upgradeAccount.id, line: upgradeAccount.line };
    assert.equal(sql("select to_regclass('studyhub_line.bindings') is not null and to_regprocedure('public.studyhub_line_event(text,text,text,jsonb)') is not null;"), 't');
    assert.equal(sql("select exists (select 1 from information_schema.columns where table_schema='studyhub_line' and table_name='previews' and column_name='kind');"), 'f');
    sql(String.raw`
      insert into studyhub_line.bindings(user_id,line_id) values (:'owner',:'line');
      insert into public.courses(user_id,name) values (:'owner','升級前課程') returning id as course \gset
      insert into public.course_schedules(user_id,course_id,weekday,start_time,end_time,starts_on,ends_on)
      values (:'owner',:'course',1,'09:00','10:00','2026-09-01','2027-01-08');
      insert into public.todos(user_id,course_id,title,planned_date,due_date,completed)
      values (:'owner',:'course','升級前待辦','2026-12-15','2026-12-16',true);
    `, vars);
    const tables = ['studyhub_line.bindings','public.courses','public.course_schedules','public.todos'];
    const snapshot = () => tables.map(table => JSON.parse(sql(
      "select coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)), '[]') from " + table +
      " t where user_id = :'owner';", vars)));
    const before = snapshot();
    assert.deepEqual(before.map(rows => rows.length), [1, 1, 1, 1]);
    sql(readFileSync('supabase/migrations/012_line_task_import.sql', 'utf8'));
    assert.deepEqual(snapshot(), before);
    console.log('PASS: 011 → 012 preserves existing binding, course, schedule and todo rows');
  }
  if (process.env.STUDYHUB_TEST_UPGRADE_011 === '1') {
    verifyUpgrade((await signup()).id);
    let ready = await apiRequest('/rest/v1/rpc/studyhub_line_status', a.token, 'POST', {});
    for (let attempt = 0; ready.body?.code === 'PGRST202' && attempt < 10; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 200));
      ready = await apiRequest('/rest/v1/rpc/studyhub_line_status', a.token, 'POST', {});
    }
    assert.deepEqual(ready, { status: 200, body: false });
  }
  const lineA = 'U' + randomUUID().replaceAll('-', '');
  const lineB = 'U' + randomUUID().replaceAll('-', '');
  const secret = randomUUID();
  const replies = [];
  const webhook = createWebhook({
    secret, webUrl: site,
    async db(name, body) {
      const result = await apiRequest('/rest/v1/rpc/' + name, serviceKey, 'POST', body);
      if (result.status >= 300) {
        console.error('Isolated database RPC failed:', name, result.status, result.body?.code);
        throw new Error('Isolated database RPC failed');
      }
      return result.body;
    },
    async line(path, body) {
      if (path.endsWith('/linkToken')) return { linkToken: randomUUID() };
      assert.equal(path, 'message/reply');
      replies.push(body.messages[0]);
    }
  });
  function event(user, values) {
    return { source: { type: 'user', userId: user }, replyToken: randomUUID(), webhookEventId: randomUUID(), ...values };
  }
  function text(user, value) {
    return event(user, { type: 'message', message: { type: 'text', text: value } });
  }
  const sign = body => createHmac('sha256', secret).update(body).digest('base64');
  function deliver(body, signature = sign(body)) {
    return webhook(new Request('http://fixture/webhook', { method: 'POST', body, headers: { 'x-line-signature': signature } }));
  }
  async function send(value) {
    const response = await deliver(JSON.stringify({ events: [value] }));
    assert.equal(response.status, 200);
    return replies.at(-1);
  }
  const action = (reply, label) => {
    const item = reply.quickReply.items.find(item => item.action.label === label);
    assert.ok(item, 'Missing reply action: ' + label);
    return item.action.data;
  };
  const click = (user, data) => event(user, { type: 'postback', postback: { data } });
  if (upgradeAccount) {
    const { line: user, token } = upgradeAccount;
    const confirm = async input => {
      const preview = await send(text(user, input));
      return send(click(user, action(preview, '確認匯入')));
    };
    assert.match((await confirm(sample)).text, /已匯入/);
    assert.match((await confirm('待辦｜升級後待辦')).text, /已新增任務/);
    assert.equal((await apiRequest('/rest/v1/course_schedules', token)).body.length, 3);
    assert.equal((await apiRequest('/rest/v1/todos', token)).body.length, 2);
    console.log('PASS: original binding confirms both 5A course import and 5B todo after upgrade');
    replies.length = 0;
  }
  const body = JSON.stringify({ events: [text(lineA, '綁定')] });
  assert.equal((await deliver(body + '\n', sign(body))).status, 401);
  assert.equal(replies.length, 0);
  await send({ ...text(lineA, sample), source: { type: 'group', userId: lineA } });
  assert.equal(replies.length, 0);

  const blocked = await apiRequest('/rest/v1/rpc/studyhub_line_event', a.token, 'POST',
    { p_event: randomUUID(), p_line: lineA, p_action: 'preview', p_data: parseImport(sample) });
  assert.equal(blocked.status, 403);
  assert.equal((await apiRequest('/rest/v1/rpc/studyhub_line_challenge', a.token, 'POST',
    { p_line: lineB, p_token: randomUUID() })).status, 403);
  const url = new URL((await send(text(lineA, sample))).text.split('\n').at(-1));
  const challenge = url.searchParams.get('line_link');
  assert.ok(challenge);
  if (container) {
    const expired = new URL((await send(text(lineB, '綁定'))).text.split('\n').at(-1)).searchParams.get('line_link');
    execFileSync('docker', ['exec', '-i', container, 'psql', '-U', 'postgres', '-v', 'ON_ERROR_STOP=1',
      '-v', 'challenge=' + expired], { input: "update studyhub_line.challenges set expires_at = now() - interval '1 second' where id = :'challenge';", stdio: ['pipe', 'ignore', 'pipe'] });
    const result = await apiRequest('/rest/v1/rpc/studyhub_line_start', b.token, 'POST', { p_challenge: expired });
    assert.deepEqual(result, { status: 200, body: null });
    const issued = new URL((await send(text(lineB, '綁定'))).text.split('\n').at(-1)).searchParams.get('line_link');
    const started = await apiRequest('/rest/v1/rpc/studyhub_line_start', b.token, 'POST', { p_challenge: issued });
    assert.ok(started.body.nonce);
    sql("update studyhub_line.challenges set expires_at = now() - interval '1 second' where id = :'id';", { id: issued });
    assert.match((await send(event(lineB, { type: 'accountLink', link: { result: 'ok', nonce: started.body.nonce } }))).text, /未完成/);
  }

  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('https://cdn.tailwindcss.com/**', route => route.abort());
    await page.route('**/config/supabase.js', route => route.fulfill({
      contentType: 'application/javascript',
      body: 'export const createSupabaseClient = sdk => sdk.createClient(' + JSON.stringify(api) + ',' + JSON.stringify(anon) + ');'
    }));
    const button = name => page.getByRole('button', { name, exact: true });
    await page.goto(url.href);
    await page.locator('#auth-email').fill(a.credentials.email);
    await page.locator('#auth-password').fill(a.credentials.password);
    await page.locator('#auth-form button[value=login]').click();
    await page.locator('#account-panel').waitFor();
    await page.route('https://access.line.me/**', route => route.fulfill({ contentType: 'text/plain', body: 'LINE simulator' }));
    const redirect = page.waitForRequest(request => request.url().startsWith('https://access.line.me/dialog/bot/accountLink?'));
    await button('繼續 LINE 綁定').click();
    const endpoint = new URL((await redirect).url());
    assert.ok(endpoint.searchParams.get('linkToken'));
    const nonce = endpoint.searchParams.get('nonce');
    assert.match(nonce, /^[0-9a-f]{64}$/);
    assert.deepEqual(await apiRequest('/rest/v1/rpc/studyhub_line_start', b.token, 'POST',
      { p_challenge: challenge }), { status: 200, body: null });
    const link = user => event(user, { type: 'accountLink', link: { result: 'ok', nonce } });
    assert.match((await send(link(lineB))).text, /綁定未完成/);
    assert.match((await send(link(lineA))).text, /已綁定/);
    assert.match((await send(link(lineA))).text, /綁定未完成/);

    async function courses(account) {
      return (await apiRequest('/rest/v1/courses?order=created_at', account.token)).body;
    }
    const importEvent = text(lineA, sample);
    const preview = await send(importEvent);
    assert.match(preview.text, /資料結構[\s\S]*週二 09:00–12:00[\s\S]*週四 14:00–16:00｜資訊實驗室/);
    assert.deepEqual(await courses(a), []);
    if (container) {
      const expiring = await send(text(lineA, sample.replace('資料結構', '逾時課程')));
      const id = new URLSearchParams(action(expiring, '確認匯入')).get('id');
      const lifetime = sql("select extract(epoch from (expires_at - now()))::integer from studyhub_line.previews where id = :'id';", { id });
      assert.ok(Number(lifetime) >= 590 && Number(lifetime) <= 600);
      sql("update studyhub_line.previews set expires_at = now() - interval '1 second' where id = :'id';", { id });
      assert.match((await send(click(lineA, action(expiring, '確認匯入')))).text, /失效/);
      const malformed = parseImport(sample.replace('資料結構', '回滾測試'));
      malformed.slots[1].end_time = '13:00';
      for (const data of [malformed, { ...malformed, slots: undefined }]) {
        const result = sql("select studyhub_line.apply_course_import(:'owner', :'payload'::jsonb, 'new')->>'kind';",
          { owner: a.id, payload: JSON.stringify(data) });
        assert.equal(result, 'invalid');
        assert.equal(sql("select count(*) from public.course_schedules where user_id = :'owner';", { owner: a.id }), '0');
        assert.deepEqual(await courses(a), []);
      }
      console.log('PASS: preview expiry and invalid slot/missing slots roll back the new course and all schedule writes');
    }
    const replyCount = replies.length;
    await send(importEvent);
    assert.equal(replies.length, replyCount);
    assert.match((await send(click(lineA, action(preview, '取消')))).text, /已取消/);
    assert.match((await send(click(lineA, action(preview, '確認匯入')))).text, /失效/);

    const confirmed = await send(text(lineA, sample));
    const confirm = click(lineA, action(confirmed, '確認匯入'));
    const beforeRace = replies.length;
    const attempts = await Promise.all([confirm, click(lineA, confirm.postback.data)].map(attempt =>
      deliver(JSON.stringify({ events: [attempt] }))));
    assert.deepEqual(attempts.map(response => response.status), [200, 200]);
    const raceReplies = replies.slice(beforeRace);
    assert.equal(raceReplies.filter(reply => /已匯入/.test(reply.text)).length, 1);
    assert.equal(raceReplies.filter(reply => /失效/.test(reply.text)).length, 1);
    const count = replies.length;
    await send(confirm);
    assert.equal(replies.length, count);
    assert.match((await send(click(lineA, confirm.postback.data))).text, /失效/);
    const [first] = await courses(a);
    assert.equal(first.classroom, '資工系館 301');
    assert.deepEqual(await courses(b), []);
    const getSlots = async id => (await apiRequest('/rest/v1/course_schedules?course_id=eq.' + id + '&order=weekday', a.token)).body;
    assert.deepEqual((await getSlots(first.id)).map(row => [row.weekday, row.classroom]), [[2, null], [4, '資訊實驗室']]);

    const second = await apiRequest('/rest/v1/courses', a.token, 'POST', { user_id: a.id, name: first.name, teacher: '另一位教師' });
    assert.equal(second.status, 201);
    const secondId = second.body[0].id;
    const reuseText = sample.replace('14:00–16:00', '16:00–17:00');
    const choose = await send(text(lineA, reuseText));
    assert.match(choose.text, /撞課提醒/);
    assert.equal(choose.quickReply.items.some(item => item.action.label === '確認匯入'), false);
    const selected = await send(click(lineA, action(choose, '選擇 2')));
    assert.match(selected.text, /加入既有課程.*另一位教師/);
    const addedConflict = await apiRequest('/rest/v1/course_schedules', a.token, 'POST', {
      user_id: a.id, course_id: first.id, weekday: 4, start_time: '16:15', end_time: '17:30',
      starts_on: '2026-09-07', ends_on: '2027-01-08'
    });
    assert.equal(addedConflict.status, 201);
    const refreshed = await send(click(lineA, action(selected, '確認匯入')));
    assert.match(refreshed.text, /預覽/);
    assert.equal((await getSlots(secondId)).length, 0);
    assert.notEqual(action(refreshed, '確認匯入'), action(selected, '確認匯入'));
    assert.equal((await apiRequest('/rest/v1/course_schedules?id=eq.' + addedConflict.body[0].id,
      a.token, 'DELETE')).status, 200);
    const afterRemoval = await send(click(lineA, action(refreshed, '確認匯入')));
    assert.match(afterRemoval.text, /預覽/);
    assert.match((await send(click(lineA, action(afterRemoval, '確認匯入')))).text, /已匯入/);
    assert.equal((await getSlots(secondId)).length, 2);
    assert.equal((await getSlots(first.id)).length, 2);

    const duplicates = await send(text(lineA, sample.replace('14:00–16:00', '17:00–18:00')));
    const firstChoice = await send(click(lineA, action(duplicates, '選擇 1')));
    assert.match((await send(click(lineA, action(firstChoice, '確認匯入')))).text, /相同時段/);
    assert.equal((await getSlots(first.id)).length, 2);
    const thirdChoice = await send(click(lineA, action(duplicates, '另建課程')));
    assert.match((await send(click(lineA, action(thirdChoice, '確認匯入')))).text, /已匯入/);
    assert.equal((await courses(a)).length, 3);

    const bChallenge = new URL((await send(text(lineB, '綁定'))).text.split('\n').at(-1)).searchParams.get('line_link');
    const bStart = await apiRequest('/rest/v1/rpc/studyhub_line_start', b.token, 'POST', { p_challenge: bChallenge });
    assert.equal(bStart.status, 200);
    assert.match((await send(event(lineB, { type: 'accountLink', link: { result: 'ok', nonce: bStart.body.nonce } }))).text, /已綁定/);
    const pending = await send(text(lineA, sample.replace('資料結構', '尚未確認')));
    assert.match((await send(click(lineB, action(pending, '確認匯入')))).text, /失效/);
    assert.deepEqual(await courses(b), []);

    if (testTasks) {
      const tasks = async account => (await apiRequest('/rest/v1/todos?select=title,course_id,planned_date,due_date', account.token)).body;
      const todo = await send(text(lineA, '待辦｜整理筆記'));
      assert.match(todo.text, /待辦預覽.*整理筆記/s);
      assert.deepEqual(await tasks(a), []);
      const ok = click(lineA, action(todo, '確認匯入'));
      const start = replies.length;
      const attempts = await Promise.all([ok, click(lineA, ok.postback.data)].map(value =>
        deliver(JSON.stringify({ events: [value] }))));
      assert.deepEqual(attempts.map(response => response.status), [200, 200]);
      assert.equal(replies.slice(start).filter(reply => /已新增任務/.test(reply.text)).length, 1);
      await send(ok);
      const cancel = await send(text(lineA, '待辦｜應取消\n計畫日｜2026-12-15'));
      assert.match((await send(click(lineA, action(cancel, '取消')))).text, /已取消/);
      assert.match((await send(click(lineA, action(cancel, '確認匯入')))).text, /失效/);
      assert.match((await send(text(lineB, '作業｜資料結構｜越權作業'))).text, /找不到/);

      const assignment = await send(text(lineA, '作業｜資料結構｜作業驗收\n計畫日｜2026-12-15\n截止日｜2026-12-16'));
      assert.equal(assignment.quickReply.items.some(item => item.action.label === '確認匯入'), false);
      const chosen = await send(click(lineA, action(assignment, '選擇 2')));
      assert.match(chosen.text, /指定科目.*另一位教師/);
      const confirmTask = action(chosen, '確認匯入');
      assert.match((await send(click(lineB, confirmTask))).text, /失效/);
      assert.match((await send(click(lineA, confirmTask))).text, /已新增任務/);
      for (const input of ['待辦｜僅計畫\n計畫日｜2026-12-15', '待辦｜僅截止\n截止日｜2026-12-16']) {
        const preview = await send(text(lineA, input));
        assert.match((await send(click(lineA, action(preview, '確認匯入')))).text, /已新增任務/);
      }
      const saved = await tasks(a);
      assert.equal(saved.length, 4);
      for (const row of [
        { title: '整理筆記', course_id: null, planned_date: null, due_date: null },
        { title: '作業驗收', course_id: secondId, planned_date: '2026-12-15', due_date: '2026-12-16' },
        { title: '僅計畫', course_id: null, planned_date: '2026-12-15', due_date: null },
        { title: '僅截止', course_id: null, planned_date: null, due_date: '2026-12-16' }
      ]) assert.deepEqual(saved.find(task => task.title === row.title), row);
      assert.deepEqual(await tasks(b), []);
    }

    await page.goto(site);
    await page.locator('#line-binding-state').getByText('LINE 已綁定。', { exact: true }).waitFor();
    await page.locator('#nav-courses').click();
    const cards = page.locator('#course-list-container article').filter({ hasText: '資料結構' });
    await cards.nth(2).waitFor();
    await page.locator('#nav-calendar').click();
    // Set the calendar explicitly to a date inside the imported semester.
    await page.locator('#view-btn-month').click();
    const moveMonth = async () => {
      const heading = await page.locator('#calendar-title').textContent();
      const [, year, month] = /^(\d+)年 (\d+)月$/.exec(heading);
      return (Number(year) - 2026) * 12 + Number(month) - 12;
    };
    for (let offset = await moveMonth(); offset !== 0; offset = await moveMonth()) {
      await page.locator(offset > 0 ? '#calendar-prev' : '#calendar-next').click();
    }
    await page.locator('#calendar-view-container').getByText('資料結構', { exact: true }).first().waitFor();
    if (testTasks) {
      const calendar = page.locator('#calendar-view-container');
      await calendar.getByText(/計畫.*作業驗收/).waitFor();
      await calendar.getByText(/截止.*作業驗收/).waitFor();
      await calendar.getByText(/計畫.*僅計畫/).waitFor();
      await calendar.getByText(/截止.*僅截止/).waitFor();
    }
    await page.locator('#nav-todos').click();
    assert.equal(await page.locator('#todo-course option').filter({ hasText: '資料結構' }).count(), 3);
    if (testTasks) {
      await page.locator('#todo-list-container').getByText('整理筆記', { exact: true }).waitFor();
      await page.locator('#todo-list-container').getByText('作業驗收', { exact: true }).waitFor();
      console.log('PASS: task/assignment preview, cancel, replay, concurrent confirmation, ownership, distinct dates, calendar and todo reads');
    }
    const listTasks = async () => (await apiRequest('/rest/v1/todos?order=id', a.token)).body;
    let oldTaskConfirmation;
    let beforeUnlink;
    if (testTasks) {
      beforeUnlink = await listTasks();
      const preview = await send(text(lineA, '作業｜資料結構｜等待封存'));
      const chosen = await send(click(lineA, action(preview, '選擇 2')));
      assert.match(chosen.text, /指定科目.*另一位教師/);
      assert.equal((await apiRequest('/rest/v1/courses?id=eq.' + secondId, a.token, 'PATCH',
        { deleted_at: new Date().toISOString() })).status, 200);
      const reply = await send(click(lineA, action(chosen, '確認匯入')));
      assert.match(reply.text, /請選擇/);
      assert.equal(reply.quickReply.items.some(item => item.action.label === '確認匯入'), false);
      assert.deepEqual(await listTasks(), beforeUnlink);
      const pendingTask = await send(text(lineA, '待辦｜重新綁定後應失效'));
      oldTaskConfirmation = action(pendingTask, '確認匯入');
    }
    await page.locator('#nav-dashboard').click();
    page.once('dialog', dialog => dialog.accept());
    await button('解除 LINE 綁定').click();
    await page.locator('#line-binding-state').getByText(/尚未綁定/).waitFor();
    assert.match((await send(click(lineA, action(pending, '確認匯入')))).text, /完成綁定/);
    if (testTasks) assert.match((await send(click(lineA, oldTaskConfirmation))).text, /完成綁定/);
    const relink = new URL((await send(text(lineA, '綁定'))).text.split('\n').at(-1)).searchParams.get('line_link');
    const restarted = await apiRequest('/rest/v1/rpc/studyhub_line_start', a.token, 'POST', { p_challenge: relink });
    assert.match((await send(event(lineA, { type: 'accountLink', link: { result: 'ok', nonce: restarted.body.nonce } }))).text, /已綁定/);
    assert.match((await send(click(lineA, action(pending, '確認匯入')))).text, /失效/);
    if (testTasks) {
      assert.match((await send(click(lineA, oldTaskConfirmation))).text, /失效/);
      assert.deepEqual(await listTasks(), beforeUnlink);
      console.log('PASS: archive after preview and unlink/relink reject stale task confirmations without writes');
    }
    assert.equal((await courses(a)).length, 3);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
  console.log('PASS: signed webhook and tamper rejection, official redirect and one-time pairing, preview/cancel/confirm, duplicate/replay, same-name selection, overlap, atomic rollback, account isolation, unlink and website course/calendar/todo reads');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
