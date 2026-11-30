-- 2026-11-30: originals of delivered documents cleaned of template
-- placeholders ("[Add employer]" etc.). One row per document; restorable.
CREATE TABLE IF NOT EXISTS document_placeholder_backup (
  id bigserial PRIMARY KEY,
  source_table varchar(64) NOT NULL,
  row_id varchar(64) NOT NULL,
  original_text text NOT NULL,
  removed_count integer NOT NULL,
  cleaned_at timestamptz NOT NULL DEFAULT NOW(),
  UNIQUE (source_table, row_id)
);
ALTER TABLE document_placeholder_backup ENABLE ROW LEVEL SECURITY;
