// 待辦事項與儀表板摘要模組
function updateDashboard() {
  const completedCount = todos.filter(t => t.completed).length;
  document.getElementById('stat-completed').textContent = `${completedCount} / ${todos.length}`;
  document.getElementById('stat-courses').textContent = courses.filter(c => !c.deleted_at).length;
  document.getElementById('stat-focus-time').textContent = `${focusMinutesTotal} 分鐘`;

  const dashTodoList = document.getElementById('dash-todo-list');
  dashTodoList.innerHTML = todos.slice(0, 3).map(t => `
    <div class="flex items-center justify-between p-2.5 bg-[#FDFBF7] rounded-lg border border-[#E3D5C8]">
      <span class="text-sm ${t.completed ? 'line-through text-stone-400' : 'text-[#4A3B32]'}">${escapeHtml(t.text)}</span>
      <span class="text-xs text-stone-400">${escapeHtml(t.date)}</span>
    </div>
  `).join('') || '<p class="text-xs text-stone-400">目前沒有待辦事項</p>';

  const dashCourseList = document.getElementById('dash-course-list');
  dashCourseList.innerHTML = courses.filter(c => !c.deleted_at).slice(0, 3).map(c => `
    <div class="flex items-center space-x-3 p-2.5 bg-[#FDFBF7] rounded-lg border border-[#E3D5C8]">
      <span class="w-3 h-3 rounded-full" style="background-color: ${escapeHtml(c.color)}"></span>
      <span class="text-sm font-medium text-[#4A3B32]">${escapeHtml(c.name)}</span>
    </div>
  `).join('') || '<p class="text-xs text-stone-400">目前沒有註冊課程</p>';

  renderCourses();
  renderTodos();
}

function addTodo(e) {
  e.preventDefault();
  const text = document.getElementById('todo-text').value.trim();
  const date = document.getElementById('todo-date').value;
  if (!text || !date) {
    alert('請填寫任務內容與日期。');
    return;
  }
  const nextTodos = [...todos, { id: Date.now(), text, date, completed: false }];
  if (!saveData({ todos: nextTodos })) return;
  document.getElementById('todo-form').reset();
}

function toggleTodo(id) {
  const nextTodos = todos.map(t => t.id === id ? { ...t, completed: !t.completed } : t);
  if (!saveData({ todos: nextTodos })) renderTodos();
}

function deleteTodo(id) {
  saveData({ todos: todos.filter(t => t.id !== id) });
}

function renderTodos() {
  const container = document.getElementById('todo-list-container');
  document.getElementById('todo-count').textContent = `共 ${todos.length} 項任務`;
  container.innerHTML = todos.map(t => `
    <div class="flex items-center justify-between p-3.5 bg-[#FDFBF7] rounded-xl border border-[#E3D5C8] shadow-sm">
      <div class="flex items-center space-x-3">
        <input type="checkbox" ${t.completed ? 'checked' : ''} onclick="toggleTodo(${t.id})" class="w-4 h-4 text-[#8D7B68] rounded focus:ring-[#8D7B68] cursor-pointer">
        <span class="text-sm ${t.completed ? 'line-through text-stone-400' : 'text-[#4A3B32] font-medium'}">${escapeHtml(t.text)}</span>
      </div>
      <div class="flex items-center space-x-3">
        <span class="text-xs text-stone-400"><i class="fa-regular fa-calendar mr-1"></i>${escapeHtml(t.date)}</span>
        <button onclick="deleteTodo(${t.id})" class="text-stone-400 hover:text-red-500 transition text-sm"><i class="fa-solid fa-trash"></i></button>
      </div>
    </div>
  `).join('') || '<p class="text-stone-400 text-sm">目前沒有待辦任務。</p>';
}
Object.assign(globalThis, {
  resetCourseForm,
  addCourse,
  editCourse,
  deleteCourse,
  renderCourses,
});