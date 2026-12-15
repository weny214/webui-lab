const weekdays = '日一二三四五六';
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const help = '請傳送以下格式（教師、教室可省略）：\n匯入課程｜資料結構\n教師｜王老師\n教室｜資工系館 301\n日期｜2026-09-07 ~ 2027-01-08\n時段｜週二 09:00–12:00\n時段｜週四 14:00–16:00｜資訊實驗室\n\n也可傳送「待辦｜任務名稱」或「作業｜課程名稱｜任務名稱」。可另加「計畫日｜YYYY-MM-DD」與「截止日｜YYYY-MM-DD」。';

function dateValid(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith('0000')) return false;
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function parseImport(text) {
  const [heading, ...lines] = text.trim().split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const [, name] = /^匯入課程｜([^｜]+)$/.exec(heading ?? '') ?? [];
  const size = value => [...value].length;
  if (!name?.trim() || size(name.trim()) > 100) throw new Error('課名必填，最多 100 字。');
  const draft = { name: name.trim(), teacher: '', classroom: '', slots: [] };
  const used = new Set();
  const slotKeys = new Set();
  for (const line of lines) {
    const [field, value, room, ...extra] = line.split('｜').map(part => part.trim());
    if (!value || extra.length || (room !== undefined && field !== '時段')) throw new Error('請使用固定欄位格式。');
    if (field !== '時段' && used.has(field)) throw new Error('同一欄位只能填一次。');
    used.add(field);
    if (field === '教師' || field === '教室') {
      if (size(value) > 100) throw new Error('教師及教室最多 100 字。');
      draft[field === '教師' ? 'teacher' : 'classroom'] = value;
    } else if (field === '日期') {
      const dates = value.split(/\s*[~～]\s*/);
      if (dates.length !== 2 || !dates.every(dateValid) || dates[0] > dates[1]) {
        throw new Error('日期須為有效的 YYYY-MM-DD ~ YYYY-MM-DD，起日不得晚於迄日。');
      }
      [draft.starts_on, draft.ends_on] = dates;
    } else if (field === '時段') {
      const [, day, start, end] = /^週([日一二三四五六])\s+((?:[01]\d|2[0-3]):[0-5]\d)\s*[–-]\s*((?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value) ?? [];
      if (!day || start >= end || (room !== undefined && (!room || size(room) > 100))) {
        throw new Error('時段須為同日有效的起訖時間，教室覆寫最多 100 字。');
      }
      const key = day + start + end;
      if (slotKeys.has(key)) throw new Error('輸入包含重複時段。');
      slotKeys.add(key);
      draft.slots.push({ weekday: weekdays.indexOf(day), start_time: start, end_time: end, classroom: room ?? null });
    } else throw new Error('無法辨認欄位「' + field.slice(0, 30) + '」。');
  }
  if (!draft.starts_on || draft.slots.length < 1 || draft.slots.length > 12) {
    throw new Error('日期必填，每次請提供 1–12 組時段。');
  }
  return draft;
}

export function parseTask(text) {
  const [heading, ...lines] = text.trim().split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const [kind, ...fields] = heading.split('｜').map(part => part.trim());
  const assignment = kind === '作業';
  const title = fields.at(-1);
  if ((!assignment && kind !== '待辦') || fields.length !== (assignment ? 2 : 1) ||
      !title || [...title].length > 200 || (assignment && (!fields[0] || [...fields[0]].length > 100))) {
    throw new Error('請提供有效的課程及任務名稱，任務名稱最多 200 字。');
  }
  const task = { title, course_name: assignment ? fields[0] : null, planned_date: null, due_date: null };
  for (const line of lines) {
    const [label, date, ...extra] = line.split('｜').map(part => part.trim());
    const field = label === '計畫日' ? 'planned_date' : label === '截止日' ? 'due_date' : null;
    if (!field || task[field] || extra.length || !dateValid(date ?? '')) {
      throw new Error('計畫日與截止日可各填一次，日期格式為 YYYY-MM-DD。');
    }
    task[field] = date;
  }
  return task;
}

export function actionFor(event) {
  if (event.type === 'accountLink') {
    const { result, nonce } = event.link ?? {};
    return ['link', { result: result === 'ok' && /^[0-9a-f]{64}$/.test(nonce) ? 'ok' : 'failed', nonce }];
  }
  if (event.type === 'postback') {
    const data = new URLSearchParams(event.postback?.data);
    const id = data.get('id');
    const action = data.get('action');
    if (!uuid.test(id)) return ['help', {}];
    const choice = data.get('choice');
    const revision = data.get('revision');
    if (action === 'choose' && (choice === 'new' || uuid.test(choice))) return [action, { id, choice }];
    if (action === 'confirm' && /^\d{1,8}$/.test(revision)) return [action, { id, revision }];
    if (action === 'cancel' || action === 'show') return [action, { id, page: Number(data.get('page')) || 0 }];
    return ['help', {}];
  }
  if (event.type === 'follow') return ['bind', {}];
  if (event.type !== 'message' || event.message?.type !== 'text') return null;
  const text = event.message.text.trim();
  if (text === '綁定') return ['bind', {}];
  if (/^(待辦|作業)｜/.test(text)) return ['task_preview', parseTask(text)];
  return text.startsWith('匯入課程') ? ['preview', parseImport(text)] : ['help', {}];
}

function postback(label, action, id, values = {}) {
  return { type: 'action', action: {
    type: 'postback', label, data: new URLSearchParams({ action, id, ...values }).toString()
  } };
}

export function messageFor(result, page = 0) {
  const simple = {
    linked: 'Study Hub 已綁定。\n' + help,
    link_failed: '綁定未完成。若已有綁定，請先在 Study Hub 解除；否則請再傳「綁定」。',
    help,
    expired: '這份預覽已失效或已處理。請重新傳送匯入文字。',
    task_course_missing: '找不到此名稱的有效課程。請核對課程名稱，或在 Study Hub 新增課程後再試。',
    task_imported: '已新增任務。重新載入 Study Hub 即可查看待辦。',
    cancelled: '已取消匯入。',
    imported: '已匯入。重新載入 Study Hub 即可查看課程與時段。',
    duplicate_slot: '所選課程已有相同時段，整次匯入未儲存。請取消並修改匯入文字。',
    invalid: '匯入資料未通過驗證，整次匯入未儲存。'
  };
  if (!['preview', 'task_preview'].includes(result.kind)) return { type: 'text', text: simple[result.kind] ?? help };
  const { id, payload, warnings, choices, choice, revision } = result;
  const pageSize = 6;
  const current = Math.max(0, Math.min(Math.floor(page), Math.ceil(choices.length / pageSize) - 1));
  const visible = choices.slice(current * pageSize, (current + 1) * pageSize);
  const chosen = choices.find(row => row.id === choice);
  const isTask = result.kind === 'task_preview';
  const lines = isTask ? [
    payload.course_name ? '作業預覽' : '待辦預覽', payload.title,
    ...(payload.course_name ? ['科目：' + payload.course_name] : []),
    '計畫日：' + (payload.planned_date ?? '未設定'),
    '截止日：' + (payload.due_date ?? '未設定')
  ] : [
    '課程匯入預覽', payload.name, payload.starts_on + ' ~ ' + payload.ends_on,
    ...[payload.teacher && '教師：' + payload.teacher, payload.classroom && '教室：' + payload.classroom].filter(Boolean),
    ...payload.slots.map(slot => '週' + weekdays[slot.weekday] + ' ' + slot.start_time + '–' + slot.end_time +
      (slot.classroom ? '｜' + slot.classroom : ''))
  ];
  if (warnings?.length) {
    const names = [...new Set(warnings.map(warning => warning.name))];
    lines.push('撞課提醒：' + names.slice(0, 6).join('、') + (names.length > 6 ? ' 等' + names.length + '項' : ''));
  }
  const identify = row => [row.name, row.teacher, row.classroom, row.id.slice(0, 8)].filter(Boolean).join('｜');
  const items = [];
  if (choice) {
    if (isTask) {
      if (chosen) lines.push('指定科目：' + identify(chosen));
    } else lines.push(chosen ? '加入既有課程：' + identify(chosen) + '（沿用原課程資料）' : '另建一門課程');
    items.push(postback('確認匯入', 'confirm', id, { revision }));
  } else lines.push(isTask ? '請選擇要指定的科目。' : '找到同名課程，請選擇要加入的課程或另建。');

  visible.forEach((row, index) => {
    const number = current * pageSize + index + 1;
    lines.push(number + '．' + identify(row));
    items.push(postback('選擇 ' + number, 'choose', id, { choice: row.id }));
  });
  if (!isTask && choices.length) items.push(postback('另建課程', 'choose', id, { choice: 'new' }));
  if (current > 0) items.push(postback('上一頁', 'show', id, { page: current - 1 }));
  if ((current + 1) * pageSize < choices.length) items.push(postback('下一頁', 'show', id, { page: current + 1 }));
  items.push(postback('取消', 'cancel', id));
  return { type: 'text', text: lines.join('\n'), quickReply: { items } };
}

export function createWebhook({ secret, webUrl, db, line }) {
  const signingKey = crypto.subtle.importKey('raw', new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' }, false, ['verify']);

  return async request => {
    if (request.method !== 'POST') return new Response(null, { status: 405 });
    const body = await request.arrayBuffer();
    let signature;
    try {
      signature = Uint8Array.from(atob(request.headers.get('x-line-signature') ?? ''), char => char.charCodeAt(0));
    } catch {
      return new Response(null, { status: 401 });
    }
    if (!await crypto.subtle.verify('HMAC', await signingKey, signature, body)) {
      return new Response(null, { status: 401 });
    }
    let events;
    try {
      ({ events } = JSON.parse(new TextDecoder().decode(body)));
      if (!Array.isArray(events)) return new Response(null, { status: 400 });
    } catch {
      return new Response(null, { status: 400 });
    }
    try {
      for (const event of events) {
        const user = event.source?.userId;
        if (!user || event.source.type !== 'user' || !event.webhookEventId || event.mode === 'standby') continue;
        let action;
        let error;
        try { action = actionFor(event); } catch (caught) {
          action = ['help', {}];
          error = caught.message;
        }
        if (!action) continue;
        const [kind, data] = action;
        const result = await db('studyhub_line_event', {
          p_event: event.webhookEventId, p_line: user, p_action: kind, p_data: data
        });
        if (result.kind === 'duplicate') continue;
        let message;
        if (result.kind === 'needs_link') {
          const { linkToken } = await line('user/' + encodeURIComponent(user) + '/linkToken');
          const id = await db('studyhub_line_challenge', { p_line: user, p_token: linkToken });
          const url = new URL(webUrl);
          url.searchParams.set('line_link', id);
          message = { type: 'text', text: '請開啟連結，登入 Study Hub 並完成綁定。連結有效約 9 分鐘。\n' + url.href };
        } else message = error ? { type: 'text', text: error + '\n\n' + help } : messageFor(result, data.page);
        if (event.replyToken) await line('message/reply', { replyToken: event.replyToken, messages: [message] });
      }
    } catch {
      return new Response(null, { status: 502 });
    }
    return new Response(null, { status: 200 });
  };
}
