-- Keep the app audience with the creative when it leaves the carousel.
-- Existing creatives remain available on both feeds.
ALTER TABLE sponsor_banner_ads
    ADD COLUMN app_audience TEXT NOT NULL DEFAULT '',
    ADD CONSTRAINT sponsor_banner_ads_app_audience_check
        CHECK (app_audience IN ('', 'legacy', 'modern') AND (app_audience <> 'legacy' OR NOT selected_only));
