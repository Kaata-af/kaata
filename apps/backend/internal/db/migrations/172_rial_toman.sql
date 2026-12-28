-- The event is public to ledger readers. Its private receipt never goes on the wire.
CREATE TABLE rial_switches (
  vault_id uuid NOT NULL REFERENCES vaults(vault_id) ON DELETE CASCADE,
  seq bigint NOT NULL,
  request_id uuid NOT NULL UNIQUE,
  signature text NOT NULL,
  period_units jsonb NOT NULL,
  before_rows jsonb NOT NULL,
  after_hash text NOT NULL,
  PRIMARY KEY(vault_id,seq)
);

CREATE FUNCTION current_period_unit(book uuid,marker uuid,original text)
RETURNS text LANGUAGE SQL STABLE AS $$
 SELECT COALESCE((SELECT period_units->>marker::text FROM rial_switches
                  WHERE vault_id=book ORDER BY seq DESC LIMIT 1),original)
$$;
