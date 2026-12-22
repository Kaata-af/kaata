-- A web account can reopen a shared book without changing its canonical
-- mobile vault. Bind the selection to the exact membership, so a replacement
-- invitation cannot inherit the choice from an earlier seat.
CREATE TABLE account_web_vaults (
    account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    membership_id BIGINT NOT NULL UNIQUE REFERENCES vault_members(id) ON DELETE CASCADE
);
