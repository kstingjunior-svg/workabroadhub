-- 2026-12-18: Visit Visa next phase — admin-managed assistance packages, recorded
-- consent, brief status names, checklist "preparation suggestion" label.
-- Additive only. Reverse: 0080_visit_visa_packages_consent.down.sql
--
-- Package PRICE and on-sale state stay in the existing `services` table (the
-- order/payment pipeline charges from there — no parallel ledger). This table
-- holds the customer-facing package content and terms version.

CREATE TABLE IF NOT EXISTS visit_visa_packages (
  slug            varchar(60)  PRIMARY KEY,
  title           text         NOT NULL,
  summary         text         NOT NULL,
  inclusions      jsonb        NOT NULL DEFAULT '[]',
  exclusions      jsonb        NOT NULL DEFAULT '[]',
  regulated_note  text,
  turnaround      text,
  terms_version   varchar(60)  NOT NULL,
  sort_order      integer      NOT NULL DEFAULT 100,
  active          boolean      NOT NULL DEFAULT true,
  updated_by      text,
  updated_at      timestamptz  NOT NULL DEFAULT now()
);
ALTER TABLE visit_visa_packages ENABLE ROW LEVEL SECURITY;

ALTER TABLE visit_visa_cases ADD COLUMN IF NOT EXISTS consent             jsonb NOT NULL DEFAULT '{}';
ALTER TABLE visit_visa_cases ADD COLUMN IF NOT EXISTS upload_consent_at   timestamptz;
ALTER TABLE visit_visa_cases ADD COLUMN IF NOT EXISTS upload_consent_text text;
ALTER TABLE visit_visa_case_documents ADD COLUMN IF NOT EXISTS purpose text;

ALTER TABLE visit_visa_cases DROP CONSTRAINT IF EXISTS visit_visa_cases_status_check;
ALTER TABLE visit_visa_cases ADD CONSTRAINT visit_visa_cases_status_check
  CHECK (status IN ('awaiting_payment','paid','in_review','action_needed','in_progress','guidance_delivered','completed','closed','cancelled','refunded'));

ALTER TABLE visit_visa_checklists DROP CONSTRAINT IF EXISTS visit_visa_checklists_requirement_check;
ALTER TABLE visit_visa_checklists ADD CONSTRAINT visit_visa_checklists_requirement_check
  CHECK (requirement IN ('required','conditional','suggestion'));
