import { taipeiCalendarDate } from '../utils/schedule-dates.js';

export const STUDY_HISTORY_PAGE = 20;

export function createStudyTimerService(client) {
  async function rpc(name, params) {
    const { data, error } = await client.rpc(name, params);
    if (error) throw error;
    return data;
  }

  function completedSessions(columns) {
    return client.from('study_sessions').select(columns)
      .not('ended_at', 'is', null).eq('discarded', false).neq('mode', 'break');
  }

  async function* completedPages(columns, userId, signal, range, overlapsDay = false) {
    let lastId;
    while (true) {
      const query = completedSessions(columns).eq('user_id', userId)
        .order('id').limit(200).abortSignal(signal);
      if (overlapsDay) query.lt('started_at', range.end).gt('ended_at', range.start);
      else if (range) query.gte('ended_at', range.start).lt('ended_at', range.end);
      if (lastId) query.gt('id', lastId);
      const { data, error } = await query;
      if (error) throw error;
      if (!data.length) return;
      yield data;
      lastId = data.at(-1).id;
    }
  }

  async function sumCompleted(userId, signal, range) {
    let total = 0;
    for await (const page of completedPages('id,focused_seconds', userId, signal, range)) {
      for (const row of page) total += row.focused_seconds;
    }
    return total;
  }

  function addDayTotal(totals, row) {
    const date = taipeiCalendarDate(new Date(row.ended_at)).toISOString().slice(0, 10);
    totals.set(date, (totals.get(date) ?? 0) + row.focused_seconds);
  }

  async function dailyTotals(userId, range, signal) {
    const totals = new Map();
    for await (const page of completedPages('id,ended_at,focused_seconds', userId, signal, range)) {
      for (const row of page) addDayTotal(totals, row);
    }
    return totals;
  }

  async function weeklyStatistics(userId, range, signal) {
    const days = new Map();
    const courses = new Map();
    const columns = 'id,ended_at,focused_seconds,course_id,course_name';
    for await (const page of completedPages(columns, userId, signal, range)) {
      for (const row of page) {
        addDayTotal(days, row);
        let course = courses.get(row.course_id);
        if (!course) {
          course = { id: row.course_id, seconds: 0, label: row.course_id ? '未命名科目' : '未分類', latest: -Infinity };
          courses.set(row.course_id, course);
        }
        course.seconds += row.focused_seconds;
        // Course names are saved with sessions, including sessions for archived courses.
        const ended = Date.parse(row.ended_at);
        if (row.course_id && row.course_name?.trim() && ended > course.latest) {
          course.label = row.course_name.trim();
          course.latest = ended;
        }
      }
    }
    return { days, courses: [...courses.values()] };
  }

  return {
    read: () => rpc('studyhub_read_timer'),
    start: ({ id, mode, courseId, todoId }) => rpc('studyhub_start_timer', {
      p_id: id, p_mode: mode, p_course_id: courseId, p_todo_id: todoId
    }),
    change: ({ id, revision, action }) => rpc('studyhub_change_timer', {
      p_id: id, p_revision: revision, p_action: action
    }),
    async history(offset = 0) {
      const { data, error } = await completedSessions(
        'id,mode,course_name,todo_title,started_at,ended_at,focused_seconds'
      ).order('ended_at', { ascending: false }).order('id')
        .range(offset, offset + STUDY_HISTORY_PAGE - 1);
      if (error) throw error;
      return data;
    },
    total: (userId, signal) => sumCompleted(userId, signal),
    dailyTotal: (userId, range, signal) => sumCompleted(userId, signal, range),
    dailyTotals,
    weeklyStatistics,
    async timeline(userId, range, signal) {
      const sessions = [];
      const columns = 'id,mode,course_name,todo_title,started_at,ended_at,focused_seconds';
      for await (const page of completedPages(columns, userId, signal, range, true)) sessions.push(...page);
      return sessions;
    }
  };
}
