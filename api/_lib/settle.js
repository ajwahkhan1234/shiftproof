/**
 * Bulk settlement building.
 *
 * Settling a period needs each person's shifts, their approved leave, and any
 * stored settlement row. Fetching those per employee is three HTTP round trips
 * to Postgres each, so a team of five cost fifteen and the payout screen took
 * five seconds. These are three queries for the whole team, grouped in memory,
 * so the cost stops growing with headcount.
 */
import { db } from './db.js';
import { asDateString } from './time.js';
import { closeDueShifts } from './autoclose.js';
import { computeSettlement, withAdjustment } from './payroll.js';
import { buildInvoiceNumber, buildWireMemo } from './wire-ref.js';

/** Group rows into a Map keyed by employee_id. */
function groupBy(rows, key = 'employee_id') {
  const map = new Map();
  for (const row of rows) {
    const list = map.get(row[key]);
    if (list) list.push(row);
    else map.set(row[key], [row]);
  }
  return map;
}

/**
 * Settlements for a set of employees over one period.
 *
 * @returns {object[]} one breakdown per employee, in the order given
 */
export async function buildSettlements({ employees, period, settings, asOfDate, live = false }) {
  if (!employees.length) return [];

  const sql = db();
  const ids = employees.map((e) => e.id);

  // Before counting anybody's hours, close the shifts that should already have
  // closed — otherwise a forgotten clock-out reads as a day with no hours and
  // quietly costs somebody their pay for it.
  await closeDueShifts(sql, settings.schedule, ids);

  // A final payment can run past the period's end to someone's last working
  // day, so the reads reach that far. The engine trims each person back to
  // their own range.
  const readTo = employees.reduce((end, e) => {
    const last = asDateString(e.last_working_day);
    return last && asDateString(e.final_period_start) === period.start && last > end
      ? last : end;
  }, period.end);

  const [entries, leaves, notes, stored, carried] = await Promise.all([
    sql`SELECT * FROM time_entries
         WHERE employee_id = ANY(${ids})
           AND work_date BETWEEN ${period.start} AND ${readTo}`,
    sql`SELECT * FROM leaves
         WHERE employee_id = ANY(${ids}) AND status = 'approved'
           AND start_date <= ${readTo} AND end_date >= ${period.start}`,
    sql`SELECT * FROM shift_notes
         WHERE employee_id = ANY(${ids}) AND status = 'approved'
           AND work_date BETWEEN ${period.start} AND ${readTo}`,
    sql`SELECT id, employee_id, status, adjustment, adjustment_note, invoice_number,
                snapshot, approved_at, paid_at, payment_reference, paid_on
           FROM settlements
          WHERE employee_id = ANY(${ids})
            AND period_start = ${period.start} AND period_end = ${period.end}`,
    // Approved weekend work from a week that has already been paid and frozen.
    // Those hours were worked and are owed; the week they belong to can no
    // longer be changed, so they ride on this one. The EXISTS clause is what
    // keeps this honest — a weekend shift in a week that is merely unsettled is
    // still waiting in its own week and must not be counted twice.
    sql`SELECT t.* FROM time_entries t
         WHERE t.employee_id = ANY(${ids})
           AND t.entry_type = 'shift' AND t.shift_type = 'weekend'
           AND t.weekend_status = 'approved'
           AND t.clock_out IS NOT NULL
           AND t.settled_in IS NULL
           AND t.work_date < ${period.start}
           AND EXISTS (SELECT 1 FROM settlements s
                        WHERE s.employee_id = t.employee_id
                          AND s.status = 'paid'
                          AND t.work_date BETWEEN s.period_start AND s.period_end)`,
  ]);

  const entriesBy = groupBy(entries);
  const leavesBy = groupBy(leaves);
  const notesBy = groupBy(notes);
  const storedBy = new Map(stored.map((s) => [s.employee_id, s]));
  const carriedBy = groupBy(carried, 'employee_id');

  return employees.map((employee) => finalise({
    employee,
    period,
    settings,
    asOfDate,
    entries: entriesBy.get(employee.id) || [],
    leaves: leavesBy.get(employee.id) || [],
    notes: notesBy.get(employee.id) || [],
    carried: carriedBy.get(employee.id) || [],
    stored: storedBy.get(employee.id) || null,
    live,
  }));
}

/** One employee — the same path, so the numbers cannot diverge from the list. */
export async function buildSettlementFor({ employee, period, settings, asOfDate, live = false }) {
  const [only] = await buildSettlements({
    employees: [employee], period, settings, asOfDate, live,
  });
  return only;
}

function finalise({
  employee, period, settings, asOfDate, entries, leaves, notes, carried, stored, live,
}) {
  const base = computeSettlement({
    employee, period, entries, leaves, notes, carried,
    schedule: settings.schedule, payroll: settings.payroll, asOfDate,
  });

  const withAdj = stored && Number(stored.adjustment)
    ? withAdjustment(base, stored.adjustment, stored.adjustment_note)
    : base;

  // The number is deterministic, so a draft carries the one it will be issued
  // under. Without that the memo could not be copied until after approval,
  // which is the wrong way round — the memo is what you need *while* paying.
  const invoiceNumber = stored?.invoice_number || buildInvoiceNumber(period, employee);
  const payment = {
    invoiceNumber,
    wireMemo: buildWireMemo({ invoiceNumber, employee, period, company: settings.company }),
    paymentReference: stored?.payment_reference || null,
    paidOn: stored?.paid_on ? asDateString(stored.paid_on) : null,
  };

  const result = {
    ...withAdj,
    settlementId: stored?.id || null,
    status: stored?.status || 'draft',
    approvedAt: stored?.approved_at || null,
    paidAt: stored?.paid_at || null,
    ...payment,
  };

  // Once approved, the frozen snapshot is what was agreed — later edits to the
  // underlying shifts must not silently change an issued invoice.
  // `live` prices it afresh anyway — used when a final payment is about to
  // reopen an approved week to add days to it.
  if (!live && stored?.status && stored.status !== 'draft' && stored.snapshot) {
    return {
      ...stored.snapshot,
      settlementId: stored.id,
      status: stored.status,
      approvedAt: stored.approved_at,
      paidAt: stored.paid_at,
      frozen: true,
      ...payment,
    };
  }

  return result;
}
