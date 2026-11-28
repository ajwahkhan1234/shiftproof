/**
 * Settlements and invoices — where hours become money.
 *
 * Figures are always recomputed from the underlying shifts, never read back
 * from a stale total, until an admin approves a period. Approving freezes a
 * JSON snapshot of the breakdown onto the settlement row, so an invoice issued
 * months ago still shows the numbers it was issued with.
 */
import { db, loadSettings, audit } from '../_lib/db.js';
import { isAdmin, canSeeFinance } from '../_lib/auth.js';
import {
  ok, badRequest, forbidden, notFound, readBody, query, methodNotAllowed, requireUser,
} from '../_lib/http.js';
import { withAdjustment, finalPayNote } from '../_lib/payroll.js';
import { buildSettlements, buildSettlementFor } from '../_lib/settle.js';
import { buildInvoiceNumber, buildWireMemo } from '../_lib/wire-ref.js';
import {
  todayIn, periodForDate, shiftPeriod, normaliseDateRows, normaliseDates, prettyDate,
  addDays,
} from '../_lib/time.js';
import { sendEmail, sendAsEmployee, mailStatus, hasPersonalMail } from '../_lib/mail.js';
import { renderInvoicePdf, EMPLOYEE_COPY_BILL_TO, canSeeEmployeeCopy } from '../_lib/invoice-pdf.js';

/** Work out which pay period the caller is asking about. */
function resolvePeriod(q, timezone, mode = 'semi-monthly', weekStartsOn = 1, anchor) {
  const today = todayIn(timezone);

  if (/^\d{4}-\d{2}-\d{2}$/.test(q.periodStart || '') && /^\d{4}-\d{2}-\d{2}$/.test(q.periodEnd || '')) {
    // An explicit range is nearly always just a real period named by its dates
    // — the screen passes the period it is already showing. Recognising that
    // keeps the readable label and the stable key, instead of printing
    // "2026-08-31 to 2026-09-06" across the invoice.
    const named = periodForDate(q.periodStart, mode, weekStartsOn, anchor);
    if (named.start === q.periodStart && named.end === q.periodEnd) return named;

    return {
      start: q.periodStart,
      end: q.periodEnd,
      index: Number(q.periodStart.slice(8)) <= 15 ? 1 : 2,
      mode,
      label: `${prettyDate(q.periodStart, { weekday: false })} – ${prettyDate(q.periodEnd, { weekday: false })}`,
      key: `${q.periodStart}_${q.periodEnd}`,
      custom: true,
    };
  }
  const current = periodForDate(today, mode, weekStartsOn, anchor);
  const offset = Number.parseInt(q.offset ?? '0', 10);
  return Number.isFinite(offset) && offset !== 0
    ? shiftPeriod(current, offset, mode, weekStartsOn, anchor) : current;
}

/**
 * A unique, readable invoice number in either period mode: the full date for a
 * week, year-month plus the half for a semi-monthly period.
 */


/** One employee's breakdown. Delegates to the shared builder. */
async function buildFor(employee, period, settings, asOfDate) {
  return buildSettlementFor({ employee, period, settings, asOfDate });
}

/** The team payout list for a period, or one employee's own figure. */
export async function list(req, res) {
  if (methodNotAllowed(req, res, ['GET'])) return;
  const user = await requireUser(req, res);
  if (!user) return;

  const sql = db();
  const settings = await loadSettings();
  const q = query(req);
  const period = resolvePeriod(q, settings.schedule.timezone, settings.payroll.periodMode, settings.schedule.weekStartsOn, settings.payroll.periodAnchor || undefined);
  const today = todayIn(settings.schedule.timezone);

  // Only people who are actually on a contract are settled. An unpaid operator
  // account would otherwise appear every period owed nothing and absent daily.
  const employees = canSeeFinance(user)
    ? await sql`
        SELECT * FROM employees
         WHERE is_activated = TRUE
           AND role <> 'ceo' AND monthly_salary > 0
           -- Someone whose access was revoked is still paid, up to and
           -- including the payout their last days were settled in.
           AND (is_active = TRUE OR (revoked_at IS NOT NULL
                AND ${period.start} <= COALESCE(final_period_start, last_working_day)))
         ORDER BY name`
    : await sql`SELECT * FROM employees WHERE id = ${user.sub}`;

  const settlements = await buildSettlements({
    employees, period, settings, asOfDate: today,
  });

  const totals = settlements.reduce(
    (acc, s) => {
      acc.guaranteed += s.guaranteedAmount;
      acc.deductions += s.absenceDeduction;
      acc.weekend += s.weekendAmount;
      acc.adjustment += s.adjustment || 0;
      acc.total += s.totalAmount;
      acc.weekendHours += s.weekendHours;
      acc.weekdayHours += s.weekdayHours;
      acc.pendingWeekend += s.pendingWeekendCount;
      return acc;
    },
    { guaranteed: 0, deductions: 0, weekend: 0, adjustment: 0, total: 0,
      weekendHours: 0, weekdayHours: 0, pendingWeekend: 0 }
  );
  for (const k of Object.keys(totals)) totals[k] = Math.round(totals[k] * 100) / 100;

  return ok(res, {
    period,
    currency: settings.payroll.currency,
    settlements: canSeeFinance(user)
      ? settlements
      // An employee gets their own figure and no one else's, ever.
      : settlements.filter((s) => s.employeeId === user.sub),
    totals: canSeeFinance(user) ? totals : null,
    headcount: canSeeFinance(user) ? settlements.length : 1,
  });
}

/** One employee's breakdown for a period. */
export async function detail(req, res) {
  if (methodNotAllowed(req, res, ['GET'])) return;
  const user = await requireUser(req, res);
  if (!user) return;

  const id = req.params.id;
  if (id !== user.sub && !canSeeFinance(user)) {
    return forbidden(res, 'You can only see your own settlement.');
  }

  const sql = db();
  const settings = await loadSettings();
  const period = resolvePeriod(query(req), settings.schedule.timezone, settings.payroll.periodMode, settings.schedule.weekStartsOn, settings.payroll.periodAnchor || undefined);
  const [employee] = await sql`SELECT * FROM employees WHERE id = ${id}`;
  if (!employee) return notFound(res, 'No such employee.');

  const settlement = await buildFor(
    employee, period, settings, todayIn(settings.schedule.timezone)
  );
  return ok(res, { settlement, currency: settings.payroll.currency });
}

/** Persist and approve a settlement, freezing its numbers. */
export async function approve(req, res) {
  if (methodNotAllowed(req, res, ['POST'])) return;
  const user = await requireUser(req, res, 'admin');
  if (!user) return;

  const sql = db();
  const body = await readBody(req);
  const settings = await loadSettings();
  const period = resolvePeriod(body, settings.schedule.timezone, settings.payroll.periodMode, settings.schedule.weekStartsOn, settings.payroll.periodAnchor || undefined);
  const status = ['draft', 'approved', 'paid'].includes(body.status) ? body.status : 'approved';

  if (!body.employeeId) return badRequest(res, 'Which employee?');

  const [employee] = await sql`SELECT * FROM employees WHERE id = ${body.employeeId}`;
  if (!employee) return notFound(res, 'No such employee.');

  // Editing the payment details of something already paid must not re-settle
  // it. The amounts were agreed when it was approved and the money has left the
  // bank; recomputing them here would let a typo correction quietly change what
  // somebody was paid.
  const [existing] = await sql`
    SELECT id, status FROM settlements
     WHERE employee_id = ${body.employeeId}
       AND period_start = ${period.start} AND period_end = ${period.end}`;

  if (existing?.status === 'paid' && status === 'paid') {
    // A field left out of the request keeps what is on file; a field sent empty
    // is somebody clearing it on purpose. Without that distinction, re-marking
    // a payout paid from anywhere else would erase a reference already typed in.
    const sentRef = Object.prototype.hasOwnProperty.call(body, 'paymentReference');
    const sentDate = Object.prototype.hasOwnProperty.call(body, 'paidOn');
    const nextRef = sentRef
      ? String(body.paymentReference ?? '').trim().slice(0, 80) || null
      : null;
    const nextDate = sentDate && /^\d{4}-\d{2}-\d{2}$/.test(String(body.paidOn || ''))
      ? body.paidOn
      : null;

    const [row] = await sql`
      UPDATE settlements SET
        payment_reference = CASE WHEN ${sentRef}  THEN ${nextRef}::text
                                 ELSE payment_reference END,
        paid_on           = CASE WHEN ${sentDate} THEN ${nextDate}::date
                                 ELSE paid_on END,
        updated_at = now()
      WHERE id = ${existing.id}
      RETURNING *`;
    await audit(user, 'settlement.payment-details', 'settlement', row.id, {
      employee: employee.name, period: period.label, reference: row.payment_reference,
    });
    return ok(res, { settlement: normaliseDates(row) });
  }

  // Approving settles the whole period, so every day in it is judged — hence
  // the day after the end, not the end itself.
  // A final payment can run past the period's end, up to today.
  const judgeTo = addDays(period.end, 1) > todayIn(settings.schedule.timezone)
    ? addDays(period.end, 1) : todayIn(settings.schedule.timezone);
  const base = await buildFor(employee, period, settings, judgeTo);
  const adjustment = Number(body.adjustment) || 0;
  const final = adjustment ? withAdjustment(base, adjustment, body.adjustmentNote) : base;

  const invoiceNumber = base.invoiceNumber || buildInvoiceNumber(period, employee);

  // The bank's own transfer id, typed in when the wire is marked paid. Kept
  // only for 'paid' — a reference on a draft would be a reference to nothing.
  const reference = status === 'paid'
    ? String(body.paymentReference || '').trim().slice(0, 80) || null
    : null;
  const paidOn = status === 'paid' && /^\d{4}-\d{2}-\d{2}$/.test(String(body.paidOn || ''))
    ? body.paidOn
    : null;

  const [row] = await sql`
    INSERT INTO settlements (
      employee_id, period_start, period_end, guaranteed_amount, absent_days,
      absence_deduction, weekend_hours, weekend_amount, adjustment, adjustment_note,
      total_amount, hourly_rate, status, invoice_number, snapshot, approved_by, approved_at,
      payment_reference, paid_on)
    VALUES (
      ${employee.id}, ${period.start}, ${period.end}, ${final.guaranteedAmount},
      ${final.absentDays}, ${final.absenceDeduction}, ${final.weekendHours},
      ${final.weekendAmount}, ${adjustment}, ${body.adjustmentNote || null},
      ${final.totalAmount}, ${final.rates.hourlyRate}, ${status}, ${invoiceNumber},
      ${JSON.stringify(final)}::jsonb, ${user.sub},
      ${status === 'draft' ? null : new Date().toISOString()}, ${reference}, ${paidOn})
    ON CONFLICT (employee_id, period_start, period_end) DO UPDATE SET
      guaranteed_amount = EXCLUDED.guaranteed_amount,
      absent_days       = EXCLUDED.absent_days,
      absence_deduction = EXCLUDED.absence_deduction,
      weekend_hours     = EXCLUDED.weekend_hours,
      weekend_amount    = EXCLUDED.weekend_amount,
      adjustment        = EXCLUDED.adjustment,
      adjustment_note   = EXCLUDED.adjustment_note,
      total_amount      = EXCLUDED.total_amount,
      hourly_rate       = EXCLUDED.hourly_rate,
      status            = EXCLUDED.status,
      invoice_number    = COALESCE(settlements.invoice_number, EXCLUDED.invoice_number),
      snapshot          = EXCLUDED.snapshot,
      approved_by       = EXCLUDED.approved_by,
      approved_at       = COALESCE(settlements.approved_at, EXCLUDED.approved_at),
      paid_at           = CASE WHEN EXCLUDED.status = 'paid'
                               THEN COALESCE(settlements.paid_at, now())
                               ELSE settlements.paid_at END,
      -- Marking paid again with the box left empty must not wipe a reference
      -- that is already on file.
      payment_reference = COALESCE(EXCLUDED.payment_reference, settlements.payment_reference),
      paid_on           = COALESCE(EXCLUDED.paid_on, settlements.paid_on),
      updated_at        = now()
    RETURNING *`;

  // Stamp the weekend shifts this settlement pays for, so a shift carried into
  // a later invoice is never carried a second time. Only on 'paid' — an
  // approval can still be unwound, a payment cannot.
  if (status === 'paid') {
    const carriedIds = (final.carriedWeekendShifts || []).map((w) => w.id);
    await sql`
      UPDATE time_entries SET settled_in = ${period.key}, updated_at = now()
       WHERE settled_in IS NULL
         AND (
           (employee_id = ${employee.id} AND shift_type = 'weekend'
            AND weekend_status = 'approved' AND clock_out IS NOT NULL
            AND work_date BETWEEN ${period.start} AND ${period.end})
           OR id = ANY(${carriedIds}::uuid[])
         )`;
  }

  await audit(user, `settlement.${status}`, 'settlement', row.id, {
    employee: employee.name, period: period.label, total: final.totalAmount,
    ...(reference ? { reference } : {}),
  });
  return ok(res, { settlement: normaliseDates(row) });
}

/** Everything an invoice needs: the breakdown plus the wire details. */
export async function invoice(req, res) {
  if (methodNotAllowed(req, res, ['GET'])) return;
  const user = await requireUser(req, res);
  if (!user) return;

  const q = query(req);
  const employeeId = q.employeeId || user.sub;
  if (employeeId !== user.sub && !canSeeFinance(user)) {
    return forbidden(res, 'You can only download your own invoice.');
  }

  const sql = db();
  const settings = await loadSettings();
  const period = resolvePeriod(q, settings.schedule.timezone, settings.payroll.periodMode, settings.schedule.weekStartsOn, settings.payroll.periodAnchor || undefined);

  const [employee] = await sql`SELECT * FROM employees WHERE id = ${employeeId}`;
  if (!employee) return notFound(res, 'No such employee.');

  const settlement = await buildFor(
    employee, period, settings, todayIn(settings.schedule.timezone)
  );

  const entries = await sql`
    SELECT work_date, shift_type, clock_in, clock_out, break_seconds, paid_hours,
           is_late, late_minutes, weekend_status, weekend_reason
      FROM time_entries
     WHERE employee_id = ${employeeId} AND entry_type = 'shift'
       AND work_date BETWEEN ${period.start} AND ${settlement.finalPay?.through || period.end}
     ORDER BY work_date`;

  return ok(res, {
    invoice: {
      number: settlement.invoiceNumber || buildInvoiceNumber(period, employee),
      issuedOn: todayIn(settings.schedule.timezone),
      period,
      status: settlement.status,
      company: settings.company,
      currency: settings.payroll.currency,
      contractor: {
        employeeId: employee.id,
        name: employee.name,
        empCode: employee.emp_code,
        email: employee.email,
        roleTitle: employee.role_title,
        classification: employee.classification,
        address: employee.residential_address,
        govtId: employee.govt_id_number,
        city: employee.city_location,
      },
      wire: {
        bankName: employee.bank_name,
        bankBranch: employee.bank_branch,
        accountHolder: employee.account_holder,
        accountNumber: employee.account_number,
        routingNumber: employee.routing_number,
        iban: employee.iban,
        swift: employee.swift_code,
        accountType: employee.account_type,
        accountCurrency: employee.account_currency,
        method: employee.payment_method,
      },
      settlement,
      entries: normaliseDateRows(entries),
      employeeCopy: canSeeEmployeeCopy(user, employee.id),
    },
  });
}


// ---------------------------------------------------------------------------
// Emailing an invoice
// ---------------------------------------------------------------------------
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (ch) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[ch]));

/**
 * An address as the lines it was typed on.
 *
 * Split on real line breaks, not on commas — "Chino, CA 91710" is one line of
 * an address, and breaking at every comma turns a three-line address into five.
 */
function addressLines(address) {
  return String(address || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

const cash = (n, currency = 'USD') =>
  `${currency === 'USD' ? '$' : `${currency} `}${Number(n || 0).toFixed(2)}`;

/**
 * The invoice as an email body.
 *
 * Deliberately not an attachment: an invoice that has to be downloaded and
 * opened is one more step between the person owed money and the person paying
 * it. Table-based and inline-styled, because that is what mail clients render.
 */
function renderInvoiceHtml(inv, note) {
  const s = inv.settlement;
  const c = inv.currency;

  const lines = [
    ['Guaranteed base', `${inv.period.label} · contract pay ÷ 2${
      finalPayNote(s, (d) => prettyDate(d, { weekday: false, year: false }))}`,
    cash(s.guaranteedAmount, c)],
  ];
  if (s.absenceDeduction) {
    lines.push(['Unapproved absence',
      `${s.absentDays} day${s.absentDays === 1 ? '' : 's'} at ${cash(s.dailyRate, c)}`,
      `-${cash(s.absenceDeduction, c)}`]);
  }
  if (s.weekendAmount) {
    lines.push(['Approved weekend work',
      `${s.weekendHours.toFixed(2)}h at ${cash(s.rates.hourlyRate, c)}/hour`,
      cash(s.weekendAmount, c)]);
  }
  if (s.carriedWeekendAmount) {
    lines.push(['Weekend work carried forward',
      `${Number(s.carriedWeekendHours).toFixed(2)}h from an already-settled week`,
      cash(s.carriedWeekendAmount, c)]);
  }
  if (s.adjustment) {
    lines.push(['Adjustment', s.adjustmentNote || 'Manual adjustment',
      `${s.adjustment > 0 ? '' : '-'}${cash(Math.abs(s.adjustment), c)}`]);
  }

  const cell = 'padding:10px 12px;border-bottom:1px solid #e6eaf2;';

  return `<!doctype html><html><body style="margin:0;padding:24px;background:#f4f6fb;
    font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f1e42">
    <div style="max-width:640px;margin:0 auto;background:#fff;border:1px solid #e3e7ef;
                border-radius:14px;overflow:hidden">
      <div style="padding:22px 26px;background:linear-gradient(135deg,#0F1E42,#003FCF);color:#fff">
        <div style="font-size:20px;font-weight:700">Wire<span style="color:#8fb0ff">Payroll</span></div>
        <div style="font-size:13px;opacity:.85">Contractor settlement statement</div>
      </div>

      <div style="padding:24px 26px">
        <table style="width:100%;font-size:13px;margin-bottom:22px"><tr>
          <td style="vertical-align:top">
            <div style="font-size:11px;color:#78819a;font-weight:700;letter-spacing:.04em">BILL TO</div>
            <div style="font-weight:700;margin-top:4px">${esc(inv.company.legalName || inv.company.name)}</div>
            ${inv.company.address ? `<div style="color:#4a5470;line-height:1.6">
              ${addressLines(inv.company.address).map(esc).join('<br>')}</div>` : ''}
          </td>
          <td style="vertical-align:top;text-align:right;color:#4a5470;line-height:1.7">
            <div><strong style="color:#0f1e42">${esc(inv.number)}</strong></div>
            <div>Issued ${esc(prettyDate(inv.issuedOn))}</div>
            <div>${esc(inv.period.label)}</div>
          </td>
        </tr></table>

        <div style="font-size:11px;color:#78819a;font-weight:700;letter-spacing:.04em">FROM</div>
        <div style="font-size:13px;margin:4px 0 20px;line-height:1.6">
          <strong>${esc(inv.contractor.name)}</strong> · ${esc(inv.contractor.empCode)}<br>
          <span style="color:#4a5470">${esc(inv.contractor.roleTitle || '')}</span>
          ${inv.contractor.address ? `<br><span style="color:#4a5470">${esc(inv.contractor.address)}</span>` : ''}
        </div>

        ${note ? `<div style="padding:12px 14px;background:#eaf0fd;border-left:3px solid #003FCF;
          border-radius:4px;font-size:13px;margin-bottom:20px;color:#0a2a7a">${esc(note)}</div>` : ''}

        <table style="width:100%;border-collapse:collapse;font-size:13px">
          <tr style="background:#f8f9fc">
            <th style="${cell}text-align:left;color:#6b7390">Item</th>
            <th style="${cell}text-align:left;color:#6b7390">Basis</th>
            <th style="${cell}text-align:right;color:#6b7390">Amount</th>
          </tr>
          ${lines.map(([label, basis, amount]) => `<tr>
            <td style="${cell}font-weight:600">${esc(label)}</td>
            <td style="${cell}color:#78819a;font-size:12px">${esc(basis)}</td>
            <td style="${cell}text-align:right">${esc(amount)}</td>
          </tr>`).join('')}
        </table>

        <table style="width:100%;margin-top:18px;background:#e8ecf5;border-radius:10px">
          <tr>
            <td style="padding:16px 18px;font-weight:700">Total payable</td>
            <td style="padding:16px 18px;text-align:right;font-size:26px;font-weight:700;color:#0f1e42">
              ${cash(s.totalAmount, c)}</td>
          </tr>
        </table>

        <div style="font-size:11px;color:#78819a;font-weight:700;letter-spacing:.04em;margin-top:22px">
          WIRE TO</div>
        <table style="width:100%;border-collapse:collapse;font-size:12.5px;margin-top:6px">
          <tr><td style="${cell}color:#78819a">Bank</td>
              <td style="${cell}font-weight:600">${esc(inv.wire.bankName || '—')}</td>
              <td style="${cell}color:#78819a">Account holder</td>
              <td style="${cell}font-weight:600">${esc(inv.wire.accountHolder || '—')}</td></tr>
          <tr><td style="${cell}color:#78819a">Account</td>
              <td style="${cell}font-weight:600">${esc(inv.wire.accountNumber || '—')}</td>
              <td style="${cell}color:#78819a">Currency</td>
              <td style="${cell}font-weight:600">${esc(inv.wire.accountCurrency || '—')}</td></tr>
          <tr><td style="${cell}color:#78819a">IBAN</td>
              <td style="${cell}font-weight:600">${esc(inv.wire.iban || '—')}</td>
              <td style="${cell}color:#78819a">SWIFT</td>
              <td style="${cell}font-weight:600">${esc(inv.wire.swift || '—')}</td></tr>
        </table>

        <p style="color:#78819a;font-size:11.5px;line-height:1.7;margin-top:20px">
          Hours are drawn from PIN clock records for ${esc(inv.period.label)}. Weekday
          overtime is not compensated; weekend hours are paid at the contractor's derived
          hourly rate where the shift was approved.
          ${s.pendingWeekendCount ? `<br><strong>${s.pendingWeekendCount} weekend shift(s)
          awaiting approval are not included.</strong>` : ''}
        </p>
      </div>
    </div>
  </body></html>`;
}

/**
 * The same invoice as plain text.
 *
 * An HTML-only message is one of the oldest spam signals there is: real mail
 * clients send multipart/alternative, bulk senders often do not. This is also
 * what gets read by screen readers, text-mode clients, and anyone whose mail
 * app blocks HTML by default.
 */
function renderInvoiceText(inv, note) {
  const s = inv.settlement;
  const c = inv.currency;
  const line = (label, amount) => `${label.padEnd(34)}${amount.padStart(12)}`;

  const rows = [line(`Guaranteed base${
    finalPayNote(s, (d) => prettyDate(d, { weekday: false, year: false }))}`,
  cash(s.guaranteedAmount, c))];
  if (s.absenceDeduction) {
    rows.push(line(`Unapproved absence (${s.absentDays} day${s.absentDays === 1 ? '' : 's'})`,
      `-${cash(s.absenceDeduction, c)}`));
  }
  if (s.weekendAmount) {
    rows.push(line(`Approved weekend (${s.weekendHours.toFixed(2)}h)`, cash(s.weekendAmount, c)));
  }
  if (s.adjustment) {
    rows.push(line(s.adjustmentNote || 'Adjustment',
      `${s.adjustment > 0 ? '' : '-'}${cash(Math.abs(s.adjustment), c)}`));
  }

  return [
    `INVOICE ${inv.number}`,
    `Issued ${prettyDate(inv.issuedOn)} — ${inv.period.label}`,
    '',
    'BILL TO',
    inv.company.legalName || inv.company.name,
    ...addressLines(inv.company.address),
    '',
    'FROM',
    `${inv.contractor.name} (${inv.contractor.empCode})`,
    inv.contractor.roleTitle || '',
    inv.contractor.address || '',
    '',
    ...(note ? ['', note, ''] : []),
    '-'.repeat(46),
    ...rows,
    '-'.repeat(46),
    line('TOTAL PAYABLE', cash(s.totalAmount, c)),
    '',
    'WIRE TO',
    `  Bank            ${inv.wire.bankName || '-'}`,
    `  Account holder  ${inv.wire.accountHolder || '-'}`,
    `  Account         ${inv.wire.accountNumber || '-'}`,
    `  IBAN            ${inv.wire.iban || '-'}`,
    `  SWIFT           ${inv.wire.swift || '-'}`,
    `  Currency        ${inv.wire.accountCurrency || '-'}`,
    '',
    `Hours are drawn from clock records for ${inv.period.label}. Weekday overtime is not`,
    'compensated; weekend hours are paid at the derived hourly rate where approved.',
  ].filter((l) => l !== null).join('\n');
}

/**
 * Build, send and record one invoice.
 *
 * Shared by the manual Send button and the Thursday dispatch, so a scheduled
 * invoice is byte-for-byte the one a person would have sent by hand.
 */
export async function dispatchInvoice({ employee, period, settings, to, note, copySelf,
  triggeredBy = 'manual' }) {
  const sql = db();

  const { inv } = await buildInvoicePayload(employee, period, settings);

  return finishDispatch({ sql, employee, period, inv, to, note, copySelf, triggeredBy });
}

/** The invoice payload, shared by the PDF, the email and the screen. */
export async function buildInvoicePayload(employee, period, settings) {
  const settlement = await buildFor(
    employee, period, settings, todayIn(settings.schedule.timezone)
  );

  const inv = {
    number: settlement.invoiceNumber || buildInvoiceNumber(period, employee),
    issuedOn: todayIn(settings.schedule.timezone),
    period,
    company: settings.company,
    currency: settings.payroll.currency,
    contractor: {
      name: employee.name,
      empCode: employee.emp_code,
      email: employee.email,
      roleTitle: employee.role_title,
      address: employee.residential_address,
    },
    wire: {
      bankName: employee.bank_name,
      accountHolder: employee.account_holder,
      accountNumber: employee.account_number,
      iban: employee.iban,
      swift: employee.swift_code,
      accountCurrency: employee.account_currency,
    },
    settlement,
  };

  return { inv, settlement };
}

async function finishDispatch({ sql, employee, period, inv, to, note, copySelf, triggeredBy }) {
  const settlement = inv.settlement;

  const html = renderInvoiceHtml(inv, note);
  const text = renderInvoiceText(inv, note);
  const subject = `Invoice ${inv.number} from ${employee.name} — ${period.label}`;

  const copyTo = copySelf && employee.email && employee.email !== to
    ? (employee.mail_from_address || employee.email)
    : undefined;

  /*
   * The PDF goes with every invoice, always. Accounts departments file and
   * forward a document; they do not file an email body. The HTML is kept as
   * the body so the figures are readable without opening anything.
   *
   * A PDF that fails to render must not stop the invoice going out — the
   * email still carries the full statement in its body and its plain text.
   */
  let attachments;
  try {
    const pdf = await renderInvoicePdf(inv, note);
    attachments = [{
      filename: `${inv.number}.pdf`,
      content: pdf,
      contentType: 'application/pdf',
    }];
  } catch (err) {
    console.error('Invoice PDF failed for', inv.number, err);
  }

  const result = await sendAsEmployee(employee, {
    to, cc: copyTo, subject, html, text, attachments,
  });

  // Record the outcome either way. A failure that leaves no trace is worse
  // than one that does, because nobody finds out until payday.
  await sql`
    INSERT INTO invoice_dispatches (
      employee_id, period_start, period_end, invoice_number, to_address, amount,
      status, via, from_address, error, triggered_by, sent_at)
    VALUES (
      ${employee.id}, ${period.start}, ${period.end}, ${inv.number}, ${to},
      ${settlement.totalAmount}, ${result.sent ? 'sent' : 'failed'},
      ${result.via || null}, ${result.from || null},
      ${result.sent ? null : (result.reason || 'Unknown error')},
      ${triggeredBy}, ${result.sent ? new Date().toISOString() : null})
    ON CONFLICT (employee_id, period_start, period_end) DO UPDATE SET
      invoice_number = EXCLUDED.invoice_number,
      to_address     = EXCLUDED.to_address,
      amount         = EXCLUDED.amount,
      status         = EXCLUDED.status,
      via            = EXCLUDED.via,
      from_address   = EXCLUDED.from_address,
      error          = EXCLUDED.error,
      attempts       = invoice_dispatches.attempts + 1,
      triggered_by   = EXCLUDED.triggered_by,
      sent_at        = COALESCE(EXCLUDED.sent_at, invoice_dispatches.sent_at)`;

  return { ...result, invoice: inv.number, amount: settlement.totalAmount };
}

/** Email an invoice. An employee may send their own; admins may send anyone's. */
export async function sendInvoice(req, res) {
  if (methodNotAllowed(req, res, ['POST'])) return;
  const user = await requireUser(req, res);
  if (!user) return;

  const body = await readBody(req);
  const employeeId = body.employeeId || user.sub;
  if (employeeId !== user.sub && !canSeeFinance(user)) {
    return forbidden(res, 'You can only send your own invoice.');
  }

  const to = String(body.to || '').trim();
  if (!to.includes('@')) return badRequest(res, 'Where should the invoice go?');

  const status = mailStatus();

  const sql = db();
  const settings = await loadSettings();
  const period = resolvePeriod(body, settings.schedule.timezone, settings.payroll.periodMode, settings.schedule.weekStartsOn, settings.payroll.periodAnchor || undefined);

  const [employee] = await sql`SELECT * FROM employees WHERE id = ${employeeId}`;
  if (!employee) return notFound(res, 'No such employee.');

  // Either the sender has their own mailbox connected, or the company route has
  // to be configured. Without one of the two there is nothing to send with.
  if (!hasPersonalMail(employee) && !status.configured) {
    return badRequest(res, 'No way to send mail is set up yet. Connect your own mailbox '
      + 'under My account, or ask your admin to configure the company one.');
  }

  const result = await dispatchInvoice({
    employee, period, settings, to,
    note: body.note,
    copySelf: body.copySelf,
    triggeredBy: `manual:${user.role}`,
  });

  if (!result.sent) return json(res, 502, { error: result.reason, to, via: result.via });

  await audit(user, 'invoice.sent', 'employee', employee.id, {
    to, invoice: result.invoice, total: result.amount, via: result.via,
  });

  return ok(res, {
    sent: true,
    to,
    invoice: result.invoice,
    via: result.via,
    from: result.from || status.from,
    replyTo: result.replyTo || null,
  });
}


/**
 * The invoice as a downloadable PDF.
 *
 * Same generator as the attachment, so what someone downloads and what
 * accounting receives are the same document.
 */
export async function invoicePdf(req, res) {
  if (methodNotAllowed(req, res, ['GET'])) return;
  const user = await requireUser(req, res);
  if (!user) return;

  const q = query(req);
  const employeeId = q.employeeId || user.sub;
  if (employeeId !== user.sub && !canSeeFinance(user)) {
    return forbidden(res, 'You can only download your own invoice.');
  }

  const sql = db();
  const settings = await loadSettings();
  const period = resolvePeriod(q, settings.schedule.timezone, settings.payroll.periodMode,
    settings.schedule.weekStartsOn, settings.payroll.periodAnchor || undefined);

  const [employee] = await sql`SELECT * FROM employees WHERE id = ${employeeId}`;
  if (!employee) return notFound(res, 'No such employee.');

  // ?copy=employee is the second invoice, a second bill-to copy (disabled). Only the
  // person it belongs to may have it, and only as a download.
  const employeeCopy = q.copy === 'employee';
  if (employeeCopy && !canSeeEmployeeCopy(user, employee.id)) {
    return forbidden(res, 'This copy is only available to the employee it belongs to.');
  }

  const { inv } = await buildInvoicePayload(employee, period, settings);
  if (employeeCopy) inv.company = { ...EMPLOYEE_COPY_BILL_TO };
  const pdf = await renderInvoicePdf(inv, null);
  const filename = employeeCopy ? `${inv.number}-MaximumVapor.pdf` : `${inv.number}.pdf`;

  res.statusCode = 200;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Length', pdf.length);
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.end(pdf);
}
