import { taipeiStudyDay } from '../utils/study-dates.js';

const daysShown = 12 * 7;
const weekdays = ['日', '一', '二', '三', '四', '五', '六'];
const movement = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 };

function heatmapRange(instant) {
  const today = taipeiStudyDay(instant);
  const cursor = new Date(today.date + 'T00:00:00Z');
  cursor.setUTCDate(cursor.getUTCDate() - daysShown + 1);
  const dates = Array.from({ length: daysShown }, () => {
    const date = cursor.toISOString().slice(0, 10);
    const weekday = weekdays[cursor.getUTCDay()];
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    return { date, weekday };
  });
  return { dates, start: dates[0].date + 'T00:00:00+08:00', end: today.end };
}

function level(seconds) {
  if (seconds === 0) return 0;
  if (seconds < 900) return 1;
  if (seconds < 1800) return 2;
  if (seconds < 3600) return 3;
  return 4;
}

export function createStudyHeatmap({ document, clock, timerService }) {
  const get = id => document.getElementById('heatmap-' + id);
  const grid = get('grid');
  const detail = get('detail');
  const retry = get('retry');
  const status = get('status');
  let owner;
  let range;
  let request;
  let interval;
  let cells = [];
  let labels = [];
  let selected = daysShown - 1;

  function select(index) {
    cells[selected].tabIndex = -1;
    cells[selected].setAttribute('aria-pressed', 'false');
    selected = index;
    cells[index].tabIndex = 0;
    cells[index].setAttribute('aria-pressed', 'true');
    detail.textContent = labels[index];
  }

  function build(totals) {
    if (!cells.length) {
      cells = range.dates.map(({ date }, index) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'heatmap-cell';
        button.setAttribute('data-date', date);
        button.tabIndex = -1;
        button.setAttribute('aria-pressed', 'false');
        button.addEventListener('focus', () => select(index));
        button.addEventListener('click', () => select(index));
        button.addEventListener('keydown', event => {
          const offset = movement[event.key];
          const target = event.key === 'Home' ? 0 : event.key === 'End' ? daysShown - 1
            : index + offset;
          if (!Number.isInteger(target)) return;
          event.preventDefault();
          cells[Math.max(0, Math.min(daysShown - 1, target))].focus();
        });
        return button;
      });
      grid.replaceChildren(...cells);
      const scroller = get('scroll');
      scroller.scrollLeft = scroller.scrollWidth;
    }

    labels = range.dates.map(({ date, weekday }, index) => {
      const seconds = totals.get(date) ?? 0;
      const minutes = Math.floor(seconds / 60);
      const label = date + '（週' + weekday + '） 有效專注 ' + minutes + ' 分 ' + seconds % 60 + ' 秒';
      cells[index].setAttribute('data-level', level(seconds));
      cells[index].setAttribute('aria-label', label);
      return label;
    });
    select(selected);
  }

  function clear() {
    cells = [];
    labels = [];
    selected = daysShown - 1;
    grid.replaceChildren();
    detail.textContent = '';
  }

  async function refresh(restart = false) {
    if (!owner) return;
    const instant = clock.now();
    if (taipeiStudyDay(instant).end !== range?.end) {
      range = heatmapRange(instant);
      clear();
      get('range').textContent = range.dates[0].date + ' 至 ' + range.dates.at(-1).date + '（台灣時間）';
      restart = true;
    }
    if (request && !restart) return;
    request?.abort();
    const current = new AbortController();
    request = current;
    status.textContent = '正在讀取學習熱力圖…';
    retry.hidden = true;
    try {
      const totals = await timerService.dailyTotals(owner, range, current.signal);
      if (request !== current) return;
      build(totals);
      status.textContent = '';
    } catch {
      if (request !== current) return;
      status.textContent = '無法讀取學習熱力圖，請重試。';
      retry.hidden = false;
    } finally {
      if (request === current) request = null;
    }
  }

  function setUser(id) {
    clock.clearInterval(interval);
    request?.abort();
    request = null;
    owner = id;
    range = null;
    clear();
    get('range').textContent = '';
    status.textContent = '';
    retry.hidden = true;
    if (!owner) return;
    interval = clock.setInterval(() => {
      if (taipeiStudyDay(clock.now()).end !== range?.end) return refresh();
    }, 1000);
    return refresh();
  }

  retry.addEventListener('click', () => refresh());
  return { setUser, refresh };
}
