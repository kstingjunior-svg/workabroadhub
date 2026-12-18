-- Reverses 0080. Run only after moving any 'guidance_delivered'/'refunded' cases and
-- 'suggestion' checklist rows to older values, otherwise the old CHECK fails.
ALTER TABLE visit_visa_checklists DROP CONSTRAINT IF EXISTS visit_visa_checklists_requirement_check;
ALTER TABLE visit_visa_checklists ADD CONSTRAINT visit_visa_checklists_requirement_check CHECK (requirement IN ('required','conditional'));
ALTER TABLE visit_visa_cases DROP CONSTRAINT IF EXISTS visit_visa_cases_status_check;
ALTER TABLE visit_visa_cases ADD CONSTRAINT visit_visa_cases_status_check
  CHECK (status IN ('awaiting_payment','paid','in_review','action_needed','in_progress','completed','closed','cancelled'));
ALTER TABLE visit_visa_case_documents DROP COLUMN IF EXISTS purpose;
ALTER TABLE visit_visa_cases DROP COLUMN IF EXISTS upload_consent_text;
ALTER TABLE visit_visa_cases DROP COLUMN IF EXISTS upload_consent_at;
ALTER TABLE visit_visa_cases DROP COLUMN IF EXISTS consent;
DROP TABLE IF EXISTS visit_visa_packages;
