/**
 * Closing a shift somebody forgot to close.
 *
 * An open shift is worth nothing: hours are counted between clock-in and
 * clock-out, so a forgotten clock-out is an unpaid day until a human notices.
 * Where a person has an automatic clock-out time, this closes their shift at
 * exactly that wall-clock time.
 *
 * It is worth being precise about what "at that time" means here. Nothing runs
 * at 5pm — this platform allows one scheduled job a day, and a job that fired
 * late would record a late clock-out. Instead the closing time is *derived*:
 * the shift is closed at the configured time on its own work date, whenever
 * this happens to run. A sweep at 5:01pm and a sweep three days later produce
 * byte-for-byte the same row. That makes the result independent of when anyone
 * looks, which a timer could never promise.
 *
 * So it is called on the paths that read shift state — the clock, the roster,
 * the settlement builder — and once more from the daily cron, for the case
 * where nobody opens the app at all.
 *
 * Weekend shifts are deliberately left alone. Closing one requires proof of
 * what was worked on, and a weekend shift closed without it can never be
 * approved and so would never be paid. Those still need a person.
 */

/**
 * @param {Function} sql        the tagged-template client
 * @param {object}   schedule   the org schedule (timezone, breakPaid)
 * @param {string[]} [employeeIds] restrict the sweep, for single-person paths
 * @returns {Promise<Array>} the rows that were closed
 */
export async function closeDueShifts(sql, schedule, employeeIds = null) {
  const tz = schedule?.timezone || 'America/Los_Angeles';
  const breakPaid = Boolean(schedule?.breakPaid);
  const ids = employeeIds && employeeIds.length ? employeeIds : null;

  // One set-based statement: the bulk paths settle a whole team at once, and a
  // query per person would undo the point of doing that.
  const closed = await sql`
    WITH due AS (
      SELECT t.id,
             t.clock_in,
             t.break_seconds,
             t.break_open_at,
             ((t.work_date + e.auto_clock_out) AT TIME ZONE ${tz}) AS cutoff
        FROM time_entries t
        JOIN employees e ON e.id = t.employee_id
       WHERE t.entry_type = 'shift'
         AND t.shift_type = 'weekday'
         AND t.clock_in IS NOT NULL
         AND t.clock_out IS NULL
         AND e.auto_clock_out IS NOT NULL
         AND e.is_active
         AND (${ids}::uuid[] IS NULL OR t.employee_id = ANY(${ids}::uuid[]))
         -- Already past, and after the shift began: a shift that started after
         -- its own cut-off is not something this was built for, and closing it
         -- backwards would invent a negative day.
         AND ((t.work_date + e.auto_clock_out) AT TIME ZONE ${tz}) <= now()
         AND ((t.work_date + e.auto_clock_out) AT TIME ZONE ${tz}) > t.clock_in
    ),
    calc AS (
      SELECT id, cutoff, clock_in,
             (EXTRACT(EPOCH FROM (cutoff - clock_in)) / 3600)::numeric AS gross,
             (break_seconds + CASE
                WHEN break_open_at IS NOT NULL AND break_open_at < cutoff
                  THEN EXTRACT(EPOCH FROM (cutoff - break_open_at))
                ELSE 0 END)::numeric AS brk
        FROM due
    )
    UPDATE time_entries t SET
      clock_out     = c.cutoff,
      break_open_at = NULL,
      break_seconds = round(c.brk)::int,
      gross_hours   = round(c.gross, 3),
      paid_hours    = round(
                        GREATEST(0, CASE WHEN ${breakPaid}
                                         THEN c.gross
                                         ELSE c.gross - c.brk / 3600 END), 3),
      status_note   = 'Closed automatically at the set time',
      source        = 'auto',
      updated_at    = now()
    FROM calc c
    WHERE t.id = c.id
    RETURNING t.id, t.employee_id, t.work_date, t.clock_out, t.paid_hours`;

  if (closed.length) {
    // A break left running ends at the same instant the shift does.
    await sql`
      UPDATE break_periods b SET
        ended_at = t.clock_out,
        seconds  = GREATEST(0, round(EXTRACT(EPOCH FROM (t.clock_out - b.started_at))))::int
      FROM time_entries t
      WHERE b.entry_id = t.id
        AND b.ended_at IS NULL
        AND t.id = ANY(${closed.map((r) => r.id)}::uuid[])`;
  }

  return closed;
}
