import { STUDY_HISTORY_PAGE } from '../services/study-timer.js';

const modes = {
  focus: { budget: 25 * 60_000, label: '專注' },
  break: { budget: 5 * 60_000, label: '休息' },
  free: { budget: null, label: '自由計時' }
};
const timeFormat = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', dateStyle: 'short', timeStyle: 'medium'
});

function formatDuration(seconds) {
  const minutes = Math.floor(seconds / 60);
  return String(minutes).padStart(2, '0') + ':' + String(seconds % 60).padStart(2, '0');
}

export function createPomodoro({ document, clock, service, newId, confirm, readCourses, getFocusMinutes, onSessionEnded }) {
  const get = id => document.getElementById(id);
  let owner = null;
  let epoch = 0;
  let mode = 'focus';
  let active = null;
  let clockOffset = 0;
  let interval;
  let lastSync = 0;
  let ready = false;
  let busy = false;
  let pending = null;
  let stateRead = null;
  let readFailed = false;
  let studyStatus = '';
  let records = [];
  let hasMore = false;
  let historyBusy = false;
  let historyVersion = 0;

  function elapsed() {
    if (!active) return 0;
    const running = active.running_since
      ? Math.max(0, clock.now() + clockOffset - Date.parse(active.running_since)) : 0;
    return active.active_ms + running;
  }

  function remaining() {
    return Math.max(0, modes[mode].budget - elapsed());
  }

  function accept(snapshot) {
    active = snapshot.active;
    if (active) mode = active.mode;
    clockOffset = Date.parse(snapshot.server_now) - clock.now();
    lastSync = clock.now();
    ready = true;
    readFailed = false;
  }

  function renderCourses() {
    const select = get('timer-course');
    const selected = select.value;
    const linked = active?.course_id;
    const courses = readCourses().filter(row => !row.deleted_at);
    const empty = document.createElement('option');
    empty.value = '';
    empty.textContent = '不指定科目';
    select.replaceChildren(empty);
    for (const course of courses) {
      const option = document.createElement('option');
      option.value = course.id;
      option.textContent = course.name;
      select.append(option);
    }
    if (linked && !courses.some(course => course.id === linked)) {
      const option = document.createElement('option');
      option.value = linked;
      option.textContent = active.course_name || '原科目';
      select.append(option);
    }
    select.value = active ? linked || '' : courses.some(course => course.id === selected) ? selected : '';
  }

  function render() {
    const label = modes[mode].label;
    const locked = !ready || busy || Boolean(pending);
    for (const value of Object.keys(modes)) {
      const button = get('mode-' + value);
      button.disabled = locked || Boolean(active);
      button.setAttribute('aria-pressed', String(mode === value));
    }
    get('timer-display').textContent = formatDuration(modes[mode].budget === null
      ? Math.floor(elapsed() / 1000) : Math.ceil(remaining() / 1000));
    const toggle = get('timer-toggle-btn');
    toggle.textContent = active ? active.running_since ? '暫停' : '繼續' : '開始' + label;
    toggle.disabled = locked;
    get('timer-reset-btn').disabled = locked || !active;
    const finish = get('timer-finish-btn');
    finish.textContent = mode === 'break' ? '結束休息' : '結束並儲存';
    finish.disabled = locked || !active;
    get('timer-course').disabled = locked || Boolean(active) || mode === 'break';
    get('timer-course-field').hidden = mode === 'break';
    get('timer-task').textContent = active?.todo_title ? '任務 · ' + active.todo_title : '';
    get('timer-save-status').textContent = studyStatus;
    get('timer-save-retry').hidden = !owner || (!pending && ready && !readFailed);
    get('timer-save-retry').disabled = busy;
    get('timer-local-minutes').textContent = getFocusMinutes() + ' 分鐘';
  }

  function renderHistory() {
    const list = get('timer-history');
    list.replaceChildren();
    if (!records.length && !historyBusy) list.textContent = '目前沒有雲端學習紀錄。';
    for (const row of records) {
      const item = document.createElement('li');
      item.className = 'border rounded-lg p-3';
      const title = document.createElement('strong');
      title.textContent = [modes[row.mode].label, row.course_name || '未指定科目', row.todo_title]
        .filter(Boolean).join(' · ');
      const detail = document.createElement('div');
      detail.textContent = timeFormat.format(new Date(row.started_at)) + ' 至 ' +
        timeFormat.format(new Date(row.ended_at)) + ' · 專注 ' + row.focused_seconds + ' 秒';
      item.append(title, detail);
      list.append(item);
    }
    get('timer-history-more').hidden = !hasMore;
    get('timer-history-more').disabled = historyBusy;
    get('timer-history-reload').disabled = historyBusy || !owner;
  }

  async function loadHistory(more = false) {
    if (!owner || (more && historyBusy)) return;
    const version = ++historyVersion;
    const offset = more ? records.length : 0;
    historyBusy = true;
    const status = get('timer-history-status');
    status.textContent = '正在讀取學習紀錄…';
    renderHistory();
    try {
      const rows = await service.history(offset);
      if (version !== historyVersion) return;
      const byId = new Map((more ? [...records, ...rows] : rows).map(row => [row.id, row]));
      records = [...byId.values()];
      hasMore = rows.length === STUDY_HISTORY_PAGE;
      status.textContent = '';
    } catch {
      if (version === historyVersion) status.textContent = '無法讀取學習紀錄，請重試。';
    } finally {
      if (version === historyVersion) {
        historyBusy = false;
        renderHistory();
      }
    }
  }

  async function sync() {
    if (!owner || busy || pending) return;
    const version = epoch;
    busy = true;
    render();
    try {
      stateRead = service.read();
      const result = await stateRead;
      if (version !== epoch) return;
      const previous = active;
      accept(result);
      studyStatus = '';
      if (previous?.course_id !== active?.course_id) renderCourses();
      if (previous && previous.id !== active?.id) {
        void loadHistory();
        if (previous.mode !== 'break') void onSessionEnded();
      }
    } catch (error) {
      if (version === epoch) {
        lastSync = clock.now();
        readFailed = true;
        studyStatus = error.code === 'PGRST202'
          ? '雲端計時尚未啟用，請確認已套用 migration 007。'
          : '無法讀取雲端計時。請重試同步。';
      }
    } finally {
      if (version === epoch) {
        stateRead = null;
        busy = false;
        render();
      }
    }
  }

  async function send(request = pending) {
    if (!owner || !request || busy) return;
    const version = epoch;
    pending = request;
    busy = true;
    studyStatus = '正在儲存雲端計時…';
    render();
    try {
      const result = await service[request.type](request);
      if (version !== epoch) return;
      const previous = active;
      const priorMode = mode;
      accept(result);
      pending = null;
      studyStatus = request.type === 'start' && active?.id !== request.id && active
        ? '已有一段計時正在進行。' : '已同步雲端計時。';
      if (request.action === 'expire' && !active) {
        studyStatus = priorMode === 'break' ? '休息時間已結束。' : '專注計時已結束。';
      }
      renderCourses();
      if (!active || request.action === 'finish' || request.action === 'expire') void loadHistory();
      if (previous && previous.mode !== 'break' && previous.id !== active?.id) void onSessionEnded();
    } catch (error) {
      if (version !== epoch) return;
      if (['22023', '23514', '42501'].includes(error.code)) {
        pending = null;
        studyStatus = '無法開始或更新計時，請檢查科目、任務與登入狀態。';
      } else {
        studyStatus = '雲端計時尚未確認儲存，請重試同一次操作。';
      }
    } finally {
      if (version === epoch) {
        busy = false;
        render();
      }
    }
  }

  function change(action) {
    if (active && !pending) return send({ type: 'change', id: active.id, revision: active.revision, action });
  }

  async function start(todo) {
    const version = epoch;
    if (stateRead) {
      await stateRead.catch(() => {});
      if (version !== epoch) return;
    }
    if (!ready || busy || pending) return;
    if (active) {
      studyStatus = '已有一段計時正在進行。請先結束該計時。';
      render();
      return;
    }
    if (todo) mode = 'free';
    return send({
      type: 'start', id: newId(), mode,
      courseId: mode === 'break' ? null : todo ? todo.courseId || null : get('timer-course').value || null,
      todoId: todo?.id || null
    });
  }

  function tick() {
    if (busy || pending || !ready) return;
    if (active?.running_since && modes[mode].budget !== null && remaining() === 0) return change('expire');
    render();
    if (clock.now() - lastSync >= 10_000) return sync();
  }

  async function setUser(user) {
    epoch++;
    historyVersion++;
    clock.clearInterval(interval);
    owner = user?.id ?? null;
    mode = 'focus';
    active = pending = stateRead = null;
    records = [];
    hasMore = ready = busy = historyBusy = readFailed = false;
    studyStatus = '';
    get('timer-history-status').textContent = '';
    get('timer-course').value = '';
    render();
    renderCourses();
    renderHistory();
    if (!owner) return;
    const version = epoch;
    void loadHistory();
    await sync();
    if (version !== epoch) return;
    interval = clock.setInterval(tick, 1000);
    await tick();
  }

  for (const value of Object.keys(modes)) get('mode-' + value).addEventListener('click', () => {
    if (active || busy || pending || !ready) return;
    mode = value;
    render();
  });
  get('timer-toggle-btn').addEventListener('click', () =>
    active ? change(active.running_since ? 'pause' : 'resume') : start());
  get('timer-finish-btn').addEventListener('click', () => change('finish'));
  get('timer-reset-btn').addEventListener('click', () => {
    if (confirm('捨棄這段計時？')) return change('discard');
  });
  get('timer-save-retry').addEventListener('click', () => pending ? send() : sync());
  get('timer-history-reload').addEventListener('click', () => loadHistory());
  get('timer-history-more').addEventListener('click', () => loadHistory(true));
  render();
  return { setUser, start, renderCourses, open() { void sync(); void loadHistory(); } };
}
