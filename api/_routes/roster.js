/**
 * The daily roster — every employee's live status for one day, on one screen.
 *
 * Deliberately carries no pay information, so it is safe for employees to see
 * each other on it. Times are returned as minutes-since-midnight in the
 * schedule timezone, which is what the timeline bars are drawn from.
 */
import { db, loadSettings } from '../_lib/db.js';
import { closeDueShifts } from '../_lib/autoclose.js';
import { ok, query, methodNotAllowed, requireUser } from '../_lib/http.js';
import { scheduleFor, coreMinutesOf } from '../_lib/payroll.js';
import {
  todayIn, isWeekendDate, isWorkingDay, parseHHMM, zonedMinutes, zonedClock,
} from '../_lib/time.js';

export async function roster(req, res) {
  if (methodNotAllowed(req, res, ['GET'])) return;
  const user = await requireUser(req, res);
  if (!user) return;

  const sql = db();
  const { schedule } = await loadSettings();
  await closeDueShifts(sql, schedule);
  const tz = schedule.timezone;
  const today = todayIn(tz);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(query(req).date || '') ? query(req).date : today;

  // Who belongs on the roster: everyone who actually clocks shifts. An operator
  // who only administers the system has no PIN, so they do not appear here as a
  // no-show every single day.
  const employees = await sql`
    SELECT id, emp_code, name, role, role_title, classification, avatar_color,
           city_location, break_minutes, split_shift, core_start, core_end, shift_hours,
           (SELECT extract(epoch from a.updated_at)::bigint
              FROM employee_avatars a WHERE a.employee_id = employees.id) AS avatar_version
      FROM employees
     WHERE is_active = TRUE AND is_activated = TRUE
       AND (role = 'employee' OR pin_hash IS NOT NULL)
     ORDER BY name`;

  const entries = await sql`
    SELECT * FROM time_entries
     WHERE work_date = ${date} AND entry_type = 'shift'
     ORDER BY clock_in`;

  const leaves = await sql`
    SELECT employee_id, leave_type, is_paid FROM leaves
     WHERE status = 'approved' AND ${date} BETWEEN start_date AND end_date`;

  const byEmployee = new Map();
  for (const e of entries) {
    const list = byEmployee.get(e.employee_id) || [];
    list.push(e);
    byEmployee.set(e.employee_id, list);
  }
  const leaveBy = new Map(leaves.map((l) => [l.employee_id, l]));

  const orgStartMin = parseHHMM(schedule.workStart);
  const endMin = parseHHMM(schedule.workEnd);
  const grace = Number(schedule.lateGraceMinutes) || 0;
  const noShowAfter = Number(schedule.noShowAfterMinutes) || 240;

  const isToday = date === today;
  const isFuture = date > today;
  const nowMin = zonedMinutes(new Date(), tz);
  const weekend = isWeekendDate(date);
  const working = isWorkingDay(date, schedule.workDays);

  const rows = employees.map((emp) => {
    const list = byEmployee.get(emp.id) || [];
    const open = list.find((e) => e.clock_in && !e.clock_out);
    const done = list.filter((e) => e.clock_out);
    const leave = leaveBy.get(emp.id);

    // paid_hours is only written at clock-out, so an open shift would read as
    // zero all day. Add what the running shift has earned so far, minus any
    // break, so the Hours column ticks up while someone is actually working.
    let hours = list.reduce((s, e) => s + Number(e.paid_hours || 0), 0);
    if (open) {
      const elapsed = (Date.now() - new Date(open.clock_in).getTime()) / 3600000;
      let breakHours = (open.break_seconds || 0) / 3600;
      if (open.break_open_at) {
        breakHours += (Date.now() - new Date(open.break_open_at).getTime()) / 3600000;
      }
      hours += Math.max(0, elapsed - (schedule.breakPaid ? 0 : breakHours));
    }

    const anyLate = list.some((e) => e.is_late);
    const lateMinutes = Math.max(0, ...list.map((e) => Number(e.late_minutes || 0)), 0);

    // A split shift is judged against its own core start, not the org's.
    const own = scheduleFor(emp, schedule);
    const startMin = parseHHMM(own.workStart);
    // Core cover so far: on a split shift the hours outside it are flexible.
    const coreHours = own.split ? Math.round(list.reduce(
      (s, e) => s + coreMinutesOf(e, own.split, tz), 0) / 60 * 100) / 100 : null;

    let status;
    if (open && open.break_open_at) status = 'on_break';
    else if (open) status = 'clocked_in';
    else if (done.length) status = 'completed';
    else if (leave) status = 'leave';
    else if (!working && !weekend) status = 'off';
    else if (weekend) status = 'weekend_off';
    else if (isFuture) status = 'scheduled';
    else if (isToday && nowMin < startMin + grace) status = 'scheduled';
    else if (isToday && nowMin < startMin + noShowAfter) status = 'late';
    else status = 'no_show';

    // Timeline segments, in minutes from midnight in the schedule timezone.
    const segments = list
      .filter((e) => e.clock_in)
      .map((e) => ({
        start: zonedMinutes(e.clock_in, tz),
        end: e.clock_out ? zonedMinutes(e.clock_out, tz) : (isToday ? nowMin : startMin),
        open: !e.clock_out,
        onBreak: Boolean(e.break_open_at),
        shiftType: e.shift_type,
        clockInLabel: zonedClock(e.clock_in, tz),
        clockOutLabel: e.clock_out ? zonedClock(e.clock_out, tz) : null,
        breakMinutes: Math.round((e.break_seconds || 0) / 60),
        weekendStatus: e.weekend_status,
        weekendReason: e.weekend_reason,
      }));

    return {
      employeeId: emp.id,
      empCode: emp.emp_code,
      name: emp.name,
      roleTitle: emp.role_title,
      classification: emp.classification,
      avatarColor: emp.avatar_color,
      avatarVersion: emp.avatar_version || null,
      cityLocation: emp.city_location,
      status,
      isLate: anyLate,
      lateMinutes,
      split: own.split ? { ...own.split, coreWorkedHours: coreHours } : null,
      hours: Math.round(hours * 100) / 100,
      breakMinutes: Math.round(
        list.reduce((s, e) => s + Number(e.break_seconds || 0), 0) / 60
      ),
      breakAllowance: emp.break_minutes || schedule.breakMinutes,
      leaveType: leave ? leave.leave_type : null,
      segments,
      entryId: open?.id || done[0]?.id || null,
    };
  });

  const counts = rows.reduce((acc, r) => {
    acc[r.status] = (acc[r.status] || 0) + 1;
    return acc;
  }, {});

  return ok(res, {
    date,
    isToday,
    weekend,
    working,
    nowMinutes: isToday ? nowMin : null,
    nowLabel: zonedClock(new Date(), tz),
    timezone: tz,
    window: { start: orgStartMin, end: endMin, startLabel: schedule.workStart, endLabel: schedule.workEnd },
    counts,
    rows,
  });
}
