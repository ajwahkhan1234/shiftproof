/**
 * The executive view: read-only, money-only.
 *
 * "Here is what you have to process this period" — every person's hours, their
 * payout, and the total to wire. The CEO role has no write endpoint anywhere in
 * the API; this is the whole of their access.
 */
import { db, loadSettings } from '../_lib/db.js';
import { ok, query, methodNotAllowed, requireUser } from '../_lib/http.js';
import { buildSettlements } from '../_lib/settle.js';
import { todayIn, periodForDate, shiftPeriod, prettyDate } from '../_lib/time.js';

export async function summary(req, res) {
  if (methodNotAllowed(req, res, ['GET'])) return;
  const user = await requireUser(req, res, 'finance');
  if (!user) return;

  return ok(res, await buildSummary(query(req).offset));
}

/**
 * Shared by the dashboard and the scheduled report, so the email and the
 * screen can never disagree about the numbers.
 */
export async function buildSummary(offsetRaw = '0') {
  const sql = db();
  const settings = await loadSettings();
  const tz = settings.schedule.timezone;
  const today = todayIn(tz);

  const mode = settings.payroll.periodMode || 'semi-monthly';
  const offset = Number.parseInt(offsetRaw ?? '0', 10) || 0;
  const weekStartsOn = settings.schedule.weekStartsOn ?? 1;
  const anchor = settings.payroll.periodAnchor || undefined;
  const current = periodForDate(today, mode, weekStartsOn, anchor);
  const period = offset === 0 ? current : shiftPeriod(current, offset, mode, weekStartsOn, anchor);

  const employees = await sql`
    SELECT *, (SELECT extract(epoch from a.updated_at)::bigint
                 FROM employee_avatars a WHERE a.employee_id = employees.id) AS avatar_version
      FROM employees
     WHERE is_activated = TRUE
       AND role <> 'ceo' AND monthly_salary > 0
       -- Someone whose access was revoked is still paid, up to and
       -- including the payout their last days were settled in.
       AND (is_active = TRUE OR (revoked_at IS NOT NULL
            AND ${period.start} <= COALESCE(final_period_start, last_working_day)))
     ORDER BY name`;

  const settled = await buildSettlements({
    employees, period, settings, asOfDate: today,
  });

  const rows = settled.map((s, i) => {
    const emp = employees[i];
    return {
      employeeId: emp.id,
      name: emp.name,
      empCode: emp.emp_code,
      roleTitle: emp.role_title,
      classification: emp.classification,
      avatarColor: emp.avatar_color,
      avatarVersion: emp.avatar_version || null,
      currency: emp.currency || settings.payroll.currency,

      weekdayHours: s.weekdayHours,
      weekendHours: s.weekendHours,
      totalHours: Math.round((s.weekdayHours + s.weekendHours) * 100) / 100,
      presentDays: s.presentDays,
      absentDays: s.absentDays,
      lateDays: s.lateDays,
      // Hours owed and worked on a split shift; never moves the payout.
      split: s.split || null,

      guaranteedAmount: s.guaranteedAmount,
      notStartedDays: s.notStartedDays,
      leftDays: s.leftDays,
      lastWorkingDay: s.lastWorkingDay,
      finalPay: s.finalPay,
      revoked: !emp.is_active && Boolean(emp.revoked_at),
      absenceDeduction: s.absenceDeduction,
      weekendAmount: s.weekendAmount,
      adjustment: Number(s.adjustment || 0),
      totalAmount: s.totalAmount,
      hourlyRate: s.rates.hourlyRate,

      pendingWeekendCount: s.pendingWeekendCount,
      pendingWeekendHours: s.pendingWeekendHours,
      status: s.status || 'draft',
      invoiceNumber: s.invoiceNumber || null,

      // What goes in the bank's own boxes, and what came back out of them.
      wireMemo: s.wireMemo || null,
      paymentReference: s.paymentReference || null,
      paidOn: s.paidOn || null,

      wire: {
        bankName: emp.bank_name,
        accountHolder: emp.account_holder,
        accountNumber: emp.account_number,
        iban: emp.iban,
        swift: emp.swift_code,
        currency: emp.account_currency,
      },
    };
  });

  const totals = rows.reduce(
    (acc, r) => {
      acc.guaranteed += r.guaranteedAmount;
      acc.deductions += r.absenceDeduction;
      acc.weekend += r.weekendAmount;
      acc.total += r.totalAmount;
      acc.hours += r.totalHours;
      acc.pendingWeekend += r.pendingWeekendCount;
      return acc;
    },
    { guaranteed: 0, deductions: 0, weekend: 0, total: 0, hours: 0, pendingWeekend: 0 }
  );
  for (const k of Object.keys(totals)) totals[k] = Math.round(totals[k] * 100) / 100;

  return {
    period: { ...period, startLabel: prettyDate(period.start), endLabel: prettyDate(period.end) },
    company: settings.company,
    currency: settings.payroll.currency,
    generatedOn: today,
    timezone: tz,
    headcount: rows.length,
    rows,
    totals,
    approved: rows.filter((r) => r.status !== 'draft').length,
  };
}
