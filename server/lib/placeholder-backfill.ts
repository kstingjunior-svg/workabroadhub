/**
 * One-off clean-up of documents ALREADY delivered with template gaps
 * ("[Add employer]", "[Add certifications here]", "[add number]"…).
 * Tony, 2026-11-30: "2" — clean the stored copies so re-downloads are clean.
 *
 * - Uses the same cleanPlaceholders() as new documents.
 * - Backs up the original text to document_placeholder_backup BEFORE updating
 *   (one row per document, never overwritten → always restorable).
 * - Idempotent: a document is only touched if it still contains a bracketed
 *   gap and the cleaner actually removes something. Safe to run on every boot.
 */
import { pool } from "../db";
import { cleanPlaceholders } from "./document-placeholders";

const TARGETS = [
  { table: "write_from_scratch_drafts", col: "output_body", where: "status = 'generated'" },
  { table: "service_orders", col: "output_text", where: "status = 'completed'" },
] as const;

export async function runPlaceholderBackfill(): Promise<{ checked: number; cleaned: number }> {
  let checked = 0, cleaned = 0;
  for (const t of TARGETS) {
    const { rows } = await pool.query<{ id: string; body: string }>(
      `SELECT id::text AS id, ${t.col} AS body FROM ${t.table}
        WHERE ${t.where} AND ${t.col} ~ '\\[[^\\]\\n]{1,160}\\]' LIMIT 500`,
    );
    for (const r of rows) {
      checked++;
      const c = cleanPlaceholders(r.body);
      if (!c.removed || c.text === r.body || c.text.length < 40) continue;
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          `INSERT INTO document_placeholder_backup (source_table, row_id, original_text, removed_count)
           VALUES ($1, $2, $3, $4) ON CONFLICT (source_table, row_id) DO NOTHING`,
          [t.table, r.id, r.body, c.removed],
        );
        await client.query(`UPDATE ${t.table} SET ${t.col} = $2 WHERE id::text = $1`, [r.id, c.text]);
        await client.query("COMMIT");
        cleaned++;
      } catch (e: any) {
        await client.query("ROLLBACK").catch(() => {});
        console.warn(`[placeholder-backfill] ${t.table} ${r.id} skipped: ${e?.message}`);
      } finally {
        client.release();
      }
    }
  }
  console.log(`[placeholder-backfill] checked=${checked} cleaned=${cleaned}`);
  return { checked, cleaned };
}
