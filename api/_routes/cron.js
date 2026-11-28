/**
 * The scheduled CEO report.
 *
 * Vercel Cron calls this at the end of each pay period. It builds the same
 * summary the dashboard shows and emails it to the CEO. If no mail provider is
 * configured it still returns the rendered report, so the endpoint is useful
 * (and testable) before email is wired up.
 */
import { loadSettings, audit } from '../_lib/db.js';
import { ok, json, query, methodNotAllowed, readBody, requireUser } from '../_lib/http.js';
import { sendEmail, mailStatus, mailFrom } from '../_lib/mail.js';
import { buildSummary } from './ceo.js';
import { prettyDate } from '../_lib/time.js';

function money(n, currency = 'USD') {
  return `${currency === 'USD' ? '$' : `${currency} `}${Number(n || 0).toFixed(2)}`;
}

/** A plain, readable HTML email — no external CSS, no images to be blocked. */
export function renderReportHtml(summary) {
  const c = summary.currency;
  const rows = summary.rows.map((r) => `
    <tr>
      <td style="padding:10px 12px;border-bottom:1px solid #e6eaf2;">
        <strong style="color:#0f1e42;">${escapeHtml(r.name)}</strong><br>
        <span style="color:#6b7390;font-size:12px;">${escapeHtml(r.roleTitle || r.classification || '')}</span>
      </td>
      <td style="padding:10px 12px;border-bottom:1px solid #e6eaf2;text-align:right;color:#3a4560;">
        ${r.weekdayHours.toFixed(2)}h
      </td>
      <td style="padding:10px 12px;border-bottom:1px solid #e6eaf2;text-align:right;color:#3a4560;">
        ${r.weekendHours > 0 ? `${r.weekendHours.toFixed(2)}h` : '—'}
      </td>
      <td style="padding:10px 12px;border-bottom:1px solid #e6eaf2;text-align:right;color:#6b7390;">
        ${r.absenceDeduction > 0 ? `-${money(r.absenceDeduction, c)}` : '—'}
      </td>
      <td style="padding:10px 12px;border-bottom:1px solid #e6eaf2;text-align:right;">
        <strong style="color:#0f1e42;">${money(r.totalAmount, c)}</strong>
      </td>
    </tr>`).join('');

  const pending = summary.totals.pendingWeekend > 0
    ? `<p style="margin:16px 0 0;padding:12px 14px;background:#fff7ed;border-left:3px solid #E08A00;
              color:#7c4a03;font-size:13px;border-radius:4px;">
         ${summary.totals.pendingWeekend} weekend shift${summary.totals.pendingWeekend === 1 ? '' : 's'}
         still need approval. Those hours are <strong>not</strong> included in the total above.
       </p>`
    : '';

  return `<!doctype html>
<html><body style="margin:0;padding:24px;background:#f4f6fb;
      font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <div style="max-width:640px;margin:0 auto;background:#ffffff;border-radius:14px;
              overflow:hidden;border:1px solid #e3e7ef;">
    <div style="padding:24px 28px;background:linear-gradient(135deg,#0F1E42,#003FCF);">
      <div style="color:#ffffff;font-size:20px;font-weight:700;letter-spacing:-0.3px;">Wire<span style="color:#8fb0ff">Payroll</span></div>
      <div style="color:rgba(255,255,255,.85);font-size:13px;margin-top:4px;">
        Payout summary — ${escapeHtml(summary.period.label)}
      </div>
    </div>

    <div style="padding:24px 28px;">
      <p style="margin:0 0 4px;color:#6b7390;font-size:13px;">Total to process this period</p>
      <p style="margin:0 0 20px;color:#0f1e42;font-size:32px;font-weight:700;letter-spacing:-1px;">
        ${money(summary.totals.total, c)}
      </p>

      <table style="width:100%;border-collapse:collapse;font-size:13px;">
        <thead>
          <tr style="background:#f8f9fc;">
            <th style="padding:9px 12px;text-align:left;color:#6b7390;font-weight:600;">Person</th>
            <th style="padding:9px 12px;text-align:right;color:#6b7390;font-weight:600;">Weekday</th>
            <th style="padding:9px 12px;text-align:right;color:#6b7390;font-weight:600;">Weekend</th>
            <th style="padding:9px 12px;text-align:right;color:#6b7390;font-weight:600;">Deductions</th>
            <th style="padding:9px 12px;text-align:right;color:#6b7390;font-weight:600;">Payout</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
        <tfoot>
          <tr>
            <td style="padding:12px;color:#0f1e42;font-weight:700;">
              ${summary.headcount} people
            </td>
            <td style="padding:12px;text-align:right;color:#3a4560;">
              ${summary.totals.hours.toFixed(2)}h
            </td>
            <td colspan="2"></td>
            <td style="padding:12px;text-align:right;color:#003FCF;font-weight:700;font-size:15px;">
              ${money(summary.totals.total, c)}
            </td>
          </tr>
        </tfoot>
      </table>
      ${pending}

      <p style="margin:22px 0 0;color:#6b7390;font-size:12px;line-height:1.6;">
        ${summary.period.mode === 'biweekly'
          ? 'Guaranteed base is two weeks of contract pay — (monthly × 12) ÷ 26 — reduced '
            + 'only for unapproved absence.'
          : summary.period.mode === 'weekly'
          ? 'Guaranteed base is the weekly equivalent of contract pay, reduced only for '
            + 'unapproved absence.'
          : 'Guaranteed base is contract pay ÷ 2 per period, reduced only for unapproved absence.'} Weekend hours are paid at each person's derived hourly rate once
        approved. Period ${escapeHtml(prettyDate(summary.period.start))} –
        ${escapeHtml(prettyDate(summary.period.end))}, ${escapeHtml(summary.timezone)}.
      </p>
    </div>
  </div>
</body></html>`;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

export async function periodReport(req, res) {
  if (methodNotAllowed(req, res, ['GET', 'POST'])) return;

  // Vercel Cron sends the secret as a bearer token; allow a manual admin run too.
  const secret = process.env.CRON_SECRET;
  const auth = req.headers.authorization || '';
  const fromCron = secret && auth === `Bearer ${secret}`;
  if (!fromCron) {
    const { requireUser } = await import('../_lib/http.js');
    const user = await requireUser(req, res, 'admin');
    if (!user) return;
  }

  const settings = await loadSettings();
  // Cron fires the day after a period closes, so report on the period just ended.
  const summary = await buildSummary(query(req).offset ?? '-1');
  const html = renderReportHtml(summary);

  const to = settings.company.ceoEmail || process.env.CEO_EMAIL;
  if (!to) {
    return json(res, 200, {
      sent: false,
      reason: 'No CEO email is set. Add one in Settings, or set CEO_EMAIL.',
      summary, html,
    });
  }

  const subject = `ShiftProof — ${summary.period.label}: ${
    summary.currency === 'USD' ? '$' : ''}${summary.totals.total.toFixed(2)} to process`;
  const text = [
    `ShiftProof payout summary — ${summary.period.label}`,
    `Total to process: ${money(summary.totals.total, summary.currency)}`,
    '',
    ...summary.rows.map((r) =>
      `${r.name.padEnd(24)}${r.weekdayHours.toFixed(2).padStart(7)}h weekday  `
      + `${r.weekendHours.toFixed(2).padStart(6)}h weekend  `
      + `${money(r.totalAmount, summary.currency).padStart(10)}`),
    '',
    `${summary.headcount} people, ${summary.totals.hours.toFixed(2)} hours.`,
    summary.totals.pendingWeekend
      ? `${summary.totals.pendingWeekend} weekend shift(s) still need approval and are not included.`
      : '',
  ].filter(Boolean).join('\n');

  const result = await sendEmail({ to, subject, html, text });

  await audit(
    { name: fromCron ? 'cron' : 'admin' }, 'report.period_sent', 'report', summary.period.key,
    { to, sent: result.sent, total: summary.totals.total }
  );

  return ok(res, { ...result, to, period: summary.period, totals: summary.totals, html });
}


/**
 * Send a test message to prove the mail route works, rather than finding out
 * on the 1st of the month that it does not.
 */
export async function testEmail(req, res) {
  if (methodNotAllowed(req, res, ['GET', 'POST'])) return;
  const user = await requireUser(req, res, 'admin');
  if (!user) return;

  const status = mailStatus();
  if (req.method === 'GET') return ok(res, { status });

  const body = await readBody(req);
  const settings = await loadSettings();
  const to = body.to || settings.company.ceoEmail || process.env.CEO_EMAIL;

  if (!to) {
    return json(res, 400, {
      error: 'No address to send to. Set the CEO email in Settings first.',
      status,
    });
  }
  if (!status.configured) {
    return json(res, 400, { error: status.detail, status });
  }

  const result = await sendEmail({
    to,
    subject: 'ShiftProof — test message',
    html: `<div style="font-family:system-ui,sans-serif;max-width:520px;margin:0 auto;
                 padding:24px;border:1px solid #e3e7ef;border-radius:14px">
        <div style="font-size:19px;font-weight:700;color:#0F1E42;margin-bottom:6px">Wire<span style="color:#003FCF">Payroll</span></div>
        <p style="color:#4a5470;font-size:14px;line-height:1.6">
          If you are reading this, ShiftProof can send email. The payout summary will
          arrive at this address on the 1st and the 16th.</p>
        <p style="color:#78819a;font-size:12px;margin-top:18px">
          Sent via ${status.via} from ${mailFrom()}.</p>
      </div>`,
    text: 'ShiftProof can send email. The payout summary will arrive on the 1st and the 16th.',
  });

  await audit(user, 'mail.test', 'mail', null, { to, sent: result.sent });

  return result.sent
    ? ok(res, { sent: true, to, status, ...result })
    : json(res, 502, { error: result.reason, to, status });
}


// ---------------------------------------------------------------------------
// The weekly invoice run
// ---------------------------------------------------------------------------

/**
 * Send last week's invoice for everyone to the accounting address.
 *
 * Scheduled for Thursday evening in the schedule timezone. Vercel crons fire on
 * a fixed UTC time while Pacific shifts with daylight saving, so the schedule is
 * set to a UTC time that is Thursday evening in PT year-round and the handler
 * confirms the local day before doing anything. The Hobby plan only allows one
 * run a day, which is why this is a single daily job that checks rather than an
 * hourly one that waits for the right moment.
 *
 * Invoices already sent for the period are skipped, so a re-run — or a manual
 * trigger — never sends the same invoice twice. A failed one is retried.
 */
export async function weeklyInvoices(req, res) {
  if (methodNotAllowed(req, res, ['GET', 'POST'])) return;

  const secret = process.env.CRON_SECRET;
  const auth = req.headers.authorization || '';
  const fromCron = secret && auth === `Bearer ${secret}`;

  let actor = { name: 'cron', role: 'cron' };
  if (!fromCron) {
    const user = await requireUser(req, res, 'admin');
    if (!user) return;
    actor = user;
  }

  const { db } = await import('../_lib/db.js');
  const { dispatchInvoice } = await import('./settlements.js');
  const { periodForDate, shiftPeriod, todayIn, zonedParts } = await import('../_lib/time.js');

  const sql = db();
  const settings = await loadSettings();
  const tz = settings.schedule.timezone;
  const weekStartsOn = settings.schedule.weekStartsOn ?? 1;

  // Backstop for the automatic clock-out. The app closes due shifts whenever
  // anyone looks at one, which covers almost everything; this catches the case
  // where nobody opened the app at all, and matters here in particular because
  // an invoice about to be sent should not be short a day's hours.
  const { closeDueShifts } = await import('../_lib/autoclose.js');
  const autoClosed = await closeDueShifts(sql, settings.schedule);
  const q = query(req);
  const body = req.method === 'POST' ? await readBody(req) : {};
  // Resending has to be asked for. Triggering the run by hand is for catching
  // up on what has not gone out, not for sending everyone a second copy.
  const force = q.force === '1' || body.force === true;

  // Only run on the configured day, unless a person asked for it explicitly.
  const sendDay = Number(settings.payroll?.invoiceSendDay ?? 4);   // 4 = Thursday
  const localDay = zonedParts(new Date(), tz).weekday;
  if (fromCron && localDay !== sendDay) {
    return ok(res, {
      ran: false,
      reason: `Today is not the send day in ${tz}.`,
      localDay,
      sendDay,
    });
  }

  const to = settings.company.billingEmail || process.env.CEO_EMAIL;
  if (!to) {
    return json(res, 200, {
      ran: false,
      reason: 'No billing address is set. Add one in Settings so invoices know where to go.',
    });
  }

  // The period just finished, not the one in progress. Paid every two weeks,
  // that is the last whole fortnight; the Thursday in the middle of the next
  // one finds it already sent and skips everybody.
  const today = todayIn(tz);
  const mode = settings.payroll.periodMode === 'biweekly' ? 'biweekly' : 'weekly';
  const anchor = settings.payroll.periodAnchor || undefined;
  const period = q.periodStart && q.periodEnd
    ? { start: q.periodStart, end: q.periodEnd, mode, index: 1,
        label: `${q.periodStart} to ${q.periodEnd}`,
        key: `${q.periodStart}-${mode === 'biweekly' ? 'B' : 'W'}` }
    : shiftPeriod(periodForDate(today, mode, weekStartsOn, anchor), -1, mode,
      weekStartsOn, anchor);

  const people = await sql`
    SELECT * FROM employees
     WHERE is_activated = TRUE
       AND role = 'employee' AND monthly_salary > 0
       -- Someone whose access was revoked is still paid, up to and
       -- including the payout their last days were settled in.
       AND (is_active = TRUE OR (revoked_at IS NOT NULL
            AND ${period.start} <= COALESCE(final_period_start, last_working_day)))
     ORDER BY name`;

  const already = await sql`
    SELECT employee_id, status FROM invoice_dispatches
     WHERE period_start = ${period.start} AND period_end = ${period.end}`;
  const sentAlready = new Set(already.filter((r) => r.status === 'sent').map((r) => r.employee_id));

  const results = [];
  for (const person of people) {
    if (sentAlready.has(person.id) && !force) {
      results.push({ name: person.name, status: 'skipped', reason: 'already sent' });
      continue;
    }
    try {
      const r = await dispatchInvoice({
        employee: person,
        period,
        settings,
        to,
        note: null,
        copySelf: true,
        triggeredBy: fromCron ? 'cron:weekly' : `manual:${actor.role}`,
      });
      results.push({
        name: person.name,
        status: r.sent ? 'sent' : 'failed',
        via: r.via,
        from: r.from,
        invoice: r.invoice,
        amount: r.amount,
        reason: r.sent ? undefined : r.reason,
      });
    } catch (err) {
      results.push({ name: person.name, status: 'failed', reason: err.message });
    }
  }

  const sent = results.filter((r) => r.status === 'sent').length;
  const failed = results.filter((r) => r.status === 'failed').length;

  await audit(actor, 'invoices.weekly_run', 'period', period.key,
    { to, period: period.label, sent, failed, total: people.length });

  return ok(res, {
    ran: true,
    period,
    to,
    sent,
    failed,
    skipped: results.filter((r) => r.status === 'skipped').length,
    autoClosed: autoClosed.length,
    results,
    message: failed
      ? `${sent} invoice(s) sent, ${failed} failed. Check the failures below.`
      : `${sent} invoice(s) sent to ${to} for ${period.label}.`,
  });
}

/** What has and has not been sent, for a period. */
export async function invoiceStatus(req, res) {
  if (methodNotAllowed(req, res, ['GET'])) return;
  const user = await requireUser(req, res);
  if (!user) return;

  const { db } = await import('../_lib/db.js');
  const { canSeeFinance } = await import('../_lib/auth.js');
  const { normaliseDateRows } = await import('../_lib/time.js');

  const sql = db();
  const q = query(req);

  const rows = canSeeFinance(user)
    ? await sql`
        SELECT d.*, e.name, e.emp_code, e.avatar_color
          FROM invoice_dispatches d JOIN employees e ON e.id = d.employee_id
         ORDER BY d.period_start DESC, e.name LIMIT 200`
    : await sql`
        SELECT d.*, e.name, e.emp_code, e.avatar_color
          FROM invoice_dispatches d JOIN employees e ON e.id = d.employee_id
         WHERE d.employee_id = ${user.sub}
         ORDER BY d.period_start DESC LIMIT 100`;

  return ok(res, { dispatches: normaliseDateRows(rows) });
}
