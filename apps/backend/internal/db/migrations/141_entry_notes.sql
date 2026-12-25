-- A hawala's account postings are signed, and phones lock their copy. The
-- note a customer sees can still be corrected, so later wording is kept
-- beside the ledger instead of in another ledger event.
CREATE TABLE entry_notes (
  vault_id uuid NOT NULL REFERENCES vaults(vault_id) ON DELETE CASCADE,
  entry_id uuid NOT NULL,
  note text NOT NULL CHECK (note <> '' AND char_length(note) <= 240),
  account_id uuid REFERENCES accounts(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (vault_id, entry_id)
);
CREATE INDEX entry_notes_actor ON entry_notes (account_id);
