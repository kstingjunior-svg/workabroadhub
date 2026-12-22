-- 2026-12-22: Job-description CV intelligence — evidence-based Job Match Report
-- (and the job analysis it was built from) stored with each Write-from-Scratch draft.
ALTER TABLE write_from_scratch_drafts ADD COLUMN IF NOT EXISTS match_report jsonb;
ALTER TABLE write_from_scratch_drafts ADD COLUMN IF NOT EXISTS body_edited_at timestamptz;
