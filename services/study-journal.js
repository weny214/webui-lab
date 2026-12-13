export function createStudyJournalService(client) {
  const table = () => client.from('study_journal');
  const entry = (query, owner, date) => query.eq('user_id', owner).eq('entry_date', date);
  return {
    async read(owner, date, signal) {
      const { data, error } = await entry(table().select('content'), owner, date).abortSignal(signal).maybeSingle();
      if (error) throw error;
      return data?.content ?? null;
    },
    async save(owner, date, content) {
      const { error } = await table().upsert(
        { user_id: owner, entry_date: date, content }, { onConflict: 'user_id,entry_date' }
      );
      if (error) throw error;
    },
    async remove(owner, date) {
      const { error } = await entry(table().delete(), owner, date);
      if (error) throw error;
    }
  };
}
