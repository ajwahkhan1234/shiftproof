/**
 * ShiftProof settlement engine.
 *
 * The pay model, in one place:
 *
 *   Guaranteed base   = what one pay period is worth: monthly / 2 for a
 *                       semi-monthly period, (monthly x 12) / 52 for a week,
 *                       and two of those weeks for a fortnight.
 *   Absence deduction = daily_rate x unapproved absent working days, where
 *                       daily_rate = guaranteed / working days in the period.
 *                       Approved paid leave never deducts.
 *   Weekend pay       = approved weekend hours x hourly rate, added on top.
 *   Hourly rate       = (monthly x 12 / 52) / standard weekly hours.
 *
 * Weekday overtime is never paid. Weekend hours are only paid once an admin
 * has approved that shift.
 */

import {
  eachDate, isWorkingDay, isWeekendDate, parseHHMM, zonedMinutes,
  zonedDateString, zonedClock, asDateString, addDays,
} from './time.js';

export const DEFAULT_SCHEDULE = {
  timezone: 'America/Los_Angeles',
  workStart: '09:30',
  workEnd: '17:00',
  workDays: [1, 2, 3, 4, 5],
  // 1 = weeks run Monday to Sunday, 0 = Sunday to Saturday.
  weekStartsOn: 1,
  breakMinutes: 40,
  breakPaid: false,
  lateGraceMinutes: 10,
  noShowAfterMinutes: 240,
  standardDailyHours: 6.8333,
  standardWeeklyHours: 34.1667,
  // When set, this is the divisor used for the hourly rate and the hours
  // credited for paid leave, instead of the figure derived from the work
  // window. Contracts written as "8.5 hours a shift" need this, because a
  // 9:30-5:00 window minus a break does not equal 8.5.
  contractDailyHours: null,
};

export const DEFAULT_PAYROLL = {
  // 'semi-monthly' (1st–15th, 16th–EOM), 'weekly' (the week set by
  // weekStartsOn) or 'biweekly' (two whole weeks, counted from periodAnchor)
  periodMode: 'semi-monthly',
  periodAnchor: null,
  guaranteeDivisor: 2,
  reduceForAbsence: true,
  weekendRateSource: 'derived',
  weekendNeedsApproval: true,
  currency: 'USD',
};

/**
 * A split shift: a fixed core window everyone can rely on, plus the rest of the
 * day's hours worked whenever suits — "9 to 1 Pacific, then four more hours
 * whenever". Set per person (`employees.split_shift`); everyone else keeps the
 * organisation's schedule.
 *
 * Pay does not change. The guarantee, absences and weekend pay work exactly as
 * they do for anybody else; what changes is what counts as late (the core
 * start, not the org's), and that the day's full hours are tracked across the
 * period so a short day can be made up on another one.
 */
export const SPLIT_DEFAULTS = { coreStart: '09:00', coreEnd: '13:00', shiftHours: 8 };

const hhmm = (v) => (v ? String(v).slice(0, 5) : null);

/** The schedule one person works to: the org's, or their split shift laid over it. */
export function scheduleFor(employee, schedule = DEFAULT_SCHEDULE) {
  if (!employee?.split_shift) return schedule;
  const coreStart = hhmm(employee.core_start) || SPLIT_DEFAULTS.coreStart;
  const coreEnd = hhmm(employee.core_end) || SPLIT_DEFAULTS.coreEnd;
  const shiftHours = Number(employee.shift_hours) || SPLIT_DEFAULTS.shiftHours;
  const coreHours = Math.max(0, (parseHHMM(coreEnd) - parseHHMM(coreStart)) / 60);
  return {
    ...schedule,
    workStart: coreStart,
    workEnd: coreEnd,
    split: {
      coreStart,
      coreEnd,
      shiftHours,
      coreHours: round2(coreHours),
      flexHours: round2(Math.max(0, shiftHours - coreHours)),
    },
  };
}

/**
 * Minutes of one shift that fell inside the core window on its own work date,
 * in the schedule timezone. An open shift counts up to `now`.
 */
export function coreMinutesOf(entry, split, timeZone, now = new Date()) {
  if (!entry?.clock_in || !split) return 0;
  const date = asDateString(entry.work_date);
  if (zonedDateString(entry.clock_in, timeZone) !== date) return 0;
  const end = entry.clock_out || now;
  const from = zonedMinutes(entry.clock_in, timeZone);
  const to = zonedDateString(end, timeZone) === date ? zonedMinutes(end, timeZone) : 24 * 60;
  return Math.max(0,
    Math.min(to, parseHHMM(split.coreEnd)) - Math.max(from, parseHHMM(split.coreStart)));
}

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const round3 = (n) => Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
const round4 = (n) => Math.round((Number(n) + Number.EPSILON) * 10000) / 10000;

/**
 * Contract pay -> every derived figure. Nothing else in the app is allowed to
 * re-derive these; they all call this.
 */
export function deriveRates(
  monthlySalary,
  schedule = DEFAULT_SCHEDULE,
  payroll = DEFAULT_PAYROLL,
  flatPeriodPay = null
) {
  const monthly = Number(monthlySalary) || 0;
  const flat = Number(flatPeriodPay) > 0 ? Number(flatPeriodPay) : null;
  const workDays = (schedule.workDays || [1, 2, 3, 4, 5]).length || 5;

  // A contract may state its own shift length ("8.5 hours"), which is not
  // necessarily what the work window minus the break comes to. When it does,
  // that figure drives the hourly rate; otherwise the window does.
  const contractDaily = Number(schedule.contractDailyHours) || 0;
  const dailyHours = contractDaily || Number(schedule.standardDailyHours) || 6.8333;
  const weeklyHours = contractDaily
    ? round4(contractDaily * workDays)
    : (Number(schedule.standardWeeklyHours) || 34.1667);

  const divisor = Number(payroll.guaranteeDivisor) || 2;
  const mode = ['weekly', 'biweekly'].includes(payroll.periodMode)
    ? payroll.periodMode : 'semi-monthly';
  // Weeks in one period, for the two modes that are counted in weeks.
  const weeks = mode === 'weekly' ? 1 : mode === 'biweekly' ? 2 : 0;
  const unit = mode === 'weekly' ? 'week' : mode === 'biweekly' ? 'fortnight' : 'period';

  // What one pay period is worth. A flat amount is exactly that — the figure
  // agreed, not a conversion of the monthly salary. Otherwise a week is the
  // weekly base, a fortnight two of them, and a semi-monthly period is the
  // monthly figure halved.
  const formulaWeeklyBase = (monthly * 12) / 52;
  const guaranteed = flat ?? (weeks ? formulaWeeklyBase * weeks : monthly / divisor);

  // The hourly rate follows whatever is actually paid, so a flat contract does
  // not quietly pay weekend hours at a rate nobody is on. Periods per year:
  // 52 weekly, 26 biweekly, 24 semi-monthly.
  const weeklyBase = flat
    ? (weeks ? flat / weeks : (flat * 24) / 52)
    : formulaWeeklyBase;

  return {
    monthly: round2(monthly),
    weeklyBase: round2(weeklyBase),
    hourlyRate: round4(weeklyBase / weeklyHours),
    guaranteedPerPeriod: round2(guaranteed),
    isFlat: Boolean(flat),
    flatPeriodPay: flat ? round2(flat) : null,
    periodMode: mode,
    periodLabel: unit,
    standardDailyHours: round4(dailyHours),
    standardWeeklyHours: round4(weeklyHours),
    // Shown on the compensation card so the arithmetic is auditable.
    formula: {
      weeklyBase: flat
        ? `flat ${round2(flat)} per ${unit}`
        : '(monthly x 12) / 52',
      hourlyRate: `${flat ? 'weekly equivalent' : 'weekly base'} / ${round2(weeklyHours)} hrs`,
      guaranteed: flat
        ? 'flat rate, agreed per period'
        : (mode === 'weekly' ? '(monthly x 12) / 52'
          : mode === 'biweekly' ? '(monthly x 12) / 26' : `monthly / ${divisor}`),
      dailyTarget: round2(dailyHours),
    },
  };
}

/**
 * Paid hours for one shift.
 * gross = clock_out - clock_in; paid = gross - break (when the break is unpaid).
 */
export function computeShiftHours(clockIn, clockOut, breakSeconds, schedule = DEFAULT_SCHEDULE) {
  if (!clockIn || !clockOut) return { grossHours: 0, paidHours: 0, breakHours: 0 };
  const ms = new Date(clockOut).getTime() - new Date(clockIn).getTime();
  if (!(ms > 0)) return { grossHours: 0, paidHours: 0, breakHours: 0 };
  const grossHours = ms / 3600000;
  const breakHours = Math.max(0, Number(breakSeconds) || 0) / 3600;
  const paidHours = schedule.breakPaid ? grossHours : Math.max(0, grossHours - breakHours);
  return {
    grossHours: round3(grossHours),
    paidHours: round3(paidHours),
    breakHours: round3(breakHours),
  };
}

/**
 * Late assessment for a clock-in, judged against work start in the schedule timezone.
 *
 * On a split shift a person clocks in more than once a day, and only the start
 * of the core window can be late. `earlierClockIns` are that day's previous
 * clock-ins: one already made by the core start means they were on time, and a
 * clock-in after the core has ended is flexible time — a missed core is
 * reported by core coverage instead, not as six hours late.
 */
export function assessLateness(clockInInstant, schedule = DEFAULT_SCHEDULE, earlierClockIns = []) {
  const tz = schedule.timezone;
  const minutes = zonedMinutes(clockInInstant, tz);
  const start = parseHHMM(schedule.workStart);
  const grace = Number(schedule.lateGraceMinutes) || 0;
  if (schedule.split && (minutes >= parseHHMM(schedule.split.coreEnd)
    || earlierClockIns.some((t) => zonedMinutes(t, tz) <= start + grace))) {
    return { isLate: false, lateMinutes: 0, localClock: zonedClock(clockInInstant, tz) };
  }
  const lateBy = minutes - (start + grace);
  return {
    isLate: lateBy > 0,
    lateMinutes: lateBy > 0 ? Math.round(lateBy) : 0,
    localClock: zonedClock(clockInInstant, tz),
  };
}


/** Does an approved leave cover this date? Returns the leave row, or null. */
function leaveCovering(dateString, leaves) {
  return leaves.find(
    (l) => l.status === 'approved' && dateString >= l.start_date && dateString <= l.end_date
  ) || null;
}

/**
 * How a leave affects pay. Exactly three outcomes:
 *   unpaid  — the day is deducted
 *   makeup  — hours are worked on an off day instead, nothing is deducted
 *   paid    — standard hours credited, nothing is deducted
 * `handling` is authoritative; `is_paid` is read only for rows written before
 * the column existed.
 */
function leaveHandling(leave) {
  if (!leave) return null;
  if (leave.handling) return leave.handling;
  return leave.is_paid === false ? 'unpaid' : 'paid';
}

/** An approved note excuses the day, so a missed clock-in costs nothing. */
function noteCovering(dateString, notes) {
  return notes.find(
    (n) => n.status === 'approved' && asDateString(n.work_date) === dateString
  ) || null;
}

/**
 * Build the full settlement breakdown for one employee over one period.
 *
 * @param {object}   employee   employee row (needs monthly_salary)
 * @param {object}   period     { start, end, label }
 * @param {object[]} entries    time_entries rows inside the period
 * @param {object[]} leaves     leave rows overlapping the period
 * @param {string}   asOfDate   'YYYY-MM-DD' — days after this are not judged absent
 */
export function computeSettlement({
  employee,
  period,
  entries = [],
  leaves = [],
  notes = [],
  carried = [],
  schedule = DEFAULT_SCHEDULE,
  payroll = DEFAULT_PAYROLL,
  asOfDate = null,
}) {
  // Normalise once, up front: a driver may hand back Date objects where a
  // calendar day was stored, and these values are used as Map keys below.
  entries = entries.map((e) => ({ ...e, work_date: asDateString(e.work_date) }));
  leaves = leaves.map((l) => ({
    ...l,
    start_date: asDateString(l.start_date),
    end_date: asDateString(l.end_date),
  }));
  notes = notes.map((n) => ({ ...n, work_date: asDateString(n.work_date) }));

  // A period carries its own mode. That matters for the weeks paid before a
  // switch to fortnights, which must still be sized as the weeks they were —
  // and a flat amount agreed per fortnight is half that for one of them.
  const backToWeek = period.mode === 'weekly' && payroll.periodMode === 'biweekly';
  const rates = deriveRates(
    employee.monthly_salary, schedule,
    period.mode ? { ...payroll, periodMode: period.mode } : payroll,
    backToWeek && Number(employee.flat_period_pay) > 0
      ? Number(employee.flat_period_pay) / 2 : employee.flat_period_pay
  );
  // Someone whose access was revoked is paid up to their last working day and
  // no further. When their final payment was set to absorb the days after it,
  // this period runs on to that last day; a later period then has nothing left
  // to pay for the days already settled in it.
  const lastDay = asDateString(employee.last_working_day) || null;
  const foldInto = asDateString(employee.final_period_start) || null;
  const folds = Boolean(lastDay && foldInto === period.start && lastDay > period.end);
  const foldedAway = Boolean(lastDay && foldInto && period.start > foldInto);
  const spanEnd = folds ? lastDay : period.end;
  entries = entries.filter((e) => e.work_date >= period.start && e.work_date <= spanEnd
    && !(foldedAway && e.work_date <= lastDay));

  const days = eachDate(period.start, spanEnd);
  const workingDays = days.filter((d) => isWorkingDay(d, schedule.workDays));
  // The period's own working days set the daily rate, so days carried in from
  // the next period are each worth exactly what they would have been there.
  const periodWorkingDays = folds
    ? eachDate(period.start, period.end).filter((d) => isWorkingDay(d, schedule.workDays))
    : workingDays;
  // A day is judged only once it is over. Marking somebody absent at nine in the
  // morning for a day they are about to work is how a full week with nobody
  // missing showed a deduction; `asOfDate` is the first day *not* yet judged,
  // so passing today leaves today alone and the period's own end judges all of
  // it once it has passed.
  const dayAfterPeriod = addDays(spanEnd, 1);
  const judgeBefore = asOfDate && asOfDate < dayAfterPeriod ? asOfDate : dayAfterPeriod;

  // Days before someone's first day are not theirs to have missed.
  const startDate = asDateString(employee.start_date) || null;

  const dailyRate = periodWorkingDays.length > 0
    ? rates.guaranteedPerPeriod / periodWorkingDays.length
    : 0;

  const entriesByDate = new Map();
  for (const e of entries) {
    if (e.entry_type === 'leave') continue;
    const list = entriesByDate.get(e.work_date) || [];
    list.push(e);
    entriesByDate.set(e.work_date, list);
  }

  // ---- Weekday attendance -------------------------------------------------
  const dayRows = [];
  let absentDays = 0;
  let excusedDays = 0;
  let presentDays = 0;
  let lateDays = 0;
  let weekdayHours = 0;
  let makeupOwedDays = 0;
  let creditedHours = 0;
  let notStartedDays = 0;
  let leftDays = 0;
  let foldedDays = 0;

  for (const date of workingDays) {
    if (lastDay && date > lastDay) {
      leftDays += 1;
      dayRows.push({
        date, status: 'left', hours: 0, late: false, lateMinutes: 0,
        leaveType: null, leaveHandling: null, makeupDate: null,
        noteType: null, noteReason: null, deducted: false,
      });
      continue;
    }
    if (foldedAway) {
      foldedDays += 1;
      dayRows.push({
        date, status: 'paid-in-final', hours: 0, late: false, lateMinutes: 0,
        leaveType: null, leaveHandling: null, makeupDate: null,
        noteType: null, noteReason: null, deducted: false,
      });
      continue;
    }
    if (startDate && date < startDate) {
      notStartedDays += 1;
      dayRows.push({
        date, status: 'not-started', hours: 0, late: false, lateMinutes: 0,
        leaveType: null, leaveHandling: null, makeupDate: null,
        noteType: null, noteReason: null, deducted: false,
      });
      continue;
    }

    const dayEntries = entriesByDate.get(date) || [];
    const worked = dayEntries.filter((e) => e.clock_in);
    const hours = worked.reduce((s, e) => s + Number(e.paid_hours || 0), 0);
    const leave = leaveCovering(date, leaves);
    const handling = leaveHandling(leave);
    const note = noteCovering(date, notes);
    const isFuture = date >= judgeBefore;

    let status;
    if (worked.length > 0) {
      status = 'present';
      presentDays += 1;
      weekdayHours += hours;
      if (worked.some((e) => e.is_late)) lateDays += 1;
    } else if (handling === 'paid') {
      status = 'leave-paid';
      excusedDays += 1;
      creditedHours += rates.standardDailyHours;
    } else if (handling === 'makeup') {
      status = 'leave-makeup';
      excusedDays += 1;
      makeupOwedDays += 1;
    } else if (handling === 'unpaid') {
      status = 'leave-unpaid';
      absentDays += 1;
    } else if (note) {
      // A missed clock-in the admin has accepted. The day costs nothing.
      status = 'note-excused';
      excusedDays += 1;
    } else if (isFuture) {
      status = 'scheduled';
    } else {
      status = 'absent';
      absentDays += 1;
    }

    dayRows.push({
      date,
      status,
      hours: round3(hours),
      late: worked.some((e) => e.is_late),
      lateMinutes: Math.max(0, ...worked.map((e) => Number(e.late_minutes || 0)), 0),
      leaveType: leave ? leave.leave_type : null,
      leaveHandling: handling,
      makeupDate: leave?.makeup_date ? asDateString(leave.makeup_date) : null,
      noteType: note ? note.note_type : null,
      noteReason: note ? note.reason : null,
      deducted: status === 'absent' || status === 'leave-unpaid',
    });
  }

  // ---- Split shift ----------------------------------------------------------
  // The full day's hours are owed across the period, not day by day: a short
  // Tuesday made up on Wednesday is exactly what flexible means. Only days that
  // are over and were worked count toward what is owed; hours already put in
  // today count toward what was done, so working ahead is never held against
  // anyone. Nothing here moves money — it is shown, and an admin decides.
  const own = scheduleFor(employee, schedule);
  let split = null;
  if (own.split) {
    const sp = own.split;
    const coreNeeded = Math.max(0, sp.coreHours * 60 - (Number(schedule.lateGraceMinutes) || 0));
    let owedDays = 0;
    let worked = 0;
    let flex = 0;
    const coreMissed = [];
    for (const row of dayRows) {
      if (row.status !== 'present') continue;
      const dayEntries = (entriesByDate.get(row.date) || []).filter((e) => e.clock_in);
      const coreMin = dayEntries.reduce((s, e) => s + coreMinutesOf(e, sp, schedule.timezone), 0);
      row.coreHours = round2(coreMin / 60);
      row.flexHours = round2(Math.max(0, row.hours - coreMin / 60));
      worked += row.hours;
      flex += row.flexHours;
      if (row.date < judgeBefore) {
        owedDays += 1;
        if (coreMin < coreNeeded) coreMissed.push(row.date);
      }
    }
    const required = owedDays * sp.shiftHours;
    split = {
      ...sp,
      daysCounted: owedDays,
      requiredHours: round2(required),
      workedHours: round2(worked),
      flexWorkedHours: round2(flex),
      shortfallHours: round2(Math.max(0, required - worked)),
      coreMissedDays: coreMissed,
    };
  }

  // ---- Weekend work -------------------------------------------------------
  const weekendEntries = entries.filter(
    (e) => e.entry_type !== 'leave' && isWeekendDate(e.work_date) && e.clock_in
  );
  const approvedWeekend = weekendEntries.filter((e) => e.weekend_status === 'approved');
  const pendingWeekend = weekendEntries.filter(
    (e) => !e.weekend_status || e.weekend_status === 'pending'
  );

  const weekendHours = round2(
    approvedWeekend.reduce((s, e) => s + Number(e.paid_hours || 0), 0)
  );
  const pendingWeekendHours = round2(
    pendingWeekend.reduce((s, e) => s + Number(e.paid_hours || 0), 0)
  );
  const weekendAmount = round2(weekendHours * rates.hourlyRate);

  // ---- Weekend work carried forward ---------------------------------------
  // Weekend hours are paid only once approved, and an approval can land after
  // the week it belongs to has been paid and frozen. Those hours were worked
  // and are owed, so they ride on this invoice rather than vanishing with the
  // week that can no longer be changed.
  const carriedShifts = (carried || []).filter(
    (e) => e.weekend_status === 'approved' && e.clock_out
  );
  const carriedWeekendHours = round2(
    carriedShifts.reduce((s, e) => s + Number(e.paid_hours || 0), 0)
  );
  const carriedWeekendAmount = round2(carriedWeekendHours * rates.hourlyRate);

  // ---- Money --------------------------------------------------------------
  const absenceDeduction = payroll.reduceForAbsence ? round2(absentDays * dailyRate) : 0;
  // Joining part-way through a period earns the guarantee for the days from
  // the start date on, not the whole of it.
  // Likewise the days after somebody's last day, and the days already paid in
  // their final payment; days carried into the final payment are added on.
  const extraDays = workingDays.length - periodWorkingDays.length;
  const dayChange = extraDays - notStartedDays - leftDays - foldedDays;
  const guaranteed = dayChange
    ? Math.max(0, round2(rates.guaranteedPerPeriod + dayChange * dailyRate))
    : rates.guaranteedPerPeriod;
  const subtotal = round2(
    guaranteed - absenceDeduction + weekendAmount + carriedWeekendAmount
  );

  return {
    employeeId: employee.id,
    empCode: employee.emp_code,
    name: employee.name,
    roleTitle: employee.role_title,
    classification: employee.classification,
    period,
    currency: payroll.currency || 'USD',

    rates,
    dailyRate: round2(dailyRate),
    workingDays: workingDays.length,

    presentDays,
    absentDays,
    notStartedDays,
    leftDays,
    foldedDays,
    lastWorkingDay: lastDay,
    // The days after this period that the final payment also covers.
    finalPay: folds ? {
      from: addDays(period.end, 1),
      through: lastDay,
      extraDays,
      extraAmount: round2(extraDays * dailyRate),
    } : null,
    excusedDays,
    lateDays,
    makeupOwedDays,
    creditedHours: round2(creditedHours),
    weekdayHours: round2(weekdayHours),

    weekendHours,
    weekendAmount,
    pendingWeekendHours,
    pendingWeekendCount: pendingWeekend.length,

    carriedWeekendHours,
    carriedWeekendAmount,
    carriedWeekendShifts: carriedShifts.map((e) => ({
      id: e.id,
      date: asDateString(e.work_date),
      hours: Number(e.paid_hours || 0),
      amount: round2(Number(e.paid_hours || 0) * rates.hourlyRate),
      proof: e.weekend_proof,
    })),

    guaranteedAmount: guaranteed,
    absenceDeduction,
    adjustment: 0,
    totalAmount: subtotal,

    days: dayRows,
    split,
    weekendShifts: weekendEntries.map((e) => ({
      id: e.id,
      date: e.work_date,
      hours: Number(e.paid_hours || 0),
      reason: e.weekend_reason,
      proof: e.weekend_proof,
      status: e.weekend_status || 'pending',
      amount: round2(Number(e.paid_hours || 0) * rates.hourlyRate),
    })),
  };
}

/**
 * The words that explain a final payment on an invoice line, or ''. Days carried
 * in from after the period, or days after the last one that are not paid.
 */
export function finalPayNote(s, fmt = (d) => d) {
  if (s?.finalPay) {
    const n = s.finalPay.extraDays;
    return ` · final payment, includes ${fmt(s.finalPay.from)} – ${fmt(s.finalPay.through)}`
      + ` (${n} more working day${n === 1 ? '' : 's'})`;
  }
  if (s?.leftDays) {
    return ` · last working day ${fmt(s.lastWorkingDay)}, ${s.leftDays} later`
      + ` day${s.leftDays === 1 ? '' : 's'} not counted`;
  }
  return '';
}

/** Apply a manual adjustment to a computed settlement, returning a new total. */
export function withAdjustment(settlement, adjustment, note) {
  const adj = Number(adjustment) || 0;
  return {
    ...settlement,
    adjustment: round2(adj),
    adjustmentNote: note || null,
    totalAmount: round2(
      settlement.guaranteedAmount - settlement.absenceDeduction + settlement.weekendAmount + adj
    ),
  };
}

export { round2, round3, round4 };
