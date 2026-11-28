/**
 * What goes in the bank's own boxes.
 *
 * A wire form asks for two things this app already knows: a reference number
 * and a line saying what the money is for. Typing them by hand is where a
 * payment picks up a typo that nobody notices until the person it was owed to
 * says it never arrived, so both are built here, once, and copied.
 *
 * Banks are unkind to this field. SWIFT's remittance line is four rows of 35
 * characters, plenty of domestic forms are shorter still, and anything outside
 * plain ASCII is liable to come out the far end as a question mark. So the memo
 * is deliberately dull: no dashes that aren't hyphens, no accents, no currency
 * symbols, and short enough to survive.
 */

const MEMO_LIMIT = 140;

/**
 * The invoice number for a period. Deterministic, so a draft shows the same
 * number it will be issued under — the memo can be copied before anyone has
 * pressed Approve.
 */
export function buildInvoiceNumber(period, employee) {
  const code = String(employee.emp_code || '').replace(/\D/g, '') || '000';
  const compact = String(period.start).replace(/-/g, '');
  if (period.mode === 'biweekly') return `PP-${compact}-B-${code}`;
  return period.mode === 'weekly'
    ? `PP-${compact}-W-${code}`
    : `PP-${compact.slice(0, 6)}-${period.index}-${code}`;
}

/** Strip a string down to what a bank form will not mangle. */
function plain(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')      // drop combining accents
    .replace(/[‐-―]/g, '-')     // en/em dashes -> hyphen
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[^\x20-\x7e]/g, '')         // anything still non-ASCII
    .replace(/\s+/g, ' ')
    .trim();
}

/** '2026-08-31' -> '31Aug26'. Compact because the field is small. */
function shortDate(value) {
  const [y, m, d] = String(value).slice(0, 10).split('-').map(Number);
  const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][m - 1] || '';
  return `${String(d).padStart(2, '0')}${month}${String(y).slice(2)}`;
}

/**
 * The line to paste into the bank's memo box.
 *
 *   Zaterro Inc contractor services 31Aug26-06Sep26 inv PP-20260831-W-101 Ajwa Malik
 *
 * Ordered so that the part most worth keeping survives the truncation: who is
 * paying and what for, then the invoice number, then the name. If a bank cuts
 * the field short, what is left still identifies the payment.
 */
export function buildWireMemo({ invoiceNumber, employee, period, company }) {
  const payer = plain(company?.legalName || company?.name || 'ShiftProof')
    .replace(/[.,]/g, '');
  const parts = [
    payer,
    'contractor services',
    `${shortDate(period.start)}-${shortDate(period.end)}`,
    `inv ${plain(invoiceNumber)}`,
    plain(employee.name),
  ];

  let memo = parts.join(' ');
  if (memo.length > MEMO_LIMIT) {
    // Drop the name first — the invoice number already identifies the payee.
    memo = parts.slice(0, -1).join(' ');
  }
  return memo.slice(0, MEMO_LIMIT);
}
