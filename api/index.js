/**
 * Single API entry point.
 *
 * Everything under /api/* lands here and is dispatched to a route module in
 * _routes/. One serverless function instead of twenty keeps us inside the
 * Vercel function limit and means one cold start warms the whole API.
 *
 * Routing is done by an explicit rewrite in vercel.json (/api/(.*) -> /api?path=$1)
 * rather than a [...path] dynamic route: with `outputDirectory` set, Vercel did
 * not register the catch-all, and multi-segment paths 404'd at the edge while
 * single-segment ones arrived with no path at all. The rewrite is deterministic.
 */
import { json, notFound, handler } from './_lib/http.js';

import * as auth from './_routes/auth.js';
import * as employees from './_routes/employees.js';
import * as clock from './_routes/clock.js';
import * as roster from './_routes/roster.js';
import * as entries from './_routes/entries.js';
import * as leaves from './_routes/leaves.js';
import * as settlements from './_routes/settlements.js';
import * as admin from './_routes/admin.js';
import * as ceo from './_routes/ceo.js';
import * as cron from './_routes/cron.js';
import * as notes from './_routes/notes.js';
import * as geo from './_routes/geo.js';
import * as documents from './_routes/documents.js';
import * as mailboxRoute from './_routes/mailbox.js';
import * as avatarRoute from './_routes/avatar.js';
import * as ownInvoices from './_routes/own-invoices.js';
import * as readApi from './_routes/read.js';
import * as chain from './_routes/chain.js';
import * as party from './_routes/party.js';

const ROUTES = {
  // auth + onboarding
  'auth/login': auth.login,
  'auth/logout': auth.logout,
  'auth/me': auth.me,
  'auth/invite': auth.readInvite,
  'auth/onboard': auth.onboard,
  'auth/change-password': auth.changePassword,
  'auth/set-pin': auth.setOwnPin,
  'auth/mailbox': mailboxRoute.mailbox,
  'auth/avatar': avatarRoute.manage,
  'avatar': avatarRoute.serve,
  'setup': auth.setup,

  // people
  'employees': employees.collection,
  'employees/detail': employees.detail,
  'employees/revoke': employees.revoke,
  'employees/restore': employees.restore,

  // time clock + roster
  'clock': clock.clockAction,
  'clock/lookup': clock.lookup,
  'roster': roster.roster,

  // timesheets
  'entries': entries.collection,
  'entries/detail': entries.detail,

  // leave
  'leaves': leaves.collection,
  'leaves/detail': leaves.detail,

  // late arrivals and missed clock-ins
  'notes': notes.collection,
  'notes/detail': notes.detail,

  // location
  'geo': geo.locate,
  'team/map': geo.teamMap,

  // identity documents
  'documents': documents.collection,
  'documents/detail': documents.detail,

  // money
  'settlements': settlements.list,
  'settlements/detail': settlements.detail,
  'settlements/approve': settlements.approve,
  'settlements/invoice': settlements.invoice,
  'settlements/invoice-pdf': settlements.invoicePdf,
  'settlements/send-invoice': settlements.sendInvoice,
  'own-invoices': ownInvoices.collection,
  'own-invoices/detail': ownInvoices.detail,
  'own-invoices/file/detail': ownInvoices.file,

  // admin-only tooling
  'admin/invite': admin.issueInvite,
  'admin/reset-pin': admin.resetPin,
  'admin/weekend': admin.weekend,
  'admin/settings': admin.settings,
  'admin/audit': admin.auditTrail,
  'admin/cover': admin.coverEveryone,

  // executive
  'ceo/summary': ceo.summary,

  // read-only, API key instead of a session
  'v1/summary': readApi.summary,

  // ShiftProof: on-chain wages (ONCHAIN_MODE)
  'chain/config': chain.config,
  'chain/wallet': chain.wallet,
  'chain/me': chain.me,
  'chain/prepare': chain.prepare,
  'chain/submit': chain.submit,
  'chain/overview': chain.overview,
  'chain/sync': chain.sync,
  'chain/simulate': chain.simulate,
  'chain/arbiter/disputes': chain.arbiterDisputes,
  'chain/arbiter/resolve': chain.arbiterResolve,

  // Payday Panic: solo game + party mode (demo employer, demo sites, guest wallets only)
  'game/config': party.gameConfig,
  'game/guest': party.guest,
  'game/me': party.gameMe,
  'game/level': party.gameLevel,
  'game/proof': party.gameProofRoute,
  'game/prepare': party.gamePrepare,
  'game/submit': party.gameSubmit,
  'game/trick': party.gameTrick,
  'party/verify': party.partyVerify,
  'party/start': party.partyStart,
  'party/state': party.partyState,
  'party/join': party.partyJoin,
  'party/me': party.partyMe,
  'party/trick': party.partyTrick,
  'party/end': party.partyEnd,

  // scheduled
  'cron/period-report': cron.periodReport,
  'cron/weekly-invoices': cron.weeklyInvoices,
  'invoices/status': cron.invoiceStatus,
  'admin/test-email': cron.testEmail,
};

/**
 * The requested route, however this platform chose to deliver it: the `path`
 * query param set by the rewrite, a [...path] param, or the raw URL locally.
 */
function routeSegments(req) {
  const raw = req.query?.path;
  if (Array.isArray(raw)) return raw.filter(Boolean);
  if (typeof raw === 'string' && raw) return raw.split('/').filter(Boolean);

  const url = new URL(req.url || '/', 'http://localhost');
  const fromQuery = url.searchParams.get('path');
  if (fromQuery) return fromQuery.split('/').filter(Boolean);

  return url.pathname.replace(/^\/api\/?/, '').split('/').filter(Boolean);
}

export default handler(async (req, res) => {
  const segments = routeSegments(req);
  let route = segments.join('/');

  // /api/employees/<id> -> the 'employees/detail' handler with req.params.id
  req.params = {};
  if (!ROUTES[route] && segments.length >= 2) {
    const [head, id, ...rest] = segments;
    const candidate = [head, ...rest, 'detail'].join('/');
    if (ROUTES[candidate]) {
      req.params.id = id;
      route = candidate;
    }
  }

  const fn = ROUTES[route];
  if (!fn) return notFound(res, `No API route for /${route}`);

  if (!process.env.DATABASE_URL) {
    return json(res, 503, {
      error: 'The database is not configured. Set DATABASE_URL in the environment.',
    });
  }

  return fn(req, res);
});
