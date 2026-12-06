-- 2026-12-06: Visitor analytics (Tony's "complete real-time visitor analytics" brief).
--
-- visitor_daily        — one row per (Nairobi calendar day, browser). The PRIMARY
--                        KEY makes "unique visitors per day" exact: refreshes,
--                        navigation, extra tabs and return visits the same day can
--                        never add a second row. Rows are never updated by day
--                        rollover — each day keeps its own rows (history).
-- live_visitor_samples — one snapshot per minute of the live counter (written by
--                        whichever server instance gets there first; the PK on the
--                        minute makes duplicates impossible). Powers live/hourly trends.
-- live_visitors        — (from 0074) fallback presence store; gains user/section.
--
-- All tables are server-only (owner connection). RLS is enabled with NO policies,
-- so the public anon/authenticated Supabase roles cannot read or write them.

CREATE TABLE IF NOT EXISTS visitor_daily (
  day           date         NOT NULL,             -- Africa/Nairobi calendar date
  visitor_id    varchar(100) NOT NULL,
  user_id       varchar(64),                       -- set if the visitor was signed in that day
  first_seen    timestamptz  NOT NULL DEFAULT now(),
  first_section varchar(20),
  PRIMARY KEY (day, visitor_id)
);
CREATE INDEX IF NOT EXISTS visitor_daily_day_first_seen_idx ON visitor_daily (day, first_seen);
CREATE INDEX IF NOT EXISTS visitor_daily_user_idx ON visitor_daily (user_id) WHERE user_id IS NOT NULL;
ALTER TABLE visitor_daily ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS live_visitor_samples (
  sampled_at    timestamptz PRIMARY KEY,           -- truncated to the minute
  live          integer NOT NULL,
  authenticated integer NOT NULL,
  anonymous     integer NOT NULL,
  jobs          integer NOT NULL DEFAULT 0,
  cv            integer NOT NULL DEFAULT 0,
  visa          integer NOT NULL DEFAULT 0,
  agencies      integer NOT NULL DEFAULT 0,
  other         integer NOT NULL DEFAULT 0
);
ALTER TABLE live_visitor_samples ENABLE ROW LEVEL SECURITY;

ALTER TABLE live_visitors ADD COLUMN IF NOT EXISTS user_id varchar(64);
ALTER TABLE live_visitors ADD COLUMN IF NOT EXISTS section varchar(20) NOT NULL DEFAULT 'other';
