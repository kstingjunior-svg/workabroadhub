-- 2026-12-18: Visit Visa Assistance — official facts, paid-assistance cases,
-- messages, secure documents. Additive only. Reverse: 0079_visit_visa_assistance.down.sql
--
-- Server-only tables: RLS ON, no policies (anon/authenticated roles get nothing).
-- Customer files live in the PRIVATE storage bucket `visit-visa-documents`
-- (created by the server with the service role); only the server can read or
-- write it and it hands out 60-second signed links after an ownership check.

ALTER TABLE visit_visa_routes     ADD COLUMN IF NOT EXISTS facts    jsonb NOT NULL DEFAULT '{}';
ALTER TABLE visit_visa_checklists ADD COLUMN IF NOT EXISTS seed_key varchar(80);
CREATE UNIQUE INDEX IF NOT EXISTS visit_visa_checklists_seed_key_idx ON visit_visa_checklists (seed_key) WHERE seed_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS visit_visa_cases (
  id                  varchar(36) PRIMARY KEY DEFAULT gen_random_uuid()::text,
  reference           varchar(16) NOT NULL UNIQUE,
  user_id             varchar(64) NOT NULL,
  service_order_id    varchar(64) UNIQUE,
  service_slug        varchar(60) NOT NULL,
  destination_id      varchar(36) REFERENCES visit_visa_destinations(id),
  nationality         varchar(3),
  passport_type       varchar(20),
  residence_country   varchar(3),
  purpose             varchar(20),
  duration_days       integer,
  answers             jsonb       NOT NULL DEFAULT '{}',
  status              varchar(24) NOT NULL DEFAULT 'awaiting_payment'
                      CHECK (status IN ('awaiting_payment','paid','in_review','action_needed','in_progress','completed','closed','cancelled')),
  assigned_to         text,
  closed_at           timestamptz,
  files_purged_at     timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS visit_visa_cases_user_idx   ON visit_visa_cases (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS visit_visa_cases_status_idx ON visit_visa_cases (status, created_at DESC);

CREATE TABLE IF NOT EXISTS visit_visa_case_messages (
  id           bigserial   PRIMARY KEY,
  case_id      varchar(36) NOT NULL REFERENCES visit_visa_cases(id),
  author       varchar(10) NOT NULL CHECK (author IN ('customer','staff','system')),
  author_id    varchar(64),
  body         text        NOT NULL,
  read_at      timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS visit_visa_case_messages_case_idx ON visit_visa_case_messages (case_id, created_at);

CREATE TABLE IF NOT EXISTS visit_visa_case_documents (
  id            varchar(36) PRIMARY KEY DEFAULT gen_random_uuid()::text,
  case_id       varchar(36) NOT NULL REFERENCES visit_visa_cases(id),
  kind          varchar(12) NOT NULL CHECK (kind IN ('supporting','reviewed')),
  uploaded_by   varchar(10) NOT NULL CHECK (uploaded_by IN ('customer','staff')),
  uploader_id   varchar(64),
  label         text        NOT NULL,
  storage_path  text        NOT NULL,
  mime_type     varchar(40) NOT NULL,
  size_bytes    integer     NOT NULL,
  sha256        varchar(64) NOT NULL,
  deleted_at    timestamptz,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS visit_visa_case_documents_case_idx ON visit_visa_case_documents (case_id, created_at);

ALTER TABLE visit_visa_cases          ENABLE ROW LEVEL SECURITY;
ALTER TABLE visit_visa_case_messages  ENABLE ROW LEVEL SECURITY;
ALTER TABLE visit_visa_case_documents ENABLE ROW LEVEL SECURITY;
