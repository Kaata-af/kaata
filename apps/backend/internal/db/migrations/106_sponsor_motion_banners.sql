-- The GIF is the identity used in placements, archives and analytics. Its
-- first frame is an ordinary immutable PNG usable by older clients.
ALTER TABLE sponsor_images
    DROP CONSTRAINT sponsor_images_content_type_check,
    DROP CONSTRAINT sponsor_images_artwork_check,
    ADD COLUMN poster_digest TEXT REFERENCES sponsor_images(digest),
    ADD CONSTRAINT sponsor_images_media_check CHECK (
        (content_type IN ('image/png', 'image/jpeg') AND poster_digest IS NULL
            AND octet_length(artwork) BETWEEN 1 AND 1048576)
        OR (content_type = 'image/gif' AND poster_digest IS NOT NULL AND poster_digest <> digest
            AND octet_length(artwork) BETWEEN 1 AND 2097152)
    );
