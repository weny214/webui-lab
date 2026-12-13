export function createDDayService(client) {
  const columns = 'id,title,target_date,course_id';
  const table = () => client.from('d_day_countdowns');
  const ownRow = (query, owner, id) => query.eq('user_id', owner).eq('id', id);

  return {
    async list(owner, signal) {
      const rows = [];
      let cursor;
      while (true) {
        const query = table().select(columns).eq('user_id', owner).order('id').limit(200).abortSignal(signal);
        if (cursor) query.gt('id', cursor);
        const { data, error } = await query;
        if (error) throw error;
        if (!data.length) return rows;
        rows.push(...data);
        cursor = data.at(-1).id;
      }
    },
    async save(owner, id, values) {
      const query = id ? ownRow(table().update(values), owner, id) :
        table().insert({ ...values, user_id: owner });
      const { data, error } = await query.select(columns).single();
      if (error) throw error;
      return data;
    },
    async remove(owner, id) {
      const { error } = await ownRow(table().delete(), owner, id);
      if (error) throw error;
    }
  };
}
