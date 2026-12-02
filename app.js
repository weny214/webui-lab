import { createSupabaseClient } from './config/supabase.js';
import { createNavigation } from './core/navigation.js';
import { createLocalState } from './core/state.js';
import { createLocalStorage } from './services/local-storage.js';
import { createCourseService } from './services/courses.js';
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
    document, courseService, confirm: window.confirm.bind(window), onChange: renderOverview
  });
  const todos = createTodos({ document, clock, alert, readLocal: local.read, saveData });
  const calendar = createCalendar({
    document, clock, alert, readLocal: local.read, saveData, createTodo: todos.create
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
    renderLocal();
    return true;
  }

  function renderOverview() {
    renderDashboard(document, local.read(), courses.read());
  }

  function renderLocal() {
    todos.render();
    renderOverview();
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
    todos.render();
    await loading;
  }

  auth.render(null);
  renderLocal();
  auth.start();
}

if (typeof window !== 'undefined') initializeApp({ window });
