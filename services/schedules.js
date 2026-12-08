export function createScheduleService(client) {
  return {
    async list() {
      const rows = [];
      const pageSize = 500;
      for (let offset = 0; ; offset += pageSize) {
        const { data, error } = await client.from('course_schedules').select('*,course:courses(name,deleted_at)')
          .order('id').range(offset, offset + pageSize - 1);
        if (error) throw error;
        rows.push(...data);
        if (data.length < pageSize) return rows;
      }
    },
    async save(id, userId, courseId, values) {
      const table = client.from('course_schedules');
      const query = id ? table.update(values).eq('id', id)
        : table.insert({ ...values, user_id: userId, course_id: courseId });
      const { data, error } = await query.select().single();
      if (error) throw error;
      return data;
    },
    async remove(id) {
      const { error } = await client.from('course_schedules').delete().eq('id', id).select('id').single();
      if (error) throw error;
    }
  };
}
