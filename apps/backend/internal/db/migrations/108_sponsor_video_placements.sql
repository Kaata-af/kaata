-- The same cover can lead to different clips. Preserve every existing ID
-- and keep unmodified non-video banners unique when video_digest is NULL.
ALTER TABLE sponsor_banner_ads
    DROP CONSTRAINT sponsor_banner_ads_locale_image_url_destination_url_key,
    ADD COLUMN video_digest TEXT REFERENCES sponsor_videos(digest),
    ADD CONSTRAINT sponsor_banner_creative UNIQUE NULLS NOT DISTINCT
        (locale, image_url, destination_url, video_digest);

CREATE OR REPLACE FUNCTION assign_sponsor_banner_ads() RETURNS trigger LANGUAGE plpgsql AS $$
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
        INSERT INTO sponsor_banner_ads (locale, image_url, destination_url, video_digest, position, active)
        VALUES (item.locale, item.slide->>'image_url', item.slide->>'destination_url',
                substring(item.slide->>'video_url' FROM '^/v1/sponsor-videos/([a-f0-9]{64})[.]mp4$'),
                item.ord, NEW.banner_enabled)
        ON CONFLICT ON CONSTRAINT sponsor_banner_creative DO UPDATE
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

ALTER TABLE sponsor_banner_events
    DROP CONSTRAINT sponsor_banner_events_kind_check,
    ADD CONSTRAINT sponsor_banner_events_kind_check
        CHECK (kind IN ('impression', 'click', 'video_play', 'video_complete'));
