-- Existing creatives keep their disclosure. First-party promotions can hide it.
-- Store the preference on the stable creative as well as the active carousel
-- so archiving and restoring do not reset the operator's choice.
ALTER TABLE sponsor_banner_ads
    ADD COLUMN hide_ad_indicator BOOLEAN NOT NULL DEFAULT FALSE;
