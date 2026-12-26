-- A number for every account, to read out to someone or to be looked up by
-- (docs/kaata-accounts.md §6). Unlike a username it is there from the start and
-- never changes. It is drawn at random, so it says nothing about how many
-- accounts there are or when one was made.
ALTER TABLE accounts ADD COLUMN account_number BIGINT
  CHECK (account_number BETWEEN 10000000 AND 99999999);
CREATE UNIQUE INDEX accounts_account_number ON accounts (account_number);

CREATE FUNCTION new_account_number() RETURNS BIGINT LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  candidate BIGINT;
BEGIN
  LOOP
    candidate := 10000000 + floor(random() * 90000000)::BIGINT;
    EXIT WHEN NOT EXISTS (SELECT 1 FROM public.accounts WHERE account_number = candidate);
  END LOOP;
  RETURN candidate;
END $$;

-- One account at a time, so that every draw sees the numbers already given.
DO $$
DECLARE
  account UUID;
BEGIN
  FOR account IN SELECT id FROM accounts LOOP
    UPDATE accounts SET account_number = new_account_number() WHERE id = account;
  END LOOP;
END $$;

ALTER TABLE accounts
  ALTER COLUMN account_number SET DEFAULT new_account_number(),
  ALTER COLUMN account_number SET NOT NULL;
