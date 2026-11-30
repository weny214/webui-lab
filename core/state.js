export function createLocalState(storage) {
  let owner = null;
  let data = { todos: [], calendarEvents: [], focusMinutesTotal: 0 };

  function load(userId) {
    owner = userId;
    let saved;
    if (owner) {
      try {
        saved = storage.read(owner);
      } catch {
        // Missing or invalid local data starts with empty lists.
      }
    }
    data = {
      todos: Array.isArray(saved?.todos) ? saved.todos : [],
      calendarEvents: Array.isArray(saved?.calendarEvents) ? saved.calendarEvents : [],
      focusMinutesTotal: Number.isFinite(saved?.focusMinutesTotal) ? saved.focusMinutesTotal : 0
    };
  }

  function save(changes) {
    if (!owner) return false;
    const next = { ...data, ...changes };
    try {
      storage.write(owner, next);
    } catch {
      return false;
    }
    data = next;
    return true;
  }

  return { load, save, read: () => data };
}
