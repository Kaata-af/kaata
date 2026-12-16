-- A published bill is permanent. A later deletion from the private book
-- must not change a received bill. Keep one frozen copy per original upload,
-- even across repeated sends and delivery to both parties. The timestamp
-- distinguishes a subsequent upload if a purged account's UUID is reused.
CREATE TABLE bill_media_copies (
    source_id uuid NOT NULL,
    source_created_at timestamptz NOT NULL,
    content_type text NOT NULL CHECK (content_type IN ('image/jpeg','audio/mp4','audio/webm')),
    media bytea NOT NULL CHECK (octet_length(media) BETWEEN 1 AND 4194304),
    PRIMARY KEY(source_id, source_created_at)
);

-- Every snapshot has its own independent random file IDs. Neither a private
-- attachment UUID nor a file ID from another bill grants access to a byte.
CREATE TABLE shared_ledger_media (
    token text NOT NULL REFERENCES shared_ledger_snapshots(token),
    file_id uuid NOT NULL,
    source_id uuid NOT NULL,
    source_created_at timestamptz NOT NULL,
    PRIMARY KEY(token, file_id),
    FOREIGN KEY(source_id,source_created_at) REFERENCES bill_media_copies(source_id,source_created_at)
);
