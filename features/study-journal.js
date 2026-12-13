import { taipeiStudyDay, taipeiStudyRangeForDate } from '../utils/study-dates.js';

export function createStudyJournal({ document, clock, service, timerService, confirm }) {
  const get = name => document.getElementById('journal-' + name);
  const dateInput = get('date');
  const content = get('content');
  const status = get('status');
  const retry = get('retry');
  const focus = get('focus');
  const focusRetry = get('focus-retry');
  let owner;
  let date;
  let selection = 0;
  let reading;
  let focusReading;
  let loaded = false;
  let exists = false;
  let writing = false;
  const writes = new Map();

  function updateControls() {
    content.disabled = !loaded || writing;
    get('save').disabled = !loaded || writing;
    get('delete').disabled = !loaded || writing || !exists;
  }

  async function readEntry() {
    reading?.abort();
    const current = new AbortController();
    reading = current;
    const entryOwner = owner;
    const entryDate = date;
    retry.hidden = true;
    status.textContent = '正在讀取日記…';
    try {
      const pending = writes.get(entryOwner + ':' + entryDate);
      if (pending) await pending.catch(() => {});
      if (reading !== current) return;
      const entry = await service.read(entryOwner, entryDate, current.signal);
      if (reading !== current) return;
      content.value = entry ?? '';
      loaded = true;
      exists = entry !== null;
      updateControls();
      status.textContent = exists ? '' : '這一天尚無日記。';
    } catch {
      if (reading !== current) return;
      status.textContent = '無法讀取日記，請重試。';
      retry.hidden = false;
    } finally {
      if (reading === current) reading = null;
    }
  }

  async function refreshFocus() {
    if (!owner || !date) return;
    focusReading?.abort();
    const current = new AbortController();
    focusReading = current;
    focus.textContent = '正在讀取有效專注時間…';
    focusRetry.hidden = true;
    try {
      const seconds = await timerService.dailyTotal(owner, taipeiStudyRangeForDate(date), current.signal);
      if (focusReading !== current) return;
      focus.textContent = '有效專注 ' + Math.floor(seconds / 60) + ' 分 ' + seconds % 60 + ' 秒';
    } catch {
      if (focusReading !== current) return;
      focus.textContent = '無法讀取有效專注時間。';
      focusRetry.hidden = false;
    } finally {
      if (focusReading === current) focusReading = null;
    }
  }

  function selectDate(value) {
    selection++;
    reading?.abort();
    focusReading?.abort();
    reading = focusReading = null;
    date = value;
    content.value = '';
    loaded = exists = writing = false;
    status.textContent = focus.textContent = '';
    retry.hidden = focusRetry.hidden = true;
    updateControls();
    if (owner && date) return Promise.all([readEntry(), refreshFocus()]);
  }

  async function write(value) {
    const version = selection;
    const key = owner + ':' + date;
    writing = true;
    updateControls();
    status.textContent = value === null ? '正在刪除日記…' : '正在儲存日記…';
    const pending = value === null ? service.remove(owner, date) : service.save(owner, date, value);
    writes.set(key, pending);
    try {
      await pending;
      if (selection !== version) return;
      exists = value !== null;
      if (!exists) content.value = '';
      status.textContent = exists ? '日記已儲存。' : '日記已刪除。';
    } catch {
      if (selection === version) status.textContent = value === null
        ? '無法刪除日記，請重試。' : '無法儲存日記，請重試。';
    } finally {
      writes.delete(key);
      if (selection === version) {
        writing = false;
        updateControls();
      }
    }
  }

  dateInput.addEventListener('change', () => {
    const selected = dateInput.validity?.valid === false ? '' : dateInput.value;
    if (selected !== date) return selectDate(selected);
  });
  retry.addEventListener('click', () => readEntry());
  focusRetry.addEventListener('click', refreshFocus);
  get('form').addEventListener('submit', event => {
    event.preventDefault();
    if (!loaded || writing) return;
    if (!content.value.trim()) {
      status.textContent = '請輸入日記內容。';
      return;
    }
    return write(content.value);
  });
  get('delete').addEventListener('click', () => {
    if (exists && !writing && confirm('確定刪除 ' + date + ' 的日記？')) return write(null);
  });

  function setUser(id) {
    owner = id;
    dateInput.value = owner ? taipeiStudyDay(clock.now()).date : '';
    return selectDate(dateInput.value);
  }

  return { setUser, refreshFocus };
}
