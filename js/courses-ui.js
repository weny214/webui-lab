// 課程管理模組：表單操作、雲端讀寫協調與 DOM 渲染

function readCourseForm() {
  return {
    id: document.getElementById('course-id')?.value || '',
    name: document.getElementById('course-name')?.value.trim() || '',
    color: document.getElementById('course-color')?.value || '#8D7B68',
    teacher: document.getElementById('course-teacher')?.value.trim() || '',
    classroom: document.getElementById('course-classroom')?.value.trim() || '',
  };
}

function resetCourseForm() {
  document.getElementById('course-form')?.reset();
  const idInput = document.getElementById('course-id');
  const submitBtn = document.getElementById('course-submit');
  const cancelBtn = document.getElementById('course-cancel');
  if (idInput) idInput.value = '';
  if (submitBtn) submitBtn.textContent = '新增課程';
  if (cancelBtn) cancelBtn.hidden = true;
}

function setCourseBusy(busy) {
  courseBusy = busy;
  const submitBtn = document.getElementById('course-submit');
  if (submitBtn) submitBtn.disabled = busy;
}

async function runCourseMutation(work) {
  if (!currentUser || courseBusy) return;
  const epoch = authEpoch;
  setCourseBusy(true);
  try {
    await work(epoch);
  } catch (error) {
    if (epoch === authEpoch && typeof reportCourseError === 'function') {
      reportCourseError(error);
    }
  } finally {
    setCourseBusy(false);
  }
}

async function addCourse(event) {
  event.preventDefault();
  if (!currentUser || courseBusy) return;
  if (!courseReady) {
    reportCourseError(new Error('請先成功載入雲端課程'));
    return;
  }

  const { id, name, color, teacher, classroom } = readCourseForm();
  if (!name) {
    reportCourseError(new Error('課程名稱不能只有空白'));
    return;
  }

  const values = { name, color, teacher, classroom };

  await runCourseMutation(async (epoch) => {
    const row = id
      ? await courseService.update(id, values)
      : await courseService.create(currentUser.id, values);

    if (epoch !== authEpoch) return;

    courses = id
      ? courses.map((c) => (c.id === id ? row : c))
      : [...courses, row];

    resetCourseForm();
    if (typeof updateDashboard === 'function') updateDashboard();
    const statusEl = document.getElementById('course-status');
    if (statusEl) statusEl.textContent = '課程已儲存至雲端。';
  });
}

function editCourse(id) {
  const row = courses.find((c) => c.id === id && !c.deleted_at);
  if (!row || courseBusy) return;

  for (const field of ['id', 'name', 'color', 'teacher', 'classroom']) {
    const el = document.getElementById('course-' + field);
    if (el) el.value = row[field] || '';
  }

  const submitBtn = document.getElementById('course-submit');
  const cancelBtn = document.getElementById('course-cancel');
  const nameInput = document.getElementById('course-name');

  if (submitBtn) submitBtn.textContent = '儲存修改';
  if (cancelBtn) cancelBtn.hidden = false;
  nameInput?.focus();
}

async function deleteCourse(id) {
  if (
    !currentUser ||
    courseBusy ||
    !confirm('將課程標記為已刪除並保留歷史資料。本階段本機行程尚未建立課程關聯，不會自動刪除。確定繼續？')
  ) {
    return;
  }

  await runCourseMutation(async (epoch) => {
    const row = await courseService.update(id, { deleted_at: new Date().toISOString() });
    if (epoch !== authEpoch) return;

    courses = courses.map((c) => (c.id === id ? row : c));
    if (document.getElementById('course-id')?.value === id) {
      resetCourseForm();
    }
    if (typeof updateDashboard === 'function') updateDashboard();
    const statusEl = document.getElementById('course-status');
    if (statusEl) statusEl.textContent = '課程已標記為刪除。';
  });
}

function createCourseCard(course) {
  const card = document.createElement('article');
  card.className = 'border rounded-xl p-4 space-y-2';
  if (course.color) {
    card.style.borderLeft = '6px solid ' + course.color;
  }

  const heading = document.createElement('h3');
  heading.className = 'font-bold';
  heading.textContent = course.name;

  const info = document.createElement('p');
  info.textContent =
    '教師：' + (course.teacher || '未填') + ' · 教室：' + (course.classroom || '未填');

  card.append(heading, info);

  for (const [label, action] of [
    ['編輯', editCourse],
    ['刪除', deleteCourse],
  ]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.className = 'border rounded px-3 py-1 mr-2';
    button.addEventListener('click', () => action(course.id));
    card.append(button);
  }

  return card;
}

function renderCourses() {
  const container = document.getElementById('course-list-container');
  if (!container) return;

  container.replaceChildren();
  const activeCourses = courses.filter((c) => !c.deleted_at);

  for (const course of activeCourses) {
    container.append(createCourseCard(course));
  }

  if (!activeCourses.length) {
    container.textContent = '尚無課程，請新增或重新讀取雲端課程。';
  }
}

Object.assign(globalThis, {
  resetCourseForm,
  addCourse,
  editCourse,
  deleteCourse,
  renderCourses,
});