import { escapeHtml } from '../utils/html.js';

export function createDashboardFocusTotal(document, service) {
  const value = document.getElementById('stat-focus-time');
  const status = document.getElementById('stat-focus-status');
  const retry = document.getElementById('stat-focus-retry');
  let owner = null;
  let request = null;

  async function refresh(restart = false) {
    if (!owner || (request && !restart)) return;
    request?.abort();
    const current = new AbortController();
    request = current;
    status.textContent = '正在讀取雲端專注…';
    retry.hidden = true;
    try {
      const seconds = await service.total(owner, current.signal);
      if (current !== request) return;
      value.textContent = Math.floor(seconds / 60) + ' 分 ' + (seconds % 60) + ' 秒';
      status.textContent = '';
    } catch {
      if (current !== request) return;
      value.textContent = '—';
      status.textContent = '無法讀取雲端累計，請重試。';
      retry.hidden = false;
    } finally {
      if (current === request) request = null;
    }
  }

  function setUser(userId) {
    request?.abort();
    request = null;
    owner = userId;
    value.textContent = '—';
    status.textContent = '';
    retry.hidden = true;
    return refresh();
  }

  retry.addEventListener('click', () => refresh());
  return { setUser, refresh };
}

export function renderDashboard(document, { todos, focusMinutesTotal }, courses, now) {
  const completedCount = todos.filter(t => t.completed).length;
  document.getElementById('stat-completed').textContent = `${completedCount} / ${todos.length}`;
  document.getElementById('stat-courses').textContent = courses.filter(c => !c.deleted_at).length;
  document.getElementById('stat-focus-local').textContent = `${focusMinutesTotal} 分鐘`;

  const dashTodoList = document.getElementById('dash-todo-list');
  const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
    .map(value => String(value).padStart(2, '0')).join('-');
  const upcoming = todos.filter(todo => !todo.completed && todo.date)
    .sort((a, b) => a.date.localeCompare(b.date) || (a.dueTime || '').localeCompare(b.dueTime || ''))
    .slice(0, 3);
  const time = [now.getHours(), now.getMinutes()]
    .map(value => String(value).padStart(2, '0')).join(':');
  const overdue = todo => todo.date < today || (todo.date === today && todo.dueTime && todo.dueTime < time);
  dashTodoList.innerHTML = upcoming.map(t => `
    <div class="flex items-center justify-between p-2.5 bg-[#FDFBF7] rounded-lg border border-[#E3D5C8]">
      ${t.cloud
        ? `<button type="button" class="text-sm text-left underline" data-todo-id="${escapeHtml(t.id)}">${escapeHtml(t.text)}</button>`
        : `<span class="text-sm">${escapeHtml(t.text)} · 本機</span>`}
      <div class="text-xs text-stone-500 text-right">
        <div class="${overdue(t) ? 'text-red-700' : ''}">截止 ${escapeHtml(t.date)}${t.dueTime ? ' ' + escapeHtml(t.dueTime) : ''}${overdue(t) ? ' · 逾期' : ''}</div>
        ${t.plannedDate ? `<div>計畫 ${escapeHtml(t.plannedDate)}</div>` : ''}
      </div>
    </div>
  `).join('') || '<p class="text-xs text-stone-400">目前沒有設有截止日的未完成任務</p>';

  const dashCourseList = document.getElementById('dash-course-list');
  dashCourseList.innerHTML = courses.filter(c => !c.deleted_at).slice(0, 3).map(c => `
    <div class="flex items-center space-x-3 p-2.5 bg-[#FDFBF7] rounded-lg border border-[#E3D5C8]">
      <span class="w-3 h-3 rounded-full" style="background-color: ${escapeHtml(c.color)}"></span>
      <span class="text-sm font-medium text-[#4A3B32]">${escapeHtml(c.name)}</span>
    </div>
  `).join('') || '<p class="text-xs text-stone-400">目前沒有註冊課程</p>';
}
