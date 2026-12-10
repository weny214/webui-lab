import { taipeiCalendarDate } from './schedule-dates.js';

export function taipeiStudyDay(instant) {
  const civilDate = taipeiCalendarDate(instant);
  const date = civilDate.toISOString().slice(0, 10);
  const start = new Date(date + 'T00:00:00+08:00');
  civilDate.setUTCDate(civilDate.getUTCDate() + 1);
  const end = new Date(civilDate.toISOString().slice(0, 10) + 'T00:00:00+08:00');
  return { date, start: start.toISOString(), end: end.toISOString() };
}
