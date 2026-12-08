export function createScheduleExceptionService(client) {
  const table = () => client.from('course_schedule_exceptions');

  function forOccurrence(query, userId, scheduleId, originalDate) {
    return query.eq('user_id', userId).eq('schedule_id', scheduleId).eq('original_date', originalDate);
  }

  return {
    async list(userId, scheduleId) {
      const rows = [];
      const pageSize = 500;
      for (let offset = 0; ; offset += pageSize) {
        const query = table().select('*').eq('user_id', userId);
        if (scheduleId) query.eq('schedule_id', scheduleId);
        const { data, error } = await query.order('schedule_id').order('original_date')
          .range(offset, offset + pageSize - 1);
        if (error) throw error;
        rows.push(...data);
        if (data.length < pageSize) return rows;
      }
    },
    async save(userId, scheduleId, originalDate, values, existing) {
      const query = existing
        ? forOccurrence(table().update(values), userId, scheduleId, originalDate)
        : table().insert({ ...values, user_id: userId, schedule_id: scheduleId, original_date: originalDate });
      const { data, error } = await query.select().single();
      if (error) throw error;
      return data;
    },
    async remove(userId, scheduleId, originalDate) {
      const { error } = await forOccurrence(table().delete(), userId, scheduleId, originalDate)
        .select('schedule_id').single();
      if (error) throw error;
    }
  };
}
