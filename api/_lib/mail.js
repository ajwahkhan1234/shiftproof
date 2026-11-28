/**
 * Outbound email.
 *
 * Brevo SMTP is the primary route, because that is what is configured. Brevo's
 * HTTP API is deliberately not used: it authenticates with an API key
 * (`xkeysib-…`), which is a different credential from the SMTP key
 * (`xsmtpsib-…`) — sending the SMTP key to the HTTP API just returns 401.
 *
 * Resend stays as a fallback so an existing RESEND_API_KEY keeps working.
 */
import nodemailer from 'nodemailer';
import { decryptSecret } from './crypto.js';

let transport = null;

/**
 * Known providers, so someone connecting their mailbox does not have to look
 * up host and port. Proton needs an SMTP token from Settings > IMAP/SMTP,
 * available on business plans; Gmail and Outlook need an app password.
 */
export const MAIL_PROVIDERS = {
  proton: {
    label: 'Proton Mail',
    host: 'smtp.protonmail.ch',
    port: 587,
    help: 'Proton Mail > Settings > All settings > IMAP/SMTP > SMTP tokens. '
      + 'Needs a Proton business plan and a custom-domain address. '
      + 'Use the token as the password, not your Proton login password.',
  },
  gmail: {
    label: 'Gmail / Google Workspace',
    host: 'smtp.gmail.com',
    port: 587,
    help: 'Google Account > Security > 2-Step Verification > App passwords. '
      + 'Use the 16-character app password, not your Google password.',
  },
  outlook: {
    label: 'Outlook / Microsoft 365',
    host: 'smtp.office365.com',
    port: 587,
    help: 'Use an app password if your account has multi-factor authentication on.',
  },
  other: {
    label: 'Something else',
    host: '',
    port: 587,
    help: 'Your provider will list an SMTP host and port, usually 587.',
  },
};

/** Build a one-off transport for a person's own mailbox. */
function personalTransport({ host, port, user, pass }) {
  return nodemailer.createTransport({
    host,
    port: Number(port) || 587,
    secure: Number(port) === 465,
    auth: { user, pass },
    connectionTimeout: 10000,
    greetingTimeout: 8000,
    socketTimeout: 15000,
  });
}

/** Does this employee row carry a usable personal mail setup? */
export function hasPersonalMail(employee) {
  return Boolean(employee?.mail_smtp_host && employee?.mail_smtp_user
    && employee?.mail_smtp_secret);
}

/**
 * Send as the employee, from their own mailbox.
 * Falls back to the company route with their address as Reply-To when they have
 * not connected one — the message still reaches the right place and replies
 * still go to them, which matters more than the envelope.
 */
export async function sendAsEmployee(employee, { to, subject, html, text, cc, attachments }) {
  const displayName = employee?.name || 'ShiftProof';

  if (hasPersonalMail(employee)) {
    const pass = decryptSecret(employee.mail_smtp_secret);
    if (!pass) {
      return {
        sent: false,
        via: 'personal',
        reason: 'Your saved mail password could not be read. Reconnect your mailbox '
          + 'under My account.',
      };
    }

    const from = employee.mail_from_address || employee.mail_smtp_user;
    try {
      const info = await personalTransport({
        host: employee.mail_smtp_host,
        port: employee.mail_smtp_port,
        user: employee.mail_smtp_user,
        pass,
      }).sendMail({
        from: `${displayName} <${from}>`,
        to,
        cc,
        subject,
        html,
        text: text || undefined,
        attachments: attachments || undefined,
      });
      return { sent: true, via: 'personal', from, id: info.messageId };
    } catch (err) {
      return { sent: false, via: 'personal', from, reason: describeSmtpError(err) };
    }
  }

  // No personal mailbox: send through the company, but make it read as theirs.
  const result = await sendEmail({
    to,
    cc,
    subject,
    html,
    text,
    attachments,
    fromName: displayName,
    replyTo: employee?.email || undefined,
  });
  return {
    ...result,
    via: result.via === 'smtp' ? 'company' : result.via,
    // Report what the recipient actually sees, not the raw envelope setting.
    from: `${displayName} <${extractAddress(mailFrom())}>`,
    replyTo: employee?.email || null,
  };
}

function smtpConfigured() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASSWORD);
}

function getTransport() {
  if (transport) return transport;

  const port = Number(process.env.SMTP_PORT) || 587;
  transport = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    // 587 is STARTTLS: connect in the clear, then upgrade. Only 465 is
    // implicit TLS. Getting this backwards is the usual cause of a hang.
    secure: port === 465,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASSWORD,
    },
    // Serverless invocations are short-lived; fail fast rather than hold the
    // function open until the platform kills it.
    connectionTimeout: 10000,
    greetingTimeout: 8000,
    socketTimeout: 15000,
  });

  return transport;
}

/** The address mail is sent from. Must be a sender Brevo has verified. */
export function mailFrom() {
  return process.env.MAIL_FROM || process.env.SMTP_FROM || 'ShiftProof <no-reply@wirepayroll.app>';
}

/** Is any mail route configured at all? */
export function mailConfigured() {
  return smtpConfigured() || Boolean(process.env.RESEND_API_KEY);
}

/** A one-line description of how mail will be sent, for the settings screen. */
export function mailStatus() {
  if (smtpConfigured()) {
    return {
      configured: true,
      via: 'smtp',
      detail: `${process.env.SMTP_HOST} as ${process.env.SMTP_USER}`,
      from: mailFrom(),
    };
  }
  if (process.env.RESEND_API_KEY) {
    return { configured: true, via: 'resend', detail: 'Resend API', from: mailFrom() };
  }
  return {
    configured: false,
    via: null,
    detail: 'No mail route is configured. Set SMTP_HOST, SMTP_USER and SMTP_PASSWORD.',
    from: mailFrom(),
  };
}

/**
 * Send one email.
 * Never throws — returns { sent, reason } so a failed report does not take
 * down the request that triggered it.
 */
export async function sendEmail({ to, subject, html, text, cc, fromName, replyTo, attachments }) {
  if (!to) return { sent: false, reason: 'No recipient address.' };

  // The envelope address has to stay one the provider has verified, or the
  // message is rejected or spam-filed. Only the display name changes.
  const from = fromName
    ? `${fromName} <${extractAddress(mailFrom())}>`
    : mailFrom();

  if (smtpConfigured()) {
    try {
      const info = await getTransport().sendMail({
        from,
        to,
        cc,
        replyTo,
        subject,
        html,
        text: text || undefined,
        attachments: attachments || undefined,
      });
      return { sent: true, via: 'smtp', id: info.messageId };
    } catch (err) {
      return { sent: false, via: 'smtp', reason: describeSmtpError(err) };
    }
  }

  if (process.env.RESEND_API_KEY) {
    try {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from, to: [to], subject, html,
          ...(cc ? { cc: [cc] } : {}),
          ...(replyTo ? { reply_to: replyTo } : {}),
          ...(attachments?.length ? {
            attachments: attachments.map((a) => ({
              filename: a.filename,
              content: Buffer.isBuffer(a.content)
                ? a.content.toString('base64') : a.content,
            })),
          } : {}),
        }),
      });
      if (!response.ok) {
        return { sent: false, via: 'resend', reason: `Resend returned ${response.status}.` };
      }
      return { sent: true, via: 'resend' };
    } catch (err) {
      return { sent: false, via: 'resend', reason: err.message };
    }
  }

  return {
    sent: false,
    reason: 'No mail route is configured. Add the SMTP settings to the environment.',
  };
}

/** 'Name <a@b.c>' -> 'a@b.c'. */
function extractAddress(value) {
  const m = /<([^>]+)>/.exec(String(value));
  return m ? m[1] : String(value).trim();
}

/** Check a personal mailbox works, without sending anything to anyone else. */
export async function verifyPersonalMail({ host, port, user, pass }) {
  try {
    await personalTransport({ host, port, user, pass }).verify();
    return { ok: true };
  } catch (err) {
    return { ok: false, reason: describeSmtpError(err) };
  }
}

/** Turn an SMTP failure into something an operator can act on. */
function describeSmtpError(err) {
  const code = err?.responseCode || err?.code;

  if (code === 'EAUTH' || code === 535) {
    return 'The mail server rejected the login. Providers want an app-specific '
      + 'credential here, not your normal password: an SMTP token for Proton, an app '
      + 'password for Gmail or Outlook, the xsmtpsib- key for Brevo.';
  }
  if (code === 'ETIMEDOUT' || code === 'ECONNECTION' || code === 'ESOCKET') {
    return 'Could not reach the mail server. Check SMTP_HOST and SMTP_PORT.';
  }
  if (code === 553 || code === 550) {
    return 'The sender address was refused. MAIL_FROM has to be an address verified '
      + 'in Brevo under Senders.';
  }
  return err?.message || 'The mail server refused the message.';
}
