const { createTimerFixture } = require('./timer-fixture.cjs');

// Lightweight DOM, Auth, storage, and clock doubles for the real application entry point.
function mountApp(initializeApp, { courseService, scheduleService, exceptionService, timerService, goalService, todoService, initialData, pageUrl, auth } = {}) {
  class Element {
    constructor() {
      this.value = '';
      this.markup = '';
      this.textContent = '';
      this.style = { setProperty() {} };
      this.hidden = false;
      this.children = [];
      this.resetCount = 0;
      this.listeners = new Map();
      this.attributes = new Map();
      const classes = new Set(['hidden']);
      this.classList = {
        add: value => classes.add(value),
        remove: value => classes.delete(value),
        contains: value => classes.has(value),
        toggle(value, enabled) { if (enabled) classes.add(value); else classes.delete(value); }
      };
    }
    append(...nodes) { this.children.push(...nodes); }
    appendChild(node) { this.append(node); }
    get innerHTML() { return this.markup; }
    set innerHTML(value) {
      this.markup = value;
      this.children = [];
    }
    replaceChildren(...nodes) {
      this.innerHTML = '';
      this.textContent = '';
      this.append(...nodes);
    }
    setAttribute(name, value) { this.attributes.set(name, value); }
    removeAttribute(name) { this.attributes.delete(name); }
    contains(node) { return node === this || this.children.some(child => child === node || child.contains?.(node)); }
    querySelectorAll() { return []; }
    getBoundingClientRect() { return { height: 76 }; }
    addEventListener(name, listen) {
      if (!this.listeners.has(name)) this.listeners.set(name, []);
      this.listeners.get(name).push(listen);
    }
    fire(name, event = {}) {
      return Promise.all((this.listeners.get(name) || []).map(listen => listen({
        target: this, preventDefault() {}, ...event
      })));
    }
    reset() { this.resetCount++; this.onReset?.(); }
    focus() {}
    showModal() { this.open = true; }
    close() { this.open = false; }
  }

  const elements = new Map();
  function get(id) {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  }

  const gated = [new Element(), new Element()];
  const tabs = ['dashboard', 'courses', 'todos', 'calendar', 'pomodoro'].map(tab => {
    const button = get('nav-' + tab);
    button.dataset = { tab };
    return button;
  });
  get('sidebar').querySelectorAll = () => tabs;

  const document = {
    getElementById: get,
    createElement: () => new Element(),
    createTextNode: text => ({ textContent: text }),
    querySelectorAll: selector => selector === '[data-auth-required]' ? gated : [],
    addEventListener() {},
    body: new Element(),
    documentElement: new Element()
  };

  for (const [form, fields] of Object.entries({
    'todo-form': ['todo-text', 'todo-date', 'todo-plan', 'todo-time', 'todo-course', 'todo-estimate'],
    'event-form': ['modal-event-title', 'modal-event-date', 'modal-event-time', 'modal-task-due', 'modal-task-course', 'modal-task-estimate'],
    'schedule-form': ['schedule-weekday', 'schedule-start_time', 'schedule-end_time', 'schedule-starts_on', 'schedule-ends_on', 'schedule-teacher', 'schedule-classroom'],
    'course-form': ['course-id', 'course-name', 'course-color', 'course-teacher', 'course-classroom']
  })) {
    get(form).onReset = () => fields.forEach(field => { get(field).value = ''; });
  }

  const stored = new Map();
  if (initialData) stored.set('studyhub_local_A', JSON.stringify(initialData));
  let storageFails = false;
  const storage = {
    getItem: key => stored.get(key) ?? null,
    setItem(key, value) {
      if (storageFails) throw new Error('simulated quota failure');
      stored.set(key, value);
    }
  };

  const alerts = [];
  const intervals = new Map();
  let now = new Date('2026-10-27T16:00:00+08:00').getTime();
  let intervalId = 0;
  let onAuthStateChange;
  const scheduled = [];
  const timers = new Map();
  const goals = new Map();
  let userId = null;
  let timerId = 0;
  const currentTimer = () => timers.get(userId);
  const window = {
    document,
    location: { href: pageUrl || 'http://localhost:7777/' },
    scrollTo() {},
    matchMedia: () => ({ matches: true, addEventListener() {} }),
    ResizeObserver: class { observe() {} },
    alert: message => alerts.push(message),
    confirm: () => true,
    setTimeout: callback => scheduled.push(callback)
  };
  initializeApp({
    window,
    client: { auth: {
      onAuthStateChange(callback) { onAuthStateChange = callback; },
      async signOut() { return {}; },
      ...auth
    } },
    courseService: courseService || { list: async () => [] },
    scheduleService: scheduleService || { list: async () => [] },
    exceptionService: exceptionService || { list: async () => [] },
    todoService: todoService || { list: async () => [] },
    dDayService: { list: async () => [] },
    journalService: { read: async () => null },
    goalService: goalService || {
      read: async (id, date) => goals.get(id + date) ?? null,
      async save(id, date, minutes) { goals.set(id + date, minutes); return minutes; }
    },
    timerService: timerService || {
      read: () => currentTimer().read(), history: offset => currentTimer().history(offset),
      total: () => currentTimer().total(),
      dailyTotal: () => currentTimer().total(),
      dailyTotals: async () => new Map(),
      timeline: async () => [],
      weeklyStatistics: async () => ({ days: new Map(), courses: [] }),
      start: request => currentTimer().start(request), change: request => currentTimer().change(request)
    },
    newTimerId: () => String(++timerId),
    storage,
    clock: {
      now: () => now,
      setInterval: callback => { intervals.set(++intervalId, callback); return intervalId; },
      clearInterval: id => intervals.delete(id)
    }
  });

  return {
    alerts, gated, get, stored,
    failStorage(value) { storageFails = value; },
    data(id = 'A') { return JSON.parse(stored.get('studyhub_local_' + id) || '{"todos":[],"calendarEvents":[],"focusMinutesTotal":0}'); },
    advance(ms) { now += ms; return Promise.all([...intervals.values()].map(callback => callback())); },
    now: () => now,
    session(user) {
      userId = user?.id;
      if (userId && !timers.has(userId)) timers.set(userId, createTimerFixture(() => now));
      onAuthStateChange('TEST_SESSION', user ? { user } : null);
      return scheduled.shift()();
    },
    click(id) { return get(id).fire('click'); },
    submit(id, event) { return get(id).fire('submit', event); }
  };
}

module.exports = { mountApp };
