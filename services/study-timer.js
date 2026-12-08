export const STUDY_HISTORY_PAGE = 20;

export function createStudyTimerService(client) {
  async function rpc(name, params) {
    const { data, error } = await client.rpc(name, params);
    if (error) throw error;
    return data;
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
      const { data, error } = await client.from('study_sessions').select(
        'id,mode,course_name,todo_title,started_at,ended_at,focused_seconds'
      ).not('ended_at', 'is', null).eq('discarded', false).neq('mode', 'break')
        .order('ended_at', { ascending: false }).order('id')
        .range(offset, offset + STUDY_HISTORY_PAGE - 1);
      if (error) throw error;
      return data;
    }
  };
}
