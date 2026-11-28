/**
 * Letting someone go.
 *
 * Revoking access is immediate: the account is switched off, so the next
 * request they make — sign-in, PIN, anything — is refused. Nothing they are
 * owed is touched, and their record is NEVER deleted: shifts, bank details,
 * documents and payouts stay on file for good, under "Former team".
 *
 * Leaving usually leaves more than one week unpaid (wires lag a fortnight),
 * so the final payment can take all of them at once: it is booked in the
 * earliest unpaid week and runs on to the last working day, and they are paid
 * once. A week that has already been paid cannot take more days — the money
 * for it has gone — so folding stops there.
 */
import { asDateString, periodForDate, shiftPeriod } from './time.js';

/** How many weeks back a final payment may reach. */
const MAX_BACK = 4;

/** The period settings in force, as periodForDate expects them. */
export function periodArgs(settings) {
  return [
    settings.payroll.periodMode,
    settings.schedule.weekStartsOn ?? 1,
    settings.payroll.periodAnchor || undefined,
  ];
}

/**
 * Which payout the final payment can be made in.
 *
 * `statusOf(start)` gives the status of this person's settlement for the
 * period starting then ('draft' | 'approved' | 'paid' | null if none).
 *
 * Always the period the last day falls in. Then, walking back, each earlier
 * period not yet paid: choosing one pays it and everything after it, up to the
 * last day, as a single payment. The walk stops at the first paid period, and
 * at the start date.
 */
export function finalPayOptions(lastDay, settings, statusOf = () => null, startDate = null) {
  const args = periodArgs(settings);
  const own = periodForDate(lastDay, ...args);
  const options = [{
    start: own.start, end: own.end, label: own.label,
    folds: false, through: lastDay, status: statusOf(own.start), periods: 1,
  }];

  let blockedBy = null;
  let p = own;
  for (let i = 0; i < MAX_BACK; i += 1) {
    p = shiftPeriod(p, -1, ...args);
    if (startDate && p.end < startDate) break;
    const status = statusOf(p.start);
    if (status === 'paid') { blockedBy = { start: p.start, end: p.end, label: p.label }; break; }
    options.unshift({
      start: p.start, end: p.end, label: p.label,
      folds: true, through: lastDay, status, periods: i + 2,
    });
  }
  return { options, lastPaid: blockedBy };
}

/** The period the final payment is made in. */
export function finalPeriodOf(employee, settings) {
  const anchor = asDateString(employee.final_period_start)
    || asDateString(employee.last_working_day);
  if (!anchor) return null;
  return periodForDate(anchor, ...periodArgs(settings));
}
