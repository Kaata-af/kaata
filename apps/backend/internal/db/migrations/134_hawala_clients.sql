-- An install advertises this capability after its local migration succeeds.
-- App version strings alone cannot distinguish builds with the same version.
ALTER TABLE installs ADD COLUMN hawala_v2 boolean NOT NULL DEFAULT false;
