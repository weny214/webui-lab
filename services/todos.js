const columns = 'id,title,course_id,due_date,due_time,planned_date,planned_time,estimated_minutes,completed';

function toTodo(row) {
  return {
    id: row.id,
    text: row.title,
    courseId: row.course_id,
    date: row.due_date,
    dueTime: row.due_time?.slice(0, 5),
    plannedDate: row.planned_date,
    time: row.planned_time?.slice(0, 5),
    estimatedMinutes: row.estimated_minutes,
    completed: row.completed,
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
    async list() {
      const { data, error } = await client.from('todos').select(columns)
        .is('deleted_at', null).order('created_at').order('id');
      if (error) throw error;
      return data.map(toTodo);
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
