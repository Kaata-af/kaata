-- The existing cursor still reads one current row per hawala. Corrections
-- move that row forward and append to a separate, transaction-private log.
ALTER TABLE book_hawalas ADD COLUMN cancelled boolean NOT NULL DEFAULT false;

CREATE TABLE book_hawala_history (
  vault_id uuid NOT NULL,
  id uuid NOT NULL,
  revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
  mutation_id uuid NOT NULL,
  base_revision bigint NOT NULL CHECK (base_revision >= 0 AND base_revision < revision),
  action text NOT NULL CHECK (action IN ('create','edit','cancel')),
  reason text NOT NULL CHECK (char_length(reason) <= 240),
  account_id uuid REFERENCES accounts(id) ON DELETE SET NULL,
  recorded_at timestamptz NOT NULL,
  data jsonb NOT NULL CHECK (jsonb_typeof(data)='object' AND data->>'id'=id::text),
  event_ids text[] NOT NULL DEFAULT '{}',
  PRIMARY KEY (vault_id,revision),
  UNIQUE (vault_id,mutation_id),
  FOREIGN KEY (vault_id,id) REFERENCES book_hawalas(vault_id,id) ON DELETE CASCADE,
  CHECK ((action='create' AND base_revision=0 AND mutation_id=id AND reason='') OR
         (action<>'create' AND base_revision>0 AND reason<>''))
);
CREATE INDEX book_hawala_history_records ON book_hawala_history(vault_id,id,revision);
CREATE INDEX book_hawala_history_actor ON book_hawala_history(account_id);
-- An old printed number still belongs to its original hawala. The same
-- book lock serializes the reservation check and all journal writes.
CREATE INDEX book_hawala_history_number ON book_hawala_history
  (vault_id, (data->>'direction'), (data->>'number'));

INSERT INTO book_hawala_history
  (vault_id,id,revision,mutation_id,base_revision,action,reason,account_id,recorded_at,data)
  SELECT vault_id,id,revision,id,0,'create','',account_id,recorded_at,data FROM book_hawalas;

-- Capture a creation even when the previous server is still finishing a
-- request during rollout. Deleting the book also purges this history.
CREATE FUNCTION record_hawala_creation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO book_hawala_history
    (vault_id,id,revision,mutation_id,base_revision,action,reason,account_id,recorded_at,data)
    VALUES (NEW.vault_id,NEW.id,NEW.revision,NEW.id,0,'create','',NEW.account_id,NEW.recorded_at,NEW.data);
  RETURN NEW;
END;
$$;
CREATE TRIGGER hawala_creation AFTER INSERT ON book_hawalas
  FOR EACH ROW EXECUTE FUNCTION record_hawala_creation();
