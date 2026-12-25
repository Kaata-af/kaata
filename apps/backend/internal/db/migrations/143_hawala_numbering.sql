-- How a kaata numbers its hawalas, one rule for everyone who records them.
-- Without a row, sent and received hawalas each continue from their highest
-- number, as before.
CREATE TABLE hawala_numbering (
  vault_id uuid PRIMARY KEY REFERENCES vaults(vault_id) ON DELETE CASCADE,
  revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
  data jsonb NOT NULL CHECK (jsonb_typeof(data)='object'
    AND data->>'count' IN ('direction','book','partner'))
);
-- A kaata can count for each partner, so two partners can hold one number.
-- prepareHawala checks every number under the book's write lock, against the
-- history index that also keeps old printed numbers reserved.
DROP INDEX book_hawalas_number;
