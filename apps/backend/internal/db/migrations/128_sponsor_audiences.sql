-- Existing installs request the anonymous feed. Let the operator retire it
-- independently of the account-aware app once the update has rolled out.
ALTER TABLE sponsor_placement
    ADD COLUMN legacy_enabled BOOLEAN NOT NULL DEFAULT TRUE;

-- A creative keeps the same tracking ID when moved or restored. Keep its
-- audience on the archive too, so restoring a restricted ad stays private.
ALTER TABLE sponsor_banner_ads
    ADD COLUMN selected_only BOOLEAN NOT NULL DEFAULT FALSE;

-- One operator choice per account across all its devices. Keep a version
-- even after a reset to default, so an older editor cannot undo that reset.
CREATE TABLE sponsor_account_ads (
    account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
    mode TEXT NOT NULL CHECK (mode IN ('default', 'off', 'selected')),
    tracking_ids TEXT[] NOT NULL DEFAULT '{}',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CHECK (CASE WHEN mode = 'selected' THEN cardinality(tracking_ids) BETWEEN 1 AND 24
                ELSE cardinality(tracking_ids) = 0 END)
);
