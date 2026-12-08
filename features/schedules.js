import { matchesRule, overlaps, weekdays } from '../utils/schedule-dates.js';

export function createSchedules({ document, service, exceptionService, readCourses, readExceptions, replaceExceptions, confirm, onChange }) {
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
    get('exceptions').hidden = true;
  }

  function render() {
    const course = activeCourse();
    panel.hidden = !course;
    get('reload').disabled = busy;
    get('fields').disabled = busy;
    get('submit').disabled = busy || !ready;
    renderExceptions(course && rules.find(rule => rule.id === editId));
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

  function renderExceptions(rule) {
    const section = get('exceptions');
    section.hidden = !rule;
    if (!rule) return;
    const list = get('exception-list');
    list.replaceChildren();
    const exceptions = readExceptions().filter(row => row.schedule_id === rule.id)
      .sort((a, b) => a.original_date.localeCompare(b.original_date));
    if (!exceptions.length) list.textContent = '目前沒有單次例外。';
    for (const row of exceptions) {
      const valid = matchesRule(rule, row.original_date);
      const item = document.createElement('li');
      item.className = 'border rounded-lg p-2';
      const details = document.createElement('p');
      const change = row.cancelled ? '停課' : [
        '調課至 ' + row.moved_date,
        row.start_time.slice(0, 5) + '–' + row.end_time.slice(0, 5),
        row.classroom || '沿用時段教室'
      ].join(' · ');
      details.textContent = ['原上課日期 ' + row.original_date, change, valid ? '生效中' : '暫時失效'].join(' · ');
      item.append(details);
      if (!valid) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'border rounded px-3 py-1 mt-1';
        button.textContent = '移除此例外';
        button.disabled = busy;
        button.addEventListener('click', () => removeException(rule.id, row.original_date));
        item.append(button);
      }
      list.append(item);
    }
  }

  function open(id, ruleId) {
    if (busy && ready) return;
    courseId = id;
    resetForm();
    render();
    const rule = rules.find(row => row.id === ruleId && row.course_id === id);
    if (rule && ready) return edit(rule);
    else get('title').focus();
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
    return run(async version => {
      await refreshExceptions(rule.id, user.id, version);
    });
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

  async function refreshExceptions(id, ownerId, version) {
    try {
      const rows = await exceptionService.list(ownerId, id);
      if (version !== epoch) return null;
      replaceExceptions(id, rows);
      return rows;
    } catch {
      if (version === epoch) status.textContent = '無法讀取最新單次例外，請重試。';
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
      if (id && !await confirmExceptionChanges(id, ownerId, values, version)) return;
      if (version !== epoch || activeCourse()?.id !== course.id) return;
      const row = await service.save(id, ownerId, course.id, values);
      return () => {
        rules = id ? rules.map(rule => rule.id === id ? row : rule) : [...rules, row];
        resetForm();
        status.textContent = '每週時段已儲存至雲端。';
      };
    });
  }

  async function confirmExceptionChanges(id, ownerId, values, version) {
    const current = rules.find(rule => rule.id === id);
    if (!current) {
      status.textContent = '這組時段已不存在，請重新讀取雲端課程。';
      return false;
    }
    const changed = current.weekday !== values.weekday ||
      current.starts_on !== values.starts_on || current.ends_on !== values.ends_on;
    if (!changed) return true;
    const exceptions = await refreshExceptions(id, ownerId, version);
    if (!exceptions) return false;
    const counts = { inactive: 0, reactivated: 0 };
    for (const row of exceptions) {
      const before = matchesRule(current, row.original_date);
      const after = matchesRule(values, row.original_date);
      if (before && !after) counts.inactive++;
      if (!before && after) counts.reactivated++;
    }
    if (!counts.inactive && !counts.reactivated) return true;
    const prompt = counts.inactive + ' 筆單次例外將暫時失效，' +
      counts.reactivated + ' 筆將重新生效。仍要儲存嗎？';
    if (confirm(prompt)) return true;
    status.textContent = '已取消儲存，輸入已保留。';
    return false;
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
    if (!activeCourse() || !ready || busy) return;
    return run(async version => {
      const exceptions = await refreshExceptions(id, user.id, version);
      if (!exceptions || !activeCourse()) return;
      if (!confirm('確定移除整組時段？這會永久刪除 ' + exceptions.length + ' 筆單次例外（包含失效例外）。')) return;
      await service.remove(id);
      return () => {
        rules = rules.filter(rule => rule.id !== id);
        replaceExceptions(id, []);
        if (editId === id) resetForm();
        status.textContent = '已移除時段。';
      };
    });
  }

  function removeException(id, originalDate) {
    if (!activeCourse() || !ready || busy) return;
    const ownerId = user.id;
    return run(async version => {
      const [latestRules, exceptions] = await Promise.all([
        readRules(version, '無法讀取最新課表，請重試。'),
        refreshExceptions(id, ownerId, version)
      ]);
      if (!latestRules || !exceptions || version !== epoch || !activeCourse()) return;
      rules = latestRules;
      const rule = rules.find(row => row.id === id);
      if (!rule || !exceptions.some(row => row.original_date === originalDate)) return;
      if (matchesRule(rule, originalDate)) {
        status.textContent = '此例外已重新生效，請到行事曆管理。';
        return;
      }
      if (!confirm('確定永久移除原上課日期 ' + originalDate + ' 的失效例外？')) return;
      await exceptionService.remove(ownerId, id, originalDate);
      return () => {
        replaceExceptions(id, exceptions.filter(row => row.original_date !== originalDate));
        status.textContent = '已移除失效例外。';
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
