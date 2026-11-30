-- 2026-11-30 — CV check → revenue conversion funnel (Tony's brief).
--
-- cv_checks: one row per free ATS check. Holds the uploaded file for 7 days
-- so "Revamp my CV" can reuse it without a second upload (file_data is
-- wiped by the cleanup sweep after file_expires_at; the analytics row stays).
-- Access to the file needs the check id AND a secret only the uploader's
-- browser received (ref_hash = sha256 of that secret).
CREATE TABLE IF NOT EXISTS cv_checks (
  id                    uuid PRIMARY KEY,
  ref_hash              text NOT NULL,
  user_id               varchar,
  visitor_id            varchar(64),
  ip_hash               varchar(64),
  file_data             bytea,
  file_mime             varchar(120),
  file_name             varchar(255),
  file_size             integer,
  file_expires_at       timestamptz NOT NULL DEFAULT (NOW() + INTERVAL '7 days'),
  status                varchar(16) NOT NULL DEFAULT 'processing',   -- processing | done | error
  score                 integer,
  band                  varchar(24),
  findings              jsonb,
  issues_count          integer,
  variant               varchar(8),
  delivered_cv          boolean NOT NULL DEFAULT false,
  revamp_order_id       varchar,
  -- consent-based reminders (Part 8)
  reminder_phone        varchar(20),
  reminder_email        varchar(255),
  reminder_consent_at   timestamptz,
  reminder_opt_out_at   timestamptz,
  reminders_sent        integer NOT NULL DEFAULT 0,
  last_reminder_at      timestamptz,
  unsubscribe_token     varchar(64),
  created_at            timestamptz NOT NULL DEFAULT NOW(),
  updated_at            timestamptz NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS cv_checks_created_idx  ON cv_checks (created_at);
CREATE INDEX IF NOT EXISTS cv_checks_order_idx    ON cv_checks (revamp_order_id) WHERE revamp_order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS cv_checks_reminder_idx ON cv_checks (reminder_consent_at) WHERE reminder_consent_at IS NOT NULL AND reminder_opt_out_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS cv_checks_unsub_idx ON cv_checks (unsubscribe_token) WHERE unsubscribe_token IS NOT NULL;

-- Funnel events (recommendation shown, revamp click, checkout started, …).
-- Payments / delivery are NOT stored here — they're read from the real
-- payment + order tables so revenue can never be over-counted.
CREATE TABLE IF NOT EXISTS cv_funnel_events (
  id          bigserial PRIMARY KEY,
  check_id    uuid REFERENCES cv_checks(id) ON DELETE CASCADE,
  event       varchar(40) NOT NULL,
  variant     varchar(8),
  band        varchar(24),
  meta        jsonb,
  created_at  timestamptz NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS cv_funnel_events_event_idx ON cv_funnel_events (event, created_at);
CREATE INDEX IF NOT EXISTS cv_funnel_events_check_idx ON cv_funnel_events (check_id);

-- Uploaded CVs must never be readable through Supabase's public API: RLS on,
-- no policies. The server connects as the table owner and bypasses RLS.
ALTER TABLE cv_checks ENABLE ROW LEVEL SECURITY;
ALTER TABLE cv_funnel_events ENABLE ROW LEVEL SECURITY;

-- Cover letters bought from the post-revamp cross-sell (Part 6).
ALTER TABLE write_from_scratch_drafts ADD COLUMN IF NOT EXISTS source_order_id varchar;

-- Reminder links reopen the stored CV with a separate bearer token (like a
-- magic link) — the uploader's cvRef secret is only ever stored hashed.
ALTER TABLE cv_checks ADD COLUMN IF NOT EXISTS resume_token varchar(64);
CREATE UNIQUE INDEX IF NOT EXISTS cv_checks_resume_idx ON cv_checks (resume_token) WHERE resume_token IS NOT NULL;
