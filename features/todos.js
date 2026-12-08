import { getLegacyTodos } from '../services/legacy-todos.js';

export function createTodos({ document, alert, confirm, readLocal, readLegacy, clearLegacy, saveData, service, readCourses, onChange, startTimer }) {
  const get = id => document.getElementById(id);
  const form = get('todo-form');
  const container = get('todo-list-container');
  const status = get('todo-status');
  const reload = get('todo-reload');
  const importPanel = get('todo-import-panel');
  const importOpen = get('todo-import-open');
  const importConfirm = get('todo-import-confirm');
  const importClear = get('todo-import-clear');
  const importClose = get('todo-import-close');
  const importStatus = get('todo-import-status');
  let rows = new Map();
  let verified = new Map();
  let preview;

  let pendingRead;
  let readMessage = '';
  let writeMessage = '';
  let session;
  let busy = false;
  let editing;

  function read() {
    const { todos } = readLocal();
    const hidden = new Set(getLegacyTodos(todos)
      .filter(item => verified.has(item.sourceId)).map(item => item.todo));
    const local = todos.filter(todo => typeof todo?.text === 'string'
      && (!todo.date || typeof todo.date === 'string') && !hidden.has(todo));
    return [...local, ...rows.values()];
  }

  function showStatus() {
    status.textContent = [readMessage, writeMessage].filter(Boolean).join(' ');
    reload.hidden = !readMessage || Boolean(pendingRead);
  }

  async function load(importItems) {
    if (!session || (pendingRead && !importItems)) return;
    const sourceIds = new Set(getLegacyTodos(readLocal().todos).map(item => item.sourceId));
    for (const item of importItems || []) sourceIds.add(item.sourceId);
    const request = { changes: new Map() };
    pendingRead = request;
    readMessage = '正在讀取雲端待辦…';
    showStatus();
    try {
      const loaded = await service.list(session.userId, [...sourceIds]);
      if (pendingRead !== request) return;
      verified = new Map(loaded.filter(row => row.legacySourceId).map(row => [row.legacySourceId, row]));
      rows = new Map(loaded.filter(row => !row.deletedAt).map(row => [row.id, row]));
      // Replay successful writes that overlapped this read, including deletions.
      for (const [id, row] of request.changes) {
        if (row) rows.set(id, row);
        else rows.delete(id);
      }
      readMessage = '';
      renderPreview();
      onChange();
      return true;
    } catch {
      if (pendingRead === request) readMessage = '讀取雲端待辦失敗，請重試。';
    } finally {
      if (pendingRead === request) {
        pendingRead = null;
        showStatus();
      }
    }
  }

  function setBusy(value) {
    busy = value;
    get('todo-submit').disabled = value;
    get('todo-cancel').disabled = value;
    importOpen.disabled = value;
    importConfirm.disabled = value;
    importClear.disabled = value;
    importClose.disabled = value;
  }

  function closePreview() {
    preview = null;
    importPanel.hidden = true;
    importStatus.textContent = '';
    get('todo-import-list').replaceChildren();
  }

  function canClear({ sourceId, todo }) {
    const row = verified.get(sourceId);
    const time = todo.time?.replace(/^([0-9]{2}:[0-9]{2}):00$/, '$1');
    return row && row.text === todo.text && row.completed === todo.completed
      && (row.date || '') === (todo.date || '') && (row.dueTime || '') === (time || '');
  }

  function renderPreview() {
    if (!preview) return;
    const pending = preview.items.filter(item => !verified.has(item.sourceId));
    const checked = preview.items.length - pending.length;
    get('todo-import-summary').textContent =
      `待匯入 ${pending.length} 筆，已核對 ${checked} 筆，格式無法辨識或識別重複 ${preview.skipped} 筆。`;
    const list = get('todo-import-list');
    list.replaceChildren();
    for (const entry of preview.items) {
      const { sourceId, todo } = entry;
      const item = document.createElement('li');
      item.textContent = [
        !verified.has(sourceId) ? '待匯入' : canClear(entry) ? '已核對' : '已匯入，保留有差異的本機資料',
        todo.text,
        todo.date && ['截止', todo.date, todo.time].filter(Boolean).join(' '),
        !todo.date && todo.time,
        todo.completed ? '已完成' : '未完成'
      ].filter(Boolean).join(' · ');
      list.append(item);
    }
    importConfirm.hidden = pending.length === 0;
    importClear.hidden = !preview.items.some(canClear);
  }

  function readPreview() {
    const todos = readLegacy();
    const items = getLegacyTodos(todos);
    preview = { items, skipped: todos.length - items.length };
    renderPreview();
  }

  function openPreview() {
    if (!session || busy) return;
    closePreview();
    importPanel.hidden = false;
    try {
      readPreview();
    } catch {
      get('todo-import-summary').textContent = '';
      importConfirm.hidden = true;
      importClear.hidden = true;
      importStatus.textContent = '無法讀取舊待辦，請檢查本機資料後重試。';
    }
  }

  async function importPreview() {
    if (!session || busy || !preview) return;
    const owner = session;
    const { items } = preview;
    const pending = items.filter(item => !verified.has(item.sourceId));
    if (!pending.length) return;
    setBusy(true);
    importStatus.textContent = '正在匯入並核對雲端待辦…';
    try {
      for (const item of pending) {
        if (session !== owner) return;
        try {
          await service.importLegacy(item, owner.userId);
        } catch {
          // The request may have committed before the response failed.
          // Read the cloud rows before deciding which items need retrying.
        }
      }
      if (session !== owner) return;
      const checked = await load(items);
      if (session !== owner) return;
      if (!checked) {
        importStatus.textContent = '無法核對雲端結果，請重試匯入。';
        return;
      }
      const count = pending.filter(item => verified.has(item.sourceId)).length;
      importStatus.textContent = `已核對 ${count}/${pending.length} 筆。` +
        (count < pending.length ? '其餘待辦可重試匯入。' : '本機資料已保留。');
    } finally {
      if (session === owner) setBusy(false);
    }
  }

  async function clearPreview() {
    if (!session || busy || !preview) return;
    const owner = session;
    const items = preview.items.filter(canClear);
    if (!items.length || !confirm(`要清除這個瀏覽器中已核對的 ${items.length} 筆舊待辦嗎？`)) return;
    setBusy(true);
    try {
      const checked = await load(items);
      if (session !== owner) return;
      if (!checked) {
        importStatus.textContent = '無法核對雲端結果，本機待辦仍保留。';
        return;
      }
      const snapshots = new Set(items.filter(canClear).map(item => item.snapshot));
      const removed = clearLegacy(snapshots);
      readPreview();
      importStatus.textContent = `已清除 ${removed} 筆已核對且自預覽後沒有變更的本機待辦。`;
      onChange();
    } catch {
      if (session === owner) importStatus.textContent = '本機待辦清除失敗，請重試。';
    } finally {
      if (session === owner) setBusy(false);
    }
  }

  async function write(action, apply) {
    if (!session || busy) return false;
    const owner = session;
    writeMessage = '';
    showStatus();
    setBusy(true);
    try {
      const row = await action();
      if (session !== owner) return false;
      apply(row);
      onChange();
      return true;
    } catch {
      if (session === owner) {
        writeMessage = '雲端待辦儲存失敗，請重試。';
        showStatus();
        alert(writeMessage);
      }
      return false;
    } finally {
      if (session === owner) setBusy(false);
    }
  }

  function saveRow(row) {
    rows.set(row.id, row);
    pendingRead?.changes.set(row.id, row);
  }

  function save(values, id) {
    const previous = rows.get(id);
    const retainedTitle = previous?.legacySourceId && previous.text === values.text;
    const text = retainedTitle ? values.text : values.text.trim();
    const minutes = values.estimatedMinutes ? Number(values.estimatedMinutes) : null;
    if (!text || (!retainedTitle && Array.from(text).length > 200)) {
      alert('請輸入 1 至 200 字的任務內容。');
      return false;
    }
    if ((minutes !== null && (!Number.isInteger(minutes) || minutes < 1 || minutes > 2147483647))
        || (values.time && !values.plannedDate)) {
      alert('預估分鐘須為正整數，填寫計畫時間時也須選擇計畫日。');
      return false;
    }
    const input = { ...values, text, estimatedMinutes: minutes };
    const userId = session?.userId;
    return write(() => id ? service.edit(id, input) : service.create(input, userId), saveRow);
  }

  function renderCourses() {
    for (const [id, retained] of [['todo-course', editing?.courseId], ['modal-task-course', null]]) {
      const select = get(id);
      const selected = select.value;
      const courses = readCourses().filter(course => !course.deleted_at || course.id === retained);
      const empty = document.createElement('option');
      empty.value = '';
      empty.textContent = '不指定科目';
      select.replaceChildren(empty);
      for (const course of courses) {
        const option = document.createElement('option');
        option.value = course.id;
        option.textContent = course.name + (course.deleted_at ? '（已封存）' : '');
        select.append(option);
      }
      if (retained && !courses.some(course => course.id === retained)) {
        const option = document.createElement('option');
        option.value = retained;
        option.textContent = '原科目';
        select.append(option);
      }
      select.value = selected === retained || courses.some(course => course.id === selected) ? selected : '';
    }
  }

  function resetForm() {
    editing = null;
    form.reset();
    get('todo-cancel').hidden = true;
    get('todo-submit').textContent = '新增任務';
    renderCourses();
  }

  function edit(todo) {
    if (busy || !todo) return;
    editing = todo;
    renderCourses();
    get('todo-text').value = todo.text;
    get('todo-course').value = todo.courseId || '';
    get('todo-date').value = todo.date || '';
    get('todo-plan').value = todo.plannedDate || '';
    get('todo-time').value = todo.time || '';
    get('todo-estimate').value = todo.estimatedMinutes ?? '';
    get('todo-cancel').hidden = false;
    get('todo-submit').textContent = '儲存任務';
    get('todo-text').focus();
  }

  function setUser(user) {
    session = user ? { userId: user.id } : null;
    pendingRead = null;
    rows.clear();
    verified.clear();
    closePreview();
    readMessage = '';
    writeMessage = '';
    setBusy(false);
    resetForm();
    showStatus();
    onChange();
    return load();
  }

  form.addEventListener('submit', async event => {
    event.preventDefault();
    const owner = session;
    if (await save({
      text: get('todo-text').value,
      courseId: get('todo-course').value,
      date: get('todo-date').value,
      plannedDate: get('todo-plan').value,
      time: get('todo-time').value,
      estimatedMinutes: get('todo-estimate').value
    }, editing?.id) && owner === session) resetForm();
  });
  get('todo-cancel').addEventListener('click', resetForm);
  reload.addEventListener('click', () => load(preview?.items));
  importOpen.addEventListener('click', openPreview);
  importConfirm.addEventListener('click', importPreview);
  importClear.addEventListener('click', clearPreview);
  importClose.addEventListener('click', closePreview);

  function render() {
    const todos = read();
    const courses = readCourses();
    document.getElementById('todo-count').textContent = `共 ${todos.length} 項任務`;
    container.replaceChildren();
    if (!todos.length) {
      container.innerHTML = '<p class="text-stone-400 text-sm">目前沒有待辦任務。</p>';
      return;
    }
    for (const todo of todos) {
      const row = document.createElement('div');
      row.className = 'flex flex-wrap items-center justify-between gap-2 p-3.5 bg-[#FDFBF7] rounded-xl border border-[#E3D5C8]';
      if (todo.cloud) row.id = 'todo-' + todo.id;
      const main = document.createElement('div');
      main.className = 'flex items-center space-x-3';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = todo.completed;
      checkbox.setAttribute('aria-label', '完成 ' + todo.text);
      checkbox.addEventListener('change', async () => {
        if (todo.cloud) {
          const completed = checkbox.checked;
          checkbox.checked = todo.completed;
          await write(() => service.complete(todo.id, completed), saveRow);
          return;
        }
        const updated = readLocal().todos.map(item => item.id === todo.id
          ? { ...item, completed: checkbox.checked }
          : item);
        if (!saveData({ todos: updated })) checkbox.checked = todo.completed;
      });
      const title = document.createElement('span');
      title.className = todo.completed ? 'line-through text-stone-400' : 'font-medium';
      title.textContent = todo.text;
      main.append(checkbox, title);

      const actions = document.createElement('div');
      actions.className = 'flex flex-wrap items-center gap-3 text-sm';
      const details = document.createElement('span');
      const course = courses.find(item => item.id === todo.courseId);
      details.textContent = [
        todo.cloud ? '雲端' : '本機',
        course && course.name + (course.deleted_at ? '（已封存）' : ''),
        todo.plannedDate && ['計畫', todo.plannedDate, todo.time].filter(Boolean).join(' '),
        todo.date && ['截止', todo.date, todo.cloud ? todo.dueTime : todo.time].filter(Boolean).join(' '),
        todo.estimatedMinutes && todo.estimatedMinutes + ' 分鐘'
      ].filter(Boolean).join(' · ');
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '刪除';
      remove.setAttribute('aria-label', '刪除待辦');
      remove.addEventListener('click', async () => {
        if (todo.cloud) {
          await write(() => service.remove(todo.id), () => {
            rows.delete(todo.id);
            pendingRead?.changes.set(todo.id, null);
            if (editing?.id === todo.id) resetForm();
          });
          return;
        }
        saveData({ todos: readLocal().todos.filter(item => item.id !== todo.id) });
      });
      actions.append(details, remove);
      if (todo.cloud) {
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = '編輯';
        button.addEventListener('click', () => edit(todo));
        actions.append(button);
        if (!todo.completed) {
          const timer = document.createElement('button');
          timer.type = 'button';
          timer.textContent = '開始計時';
          timer.addEventListener('click', () => startTimer(todo));
          actions.append(timer);
        }
      }
      row.append(main, actions);
      container.append(row);
    }
  }

  return { create: save, edit: id => edit(rows.get(id)), read, render, renderCourses, setUser };
}
