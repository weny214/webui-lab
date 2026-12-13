import { taipeiCalendarDate } from '../utils/schedule-dates.js';

const dayMs = 86400000;

export function createDDayCountdowns({ document, clock, service, readCourses, confirm }) {
  const get = name => document.getElementById('d-day-' + name);
  const form = get('form');
  const title = get('title');
  const target = get('date');
  const course = get('course');
  const retry = get('retry');
  let owner;
  let generation = 0;
  let interval;
  let request;
  let rows;
  let today;
  let editing;
  let saving = false;

  function renderCourses(selected = course.value) {
    const available = readCourses().filter(row => !row.deleted_at || row.id === editing?.course_id);
    if (editing?.course_id && !available.some(row => row.id === editing.course_id)) {
      available.push({ id: editing.course_id, name: '原選科目' });
    }
    const options = [{ id: '', name: '未選科目' }, ...available];
    course.replaceChildren(...options.map(row => {
      const option = document.createElement('option');
      option.value = row.id;
      option.textContent = row.name + (row.deleted_at ? '（已封存）' : '');
      return option;
    }));
    course.value = available.some(row => row.id === selected) ? selected : '';
  }

  function renderList() {
    today = taipeiCalendarDate(clock.now()).getTime();
    const courses = new Map(readCourses().map(row => [row.id, row.name]));
    const list = (rows ?? []).slice().sort((a, b) => a.target_date.localeCompare(b.target_date) ||
      a.title.localeCompare(b.title, 'zh-TW'));
    get('empty').hidden = !rows || list.length > 0;
    get('list').replaceChildren(...list.map(row => {
      const item = document.createElement('li');
      const name = document.createElement('strong');
      name.textContent = row.title;
      const detail = document.createElement('p');
      const days = (Date.parse(row.target_date + 'T00:00:00Z') - today) / dayMs;
      const remaining = days > 0 ? '還有 ' + days + ' 天' : days === 0 ? '今天' : '已過 ' + -days + ' 天';
      detail.textContent = [row.target_date, courses.get(row.course_id), remaining].filter(Boolean).join(' · ');
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.textContent = '編輯';
      edit.setAttribute('aria-label', '編輯 ' + row.title);
      edit.addEventListener('click', () => { if (!saving) openForm(row); });
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '移除';
      remove.setAttribute('aria-label', '移除 ' + row.title);
      remove.addEventListener('click', () => {
        if (saving || !confirm('確定移除「' + row.title + '」的倒數？')) return;
        return write(async (id, previous) => {
          await service.remove(id, row.id);
          return previous.filter(item => item.id !== row.id);
        });
      });
      item.append(name, detail, edit, remove);
      return item;
    }));
  }

  function closeForm() {
    editing = null;
    form.hidden = true;
    title.value = target.value = course.value = '';
  }

  function openForm(row) {
    editing = row;
    title.value = row?.title ?? '';
    target.value = row?.target_date ?? '';
    renderCourses(row?.course_id ?? '');
    get('status').textContent = '';
    form.hidden = false;
    title.focus();
  }

  async function refresh() {
    if (!owner || request || saving) return;
    const current = new AbortController();
    request = current;
    retry.hidden = true;
    get('status').textContent = '正在讀取 D-Day 倒數…';
    try {
      const result = await service.list(owner, current.signal);
      if (request !== current) return;
      rows = result;
      renderList();
      get('add').disabled = false;
      get('status').textContent = '';
    } catch {
      if (request !== current) return;
      get('status').textContent = '無法讀取 D-Day 倒數，請重試。';
      retry.hidden = false;
    } finally {
      if (request === current) request = null;
    }
  }

  function setSaving(value) {
    saving = value;
    for (const element of [title, target, course, get('add'), get('save'), get('cancel')]) element.disabled = value;
  }

  async function write(operation) {
    const version = generation;
    setSaving(true);
    get('status').textContent = '正在儲存…';
    try {
      const result = await operation(owner, rows);
      if (version !== generation) return;
      rows = result;
      closeForm();
      renderList();
      get('status').textContent = '';
    } catch {
      if (version === generation) get('status').textContent = '無法儲存變更，請重試。';
    } finally {
      if (version === generation) setSaving(false);
    }
  }

  function setUser(id) {
    generation++;
    clock.clearInterval(interval);
    request?.abort();
    request = null;
    owner = id;
    rows = null;
    setSaving(false);
    closeForm();
    course.replaceChildren();
    get('add').disabled = true;
    retry.hidden = true;
    get('status').textContent = '';
    renderList();
    if (!owner) return;
    interval = clock.setInterval(() => {
      if (today !== taipeiCalendarDate(clock.now()).getTime()) renderList();
    }, 1000);
    return refresh();
  }

  get('add').addEventListener('click', () => openForm(null));
  get('cancel').addEventListener('click', closeForm);
  retry.addEventListener('click', refresh);
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (!owner || saving || !rows) return;
    const name = title.value.trim();
    if (!name || !target.value) {
      get('status').textContent = '請填寫名稱及目標日期。';
      return;
    }
    const values = { title: name, target_date: target.value, course_id: course.value || null };
    const rowId = editing?.id;
    return write(async (id, previous) => {
      const row = await service.save(id, rowId, values);
      return [...previous.filter(item => item.id !== row.id), row];
    });
  });

  function coursesChanged() {
    if (!form.hidden) renderCourses();
    if (rows) renderList();
  }
  return { setUser, coursesChanged };
}
