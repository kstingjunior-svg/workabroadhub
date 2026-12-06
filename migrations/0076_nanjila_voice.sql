-- 2026-12-06: Nanjila ElevenLabs voice — audio cache + usage ledger.
--
-- nanjila_tts_cache — one row per distinct (voice, model, settings, text).
--   hash is sha256 of all of those, so a change of voice/model/settings can
--   never serve audio recorded with the old configuration. `pinned` rows are
--   the fixed phrases (welcomes, intros) and are kept forever; dynamic replies
--   are kept 48 h for replay and then pruned.
-- nanjila_tts_usage — one row per synthesis attempt / cache hit, for the admin
--   monitor (characters, generations, errors, monthly allowance).
-- Server-only tables: RLS on, no policies.

CREATE TABLE IF NOT EXISTS nanjila_tts_cache (
  hash          varchar(64)  PRIMARY KEY,
  text          text         NOT NULL,
  kind          varchar(40)  NOT NULL DEFAULT 'reply',
  pinned        boolean      NOT NULL DEFAULT false,
  voice_id      varchar(64)  NOT NULL,
  model_id      varchar(64)  NOT NULL,
  audio         bytea,
  bytes         integer,
  chars         integer      NOT NULL,
  hits          integer      NOT NULL DEFAULT 0,
  created_at    timestamptz  NOT NULL DEFAULT now(),
  generated_at  timestamptz,
  last_used_at  timestamptz  NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS nanjila_tts_cache_prune_idx ON nanjila_tts_cache (pinned, last_used_at);
ALTER TABLE nanjila_tts_cache ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS nanjila_tts_usage (
  id        bigserial    PRIMARY KEY,
  at        timestamptz  NOT NULL DEFAULT now(),
  kind      varchar(40)  NOT NULL,
  status    varchar(20)  NOT NULL,   -- generated | cache_hit | limit | error | disabled
  chars     integer      NOT NULL DEFAULT 0,
  ms        integer,
  error     text
);
CREATE INDEX IF NOT EXISTS nanjila_tts_usage_at_idx ON nanjila_tts_usage (at);
ALTER TABLE nanjila_tts_usage ENABLE ROW LEVEL SECURITY;
