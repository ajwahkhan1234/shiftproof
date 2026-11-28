-- ============================================================================
-- PayPoint — Workforce Management & Payroll Settlement Portal
-- PostgreSQL schema (Neon, PG 18)
--
-- Pay model:
--   * Guaranteed base per semi-monthly period = monthly_salary / 2
--     (period 1 = 1st–15th, period 2 = 16th–end of month)
--   * Guarantee is reduced for unapproved absences only
--   * Weekend hours are paid hourly, derived from contract pay, and only
--     after an admin approves the shift
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- Organisation settings (single row keyed by `key`)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS app_settings (
  key         TEXT PRIMARY KEY,
  value       JSONB       NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- People. Admin creates every row; the employee only completes it via invite.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS employees (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  emp_code              TEXT UNIQUE NOT NULL,
  name                  TEXT NOT NULL,
  email                 TEXT UNIQUE NOT NULL,
  role                  TEXT NOT NULL DEFAULT 'employee'
                          CHECK (role IN ('employee','admin','ceo')),
  classification        TEXT DEFAULT 'junior'
                          CHECK (classification IN ('junior','senior','other')),
  role_title            TEXT,

  -- Contract pay. Admin-set, never writable or visible by the employee.
  monthly_salary        NUMERIC(12,2) NOT NULL DEFAULT 0,
  currency              TEXT NOT NULL DEFAULT 'USD',

  -- Credentials
  password_hash         TEXT,
  pin_hash              TEXT,                 -- scrypt(pin)
  pin_lookup            TEXT UNIQUE,          -- HMAC(pin, APP_SECRET), O(1) identification
  pin_failed_attempts   INT NOT NULL DEFAULT 0,
  pin_locked_until      TIMESTAMPTZ,

  -- Personal / location
  city_location         TEXT,
  lat                   DOUBLE PRECISION,
  lng                   DOUBLE PRECISION,
  residential_address   TEXT,
  govt_id_number        TEXT,
  phone                 TEXT,

  -- Bank / wire
  bank_name             TEXT,
  bank_branch           TEXT,
  account_holder        TEXT,
  account_number        TEXT,
  routing_number        TEXT,
  iban                  TEXT,
  swift_code            TEXT,
  account_type          TEXT,
  account_currency      TEXT DEFAULT 'PKR',
  payment_method        TEXT DEFAULT 'Bank Wire Transfer',
  payment_notes         TEXT,

  -- Schedule overrides
  break_minutes         INT NOT NULL DEFAULT 40,

  is_activated          BOOLEAN NOT NULL DEFAULT FALSE,
  is_active             BOOLEAN NOT NULL DEFAULT TRUE,
  avatar_color          TEXT,
  created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS employees_role_idx   ON employees (role);
CREATE INDEX IF NOT EXISTS employees_active_idx ON employees (is_active);

-- ---------------------------------------------------------------------------
-- Single-use, expiring onboarding links
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS invites (
  token        TEXT PRIMARY KEY,
  employee_id  UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  created_by   UUID REFERENCES employees(id),
  expires_at   TIMESTAMPTZ NOT NULL,
  used_at      TIMESTAMPTZ,
  revoked_at   TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS invites_employee_idx ON invites (employee_id);

-- ---------------------------------------------------------------------------
-- Shifts. One row per employee per work_date (work_date is in schedule TZ).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS time_entries (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id          UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  work_date            DATE NOT NULL,
  shift_type           TEXT NOT NULL DEFAULT 'weekday'
                         CHECK (shift_type IN ('weekday','weekend')),
  entry_type           TEXT NOT NULL DEFAULT 'shift'
                         CHECK (entry_type IN ('shift','leave')),

  clock_in             TIMESTAMPTZ,
  clock_out            TIMESTAMPTZ,
  break_seconds        INT NOT NULL DEFAULT 0,
  break_open_at        TIMESTAMPTZ,          -- non-null while a break is running

  gross_hours          NUMERIC(6,3) NOT NULL DEFAULT 0,
  paid_hours           NUMERIC(6,3) NOT NULL DEFAULT 0,

  is_late              BOOLEAN NOT NULL DEFAULT FALSE,
  late_minutes         INT NOT NULL DEFAULT 0,
  late_reason          TEXT,

  -- Weekend gate (spec 2.4): reason required at clock-in, proof at clock-out
  weekend_reason       TEXT,
  weekend_proof        TEXT,
  weekend_status       TEXT CHECK (weekend_status IN ('pending','approved','rejected')),
  weekend_reviewed_by  UUID REFERENCES employees(id),
  weekend_reviewed_at  TIMESTAMPTZ,
  weekend_review_note  TEXT,

  status_note          TEXT,
  notes                TEXT,
  city_location        TEXT,
  lat                  DOUBLE PRECISION,
  lng                  DOUBLE PRECISION,
  source               TEXT NOT NULL DEFAULT 'pin',

  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS time_entries_emp_date_idx ON time_entries (employee_id, work_date);
CREATE INDEX IF NOT EXISTS time_entries_date_idx     ON time_entries (work_date);
CREATE INDEX IF NOT EXISTS time_entries_weekend_idx  ON time_entries (weekend_status)
  WHERE weekend_status IS NOT NULL;

-- Individual break spans, so real break length is captured rather than assumed
CREATE TABLE IF NOT EXISTS break_periods (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  entry_id    UUID NOT NULL REFERENCES time_entries(id) ON DELETE CASCADE,
  started_at  TIMESTAMPTZ NOT NULL,
  ended_at    TIMESTAMPTZ,
  seconds     INT
);

CREATE INDEX IF NOT EXISTS break_periods_entry_idx ON break_periods (entry_id);

-- ---------------------------------------------------------------------------
-- Leave. Approved + paid leave protects the guarantee from absence deduction.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS leaves (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id  UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  start_date   DATE NOT NULL,
  end_date     DATE NOT NULL,
  leave_type   TEXT NOT NULL DEFAULT 'personal',
  reason       TEXT,
  is_paid      BOOLEAN NOT NULL DEFAULT TRUE,
  status       TEXT NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending','approved','rejected')),
  reviewed_by  UUID REFERENCES employees(id),
  reviewed_at  TIMESTAMPTZ,
  review_note  TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS leaves_emp_idx   ON leaves (employee_id);
CREATE INDEX IF NOT EXISTS leaves_range_idx ON leaves (start_date, end_date);

-- ---------------------------------------------------------------------------
-- Semi-monthly settlements (the payout record + invoice source)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS settlements (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id        UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  period_start       DATE NOT NULL,
  period_end         DATE NOT NULL,

  guaranteed_amount  NUMERIC(12,2) NOT NULL DEFAULT 0,
  absent_days        NUMERIC(5,2)  NOT NULL DEFAULT 0,
  absence_deduction  NUMERIC(12,2) NOT NULL DEFAULT 0,
  weekend_hours      NUMERIC(8,2)  NOT NULL DEFAULT 0,
  weekend_amount     NUMERIC(12,2) NOT NULL DEFAULT 0,
  adjustment         NUMERIC(12,2) NOT NULL DEFAULT 0,
  adjustment_note    TEXT,
  total_amount       NUMERIC(12,2) NOT NULL DEFAULT 0,
  hourly_rate        NUMERIC(10,4) NOT NULL DEFAULT 0,

  status             TEXT NOT NULL DEFAULT 'draft'
                       CHECK (status IN ('draft','approved','paid')),
  invoice_number     TEXT,
  snapshot           JSONB,

  approved_by        UUID REFERENCES employees(id),
  approved_at        TIMESTAMPTZ,
  paid_at            TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),

  UNIQUE (employee_id, period_start, period_end)
);

CREATE INDEX IF NOT EXISTS settlements_period_idx ON settlements (period_start, period_end);

-- ---------------------------------------------------------------------------
-- Brute-force protection for the PIN pad (no employee attribution on failure)
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS pin_attempts (
  id           BIGSERIAL PRIMARY KEY,
  ip           TEXT,
  succeeded    BOOLEAN NOT NULL DEFAULT FALSE,
  attempted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS pin_attempts_ip_idx ON pin_attempts (ip, attempted_at DESC);

-- ---------------------------------------------------------------------------
-- Audit trail for anything that moves money or changes access
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS audit_log (
  id          BIGSERIAL PRIMARY KEY,
  actor_id    UUID REFERENCES employees(id),
  actor_name  TEXT,
  action      TEXT NOT NULL,
  target_type TEXT,
  target_id   TEXT,
  detail      JSONB,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_log_created_idx ON audit_log (created_at DESC);

-- ---------------------------------------------------------------------------
-- Defaults
-- ---------------------------------------------------------------------------
INSERT INTO app_settings (key, value) VALUES
  ('schedule', jsonb_build_object(
      'timezone',            'America/Los_Angeles',
      'workStart',           '09:30',
      'workEnd',             '17:00',
      'workDays',            jsonb_build_array(1,2,3,4,5),
      'breakMinutes',        40,
      'breakPaid',           false,
      'lateGraceMinutes',    10,
      'noShowAfterMinutes',  240,
      'standardDailyHours',  6.8333,
      'standardWeeklyHours', 34.1667
  )),
  ('payroll', jsonb_build_object(
      'periodMode',          'semi-monthly',
      'guaranteeDivisor',    2,
      'reduceForAbsence',    true,
      'weekendRateSource',   'derived',
      'weekendNeedsApproval', true,
      'currency',            'USD'
  )),
  ('company', jsonb_build_object(
      'name',       'PayPoint',
      'legalName',  '',
      'ceoEmail',   '',
      'ceoName',    '',
      'supportEmail', ''
  ))
ON CONFLICT (key) DO NOTHING;

-- ============================================================================
-- Additions: shift notes, leave handling, location/connection capture
-- Re-runnable; every statement is IF NOT EXISTS.
-- ============================================================================

-- ---------------------------------------------------------------------------
-- Shift notes — a late arrival or a missed clock-in, with a reason and proof.
-- An approved note excuses the day, so the guarantee is not reduced for it.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS shift_notes (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id  UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  work_date    DATE NOT NULL,
  note_type    TEXT NOT NULL DEFAULT 'late_arrival'
                 CHECK (note_type IN ('late_arrival','missed_clock_in','technical_issue','other')),
  reason       TEXT NOT NULL,
  proof        TEXT,
  minutes_late INT,
  status       TEXT NOT NULL DEFAULT 'pending'
                 CHECK (status IN ('pending','approved','rejected')),
  reviewed_by  UUID REFERENCES employees(id),
  reviewed_at  TIMESTAMPTZ,
  review_note  TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS shift_notes_emp_date_idx ON shift_notes (employee_id, work_date);
CREATE INDEX IF NOT EXISTS shift_notes_status_idx   ON shift_notes (status);

-- ---------------------------------------------------------------------------
-- Leave: exactly three ways a weekday absence can be handled
--   unpaid  — 0h logged, the day is deducted
--   makeup  — the hours are worked on an off day instead, so nothing is deducted
--   paid    — standard hours credited, needs approval
-- ---------------------------------------------------------------------------
ALTER TABLE leaves ADD COLUMN IF NOT EXISTS handling TEXT NOT NULL DEFAULT 'paid';
ALTER TABLE leaves ADD COLUMN IF NOT EXISTS makeup_date DATE;
ALTER TABLE leaves ADD COLUMN IF NOT EXISTS makeup_entry_id UUID;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leaves_handling_check') THEN
    ALTER TABLE leaves ADD CONSTRAINT leaves_handling_check
      CHECK (handling IN ('unpaid','makeup','paid'));
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- Where and how someone clocked in
-- ---------------------------------------------------------------------------
ALTER TABLE employees    ADD COLUMN IF NOT EXISTS country TEXT;
ALTER TABLE employees    ADD COLUMN IF NOT EXISTS country_code TEXT;
ALTER TABLE time_entries ADD COLUMN IF NOT EXISTS connection TEXT;
ALTER TABLE time_entries ADD COLUMN IF NOT EXISTS location_source TEXT;

-- ---------------------------------------------------------------------------
-- Identity documents
--
-- Every employee must have one complete set on file: a passport (both pages)
-- or a CNIC (front and back). Images are held in the database rather than an
-- object store — they are small, few, and read only by an admin or the CEO, so
-- another service to configure and secure is not worth it. Client-side
-- compression keeps each one well under the request-body limit.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS employee_documents (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id  UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  doc_type     TEXT NOT NULL CHECK (doc_type IN ('passport','cnic')),
  page         TEXT NOT NULL CHECK (page IN ('page1','page2','front','back')),
  mime         TEXT NOT NULL DEFAULT 'image/jpeg',
  size_bytes   INT  NOT NULL DEFAULT 0,
  data         TEXT NOT NULL,
  uploaded_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (employee_id, doc_type, page)
);

CREATE INDEX IF NOT EXISTS employee_documents_emp_idx ON employee_documents (employee_id);

-- ---------------------------------------------------------------------------
-- Per-person outgoing mail
--
-- So an invoice can be sent from the contractor's own mailbox rather than the
-- company's. Proton supports this through SMTP submission tokens on business
-- plans (smtp.protonmail.ch:587, STARTTLS, the token as the password); Gmail
-- and Outlook work the same way with an app password.
--
-- The token is encrypted at rest, not hashed — sending requires the original.
-- ---------------------------------------------------------------------------
ALTER TABLE employees ADD COLUMN IF NOT EXISTS mail_from_address TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS mail_smtp_host    TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS mail_smtp_port    INT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS mail_smtp_user    TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS mail_smtp_secret  TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS mail_verified_at  TIMESTAMPTZ;

-- ---------------------------------------------------------------------------
-- A flat amount per pay period, overriding the formula.
--
-- Some contracts are agreed as a round figure per week rather than as a monthly
-- salary converted by (monthly x 12) / 52. When this is set it *is* the pay for
-- the period, and the monthly figure is kept only for reference.
-- ---------------------------------------------------------------------------
ALTER TABLE employees ADD COLUMN IF NOT EXISTS flat_period_pay NUMERIC(12,2);

-- ---------------------------------------------------------------------------
-- Invoice dispatch log
--
-- One row per person per period, recording whether that invoice actually went
-- out. Kept separate from `settlements` because an invoice is sent for a period
-- whether or not the settlement has been approved yet, and because a failure
-- has to be visible rather than silent — "did it send?" is the question this
-- table exists to answer.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS invoice_dispatches (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id    UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  period_start   DATE NOT NULL,
  period_end     DATE NOT NULL,
  invoice_number TEXT,
  to_address     TEXT,
  amount         NUMERIC(12,2),
  status         TEXT NOT NULL DEFAULT 'sent'
                   CHECK (status IN ('sent','failed','skipped')),
  via            TEXT,
  from_address   TEXT,
  error          TEXT,
  attempts       INT NOT NULL DEFAULT 1,
  triggered_by   TEXT,
  sent_at        TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (employee_id, period_start, period_end)
);

CREATE INDEX IF NOT EXISTS invoice_dispatches_period_idx
  ON invoice_dispatches (period_start, period_end);

-- ---------------------------------------------------------------------------
-- Profile photos
--
-- A separate table rather than a column on `employees`, because a photo is
-- fetched on its own cacheable URL and should never be dragged along in every
-- roster or payout response that happens to select the employee row.
--
-- Unlike identity documents these are not sensitive: anyone signed in sees
-- their colleagues' faces, which is the point of having them.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS employee_avatars (
  employee_id UUID PRIMARY KEY REFERENCES employees(id) ON DELETE CASCADE,
  mime        TEXT NOT NULL DEFAULT 'image/jpeg',
  size_bytes  INT  NOT NULL DEFAULT 0,
  data        TEXT NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Paying the wire out. The reference is the bank's own transfer id, typed in by
-- whoever sent it, so the person being paid can find the credit on their own
-- statement instead of asking whether it went.
ALTER TABLE settlements ADD COLUMN IF NOT EXISTS payment_reference TEXT;
ALTER TABLE settlements ADD COLUMN IF NOT EXISTS paid_on DATE;

-- Automatic clock-out. A wall-clock time, in the organisation's timezone, at
-- which an open weekday shift is closed on the person's behalf. Null means the
-- shift stays open until somebody closes it, which is the old behaviour.
ALTER TABLE employees ADD COLUMN IF NOT EXISTS auto_clock_out TIME;

-- Which settlement actually paid a shift. Weekend hours are only paid once
-- approved, and approval can land after the week they belong to has been paid
-- and frozen — so the shift is carried into the next invoice instead of being
-- lost, and stamped here when that invoice is paid so it cannot be paid twice.
ALTER TABLE time_entries ADD COLUMN IF NOT EXISTS settled_in TEXT;

-- The first day someone works. Working days before it are not theirs to be
-- absent from, so they are neither filled in nor deducted — the period's
-- guarantee is pro-rated to the days from here on instead. Null means the
-- person was here before PayPoint and every day counts, the old behaviour.
ALTER TABLE employees ADD COLUMN IF NOT EXISTS start_date DATE;

-- Invoices a person raises themselves. Some contractors bill through their own
-- invoicing tool and are paid through its payment link, so instead of the
-- statement PayPoint generates they add their invoice here: the number, the
-- amount, and the link that pays it. Only people with own_invoicing switched on
-- by an admin can add one. It records the bill; it never changes the payout
-- PayPoint computes for the period.
ALTER TABLE employees ADD COLUMN IF NOT EXISTS own_invoicing BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS own_invoices (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  employee_id    UUID NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
  period_start   DATE NOT NULL,
  period_end     DATE NOT NULL,
  invoice_number TEXT,
  amount         NUMERIC(12,2),
  currency       TEXT NOT NULL DEFAULT 'USD',
  invoice_url    TEXT NOT NULL,
  note           TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS own_invoices_employee_idx ON own_invoices (employee_id, period_start);

-- The invoice itself, as a photo or PDF, alongside (or instead of) the link.
-- Held in the database like identity documents: small, few, and only read by
-- the sender, an admin or the CEO. The link is optional once a file is attached.
ALTER TABLE own_invoices ADD COLUMN IF NOT EXISTS file_name TEXT;
ALTER TABLE own_invoices ADD COLUMN IF NOT EXISTS file_mime TEXT;
ALTER TABLE own_invoices ADD COLUMN IF NOT EXISTS file_size INT;
ALTER TABLE own_invoices ADD COLUMN IF NOT EXISTS file_data TEXT;
ALTER TABLE own_invoices ALTER COLUMN invoice_url DROP NOT NULL;

-- Revoking someone's access without losing what they are owed. The account is
-- switched off at once (is_active = FALSE), but the record and its history stay
-- until purge_after, so the final payout can still be worked out and sent.
-- final_period_start, when set, is the pay period their last few days are added
-- to, so that leaving mid-week ends in one payment rather than two.
ALTER TABLE employees ADD COLUMN IF NOT EXISTS revoked_at         TIMESTAMPTZ;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS last_working_day   DATE;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS final_period_start DATE;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS purge_after        DATE;

-- A split shift: a fixed core window (core_start–core_end, schedule timezone)
-- plus the rest of shift_hours worked whenever suits. Off for everyone unless
-- set; pay is unchanged, only lateness and the hours owed are judged on it.
ALTER TABLE employees ADD COLUMN IF NOT EXISTS split_shift BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS core_start  TIME;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS core_end    TIME;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS shift_hours NUMERIC(4,2);

-- ===========================================================================
-- ShiftProof on-chain layer (ONCHAIN_MODE). The chain is the source of truth
-- for money and shift records; these tables hold personal data that must stay
-- off-chain plus a mirror of contract events for fast dashboards.
-- ===========================================================================

-- A passkey smart wallet linked to an existing account (or a party/game guest).
CREATE TABLE IF NOT EXISTS chain_wallets (
  address         TEXT PRIMARY KEY,              -- lower-case 0x…
  employee_id     UUID REFERENCES employees(id) ON DELETE CASCADE,
  kind            TEXT NOT NULL DEFAULT 'passkey' CHECK (kind IN ('passkey','key')),
  qx              TEXT,
  qy              TEXT,
  key_owner       TEXT,
  credential_id   TEXT,
  guest_name      TEXT,                          -- party/game guests only
  is_guest        BOOLEAN NOT NULL DEFAULT FALSE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS chain_wallets_employee_idx ON chain_wallets (employee_id) WHERE employee_id IS NOT NULL;

-- Work sites: name and exact coordinates stay here; only a hash goes on-chain.
CREATE TABLE IF NOT EXISTS chain_sites (
  site_id         INT PRIMARY KEY,               -- on-chain id
  name            TEXT NOT NULL,
  lat             DOUBLE PRECISION,
  lng             DOUBLE PRECISION,
  radius_m        INT NOT NULL DEFAULT 150,
  province        INT NOT NULL,
  signer          TEXT NOT NULL,
  employer        TEXT NOT NULL,
  geo_hash        TEXT,
  is_demo         BOOLEAN NOT NULL DEFAULT FALSE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Mirror of PayrollEscrow shifts, rebuilt from events by the sync job.
CREATE TABLE IF NOT EXISTS chain_shifts (
  shift_id        BIGINT PRIMARY KEY,
  employer        TEXT NOT NULL,
  worker          TEXT NOT NULL,
  site_id         INT NOT NULL,
  starts_at       TIMESTAMPTZ NOT NULL,
  ends_at         TIMESTAMPTZ NOT NULL,
  rate            NUMERIC(38,0) NOT NULL,        -- tPKR wei per hour
  locked          NUMERIC(38,0) NOT NULL,
  payable         NUMERIC(38,0),
  status          TEXT NOT NULL,
  check_in        TIMESTAMPTZ,
  check_out       TIMESTAMPTZ,
  dispute_ends    TIMESTAMPTZ,
  flagged         BOOLEAN NOT NULL DEFAULT FALSE,
  created_tx      TEXT,
  check_in_tx     TEXT,
  check_out_tx    TEXT,
  release_tx      TEXT,
  dispute_tx      TEXT,
  is_demo         BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chain_shifts_worker_idx ON chain_shifts (worker);
CREATE INDEX IF NOT EXISTS chain_shifts_employer_idx ON chain_shifts (employer);

-- Every contract event, once (tx hash + log index), for the activity feed.
CREATE TABLE IF NOT EXISTS chain_events (
  tx_hash         TEXT NOT NULL,
  log_index       INT NOT NULL,
  block_number    BIGINT NOT NULL,
  name            TEXT NOT NULL,
  args            JSONB NOT NULL,
  shift_id        BIGINT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tx_hash, log_index)
);
CREATE INDEX IF NOT EXISTS chain_events_block_idx ON chain_events (block_number DESC);

CREATE TABLE IF NOT EXISTS chain_sync (
  key             TEXT PRIMARY KEY,
  last_block      BIGINT NOT NULL,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- The full dispute text; only its hash is on-chain.
CREATE TABLE IF NOT EXISTS chain_disputes (
  reason_hash     TEXT PRIMARY KEY,
  shift_id        BIGINT NOT NULL,
  raised_by       TEXT NOT NULL,
  reason          TEXT NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Sponsored-gas ledger, for per-wallet and global rate limits.
CREATE TABLE IF NOT EXISTS chain_relays (
  id              BIGSERIAL PRIMARY KEY,
  wallet          TEXT NOT NULL,
  ip              TEXT,
  action          TEXT NOT NULL,
  tx_hash         TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chain_relays_wallet_idx ON chain_relays (wallet, created_at DESC);
CREATE INDEX IF NOT EXISTS chain_relays_ip_idx ON chain_relays (ip, created_at DESC);

-- Payday Panic party sessions.
CREATE TABLE IF NOT EXISTS party_sessions (
  id              TEXT PRIMARY KEY,
  site_id         INT,
  starts_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  ends_at         TIMESTAMPTZ NOT NULL,
  state           TEXT NOT NULL DEFAULT 'open',
  tricks          JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------------
-- Payday Panic (game + party mode). Guests only ever touch the DEMO employer,
-- demo sites and guest wallets; none of this links to employees.
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS game_players (
  address         TEXT PRIMARY KEY,              -- guest ShiftWallet, lower-case
  key_owner       TEXT NOT NULL UNIQUE,          -- browser-held secp256k1 key address
  name            TEXT NOT NULL,
  ip              TEXT,
  party_id        TEXT,                          -- party that created it (exempt from the solo IP limit)
  wallet_tx       TEXT,
  link_tx         TEXT,                          -- demo employer addWorker
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS game_players_ip_idx ON game_players (ip, created_at DESC);
CREATE INDEX IF NOT EXISTS game_players_party_idx ON game_players (party_id);

-- Which demo shift belongs to which game level / party.
CREATE TABLE IF NOT EXISTS game_shifts (
  shift_id        BIGINT PRIMARY KEY,
  address         TEXT NOT NULL,
  level           INT,
  party_id        TEXT,
  escrow          TEXT NOT NULL,
  created_tx      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS game_shifts_address_idx ON game_shifts (address, created_at DESC);
CREATE INDEX IF NOT EXISTS game_shifts_party_idx ON game_shifts (party_id);

-- Small key/value store (e.g. the solo game's demo site id per escrow).
CREATE TABLE IF NOT EXISTS game_kv (
  key             TEXT PRIMARY KEY,
  value           JSONB NOT NULL,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Off-chain moments for the party feed (joins, boss tricks).
CREATE TABLE IF NOT EXISTS game_log (
  id              BIGSERIAL PRIMARY KEY,
  party_id        TEXT,
  address         TEXT,
  kind            TEXT NOT NULL,
  detail          JSONB NOT NULL DEFAULT '{}'::jsonb,
  tx_hash         TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS game_log_party_idx ON game_log (party_id, id DESC);

ALTER TABLE party_sessions ADD COLUMN IF NOT EXISTS signer      TEXT;
ALTER TABLE party_sessions ADD COLUMN IF NOT EXISTS escrow      TEXT;
ALTER TABLE party_sessions ADD COLUMN IF NOT EXISTS site_tx     TEXT;
ALTER TABLE party_sessions ADD COLUMN IF NOT EXISTS max_guests  INT NOT NULL DEFAULT 80;
ALTER TABLE party_sessions ADD COLUMN IF NOT EXISTS checkout_at TIMESTAMPTZ;
