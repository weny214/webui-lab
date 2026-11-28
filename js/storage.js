// 共用狀態、安全跳脫、本機帳號隔離儲存與分頁切換
let courses = [];
let todos = [];
let calendarEvents = [];
let focusMinutesTotal = 0;
let localOwner = null;

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

function getLocalStorageKey(userId) {
  return 'studyhub_local_' + userId;
}

function loadLocalFeatures(userId) {
  localOwner = userId || null;
  if (typeof pendingFocusMinutes !== 'undefined') {
    pendingFocusMinutes = 0;
    if (typeof updateFocusSaveStatus === 'function') updateFocusSaveStatus();
  }
  let data = {};
  if (userId) {
    try {
      data = JSON.parse(localStorage.getItem(getLocalStorageKey(userId))) || {};
    } catch {
      data = {};
    }
  }
  todos = userId && Array.isArray(data.todos) ? data.todos : [];
  calendarEvents = userId && Array.isArray(data.calendarEvents) ? data.calendarEvents : [];
  focusMinutesTotal = userId && Number.isFinite(data.focusMinutesTotal) ? data.focusMinutesTotal : 0;
}

function saveData(changes = {}) {
  if (!localOwner) return false;
  const next = { todos, calendarEvents, focusMinutesTotal, ...changes };
  try {
    localStorage.setItem(getLocalStorageKey(localOwner), JSON.stringify(next));
  } catch {
    alert('本機儲存失敗，變更尚未儲存。請保留輸入並重試。');
    return false;
  }
  ({ todos, calendarEvents, focusMinutesTotal } = next);
  if (typeof updateDashboard === 'function') updateDashboard();

  const calendarTab = document.getElementById('tab-calendar');
  if (calendarTab && !calendarTab.classList.contains('hidden') && typeof renderCalendar === 'function') {
    renderCalendar();
  }
  return true;
}

function switchTab(tabId) {
  const tabs = ['dashboard', 'courses', 'todos', 'calendar', 'pomodoro'];
  if (!tabs.includes(tabId)) return;
  tabs.forEach(t => {
    const tabEl = document.getElementById(`tab-${t}`);
    if (tabEl) tabEl.classList.add('hidden');
  });

  const targetTab = document.getElementById(`tab-${tabId}`);
  if (targetTab) targetTab.classList.remove('hidden');

  window.studyNavigation?.setActiveNavigation(tabId);

  if (tabId === 'calendar' && typeof renderCalendar === 'function') {
    renderCalendar();
  }
  window.scrollTo({ top: 0, behavior: 'smooth' });
  window.studyNavigation?.afterNavigation(tabId);
}