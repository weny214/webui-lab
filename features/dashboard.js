import { escapeHtml } from '../utils/html.js';

export function renderDashboard(document, { todos, focusMinutesTotal }, courses) {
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
}
