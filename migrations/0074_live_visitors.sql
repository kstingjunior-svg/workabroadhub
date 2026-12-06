-- 2026-12-06: shared live-visitor presence (fallback store when Redis is
-- unreachable). One row per browser; a visitor is "online" while
-- last_seen_ms is within the presence TTL (45 s). Expired rows are swept by
-- the server every 30 s. Server-only table (owner connection), RLS on.
CREATE TABLE IF NOT EXISTS live_visitors (
  visitor_id   varchar(100) PRIMARY KEY,
  ip           varchar(64)  NOT NULL DEFAULT 'unknown',
  last_seen_ms bigint       NOT NULL
);
CREATE INDEX IF NOT EXISTS live_visitors_last_seen_idx ON live_visitors (last_seen_ms);
CREATE INDEX IF NOT EXISTS live_visitors_ip_idx ON live_visitors (ip, last_seen_ms);
ALTER TABLE live_visitors ENABLE ROW LEVEL SECURITY;
