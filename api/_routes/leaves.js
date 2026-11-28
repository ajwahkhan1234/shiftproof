/**
 * Leave requests.
 *
 * Leave matters to money: an approved *paid* leave day is the one thing that
 * stops a missing clock-in from being treated as an unapproved absence and
 * deducted from the guaranteed base.
 */
import { db, audit } from '../_lib/db.js';
import { normaliseDates, normaliseDateRows } from '../_lib/time.js';
import { isAdmin, canSeeFinance } from '../_lib/auth.js';
import {
  ok, created, badRequest, forbidden, notFound, readBody, query, methodNotAllowed, requireUser,
} from '../_lib/http.js';

export async function collection(req, res) {
  if (methodNotAllowed(req, res, ['GET', 'POST'])) return;
  const user = await requireUser(req, res);
  if (!user) return;
  const sql = db();

  if (req.method === 'GET') {
    const q = query(req);
    const scope = canSeeFinance(user) && q.scope === 'all' ? 'all' : 'own';
    const rows = scope === 'all'
      ? await sql`
          SELECT l.*, e.name, e.emp_code, e.avatar_color
            FROM leaves l JOIN employees e ON e.id = l.employee_id
           ORDER BY l.status = 'pending' DESC, l.start_date DESC`
      : await sql`
          SELECT l.*, e.name, e.emp_code, e.avatar_color
            FROM leaves l JOIN employees e ON e.id = l.employee_id
           WHERE l.employee_id = ${user.sub}
           ORDER BY l.start_date DESC`;
    return ok(res, { leaves: normaliseDateRows(rows) });
  }

  const body = await readBody(req);
  const startDate = body.startDate;
  const endDate = body.endDate || body.startDate;

  if (!/^\d{4}-\d{2}-\d{2}$/.test(startDate || '')) return badRequest(res, 'A start date is required.');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate || '')) return badRequest(res, 'An end date is required.');
  if (endDate < startDate) return badRequest(res, 'The end date cannot be before the start date.');
  if (!String(body.reason || '').trim()) return badRequest(res, 'Give a reason for the leave.');

  // Exactly three handlings; anything else is not a payroll outcome.
  const handling = ['unpaid', 'makeup', 'paid'].includes(body.handling) ? body.handling : 'paid';

  if (handling === 'makeup' && !/^\d{4}-\d{2}-\d{2}$/.test(body.makeupDate || '')) {
    return badRequest(res, 'Say which day you will work instead.');
  }

  // Only an admin can file leave for someone else, or pre-approve it.
  const employeeId = isAdmin(user) && body.employeeId ? body.employeeId : user.sub;

  // Unpaid absence costs the person, not the company, so it needs no approval
  // and takes effect immediately. The other two do need a decision.
  const status = handling === 'unpaid'
    ? 'approved'
    : (isAdmin(user) && body.status === 'approved' ? 'approved' : 'pending');

  const isPaid = handling !== 'unpaid';
  const autoApproved = status === 'approved';

  const [row] = await sql`
    INSERT INTO leaves (employee_id, start_date, end_date, leave_type, reason,
                        is_paid, handling, makeup_date, status, reviewed_by, reviewed_at)
    VALUES (${employeeId}, ${startDate}, ${endDate},
            ${body.leaveType || 'personal'}, ${String(body.reason).trim()},
            ${isPaid}, ${handling}, ${handling === 'makeup' ? body.makeupDate : null},
            ${status},
            ${autoApproved ? user.sub : null},
            ${autoApproved ? new Date().toISOString() : null})
    RETURNING *`;

  await audit(user, 'leave.requested', 'leave', row.id,
    { employeeId, startDate, endDate, handling });
  return created(res, { leave: normaliseDates(row) });
}

export async function detail(req, res) {
  if (methodNotAllowed(req, res, ['PATCH', 'DELETE'])) return;
  const user = await requireUser(req, res);
  if (!user) return;

  const sql = db();
  const id = req.params.id;
  const [leave] = await sql`SELECT * FROM leaves WHERE id = ${id}`;
  if (!leave) return notFound(res, 'No such leave request.');

  if (req.method === 'DELETE') {
    const isOwnPending = leave.employee_id === user.sub && leave.status === 'pending';
    if (!isAdmin(user) && !isOwnPending) {
      return forbidden(res, 'You can only withdraw your own pending request.');
    }
    await sql`DELETE FROM leaves WHERE id = ${id}`;
    await audit(user, 'leave.withdrawn', 'leave', id, null);
    return ok(res, { ok: true });
  }

  if (!isAdmin(user)) return forbidden(res, 'Only an admin can approve leave.');

  const body = await readBody(req);
  const status = ['approved', 'rejected', 'pending'].includes(body.status) ? body.status : null;
  if (!status) return badRequest(res, 'Set the status to approved, rejected or pending.');

  const handling = ['unpaid', 'makeup', 'paid'].includes(body.handling)
    ? body.handling : leave.handling;

  const [row] = await sql`
    UPDATE leaves SET
      status      = ${status},
      handling    = ${handling},
      is_paid     = ${handling !== 'unpaid'},
      review_note = ${body.reviewNote || null},
      reviewed_by = ${user.sub},
      reviewed_at = now()
    WHERE id = ${id} RETURNING *`;

  await audit(user, `leave.${status}`, 'leave', id, { isPaid: row.is_paid });
  return ok(res, { leave: normaliseDates(row) });
}
