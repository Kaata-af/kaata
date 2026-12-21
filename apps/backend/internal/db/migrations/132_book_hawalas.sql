-- The drawer and ledger both refer to one immutable journal record. Only
-- the short reference goes in a customer's tally. Keep phone numbers and
-- the other party's details behind the separate transactions permission.
CREATE TABLE book_hawalas (
  vault_id uuid NOT NULL REFERENCES vaults(vault_id) ON DELETE CASCADE,
  revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
  id uuid NOT NULL,
  account_id uuid REFERENCES accounts(id) ON DELETE SET NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  data jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'
    AND data ?& ARRAY['id','direction','number']
    AND data->>'id'=id::text AND data->>'direction' IN ('sent','received')),
  PRIMARY KEY (vault_id, revision),
  UNIQUE (vault_id, id)
);
CREATE UNIQUE INDEX book_hawalas_number ON book_hawalas
  (vault_id, (data->>'direction'), (data->>'number'));
CREATE INDEX book_hawalas_actor ON book_hawalas(account_id);
