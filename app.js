import { createSupabaseClient } from './config/supabase.js';
import { createNavigation } from './core/navigation.js';
import { createLocalState } from './core/state.js';
import { createLocalStorage } from './services/local-storage.js';
import { createCourseService } from './services/courses.js';
import { createScheduleService } from './services/schedules.js';
import { createScheduleExceptionService } from './services/schedule-exceptions.js';
import { createScheduleExceptions } from './features/schedule-exceptions.js';
import { createSchedules } from './features/schedules.js';
import { createDailyStudyGoalService } from './services/daily-study-goals.js';
import { createStudyJournalService } from './services/study-journal.js';
import { createLineBinding } from './features/line-binding.js';
import { createStudyJournal } from './features/study-journal.js';
import { createDDayService } from './services/d-day-countdowns.js';
import { createDDayCountdowns } from './features/d-day-countdowns.js';
import { createDailyStudyGoal } from './features/daily-study-goal.js';
import { createStudyHeatmap } from './features/study-heatmap.js';
import { createStudyStatistics } from './features/study-statistics.js';
import { createStudyTimerService } from './services/study-timer.js';
import { createTodoService } from './services/todos.js';
import { createAuth } from './features/auth.js';
import { createCourses } from './features/courses.js';
import { createTodos } from './features/todos.js';
import { createDashboardFocusTotal, renderDashboard } from './features/dashboard.js';
import { createCalendar } from './features/calendar.js';
import { createPomodoro } from './features/pomodoro.js';

export function initializeApp({
  window,
  client = createSupabaseClient(window.supabase),
  courseService = createCourseService(client),
  todoService = createTodoService(client),
  scheduleService = createScheduleService(client),
  exceptionService = createScheduleExceptionService(client),
  timerService = createStudyTimerService(client),
  goalService = createDailyStudyGoalService(client),
  dDayService = createDDayService(client),
  journalService = createStudyJournalService(client),
  newTimerId = () => window.crypto.randomUUID(),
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
  const dailyGoal = createDailyStudyGoal({ document, clock, service: goalService, timerService });
  const heatmap = createStudyHeatmap({ document, clock, timerService });
  const statistics = createStudyStatistics({ document, clock, timerService });
  const countdowns = createDDayCountdowns({
    document, clock, service: dDayService, readCourses: () => courses.read(), confirm: window.confirm.bind(window)
  });
  const journal = createStudyJournal({
    document, clock, service: journalService, timerService, confirm: window.confirm.bind(window)
  });
  const lineBinding = createLineBinding({ document, client, location: window.location, confirm: window.confirm.bind(window) });
  const focusTotal = createDashboardFocusTotal(document, timerService);
  const courses = createCourses({
    document, courseService, confirm: window.confirm.bind(window),
    openSchedule: id => schedules.open(id),
    onChange() {
      schedules.render();
      countdowns.coursesChanged();
      todos.renderCourses();
      pomodoro.renderCourses();
      renderStudyViews();
    }
  });
  const schedules = createSchedules({
    document, service: scheduleService, exceptionService, readCourses: courses.read,
    readExceptions: () => exceptions.read(),
    replaceExceptions: (id, rows) => exceptions.replaceForSeries(id, rows),
    confirm: window.confirm.bind(window), onChange: renderStudyViews
  });
  const exceptions = createScheduleExceptions({
    document, service: exceptionService, scheduleService, readCourses: courses.read,
    confirm: window.confirm.bind(window),
    onChange() {
      schedules.render();
      renderStudyViews();
    },
    editSeries(rule) {
      navigation.switchTab('courses');
      schedules.open(rule.course_id, rule.id);
    }
  });
  const todos = createTodos({
    document, alert, confirm: window.confirm.bind(window), readLocal: local.read, saveData,
    readLegacy: local.readLatestTodos, clearLegacy: local.clearTodos,
    service: todoService, readCourses: courses.read, onChange: renderStudyViews, startTimer
  });
  const calendar = createCalendar({
    document, clock, alert, readLocal: local.read, saveData, createTodo: todos.create,
    readTodos: todos.read, readCourses: courses.read, readSchedules: schedules.read,
    readScheduleStatus: schedules.readStatus, readExceptions: exceptions.read,
    openLesson: exceptions.open, openTodo, timerService
  });
  const pomodoro = createPomodoro({
    document, clock, service: timerService, newId: newTimerId, confirm: window.confirm.bind(window),
    readCourses: courses.read, getFocusMinutes: () => local.read().focusMinutesTotal,
    onSessionEnded() {
      void focusTotal.refresh(true);
      void dailyGoal.refresh(true);
      void journal.refreshFocus();
      void heatmap.refresh(true);
      void statistics.refresh(true);
      calendar.invalidateTimeline();
    }
  });
  const navigation = createNavigation({
    document, window,
    onTabChange(tab) {
      currentTab = tab;
      if (tab === 'calendar') calendar.open();
      if (tab === 'pomodoro') pomodoro.open();
      if (tab === 'dashboard') {
        void focusTotal.refresh();
        void dailyGoal.refresh();
        void heatmap.refresh();
        void statistics.refresh();
      }
    }
  });
  for (const link of document.querySelectorAll('[data-open-tab]')) {
    link.addEventListener('click', () => navigation.switchTab(link.dataset.openTab));
  }
  document.getElementById('dash-todo-list').addEventListener('click', event => {
    const button = event.target.closest('[data-todo-id]');
    if (button) openTodo(button.dataset.todoId);
  });

  function startTimer(todo) {
    const starting = pomodoro.start(todo);
    navigation.switchTab('pomodoro');
    return starting;
  }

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

    calendar.clear(id);
    local.load(id);
    const totalLoading = focusTotal.setUser(id);
    const goalLoading = dailyGoal.setUser(id);
    const countdownLoading = countdowns.setUser(id);
    const journalLoading = journal.setUser(id);
    const lineLoading = lineBinding.setUser(id);
    const heatmapLoading = heatmap.setUser(id);
    const statisticsLoading = statistics.setUser(id);
    navigation.switchTab('dashboard');
    auth.render(user);
    navigation.setUser(user);
    const scheduleLoading = schedules.setUser(user);
    const exceptionLoading = exceptions.setUser(user);
    const timerLoading = pomodoro.setUser(user);
    await Promise.all([courses.setUser(user), todos.setUser(user), scheduleLoading, exceptionLoading, timerLoading, totalLoading, goalLoading, heatmapLoading, statisticsLoading, countdownLoading, journalLoading, lineLoading]);
  }

  auth.render(null);
  renderStudyViews();
  auth.start();
}

if (typeof window !== 'undefined') initializeApp({ window });
