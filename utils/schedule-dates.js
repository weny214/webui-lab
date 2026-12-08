const taipeiDateTime = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Taipei', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23'
});

export const weekdays = ['日', '一', '二', '三', '四', '五', '六'];

function taipeiTimestamp(instant) {
  return taipeiDateTime.format(instant);
}

// Calendar arithmetic uses UTC as a container for Taiwan civil dates.
export function taipeiCalendarDate(instant) {
  return new Date(taipeiTimestamp(instant).slice(0, 10) + 'T00:00:00Z');
}

export function occursOn(rule, course, date, weekday) {
  return rule.weekday === weekday && date >= rule.starts_on && date <= rule.ends_on &&
    (!course.deleted_at || date + ' ' + rule.start_time.slice(0, 5) + ':00' <=
      taipeiTimestamp(new Date(course.deleted_at)));
}

export function overlaps(left, right, course) {
  if (left.weekday !== right.weekday || left.start_time.slice(0, 5) >= right.end_time.slice(0, 5) ||
      right.start_time.slice(0, 5) >= left.end_time.slice(0, 5)) return false;
  const start = left.starts_on > right.starts_on ? left.starts_on : right.starts_on;
  const first = new Date(start + 'T00:00:00Z');
  first.setUTCDate(first.getUTCDate() + (left.weekday - first.getUTCDay() + 7) % 7);
  const date = first.toISOString().slice(0, 10);
  return date <= left.ends_on && occursOn(right, course, date, left.weekday);
}
