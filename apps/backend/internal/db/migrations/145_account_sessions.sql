-- Where an account is signed in (docs/kaata-accounts.md §6).
--
-- A session token runs out 30 days after its last renewal. The list of devices
-- still showed every sign-in nobody had signed out, long after its token was
-- useless. Keep that end beside the credential. A renewal only happens on a
-- check-in, so the last sign of life plus 30 days is never too early for the
-- sessions that exist already.
ALTER TABLE auth_credentials ADD COLUMN expires_at TIMESTAMPTZ;
UPDATE auth_credentials c
   SET expires_at = GREATEST(c.last_used_at, i.last_seen_at) + INTERVAL '30 days'
  FROM installs i WHERE i.install_id = c.install_id;
UPDATE auth_credentials SET expires_at = last_used_at + INTERVAL '30 days' WHERE expires_at IS NULL;
ALTER TABLE auth_credentials
  ALTER COLUMN expires_at SET DEFAULT NOW() + INTERVAL '30 days',
  ALTER COLUMN expires_at SET NOT NULL;

-- What people need to recognise their own devices: the browser and system of a
-- web session (fixed words, never the whole User-Agent) and a phone's model.
-- browser_key is a digest of a random number that one browser keeps. Signing in
-- there again replaces its earlier session instead of adding another.
ALTER TABLE installs
  ADD COLUMN browser TEXT CHECK (browser ~ '^[a-z]{2,20}$'),
  ADD COLUMN system TEXT CHECK (system ~ '^[a-z]{2,20}$'),
  ADD COLUMN device_model TEXT CHECK (char_length(device_model) BETWEEN 1 AND 60),
  ADD COLUMN browser_key BYTEA CHECK (octet_length(browser_key) = 32);
CREATE INDEX installs_browser_key ON installs (browser_key) WHERE browser_key IS NOT NULL;
