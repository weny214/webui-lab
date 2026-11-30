export function createTodos({ document, clock, alert, readLocal, saveData }) {
  const form = document.getElementById('todo-form');
  const container = document.getElementById('todo-list-container');

  function create({ text, date, time }) {
    text = text.trim();
    if (!text || !date) {
      alert('請填寫任務內容與日期。');
      return false;
    }
    const { todos } = readLocal();
    let id = clock.now();
    while (todos.some(todo => todo.id === id)) id++;
    const todo = { id, text, date, completed: false };
    if (time) todo.time = time;
    return saveData({ todos: [...todos, todo] });
  }

  form.addEventListener('submit', event => {
    event.preventDefault();
    const text = document.getElementById('todo-text').value;
    const date = document.getElementById('todo-date').value;
    if (create({ text, date })) form.reset();
  });

  function render() {
    const { todos } = readLocal();
    document.getElementById('todo-count').textContent = `共 ${todos.length} 項任務`;
    container.replaceChildren();
    if (!todos.length) {
      container.innerHTML = '<p class="text-stone-400 text-sm">目前沒有待辦任務。</p>';
      return;
    }
    for (const todo of todos) {
      const row = document.createElement('div');
      row.className = 'flex items-center justify-between p-3.5 bg-[#FDFBF7] rounded-xl border border-[#E3D5C8] shadow-sm';

      const main = document.createElement('div');
      main.className = 'flex items-center space-x-3';
      const checkbox = document.createElement('input');
      checkbox.type = 'checkbox';
      checkbox.checked = todo.completed;
      checkbox.className = 'w-4 h-4 text-[#8D7B68] rounded focus:ring-[#8D7B68] cursor-pointer';
      checkbox.addEventListener('change', () => {
        const updated = readLocal().todos.map(item => item.id === todo.id
          ? { ...item, completed: checkbox.checked }
          : item);
        if (!saveData({ todos: updated })) checkbox.checked = todo.completed;
      });
      const text = document.createElement('span');
      text.className = 'text-sm ' + (todo.completed ? 'line-through text-stone-400' : 'text-[#4A3B32] font-medium');
      text.textContent = todo.text;
      main.append(checkbox, text);

      const actions = document.createElement('div');
      actions.className = 'flex items-center space-x-3';
      const date = document.createElement('span');
      date.className = 'text-xs text-stone-400';
      date.innerHTML = '<i class="fa-regular fa-calendar mr-1"></i>';
      date.append(document.createTextNode(todo.date));
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'text-stone-400 hover:text-red-500 transition text-sm';
      remove.setAttribute('aria-label', '刪除待辦');
      remove.innerHTML = '<i class="fa-solid fa-trash"></i>';
      remove.addEventListener('click', () => {
        saveData({ todos: readLocal().todos.filter(item => item.id !== todo.id) });
      });
      actions.append(date, remove);
      row.append(main, actions);
      container.append(row);
    }
  }

  return { create, render };
}
