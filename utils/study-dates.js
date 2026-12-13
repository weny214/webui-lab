import { taipeiCalendarDate } from './schedule-dates.js';

export function taipeiStudyRangeForDate(date) {
  const start = new Date(date + 'T00:00:00+08:00');
  const end = new Date(start.getTime() + 86400000);
  return { date, start: start.toISOString(), end: end.toISOString() };
}

export function taipeiStudyDay(instant) {
  const date = taipeiCalendarDate(instant).toISOString().slice(0, 10);
  return taipeiStudyRangeForDate(date);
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
