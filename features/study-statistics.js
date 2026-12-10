import { taipeiStudyWeek } from '../utils/study-dates.js';

const weekdays = ['週一', '週二', '週三', '週四', '週五', '週六', '週日'];

function duration(seconds) {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds % 3600 / 60);
  return (hours ? hours + ' 小時 ' : '') + minutes + ' 分 ' + seconds % 60 + ' 秒';
}

function courseRows(courses) {
  const list = courses.slice().sort((a, b) => b.seconds - a.seconds || a.label.localeCompare(b.label, 'zh-TW'));
  const names = new Map();
  for (const { id, label } of list) {
    if (!names.has(label)) names.set(label, []);
    names.get(label).push(id);
  }
  return list.map(({ id, label, seconds }) => {
    const peers = names.get(label);
    if (id == null || peers.length === 1) return { label, seconds };
    let length = 8;
    while (peers.some(peer => peer && peer !== id && peer.startsWith(id.slice(0, length)))) length++;
    return { label: label + '（' + id.slice(0, length) + '）', seconds };
  });
}

export function createStudyStatistics({ document, clock, timerService }) {
  const get = id => document.getElementById('weekly-stats-' + id);
  const status = get('status');
  const retry = get('retry');
  let owner;
  let range;
  let pending;
  let interval;

  function clear() {
    get('days').replaceChildren();
    get('courses').replaceChildren();
    get('total').textContent = '';
    get('empty').hidden = true;
    get('charts').hidden = true;
  }

  function renderBars(container, rows) {
    const max = rows.reduce((peak, { seconds }) => Math.max(peak, seconds), 1);
    container.replaceChildren(...rows.map(({ label, seconds }) => {
      const row = document.createElement('li');
      const name = document.createElement('span');
      const value = document.createElement('span');
      const bar = document.createElement('meter');
      name.textContent = label;
      value.textContent = duration(seconds);
      value.className = 'weekly-stats-value';
      bar.max = max;
      bar.value = seconds;
      bar.setAttribute('aria-hidden', 'true');
      row.append(name, value, bar);
      return row;
    }));
  }

  async function refresh(restart = false) {
    if (!owner) return;
    const now = clock.now();
    if (!range || now < Date.parse(range.start) || now >= Date.parse(range.end)) {
      range = taipeiStudyWeek(now);
      clear();
      const { dates } = range;
      get('range').textContent = dates[0] + ' 至 ' + dates[6] + '（台灣時間）';
      restart = true;
    }
    if (pending && !restart) return;
    pending?.abort();
    const current = new AbortController();
    pending = current;
    status.textContent = '正在讀取本週學習統計…';
    retry.hidden = true;
    try {
      const { days, courses } = await timerService.weeklyStatistics(owner, range, current.signal);
      if (pending !== current) return;
      const totals = range.dates.map((date, index) => ({
        label: weekdays[index] + ' ' + date.slice(5),
        seconds: days.get(date) ?? 0
      }));
      renderBars(get('days'), totals);
      renderBars(get('courses'), courseRows(courses));
      get('courses').hidden = courses.length === 0;
      get('empty').hidden = courses.length > 0;
      get('total').textContent = '本週合計 ' + duration(totals.reduce((sum, day) => sum + day.seconds, 0));
      get('charts').hidden = false;
      status.textContent = '';
    } catch {
      if (pending !== current) return;
      status.textContent = '無法讀取本週學習統計，請重試。';
      retry.hidden = false;
    } finally {
      if (pending === current) pending = null;
    }
  }

  function setUser(id) {
    clock.clearInterval(interval);
    pending?.abort();
    pending = null;
    owner = id;
    range = null;
    clear();
    get('range').textContent = '';
    status.textContent = '';
    retry.hidden = true;
    if (!owner) return;
    interval = clock.setInterval(() => {
      const now = clock.now();
      if (now < Date.parse(range.start) || now >= Date.parse(range.end)) return refresh();
    }, 1000);
    return refresh();
  }

  retry.addEventListener('click', () => refresh());
  return { setUser, refresh };
}
