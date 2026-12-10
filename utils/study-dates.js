import { taipeiCalendarDate } from './schedule-dates.js';

export function taipeiStudyDay(instant) {
  const civilDate = taipeiCalendarDate(instant);
  const date = civilDate.toISOString().slice(0, 10);
  const start = new Date(date + 'T00:00:00+08:00');
  civilDate.setUTCDate(civilDate.getUTCDate() + 1);
  const end = new Date(civilDate.toISOString().slice(0, 10) + 'T00:00:00+08:00');
  return { date, start: start.toISOString(), end: end.toISOString() };
}

export function taipeiStudyWeek(instant) {
  const cursor = taipeiCalendarDate(instant);
  cursor.setUTCDate(cursor.getUTCDate() - (cursor.getUTCDay() + 6) % 7);
  const dates = Array.from({ length: 7 }, () => {
    const date = cursor.toISOString().slice(0, 10);
    cursor.setUTCDate(cursor.getUTCDate() + 1);
    return date;
  });
  return {
    dates,
    start: new Date(dates[0] + 'T00:00:00+08:00').toISOString(),
    end: new Date(cursor.toISOString().slice(0, 10) + 'T00:00:00+08:00').toISOString()
  };
}
