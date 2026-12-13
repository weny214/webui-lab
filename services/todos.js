const columns = 'id,title,course_id,due_date,due_time,planned_date,planned_time,estimated_minutes,completed,legacy_source_id,deleted_at';

function toTodo(row) {
  return {
    id: row.id,
    text: row.title,
    courseId: row.course_id,
    date: row.due_date,
    dueTime: row.due_time?.replace(/^([0-9]{2}:[0-9]{2}):00$/, '$1'),
    plannedDate: row.planned_date,
    time: row.planned_time?.slice(0, 5),
    plannedTime: row.planned_time?.replace(/^([0-9]{2}:[0-9]{2}):00$/, '$1'),
    estimatedMinutes: row.estimated_minutes,
    completed: row.completed,
    legacySourceId: row.legacy_source_id,
    deletedAt: row.deleted_at,
    cloud: true
  };
}

function toValues({ text, courseId, date, plannedDate, time, estimatedMinutes }) {
  return {
    title: text,
    course_id: courseId || null,
    due_date: date || null,
    planned_date: plannedDate || null,
    planned_time: time || null,
    estimated_minutes: estimatedMinutes || null
  };
}

export function createTodoService(client) {
  async function update(id, values) {
    const { data, error } = await client.from('todos').update(values)
      .eq('id', id).is('deleted_at', null).select(columns).single();
    if (error) throw error;
    return toTodo(data);
  }

  return {
    async list(userId, legacySourceIds = []) {
      const rows = new Map();
      const pageSize = 500;
      for (let start = 0; ; start += pageSize) {
        const { data, error } = await client.from('todos').select(columns)
          .eq('user_id', userId).is('deleted_at', null).order('created_at').order('id')
          .range(start, start + pageSize - 1);
        if (error) throw error;
        for (const row of data) rows.set(row.id, row);
        if (data.length < pageSize) break;
      }
      // Include soft-deleted imports and reconcile sources written while the
      // regular list was being read.
      for (let start = 0; start < legacySourceIds.length; start += 40) {
        const { data: imported, error: lookupError } = await client.from('todos').select(columns)
          .eq('user_id', userId).in('legacy_source_id', legacySourceIds.slice(start, start + 40));
        if (lookupError) throw lookupError;
        for (const row of imported) rows.set(row.id, row);
      }
      return [...rows.values()].map(toTodo);
    },
    async importLegacy({ sourceId, todo }, userId) {
      const { error } = await client.from('todos').upsert({
        user_id: userId,
        legacy_source_id: sourceId,
        title: todo.text,
        due_date: todo.date || null,
        due_time: todo.time || null,
        completed: todo.completed
      }, { onConflict: 'user_id,legacy_source_id', ignoreDuplicates: true });
      if (error) throw error;
    },
    async create(values, userId) {
      const { data, error } = await client.from('todos').insert({ ...toValues(values), user_id: userId })
        .select(columns).single();
      if (error) throw error;
      return toTodo(data);
    },
    edit: (id, values) => update(id, toValues(values)),
    complete: (id, completed) => update(id, { completed }),
    remove: id => update(id, { deleted_at: new Date().toISOString() })
  };
}
