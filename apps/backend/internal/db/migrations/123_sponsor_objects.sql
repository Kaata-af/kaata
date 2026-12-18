-- Keep the public digest and range API stable while old files are migrated.
-- Each new asset or chunk has its own opaque key, size and SHA-256 record.
ALTER TABLE sponsor_images
    ALTER COLUMN artwork DROP NOT NULL,
    ADD COLUMN object_key text UNIQUE REFERENCES media_objects(object_key),
    ADD CONSTRAINT sponsor_image_storage CHECK (num_nonnulls(artwork, object_key) = 1),
    DROP CONSTRAINT sponsor_images_media_check,
    ADD CONSTRAINT sponsor_images_media_check CHECK (
        (content_type IN ('image/png', 'image/jpeg') AND poster_digest IS NULL
            AND (artwork IS NULL OR octet_length(artwork) BETWEEN 1 AND 1048576))
        OR (content_type = 'image/gif' AND poster_digest IS NOT NULL AND poster_digest <> digest
            AND (artwork IS NULL OR octet_length(artwork) BETWEEN 1 AND 2097152))
    );

ALTER TABLE sponsor_video_chunks
    ALTER COLUMN data DROP NOT NULL,
    ADD COLUMN object_key text UNIQUE REFERENCES media_objects(object_key),
    ADD CONSTRAINT sponsor_chunk_storage CHECK (num_nonnulls(data, object_key) = 1);

-- Uploads stage retired objects. Publishing activates them in the same
-- transaction as the public digest. Only unreferenced objects are collectible.
CREATE FUNCTION retire_sponsor_object() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' OR OLD.object_key IS DISTINCT FROM NEW.object_key THEN
        UPDATE media_objects SET retired_at = clock_timestamp()
         WHERE object_key = OLD.object_key;
    END IF;
    RETURN NULL;
END;
$$;
CREATE TRIGGER retire_sponsor_image
    AFTER DELETE OR UPDATE OF object_key ON sponsor_images
    FOR EACH ROW WHEN (OLD.object_key IS NOT NULL)
    EXECUTE FUNCTION retire_sponsor_object();
CREATE TRIGGER retire_sponsor_chunk
    AFTER DELETE OR UPDATE OF object_key ON sponsor_video_chunks
    FOR EACH ROW WHEN (OLD.object_key IS NOT NULL)
    EXECUTE FUNCTION retire_sponsor_object();
