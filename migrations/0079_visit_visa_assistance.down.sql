-- Reverses 0079. DESTRUCTIVE for case data: export cases/messages/documents first,
-- and empty the `visit-visa-documents` storage bucket separately.
DROP TABLE IF EXISTS visit_visa_case_documents;
DROP TABLE IF EXISTS visit_visa_case_messages;
DROP TABLE IF EXISTS visit_visa_cases;
DROP INDEX IF EXISTS visit_visa_checklists_seed_key_idx;
ALTER TABLE visit_visa_checklists DROP COLUMN IF EXISTS seed_key;
ALTER TABLE visit_visa_routes     DROP COLUMN IF EXISTS facts;
