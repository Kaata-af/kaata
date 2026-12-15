-- Keep the same onboarding grace period and activity requirements in every locale.
ALTER TABLE sponsor_placement
    ADD COLUMN banner_min_days INTEGER NOT NULL DEFAULT 3 CHECK (banner_min_days BETWEEN 1 AND 365),
    ADD COLUMN banner_min_tallies INTEGER NOT NULL DEFAULT 5 CHECK (banner_min_tallies BETWEEN 1 AND 10000),
    ADD COLUMN banner_min_active_days INTEGER NOT NULL DEFAULT 2 CHECK (banner_min_active_days BETWEEN 1 AND 365);
