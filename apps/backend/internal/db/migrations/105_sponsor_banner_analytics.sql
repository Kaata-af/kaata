-- A creative keeps its ID across reordering, pauses and re-publication.
-- Historical events stay attached to the artwork and URL the viewer saw.
CREATE TABLE sponsor_banner_ads (
    id BIGSERIAL PRIMARY KEY,
    tracking_id TEXT NOT NULL UNIQUE DEFAULT encode(gen_random_bytes(32), 'hex'),
    locale TEXT NOT NULL CHECK (locale IN ('en', 'fa', 'ps')),
    image_url TEXT NOT NULL,
    destination_url TEXT NOT NULL,
    position INTEGER, -- NULL when removed from the current placement
    active BOOLEAN NOT NULL,
    stopped_at TIMESTAMPTZ,
    UNIQUE (locale, image_url, destination_url)
);

-- Stamp the placement atomically, including saves by older admin servers.
-- Reading the public placement still only looks up the existing singleton.
CREATE FUNCTION assign_sponsor_banner_ads() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    item RECORD;
    tracking TEXT;
BEGIN
    UPDATE sponsor_banner_ads SET position = NULL, active = FALSE,
        stopped_at = CASE WHEN active THEN NOW() ELSE stopped_at END
    WHERE position IS NOT NULL;

    FOR item IN
        SELECT lang.key AS locale, art.slide, art.ord
        FROM jsonb_each(NEW.locale_settings) lang
        CROSS JOIN LATERAL jsonb_array_elements(lang.value->'slides') WITH ORDINALITY art(slide, ord)
    LOOP
        INSERT INTO sponsor_banner_ads (locale, image_url, destination_url, position, active)
        VALUES (item.locale, item.slide->>'image_url', item.slide->>'destination_url', item.ord, NEW.banner_enabled)
        ON CONFLICT (locale, image_url, destination_url) DO UPDATE
        SET position = LEAST(sponsor_banner_ads.position, EXCLUDED.position),
            active = EXCLUDED.active,
            stopped_at = CASE WHEN EXCLUDED.active THEN NULL ELSE sponsor_banner_ads.stopped_at END
        RETURNING tracking_id INTO tracking;

        NEW.locale_settings := jsonb_set(NEW.locale_settings,
            ARRAY[item.locale, 'slides', (item.ord - 1)::text, 'tracking_id'], to_jsonb(tracking));
    END LOOP;
    RETURN NEW;
END;
$$;

CREATE TRIGGER sponsor_banner_ad_ids BEFORE INSERT OR UPDATE OF locale_settings, banner_enabled
ON sponsor_placement FOR EACH ROW EXECUTE FUNCTION assign_sponsor_banner_ads();
UPDATE sponsor_placement SET locale_settings = locale_settings;

-- No account, Kaata install identifier, IP, URL or raw viewer token in events.
CREATE TABLE sponsor_banner_events (
    event_id UUID PRIMARY KEY,
    ad_id BIGINT NOT NULL REFERENCES sponsor_banner_ads(id),
    viewer_hash BYTEA NOT NULL CHECK (octet_length(viewer_hash) = 32),
    kind TEXT NOT NULL CHECK (kind IN ('impression', 'click')),
    occurred_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX sponsor_banner_events_occurred_at ON sponsor_banner_events(occurred_at);
