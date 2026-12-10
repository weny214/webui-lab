// Test double for clock-driven UI tests. Timer SQL and account boundaries are tested separately.
function createTimerFixture(now = Date.now) {
  const rows = new Map();
  const read = () => ({
    active: [...rows.values()].find(row => !row.ended_at) || null,
    server_now: new Date(now()).toISOString()
  });
  return {
    async read() { return read(); },
    async history(offset = 0, limit = 20) {
      return [...rows.values()].filter(row => row.ended_at && !row.discarded && row.mode !== 'break')
        .reverse().slice(offset, offset + limit);
    },
    async total() {
      return (await this.history(0, rows.size)).reduce((sum, row) => sum + row.focused_seconds, 0);
    },
    async start({ id, mode, courseId, todoId }) {
      if (!read().active && !rows.has(id)) {
        const at = new Date(now()).toISOString();
        rows.set(id, { id, mode, course_id: courseId, todo_id: todoId, started_at: at,
          running_since: at, ended_at: null, active_ms: 0, revision: 0 });
      }
      return read();
    },
    async change({ id, revision, action }) {
      const row = rows.get(id);
      if (!row || row.ended_at || row.revision !== revision) return read();
      const at = now();
      const running = row.running_since && Date.parse(row.running_since);
      const elapsed = row.active_ms + (running ? at - running : 0);
      const budget = { focus: 1500000, break: 300000, free: Infinity }[row.mode];
      if (elapsed >= budget || action === 'finish' || action === 'discard') {
        const active_ms = Math.min(elapsed, budget);
        Object.assign(row, { ended_at: new Date(at - (elapsed - active_ms)).toISOString(),
          active_ms, running_since: null, discarded: action === 'discard',
          focused_seconds: row.mode === 'break' ? 0 : Math.floor(active_ms / 1000) });
      } else if (action === 'pause') {
        Object.assign(row, { running_since: null, active_ms: elapsed });
      } else if (action === 'resume') {
        row.running_since = new Date(at).toISOString();
      } else return read();
      row.revision++;
      return read();
    }
  };
}

// Wrap the same fixture behind the small SDK surface used in legacy Chromium regression tests.
function timerRpc(fixture) {
  return async (name, params) => {
    if (name === 'studyhub_read_timer') return { data: await fixture.read() };
    if (name === 'studyhub_start_timer') return { data: await fixture.start({
      id: params.p_id, mode: params.p_mode, courseId: params.p_course_id, todoId: params.p_todo_id
    }) };
    if (window.__failTimerWrite) return { error: new Error('test connection failure') };
    return { data: await fixture.change({
      id: params.p_id, revision: params.p_revision, action: params.p_action
    }) };
  };
}

module.exports = { createTimerFixture, timerRpc };
