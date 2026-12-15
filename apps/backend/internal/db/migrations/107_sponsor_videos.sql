-- Full clips are independent of the small posters/loops fetched by Home.
-- A single transaction publishes the digest and all chunks together.
CREATE TABLE sponsor_videos (
    digest TEXT PRIMARY KEY CHECK (digest ~ '^[a-f0-9]{64}$'),
    byte_length INTEGER NOT NULL CHECK (byte_length BETWEEN 1 AND 83886080)
);

CREATE TABLE sponsor_video_chunks (
    digest TEXT NOT NULL REFERENCES sponsor_videos (digest) ON DELETE CASCADE,
    chunk_no INTEGER NOT NULL CHECK (chunk_no BETWEEN 0 AND 159),
    data BYTEA NOT NULL CHECK (octet_length(data) BETWEEN 1 AND 524288),
    PRIMARY KEY (digest, chunk_no)
);
-- MP4 is already compressed. Skip TOAST recompression on upload.
ALTER TABLE sponsor_video_chunks ALTER COLUMN data SET STORAGE EXTERNAL;
