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

  async function sumCompleted(userId, signal, range) {
    let total = 0;
    let lastId;
    while (true) {
      const query = completedSessions('id,focused_seconds').eq('user_id', userId)
        .order('id').limit(200).abortSignal(signal);
      if (range) query.gte('ended_at', range.start).lt('ended_at', range.end);
      if (lastId) query.gt('id', lastId);
      const { data, error } = await query;
      if (error) throw error;
      if (!data.length) return total;
      for (const row of data) total += row.focused_seconds;
      lastId = data.at(-1).id;
    }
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
    dailyTotal: (userId, range, signal) => sumCompleted(userId, signal, range)
  };
}
