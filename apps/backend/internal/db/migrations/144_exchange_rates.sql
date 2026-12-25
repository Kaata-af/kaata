-- Exchange rates are off until someone switches them on for a kaata. Without a
-- row nothing is requested, shown or converted.
CREATE TABLE exchange_rate_settings (
  vault_id uuid PRIMARY KEY REFERENCES vaults(vault_id) ON DELETE CASCADE,
  revision bigint NOT NULL CHECK (revision BETWEEN 1 AND 9007199254740991),
  data jsonb NOT NULL CHECK (jsonb_typeof(data)='object'
    AND data->>'source' IN ('off','own','sarai-shahzada','khorasan-market','da-afg-bank','world'))
);
-- The newest price each source gave for one unit of a pair's first currency,
-- in its second. These are public prices and belong to no kaata.
CREATE TABLE market_rates (
  source text NOT NULL,
  pair text NOT NULL CHECK (pair ~ '^[A-Z]{3}/[A-Z]{3}$'),
  buy numeric NOT NULL CHECK (buy>0),
  sell numeric NOT NULL CHECK (sell>=buy),
  -- The sell price before the last change.
  was numeric,
  quoted_at timestamptz NOT NULL,
  PRIMARY KEY (source,pair)
);
CREATE TABLE rate_sources (
  source text PRIMARY KEY,
  checked_at timestamptz NOT NULL,
  answered_at timestamptz
);
