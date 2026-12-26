-- Links the operator shares, and every click on them (docs/links.md).
--
-- A link was only a tag typed into an address. Nothing about it was saved, a
-- click was only known if the page behind it reported back, and nobody could
-- see why a click did not count. Now a link is a row with a short address,
-- kaata.af/go/<key>, and the server writes down each click before it sends the
-- visitor on.
CREATE TABLE links (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- Printed on paper and shared in posts, so it never changes and archiving
  -- never stops it from working.
  key          TEXT NOT NULL UNIQUE CHECK (key ~ '^[a-z0-9]([a-z0-9._~-]{0,62}[a-z0-9])?$'),
  title        TEXT NOT NULL CHECK (char_length(title) BETWEEN 1 AND 120),
  -- Groups the links of one post, video or flyer. Empty for a link of its own.
  campaign     TEXT NOT NULL DEFAULT '' CHECK (char_length(campaign) <= 80),
  channel      TEXT NOT NULL CHECK (channel IN ('facebook_ads', 'facebook', 'instagram', 'tiktok', 'youtube',
                 'telegram', 'whatsapp', 'sms', 'flyer', 'person', 'bill', 'other')),
  target       TEXT NOT NULL CHECK (target IN ('download', 'store', 'page', 'whatsapp', 'url')),
  target_value TEXT NOT NULL DEFAULT '' CHECK (char_length(target_value) <= 2000),
  note         TEXT NOT NULL DEFAULT '' CHECK (char_length(note) <= 500),
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  archived_at  TIMESTAMPTZ
);

-- The tags already in use. The first three travel through Google Play today.
INSERT INTO links (key, title, channel, target, note) VALUES
  ('bill_share', 'Bills opened by customers', 'bill', 'download', 'The download button on every shared bill.'),
  ('facebook_ads', 'Facebook ads', 'facebook_ads', 'download', ''),
  ('organic_posts', 'Social posts (general link)', 'other', 'download',
   'Android installs also land here when Google Play confirms one of your links but it is not clear which one.');
INSERT INTO links (key, title, channel, target, note)
SELECT DISTINCT ON (tag.key) tag.key, tag.title, 'whatsapp', 'download', 'Sent from the Outreach page.'
FROM (
  SELECT COALESCE((SELECT lower(btrim(value)) FROM outreach_settings WHERE key = 'slug.shopkeeper'), 'wa-shop') AS key,
         'Outreach to shopkeepers' AS title
  UNION ALL
  SELECT COALESCE((SELECT lower(btrim(value)) FROM outreach_settings WHERE key = 'slug.customer'), 'wa-cust'),
         'Outreach to customers'
) tag
WHERE tag.key ~ '^[a-z0-9]([a-z0-9._~-]{0,62}[a-z0-9])?$'
ON CONFLICT (key) DO NOTHING;

ALTER TABLE web_visits
  DROP CONSTRAINT web_visits_kind_check,
  ADD CONSTRAINT web_visits_kind_check CHECK (kind IN ('visit', 'download', 'store_click', 'click')),
  ADD COLUMN link_id BIGINT REFERENCES links(id) ON DELETE SET NULL,
  -- Ties what a visitor does next to the click that brought them.
  ADD COLUMN click_id UUID,
  -- This row is somebody arriving through a link. A click and the page view
  -- that follows it are two rows, and only the click is an arrival.
  ADD COLUMN arrival BOOLEAN NOT NULL DEFAULT FALSE,
  -- Why the row is not counted. Rows without a reason are counted.
  ADD COLUMN skip TEXT CHECK (skip IN ('bot', 'own', 'repeat')),
  ADD COLUMN country TEXT CHECK (country ~ '^[A-Z]{2}$'),
  ADD COLUMN os TEXT CHECK (os ~ '^[a-z]{2,20}$'),
  ADD COLUMN app TEXT CHECK (app ~ '^[a-z]{2,20}$'),
  ADD COLUMN scanned BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE web_visits v SET
  link_id = (SELECT l.id FROM links l WHERE l.key = lower(v.source)),
  os = CASE
    WHEN v.user_agent IS NULL THEN NULL
    WHEN v.user_agent ~* 'android' THEN 'android'
    WHEN v.user_agent ~* 'iphone|ipad|ipod' THEN 'ios'
    WHEN v.user_agent ~* 'windows' THEN 'windows'
    WHEN v.user_agent ~* 'macintosh|mac os' THEN 'mac'
    WHEN v.user_agent ~* 'linux' THEN 'linux'
    ELSE 'other' END,
  app = CASE
    WHEN v.user_agent IS NULL THEN NULL
    WHEN v.user_agent ~* 'instagram' THEN 'instagram'
    WHEN v.user_agent ~* 'messenger|fb_iab/orca|orca-android' THEN 'messenger'
    WHEN v.user_agent ~* 'fban|fbav|fb_iab|fbios' THEN 'facebook'
    WHEN v.user_agent ~* 'musical_ly|bytedancewebview|tiktok|trill' THEN 'tiktok'
    WHEN v.user_agent ~* 'telegram' THEN 'telegram'
    WHEN v.user_agent ~* 'samsungbrowser' THEN 'samsung'
    WHEN v.user_agent ~* 'opr/|opera|opt/' THEN 'opera'
    WHEN v.user_agent ~* 'edg/|edga/|edgios/' THEN 'edge'
    WHEN v.user_agent ~* 'firefox|fxios' THEN 'firefox'
    WHEN v.user_agent ~* 'crios/|chrome/|chromium/' THEN 'chrome'
    WHEN v.user_agent ~* 'safari/' THEN 'safari'
    ELSE 'other' END,
  -- An old printed code is written down by the server and again by the page it
  -- opens. Only the first of the two is the arrival.
  arrival = v.source IS NOT NULL AND (v.kind = 'download' OR (v.kind = 'visit' AND v.path LIKE '%?s=%'
    AND NOT EXISTS (
      SELECT 1 FROM web_visits d
      WHERE d.kind = 'download' AND d.source = v.source AND d.ip = v.ip
        AND d.user_agent IS NOT DISTINCT FROM v.user_agent
        AND d.visited_at BETWEEN v.visited_at - INTERVAL '5 minutes' AND v.visited_at)));

-- Until now each report worked this out again for every row it read. The word
-- "bot" alone also caught the Cubot phones sold in Kabul.
WITH judged AS (
  SELECT id, lower(user_agent) ~ 'bot|crawl|spider|slurp|curl|wget|headless|python-requests|go-http-client|facebookexternalhit|whatsapp|preview|monitoring|uptime'
             AND lower(user_agent) !~ 'cubot' AS bot,
         ROW_NUMBER() OVER (PARTITION BY kind, source, ip, user_agent, date_trunc('hour', visited_at)
                            ORDER BY visited_at, id) > 1 AS repeated
  FROM web_visits
)
UPDATE web_visits v SET skip = CASE WHEN j.bot IS TRUE THEN 'bot' ELSE 'repeat' END
FROM judged j WHERE j.id = v.id AND (j.bot IS TRUE OR j.repeated);

DROP INDEX idx_web_visits_ip_unclaimed;
CREATE INDEX web_visits_visitor ON web_visits (ip, visited_at DESC) WHERE ip IS NOT NULL;
CREATE INDEX web_visits_link ON web_visits (link_id, visited_at DESC) WHERE link_id IS NOT NULL;
CREATE INDEX web_visits_click ON web_visits (click_id) WHERE click_id IS NOT NULL;
CREATE INDEX web_visits_arrivals ON web_visits (visited_at DESC, id DESC) WHERE arrival;

-- Rows that led to no install are deleted after 180 days (see the privacy
-- page). Their daily totals stay, so a link's count never goes down.
CREATE TABLE web_visit_days (
  day          DATE NOT NULL,
  source       TEXT NOT NULL,
  arrivals     INTEGER NOT NULL DEFAULT 0,
  store        INTEGER NOT NULL DEFAULT 0,
  visits       INTEGER NOT NULL DEFAULT 0,
  store_clicks INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, source)
);

-- The link that brought an installation. Google Play names it exactly; the
-- same network within the hour is an estimate.
ALTER TABLE installs
  ADD COLUMN link_id BIGINT REFERENCES links(id) ON DELETE SET NULL,
  ADD COLUMN link_method TEXT CHECK (link_method IN ('play_referrer', 'ip_match'));
UPDATE installs i SET link_id = l.id, link_method = i.attribution_method
FROM links l
WHERE l.key = lower(i.source) AND i.attribution_method IN ('play_referrer', 'ip_match');
CREATE INDEX installs_link ON installs (link_id) WHERE link_id IS NOT NULL;

-- The link that brought an account opened in a browser, which has no install
-- of its own to carry it.
CREATE TABLE account_sources (
  account_id UUID PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
  source     TEXT NOT NULL CHECK (char_length(source) BETWEEN 1 AND 200),
  link_id    BIGINT REFERENCES links(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX account_sources_link ON account_sources (link_id) WHERE link_id IS NOT NULL;

-- Apple reports downloads by campaign name, and a link's key is that name.
ALTER TABLE apple_acquisition_daily DROP CONSTRAINT apple_acquisition_daily_source_check;
