import { beforeArchive, matchesRule } from './schedule-dates.js';

export function occurrenceKey(scheduleId, date) {
  return scheduleId + ':' + date;
}

export function createOccurrenceLookup(rules, courses, exceptions) {
  const coursesById = new Map(courses.map(course => [course.id, course]));
  const rulesById = new Map(rules.map(rule => [rule.id, rule]));
  const exceptionsByOrigin = new Map();
  const movesByDate = new Map();

  for (const exception of exceptions) {
    const rule = rulesById.get(exception.schedule_id);
    const course = rule && coursesById.get(rule.course_id);
    if (!course || !matchesRule(rule, exception.original_date)) continue;
    exceptionsByOrigin.set(occurrenceKey(rule.id, exception.original_date), exception);
    if (exception.cancelled || !beforeArchive(course, exception.moved_date, exception.start_time)) continue;

    if (!movesByDate.has(exception.moved_date)) movesByDate.set(exception.moved_date, []);
    movesByDate.get(exception.moved_date).push({
      rule, course, originalDate: exception.original_date, exception, date: exception.moved_date,
      startTime: exception.start_time, endTime: exception.end_time,
      classroom: exception.classroom ?? rule.classroom ?? course.classroom
    });
  }

  return date => {
    const lessons = [...(movesByDate.get(date) || [])];
    const weekday = new Date(date + 'T00:00:00Z').getUTCDay();
    for (const rule of rules) {
      const course = coursesById.get(rule.course_id);
      if (!course || !matchesRule(rule, date, weekday) || !beforeArchive(course, date, rule.start_time)) continue;
      const exception = exceptionsByOrigin.get(occurrenceKey(rule.id, date));
      if (exception && !exception.cancelled) continue;
      lessons.push({
        rule, course, originalDate: date, exception, date, startTime: rule.start_time,
        endTime: rule.end_time, classroom: rule.classroom ?? course.classroom
      });
    }
    return lessons.sort((a, b) => a.startTime.localeCompare(b.startTime));
  };
}
