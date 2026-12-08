import { timesOverlap } from '../utils/schedule-dates.js';
import { createOccurrenceLookup, occurrenceKey } from '../utils/schedule-occurrences.js';

export function createScheduleExceptions({ document, service, scheduleService, readCourses, confirm, onChange, editSeries }) {
  const get = id => document.getElementById('exception-' + id);
  const dialog = get('dialog');
  const form = get('form');
  const reload = document.getElementById('calendar-exception-reload');
  const status = document.getElementById('calendar-exception-status');
  const message = get('status');
  let selected = null;
  let rows = [];
  let owner = null;
  let epoch = 0;
  let ready = false;
  let busy = false;

  function render() {
    get('edit-once').disabled = busy || !ready;
    get('fields').disabled = busy || !ready;
    get('close').disabled = busy;
    get('edit-series').disabled = busy;
    reload.hidden = !owner || ready;
    reload.disabled = busy;
  }

  function open(lesson) {
    selected = lesson;
    const { rule, course, originalDate, exception, date, startTime, endTime } = lesson;
    get('title').textContent = course.name;
    get('original').textContent = '原上課日期 ' + originalDate;
    get('date').value = date;
    get('start').value = startTime.slice(0, 5);
    get('end').value = endTime.slice(0, 5);
    get('classroom').value = exception?.classroom || '';
    get('classroom').placeholder = rule.classroom ?? course.classroom ?? '';
    get('cancel-class').hidden = Boolean(exception?.cancelled);
    get('restore').hidden = !exception;
    form.hidden = true;
    message.textContent = ready ? '' : '請先重新讀取單次調課，再修改這堂課。';
    render();
    dialog.showModal();
  }

  async function load() {
    if (!owner || busy) return;
    const version = epoch;
    busy = true;
    status.textContent = '正在讀取單次調課…';
    render();
    try {
      const result = await service.list(owner);
      if (version !== epoch) return;
      rows = result;
      ready = true;
      status.textContent = '';
      onChange();
    } catch (error) {
      if (version !== epoch) return;
      status.textContent = error.code === 'PGRST205'
        ? '目前連線的 Supabase 缺少單次調課資料表，請確認已套用 migration 006。'
        : '單次調課讀取失敗，請重新讀取。';
    } finally {
      if (version === epoch) {
        busy = false;
        render();
      }
    }
  }

  function setUser(user) {
    epoch++;
    if (dialog.open) dialog.close();
    selected = null;
    rows = [];
    owner = user?.id ?? null;
    ready = busy = false;
    status.textContent = '';
    render();
    return load();
  }

  function confirmMove(values, rules, exceptions, originalKey) {
    const courses = new Map(readCourses().map(course => [course.id, course]));
    for (const rule of rules) {
      if (rule.course) courses.set(rule.course_id, { ...rule.course, id: rule.course_id });
    }
    const lessons = createOccurrenceLookup(rules, [...courses.values()], exceptions)(values.moved_date);
    const conflicts = lessons.filter(lesson => !lesson.exception?.cancelled &&
      occurrenceKey(lesson.rule.id, lesson.originalDate) !== originalKey &&
      timesOverlap(values.start_time, values.end_time, lesson.startTime, lesson.endTime));
    const names = [...new Set(conflicts.map(lesson => lesson.course.name))];
    return !names.length || confirm('此堂課與「' + names.join('、') + '」撞課。仍要儲存嗎？');
  }

  async function mutate(values, successMessage) {
    if (!selected || !owner || busy || !ready) return;
    const version = epoch;
    const userId = owner;
    const { rule, originalDate } = selected;
    const key = occurrenceKey(rule.id, originalDate);
    const same = row => occurrenceKey(row.schedule_id, row.original_date) === key;
    busy = true;
    message.textContent = '正在儲存…';
    render();
    let reading = true;
    try {
      const moving = values && !values.cancelled;
      const [latest, rules] = await Promise.all([
        service.list(userId),
        moving ? scheduleService.list() : []
      ]);
      if (version !== epoch) return;
      reading = false;
      if (moving && !confirmMove(values, rules, latest, key)) {
        message.textContent = '已取消儲存，輸入已保留。';
        return;
      }
      const existing = latest.some(same);
      let saved;
      if (values) saved = await service.save(userId, rule.id, originalDate, values, existing);
      else if (existing) await service.remove(userId, rule.id, originalDate);
      if (version !== epoch) return;
      rows = latest.filter(row => !same(row));
      if (saved) rows.push(saved);
      dialog.close();
      status.textContent = successMessage;
      onChange();
    } catch (error) {
      if (version !== epoch) return;
      if (reading) message.textContent = '無法讀取最新課表，輸入已保留。請再按一次儲存重試。';
      else if (error.code === '23505') message.textContent = '此課堂已在其他頁面調整，請再試一次。';
      else message.textContent = '單次調課儲存失敗，輸入已保留。請重試。';
    } finally {
      if (version === epoch) {
        busy = false;
        render();
      }
    }
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const moved_date = get('date').value;
    const start_time = get('start').value;
    const end_time = get('end').value;
    if (!moved_date || !start_time || !end_time || start_time >= end_time) {
      message.textContent = '請填寫日期，並讓結束時間晚於開始時間。';
      return;
    }
    return mutate({
      cancelled: false, moved_date, start_time, end_time, classroom: get('classroom').value.trim() || null
    }, '這堂課已更新。');
  });
  get('cancel-class').addEventListener('click', () => {
    if (!confirm('確定取消這堂課？')) return;
    return mutate({ cancelled: true, moved_date: null, start_time: null, end_time: null, classroom: null }, '這堂課已取消。');
  });
  get('restore').addEventListener('click', () => mutate(null, '這堂課已恢復原課表。'));
  get('edit-once').addEventListener('click', () => {
    form.hidden = false;
    get('date').focus();
  });
  get('edit-series').addEventListener('click', () => {
    if (!selected || busy) return;
    const { rule } = selected;
    dialog.close();
    editSeries(rule);
  });
  get('close').addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => {
    if (busy) event.preventDefault();
  });
  reload.addEventListener('click', load);

  function replaceForSeries(scheduleId, exceptions) {
    rows = rows.filter(row => row.schedule_id !== scheduleId).concat(exceptions);
  }

  return { open, setUser, replaceForSeries, read: () => rows };
}
