-- Bypass usage minimums without discarding the saved thresholds.
ALTER TABLE sponsor_placement
    ADD COLUMN banner_requirements_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    DROP CONSTRAINT sponsor_placement_banner_min_days_check,
    DROP CONSTRAINT sponsor_placement_banner_min_tallies_check,
    DROP CONSTRAINT sponsor_placement_banner_min_active_days_check,
    ADD CONSTRAINT sponsor_placement_banner_min_days_check CHECK (banner_min_days BETWEEN 0 AND 365),
    ADD CONSTRAINT sponsor_placement_banner_min_tallies_check CHECK (banner_min_tallies BETWEEN 0 AND 10000),
    ADD CONSTRAINT sponsor_placement_banner_min_active_days_check CHECK (banner_min_active_days BETWEEN 0 AND 365);
