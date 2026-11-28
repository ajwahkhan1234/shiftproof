/**
 * The settlement engine is the part of PayPoint that decides what people get
 * paid, so it is the part that gets tested.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  deriveRates, computeShiftHours, assessLateness, computeSettlement, withAdjustment, round2,
  DEFAULT_SCHEDULE, DEFAULT_PAYROLL, scheduleFor, coreMinutesOf,
} from '../api/_lib/payroll.js';
import {
  periodForDate, shiftPeriod, isWeekendDate, isWorkingDay, eachDate, weekBounds,
  zonedDateString, zonedMinutes, normaliseDates,
} from '../api/_lib/time.js';

const PT = 'America/Los_Angeles';

// ---------------------------------------------------------------------------
// Rates
// ---------------------------------------------------------------------------
test('a $400/mo contract derives the agreed figures', () => {
  const r = deriveRates(400);
  assert.equal(r.guaranteedPerPeriod, 200, 'guaranteed base is contract pay / 2');
  assert.equal(r.weeklyBase, 92.31, 'weekly base is (monthly x 12) / 52');
  assert.equal(r.hourlyRate, 2.7017, 'hourly is weekly base / 34.1667');
});

test('a $450/mo contract derives proportionally', () => {
  const r = deriveRates(450);
  assert.equal(r.guaranteedPerPeriod, 225);
  assert.equal(r.weeklyBase, 103.85);
});

test('zero pay does not produce NaN anywhere', () => {
  const r = deriveRates(0);
  assert.equal(r.guaranteedPerPeriod, 0);
  assert.equal(r.hourlyRate, 0);
});

// ---------------------------------------------------------------------------
// Shift hours
// ---------------------------------------------------------------------------
test('a full 9:30-5:00 day with a 40 minute unpaid break pays 6.83h', () => {
  const h = computeShiftHours(
    '2026-09-10T16:30:00Z', // 09:30 PT
    '2026-09-11T00:00:00Z', // 17:00 PT
    40 * 60
  );
  assert.equal(h.grossHours, 7.5);
  assert.equal(h.paidHours, 6.833);
});

test('a paid break is not deducted', () => {
  const h = computeShiftHours(
    '2026-09-10T16:30:00Z', '2026-09-11T00:00:00Z', 40 * 60,
    { ...DEFAULT_SCHEDULE, breakPaid: true }
  );
  assert.equal(h.paidHours, 7.5);
});

test('an unclosed shift pays nothing until it is closed', () => {
  assert.equal(computeShiftHours('2026-09-10T16:30:00Z', null, 0).paidHours, 0);
});

test('a clock-out before clock-in cannot produce negative hours', () => {
  const h = computeShiftHours('2026-09-11T00:00:00Z', '2026-09-10T16:30:00Z', 0);
  assert.equal(h.paidHours, 0);
});

test('a break longer than the shift cannot produce negative pay', () => {
  const h = computeShiftHours('2026-09-10T16:30:00Z', '2026-09-10T17:30:00Z', 4 * 3600);
  assert.equal(h.paidHours, 0);
});

// ---------------------------------------------------------------------------
// Lateness, judged in Pacific time
// ---------------------------------------------------------------------------
test('09:35 PT is inside the grace period', () => {
  // 2026-09-10 is PDT (UTC-7), so 16:35Z = 09:35 PT
  const late = assessLateness('2026-09-10T16:35:00Z');
  assert.equal(late.isLate, false);
});

test('09:52 PT is 12 minutes late against a 10 minute grace', () => {
  const late = assessLateness('2026-09-10T16:52:00Z');
  assert.equal(late.isLate, true);
  assert.equal(late.lateMinutes, 12);
});

test('lateness follows Pacific time across the DST boundary', () => {
  // In January, PT is UTC-8, so 17:35Z is 09:35 PT — still on time.
  const winter = assessLateness('2027-01-13T17:35:00Z');
  assert.equal(winter.isLate, false, 'PST: 17:35Z is 09:35 local');

  // The same UTC instant in September is 10:35 PDT — an hour late.
  const summer = assessLateness('2026-09-10T17:35:00Z');
  assert.equal(summer.isLate, true, 'PDT: 17:35Z is 10:35 local');
  assert.equal(summer.lateMinutes, 55);
});

// ---------------------------------------------------------------------------
// Pay periods
// ---------------------------------------------------------------------------
test('the 10th falls in the 1st-15th period', () => {
  const p = periodForDate('2026-09-10');
  assert.equal(p.start, '2026-09-01');
  assert.equal(p.end, '2026-09-15');
  assert.equal(p.index, 1);
});

test('the 16th starts the second period, which runs to month end', () => {
  const p = periodForDate('2026-09-20');
  assert.equal(p.start, '2026-09-16');
  assert.equal(p.end, '2026-09-30');
});

test('February respects its real length, including leap years', () => {
  assert.equal(periodForDate('2026-02-20').end, '2026-02-28');
  assert.equal(periodForDate('2028-02-20').end, '2028-02-29');
});

test('stepping back from the first period lands in the previous month', () => {
  const p = shiftPeriod(periodForDate('2026-09-10'), -1);
  assert.equal(p.start, '2026-08-16');
  assert.equal(p.end, '2026-08-31');
});

test('stepping back across a year boundary works', () => {
  const p = shiftPeriod(periodForDate('2027-01-05'), -1);
  assert.equal(p.start, '2026-12-16');
  assert.equal(p.end, '2026-12-31');
});

test('stepping forward returns to where it started', () => {
  const start = periodForDate('2026-09-20');
  const there = shiftPeriod(start, -3);
  const back = shiftPeriod(there, 3);
  assert.equal(back.start, start.start);
  assert.equal(back.end, start.end);
});

// ---------------------------------------------------------------------------
// Calendar helpers
// ---------------------------------------------------------------------------
test('weekends and working days are identified correctly', () => {
  assert.equal(isWeekendDate('2026-09-12'), true, 'Saturday');
  assert.equal(isWeekendDate('2026-09-13'), true, 'Sunday');
  assert.equal(isWeekendDate('2026-09-14'), false, 'Monday');
  assert.equal(isWorkingDay('2026-09-14'), true);
  assert.equal(isWorkingDay('2026-09-12'), false);
});

test('the invoice week runs Monday to Sunday by default', () => {
  const w = weekBounds('2026-09-10'); // a Thursday
  assert.equal(w.start, '2026-09-07', 'Monday');
  assert.equal(w.end, '2026-09-13', 'Sunday');

  // Sunday-start weeks are still available for anyone who wants them.
  const sun = weekBounds('2026-09-10', 0);
  assert.equal(sun.start, '2026-09-06');
  assert.equal(sun.end, '2026-09-12');
});

test('a date range is inclusive at both ends', () => {
  assert.deepEqual(eachDate('2026-09-01', '2026-09-03'),
    ['2026-09-01', '2026-09-02', '2026-09-03']);
});

// ---------------------------------------------------------------------------
// Settlement
// ---------------------------------------------------------------------------
const EMPLOYEE = { id: 'e1', emp_code: 'PP-841', name: 'Test Person', monthly_salary: 400 };
const PERIOD = periodForDate('2026-09-10'); // Sep 1–15, 11 working days

function shift(date, paidHours, extra = {}) {
  return {
    employee_id: 'e1', work_date: date, entry_type: 'shift', shift_type: 'weekday',
    clock_in: `${date}T16:30:00Z`, clock_out: `${date}T23:20:00Z`,
    paid_hours: paidHours, is_late: false, late_minutes: 0, ...extra,
  };
}

test('a perfect period pays exactly the guaranteed base', () => {
  const workingDays = eachDate(PERIOD.start, PERIOD.end).filter((d) => isWorkingDay(d));
  const entries = workingDays.map((d) => shift(d, 6.833));

  const s = computeSettlement({
    employee: EMPLOYEE, period: PERIOD, entries, leaves: [], asOfDate: '2026-09-15',
  });

  assert.equal(s.workingDays, 11);
  assert.equal(s.presentDays, 11);
  assert.equal(s.absentDays, 0);
  assert.equal(s.absenceDeduction, 0);
  assert.equal(s.totalAmount, 200, 'the guarantee is paid in full');
});

test('days before someone starts are neither absent nor paid', () => {
  const workingDays = eachDate(PERIOD.start, PERIOD.end).filter((d) => isWorkingDay(d));
  const start = workingDays[3];
  const entries = workingDays.slice(3).map((d) => shift(d, 6.833));

  const s = computeSettlement({
    employee: { ...EMPLOYEE, start_date: start }, period: PERIOD, entries, leaves: [],
    asOfDate: '2026-09-15',
  });

  assert.equal(s.notStartedDays, 3);
  assert.equal(s.absentDays, 0, 'nobody is absent from a job they had not started');
  assert.equal(s.absenceDeduction, 0);
  assert.equal(s.days.filter((d) => d.status === 'not-started').length, 3);
  assert.equal(s.totalAmount, round2(200 * 8 / 11), 'the guarantee covers the days employed');
});

test('extra weekday hours are never paid as overtime', () => {
  const workingDays = eachDate(PERIOD.start, PERIOD.end).filter((d) => isWorkingDay(d));
  const entries = workingDays.map((d) => shift(d, 11)); // four hours over, every day

  const s = computeSettlement({
    employee: EMPLOYEE, period: PERIOD, entries, leaves: [], asOfDate: '2026-09-15',
  });

  assert.equal(s.totalAmount, 200, 'still exactly the guarantee');
  assert.ok(s.weekdayHours > 100, 'the hours are still recorded');
});

test('an unapproved absence is deducted at the daily rate', () => {
  const workingDays = eachDate(PERIOD.start, PERIOD.end).filter((d) => isWorkingDay(d));
  const entries = workingDays.slice(1).map((d) => shift(d, 6.833)); // missed day one

  const s = computeSettlement({
    employee: EMPLOYEE, period: PERIOD, entries, leaves: [], asOfDate: '2026-09-15',
  });

  assert.equal(s.absentDays, 1);
  assert.equal(s.dailyRate, 18.18, '200 / 11 working days');
  assert.equal(s.absenceDeduction, 18.18);
  assert.equal(s.totalAmount, 181.82);
});

test('approved paid leave protects the guarantee', () => {
  const workingDays = eachDate(PERIOD.start, PERIOD.end).filter((d) => isWorkingDay(d));
  const entries = workingDays.slice(1).map((d) => shift(d, 6.833));
  const leaves = [{
    status: 'approved', is_paid: true, leave_type: 'sick',
    start_date: workingDays[0], end_date: workingDays[0],
  }];

  const s = computeSettlement({
    employee: EMPLOYEE, period: PERIOD, entries, leaves, asOfDate: '2026-09-15',
  });

  assert.equal(s.absentDays, 0);
  assert.equal(s.excusedDays, 1);
  assert.equal(s.totalAmount, 200);
});

test('approved unpaid leave still deducts', () => {
  const workingDays = eachDate(PERIOD.start, PERIOD.end).filter((d) => isWorkingDay(d));
  const entries = workingDays.slice(1).map((d) => shift(d, 6.833));
  const leaves = [{
    status: 'approved', is_paid: false, leave_type: 'personal',
    start_date: workingDays[0], end_date: workingDays[0],
  }];

  const s = computeSettlement({
    employee: EMPLOYEE, period: PERIOD, entries, leaves, asOfDate: '2026-09-15',
  });

  assert.equal(s.absentDays, 1);
  assert.equal(s.totalAmount, 181.82);
});

test('days that have not happened yet are not counted absent', () => {
  // asOfDate is the first day *not* yet judged. On the morning of the 1st,
  // nobody has missed anything — including the 1st, which they are about to
  // work. Judging the day in progress is how a week with nobody missing came
  // to show a deduction.
  const s = computeSettlement({
    employee: EMPLOYEE, period: PERIOD, entries: [], leaves: [],
    asOfDate: '2026-09-01', // the period has barely started
  });

  assert.equal(s.absentDays, 0, 'the day in progress is not an absence');
  assert.equal(s.absenceDeduction, 0);
  assert.equal(s.days.filter((d) => d.status === 'scheduled').length, 11);
});

test('a missed day becomes an absence once the day is over', () => {
  // Same empty week, read the next morning: the 1st has now passed unworked.
  const s = computeSettlement({
    employee: EMPLOYEE, period: PERIOD, entries: [], leaves: [],
    asOfDate: '2026-09-02',
  });

  assert.equal(s.absentDays, 1, 'the 1st has passed and was not worked');
  assert.equal(s.days.filter((d) => d.status === 'scheduled').length, 10);
});

test('approved weekend hours are paid on top of the guarantee', () => {
  const workingDays = eachDate(PERIOD.start, PERIOD.end).filter((d) => isWorkingDay(d));
  const entries = [
    ...workingDays.map((d) => shift(d, 6.833)),
    shift('2026-09-12', 6, {
      shift_type: 'weekend', weekend_status: 'approved',
      weekend_reason: 'Hotfix', weekend_proof: 'PR #412',
    }),
  ];

  const s = computeSettlement({
    employee: EMPLOYEE, period: PERIOD, entries, leaves: [], asOfDate: '2026-09-15',
  });

  assert.equal(s.weekendHours, 6);
  assert.equal(s.weekendAmount, 16.21, '6h at $2.7017');
  assert.equal(s.totalAmount, 216.21);
});

test('unapproved weekend hours are recorded but not paid', () => {
  const workingDays = eachDate(PERIOD.start, PERIOD.end).filter((d) => isWorkingDay(d));
  const entries = [
    ...workingDays.map((d) => shift(d, 6.833)),
    shift('2026-09-12', 6, { shift_type: 'weekend', weekend_status: 'pending' }),
  ];

  const s = computeSettlement({
    employee: EMPLOYEE, period: PERIOD, entries, leaves: [], asOfDate: '2026-09-15',
  });

  assert.equal(s.weekendAmount, 0, 'nothing is paid before approval');
  assert.equal(s.pendingWeekendHours, 6, 'but the operator can see it waiting');
  assert.equal(s.pendingWeekendCount, 1);
  assert.equal(s.totalAmount, 200);
});

test('a rejected weekend shift is never paid', () => {
  const entries = [shift('2026-09-12', 6, {
    shift_type: 'weekend', weekend_status: 'rejected',
  })];
  const s = computeSettlement({
    employee: EMPLOYEE, period: PERIOD, entries, leaves: [], asOfDate: '2026-09-15',
  });
  assert.equal(s.weekendAmount, 0);
  assert.equal(s.pendingWeekendCount, 0);
});

test('approved weekend work from a settled week is carried, not lost', () => {
  // Approval landed after the week it belongs to had been paid and frozen.
  // The hours were worked, so they ride on this invoice instead.
  const s = computeSettlement({
    employee: EMPLOYEE, period: PERIOD, entries: [], leaves: [],
    asOfDate: PERIOD.start,
    carried: [
      { id: 'c1', work_date: '2026-08-29', shift_type: 'weekend', entry_type: 'shift',
        weekend_status: 'approved', clock_out: '2026-08-29T20:00:00Z', paid_hours: 6 },
    ],
  });

  assert.equal(s.carriedWeekendHours, 6);
  assert.equal(s.carriedWeekendAmount,
    Math.round(6 * s.rates.hourlyRate * 100) / 100);
  assert.equal(s.weekendHours, 0, 'it is not counted as this period\'s weekend work');
  assert.equal(s.totalAmount,
    Math.round((200 + s.carriedWeekendAmount) * 100) / 100);
  assert.equal(s.carriedWeekendShifts[0].date, '2026-08-29');
});

test('a carried shift that was never approved is not paid', () => {
  const s = computeSettlement({
    employee: EMPLOYEE, period: PERIOD, entries: [], leaves: [],
    asOfDate: PERIOD.start,
    carried: [
      { id: 'c1', work_date: '2026-08-29', shift_type: 'weekend', entry_type: 'shift',
        weekend_status: 'pending', clock_out: '2026-08-29T20:00:00Z', paid_hours: 6 },
      { id: 'c2', work_date: '2026-08-30', shift_type: 'weekend', entry_type: 'shift',
        weekend_status: 'approved', clock_out: null, paid_hours: 4 },
    ],
  });

  assert.equal(s.carriedWeekendHours, 0, 'pending and still-open shifts pay nothing');
  assert.equal(s.totalAmount, 200);
});

test('a manual adjustment moves the total and nothing else', () => {
  const base = computeSettlement({
    employee: EMPLOYEE, period: PERIOD, entries: [], leaves: [], asOfDate: '2026-09-01',
  });
  const adjusted = withAdjustment(base, 50, 'Eid bonus');

  assert.equal(adjusted.adjustment, 50);
  assert.equal(adjusted.guaranteedAmount, base.guaranteedAmount);
  assert.equal(
    adjusted.totalAmount,
    Math.round((base.guaranteedAmount - base.absenceDeduction + 50) * 100) / 100
  );
});

test('turning absence deduction off pays the full guarantee regardless', () => {
  const s = computeSettlement({
    employee: EMPLOYEE, period: PERIOD, entries: [], leaves: [],
    payroll: { ...DEFAULT_PAYROLL, reduceForAbsence: false },
    asOfDate: '2026-09-16', // the day after the period ends, so all of it is judged
  });
  assert.equal(s.absentDays, 11, 'the absences are still visible');
  assert.equal(s.absenceDeduction, 0, 'they just do not cost anything');
  assert.equal(s.totalAmount, 200);
});

// ---------------------------------------------------------------------------
// Timezone plumbing
// ---------------------------------------------------------------------------
test('the working day is the Pacific day, not the UTC day', () => {
  // 2026-09-11T02:00Z is still 19:00 on the 10th in Pacific time.
  assert.equal(zonedDateString('2026-09-11T02:00:00Z', PT), '2026-09-10');
  assert.equal(zonedMinutes('2026-09-11T02:00:00Z', PT), 19 * 60);
});

// ---------------------------------------------------------------------------
// Driver reality: Postgres DATE columns can arrive as Date objects
// ---------------------------------------------------------------------------
test('the engine handles Date objects where a calendar day was stored', () => {
  // The Neon driver hands back a Date for a DATE column unless told otherwise.
  // The engine must not care which form it gets.
  const entries = [{
    employee_id: 'e1', entry_type: 'shift', shift_type: 'weekend',
    work_date: new Date('2026-09-12T00:00:00Z'),
    clock_in: '2026-09-12T16:30:00Z', clock_out: '2026-09-12T22:30:00Z',
    paid_hours: 6, weekend_status: 'approved',
  }];

  const s = computeSettlement({
    employee: EMPLOYEE, period: PERIOD, entries, leaves: [], asOfDate: '2026-09-15',
  });

  assert.equal(s.weekendHours, 6, 'a Date work_date is still recognised as a weekend');
  assert.equal(s.weekendAmount, 16.21);
});

test('leave with Date bounds still protects the guarantee', () => {
  const workingDays = eachDate(PERIOD.start, PERIOD.end).filter((d) => isWorkingDay(d));
  const entries = workingDays.slice(1).map((d) => shift(d, 6.833));
  const leaves = [{
    status: 'approved', is_paid: true, leave_type: 'sick',
    start_date: new Date(`${workingDays[0]}T00:00:00Z`),
    end_date: new Date(`${workingDays[0]}T00:00:00Z`),
  }];

  const s = computeSettlement({
    employee: EMPLOYEE, period: PERIOD, entries, leaves, asOfDate: '2026-09-15',
  });

  assert.equal(s.absentDays, 0);
  assert.equal(s.totalAmount, 200);
});

// ---------------------------------------------------------------------------
// Contract hours override — a contract written as "8.5 hours a shift"
// ---------------------------------------------------------------------------
test('the contract shift length drives the hourly rate when it is set', () => {
  const r = deriveRates(450, { ...DEFAULT_SCHEDULE, contractDailyHours: 8.5 });
  assert.equal(r.standardWeeklyHours, 42.5, '8.5h x 5 days');
  assert.equal(r.hourlyRate, 2.4434, '$103.85 weekly / 42.5h');
  assert.equal(r.weeklyBase, 103.85);
  assert.equal(r.guaranteedPerPeriod, 225, 'the guarantee is unaffected by hours');
});

test('without the override the work window still drives the rate', () => {
  const r = deriveRates(450);
  assert.equal(r.standardWeeklyHours, 34.1667);
  // Divided from the unrounded weekly base (103.846153...), not the displayed
  // 103.85 — rounding only ever happens at the end.
  assert.equal(r.hourlyRate, 3.0394);
});

// ---------------------------------------------------------------------------
// Shift notes — an approved note excuses a missed clock-in
// ---------------------------------------------------------------------------
test('an approved note stops a missed day being deducted', () => {
  const workingDays = eachDate(PERIOD.start, PERIOD.end).filter((d) => isWorkingDay(d));
  const entries = workingDays.slice(1).map((d) => shift(d, 6.833));
  const notes = [{
    status: 'approved', work_date: workingDays[0],
    note_type: 'missed_clock_in', reason: 'Power outage, worked from phone',
  }];

  const s = computeSettlement({
    employee: EMPLOYEE, period: PERIOD, entries, leaves: [], notes, asOfDate: '2026-09-15',
  });

  assert.equal(s.absentDays, 0);
  assert.equal(s.excusedDays, 1);
  assert.equal(s.absenceDeduction, 0);
  assert.equal(s.totalAmount, 200, 'the guarantee is protected');
});

test('a note still awaiting approval does not protect the day', () => {
  const workingDays = eachDate(PERIOD.start, PERIOD.end).filter((d) => isWorkingDay(d));
  const entries = workingDays.slice(1).map((d) => shift(d, 6.833));
  const notes = [{ status: 'pending', work_date: workingDays[0], note_type: 'missed_clock_in' }];

  const s = computeSettlement({
    employee: EMPLOYEE, period: PERIOD, entries, leaves: [], notes, asOfDate: '2026-09-15',
  });

  assert.equal(s.absentDays, 1, 'unapproved is still an absence');
  assert.equal(s.totalAmount, 181.82);
});

test('a rejected note does not protect the day either', () => {
  const workingDays = eachDate(PERIOD.start, PERIOD.end).filter((d) => isWorkingDay(d));
  const entries = workingDays.slice(1).map((d) => shift(d, 6.833));
  const notes = [{ status: 'rejected', work_date: workingDays[0], note_type: 'other' }];

  const s = computeSettlement({
    employee: EMPLOYEE, period: PERIOD, entries, leaves: [], notes, asOfDate: '2026-09-15',
  });
  assert.equal(s.absentDays, 1);
});

// ---------------------------------------------------------------------------
// The three absence handlings
// ---------------------------------------------------------------------------
function leaveOn(date, handling) {
  return { status: 'approved', handling, leave_type: 'personal',
    start_date: date, end_date: date };
}

test('unpaid absence deducts the day', () => {
  const workingDays = eachDate(PERIOD.start, PERIOD.end).filter((d) => isWorkingDay(d));
  const entries = workingDays.slice(1).map((d) => shift(d, 6.833));

  const s = computeSettlement({
    employee: EMPLOYEE, period: PERIOD, entries,
    leaves: [leaveOn(workingDays[0], 'unpaid')], asOfDate: '2026-09-15',
  });

  assert.equal(s.absentDays, 1);
  assert.equal(s.absenceDeduction, 18.18);
  assert.equal(s.totalAmount, 181.82);
});

test('a makeup shift deducts nothing and is tracked as owed', () => {
  const workingDays = eachDate(PERIOD.start, PERIOD.end).filter((d) => isWorkingDay(d));
  const entries = workingDays.slice(1).map((d) => shift(d, 6.833));

  const s = computeSettlement({
    employee: EMPLOYEE, period: PERIOD, entries,
    leaves: [leaveOn(workingDays[0], 'makeup')], asOfDate: '2026-09-15',
  });

  assert.equal(s.absentDays, 0);
  assert.equal(s.makeupOwedDays, 1, 'the operator can see hours are owed back');
  assert.equal(s.totalAmount, 200);
});

test('approved paid leave credits the standard shift length', () => {
  const workingDays = eachDate(PERIOD.start, PERIOD.end).filter((d) => isWorkingDay(d));
  const entries = workingDays.slice(1).map((d) => shift(d, 6.833));

  const s = computeSettlement({
    employee: EMPLOYEE, period: PERIOD, entries,
    leaves: [leaveOn(workingDays[0], 'paid')], asOfDate: '2026-09-15',
  });

  assert.equal(s.absentDays, 0);
  assert.equal(s.creditedHours, 6.83, 'credited at the configured shift length');
  assert.equal(s.totalAmount, 200);
});

test('paid leave credits 8.5h when the contract says 8.5h', () => {
  const workingDays = eachDate(PERIOD.start, PERIOD.end).filter((d) => isWorkingDay(d));
  const s = computeSettlement({
    employee: EMPLOYEE, period: PERIOD, entries: [],
    leaves: [leaveOn(workingDays[0], 'paid')],
    schedule: { ...DEFAULT_SCHEDULE, contractDailyHours: 8.5 },
    asOfDate: workingDays[0],
  });
  assert.equal(s.creditedHours, 8.5);
});

test('a leave row written before the handling column still behaves', () => {
  const workingDays = eachDate(PERIOD.start, PERIOD.end).filter((d) => isWorkingDay(d));
  const entries = workingDays.slice(1).map((d) => shift(d, 6.833));

  const legacyPaid = computeSettlement({
    employee: EMPLOYEE, period: PERIOD, entries,
    leaves: [{ status: 'approved', is_paid: true, leave_type: 'sick',
      start_date: workingDays[0], end_date: workingDays[0] }],
    asOfDate: '2026-09-15',
  });
  assert.equal(legacyPaid.absentDays, 0, 'is_paid true reads as paid');

  const legacyUnpaid = computeSettlement({
    employee: EMPLOYEE, period: PERIOD, entries,
    leaves: [{ status: 'approved', is_paid: false, leave_type: 'personal',
      start_date: workingDays[0], end_date: workingDays[0] }],
    asOfDate: '2026-09-15',
  });
  assert.equal(legacyUnpaid.absentDays, 1, 'is_paid false reads as unpaid');
});

// ---------------------------------------------------------------------------
// Weekly pay periods
// ---------------------------------------------------------------------------
const WEEKLY = { ...DEFAULT_PAYROLL, periodMode: 'weekly' };
const CONTRACT_85 = { ...DEFAULT_SCHEDULE, contractDailyHours: 8.5 };

test('weekly mode pays the weekly equivalent, not half the month', () => {
  const r = deriveRates(650, CONTRACT_85, WEEKLY);
  assert.equal(r.weeklyBase, 150, '(650 x 12) / 52');
  assert.equal(r.guaranteedPerPeriod, 150, 'a week is worth the weekly base');
  assert.equal(r.hourlyRate, 3.5294, '150 / 42.5');
  assert.equal(r.periodMode, 'weekly');
});

test('the $450 and $650 figures match what was agreed', () => {
  const a = deriveRates(450, CONTRACT_85, WEEKLY);
  assert.equal(a.weeklyBase, 103.85);
  assert.equal(Number(a.hourlyRate.toFixed(2)), 2.44);

  const b = deriveRates(650, CONTRACT_85, WEEKLY);
  assert.equal(b.weeklyBase, 150);
  assert.equal(Number(b.hourlyRate.toFixed(2)), 3.53);
});

test('switching modes changes the period figure but never the hourly rate', () => {
  const weekly = deriveRates(650, CONTRACT_85, WEEKLY);
  const semi = deriveRates(650, CONTRACT_85, { ...DEFAULT_PAYROLL, periodMode: 'semi-monthly' });

  assert.equal(weekly.guaranteedPerPeriod, 150);
  assert.equal(semi.guaranteedPerPeriod, 325);
  assert.equal(weekly.hourlyRate, semi.hourlyRate, 'the rate comes from the week either way');
  assert.equal(weekly.weeklyBase, semi.weeklyBase);
});

test('a weekly period runs Monday to Sunday', () => {
  const p = periodForDate('2026-09-10', 'weekly');   // a Thursday
  assert.equal(p.start, '2026-09-07', 'Monday');
  assert.equal(p.end, '2026-09-13', 'Sunday');
  assert.equal(p.mode, 'weekly');
  assert.equal(p.label, 'Sep 7–13, 2026');
});

test('the week invoiced on Thursday 10 Sep is 31 Aug to 6 Sep', () => {
  const thisWeek = periodForDate('2026-09-10', 'weekly');
  const lastWeek = shiftPeriod(thisWeek, -1, 'weekly');
  assert.equal(lastWeek.start, '2026-08-31');
  assert.equal(lastWeek.end, '2026-09-06');
});

test('a weekly period spanning two months reads correctly', () => {
  const p = periodForDate('2026-09-02', 'weekly');
  assert.equal(p.start, '2026-08-31');
  assert.equal(p.end, '2026-09-06');
  assert.equal(p.label, 'Aug 31 – Sep 6, 2026');
});

test('stepping weekly periods moves exactly seven days', () => {
  const p = periodForDate('2026-09-10', 'weekly');
  assert.equal(shiftPeriod(p, -1).start, '2026-08-31');
  assert.equal(shiftPeriod(p, 1).start, '2026-09-14');
  assert.equal(shiftPeriod(shiftPeriod(p, -3), 3).start, p.start, 'round trips');
});

test('a full weekly period pays exactly the weekly base', () => {
  const period = periodForDate('2026-09-10', 'weekly');
  const workingDays = eachDate(period.start, period.end).filter((d) => isWorkingDay(d));
  const entries = workingDays.map((d) => shift(d, 8.5));

  const s = computeSettlement({
    employee: { ...EMPLOYEE, monthly_salary: 650 },
    period, entries, leaves: [],
    schedule: CONTRACT_85, payroll: WEEKLY, asOfDate: period.end,
  });

  assert.equal(s.workingDays, 5);
  assert.equal(s.presentDays, 5);
  assert.equal(s.totalAmount, 150);
});

test('a missed day in a weekly period costs one fifth of the week', () => {
  const period = periodForDate('2026-09-10', 'weekly');
  const workingDays = eachDate(period.start, period.end).filter((d) => isWorkingDay(d));
  const entries = workingDays.slice(1).map((d) => shift(d, 8.5));

  const s = computeSettlement({
    employee: { ...EMPLOYEE, monthly_salary: 650 },
    period, entries, leaves: [],
    schedule: CONTRACT_85, payroll: WEEKLY, asOfDate: period.end,
  });

  assert.equal(s.absentDays, 1);
  assert.equal(s.dailyRate, 30, '150 / 5 working days');
  assert.equal(s.totalAmount, 120);
});

test('weekend pay is unaffected by the period mode', () => {
  const period = periodForDate('2026-09-10', 'weekly');
  const entries = [shift('2026-09-12', 6, {
    shift_type: 'weekend', weekend_status: 'approved',
  })];

  const s = computeSettlement({
    employee: { ...EMPLOYEE, monthly_salary: 650 },
    period, entries, leaves: [],
    schedule: CONTRACT_85, payroll: WEEKLY, asOfDate: period.end,
  });

  assert.equal(s.weekendHours, 6);
  assert.equal(s.weekendAmount, 21.18, '6h x 3.5294');
});

// ---------------------------------------------------------------------------
// A flat amount per period, overriding the formula
// ---------------------------------------------------------------------------
test('a flat rate is paid instead of the converted monthly figure', () => {
  const byFormula = deriveRates(800, CONTRACT_85, WEEKLY);
  assert.equal(byFormula.guaranteedPerPeriod, 184.62, '(800 x 12) / 52');

  const flat = deriveRates(800, CONTRACT_85, WEEKLY, 200);
  assert.equal(flat.guaranteedPerPeriod, 200, 'the agreed figure, not the conversion');
  assert.equal(flat.isFlat, true);
  assert.equal(flat.flatPeriodPay, 200);
});

test('the hourly rate follows the flat amount, not the salary', () => {
  const flat = deriveRates(800, CONTRACT_85, WEEKLY, 200);
  assert.equal(flat.weeklyBase, 200, 'a flat weekly amount is its own weekly equivalent');
  assert.equal(flat.hourlyRate, 4.7059, '200 / 42.5');

  // Priced off the salary it would be 4.34 — weekend hours would be underpaid
  // relative to what the person is actually on.
  assert.notEqual(flat.hourlyRate, deriveRates(800, CONTRACT_85, WEEKLY).hourlyRate);
});

test('a flat semi-monthly amount converts to a sane weekly equivalent', () => {
  const flat = deriveRates(800, CONTRACT_85,
    { ...DEFAULT_PAYROLL, periodMode: 'semi-monthly' }, 400);
  assert.equal(flat.guaranteedPerPeriod, 400);
  assert.equal(flat.weeklyBase, 184.62, '400 x 24 periods / 52 weeks');
});

test('clearing the flat amount puts the person back on the formula', () => {
  for (const empty of [null, 0, undefined, '']) {
    const r = deriveRates(800, CONTRACT_85, WEEKLY, empty);
    assert.equal(r.isFlat, false, `${JSON.stringify(empty)} means no override`);
    assert.equal(r.guaranteedPerPeriod, 184.62);
  }
});

test('a flat-rate week settles at exactly the flat amount', () => {
  const period = periodForDate('2026-09-10', 'weekly');
  const workingDays = eachDate(period.start, period.end).filter((d) => isWorkingDay(d));
  const employee = { ...EMPLOYEE, monthly_salary: 800, flat_period_pay: 200 };

  const s = computeSettlement({
    employee, period,
    entries: workingDays.map((d) => shift(d, 8.5)),
    leaves: [], schedule: CONTRACT_85, payroll: WEEKLY, asOfDate: period.end,
  });

  assert.equal(s.totalAmount, 200);
  assert.equal(s.rates.isFlat, true);
});

test('absence on a flat rate is deducted from the flat amount', () => {
  const period = periodForDate('2026-09-10', 'weekly');
  const workingDays = eachDate(period.start, period.end).filter((d) => isWorkingDay(d));
  const employee = { ...EMPLOYEE, monthly_salary: 800, flat_period_pay: 200 };

  const s = computeSettlement({
    employee, period,
    entries: workingDays.slice(1).map((d) => shift(d, 8.5)),
    leaves: [], schedule: CONTRACT_85, payroll: WEEKLY, asOfDate: period.end,
  });

  assert.equal(s.dailyRate, 40, '200 / 5 working days');
  assert.equal(s.totalAmount, 160);
});

// ---------------------------------------------------------------------------
// Calendar-day columns must survive the round trip whatever they are called
// ---------------------------------------------------------------------------
test('period_start and period_end normalise like any other calendar day', () => {
  // What the driver hands back for a DATE: local midnight, not UTC midnight.
  const localMidnight = (y, m, d) => new Date(y, m - 1, d);

  const row = normaliseDates({
    work_date: localMidnight(2026, 8, 31),
    period_start: localMidnight(2026, 8, 31),
    period_end: localMidnight(2026, 9, 6),
    start_date: localMidnight(2026, 9, 1),
    sent_at: new Date('2026-09-11T04:30:00Z'),
  });

  assert.equal(row.work_date, '2026-08-31');
  assert.equal(row.period_start, '2026-08-31', 'not the day before');
  assert.equal(row.period_end, '2026-09-06');
  assert.equal(row.start_date, '2026-09-01');
  assert.ok(row.sent_at instanceof Date, 'an _at column is an instant and keeps its time');
});

test('paid_on normalises too, and is not confused with paid_at', () => {
  const row = normaliseDates({
    // Sent on the 11th, Pacific. The driver's Date is local midnight on the
    // 11th; read as UTC it is the 10th, which is the day the employee would be
    // told to look for on their bank statement.
    paid_on: new Date(2026, 8, 11),
    paid_at: new Date('2026-09-11T22:15:13.381Z'),
  });

  assert.equal(row.paid_on, '2026-09-11', 'not the day before');
  assert.ok(row.paid_at instanceof Date, 'the timestamp keeps its time of day');
});

// ---------------------------------------------------------------------------
// Fortnightly pay periods
// ---------------------------------------------------------------------------
const BIWEEKLY = { ...DEFAULT_PAYROLL, periodMode: 'biweekly', periodAnchor: '2026-09-21' };
const fortnight = (d) => periodForDate(d, 'biweekly', 1, '2026-09-21');

test('a fortnight is always fourteen days, Monday to the second Sunday', () => {
  for (const d of ['2026-09-21', '2026-10-04', '2026-10-05', '2026-12-31', '2027-03-01']) {
    const p = fortnight(d);
    assert.equal(eachDate(p.start, p.end).length, 14, d);
    assert.equal(weekBounds(p.start).start, p.start, `${d} starts on a Monday`);
    assert.ok(d >= p.start && d <= p.end, `${d} is inside its own fortnight`);
  }
  assert.deepEqual([fortnight('2026-10-04').start, fortnight('2026-10-04').end],
    ['2026-09-21', '2026-10-04']);
  assert.equal(fortnight('2026-10-05').start, '2026-10-05');
});

test('fortnights step back and forth without gaps or overlaps', () => {
  let p = fortnight('2026-10-10');
  for (let i = 0; i < 30; i += 1) {
    const next = shiftPeriod(p, 1, 'biweekly', 1, '2026-09-21');
    assert.equal(next.start, eachDate(p.end, next.start)[1], 'next starts the day after');
    assert.equal(shiftPeriod(next, -1, 'biweekly', 1, '2026-09-21').start, p.start);
    p = next;
  }
});

test('before the switch, periods are the weeks that were actually paid', () => {
  const p = fortnight('2026-09-16');
  assert.equal(p.mode, 'weekly');
  assert.deepEqual([p.start, p.end], ['2026-09-14', '2026-09-20']);
  const back = shiftPeriod(fortnight('2026-09-25'), -1, 'biweekly', 1, '2026-09-21');
  assert.deepEqual([back.start, back.end, back.mode], ['2026-09-14', '2026-09-20', 'weekly']);
});

test('a fortnight pays two weeks of the weekly base', () => {
  const r = deriveRates(650, CONTRACT_85, BIWEEKLY);
  assert.equal(r.guaranteedPerPeriod, 300, '(650 x 12) / 26');
  assert.equal(r.weeklyBase, 150);
  assert.equal(r.hourlyRate, deriveRates(650, CONTRACT_85, WEEKLY).hourlyRate);
  const flat = deriveRates(800, CONTRACT_85, BIWEEKLY, 400);
  assert.equal(flat.guaranteedPerPeriod, 400);
  assert.equal(flat.weeklyBase, 200, 'a flat fortnight is half that a week');
});

test('a full fortnight settles at the fortnight, a missed day costs a tenth', () => {
  const period = fortnight('2026-10-07');
  const days = eachDate(period.start, period.end).filter((d) => isWorkingDay(d));
  const full = computeSettlement({
    employee: { ...EMPLOYEE, monthly_salary: 650 }, period,
    entries: days.map((d) => shift(d, 8.5)), schedule: CONTRACT_85, payroll: BIWEEKLY,
    asOfDate: period.end,
  });
  assert.equal(full.workingDays, 10);
  assert.equal(full.totalAmount, 300);

  const missed = computeSettlement({
    employee: { ...EMPLOYEE, monthly_salary: 650 }, period,
    entries: days.slice(1).map((d) => shift(d, 8.5)), schedule: CONTRACT_85, payroll: BIWEEKLY,
    asOfDate: period.end,
  });
  assert.equal(missed.dailyRate, 30);
  assert.equal(missed.totalAmount, 270);
});

test('joining mid-fortnight pays only the days from the start date', () => {
  const period = fortnight('2026-10-01');            // Sep 21 – Oct 4
  const s = computeSettlement({
    employee: { ...EMPLOYEE, monthly_salary: 650, start_date: '2026-10-01' }, period,
    entries: ['2026-10-01', '2026-10-02'].map((d) => shift(d, 8.5)),
    schedule: CONTRACT_85, payroll: BIWEEKLY, asOfDate: '2026-10-05',
  });
  assert.equal(s.notStartedDays, 8);
  assert.equal(s.totalAmount, 60, '2 of 10 working days of 300');
});

test('a week from before the switch is still sized as a week', () => {
  const s = computeSettlement({
    employee: { ...EMPLOYEE, monthly_salary: 800, flat_period_pay: 400 },
    period: fortnight('2026-09-16'),
    entries: eachDate('2026-09-14', '2026-09-18').map((d) => shift(d, 8.5)),
    schedule: CONTRACT_85, payroll: BIWEEKLY, asOfDate: '2026-09-21',
  });
  assert.equal(s.totalAmount, 200, 'half the flat fortnight');
});

// ---------------------------------------------------------------------------
// Revoked access: paying up to the last working day
// ---------------------------------------------------------------------------
const WEEKLY_PAY = { ...DEFAULT_PAYROLL, periodMode: 'weekly' };
const WEEK = periodForDate('2026-10-05', 'weekly', 1);       // Oct 5–11
const NEXT = periodForDate('2026-10-12', 'weekly', 1);       // Oct 12–18
const LEAVER = { id: 'l1', monthly_salary: 650, start_date: '2026-10-01' };   // $150/wk, $30/day

function workedOn(dates) {
  return dates.map((d) => ({
    id: d, work_date: d, entry_type: 'shift', shift_type: 'weekday',
    clock_in: `${d}T16:30:00Z`, clock_out: `${d}T23:59:00Z`, paid_hours: 7,
  }));
}
const FULL_WEEK = ['2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09'];

test('a final payment carries the days after its week, paid once', () => {
  const s = computeSettlement({
    employee: { ...LEAVER, last_working_day: '2026-10-13', final_period_start: '2026-10-05' },
    period: WEEK,
    entries: workedOn([...FULL_WEEK, '2026-10-12', '2026-10-13']),
    payroll: WEEKLY_PAY,
    asOfDate: '2026-10-15',
  });
  assert.equal(s.presentDays, 7);
  assert.equal(s.absentDays, 0);
  assert.equal(s.dailyRate, 30, 'the daily rate is still the week\'s own');
  assert.equal(s.guaranteedAmount, 210, 'a full week plus two days');
  assert.equal(s.totalAmount, 210);
  assert.deepEqual(s.finalPay,
    { from: '2026-10-12', through: '2026-10-13', extraDays: 2, extraAmount: 60 });
});

test('the week after a final payment has nothing left to pay', () => {
  const s = computeSettlement({
    employee: { ...LEAVER, last_working_day: '2026-10-13', final_period_start: '2026-10-05' },
    period: NEXT,
    entries: workedOn(['2026-10-12', '2026-10-13']),
    payroll: WEEKLY_PAY,
    asOfDate: '2026-10-20',
  });
  assert.equal(s.totalAmount, 0, 'Mon and Tue were already paid in the final payment');
  assert.equal(s.foldedDays, 2);
  assert.equal(s.leftDays, 3);
  assert.equal(s.absentDays, 0, 'days after leaving are never absences');
  assert.equal(s.weekdayHours, 0);
});

test('without folding, the last week pays only up to the last day', () => {
  const s = computeSettlement({
    employee: { ...LEAVER, last_working_day: '2026-10-13', final_period_start: null },
    period: NEXT,
    entries: workedOn(['2026-10-12', '2026-10-13']),
    payroll: WEEKLY_PAY,
    asOfDate: '2026-10-20',
  });
  assert.equal(s.guaranteedAmount, 60);
  assert.equal(s.leftDays, 3);
  assert.equal(s.absentDays, 0);
  assert.equal(s.finalPay, null);
});

test('a missed day inside the final payment is still deducted', () => {
  const s = computeSettlement({
    employee: { ...LEAVER, last_working_day: '2026-10-13', final_period_start: '2026-10-05' },
    period: WEEK,
    entries: workedOn([...FULL_WEEK, '2026-10-12']),
    payroll: WEEKLY_PAY,
    asOfDate: '2026-10-15',
  });
  assert.equal(s.absentDays, 1);
  assert.equal(s.totalAmount, 180);
});

test('a final payment folded into another week leaves this one alone', () => {
  const s = computeSettlement({
    employee: { ...LEAVER, last_working_day: '2026-10-13', final_period_start: '2026-10-05' },
    period: periodForDate('2026-09-28', 'weekly', 1),
    entries: workedOn(['2026-10-01', '2026-10-02']),
    payroll: WEEKLY_PAY,
    asOfDate: '2026-10-15',
  });
  assert.equal(s.finalPay, null);
  assert.equal(s.foldedDays, 0);
  assert.equal(s.guaranteedAmount, 60, 'only the not-started rule applies');
});

// ---------------------------------------------------------------------------
// Split shift: 09:00–13:00 Pacific fixed, 8h a day in total
// ---------------------------------------------------------------------------

const splitPerson = {
  id: 's1', name: 'Split', monthly_salary: 500, flat_period_pay: 125,
  split_shift: true, core_start: '09:00:00', core_end: '13:00:00', shift_hours: '8.00',
};
// Oct 2026 is PDT (UTC-7).
const pdt = (date, hm) => new Date(`${date}T${hm}:00-07:00`).toISOString();
const splitDay = (date, from, to, extra = {}) => {
  const h = computeShiftHours(pdt(date, from), pdt(date, to), 0);
  return { work_date: date, entry_type: 'shift', shift_type: 'weekday',
    clock_in: pdt(date, from), clock_out: pdt(date, to), paid_hours: h.paidHours, ...extra };
};

test('a split shift lays its core over the org schedule, and nobody else changes', () => {
  const own = scheduleFor(splitPerson, DEFAULT_SCHEDULE);
  assert.equal(own.workStart, '09:00');
  assert.deepEqual(
    { core: own.split.coreHours, flex: own.split.flexHours, total: own.split.shiftHours },
    { core: 4, flex: 4, total: 8 });
  assert.equal(scheduleFor({ split_shift: false }, DEFAULT_SCHEDULE), DEFAULT_SCHEDULE);
});

test('split shift lateness: judged on the core start, never on a flexible session', () => {
  const own = scheduleFor(splitPerson, DEFAULT_SCHEDULE);
  assert.equal(assessLateness(pdt('2026-10-26', '09:05'), own).isLate, false, 'inside grace');
  assert.equal(assessLateness(pdt('2026-10-26', '09:30'), own).lateMinutes, 20);
  // Org start is 09:30, so 09:20 is only late for the split person.
  assert.equal(assessLateness(pdt('2026-10-26', '09:20'), DEFAULT_SCHEDULE).isLate, false);
  assert.equal(assessLateness(pdt('2026-10-26', '15:00'), own).isLate, false, 'after core = flex');
  assert.equal(
    assessLateness(pdt('2026-10-26', '11:00'), own, [pdt('2026-10-26', '08:58')]).isLate,
    false, 'back from a gap after starting on time');
});

test('core minutes count only the part of a shift inside the window', () => {
  const sp = scheduleFor(splitPerson, DEFAULT_SCHEDULE).split;
  assert.equal(coreMinutesOf(splitDay('2026-10-26', '08:00', '12:00'), sp, PT), 180);
  assert.equal(coreMinutesOf(splitDay('2026-10-26', '14:00', '18:00'), sp, PT), 0);
});

test('split shift: flexible hours pool across the week; pay is untouched', () => {
  const period = periodForDate('2026-10-26', 'weekly');
  const payroll = { ...DEFAULT_PAYROLL, periodMode: 'weekly' };
  const entries = [
    // Mon: core + 4h in the evening = 8
    splitDay('2026-10-26', '09:00', '13:00'), splitDay('2026-10-26', '18:00', '22:00'),
    // Tue: core only = 4 (short)
    splitDay('2026-10-27', '09:00', '13:00'),
    // Wed: core + 8h later = 12 (makes Tuesday up)
    splitDay('2026-10-28', '09:00', '13:00'), splitDay('2026-10-28', '14:00', '22:00'),
    // Thu: missed the core, worked 8h in the afternoon
    splitDay('2026-10-29', '14:00', '22:00'),
    // Fri: core + 2h = 6
    splitDay('2026-10-30', '09:00', '13:00'), splitDay('2026-10-30', '15:00', '17:00'),
  ];
  const s = computeSettlement({
    employee: splitPerson, period, entries, schedule: DEFAULT_SCHEDULE, payroll,
    asOfDate: '2026-11-02',
  });
  assert.equal(s.totalAmount, 125, 'the flat week is paid in full');
  assert.equal(s.absentDays, 0);
  assert.equal(s.split.requiredHours, 40);
  assert.equal(s.split.workedHours, 38);
  assert.equal(s.split.shortfallHours, 2);
  assert.equal(s.split.flexWorkedHours, 22);
  assert.deepEqual(s.split.coreMissedDays, ['2026-10-29']);
});

test('split shift: today is not owed yet, but hours already put in count', () => {
  const period = periodForDate('2026-10-26', 'weekly');
  const s = computeSettlement({
    employee: splitPerson, period,
    entries: [splitDay('2026-10-26', '09:00', '13:00'), splitDay('2026-10-27', '09:00', '13:00')],
    schedule: DEFAULT_SCHEDULE, payroll: { ...DEFAULT_PAYROLL, periodMode: 'weekly' },
    asOfDate: '2026-10-27',
  });
  assert.equal(s.split.requiredHours, 8, 'only Monday is owed');
  assert.equal(s.split.workedHours, 8);
  assert.equal(s.split.shortfallHours, 0);
});
