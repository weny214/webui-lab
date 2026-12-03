import { createSupabaseClient } from './config/supabase.js';
import { createNavigation } from './core/navigation.js';
import { createLocalState } from './core/state.js';
import { createLocalStorage } from './services/local-storage.js';
import { createCourseService } from './services/courses.js';
import { createTodoService } from './services/todos.js';
import { createAuth } from './features/auth.js';
import { createCourses } from './features/courses.js';
import { createTodos } from './features/todos.js';
import { renderDashboard } from './features/dashboard.js';
import { createCalendar } from './features/calendar.js';
import { createPomodoro } from './features/pomodoro.js';

export function initializeApp({
  window,
  client = createSupabaseClient(window.supabase),
  courseService = createCourseService(client),
  todoService = createTodoService(client),
  storage,
  clock = {
    now: Date.now,
    setInterval: window.setInterval.bind(window),
    clearInterval: window.clearInterval.bind(window)
  }
}) {
  const { document } = window;
  const alert = window.alert.bind(window);
  let currentUserId = null;
  let currentTab = 'dashboard';

  const local = createLocalState(createLocalStorage(() => storage ?? window.localStorage));
  const courses = createCourses({
    document, courseService, confirm: window.confirm.bind(window),
    onChange() {
      todos.renderCourses();
      renderStudyViews();
    }
  });
  const todos = createTodos({
    document, alert, confirm: window.confirm.bind(window), readLocal: local.read, saveData,
    readLegacy: local.readLatestTodos, clearLegacy: local.clearTodos,
    service: todoService, readCourses: courses.read, onChange: renderStudyViews
  });
  const calendar = createCalendar({
    document, clock, alert, readLocal: local.read, saveData, createTodo: todos.create,
    readTodos: todos.read, openTodo
  });
  const pomodoro = createPomodoro({
    document, clock, alert, getFocusMinutes: () => local.read().focusMinutesTotal, saveData
  });
  const navigation = createNavigation({
    document, window,
    onTabChange(tab) {
      currentTab = tab;
      if (tab === 'calendar') calendar.render();
    }
  });
  for (const link of document.querySelectorAll('[data-open-tab]')) {
    link.addEventListener('click', () => navigation.switchTab(link.dataset.openTab));
  }
  document.getElementById('dash-todo-list').addEventListener('click', event => {
    const button = event.target.closest('[data-todo-id]');
    if (button) openTodo(button.dataset.todoId);
  });

  function openTodo(id) {
    navigation.switchTab('todos');
    todos.edit(id);
  }

  const auth = createAuth({
    document, client, pageUrl: window.location.href, defer: window.setTimeout.bind(window),
    onSession: applySession
  });

  function saveData(changes) {
    if (!currentUserId) return false;
    if (!local.save(changes)) {
      alert('本機儲存失敗，變更尚未儲存。請保留輸入並重試。');
      return false;
    }
    renderStudyViews();
    return true;
  }

  function renderStudyViews() {
    todos.render();
    renderDashboard(document, { ...local.read(), todos: todos.read() }, courses.read(), new Date(clock.now()));
    if (currentTab === 'calendar') calendar.render();
  }

  async function applySession(session) {
    const user = session?.user || null;
    const id = user?.id || null;
    if (id === currentUserId) return;
    currentUserId = id;

    pomodoro.resetSession();
    calendar.clear();
    local.load(id);
    navigation.switchTab('dashboard');
    auth.render(user);
    navigation.setUser(user);
    const loading = courses.setUser(user);
    await Promise.all([loading, todos.setUser(user)]);
  }

  auth.render(null);
  renderStudyViews();
  auth.start();
}

if (typeof window !== 'undefined') initializeApp({ window });
