/**
 * The invoice as a PDF.
 *
 * Drawn directly rather than rendered from the HTML. Printing HTML would mean
 * shipping headless Chrome into a serverless function — tens of megabytes and
 * seconds of cold start, to reproduce a layout we already control. Drawing it
 * gives a small, fast, vector PDF whose text can be selected and searched,
 * which a screenshot of a web page cannot.
 *
 * This is the only PDF generator in the app, so the file someone downloads and
 * the file attached to the email are byte-for-byte the same document.
 */
import PDFDocument from 'pdfkit';
import { finalPayNote } from './payroll.js';
import { prettyDate } from './time.js';

const INK = '#0f1e42';
const MUTED = '#6b7390';
const LINE = '#e3e7ef';
const BRAND = '#003fcf';
const MONEY = '#0f1e42';
const NAVY = '#0f1e42';

/** A second bill-to copy. Disabled in ShiftProof (canSeeEmployeeCopy is always false). */
export const EMPLOYEE_COPY_BILL_TO = {
  name: '',
  legalName: '',
  address: '',
};

/** Only the person the invoice belongs to, and never the CEO. */
export const canSeeEmployeeCopy = () => false;

const PAGE = 56;          // margin
const WIDTH = 595.28;     // A4 points

function money(n, currency = 'USD') {
  const value = Number(n || 0);
  const symbol = { USD: '$', GBP: '£', EUR: '€' }[currency];
  const body = `${Math.abs(value).toFixed(2)}`;
  const sign = value < 0 ? '-' : '';
  return symbol ? `${sign}${symbol}${body}` : `${sign}${currency} ${body}`;
}

/** 'YYYY-MM-DD' -> '11 September 2026'. */
function longDate(value) {
  if (!value) return '';
  const [y, m, d] = String(value).slice(0, 10).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString('en-GB', {
    timeZone: 'UTC', day: 'numeric', month: 'long', year: 'numeric',
  });
}

/**
 * @param {object} inv  The invoice payload used by the email and the screen.
 * @param {string} note Optional message from the sender.
 * @returns {Promise<Buffer>}
 */
export function renderInvoicePdf(inv, note = null) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({
      size: 'A4',
      margin: PAGE,
      info: {
        Title: `Invoice ${inv.number}`,
        Author: inv.contractor.name,
        Subject: `${inv.period.label} — ${inv.contractor.name}`,
        Creator: 'ShiftProof',
      },
    });

    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const s = inv.settlement;
    const c = inv.currency;
    const right = WIDTH - PAGE;
    const inner = right - PAGE;

    // ── Header band ──────────────────────────────────────────────
    doc.rect(0, 0, WIDTH, 96).fill(NAVY);
    // The wordmark: "Wire" in white, "Payroll" in the logo blue lifted for the navy band.
    doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(22).text('Wire', PAGE, 30, { continued: true })
      .fillColor('#6f9bff').text('Payroll');
    doc.font('Helvetica').fontSize(10).fillColor('#c8d7f8')
      .text('Contractor settlement statement', PAGE, 58);

    doc.font('Helvetica-Bold').fontSize(13).fillColor('#ffffff')
      .text(inv.number, PAGE, 30, { width: inner, align: 'right' });
    doc.font('Helvetica').fontSize(9.5).fillColor('#c8d7f8')
      .text(`Issued ${longDate(inv.issuedOn)}`, PAGE, 50, { width: inner, align: 'right' })
      .text(inv.period.label, PAGE, 64, { width: inner, align: 'right' });

    let y = 130;

    // ── Parties ──────────────────────────────────────────────────
    const col = inner / 2;

    doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(8).text('BILL TO', PAGE, y, {
      characterSpacing: 1,
    });
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(11.5)
      .text(inv.company.legalName || inv.company.name || 'ShiftProof', PAGE, y + 14, { width: col - 20 });
    // Each typed line stays its own line — an address is not one long string
    // to be wrapped wherever it happens to run out of room.
    const address = String(inv.company.address || '')
      .split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    if (address.length) {
      doc.fillColor(MUTED).font('Helvetica').fontSize(9.5)
        .text(address.join('\n'), PAGE, y + 30, { width: col - 20, lineGap: 2 });
    }

    doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(8)
      .text('FROM', PAGE + col, y, { characterSpacing: 1 });
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(11.5)
      .text(inv.contractor.name, PAGE + col, y + 14, { width: col });
    doc.fillColor(MUTED).font('Helvetica').fontSize(9.5)
      .text(
        [inv.contractor.roleTitle, inv.contractor.empCode].filter(Boolean).join(' · '),
        PAGE + col, y + 30, { width: col }
      );
    if (inv.contractor.address) {
      doc.text(inv.contractor.address, PAGE + col, y + 44, { width: col, lineGap: 2 });
    }

    y = Math.max(doc.y, y + 74) + 18;

    // ── Sender's note ────────────────────────────────────────────
    if (note) {
      const noteHeight = doc.heightOfString(note, { width: inner - 24, lineGap: 2 }) + 20;
      doc.rect(PAGE, y, inner, noteHeight).fill('#eaf0fd');
      doc.rect(PAGE, y, 3, noteHeight).fill(BRAND);
      doc.fillColor('#0a2a7a').font('Helvetica').fontSize(9.5)
        .text(note, PAGE + 14, y + 10, { width: inner - 24, lineGap: 2 });
      y += noteHeight + 18;
    }

    // ── Line items ───────────────────────────────────────────────
    const lines = [
      ['Guaranteed base',
        `${inv.period.label} · ${inv.period.mode === 'weekly'
          ? '(monthly x 12) / 52' : inv.period.mode === 'biweekly'
          ? '(monthly x 12) / 26' : 'contract pay / 2'}${s.notStartedDays
          ? ` · from start date, ${s.notStartedDays} earlier day${s.notStartedDays === 1 ? '' : 's'} not counted` : ''}${
          finalPayNote(s, (d) => prettyDate(d, { weekday: false, year: false }))}`,
        money(s.guaranteedAmount, c)],
    ];
    if (s.absenceDeduction) {
      lines.push(['Unapproved absence',
        `${s.absentDays} day${s.absentDays === 1 ? '' : 's'} at ${money(s.dailyRate, c)}`,
        `-${money(s.absenceDeduction, c)}`]);
    }
    if (s.weekendAmount) {
      lines.push(['Approved weekend work',
        `${Number(s.weekendHours).toFixed(2)}h at ${money(s.rates.hourlyRate, c)} an hour`,
        money(s.weekendAmount, c)]);
    }
    if (s.carriedWeekendAmount) {
      lines.push(['Weekend work carried forward',
        `${Number(s.carriedWeekendHours).toFixed(2)}h from an already-settled week`,
        money(s.carriedWeekendAmount, c)]);
    }
    if (s.adjustment) {
      lines.push(['Adjustment', s.adjustmentNote || 'Manual adjustment',
        `${s.adjustment > 0 ? '' : '-'}${money(Math.abs(s.adjustment), c)}`]);
    }

    const amountX = right - 90;
    const basisX = PAGE + 190;

    doc.rect(PAGE, y, inner, 24).fill('#f8f9fc');
    doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(8.5)
      .text('ITEM', PAGE + 12, y + 8)
      .text('BASIS', basisX, y + 8)
      .text('AMOUNT', amountX, y + 8, { width: 78, align: 'right' });
    y += 24;

    for (const [label, basis, amount] of lines) {
      const h = Math.max(
        doc.heightOfString(basis, { width: amountX - basisX - 14 }),
        12
      ) + 16;

      doc.fillColor(INK).font('Helvetica-Bold').fontSize(10)
        .text(label, PAGE + 12, y + 7, { width: basisX - PAGE - 20 });
      doc.fillColor(MUTED).font('Helvetica').fontSize(9)
        .text(basis, basisX, y + 8, { width: amountX - basisX - 14 });
      doc.fillColor(INK).font('Helvetica').fontSize(10)
        .text(amount, amountX, y + 7, { width: 78, align: 'right' });

      y += h;
      doc.moveTo(PAGE, y).lineTo(right, y).strokeColor(LINE).lineWidth(0.5).stroke();
    }

    // ── Total ────────────────────────────────────────────────────
    y += 16;
    doc.rect(PAGE, y, inner, 52).fill('#e8ecf5');
    doc.fillColor(INK).font('Helvetica-Bold').fontSize(11)
      .text('Total payable', PAGE + 16, y + 20);
    doc.fillColor(MONEY).font('Helvetica-Bold').fontSize(20)
      .text(money(s.totalAmount, c), amountX - 60, y + 14, { width: 138, align: 'right' });
    y += 52 + 26;

    // ── Wire details ─────────────────────────────────────────────
    doc.fillColor(MUTED).font('Helvetica-Bold').fontSize(8)
      .text('WIRE TO', PAGE, y, { characterSpacing: 1 });
    y += 16;

    const pairs = [
      ['Bank', inv.wire.bankName],
      ['Account holder', inv.wire.accountHolder],
      ['Account number', inv.wire.accountNumber],
      ['IBAN', inv.wire.iban],
      ['SWIFT / BIC', inv.wire.swift],
      ['Currency', inv.wire.accountCurrency],
    ];

    for (const [label, value] of pairs) {
      doc.fillColor(MUTED).font('Helvetica').fontSize(9.5).text(label, PAGE, y, { width: 110 });
      doc.fillColor(INK).font('Helvetica-Bold').fontSize(9.5)
        .text(value || '—', PAGE + 120, y, { width: inner - 120 });
      y += 16;
    }

    // ── Payment ──────────────────────────────────────────────────
    // Only once it has actually gone out. On an unpaid invoice this block
    // would read as a claim that it had.
    if (s.status === 'paid') {
      y += 10;
      const paidLine = s.paymentReference
        ? `Paid${s.paidOn ? ` on ${longDate(s.paidOn)}` : ''} · bank reference `
          + `${s.paymentReference}`
        : `Paid${s.paidOn ? ` on ${longDate(s.paidOn)}` : ''}.`;
      const h = doc.heightOfString(paidLine, { width: inner - 28 }) + 20;
      doc.rect(PAGE, y, inner, h).fill('#eaf7f0');
      doc.fillColor('#0f5f36').font('Helvetica-Bold').fontSize(9.5)
        .text(paidLine, PAGE + 14, y + 10, { width: inner - 28 });
      y += h;
    }

    // ── Footnote ─────────────────────────────────────────────────
    y += 14;
    doc.moveTo(PAGE, y).lineTo(right, y).strokeColor(LINE).lineWidth(0.5).stroke();
    y += 12;

    let footer = `Hours are drawn from PIN clock records for ${inv.period.label}. `
      + 'Weekday overtime is not compensated. Weekend hours are paid at the contractor’s '
      + 'derived hourly rate only where the shift was approved.';
    if (s.pendingWeekendCount) {
      footer += ` ${s.pendingWeekendCount} weekend shift(s) awaiting approval are not included.`;
    }

    doc.fillColor(MUTED).font('Helvetica').fontSize(8.5)
      .text(footer, PAGE, y, { width: inner, lineGap: 2 });

    doc.end();
  });
}
