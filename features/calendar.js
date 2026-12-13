import { taipeiCalendarDate, weekdays } from '../utils/schedule-dates.js';
import { createOccurrenceLookup } from '../utils/schedule-occurrences.js';
import { taipeiStudyDay } from '../utils/study-dates.js';
import { renderStudyTimeline, timelineEntries } from './study-timeline.js';

export function createCalendar({ document, clock, alert, readLocal, saveData, createTodo, readTodos, readCourses, readSchedules, readScheduleStatus, readExceptions, openLesson, openTodo, timerService }) {
  let currentCalendarDate = taipeiCalendarDate(clock.now());
  let currentView = 'week';
  let modalVersion = 0;
  let owner;
  let timelineDate;
  let timelineSessions;
  let timelineRequest;
  let timelineError = false;
  let paintTimeline;
  let selectedHour = 8;

  function resetTimeline() {
    timelineRequest?.abort();
    timelineRequest = null;
    timelineDate = null;
    timelineSessions = null;
    timelineError = false;
    paintTimeline = null;
  }

  async function refreshTimeline() {
    if (!owner || !paintTimeline || !timelineDate) return;
    timelineRequest?.abort();
    const request = new AbortController();
    timelineRequest = request;
    timelineError = false;
    paintTimeline();
    const range = taipeiStudyDay(new Date(timelineDate + 'T00:00:00+08:00'));
    try {
      const sessions = await timerService.timeline(owner, range, request.signal);
      if (timelineRequest !== request) return;
      timelineSessions = sessions;
    } catch {
      if (timelineRequest !== request) return;
      timelineError = true;
    } finally {
      if (timelineRequest === request) {
        timelineRequest = null;
        paintTimeline?.();
      }
    }
  }

  function groupTodosByDate() {
    const byDate = new Map();
    for (const todo of readTodos()) {
      for (const date of new Set([todo.date, todo.plannedDate])) {
        if (!date) continue;
        if (!byDate.has(date)) byDate.set(date, []);
        byDate.get(date).push(todo);
      }
    }
    return byDate;
  }

  function createTodoItem(todo, date, className, showState = false) {
    const item = document.createElement(todo.cloud ? 'button' : 'span');
    item.className = className;
    const state = showState ? (todo.completed ? '✓ ' : '○ ') : '';
    if (todo.cloud) {
      const labels = [];
      if (todo.plannedDate === date) labels.push(['計畫', todo.time].filter(Boolean).join(' '));
      if (todo.date === date) labels.push(['截止', todo.dueTime].filter(Boolean).join(' '));
      item.type = 'button';
      item.className += ' block text-left underline';
      item.textContent = state + labels.join('／') + ' · ' + todo.text;
      item.addEventListener('click', () => openTodo(todo.id));
    } else {
      item.textContent = state + (todo.time ? todo.time + ' ' : '') + todo.text + ' · 本機';
    }
    return item;
  }

  function setCalendarView(view) {
    currentView = view;
    renderCalendar();
  }

  function renderViewButtons() {
    ['year', 'month', 'week', 'day'].forEach(v => {
      const btn = document.getElementById(`view-btn-${v}`);
      if (btn) {
        btn.setAttribute('aria-pressed', String(v === currentView));
        btn.className = v === currentView
          ? 'px-3 py-1.5 rounded-lg text-xs font-bold transition bg-[#8D7B68] text-white'
          : 'px-3 py-1.5 rounded-lg text-xs font-bold transition text-[#4A3B32]';
      }
    });
  }

  function navigateCalendar(direction) {
    if (currentView === 'year') {
      currentCalendarDate.setUTCFullYear(currentCalendarDate.getUTCFullYear() + direction);
    } else if (currentView === 'month') {
      currentCalendarDate.setUTCDate(1);
      currentCalendarDate.setUTCMonth(currentCalendarDate.getUTCMonth() + direction);
    } else if (currentView === 'week') {
      currentCalendarDate.setUTCDate(currentCalendarDate.getUTCDate() + (direction * 7));
    } else if (currentView === 'day') {
      currentCalendarDate.setUTCDate(currentCalendarDate.getUTCDate() + direction);
    }
    renderCalendar();
  }

  function setTodayCalendar() {
    currentCalendarDate = taipeiCalendarDate(clock.now());
    renderCalendar();
  }

  function renderCalendar() {
    const container = document.getElementById('calendar-view-container');
    const titleEl = document.getElementById('calendar-title');
    if (!container || !titleEl) return;
    container.innerHTML = '';
    document.getElementById('calendar-add-event').hidden = currentView !== 'day';
    if (currentView !== 'day') resetTimeline();
    renderViewButtons();
    document.getElementById('calendar-schedule-status').textContent = readScheduleStatus();
    const lessons = createOccurrenceLookup(readSchedules(), readCourses(), readExceptions());

    const todosByDate = groupTodosByDate();
    if (currentView === 'year') {
      renderYearView(titleEl, container, todosByDate, lessons);
    } else if (currentView === 'month') {
      renderMonthView(titleEl, container, todosByDate, lessons);
    } else if (currentView === 'week') {
      renderWeekView(titleEl, container, todosByDate, lessons);
    } else if (currentView === 'day') {
      renderDayTimeGridView(titleEl, container, todosByDate, lessons);
    }
  }

  function renderYearView(titleEl, container, todosByDate, lessons) {
    const { calendarEvents } = readLocal();
    const year = currentCalendarDate.getUTCFullYear();
    titleEl.textContent = `${year}年`;

    const grid = document.createElement('div');
    grid.className = 'grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4';

    for (let m = 0; m < 12; m++) {
      const monthCard = document.createElement('div');
      monthCard.className = 'bg-[#FDFBF7] p-3 rounded-xl border border-[#E3D5C8] shadow-sm';

      const mTitle = document.createElement('div');
      mTitle.className = 'font-bold text-sm text-[#8D7B68] mb-2 text-center';
      mTitle.textContent = `${m + 1}月`;
      monthCard.appendChild(mTitle);

      const miniGrid = document.createElement('div');
      miniGrid.className = 'grid grid-cols-7 gap-1 text-center text-[10px]';

      ['日', '一', '二', '三', '四', '五', '六'].forEach(d => {
        const dHeader = document.createElement('div');
        dHeader.className = 'text-stone-400 font-semibold';
        dHeader.textContent = d;
        miniGrid.appendChild(dHeader);
      });

      const firstDayIndex = new Date(Date.UTC(year, m, 1)).getUTCDay();
      const totalDays = new Date(Date.UTC(year, m + 1, 0)).getUTCDate();

      for (let i = 0; i < firstDayIndex; i++) {
        miniGrid.appendChild(document.createElement('div'));
      }

      for (let d = 1; d <= totalDays; d++) {
        const dayCell = document.createElement('button');
        dayCell.type = 'button';
        dayCell.addEventListener('click', () => {
          currentCalendarDate = new Date(Date.UTC(year, m, d));
          setCalendarView('day');
        });
        dayCell.className = 'p-1 rounded text-stone-700';
        dayCell.textContent = d;

        const dateStr = `${year}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        if (todosByDate.has(dateStr) || lessons(dateStr).length || calendarEvents.some(e => e.date === dateStr)) {
          dayCell.className += ' bg-[#F5EBE6] font-bold text-[#8D7B68] border border-[#E3D5C8]';
        }
        miniGrid.appendChild(dayCell);
      }
      monthCard.appendChild(miniGrid);
      grid.appendChild(monthCard);
    }
    container.appendChild(grid);
  }

  function renderMonthView(titleEl, container, todosByDate, lessons) {
    const { calendarEvents } = readLocal();
    const year = currentCalendarDate.getUTCFullYear();
    const month = currentCalendarDate.getUTCMonth();
    titleEl.textContent = `${year}年 ${month + 1}月`;

    const wrapper = document.createElement('div');
    wrapper.innerHTML = `
      <div class="grid grid-cols-7 gap-2 text-center font-bold text-sm text-[#8D7B68] mb-2">
        <div>日</div><div>一</div><div>二</div><div>三</div><div>四</div><div>五</div><div>六</div>
      </div>
    `;
    container.appendChild(wrapper);

    const grid = document.createElement('div');
    grid.id = 'month-grid';
    grid.className = 'grid grid-cols-7 gap-2';
    wrapper.appendChild(grid);
    const firstDayIndex = new Date(Date.UTC(year, month, 1)).getUTCDay();
    const totalDays = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();

    for (let i = 0; i < firstDayIndex; i++) {
      const empty = document.createElement('div');
      empty.className = 'h-28 bg-stone-50 rounded-xl border border-transparent';
      grid.appendChild(empty);
    }

    for (let day = 1; day <= totalDays; day++) {
      const cell = document.createElement('div');
      cell.className = 'h-28 bg-[#FDFBF7] rounded-xl border border-[#E3D5C8] p-2 flex flex-col justify-between overflow-hidden shadow-sm';

      const dateString = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

      const dayHeader = document.createElement('div');
      dayHeader.className = 'text-xs font-bold text-[#4A3B32]';
      dayHeader.textContent = day;
      cell.appendChild(dayHeader);

      const itemsContainer = document.createElement('div');
      itemsContainer.className = 'space-y-1 overflow-y-auto max-h-16 text-xs';

      for (const todo of todosByDate.get(dateString) || []) {
        itemsContainer.appendChild(createTodoItem(todo, dateString, todo.completed
          ? 'p-1 rounded truncate line-through text-stone-500' : 'p-1 rounded truncate bg-[#F5EBE6]'));
      }

      appendLessons(itemsContainer, lessons(dateString));
      calendarEvents.filter(e => e.date === dateString).forEach(e => {
        const badge = document.createElement('div');
        badge.className = 'p-1 rounded truncate text-[10px] bg-[#8D7B68] text-white font-medium';
        badge.textContent = `🕒 ${e.time} ${e.title}`;
        itemsContainer.appendChild(badge);
      });

      cell.appendChild(itemsContainer);
      grid.appendChild(cell);
    }
  }

  function renderWeekView(titleEl, container, todosByDate, lessons) {
    const { calendarEvents } = readLocal();
    const curr = new Date(currentCalendarDate);
    const startOfWeek = new Date(curr.setUTCDate(curr.getUTCDate() - curr.getUTCDay()));
    const endOfWeek = new Date(startOfWeek);
    endOfWeek.setUTCDate(endOfWeek.getUTCDate() + 6);

    const endYear = startOfWeek.getUTCFullYear() === endOfWeek.getUTCFullYear() ? '' : endOfWeek.getUTCFullYear() + '年 ';
    titleEl.textContent = `${startOfWeek.getUTCFullYear()}年 ${startOfWeek.getUTCMonth() + 1}月${startOfWeek.getUTCDate()}日 - ${endYear}${endOfWeek.getUTCMonth() + 1}月${endOfWeek.getUTCDate()}日`;

    const grid = document.createElement('div');
    grid.className = 'calendar-week-grid';
    const picker = document.createElement('div');
    picker.className = 'calendar-week-picker';
    picker.setAttribute('role', 'group');
    picker.setAttribute('aria-label', '選擇週內日期');

    for (let i = 0; i < 7; i++) {
      const d = new Date(startOfWeek);
      d.setUTCDate(d.getUTCDate() + i);
      const dateStr = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;

      const current = d.getTime() === currentCalendarDate.getTime();
      const dateButton = document.createElement('button');
      dateButton.type = 'button';
      dateButton.textContent = '週' + weekdays[i] + ' ' + (d.getUTCMonth() + 1) + '/' + d.getUTCDate();
      dateButton.setAttribute('aria-pressed', String(current));
      dateButton.addEventListener('click', () => {
        currentCalendarDate = d;
        renderCalendar();
        container.querySelectorAll('.calendar-week-picker button')[i]?.focus();
      });
      picker.append(dateButton);

      const dayCol = document.createElement('div');
      dayCol.className = 'calendar-week-day bg-[#FDFBF7] p-3 rounded-xl border border-[#E3D5C8] shadow-sm';
      if (current) dayCol.className += ' calendar-week-selected';

      const header = document.createElement('div');
      header.className = 'border-b border-[#E3D5C8] pb-2 mb-2 text-center';
      header.innerHTML = `<span class="text-xs text-stone-500 block">${['週日', '週一', '週二', '週三', '週四', '週五', '週六'][i]}</span><span class="font-bold text-[#4A3B32] text-sm">${d.getUTCMonth() + 1}/${d.getUTCDate()}</span>`;
      dayCol.appendChild(header);

      const content = document.createElement('div');
      content.className = 'space-y-2 overflow-y-auto flex-grow text-xs';

      for (const todo of todosByDate.get(dateStr) || []) {
        content.appendChild(createTodoItem(todo, dateStr, todo.completed
          ? 'p-1.5 rounded line-through text-stone-500' : 'p-1.5 rounded bg-[#F5EBE6]'));
      }

      appendLessons(content, lessons(dateStr));
      calendarEvents.filter(e => e.date === dateStr).forEach(e => {
        const b = document.createElement('div');
        b.className = 'p-1.5 rounded bg-[#8D7B68] text-white font-medium';
        b.textContent = `🕒 ${e.time} ${e.title}`;
        content.appendChild(b);
      });

      dayCol.appendChild(content);
      grid.appendChild(dayCol);
    }
    container.append(picker, grid);
  }

  function renderDayTimeGridView(titleEl, container, todosByDate, lessons) {
    const { calendarEvents } = readLocal();
    const year = currentCalendarDate.getUTCFullYear();
    const month = currentCalendarDate.getUTCMonth();
    const day = currentCalendarDate.getUTCDate();

    titleEl.textContent = `${year}年 ${month + 1}月 ${day}日 (${['週日', '週一', '週二', '週三', '週四', '週五', '週六'][currentCalendarDate.getUTCDay()]})`;
    const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

    const todoSection = document.createElement('section');
    todoSection.className = 'space-y-2 mb-4';
    const todoHeading = document.createElement('h3');
    todoHeading.className = 'font-bold text-sm';
    todoHeading.textContent = '當日待辦';
    todoSection.appendChild(todoHeading);

    const matchedTodos = todosByDate.get(dateStr) || [];
    for (const todo of matchedTodos) {
      todoSection.appendChild(createTodoItem(todo, dateStr,
        todo.completed ? 'text-sm line-through text-stone-500' : 'text-sm', true));
    }
    if (!matchedTodos.length) {
      const empty = document.createElement('p');
      empty.className = 'text-sm text-stone-400';
      empty.textContent = '當日沒有待辦事項。';
      todoSection.appendChild(empty);
    }
    container.appendChild(todoSection);
    const classes = lessons(dateStr);
    if (classes.length) {
      const section = document.createElement('section');
      section.className = 'space-y-2 mb-4 text-sm';
      section.setAttribute('aria-label', '當日課堂');
      appendLessons(section, classes);
      container.append(section);
    }

    const changedDate = dateStr !== timelineDate;
    if (changedDate) {
      resetTimeline();
      timelineDate = dateStr;
      selectedHour = 8;
    }
    const section = document.createElement('section');
    section.className = 'study-timeline';
    const heading = document.createElement('h3');
    heading.textContent = '十分鐘學習計畫表';
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    const retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = '重試讀取學習計時';
    retry.addEventListener('click', refreshTimeline);
    const plot = document.createElement('div');
    section.append(heading, status, retry, plot);
    container.append(section);

    let renderedSessions;
    paintTimeline = () => {
      status.textContent = timelineError ? '無法讀取學習計時。' :
        timelineRequest ? '正在讀取學習計時…' : '';
      retry.hidden = !timelineError;
      if (renderedSessions === timelineSessions) return;
      renderedSessions = timelineSessions;
      const entries = timelineEntries(dateStr, classes, matchedTodos, timelineSessions ?? [], calendarEvents);
      renderStudyTimeline(document, plot, entries, selectedHour, hour => { selectedHour = hour; });
    };
    if (changedDate && owner) void refreshTimeline();
    else paintTimeline();
  }

  function appendLessons(container, lessons) {
    for (const lesson of lessons) {
      const { rule, course, exception, startTime, endTime, classroom } = lesson;
      const cancelled = exception?.cancelled;
      const item = document.createElement(course.deleted_at ? 'div' : 'button');
      item.className = cancelled ? 'calendar-cancelled' : 'calendar-lesson rounded p-1.5 bg-[#F5EBE6]';
      item.style.borderInlineStart = '3px solid ' + course.color;
      if (!course.deleted_at) {
        item.type = 'button';
        item.addEventListener('click', () => openLesson(lesson));
      }
      const time = document.createElement('span');
      time.className = 'block';
      time.textContent = startTime.slice(0, 5) + '–' + endTime.slice(0, 5);
      const name = document.createElement('strong');
      name.textContent = course.name;
      const details = document.createElement('span');
      details.className = 'block';
      details.textContent = cancelled ? '已停課' : [
        rule.teacher ?? course.teacher, classroom, exception ? '單次調整' : ''
      ].filter(Boolean).join(' · ');
      item.append(time, name, details);
      container.append(item);
    }
  }

  function updateEventFields() {
    const task = document.getElementById('modal-event-type').value === 'task';
    const taskFields = document.getElementById('modal-task-fields');
    taskFields.hidden = !task;
    taskFields.disabled = !task;
    document.getElementById('modal-event-date').required = !task;
    document.getElementById('modal-event-time').required = !task;
  }

  function openEventModalWithTime(dateStr, timeStr) {
    updateEventFields();
    document.getElementById('modal-event-date').value = dateStr;
    document.getElementById('modal-event-time').value = timeStr;
    document.getElementById('event-modal').classList.remove('hidden');
  }

  function closeEventModal() {
    modalVersion++;
    document.getElementById('event-submit').disabled = false;
    document.getElementById('event-modal').classList.add('hidden');
    document.getElementById('event-form').reset();
  }

  async function handleEventSubmit(e) {
    e.preventDefault();

    const title = document.getElementById('modal-event-title').value.trim();
    const type = document.getElementById('modal-event-type').value;
    const repeat = document.getElementById('modal-event-repeat').value;
    const date = document.getElementById('modal-event-date').value;
    const time = document.getElementById('modal-event-time').value;

    if (!title || (type !== 'task' && (!date || !time))) {
      alert('請填寫行程名稱、日期與時間。');
      return;
    }

    if (repeat !== 'once') {
      alert('重複排程尚未支援，請選擇「僅一次」。');
      return;
    }

    if (type === 'task') {
      const submit = document.getElementById('event-submit');
      if (submit.disabled) return;
      const version = modalVersion;
      submit.disabled = true;
      const saved = await createTodo({
        text: title,
        plannedDate: date,
        time,
        courseId: document.getElementById('modal-task-course').value,
        date: document.getElementById('modal-task-due').value,
        estimatedMinutes: document.getElementById('modal-task-estimate').value
      });
      if (version !== modalVersion) return;
      submit.disabled = false;
      if (saved) closeEventModal();
      return;
    } else {
      const { calendarEvents } = readLocal();
      const event = { id: clock.now(), title, type, repeat, date, time };
      if (!saveData({ calendarEvents: [...calendarEvents, event] })) return;
    }

    closeEventModal();
    alert(
      type === 'course'
        ? '本機課程行程已新增。每週時段請在課程管理設定。'
        : '本機項目已新增。'
    );
  }

  document.getElementById('calendar-prev').addEventListener('click', () => navigateCalendar(-1));
  document.getElementById('calendar-next').addEventListener('click', () => navigateCalendar(1));
  document.getElementById('calendar-today').addEventListener('click', setTodayCalendar);
  for (const view of ['year', 'month', 'week', 'day']) {
    document.getElementById('view-btn-' + view).addEventListener('click', () => setCalendarView(view));
  }

  const container = document.getElementById('calendar-view-container');
  document.getElementById('calendar-add-event').addEventListener('click', () => {
    openEventModalWithTime(currentCalendarDate.toISOString().slice(0, 10), '');
  });
  document.getElementById('modal-event-type').addEventListener('change', updateEventFields);
  document.getElementById('event-form').addEventListener('submit', handleEventSubmit);
  for (const button of document.querySelectorAll('[data-close-event]')) {
    button.addEventListener('click', closeEventModal);
  }

  function clear(userId) {
    resetTimeline();
    owner = userId;
    closeEventModal();
    document.getElementById('calendar-add-event').hidden = true;
    currentCalendarDate = taipeiCalendarDate(clock.now());
    currentView = 'week';
    container.replaceChildren();
  }

  function invalidateTimeline() {
    if (!paintTimeline) return;
    void refreshTimeline();
  }

  function open() {
    renderCalendar();
    if (!timelineRequest) invalidateTimeline();
  }

  return { render: renderCalendar, open, clear, invalidateTimeline };
}
