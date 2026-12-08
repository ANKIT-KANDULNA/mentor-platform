const env = require('../config/env');

const WEEKDAY_MAP = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const formatterCache = new Map();

const getFormatter = (timeZone) => {
  const tz = timeZone || env.APP_TIMEZONE || 'Asia/Kolkata';
  if (!formatterCache.has(tz)) {
    formatterCache.set(
      tz,
      new Intl.DateTimeFormat('en-US', {
        timeZone: tz,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23',
      })
    );
  }
  return formatterCache.get(tz);
};

/**
 * Extracts calendar and clock components for a Date in the configured timezone.
 */
const getZonedDateParts = (date, timeZone = env.APP_TIMEZONE) => {
  const d = date instanceof Date ? date : new Date(date);
  const parts = getFormatter(timeZone).formatToParts(d);
  const map = {};
  for (const part of parts) {
    if (part.type !== 'literal') {
      map[part.type] = part.value;
    }
  }

  const year = Number.parseInt(map.year, 10);
  const month = Number.parseInt(map.month, 10);
  const day = Number.parseInt(map.day, 10);
  const hour = Number.parseInt(map.hour, 10);
  const minute = Number.parseInt(map.minute, 10);
  const second = Number.parseInt(map.second, 10);
  const weekday = WEEKDAY_MAP[map.weekday];

  return {
    year,
    month,
    day,
    weekday,
    hour,
    minute,
    second,
    minutesOfDay: hour * 60 + minute,
    dateStr: `${map.year}-${map.month}-${map.day}`,
  };
};

/**
 * Converts a calendar date + minutes-from-midnight in `timeZone` to a UTC Date.
 * Uses iterative refinement against Intl.DateTimeFormat so it works accurately for any IANA timezone.
 */
const zonedDateTimeToUtc = (dateStr, minutesOfDay, timeZone = env.APP_TIMEZONE) => {
  const [year, month, day] = dateStr.split('-').map(Number);
  const targetHour = Math.floor(minutesOfDay / 60);
  const targetMinute = minutesOfDay % 60;

  // Initial UTC guess treating wall-clock components as UTC
  let guessMs = Date.UTC(year, month - 1, day, targetHour, targetMinute, 0, 0);

  for (let i = 0; i < 3; i += 1) {
    const actual = getZonedDateParts(new Date(guessMs), timeZone);
    const desiredAsUtc = Date.UTC(year, month - 1, day, targetHour, targetMinute, 0, 0);
    const actualAsUtc = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, 0, 0);
    const diffMs = desiredAsUtc - actualAsUtc;
    if (diffMs === 0) break;
    guessMs += diffMs;
  }

  return new Date(guessMs);
};

/**
 * Returns [startOfDayUtc, endOfDayUtc] for a YYYY-MM-DD calendar date in `timeZone`.
 */
const getZonedDayBoundsUtc = (dateStr, timeZone = env.APP_TIMEZONE) => {
  const startOfDay = zonedDateTimeToUtc(dateStr, 0, timeZone);
  const endOfDay = new Date(zonedDateTimeToUtc(dateStr, 24 * 60, timeZone).getTime() - 1);
  return { startOfDay, endOfDay };
};

module.exports = {
  getZonedDateParts,
  zonedDateTimeToUtc,
  getZonedDayBoundsUtc,
};
