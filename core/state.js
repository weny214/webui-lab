import { getLegacyTodos } from '../services/legacy-todos.js';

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

  function readLatestTodos() {
    const saved = owner && storage.read(owner);
    return Array.isArray(saved?.todos) ? saved.todos : [];
  }

  function clearTodos(snapshots) {
    if (!owner) return 0;
    const saved = storage.read(owner);
    if (!Array.isArray(saved?.todos)) return 0;
    const matched = new Set(getLegacyTodos(saved.todos)
      .filter(item => snapshots.has(item.snapshot)).map(item => item.todo));
    const todos = saved.todos.filter(todo => !matched.has(todo));
    const removed = saved.todos.length - todos.length;
    if (removed) {
      storage.write(owner, { ...saved, todos });
      load(owner);
    }
    return removed;
  }

  return { load, save, read: () => data, readLatestTodos, clearTodos };
}
