export function createCourses({ document, courseService, confirm, openSchedule, onChange }) {
  const status = document.getElementById('course-status');
  let courses = [];
  let currentUser = null;
  let authEpoch = 0;
  let courseReady = false;
  let courseBusy = false;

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
      if (epoch === authEpoch) {
        reportCourseError(error);
      }
    } finally {
      if (epoch === authEpoch) setCourseBusy(false);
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
      refreshCourses();
      status.textContent = '課程已儲存至雲端。';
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

  async function archiveCourse(id) {
    if (
      !currentUser ||
      courseBusy ||
      !confirm('確定封存課程？行事曆會保留已開始的課堂，既有作業也會保留。')
    ) {
      return;
    }

    await runCourseMutation(async (epoch) => {
      // PostgreSQL interprets 'now'; the archive trigger preserves any prior timestamp.
      const row = await courseService.update(id, { deleted_at: 'now' });
      if (epoch !== authEpoch) return;

      courses = courses.map((c) => (c.id === id ? row : c));
      if (document.getElementById('course-id')?.value === id) {
        resetCourseForm();
      }
      refreshCourses();
      status.textContent = '課程已封存。';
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
      ['封存課程', archiveCourse],
      ['每週時段', openSchedule],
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

  async function loadCourses({ reload = false } = {}) {
    if (!currentUser || courseBusy) return;
    if (!reload) status.textContent = '正在從雲端讀取課程…';
    await runCourseMutation(async epoch => {
      const rows = await courseService.list();
      if (epoch !== authEpoch) return;
      courses = rows;
      courseReady = true;
      refreshCourses();
      status.textContent = reload ? '已重新讀取雲端課程。' : '課程已從雲端載入。';
    });
  }

  function setUser(user) {
    authEpoch++;
    currentUser = user;
    courses = [];
    courseReady = false;
    setCourseBusy(false);
    resetCourseForm();
    status.textContent = '';
    refreshCourses();
    return loadCourses();
  }

  function refreshCourses() {
    renderCourses();
    onChange();
  }

  function reportCourseError(error) {
    status.textContent = '課程操作失敗：' + (error.message || error) +
      '。請檢查網路、資料表及 RLS 設定，再重試。';
  }

  document.getElementById('course-form').addEventListener('submit', addCourse);
  document.getElementById('course-cancel').addEventListener('click', resetCourseForm);
  document.getElementById('course-reload').addEventListener('click', () => loadCourses({ reload: true }));
  return { setUser, read: () => courses };
}
