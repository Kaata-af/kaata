-- Run once on the production Kaata database after the media cutover.
-- Abort the entire operation if even one file is still stored inline.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '30s';
ALTER TABLE tally_attachments ADD CONSTRAINT tally_bucket_only CHECK (media IS NULL);
ALTER TABLE bill_media_copies ADD CONSTRAINT bill_bucket_only CHECK (media IS NULL);
ALTER TABLE sponsor_images ADD CONSTRAINT sponsor_image_bucket_only CHECK (artwork IS NULL);
ALTER TABLE sponsor_video_chunks ADD CONSTRAINT sponsor_chunk_bucket_only CHECK (data IS NULL);
COMMIT;
