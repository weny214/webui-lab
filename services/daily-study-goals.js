export function createDailyStudyGoalService(client) {
  const table = () => client.from('daily_study_goals');
  return {
    async read(userId, date, signal) {
      const { data, error } = await table().select('target_minutes')
        .eq('user_id', userId).eq('goal_date', date).abortSignal(signal).maybeSingle();
      if (error) throw error;
      return data?.target_minutes ?? null;
    },
    async save(userId, date, minutes) {
      const { data, error } = await table().upsert({
        user_id: userId, goal_date: date, target_minutes: minutes
      }, { onConflict: 'user_id,goal_date' }).select('target_minutes').single();
      if (error) throw error;
      return data.target_minutes;
    }
  };
}
