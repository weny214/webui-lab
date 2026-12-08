import { overlaps, weekdays } from '../utils/schedule-dates.js';

export function createSchedules({ document, service, readCourses, confirm, onChange }) {
  const get = id => document.getElementById('schedule-' + id);
  const panel = get('panel');
  const status = get('status');
  const form = get('form');
  const slotFields = ['weekday', 'start_time', 'end_time', 'starts_on', 'ends_on'];
  const fields = [...slotFields, 'teacher', 'classroom'];
  const schemaMessage = '目前連線的 Supabase 無法存取課表資料表。請確認已套用 migration 005 並重新載入 Data API 的結構快取。';
  let rules = [];
  let user = null;
  let courseId = null;
  let editId = null;
  let epoch = 0;
  let ready = false;
  let loadStatus = '';
  let busy = false;

  function activeCourse() {
    return readCourses().find(course => course.id === courseId && !course.deleted_at);
  }

  function resetForm() {
    form.reset();
    editId = null;
    get('submit').textContent = '新增時段';
    get('cancel').hidden = true;
  }

  function render() {
    const course = activeCourse();
    panel.hidden = !course;
    get('reload').disabled = busy;
    get('fields').disabled = busy;
    get('submit').disabled = busy || !ready;
    if (!course) return;

    get('title').textContent = course.name + ' · 每週時段';
    for (const field of ['teacher', 'classroom']) {
      get(field).placeholder = course[field] || '沿用課程設定';
    }
    const list = get('list');
    list.replaceChildren();
    const slots = rules.filter(rule => rule.course_id === courseId)
      .sort((a, b) => a.weekday - b.weekday || a.start_time.localeCompare(b.start_time));
    if (ready && !slots.length) list.textContent = '尚未設定每週時段。';
    for (const rule of slots) {
      const row = document.createElement('li');
      row.className = 'border rounded-lg p-3 space-y-2';
      const text = document.createElement('div');
      text.textContent = [
        '週' + weekdays[rule.weekday] + ' ' + rule.start_time.slice(0, 5) + '–' + rule.end_time.slice(0, 5),
        rule.starts_on + ' 至 ' + rule.ends_on,
        rule.teacher ?? course.teacher,
        rule.classroom ?? course.classroom
      ].filter(Boolean).join(' · ');
      row.append(text);
      for (const [label, action] of [['編輯時段', () => edit(rule)], ['移除時段', () => remove(rule.id)]]) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'border rounded px-3 py-1 mr-2';
        button.textContent = label;
        button.disabled = busy || !ready;
        button.addEventListener('click', action);
        row.append(button);
      }
      list.append(row);
    }
  }

  function open(id) {
    if (busy && ready) return;
    courseId = id;
    resetForm();
    render();
    get('title').focus();
  }

  function edit(rule) {
    editId = rule.id;
    for (const field of fields) {
      const value = rule[field] ?? '';
      get(field).value = field.endsWith('_time') ? value.slice(0, 5) : value;
    }
    get('submit').textContent = '儲存時段';
    get('cancel').hidden = false;
    get('weekday').focus();
  }

  async function run(work) {
    if (!user || busy) return;
    const version = epoch;
    busy = true;
    render();
    try {
      const apply = await work(version);
      if (version !== epoch) return;
      apply?.();
      onChange();
    } catch (error) {
      if (version === epoch) {
        if (error.code === 'PGRST205') status.textContent = schemaMessage;
        else if (error.code === '23505') status.textContent = '此課程已存在相同的時段。';
        else status.textContent = '每週時段操作失敗：' + (error.message || error);
      }
    } finally {
      if (version === epoch) {
        busy = false;
        render();
      }
    }
  }

  function load() {
    if (!user || busy) return;
    status.textContent = loadStatus = '正在讀取雲端課表…';
    return run(async version => {
      const rows = await readRules(version, '雲端課表讀取失敗，請到課程管理重新讀取。');
      if (!rows) return;
      return () => {
        rules = rows;
        ready = true;
        status.textContent = loadStatus = '';
      };
    });
  }

  async function readRules(version, failureMessage) {
    try {
      return await service.list();
    } catch (error) {
      if (version === epoch) {
        status.textContent = loadStatus = error.code === 'PGRST205' ? schemaMessage : failureMessage;
      }
      return null;
    }
  }

  function setUser(nextUser) {
    epoch++;
    user = nextUser;
    rules = [];
    courseId = null;
    ready = busy = false;
    status.textContent = loadStatus = '';
    resetForm();
    render();
    return load();
  }

  function save(event) {
    event.preventDefault();
    const course = activeCourse();
    if (!course || !ready || busy) return;
    const values = Object.fromEntries(fields.map(field => [field, get(field).value.trim()]));
    values.weekday = Number(values.weekday);
    values.teacher ||= null;
    values.classroom ||= null;
    if (values.start_time >= values.end_time || values.starts_on > values.ends_on) {
      status.textContent = '結束時間須晚於開始時間，生效迄日須等於或晚於起日。';
      return;
    }

    const id = editId;
    const ownerId = user.id;
    return run(async version => {
      const rows = await readRules(version, '無法讀取最新課表，輸入已保留。請再按一次儲存重試。');
      if (!rows || version !== epoch) return;
      rules = rows;
      loadStatus = '';
      if (activeCourse()?.id !== course.id || !confirmSlot(values, course, id)) return;
      const row = await service.save(id, ownerId, course.id, values);
      return () => {
        rules = id ? rules.map(rule => rule.id === id ? row : rule) : [...rules, row];
        resetForm();
        status.textContent = '每週時段已儲存至雲端。';
      };
    });
  }

  function confirmSlot(values, course, id) {
    const others = rules.filter(rule => rule.id !== id);
    if (others.some(rule => rule.course_id === course.id && slotFields.every(field =>
      (field.endsWith('_time') ? rule[field].slice(0, 5) : rule[field]) === values[field]))) {
      status.textContent = '此課程已存在相同的時段。';
      return false;
    }

    const courses = new Map(readCourses().map(row => [row.id, row]));
    const conflicts = new Set();
    for (const rule of others) {
      const otherCourse = rule.course ?? courses.get(rule.course_id);
      if (otherCourse && overlaps(values, rule, otherCourse)) conflicts.add(otherCourse.name);
    }
    if (conflicts.size && !confirm('此時段與「' + [...conflicts].join('、') + '」撞課。仍要儲存嗎？')) {
      status.textContent = '已取消儲存。';
      return false;
    }
    return true;
  }

  function remove(id) {
    if (!activeCourse() || !ready || busy || !confirm('確定移除此規則及由它產生的課堂？')) return;
    return run(async () => {
      await service.remove(id);
      return () => {
        rules = rules.filter(rule => rule.id !== id);
        if (editId === id) resetForm();
        status.textContent = '已移除時段。';
      };
    });
  }

  form.addEventListener('submit', save);
  get('cancel').addEventListener('click', resetForm);
  get('reload').addEventListener('click', load);
  get('close').addEventListener('click', () => {
    if (busy && ready) return;
    courseId = null;
    resetForm();
    render();
  });
  return { open, render, setUser, read: () => rules, readStatus: () => loadStatus };
}
