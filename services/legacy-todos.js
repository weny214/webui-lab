function sourceId(id) {
  if (Number.isSafeInteger(id) && id >= 0) return 'number:' + id;
  if (typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id)) return 'string:' + id;
  return null;
}

export function getLegacyTodos(todos) {
  const counts = new Map();
  for (const todo of todos) {
    const id = sourceId(todo?.id);
    counts.set(id, (counts.get(id) || 0) + 1);
  }

  return todos.flatMap(todo => {
    const id = sourceId(todo?.id);
    if (!id || counts.get(id) !== 1 || typeof todo.text !== 'string'
        || !todo.text.trim() || todo.text.includes('\0') || typeof todo.completed !== 'boolean') return [];
    const { date, time } = todo;
    if (date != null && date !== '') {
      if (typeof date !== 'string' || !/^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(date)
          || date.startsWith('0000') || !Number.isFinite(Date.parse(date))
          || new Date(date).toISOString().slice(0, 10) !== date) return [];
    }
    if (time != null && time !== '' && (typeof time !== 'string'
        || !/^([01][0-9]|2[0-3]):[0-5][0-9](:[0-5][0-9])?$/.test(time))) return [];

    return [{ sourceId: id, snapshot: JSON.stringify(todo), todo }];
  });
}
