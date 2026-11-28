/**
 * Schedule-timezone helpers.
 *
 * Every schedule decision in ShiftProof (what "today" is, whether someone is late,
 * whether a day is a weekend) is made in the organisation's US schedule timezone,
 * regardless of where the employee physically is. Instants are stored as UTC
 * timestamptz; only the interpretation is zoned.
 *
 * No dependencies — Intl.DateTimeFormat does the conversion.
 */

const partCache = new Map();

function formatterFor(timeZone) {
  let f = partCache.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    });
    partCache.set(timeZone, f);
  }
  return f;
}

const WEEKDAY_INDEX = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };

/** Break an instant into calendar parts as seen in `timeZone`. */
export function zonedParts(date, timeZone) {
  const parts = formatterFor(timeZone).formatToParts(new Date(date));
  const out = {};
  for (const p of parts) out[p.type] = p.value;
  let hour = Number(out.hour);
  if (hour === 24) hour = 0; // some ICU builds emit 24 for midnight
  return {
    year: Number(out.year),
    month: Number(out.month),
    day: Number(out.day),
    hour,
    minute: Number(out.minute),
    second: Number(out.second),
    weekday: WEEKDAY_INDEX[out.weekday],
    dateString: `${out.year}-${out.month}-${out.day}`,
  };
}

/** 'YYYY-MM-DD' for an instant, as seen in `timeZone`. */
export function zonedDateString(date, timeZone) {
  return zonedParts(date, timeZone).dateString;
}

/** Minutes elapsed since local midnight in `timeZone`. */
export function zonedMinutes(date, timeZone) {
  const p = zonedParts(date, timeZone);
  return p.hour * 60 + p.minute;
}

/** 'HH:MM' clock label for an instant in `timeZone` (24h). */
export function zonedClock(date, timeZone) {
  const p = zonedParts(date, timeZone);
  return `${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
}

/** '09:30' -> 570. */
export function parseHHMM(value) {
  const [h, m] = String(value).split(':').map(Number);
  return h * 60 + (m || 0);
}

/**
 * Coerce anything date-shaped to 'YYYY-MM-DD'.
 *
 * A Postgres DATE is a calendar day with no timezone, but the driver hands it
 * back as a Date built at *local* midnight. On a host east of UTC, reading that
 * back with toISOString() lands on the previous day — which silently moves a
 * Saturday shift onto Friday and into the wrong pay period. Reading the local
 * components is the exact inverse of how the value was constructed, so it
 * recovers the stored day whatever the server's timezone is.
 */
export function asDateString(value) {
  if (typeof value === 'string') return value.slice(0, 10);
  if (value instanceof Date) {
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-`
      + `${String(value.getDate()).padStart(2, '0')}`;
  }
  return String(value ?? '').slice(0, 10);
}

/**
 * Rewrite calendar-day fields on a row to plain 'YYYY-MM-DD' strings.
 * Applied wherever rows leave the API, so the browser never has to know that a
 * calendar day briefly wore a timestamp.
 *
 * Matched by suffix. `_at` columns are deliberately excluded: those are real
 * instants and must keep their time. This list grew after `period_start` and
 * `period_end` were added on a new table and silently missed it, coming back a
 * day early on any host east of UTC.
 */
// Calendar-day columns, by the suffix their names share. Deliberately not '_at':
// those are timestamps, and truncating one to a date would move it.
const DAY_SUFFIXES = ['_date', '_start', '_end', '_on'];

export function normaliseDates(row) {
  if (!row || typeof row !== 'object') return row;
  const out = { ...row };
  for (const key of Object.keys(out)) {
    if (out[key] == null) continue;
    if (DAY_SUFFIXES.some((suffix) => key.endsWith(suffix))) {
      out[key] = asDateString(out[key]);
    }
  }
  return out;
}

export const normaliseDateRows = (rows) => (rows || []).map(normaliseDates);

/**
 * Day of week for a 'YYYY-MM-DD' string, 0 = Sunday.
 * Parsed at UTC noon so no timezone offset can push it to a neighbouring day.
 */
export function weekdayOf(dateString) {
  const [y, m, d] = asDateString(dateString).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay();
}

export function isWeekendDate(dateString) {
  const w = weekdayOf(dateString);
  return w === 0 || w === 6;
}

/** Is this date one of the configured working days (default Mon–Fri)? */
export function isWorkingDay(dateString, workDays = [1, 2, 3, 4, 5]) {
  return workDays.includes(weekdayOf(dateString));
}

export function addDays(dateString, days) {
  const [y, m, d] = dateString.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d, 12));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

/** Inclusive list of 'YYYY-MM-DD' between two dates. */
export function eachDate(startDate, endDate) {
  const out = [];
  let cur = startDate;
  let guard = 0;
  while (cur <= endDate && guard++ < 1000) {
    out.push(cur);
    cur = addDays(cur, 1);
  }
  return out;
}

export function lastDayOfMonth(year, month /* 1-12 */) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

/**
 * The first fortnight. Pay went from weekly to every two weeks here; the week
 * of Sep 21, 2026 had been invoiced but not paid, so it opens the first one.
 */
export const BIWEEKLY_ANCHOR = '2026-09-21';

/** Whole days from one calendar date to another. */
function daysBetween(from, to) {
  return Math.round(
    (Date.parse(`${asDateString(to)}T12:00:00Z`) - Date.parse(`${asDateString(from)}T12:00:00Z`))
      / 86400000);
}

/**
 * The pay period containing `dateString`, in whichever mode is configured.
 *
 *   'semi-monthly'  1st–15th, then the 16th to the end of the month
 *   'weekly'        the week set by weekStartsOn
 *   'biweekly'      two whole weeks, always fourteen days, counted from `anchor`
 *
 * All return the same shape, so nothing downstream needs to know which is in
 * use — only the settlement engine cares, and only to size the guarantee.
 *
 * Before the biweekly anchor, periods are the weeks that were actually paid.
 * Those are settled and frozen; pairing them up after the fact would show a
 * fortnight nobody was ever paid for, next to rows that no longer match it.
 */
export function periodForDate(dateString, mode = 'semi-monthly', weekStartsOn = 1,
  anchor = BIWEEKLY_ANCHOR) {
  const date = asDateString(dateString);

  if (mode === 'biweekly') {
    const first = weekBounds(anchor || BIWEEKLY_ANCHOR, weekStartsOn).start;
    if (date < first) return periodForDate(date, 'weekly', weekStartsOn);
    const { start: week } = weekBounds(date, weekStartsOn);
    const weeksIn = Math.round(daysBetween(first, week) / 7);
    const start = addDays(first, (weeksIn - (weeksIn % 2)) * 7);
    const end = addDays(start, 13);
    return {
      start,
      end,
      index: 1,
      mode: 'biweekly',
      label: weekLabel(start, end),
      key: `${start}-B`,
    };
  }

  if (mode === 'weekly') {
    const { start, end } = weekBounds(date, weekStartsOn);
    return {
      start,
      end,
      index: 1,
      mode: 'weekly',
      label: weekLabel(start, end),
      key: `${start}-W`,
    };
  }

  const [y, m, d] = date.split('-').map(Number);
  const mm = String(m).padStart(2, '0');
  if (d <= 15) {
    return {
      start: `${y}-${mm}-01`,
      end: `${y}-${mm}-15`,
      index: 1,
      mode: 'semi-monthly',
      label: `${monthName(m)} 1–15, ${y}`,
      key: `${y}-${mm}-P1`,
    };
  }
  const last = lastDayOfMonth(y, m);
  return {
    start: `${y}-${mm}-16`,
    end: `${y}-${mm}-${String(last).padStart(2, '0')}`,
    index: 2,
    mode: 'semi-monthly',
    label: `${monthName(m)} 16–${last}, ${y}`,
    key: `${y}-${mm}-P2`,
  };
}

/** 'Sep 6–12, 2026', or 'Aug 30 – Sep 5, 2026' when it straddles a month. */
function weekLabel(start, end) {
  const [sy, sm, sd] = start.split('-').map(Number);
  const [ey, em, ed] = end.split('-').map(Number);
  const shortMonth = (m) => monthName(m).slice(0, 3);
  if (sm === em) return `${shortMonth(sm)} ${sd}–${ed}, ${ey}`;
  return `${shortMonth(sm)} ${sd} – ${shortMonth(em)} ${ed}, ${ey}`;
}

/** Step `offset` periods back (negative) or forward (positive) from a period. */
export function shiftPeriod(period, offset, mode = period.mode || 'semi-monthly',
  weekStartsOn = 1, anchor = BIWEEKLY_ANCHOR) {
  if (mode === 'biweekly') {
    // One step at a time, so a step back across the anchor lands on the last
    // paid week rather than half-way into it.
    let p = period;
    for (let i = 0; i < Math.abs(offset); i += 1) {
      p = periodForDate(offset < 0 ? addDays(p.start, -1) : addDays(p.end, 1),
        'biweekly', weekStartsOn, anchor);
    }
    return p;
  }
  if (mode === 'weekly') {
    return periodForDate(addDays(period.start, offset * 7), 'weekly', weekStartsOn);
  }

  let [y, m] = period.start.split('-').map(Number);
  let index = period.index;
  let steps = Math.abs(offset);
  const dir = Math.sign(offset);
  while (steps-- > 0) {
    if (dir < 0) {
      if (index === 2) index = 1;
      else {
        index = 2;
        m -= 1;
        if (m === 0) { m = 12; y -= 1; }
      }
    } else {
      if (index === 1) index = 2;
      else {
        index = 1;
        m += 1;
        if (m === 13) { m = 1; y += 1; }
      }
    }
  }
  const mm = String(m).padStart(2, '0');
  return periodForDate(index === 1 ? `${y}-${mm}-01` : `${y}-${mm}-16`, 'semi-monthly');
}

/**
 * The week containing `dateString`.
 *
 * `weekStartsOn` is 1 for a Monday–Sunday week (the default, matching a Mon–Fri
 * working week) or 0 for Sunday–Saturday. Getting this wrong shifts every
 * weekly pay period by a day, so it is configured, never assumed.
 */
export function weekBounds(dateString, weekStartsOn = 1) {
  const w = weekdayOf(dateString);
  const offset = (w - weekStartsOn + 7) % 7;
  const start = addDays(asDateString(dateString), -offset);
  return { start, end: addDays(start, 6) };
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

export function monthName(m) {
  return MONTHS[m - 1];
}

/**
 * Human label like 'Wed, Sep 10, 2026'.
 * `weekday: false` drops the day name, `year: false` the year — Intl rejects
 * `false` for those keys, so they are translated into omitted options.
 */
export function prettyDate(dateString, opts = {}) {
  const [y, m, d] = asDateString(dateString).split('-').map(Number);
  const format = { timeZone: 'UTC', month: 'short', day: 'numeric' };
  if (opts.weekday !== false) format.weekday = opts.weekday || 'short';
  if (opts.year !== false) format.year = 'numeric';
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('en-US', format);
}

/** Current 'YYYY-MM-DD' in the schedule timezone. */
export function todayIn(timeZone) {
  return zonedDateString(new Date(), timeZone);
}
