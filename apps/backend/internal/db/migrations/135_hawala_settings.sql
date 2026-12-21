-- Receipt preferences are private to a member of a book. Never copy
-- branding, contact details or a logo into a shared hawala or ledger event.
CREATE TABLE hawala_settings (
  vault_id uuid NOT NULL REFERENCES vaults(vault_id) ON DELETE CASCADE,
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
  data jsonb NOT NULL CHECK (jsonb_typeof(data)='object' AND octet_length(data::text) <= 196608),
  PRIMARY KEY (vault_id, account_id)
);
CREATE INDEX hawala_settings_owner ON hawala_settings(account_id);
