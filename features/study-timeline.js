const dayMinutes = 1440;
const minuteMs = 60000;
const labels = { lesson: '課堂', task: '待辦', session: '學習計時', legacy: '本機行程' };
const taipeiTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});

function minutes(time) {
  const [hour, minute, second = 0] = time.split(':').map(Number);
  return hour * 60 + minute + second / 60;
}

function dayTime(value) {
  return String(Math.floor(value / 60)).padStart(2, '0') + ':' +
    String(Math.floor(value % 60)).padStart(2, '0');
}

export function timelineEntries(date, lessons, todos, sessions, legacy) {
  const dayStart = Date.parse(date + 'T00:00:00+08:00');
  const entries = [];
  for (const lesson of lessons) {
    if (lesson.exception?.cancelled) continue;
    const start = lesson.startTime.slice(0, 5);
    const end = lesson.endTime.slice(0, 5);
    entries.push({
      kind: 'lesson', name: lesson.course.name, start: minutes(start), end: minutes(end),
      detail: [start + '–' + end, lesson.classroom, lesson.exception && '單次調整'].filter(Boolean).join(' · ')
    });
  }
  for (const todo of todos) {
    const time = todo.plannedTime ?? todo.time;
    if (!time || (todo.cloud ? todo.plannedDate : todo.date) !== date) continue;
    const start = minutes(time);
    const estimate = todo.estimatedMinutes;
    entries.push({
      kind: 'task', name: todo.text, start, end: estimate ? Math.min(dayMinutes, start + estimate) : start,
      detail: '計畫 ' + time + (estimate ? ' · 預估 ' + estimate + ' 分鐘' : '') +
        (todo.completed ? ' · 已完成' : '') + (todo.cloud ? '' : ' · 本機')
    });
  }
  for (const session of sessions) {
    const start = Math.max(0, (Date.parse(session.started_at) - dayStart) / minuteMs);
    const end = Math.min(dayMinutes, (Date.parse(session.ended_at) - dayStart) / minuteMs);
    if (end < start || start >= dayMinutes || end <= 0) continue;
    const name = session.todo_title || session.course_name || (session.mode === 'focus' ? '專注' : '自由計時');
    const actual = taipeiTime.format(new Date(session.started_at)) + '–' + taipeiTime.format(new Date(session.ended_at));
    const clipped = Date.parse(session.started_at) < dayStart ||
      Date.parse(session.ended_at) > dayStart + dayMinutes * minuteMs;
    entries.push({
      kind: 'session', start, end, name,
      detail: '實際起訖 ' + actual + (clipped ? ' · 時間軸顯示本日重疊區間' : '') +
        ' · 整筆有效專注 ' + session.focused_seconds + ' 秒'
    });
  }
  for (const event of legacy) {
    if (event.date !== date || !event.time) continue;
    const start = minutes(event.time);
    entries.push({
      kind: 'legacy', name: event.title, start, end: start,
      detail: event.time + (event.repeat === 'weekly' || event.repeat === 'daily' ? ' · 舊有重複標記，尚未展開' : ' · 單次')
    });
  }
  return entries.sort((a, b) => a.start - b.start || a.end - b.end);
}

export function renderStudyTimeline(document, host, entries, initialHour, onHourChanged) {
  const scroller = document.createElement('div');
  scroller.className = 'study-timeline-scroll';
  scroller.tabIndex = 0;
  scroller.setAttribute('role', 'region');
  scroller.setAttribute('aria-label', '全天十分鐘時間軸，台灣時間');

  const plot = document.createElement('div');
  plot.className = 'study-timeline-plot';
  const tracks = document.createElement('div');
  tracks.className = 'study-timeline-tracks';
  plot.append(tracks);

  for (let hour = 0; hour < 24; hour++) {
    const label = document.createElement('span');
    label.className = 'study-timeline-hour';
    label.textContent = dayTime(hour * 60);
    label.style.top = (hour / 24 * 100) + '%';
    label.setAttribute('aria-hidden', 'true');
    plot.append(label);
  }

  const laneEnds = [];
  const detail = document.createElement('p');
  detail.className = 'study-timeline-detail';
  detail.setAttribute('aria-live', 'polite');
  detail.textContent = entries.length ? '選取區塊查看時間與詳細資料。' : '當日沒有時間軸項目。';
  for (const entry of entries) {
    let lane = laneEnds.findIndex(end => end <= entry.start);
    if (lane < 0) lane = laneEnds.length;
    laneEnds[lane] = Math.max(entry.end, entry.start + 15);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'study-timeline-entry study-timeline-' + entry.kind +
      (entry.end === entry.start ? ' study-timeline-marker' : '');
    button.style.top = entry.start / dayMinutes * 100 + '%';
    button.style.height = (entry.end - entry.start) / dayMinutes * 100 + '%';
    button.style.left = 'calc(var(--timeline-lane-width) * ' + lane + ')';
    const summary = labels[entry.kind] + ' · ' + dayTime(entry.start) + ' · ' + entry.name;
    const text = summary + ' · ' + entry.detail;
    const caption = document.createElement('span');
    caption.textContent = summary;
    button.append(caption);
    button.setAttribute('aria-label', text);
    button.addEventListener('click', () => { detail.textContent = text; });
    button.addEventListener('focus', () => { detail.textContent = text; });
    tracks.append(button);
  }
  plot.style.setProperty('--timeline-lanes', Math.max(1, laneEnds.length));
  scroller.append(plot);

  const jumpLabel = document.createElement('label');
  jumpLabel.textContent = '跳到時段 ';
  const jump = document.createElement('select');
  for (let hour = 0; hour < 24; hour++) {
    const option = document.createElement('option');
    option.value = String(hour);
    option.textContent = dayTime(hour * 60);
    jump.append(option);
  }
  const scrollToHour = () => {
    const hour = Number(jump.value);
    scroller.scrollTop = hour * plot.offsetHeight / 24;
    onHourChanged(hour);
  };
  jump.value = String(initialHour);
  jump.addEventListener('change', scrollToHour);
  jumpLabel.append(jump);
  host.replaceChildren(jumpLabel, detail, scroller);
  scrollToHour();
}
