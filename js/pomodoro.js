// 番茄鐘計時器模組
let timer = null;
let timeLeft = 25 * 60;
let isRunning = false;
let currentMode = 'focus';
let timerRemainingMs = 25 * 60 * 1000;
let timerDeadline = null;
let pendingFocusMinutes = 0;

function updateFocusSaveStatus() {
  document.getElementById('timer-save-status').textContent = pendingFocusMinutes
    ? `${pendingFocusMinutes} 分鐘尚未儲存，請按「重新儲存」。重新整理或登出將遺失這筆進度。`
    : '';
  document.getElementById('timer-save-retry').hidden = !pendingFocusMinutes;
}

function saveFocusProgress() {
  if (!pendingFocusMinutes) return true;
  const saved = saveData({ focusMinutesTotal: focusMinutesTotal + pendingFocusMinutes });
  if (saved) pendingFocusMinutes = 0;
  updateFocusSaveStatus();
  return saved;
}

function timerStartLabel() {
  return currentMode === 'focus' ? '開始專注' : '開始休息';
}

function setTimerMode(mode) {
  currentMode = mode;
  if (mode === 'focus') {
    document.getElementById('mode-focus').className = 'px-4 py-1.5 rounded-full text-xs font-bold bg-[#8D7B68] text-white transition';
    document.getElementById('mode-break').className = 'px-4 py-1.5 rounded-full text-xs font-bold bg-[#F5EBE6] text-[#4A3B32] transition';
  } else {
    document.getElementById('mode-break').className = 'px-4 py-1.5 rounded-full text-xs font-bold bg-[#8D7B68] text-white transition';
    document.getElementById('mode-focus').className = 'px-4 py-1.5 rounded-full text-xs font-bold bg-[#F5EBE6] text-[#4A3B32] transition';
  }
  resetTimer();
}

function updateTimer() {
  if (!isRunning) return;
  timerRemainingMs = Math.max(0, timerDeadline - Date.now());
  timeLeft = Math.ceil(timerRemainingMs / 1000);
  updateTimerDisplay();
  if (timerRemainingMs === 0) {
    clearInterval(timer);
    isRunning = false;
    timerDeadline = null;
    document.getElementById('timer-toggle-btn').textContent = timerStartLabel();
    if (currentMode === 'focus') {
      pendingFocusMinutes += 25;
      if (saveFocusProgress()) alert('太棒了！完成一個 25 分鐘專注，已儲存至學習時間！');
    } else {
      alert('休息時間結束！準備好展開下一段專注了嗎？');
    }
  }
}

function toggleTimer() {
  if (isRunning) {
    updateTimer();
    if (!isRunning) return;
    clearInterval(timer);
    isRunning = false;
    timerDeadline = null;
    document.getElementById('timer-toggle-btn').textContent = currentMode === 'focus' ? '繼續專注' : '繼續休息';
  } else {
    if (timeLeft <= 0) resetTimer();
    isRunning = true;
    timerDeadline = Date.now() + timerRemainingMs;
    document.getElementById('timer-toggle-btn').textContent = '暫停';
    timer = setInterval(updateTimer, 1000);
  }
}

function resetTimer() {
  clearInterval(timer);
  isRunning = false;
  timerDeadline = null;
  document.getElementById('timer-toggle-btn').textContent = timerStartLabel();
  timeLeft = currentMode === 'focus' ? 25 * 60 : 5 * 60;
  timerRemainingMs = timeLeft * 1000;
  updateTimerDisplay();
}

function updateTimerDisplay() {
  const minutes = Math.floor(timeLeft / 60);
  const seconds = timeLeft % 60;
  document.getElementById('timer-display').textContent =
    `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}
Object.assign(globalThis, {
  resetCourseForm,
  addCourse,
  editCourse,
  deleteCourse,
  renderCourses,
});