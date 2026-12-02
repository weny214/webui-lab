export function createTodos({ document, alert, readLocal, saveData, service, readCourses, onChange }) {
  const get = id => document.getElementById(id);
  const form = get('todo-form');
  const container = get('todo-list-container');
  const status = get('todo-status');
  const reload = get('todo-reload');
  let rows = new Map();
  let pendingRead;
  let readMessage = '';
  let writeMessage = '';
  let session;
  let busy = false;
  let editing;

  const read = () => [...readLocal().todos, ...rows.values()];

  function showStatus() {
    status.textContent = [readMessage, writeMessage].filter(Boolean).join(' ');
    reload.hidden = !readMessage || Boolean(pendingRead);
  }

  async function load() {
    if (!session || pendingRead) return;
    const request = { changes: new Map() };
    pendingRead = request;
    readMessage = '正在讀取雲端待辦…';
    showStatus();
    try {
      const loaded = await service.list();
      if (pendingRead !== request) return;
      rows = new Map(loaded.map(row => [row.id, row]));
      // Replay successful writes that overlapped this read, including deletions.
      for (const [id, row] of request.changes) {
        if (row) rows.set(id, row);
        else rows.delete(id);
      }
      readMessage = '';
      onChange();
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
    const text = values.text.trim();
    const minutes = values.estimatedMinutes ? Number(values.estimatedMinutes) : null;
    if (!text || Array.from(text).length > 200) {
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
  reload.addEventListener('click', load);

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
      }
      row.append(main, actions);
      container.append(row);
    }
  }

  return { create: save, edit: id => edit(rows.get(id)), read, render, renderCourses, setUser };
}
