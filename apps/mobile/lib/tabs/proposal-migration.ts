import type { SQLiteDatabase } from "expo-sqlite";

// Run inside migration 071's transaction. SQLite cannot extend the op CHECK
// in place. Preserve every operation, its binding, retry fields and FIFO rowid.
export async function migrateTabProposals(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    ALTER TABLE tab_entries ADD COLUMN proposal_json TEXT;
    ALTER TABLE tab_entries ADD COLUMN replaces_entry_id TEXT;
    ALTER TABLE tab_entries ADD COLUMN replaced_by_entry_id TEXT;
    CREATE TABLE tab_outbox_071 (
      id TEXT PRIMARY KEY,
      tab_id TEXT NOT NULL,
      op TEXT NOT NULL CHECK (op IN ('append','accept','dispute','void','label','close','proposal')),
      payload TEXT NOT NULL CHECK (json_valid(payload)),
      created_at INTEGER NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      next_at INTEGER,
      last_error TEXT,
      vault_id TEXT NOT NULL DEFAULT ''
    );
    INSERT INTO tab_outbox_071(rowid,id,tab_id,op,payload,created_at,attempts,next_at,last_error,vault_id)
      SELECT rowid,id,tab_id,op,payload,created_at,attempts,next_at,last_error,vault_id FROM tab_outbox;
    DROP TABLE tab_outbox;
    ALTER TABLE tab_outbox_071 RENAME TO tab_outbox;
    CREATE INDEX idx_tab_outbox_scope ON tab_outbox(tab_id,vault_id);
    -- Pull once for links and proposals older builds ignored, keeping offline rows.
    UPDATE tab_links SET rev=0;
  `);
}
