import { taipeiCalendarDate } from '../utils/schedule-dates.js';

export function taipeiStudyDay(instant) {
  const civilDate = taipeiCalendarDate(instant);
  const date = civilDate.toISOString().slice(0, 10);
  const start = new Date(date + 'T00:00:00+08:00');
  civilDate.setUTCDate(civilDate.getUTCDate() + 1);
  const end = new Date(civilDate.toISOString().slice(0, 10) + 'T00:00:00+08:00');
  return { date, start: start.toISOString(), end: end.toISOString() };
}

export function createDailyStudyGoal({ document, clock, service, timerService }) {
  const get = id => document.getElementById('daily-goal-' + id);
  const form = get('form');
  const input = get('minutes');
  let owner = null;
  let day = null;
  let interval;
  let request;
  let saving;
  let target;
  let seconds;
  let loaded = false;
  let editing = false;
  let readError = false;
  let saveError = '';

  function render() {
    get('date').textContent = day ? day.date + '（台灣時間）' : '';
    const elapsed = seconds == null ? '—' : Math.floor(seconds / 60);
    get('progress').textContent = target == null ? elapsed + ' 分鐘' : elapsed + ' / ' + target + ' 分鐘';
    get('detail').textContent = seconds == null ? '' : '今日有效專注 ' + seconds + ' 秒';
    get('state').textContent = !loaded ? '' : target == null ? '尚未設定目標'
      : seconds >= target * 60 ? '已達標' : '尚未達標';
    get('edit').hidden = !loaded || editing;
    get('edit').textContent = target == null ? '設定今日目標' : '修改今日目標';
    form.hidden = !editing;
    input.disabled = Boolean(saving);
    get('save').disabled = Boolean(saving);
    get('cancel').disabled = Boolean(saving);
    get('retry').hidden = !readError || Boolean(request);
    get('status').textContent = saving ? '正在儲存目標…' : saveError ||
      (request ? '正在讀取今日目標…' : readError ? '無法讀取今日目標與專注時間，請重試。' : '');
  }

  function reset() {
    request?.abort();
    request = saving = null;
    target = seconds = null;
    loaded = editing = readError = false;
    saveError = '';
    input.value = '';
  }

  async function refresh(restart = false) {
    if (!owner) return;
    const today = taipeiStudyDay(clock.now());
    if (today.date !== day?.date) {
      reset();
      day = today;
    }
    if (request && !restart) return;
    request?.abort();
    const current = new AbortController();
    request = current;
    readError = false;
    render();
    try {
      const [minutes, total] = await Promise.all([
        service.read(owner, day.date, current.signal),
        timerService.dailyTotal(owner, day, current.signal)
      ]);
      if (request !== current) return;
      target = minutes;
      seconds = total;
      loaded = true;
    } catch {
      if (request !== current) return;
      current.abort();
      readError = true;
      seconds = null;
      loaded = false;
    } finally {
      if (request === current) {
        request = null;
        render();
      }
    }
  }

  function setUser(userId) {
    clock.clearInterval(interval);
    reset();
    owner = userId;
    day = null;
    render();
    if (!owner) return;
    interval = clock.setInterval(() => {
      if (taipeiStudyDay(clock.now()).date !== day?.date) return refresh();
    }, 1000);
    return refresh();
  }

  get('edit').addEventListener('click', () => {
    input.value = target ?? '';
    saveError = '';
    editing = true;
    render();
    input.focus();
  });
  get('cancel').addEventListener('click', () => {
    editing = false;
    saveError = '';
    render();
  });
  get('retry').addEventListener('click', () => refresh());
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!owner || saving || !editing) return;
    if (taipeiStudyDay(clock.now()).date !== day.date) return refresh();
    const minutes = Number(input.value);
    if (!Number.isInteger(minutes) || minutes < 1 || minutes > 1440) {
      saveError = '請輸入 1 至 1440 的整數分鐘。';
      render();
      return;
    }
    const operation = {};
    saving = operation;
    saveError = '';
    render();
    try {
      const saved = await service.save(owner, day.date, minutes);
      if (saving !== operation) return;
      target = saved;
      editing = false;
      await refresh(true);
    } catch {
      if (saving === operation) saveError = '無法儲存今日目標，請重試。';
    } finally {
      if (saving === operation) {
        saving = null;
        render();
      }
    }
  });
  render();
  return { setUser, refresh };
}
