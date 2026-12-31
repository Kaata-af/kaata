# Architecture & Operations

This documents Kaata's check-in compatibility and announcements. For the current store-testing and production workflow, see the release/deploy section in CLAUDE.md. Other backend modules, including cloud sync and mutual accounts, have their own design documents.

## Check-in protocol

The mobile app fires a single non-blocking request on every launch:

```
POST /v1/check-in
Content-Type: application/json

{
  "install_id": "uuid-string",
  "app_version": "0.1.0",
  "platform": "android",
  "device_locale": "en-US"
}
```

Response:

```
{
  "server_time": "2026-05-17T12:00:00Z",
  "latest_version": "0.2.0",
  "force_update": false,
  "update": {
    "version": "0.2.0",
    "apk_url": null,
    "play_store_url": "https://play.google.com/store/apps/details?id=af.kaata.app",
    "release_notes": "Bug fixes."
  },
  "announcement": {
    "id": 12,
    "title": "Kaata is now on Play Store!",
    "body": "Install from Play Store for automatic updates.",
    "cta_label": "Open Play Store",
    "cta_url": "https://play.google.com/store/apps/details?id=af.kaata.app"
  }
}
```

`update` and `announcement` normally use `null` when there's nothing to report.
Some installed mobile builds interpret `null` as "keep the cached value".
The HTTP handler sends explicit withdrawals for those builds as described below.

## Server-side logic

The handler in `apps/backend/internal/checkin/`:

1. **Validate** — `install_id` must parse as a UUID. `app_version` and `platform` must be present.
2. **UPSERT install** — insert a new row in `installs` or, on conflict, update `last_seen_at`, `app_version`, `platform`, `device_locale`, and increment `check_in_count`.
3. **Look up the active release** — `SELECT * FROM app_releases WHERE platform = $1 AND is_active = TRUE ORDER BY published_at DESC LIMIT 1`.
4. **Compute response fields**:
   - `latest_version` ← `app_releases.version`, or echo the client's version when no release row exists.
   - `force_update` ← `client.app_version < app_releases.min_supported_version`.
   - `update` block ← present when `client.app_version < app_releases.version`; otherwise `null`. Its text is the row's `release_notes_fa` or `release_notes_ps` for an app in that language, and `release_notes` for any other app or when the row has no text in that language.
5. **Pick an announcement** — iterate active, unexpired announcements in published_at DESC order; pick the first one whose `min_app_version`/`max_app_version` window (where set) covers the client. At most one is returned.

### Rolling sign-in sessions

Shopkeepers sometimes return after months away. A credential on a stored
Android or iOS install gets 365 days from sign-in or renewal. Browsers,
unknown platforms and unclassified installs get 30 days. The server reads
the credential's install before check-in can backfill its platform. The
request body cannot extend that request's lifetime. Check-in renews after
seven days and upgrades an existing, valid 30-day phone token on first
contact, including on 3.0.1 and 3.1.1. Expired tokens require sign-in.
The JWT expiry and `auth_credentials.expires_at` move together.

A copied phone token can remain usable longer. Every authenticated request
checks the live credential, account and session epoch, even across servers.
Only refusals are cached. Sign-out, switching accounts, password reset,
disabling and deletion block old sessions immediately. A password change
keeps the session making the change and ends all other sessions.

### Installed mobile builds through 3.2.0

On Android and iOS, when no update is due, the handler returns the installed
version as `latest_version` and an update object with an empty `version`. This
clears an older offer from SQLite on the next successful check-in. Real
updates and minimum-version checks still take precedence.

On versions 2.2.2 through 3.2.0, a previously linked phone can have its
ledger but no sign-in token after a restore. A check-in without an
Authorization header can return a dismissible Home hint in the app language
when the onboarded install and its previously recorded device estimate match,
the account is active, and an unrevoked credential older than five minutes
still exists for that account and install. The device estimate never grants
access. Only a normal sign-in can reconnect the phone.

The hint uses announcement ID `-1` so dismissal survives restarts. A matching
authenticated check-in clears it with an empty title and body. A configured
announcement always takes priority. No customer details or sign-in links
are included in the hint. The app checks in on a fresh launch and when
returning to the foreground after more than five minutes since its last check.

## Version comparison

Versions are dotted decimals like `"0.2.1"` or `"1.10.3"`. The backend (`cmpSemver` in `apps/backend/internal/checkin/service.go`) compares component-by-component as integers. Missing components default to 0; non-numeric suffixes in a component (e.g. `"0.2.1-rc1"`) are stripped before parsing.

This means `"0.10.0" > "0.2.0"` correctly (lexicographic comparison would invert). We do **not** parse pre-release tags — `"1.0.0-beta" == "1.0.0"` per this rule. If you need real semver semantics later, replace `cmpSemver` with a tested library.

## Store delivery

Build the production profile and submit to TestFlight and Play closed testing.
After two-phone testing and explicit approval, promote those same builds through
their stores. See CLAUDE.md for the EAS and store promotion commands.

The stores publish the app. `app_releases` only decides what older versions say
about it. Current app update actions always open the official store. Existing
`/v1/download` links redirect to `/download`, preserving the QR source parameter
and analytics.

## Switching the update alert on and off

A version older than the newest active `app_releases` row of its platform shows a
black line on top of Home: the new version, one short text and a button to the
store. The × hides it for good for that version, so the text has to be right
from the start. Every version that people should be asked to install needs its
own two rows, once both stores offer it to everyone:

```sql
BEGIN;
INSERT INTO app_releases (
  platform, version, min_supported_version, play_store_url,
  release_notes, release_notes_fa, release_notes_ps
) VALUES
  ('android', '3.3.7', '0.1.0',
   'https://play.google.com/store/apps/details?id=af.kaata.app',
   'More accurate balances and more reliable backups.',
   'بیلانس‌ها دقیق‌تر و پشتیبان‌گیری مطمئن‌تر شد.',
   'بیلانسونه لا دقیق او شاتړونه لا باوري شول.'),
  ('ios', '3.3.7', '0.1.0',
   'https://apps.apple.com/us/app/kaata/id6789651127',
   'More accurate balances and more reliable backups.',
   'بیلانس‌ها دقیق‌تر و پشتیبان‌گیری مطمئن‌تر شد.',
   'بیلانسونه لا دقیق او شاتړونه لا باوري شول.');
COMMIT;
```

- **Leave `min_supported_version` at `0.1.0`.** A higher one locks older phones
  out of their books until they update.
- **Fill `play_store_url` in both rows.** The iOS row holds the App Store link in
  the same column. Android up to 2.0.0 shows no alert without it.
- **Fill `release_notes`.** Versions up to 3.2.0 go on showing the text of an
  older alert when it is empty. Two lines fit, about 50 characters on a narrow
  phone.
- `apk_url` is read only by copies installed from our website (0.9.1 and older).
  Google Play can't update those, and removing one also removes books that
  weren't copied anywhere. The link has to lead to help, not to a file.
- While an alert is on, 2.2.2 through 3.2.0 don't get the sign-in hint described
  above.

To switch it off, set `is_active = FALSE` on those two rows. A phone drops the
line at its next check-in.

## Publishing an announcement

```sql
INSERT INTO announcements (
  title, body, cta_label, cta_url,
  min_app_version, max_app_version, expires_at
) VALUES (
  'Kaata is on Play Store!',
  'Install Kaata from the Play Store for automatic updates.',
  'Open Play Store',
  'https://play.google.com/store/apps/details?id=af.kaata.app',
  '0.1.0', NULL,
  NOW() + INTERVAL '60 days'
);
```

- Use `min_app_version` / `max_app_version` to target a specific range; leave NULL for unrestricted.
- The mobile client shows at most one announcement at a time (the most recent active match), but persists/dismisses by `id`, so cycling announcements works as expected.
- To pull an announcement before its `expires_at`, set `is_active = FALSE`.

## Force-update flow

- The blocking screen lives at `app/update-prompt.tsx` in the mobile app. It cannot be dismissed; the only action is "Install update," which opens the platform’s official store via `Linking.openURL`.
- `force_update` is held in memory only — never persisted to `app_meta`. An updated client that hasn't yet checked in will not be falsely locked out.
- Because the app is offline-capable, `force_update` cannot be enforced when there is no network. The next successful check-in re-enforces it.
- The Stack screen for `/update-prompt` has `gestureEnabled: false` and `headerShown: false`. Android hardware back closes the app rather than dismissing the screen, which is acceptable for v0 — the user simply cannot reach the rest of the app without installing.

## Mobile-side persistence model

The mobile app's local SQLite has an `app_meta` key-value table that holds:

- `install_id` — UUID generated on first launch
- `last_checkin_at` — unix ms of last successful check-in
- `latest_known_version`, `latest_known_apk_url`, `latest_known_play_store_url`, `latest_known_release_notes` — last update info we heard about (drives the banner offline)
- `latest_announcement_id`, `latest_announcement_title`, `latest_announcement_body`, `latest_announcement_cta_label`, `latest_announcement_cta_url` — last announcement we heard about
- `dismissed_update_version` — last version the user explicitly dismissed; banner stays hidden until a newer version arrives
- `dismissed_announcement_id` — last announcement id the user explicitly dismissed

## Home sponsor banners

The API makes the Home ad decision. Older apps send no identity with
`GET /v1/sponsor-placement`. Their anonymous feed follows the global banner
and promotion button switches. It excludes banners reserved for selected
accounts and has no account identity to check for Gold.

Keep **Older app versions** enabled in **Admin → Sponsorships** to serve
legacy banners. Turning it off sets `legacy_enabled` to false and returns an
empty placement on the next online refresh. An old app that stays offline can
still show its previously saved placement.

### Choosing an audience

**Admin → Banners** sets the global switches, languages, order, rotation
and minimum usage. Each banner can be served to older apps, newer apps, or both.
Turn **Requirements** off to bypass the activity minimums while keeping the saved
values, or set an individual minimum to zero. Older apps that check minimums
locally still use a floor of one.
To keep different ads on each feed, set the old banner to older apps and the
new banner to newer apps in each supported language. Android build 107 and iOS
build 70 of Kaata 3.0.0 introduced the newer account and guest requests. Earlier
3.0.0 test builds use the older feed.

To reserve a banner for specific people, enable **Selected accounts only**
before publishing it. This setting requires the newer account feed. These
settings limit placement delivery. Media URLs remain public, so keep private
information out of the artwork and links.

**Admin → Users → Manage ads** controls one signed-in account across devices.
**Use defaults** follows the general carousel. **No ads** hides both the
carousel and promotion button. **Selected banners** limits the carousel to
the saved IDs for the current language in dashboard order. An empty match
shows no banners. Changing the artwork, destination or clip creates a new
ID that needs a new selection. Restoring the same creative restores its ID.
Pauses and enabled minimums still apply. The promotion button has its own switch.
On the newer feed, active Gold suppresses both, including store and manual grants.

The admin GET and PUT at `/v1/admin/users/{account_id}/ads` use `mode`
(`default`, `off` or `selected`) and `tracking_ids`. PUT checks
`expected_updated_at` against the revision returned by GET, initially null.
The placement editor sends `supports_audience: true` for selected accounts and
`supports_app_audience: true` for older/newer app targeting. The API rejects
older editors that cannot preserve a saved restriction.

### Mobile delivery

Signed-in Home requests `GET /v1/account/sponsor-placement?locale=en`
with the session token. The API takes both IDs from that token and checks
the binding. A phone without a session uses `POST /v1/guest/sponsor-placement`
with `locale` and `install_id`. Guests can only receive general banners.

That includes a phone that signed out or lost its session but still belongs to
an account. The API looks up that account and sends nothing when it has Gold,
**No ads**, **Selected banners** or a pending deletion. Released apps up to
3.1.1 send no request in this state, so they show no banner until the person
signs in again.

The default requirements are three full days since the installation first
reached the server, five reported tally creations and usage on two UTC days
in the last 365. Check-ins with tally, customer or share activity count.
These counters are per installation, persist across account changes on the
same installation and may group offline activity into one day. Selection
uses the existing check-in summaries and never reads ledger contents.

The focused main app route requests a fresh decision on entry, foreground,
account, book, language or membership changes, and once a minute while active.
Its internal bottom tabs share that decision and its downloaded artwork; only
Home displays the banner and button. Switching tabs does not interrupt media
staging or restart the decision request. Backgrounding ends the impression
window, but a previously approved same-scope placement can remain in memory
while a fresh no-store request revalidates it on resume. The artwork is visible
but non-interactive until validated; no new impressions or clicks are recorded.
It is never persisted as approval or reused across a route blur or scope change;
errors, timeouts and revocations discard it. A different placement must await
a server decision.
The response contains just the button and ordered slides for this viewer and
language. Media can be cached. The ledger loads independently. The server
can change ranking in `selectSlides` without changing the app or the separate
event reporting protocol.

### Managing the carousel and archive

Admin → Sponsorships shows the current carousel and archived banners for
the selected language. **New banner** can append artwork or replace a
specific slot. **Archive** hides a banner, **Restore** appends it, and
**Swap** trades it for one in the carousel. Swapping works even with all
eight slots filled. The displaced banner keeps its artwork, destination
and analytics. **Undo** uses the revision returned by that save, so it
cannot overwrite someone else's later changes.

Each banner has a **Show ad indicator** setting, on by default. Disable it
for first-party Kaata promotions that do not need an advertisement label.
The slide's `hide_ad_indicator` flag is preserved in the archive and does
not change its tracking ID, destination, or audience. The current editor
sends `supports_ad_indicator: true` to protect saved settings from older
editors. Mobile clients that understand the flag omit the disclosure when
it is set; older app versions continue showing it.

The admin placement GET and PUT responses include an `archived` array
from `sponsor_banner_ads` rows with no position, including ads that
never received traffic. A save sends only the desired carousel for each
language with the existing placement settings and revision. The database
updates the archive in the same transaction. A global pause keeps the
current lineup. Archiving the last banner across all languages switches
display off. **Restore & show** or **Publish banner** enables the first
banner in an empty placement. Public placement responses omit the archive.

### Animated banners

Banner covers can be wide PNG and JPEG images up to 1 MiB, GIFs up to
2 MiB, and landscape MP4 or WebM clips up to 20 MiB and 10 seconds long.
The browser decodes videos locally and converts them to silent loops in a
worker. Only the resulting GIF is uploaded. Clips narrower than 2:1 get
side padding. Use the carousel interval as a guide to how much of a clip
will play before the next slide.

The API limits GIFs to 1024 × 512 pixels, at least 2:1, 120 frames, and
12 million canvas pixels across all frames. It checks those limits before
decoding, re-encodes the animation with a minimum 50 ms frame delay, and
saves its first frame as a PNG. Migration 106 links the two assets. The GIF
remains the canonical `image_url` in the editor, archive and analytics.
The still and animation report to the same tracking ID.

Home stages `poster_url` with other stills. It fetches the GIF on demand when
the active slide is at least half visible, interactive and motion is enabled.
The poster stays usable during download, offline or on a decode failure.
Only the active visible slide plays. The dashboard archive and analytics
use posters by default.

### Full video ads

In **Sponsorships**, choose **Play full video** on a new or existing
banner. Upload an H.264 MP4 with optional AAC audio, up to 80 MiB and
three minutes, in either orientation. The editor can generate a still cover
or keep a custom one, including a silent loop. The cover, clip and link
belong to the same ad. The editor sends `supports_video: true` when saving
so an old dashboard tab cannot accidentally remove clips.

The authenticated `POST /v1/admin/sponsor-videos` endpoint expects a
multipart `video` field. Local servers need `ffmpeg` and `ffprobe` on PATH.
The production image includes both. The server copies the video and audio
streams into a seekable MP4 with its index at the front, verifies the
result and stores it in PostgreSQL in 512 KiB chunks (migration 107).
Identical files share storage. Public GET and HEAD on
`/v1/sponsor-videos/<digest>.mp4` support single byte ranges. Uploads are
public media, even if the placement is later archived. Database backups
include the video bytes.

The decision includes the optional `video_url` for approved slides. Home never
preloads the full clip. Tapping a video banner pauses rotation and opens
an in-app player with sound. Leaving the app, app lock and following the
advertiser’s link pause playback. The website or WhatsApp action remains
available during loading and if playback fails.

### Banner analytics

Migration 105 assigns a stable `tracking_id` for each combination of language,
image and destination, including slides already configured. Reordering or
pausing preserves history. Migration 108 includes the video digest in this
identity. A different link, cover or clip gets separate results.
Slides without an ID generate no events.

The loaded, interactive slide counts once per focused, foreground workspace
visit, even when switching to another bottom tab temporarily hides it. At
least half its frame must be in the Home scroll viewport for a continuous
second. A successful URL handoff counts as a click and qualifies an earlier
impression if needed. Preloads, failed
opens, transitions and repeated carousel loops cannot add extra views.
This measures link openings. It cannot verify page loads or conversions.

A tap to watch qualifies the impression. The player reports `video_play`
on actual playback and `video_complete` on reaching the end, each at most
once per opening. Seeking to the end can count. Only a successful handoff
to the advertiser’s destination records a click.

`POST /v1/sponsor-events` accepts up to 50 events at a time. The phone
stores up to 200 unsent events under `sponsor_events_v1` for retries within
seven days, keeping event UUIDs stable. A separate random viewer UUID is
generated only on the first event. The server hashes it for distinct counts
and deduplicates by event UUID. Daily cleanup deletes events older than 90 days.

Admin → Banner analytics uses `GET /v1/admin/sponsor-analytics?days=30`
with 1, 7, 30 or 90 calendar days through today in Kabul. Unique viewers
and clickers count installations independently across the selected period,
per day and per banner. Adding the daily or banner counts can double-count
the same installation. The click-through rate divides all clicks by impressions.

## Historical v0 scope

Ledger data (shopkeeper, customers, entries) is **never** sent to the backend. Only the install ID, app version, platform, and locale leave the device. The backend has no schema for ledger data in v0.

## Admin dashboard (admin.kaata.af)

The operator analytics dashboard is **not a separate service**. It's the same
`kaata-web` bundle: the SPA checks `window.location.hostname` and, when the first
label is `admin`, renders the dashboard at `/` instead of the marketing site
(`IS_ADMIN_HOST` in `apps/web/src/App.tsx`). It reads `GET /v1/admin/{stats,users}`
on the **existing** backend (`api.kaata.af`, via `VITE_BACKEND_URL`). recharts is
code-split so it never ships in the public bundle, and `kaata.af/admin` is
retired — `/admin` on the public host is a 404.

**Backend gating.** The admin routes are wrapped in `AdminKeyMiddleware`
(`apps/backend/internal/httpx/admin_auth.go`): when `ADMIN_API_KEY` is unset the
whole group **404s** (no admin surface at all). When set, every request needs
`Authorization: Bearer <ADMIN_API_KEY>` (constant-time compared). `OPERATOR_ACCOUNT_IDS`
(CSV of `accounts.id`) filters your own accounts out of the aggregates;
`OPERATOR_IPS` (CSV) drops your own web visits. Anonymous installs (never signed
in) **cannot** be operator-filtered (no account, no stored IP).

**One-time setup:**

1. **Cloudflare DNS** — add an `admin` record mirroring whatever `kaata.af`/`www`
   points at. ⚠️ Set it to **DNS only (grey cloud)** first: Dokploy/Traefik issues
   the Let's Encrypt cert over an HTTP-01 challenge on `:80`, which the orange-cloud
   proxy intercepts. Once the cert issues, flip it back to **Proxied (orange)** to
   match `kaata.af`.
2. **Dokploy → `kaata-web` Application → Domains** — add `admin.kaata.af`, path `/`,
   same container port as the existing `kaata.af` entry, HTTPS on (Let's Encrypt).
   Then **redeploy `kaata-web`** so the latest admin code is built. No build-arg
   change needed (`VITE_BACKEND_URL=https://api.kaata.af` already set). **Do NOT**
   set `VITE_ADMIN_API_KEY` — it would bake the secret into the public JS. The
   dashboard uses a paste-once login (stored in the admin subdomain's `localStorage`).
3. **Dokploy → `kaata-backend` Application → Environment** — set
   `ADMIN_API_KEY=$(openssl rand -hex 32)` and
   `OPERATOR_ACCOUNT_IDS=<your account uuid>`, then **redeploy** (env-only changes
   don't auto-trigger). Look up your account id with:
   ```sql
   SELECT id, email, name FROM accounts WHERE LOWER(email) = LOWER('<your-google-email>');
   ```

**Verify:**

```
curl -s -o /dev/null -w "%{http_code}\n" https://api.kaata.af/v1/admin/stats               # expect 401 (or 404 if key unset)
curl -s -o /dev/null -w "%{http_code}\n" -H "Authorization: Bearer <KEY>" \
  "https://api.kaata.af/v1/admin/stats?bucket=day&points=30"                                # expect 200
```

Then open `https://admin.kaata.af`, paste the key once. The dashboard shows the
funnel, DAU/WAU/MAU, retention, language split, source attribution, a signed-in
users drill-down (identity + kaatas + tally counts + last-seen), and a "Not
signed in" table of anonymous installs (telemetry only — no name/phone, because
the ledger never leaves the device without sign-in + sync).

## Operational sanity checks

```sql
-- How many installs have phoned home today?
SELECT COUNT(*) FROM installs WHERE last_seen_at > NOW() - INTERVAL '24 hours';

-- Distribution of app versions in the wild
SELECT app_version, COUNT(*) FROM installs GROUP BY app_version ORDER BY 2 DESC;

-- Active announcements
SELECT id, title, min_app_version, max_app_version, expires_at
FROM announcements WHERE is_active = TRUE AND (expires_at IS NULL OR expires_at > NOW())
ORDER BY published_at DESC;
```
