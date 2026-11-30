import { escapeHtml } from '../utils/html.js';

export function createCalendar({ document, clock, alert, readLocal, saveData, createTodo }) {
  let currentCalendarDate = new Date(clock.now());
  let currentView = 'month';

  function setCalendarView(view) {
    currentView = view;
    ['year', 'month', 'week', 'day'].forEach(v => {
      const btn = document.getElementById(`view-btn-${v}`);
      if (btn) {
        btn.className = v === view
          ? 'px-3 py-1.5 rounded-lg text-xs font-bold transition bg-[#8D7B68] text-white'
          : 'px-3 py-1.5 rounded-lg text-xs font-bold transition text-[#4A3B32]';
      }
    });
    renderCalendar();
  }

  function navigateCalendar(direction) {
    if (currentView === 'year') {
      currentCalendarDate.setFullYear(currentCalendarDate.getFullYear() + direction);
    } else if (currentView === 'month') {
      currentCalendarDate.setDate(1);
      currentCalendarDate.setMonth(currentCalendarDate.getMonth() + direction);
    } else if (currentView === 'week') {
      currentCalendarDate.setDate(currentCalendarDate.getDate() + (direction * 7));
    } else if (currentView === 'day') {
      currentCalendarDate.setDate(currentCalendarDate.getDate() + direction);
    }
    renderCalendar();
  }

  function setTodayCalendar() {
    currentCalendarDate = new Date(clock.now());
    renderCalendar();
  }

  function renderCalendar() {
    const container = document.getElementById('calendar-view-container');
    const titleEl = document.getElementById('calendar-title');
    if (!container || !titleEl) return;
    container.innerHTML = '';

    if (currentView === 'year') {
      renderYearView(titleEl, container);
    } else if (currentView === 'month') {
      renderMonthView(titleEl, container);
    } else if (currentView === 'week') {
      renderWeekView(titleEl, container);
    } else if (currentView === 'day') {
      renderDayTimeGridView(titleEl, container);
    }
  }

  function renderYearView(titleEl, container) {
    const { todos, calendarEvents } = readLocal();
    const year = currentCalendarDate.getFullYear();
    titleEl.textContent = `${year}年`;

    const grid = document.createElement('div');
    grid.className = 'grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4';

    for (let m = 0; m < 12; m++) {
      const monthCard = document.createElement('div');
      monthCard.className = 'bg-[#FDFBF7] p-3 rounded-xl border border-[#E3D5C8] shadow-sm';

      const mTitle = document.createElement('div');
      mTitle.className = 'font-bold text-sm text-[#8D7B68] mb-2 text-center';
      mTitle.textContent = `${m + 1}月`;
      monthCard.appendChild(mTitle);

      const miniGrid = document.createElement('div');
      miniGrid.className = 'grid grid-cols-7 gap-1 text-center text-[10px]';

      ['日', '一', '二', '三', '四', '五', '六'].forEach(d => {
        const dHeader = document.createElement('div');
        dHeader.className = 'text-stone-400 font-semibold';
        dHeader.textContent = d;
        miniGrid.appendChild(dHeader);
      });

      const firstDayIndex = new Date(year, m, 1).getDay();
      const totalDays = new Date(year, m + 1, 0).getDate();

      for (let i = 0; i < firstDayIndex; i++) {
        miniGrid.appendChild(document.createElement('div'));
      }

      for (let d = 1; d <= totalDays; d++) {
        const dayCell = document.createElement('div');
        dayCell.className = 'p-1 rounded text-stone-700';
        dayCell.textContent = d;

        const dateStr = `${year}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        if (todos.some(t => t.date === dateStr) || calendarEvents.some(e => e.date === dateStr)) {
          dayCell.className += ' bg-[#F5EBE6] font-bold text-[#8D7B68] border border-[#E3D5C8]';
        }
        miniGrid.appendChild(dayCell);
      }
      monthCard.appendChild(miniGrid);
      grid.appendChild(monthCard);
    }
    container.appendChild(grid);
  }

  function renderMonthView(titleEl, container) {
    const { todos, calendarEvents } = readLocal();
    const year = currentCalendarDate.getFullYear();
    const month = currentCalendarDate.getMonth();
    titleEl.textContent = `${year}年 ${month + 1}月`;

    const wrapper = document.createElement('div');
    wrapper.innerHTML = `
      <div class="grid grid-cols-7 gap-2 text-center font-bold text-sm text-[#8D7B68] mb-2">
        <div>日</div><div>一</div><div>二</div><div>三</div><div>四</div><div>五</div><div>六</div>
      </div>
    `;
    container.appendChild(wrapper);

    const grid = document.createElement('div');
    grid.id = 'month-grid';
    grid.className = 'grid grid-cols-7 gap-2';
    wrapper.appendChild(grid);
    const firstDayIndex = new Date(year, month, 1).getDay();
    const totalDays = new Date(year, month + 1, 0).getDate();

    for (let i = 0; i < firstDayIndex; i++) {
      const empty = document.createElement('div');
      empty.className = 'h-28 bg-stone-50 rounded-xl border border-transparent';
      grid.appendChild(empty);
    }

    for (let day = 1; day <= totalDays; day++) {
      const cell = document.createElement('div');
      cell.className = 'h-28 bg-[#FDFBF7] rounded-xl border border-[#E3D5C8] p-2 flex flex-col justify-between overflow-hidden shadow-sm';

      const dateString = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

      const dayHeader = document.createElement('div');
      dayHeader.className = 'text-xs font-bold text-[#4A3B32]';
      dayHeader.textContent = day;
      cell.appendChild(dayHeader);

      const itemsContainer = document.createElement('div');
      itemsContainer.className = 'space-y-1 overflow-y-auto max-h-16 text-xs';

      todos.filter(t => t.date === dateString).forEach(t => {
        const badge = document.createElement('div');
        badge.className = `p-1 rounded truncate text-[10px] ${t.completed ? 'bg-stone-200 text-stone-400 line-through' : 'bg-[#F5EBE6] text-[#4A3B32] font-medium border border-[#E3D5C8]'}`;
        badge.textContent = `📝 ${t.text}`;
        itemsContainer.appendChild(badge);
      });

      calendarEvents.filter(e => e.date === dateString).forEach(e => {
        const badge = document.createElement('div');
        badge.className = 'p-1 rounded truncate text-[10px] bg-[#8D7B68] text-white font-medium';
        badge.textContent = `🕒 ${e.time} ${e.title}`;
        itemsContainer.appendChild(badge);
      });

      cell.appendChild(itemsContainer);
      grid.appendChild(cell);
    }
  }

  function renderWeekView(titleEl, container) {
    const { todos, calendarEvents } = readLocal();
    const curr = new Date(currentCalendarDate);
    const startOfWeek = new Date(curr.setDate(curr.getDate() - curr.getDay()));
    const endOfWeek = new Date(startOfWeek);
    endOfWeek.setDate(endOfWeek.getDate() + 6);

    titleEl.textContent = `${startOfWeek.getFullYear()}年 ${startOfWeek.getMonth() + 1}月${startOfWeek.getDate()}日 - ${endOfWeek.getMonth() + 1}月${endOfWeek.getDate()}日`;

    const grid = document.createElement('div');
    grid.className = 'grid grid-cols-1 md:grid-cols-7 gap-3';

    for (let i = 0; i < 7; i++) {
      const d = new Date(startOfWeek);
      d.setDate(d.getDate() + i);
      const dateStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

      const dayCol = document.createElement('div');
      dayCol.className = 'bg-[#FDFBF7] p-3 rounded-xl border border-[#E3D5C8] shadow-sm min-h-[300px] flex flex-col justify-between';

      const header = document.createElement('div');
      header.className = 'border-b border-[#E3D5C8] pb-2 mb-2 text-center';
      header.innerHTML = `<span class="text-xs text-stone-500 block">${['週日', '週一', '週二', '週三', '週四', '週五', '週六'][i]}</span><span class="font-bold text-[#4A3B32] text-sm">${d.getMonth() + 1}/${d.getDate()}</span>`;
      dayCol.appendChild(header);

      const content = document.createElement('div');
      content.className = 'space-y-2 overflow-y-auto flex-grow text-xs';

      todos.filter(t => t.date === dateStr).forEach(t => {
        const b = document.createElement('div');
        b.className = `p-1.5 rounded ${t.completed ? 'bg-stone-200 text-stone-400 line-through' : 'bg-[#F5EBE6] text-[#4A3B32] border border-[#E3D5C8]'}`;
        b.textContent = `📝 ${t.text}`;
        content.appendChild(b);
      });

      calendarEvents.filter(e => e.date === dateStr).forEach(e => {
        const b = document.createElement('div');
        b.className = 'p-1.5 rounded bg-[#8D7B68] text-white font-medium';
        b.textContent = `🕒 ${e.time} ${e.title}`;
        content.appendChild(b);
      });

      dayCol.appendChild(content);
      grid.appendChild(dayCol);
    }
    container.appendChild(grid);
  }

  function renderDayTimeGridView(titleEl, container) {
    const { todos, calendarEvents } = readLocal();
    const year = currentCalendarDate.getFullYear();
    const month = currentCalendarDate.getMonth();
    const day = currentCalendarDate.getDate();

    titleEl.textContent = `${year}年 ${month + 1}月 ${day}日 (${['週日', '週一', '週二', '週三', '週四', '週五', '週六'][currentCalendarDate.getDay()]})`;
    const dateStr = `${year}-${String(month + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

    const todoSection = document.createElement('section');
    todoSection.className = 'space-y-2 mb-4';
    const todoHeading = document.createElement('h3');
    todoHeading.className = 'font-bold text-sm';
    todoHeading.textContent = '當日待辦';
    todoSection.appendChild(todoHeading);

    const matchedTodos = todos.filter(t => t.date === dateStr);
    for (const todo of matchedTodos) {
      const item = document.createElement('p');
      item.className = todo.completed ? 'text-sm line-through text-stone-400' : 'text-sm';
      item.textContent = `${todo.completed ? '✓' : '○'} ${todo.time ? todo.time + ' ' : ''}${todo.text}`;
      todoSection.appendChild(item);
    }
    if (!matchedTodos.length) {
      const empty = document.createElement('p');
      empty.className = 'text-sm text-stone-400';
      empty.textContent = '當日沒有待辦事項。';
      todoSection.appendChild(empty);
    }
    container.appendChild(todoSection);

    const timeGridWrapper = document.createElement('div');
    timeGridWrapper.className = 'bg-[#FDFBF7] rounded-xl border border-[#E3D5C8] shadow-sm overflow-y-auto max-h-[600px] relative';

    let hoursHtml = '';
    for (let hour = 0; hour < 24; hour++) {
      const hourStr = String(hour).padStart(2, '0');
      const timeLabel = `${hourStr}:00`;
      const matchedEvents = calendarEvents.filter(e => e.date === dateStr && e.time.startsWith(hourStr));

      hoursHtml += `
        <div class="flex border-b border-[#E3D5C8] min-h-[60px] group hover:bg-[#F5EBE6]/30 transition cursor-pointer" data-date="${dateStr}" data-time="${timeLabel}">
          <div class="w-20 py-2 pr-3 text-right text-xs text-stone-400 font-mono border-r border-[#E3D5C8]">${timeLabel}</div>
          <div class="flex-grow p-2 relative flex flex-wrap gap-2 items-center">
            ${matchedEvents.map(e => `
              <div class="bg-[#8D7B68] text-white text-xs px-3 py-1.5 rounded-lg shadow-sm flex items-center space-x-2">
                <i class="fa-solid fa-clock text-[10px]"></i>
                <span class="font-bold">${escapeHtml(e.title)}</span>
                <span class="text-[10px] opacity-75">(${e.repeat === 'weekly' || e.repeat === 'daily' ? '舊有重複標記，尚未展開' : '單次'})</span>
              </div>
            `).join('')}
            <span class="text-[10px] text-stone-300 opacity-0 group-hover:opacity-150 transition">+ 點擊此時段新增行程</span>
          </div>
        </div>
      `;
    }

    timeGridWrapper.innerHTML = `
      <div class="p-3 bg-[#F5EBE6] border-b border-[#E3D5C8] text-xs font-bold text-[#4A3B32]">
        💡 提示：點擊任一小時的時間軸空白處，即可快速新增該時段的課程或作業！
      </div>
      ${hoursHtml}
    `;

    container.appendChild(timeGridWrapper);
  }

  function openEventModalWithTime(dateStr, timeStr) {
    document.getElementById('modal-event-date').value = dateStr;
    document.getElementById('modal-event-time').value = timeStr;
    document.getElementById('event-modal').classList.remove('hidden');
  }

  function closeEventModal() {
    document.getElementById('event-modal').classList.add('hidden');
    document.getElementById('event-form').reset();
  }

  function handleEventSubmit(e) {
    e.preventDefault();

    const title = document.getElementById('modal-event-title').value.trim();
    const type = document.getElementById('modal-event-type').value;
    const repeat = document.getElementById('modal-event-repeat').value;
    const date = document.getElementById('modal-event-date').value;
    const time = document.getElementById('modal-event-time').value;

    if (!title || !date || !time) {
      alert('請填寫行程名稱、日期與時間。');
      return;
    }

    if (repeat !== 'once') {
      alert('重複排程尚未支援，請選擇「僅一次」。');
      return;
    }

    if (type === 'task') {
      if (!createTodo({ text: title, date, time })) return;
    } else {
      const { calendarEvents } = readLocal();
      const event = { id: clock.now(), title, type, repeat, date, time };
      if (!saveData({ calendarEvents: [...calendarEvents, event] })) return;
    }

    closeEventModal();
    alert(
      type === 'course'
        ? '本機課程行程已新增。雲端課程請在課程管理建立；排程連動尚未完成。'
        : '本機項目已新增。'
    );
  }

  document.getElementById('calendar-prev').addEventListener('click', () => navigateCalendar(-1));
  document.getElementById('calendar-next').addEventListener('click', () => navigateCalendar(1));
  document.getElementById('calendar-today').addEventListener('click', setTodayCalendar);
  for (const view of ['year', 'month', 'week', 'day']) {
    document.getElementById('view-btn-' + view).addEventListener('click', () => setCalendarView(view));
  }

  const container = document.getElementById('calendar-view-container');
  container.addEventListener('click', event => {
    const slot = event.target.closest('[data-date][data-time]');
    if (slot && container.contains(slot)) openEventModalWithTime(slot.dataset.date, slot.dataset.time);
  });
  document.getElementById('event-form').addEventListener('submit', handleEventSubmit);
  for (const button of document.querySelectorAll('[data-close-event]')) {
    button.addEventListener('click', closeEventModal);
  }

  function clear() {
    closeEventModal();
    container.replaceChildren();
  }

  return { render: renderCalendar, clear };
}
