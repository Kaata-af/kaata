# Admin activity and reporting calendar

## Accounts across mobile and web

The user directory keeps one row per proven signed-in account. Its `platforms`
contains every known linked platform (iOS, Android and Web), and the platform
filter matches any of them. The existing `platform` / `app_version` pair still
describes the most recently seen installation or browser session. Names, phone
numbers and email text are never used to guess that two accounts are one user.
The latest nonempty shop profile and acquisition source remain available when
the newest session is a browser that has never reported those fields.

Browser sign-ins use independent session/device identities so signing out or
switching accounts in one tab cannot rebind another tab or a phone. These are
browser sessions, not fresh app installations. App install totals, recent app
installs, device estimates, acquisition, activity and retention reports leave
web sessions out. Account `install_count` and `excluded_installs` likewise count
only app installations; `web_session_count` is separate. Existing browser rows
with an exact `app_version = 'web'` marker and an unknown platform are classified
as web without guessing the platform of other older installations.
The growth reporting rule version changes once so previously recorded weeks
are recomputed with the same app-only definition.

Overview separately shows `web_accounts_total` and `web_active_7d`, counting each
proven account once even when it has signed in through several browsers or tabs.
The same operator and test exclusions apply. An authenticated, visible, online
web workspace sends a best-effort activity update at most once per minute to
`POST /v1/account/web-activity`. The server derives the account and session from
the verified credential, updates only that existing browser session, and never
creates an install or changes a known phone's platform. This keeps account
last-seen times current without adding website visits or store attribution.

## App installation activity

The Overview activity chart and DAU count the same thing: distinct app installs
that checked in, including signed-out users and people who only read a balance.
They do not count ledger events or signed-in accounts. Repeated check-ins count
once per bucket; operator and test data (see "Test data and frozen weeks") is
excluded from both metrics.

DAU is the current calendar day. WAU and MAU are distinct installs over the
current day plus the preceding 6 or 29 days; daily counts must not be summed.
The daily chart and these KPIs are computed in one SQL statement so concurrent
check-ins cannot make today's chart point disagree with DAU.

## 100,000 users by the end of 2026

Overview leads with a fixed goal of **100,000 total users by December 31, 2026**.
The deadline is exclusive January 1, 2027 at 00:00 in Kabul
(`2026-12-31T19:30:00Z`); it never automatically advances to another year.

The goal counts the same population as `reportedRows(userRows(users))`: one
non-excluded signed-in account, including dormant accounts without installs,
plus one non-excluded installation without a proven account link. Unidentified
Ninja users are included. Operator accounts and manually excluded accounts are
left out; anonymous installation exclusions use the shared reporting rules
below. A proven account link takes precedence over a single unambiguous active
legacy credential link, matching the directory. Signed-in accounts with several
installations count once. Unlinked reinstalls can count separately, so this is
a tracked-user count, not a verified count of distinct people.

`GET /v1/admin/stats` adds `users_total`, `users_accounts` and `users_anonymous`.
All three are computed in the first existing aggregate SQL statement, with the
directory resolver and reporting exclusion CTEs, rather than fetching the full
user directory and its profiles/vaults on every Overview refresh. The total is
independent of the selected activity range and is the sum of the two splits.
Raw directory counts include flagged test records and are not a substitute.

The required weekly compound percentage uses the count `N` and timestamp from
that server response. With `D` fractional days remaining:

```
required weekly percent = 100 × expm1(log(100000 / N) × 7 / D)
next-seven-day total    = ceil(N × exp(log(100000 / N) × min(7, D) / D))
average net new per day = ceil((100000 - N) / D)
```

The displayed percentage rounds upward to two decimals. Days/weeks are not
rounded before computing the rate. The next-seven-day target caps at 100,000
when fewer than seven days remain. The daily average is a separate even pace,
not the first day's addition on the compound path. Milestones are 1k, 5k, 10k,
25k, 50k, 75k and 100k; the next one strictly above the current count is shown.
The snapshot time is visible in Kabul time; browser clocks do not alter the
required pace for an old snapshot.

Zero users has no percentage baseline; it shows absolute acquisition targets
using an even pace instead. Missing, invalid or unsupported user snapshots
show unavailable, never zero or an installation-count fallback. A reached goal
caps the progress bar at 100% while preserving the actual count. After the
deadline, the goal closes without rolling forward or presenting the current
total as a historical year-end result. An unrepresentable last-moment weekly
rate shows the remaining absolute requirement rather than Infinity.

The old 7% benchmark is removed from the dashboard. **Weekly activity** still
shows actual weekly active-install counts, rates and completed-week history.
The in-progress week also shows an **activity pace target**, with a progress
bar, deadline and remaining-device count. It applies the exact required
total-user weekly factor to the previous completed week's active-install count,
rounding the result up to a whole device. For example, a 48.30% required pace
and 507 active last week produces a target of 752; 595 active so far means
157 more needed. The exact underlying rate is used, not the rounded label.
This is a live activity benchmark that recalculates with the total-user
snapshot; it does not establish whether the cumulative-user goal will be met.
It appears only with a valid open goal, nonzero previous active count, valid
current count, comparable tracking/calendar and a total-user snapshot inside
that reporting week. Zero current activity is valid. No legacy 7% fallback is
used. If the last week straddles year-end, the deadline is shortened to the end
of December 31 and the compound factor is prorated over that reporting period.
Progress caps at 100% visually while retaining the actual active count and
"reached so far" wording; unfinished weeks never receive a final verdict.
Those activity rates are not total-user acquisition, and there is no fabricated
"on track" verdict or acquisition history. Legacy backend growth target fields
and frozen-week rules remain compatible; they do not drive the year-end goal.

## Midnight and historical data

New reporting days start at midnight in `Asia/Kabul` (19:30 UTC). Weekly buckets
start on Saturday and end on Friday (migration 060). Working days are Saturday
through Thursday; Friday activity still counts toward the full reporting week.
Previously frozen Monday weeks are preserved with their original counts, rules
and timestamps. Saturday windows are computed from canonical daily history and
stored separately; old aggregates are never shifted to a different weekday.
This is independent of the PostgreSQL session timezone and the
operator's browser timezone. The web dashboard refreshes at that midnight, in
addition to its regular polling and refresh on return from a hidden tab.

Migration 036 preserves `install_active_days` as UTC history and introduces
`install_active_hours`, keyed by install and Kabul-aligned hour. A UTC-aligned
hour would straddle Kabul midnight and is unsuitable. Check-in writes both
sources in one statement; repeated writes OR the usage flag.

`analytics_calendar.kabul_since` records the cutover day. The `admin_active_days`
view uses legacy UTC dates before that day and Kabul dates thereafter.
`admin_install_dates` uses the corresponding calendar for historical cohort
comparisons. Stats and growth expose `activity_timezone_since`, and the dashboard
discloses the historical boundary. Never reinterpret old UTC dates as precise
Kabul activity: the old records did not retain check-in times.

For a mid-day rollout, the migration seeds today's latest known check-in per
install, requiring matching UTC activity evidence so auth-only install stubs
are not counted. This preserves today's distinct-device count. It cannot
reconstruct earlier hourly activity; hourly history before
`analytics_calendar.started_at` is incomplete. Existing ledger events are not
used to fabricate missing check-ins.

## Clock times and busy hours

Overview's **Activity & installs** card opens on **Daily**, showing the last
30 days, with 7/30/90-day ranges and the calendar cutover disclosure. **Hourly**
offers 24-hour, 7-day and 30-day ranges. Each point is one Kabul-aligned clock
hour. Its tooltip shows the complete date and hour interval, and identifies
the current hour as in progress. Background refreshes show a small spinner in
a reserved slot beside the chart description, keeping the view and range
controls stationary. Switching granularity cannot temporarily label cached
daily points as hourly points; query keys and placeholder data include the bucket.

The daily chart keeps today's counts so far (filled dots) and adds an estimate
for the whole day (dashed line, hollow ring), one for active app installs and one
for new users, which are the chart's first recognized devices. `day-projection.ts`
divides the count by the share of a usual day that had passed at this Kabul
time: the median over the last four same weekdays or, with fewer than three
usable ones, over the last seven days. Each estimate uses its own hours, because
new devices and activity do not come at the same time of day. Both come from
`/v1/admin/day-comparison` and are read once per Kabul day. There is no estimate
below ten today, or before a quarter of a usual day has passed.

**Busy hours** shows a typical day's 24 clock hours over the last 7 or 30 days.
Each value is the mean of the recorded completed hours for that hour of day,
including genuine zero counts. Activity uses only hours whose starts are at or
after `hourly_tracking_since` (the exact migration 036 instant, including its
fractional seconds). The incomplete migration hour, current hour and missing
coverage do not enter its denominator. Installs have their own coverage counts.
The tooltips show the sample counts. Positive tied peaks are displayed together;
an all-zero or unknown series has no busiest-hour claim. Counts represent
check-ins, including background check-ins, not session opens or time spent.

The **Latest installs** list shows ten eligible devices, newest effective install
time first, with a visible date and `HH:mm:ss` clock in Kabul. The effective
timestamp is `LEAST(installed_at, first_seen_at)`, matching Users; hourly install
bins use the same timestamp. First server contact is retained as a separate
tooltip because an offline install may arrive later. Daily/cohort history keeps
the existing calendar contract. Names are display labels from the verified
account link or the device's reported self-name, not identity evidence. All
install and activity views reuse the operator/manual test exclusion rules.

The existing `/v1/admin/stats?bucket=hour&points=…` report supplies the hourly
series, `hourly_tracking_since` and `latest_installs`. No new mobile telemetry or
schema migration is required. An older backend without coverage metadata shows
unknown activity instead of invented zeroes; its exact-install list directs the
operator to Users. Existing live invalidation and polling refresh these views.

Verification for the October 15, 2026 follow-up: 26 focused frontend date/hour
and weekly-calendar tests passed, including a browser timezone outside Kabul;
the production web build passed. The complete admin and check-in packages plus
the fractional-second hourly-cutover regression passed against isolated
PostgreSQL 18, without skips or production data access. No mobile version or
store-distribution change accompanies this dashboard update.

## Comparing days at the same hour

**Activity & installs → Compare days** overlays two to seven Kabul days,
initially today and yesterday. The comparison opens on **First recognized devices**
and also offers **Active installs**. Choose a cumulative or hourly chart and a
common hour cutoff. Daily remains the dashboard's initial chart view. Presets
select today/yesterday, the last seven
days including today, the last seven completed days, or today and the same
weekday in each of the preceding four weeks. Custom dates must be distinct
and fall within the last 90 reporting days. Add, remove or edit dates, then
apply the selection together.

Choose any selected date as the comparison baseline. The table shows each
day's cumulative total through the cutoff and its absolute and percentage
change against that baseline, even when the chart is in hourly mode. Hiding a
line does not remove its day from the table, change the baseline, or change
the common cutoff. At least one line stays visible. Remembered controls hold
only non-sensitive chart preferences; presets retain their relative meaning
after midnight. A reset recovers from stale custom dates or invalid settings.
CSV export includes the selected metric's chart values, with the chart mode,
Kabul timezone, cutoff and snapshot time; unknown values are empty cells.

The selection has its own query key and receives the existing live, 60-second
and midnight refreshes. Changing the selection never relabels cached results
from other dates.

The default cutoff is the latest hour completed on all dates. At 14:37 Kabul,
today and yesterday are both compared through 14:00. A cumulative point
labelled 14:00 counts midnight up to, but excluding, 14:00. An hourly point
labelled 14:00 counts only 13:00–14:00; hour 0 has no preceding-hour value.
Before 01:00 there is no completed hour yet if today is selected. Historical
dates can compare through 24:00, the end of each day. Every selected date,
including hidden lines, participates in the common cutoff. The chart, table
totals, absolute changes and percentages use that cutoff; a zero baseline
never produces an infinite percentage.

Daily includes the current hour for today and full totals for past days.
**First recognized devices** uses the same acquisition metric in both views.
For completed days, compare through 24:00 to match the full Daily total.
Earlier cutoffs compare only the selected part of each day.

`GET /v1/admin/day-comparison` accepts one of:

- `preset=today-yesterday|last7|last7-complete|same-weekday`, resolved from one
  captured server time in Kabul.
- `days=YYYY-MM-DD,YYYY-MM-DD,...`, two to seven distinct dates in display order.
- Legacy `day=YYYY-MM-DD&compare_day=YYYY-MM-DD`; omitted legacy dates still
  default to today/yesterday, and selecting the same date twice remains valid.

The response adds ordered `days[]` while retaining `day` and `compare_day` as
aliases of the first two entries for compatibility. Each day has 25 boundaries
(0–24), cumulative `active` and `first_recognized_devices`, their preceding-hour
counterparts prefixed with `hourly_`, completed-hour limits and tracking coverage.
The API carries `installs` and `hourly_installs` for older clients.
Top-level metadata includes server time and date-picker bounds. Invalid,
future, out-of-range, duplicate custom dates, mixed selection parameters,
unknown presets and custom selections outside the two-to-seven limit return 400. All days and both metrics come from one database snapshot and apply the
existing operator and test exclusions. An older server without `days[]` does
not silently render a requested multi-day comparison as a two-day result.

Active counts deduplicate installation IDs across the whole selected day's
prefix. Adding the existing hourly activity totals would count the same
installation repeatedly. Conversely, hourly activity counts distinct installs
within that individual hour; subtracting consecutive cumulative active totals
would count only installations making their first appearance that day and is
not an hourly-active metric. Activity includes signed-out and background
check-ins; it does not count authenticated accounts or the separate device estimate.
First recognized devices count once by native device identifier, at first
server contact. Daily and
Compare days use Kabul boundaries for first recognized devices, including dates
where Daily still shows activity and setup history by UTC.

Hourly history cannot reconstruct exact by-minute activity. Unfinished hours
are not compared. A date whose midnight precedes the exact hourly tracking
start has unknown cumulative activity, including a partially recorded rollout
day; its install counts remain available. Individual hourly active values on
that rollout day are available only when the entire preceding hour starts at
or after the exact tracking start. Missing coverage and future hours are
`null`, not zero. This feature adds no migration or mobile telemetry.

Focused checks: `go test ./internal/admin -run TestDayComparison` from
`apps/backend`, against a disposable `POSTGRES_TEST_URL`, and
`bun test src/pages/admin/day-comparison-model.test.ts src/pages/admin/day-comparison.test.tsx`
from `apps/web`. They cover cross-hour deduplication, hour/midnight boundaries,
coverage gaps, multi-day ordering, presets, selection validation, timezone
independence, common cutoffs, baselines, visibility, preferences and CSV output.

## Landing pages

**Activity → Landing pages** (`/overview?report=landing`) answers one question
first: did fewer people come, or did fewer of them go on to a store, since when,
on which phones, and only from the ads or from everybody. The numbers, the days
and the breakdown below it explain that answer.

`GET /v1/admin/landing?days=7|30|90&page=/hawala&at=2026-12-27T12` (an hour in
Kabul) reads `web_visits`, `installs` and `accounts`. Without `days` the chart is
long enough to show the compared moment. `landing.go` counts, `landing-model.ts`
judges and writes the sentences.

- **Visit:** one browser (network address and user agent) that opens a public
  page through one link, or without any. Reloads and other pages within an hour
  are the same visit. Two people with the same kind of phone behind one mobile
  address can look like one, so visits are slightly too low in busy hours.
- **Tapped:** visits with a tap on a store button within an hour after them. A tap
  belongs to the latest visit before it.
- **Installed:** installs of the link, counted when they happened, as a share of
  the visits through links in the same time.
- **Signed up:** new accounts of the link, counted once when they were opened: in
  a browser through `account_sources`, in the app through the first install.
- **Proven by Google Play:** installs whose link or kind of link Google Play
  named. All others, iPhones included, are matched by network and are estimates.

What counts and what does not:

- **Pages** are `/`, `/personal`, `/inventory`, `/hawala`, `/download`, `/pricing`
  and `/links` (`landingPages`), whatever the language in the address. Visits to
  other public pages are only named in the help text.
- **Ads** are links with the channel Facebook ad, and unsaved names that start
  with `fb-`. Everything else is "others".
- A browser remembers its last link for 30 days. Somebody who comes back without
  the link in the address did not come through the ad again, so this is no visit.
- Links that open a store or a chat directly skip the pages. Their installs are
  only in Links, or they would stand against visits that never happened. The same
  goes for a link that opened a store at any time in the loaded days, because
  nothing remembers when its target was changed.
- An install does not know the page or the country of its visit, so those two
  breakdowns stop at the tap.
- Robots, own devices, operator accounts and operator networks never count.
- Visits are counted since 26 December 2026, 03:00 in Kabul (`landingSince`), and
  their country since 13:00 that day. Earlier hours are left out of the chart and
  never compared, because they are unknown and not zero.
- Visits without an install are deleted after 180 days (`visit.Retention`). The
  ones that stay would look like days on which everybody tapped, so older hours
  are unknown too (`landingKnown`).

**Before and after.** The later side runs from the moment to the last full hour
whose visits had an hour to tap, 28 days at most. The earlier side is as long and
lies whole days before it, so both cover the same hours of the day. When little
was counted before the moment, the later side ends early. The page then speaks of
that time and adds the last 24 hours.

Without a chosen moment the server looks for one (`landing_search.go`). For the
visits and for the share that taps, of the ads and of the others, it splits the
last 28 days at the hour where the two parts differ most, then looks again after
that hour until nothing else changed. So it finds the last clear change within 14
days. Hundreds of hours always hold something by chance, so a split needs four
standard errors, and the two equal sides around it three. Days may differ by a
fifth without a reason. The page compares around the change that moved the most
taps a day and names the others in one sentence.

The page judges both sides again (`landing-model.ts`):

- A share changed when the difference is at least three standard errors and 8% of
  the share. It is the same when it is close and could not be far off either.
  Anything between is "can be chance". Below 50 visits a side, or five expected
  taps, it is "too few to say", and below 30 visits no percentage is shown.
- Visits changed when they moved by a fifth and by three standard errors.
- Installs come up to days after their visit. They are only judged, and only shown
  as a share, when a side is three days long and the visits did not change much.
  Otherwise the share would jump although the same people install as before.
- A page, a link or a phone is named as the source only when it alone changed, or
  when nothing in it changed and more visits are of a kind that always tapped less.

`landing-changes.ts` lists the changes of the pages for the marks in the chart.
[The landing pages' document](web-landing-pages.md#changing-a-page) says when to
add one. The page never says that a change caused anything, only that one was
marked near the moment.

The report takes about a second for a few hundred thousand visits and is cached
for a minute (`cache.go`). Most of that time goes into sorting visits by browser,
so an index would not help.

## Page addresses

Every page has its own path: `/billing`, `/billing/<account>`,
`/users/<account>`, `/users?view=onboarding`, `/overview?report=features`.
`admin-url.ts` reads and writes them. Links are plain `<a href="/…">` elements;
the shell in `AdminApp.tsx` follows an ordinary click without loading the page
again. The web server answers every path on the admin host with the same
document, so a reload opens the same page. Addresses from before, such as
`/#billing?account=<id>`, still open their page and change to the new form.

## People directory

The **People** page keeps the `users` address. The **Activity**
page keeps `overview` and its report parameters. **Search** in the sidebar or
mobile header opens with Ctrl+K or ⌘K and finds pages, signed-in accounts and
identifiable signed-out installs. Names, numbers, and search text stay in
memory. Account results open a profile with contact history, product use and
acquisition details. Device results open their installation history.

Search and Gold & billing share `GET /v1/admin/directory`, an authenticated
read of contact identity and account state. It skips the report's per-kaata
metrics, membership and device details. The server reuses the response for
30 seconds and answers with an ETag. The browser reuses the response in
memory. People still uses the full report for usage and device filters.
Gold & billing shows **Active since** beside the customer's contact details.
It uses the earliest known app opening or web workspace activity day in Kabul.

Gold & billing also shows how much each person used Gold in the last 30 Kabul
days, today included: a lot (8 days or more), a little (1 to 7) or not at all.
`GET /v1/admin/gold-use` answers once for the whole list, and the customer page
reads the same answer. A day counts when the person saved something in
Inventory or added a photo, voice note or PDF. The answer holds counts only and
leaves out everybody who used nothing. The combined charts leave no trace, so
they can't be counted. The query stops after 2 seconds and the server keeps a
good answer for 5 minutes. Without an answer the pages say that Gold use
couldn't be loaded and never show it as "not at all".

### Device estimate and installation history

Overview and Users show a separate **Installations & devices** card. An
installation remains the random `install_id` created in local app storage;
clearing app data creates another installation and preserves the earlier
record. Sign-in and restore still require their existing authenticated account
and installation credentials. Matching a device identifier never merges
installations, accounts, sessions, ledger history or exclusion rules.

Updated native apps optionally report `device_id_hash` and `device_id_kind`
(`android_id` or `ios_idfv`) on check-in. The client validates and normalizes the
platform ID, then computes SHA-256 over
`kaata-device:v1:<kind>:<normalized-id>`. The raw OS identifier is not sent or
stored. Expo Go and unsupported platforms omit this field; missing identifiers
and native errors do not prevent check-in, and the next check-in retries.
Migration 066 stores the first valid pair per installation. Old clients cannot
erase it; later conflicting values cannot rewrite that installation's identity.
These are self-reported analytics signals, never proof of device or account
ownership. The public privacy policy describes the additional collection.

`device_estimate` on both Stats and Users reports the same operator/test-filtered
population. It contains `total_installs`, `identified_installs`,
`unidentified_installs`, `identified_devices` (distinct kind/hash pairs), and
`estimated_devices` = identified devices + unidentified installations. Each
unidentified installation counts separately; no match is inferred from an
account, phone number, profile name or device model. Excluding a record does not
exclude unrelated installations just because they report the same hash.

The card shows coverage and a collecting state until any updated app supplies a
valid ID. Existing historical installations cannot be retroactively matched
unless that installation checks in with an identifier. Android profiles,
signing keys and factory resets, and iPhone vendor-ID resets, can cause one
physical device to have more than one estimate identity. The estimate can
decrease as coverage improves; it is neither a count of people nor a revision to
the installation-based activity charts, retention, cohorts or growth history.

The new check-in fields are backward compatible, so backend/web can deploy
before the next native release. A main-branch push does not update the app on
existing phones. Hard account purge clears device hashes alongside self-profile
fields; pending deletion retains them during the existing recovery grace period.

Focused checks: `npm run selftest:device-estimate` from `apps/mobile`;
`bun test src/pages/admin/device-estimate.test.tsx` from `apps/web`; and
`go test ./internal/admin ./internal/checkin ./internal/auth` from `apps/backend`
against a disposable `POSTGRES_TEST_URL`. They cover repeat-install grouping,
missing IDs, late coverage, platform separation, test exclusions, immutable
installation history and account purge.

### Directory records

The people directory combines one row per signed-in account with one row per
signed-out install. These rows are not DAU or unique-person counts: an account
can have several devices, and a person can have several signed-out installs.
Unidentified installs are hidden by default, with explicit counts and a toggle.

`GET /v1/admin/users` returns the complete account and signed-out install lists.
The dashboard computes summary cards, search, filters and page counts from those
rows, then paginates the visible list in groups of 25, 50 or 100. Neither server
query may silently cap the returned rows: the former 1,000-row limits made the
signed-in total stop at 1,000 and hid older records as new users arrived.

The report reads all account and install queries from one read-only,
repeatable-read snapshot. A verified `installs.account_id` takes precedence.
For legacy installs missing that column's value, exactly one distinct active
credential account provides a fallback (migration 006 populated credentials
without backfilling the install link). These devices appear under their account,
including their timeline and telemetry, rather than as a second offline row.
Ambiguous/revoked credentials, names, and self-reported phone numbers do not
establish account ownership. Reinstalls without a surviving verified link remain
separate; the report never rewrites identities or device activity history.

Search matches names, shops, email addresses, and phone numbers, including
Persian/Arabic digits. Filters combine sign-in status, onboarding, check-in
recency, platform, language, acquisition source, app version, reported entries,
contact availability, and an inclusive install-date range.

A row's install time is the earlier of `installed_at` (the device's clock when
the install id was minted) and `first_seen` (the server's first record); for an
account, the earliest over its devices. The earlier one is used because
installs older than migration 003 had `installed_at` back-filled with a later
check-in's time, and a fast device clock can put it after `first_seen`. It is
shown once — list column, phone card and expanded details — as a Kabul date
and clock time, and the install-date filter compares the same Kabul day.
Install times are exact instants, so the UTC rule for date-only activity
history (below) does not apply to them; charts and cohorts keep it.

"Active" uses the preceding seven elapsed days; "Today" uses the Kabul calendar
day. The DAU/WAU/MAU cards retain their separate calendar-based definitions
above. The Users directory is a reporting surface: it never shows tally
contents, and it sends nothing. Phone numbers, message templates and the
per-number contact log live in the Outreach section below.

The dashboard has no manual refresh control. Live invalidation over the admin
WebSocket, 60-second polling, refresh on return from a hidden tab, and the
Kabul-midnight invalidation keep every section current; the footer shows when
the numbers were generated.

Only filter/sort/page-size preferences are stored in sessionStorage. Search
text, expanded identities, and API results are not persisted there.

On phones, profiles render as expandable cards. The desktop table and cohort
grid scroll only inside their own containers. Keep the Users table scroll
container positioned (`relative`): its absolutely positioned screen-reader-only
column label otherwise escapes clipping and adds blank page width. Narrow-screen
checks should compare the document's scroll width with its client width, including
expanded filters/details and long unbroken profile text, rather than hiding page
overflow globally.

Mobile background check-in resolves the current install ID on every run, since
an explicit account-switch wipe can replace `app_meta` while the root stays
mounted. Checks around the request prevent a replaced install from applying its
response to the new profile. This client fix takes effect with the next mobile
release; deploying the admin report does not update installed mobile binaries.

## Friends and collaboration feature usage

Overview's **Friends & collaboration** card reads `GET /v1/admin/feature-usage?days=7`
(`days=30` is also supported). This is a read-only aggregate of records the
backend already stores. Deploying the backend and dashboard is sufficient;
there is no mobile change, store build, schema migration or additional telemetry.

Counts represent signed-in accounts across mobile and web, not installations,
verified distinct people, screen views or time spent. One account counts once
within each feature; the same account can appear in several features. The
selected period includes today and the preceding 6 or 29 Kabul calendar days,
through the response's server snapshot time.

- **Friends** shows accounts with a current accepted friendship, accepted pairs
  and pending unexpired requests. New connections in the selected period are
  pairs accepted during that period that remain connected. Friendship rows are
  mutable and replaced on a new request; these are not lifetime request or
  acceptance totals.
- **Shared tallies** shows accounts participating in open, joined shared
  relationships, joined relationships and pending invitations. A relationship
  spanning several currencies counts once. Recent entry totals count ordinary
  server-recorded entries with known eligible authors, excluding opening
  balances and void records; recent recording accounts use recorded individual
  author evidence, never today's party owner. Recently used tallies can be
  closed by the snapshot time.
- **Shared kaatas** shows accounts in current shared books, books with at least
  two eligible accepted members, and outstanding unexpired member invitations.
- **Tally notes** shows accounts adding notes, note additions and affected books
  during the selected period, using server receipt time and nonredacted events
  with known eligible authors. This measures additions, not the number of notes
  currently visible.

The report applies account, installation and book exclusions where corresponding
evidence exists, and leaves out disabled accounts and accounts pending deletion.
Deleted, redacted and replaced records can change historical aggregates; this is
retained server evidence rather than a complete lifetime event history. Local
actions that have not synced are not yet visible. Missing individual authors
remain unknown instead of being assigned to a book owner.

The card shares the dashboard's live invalidation, polling, focus and midnight
refreshes. Query keys separate the 7- and 30-day reports. An older backend without
the endpoint shows unavailable; loading, failed or malformed reports never become
invented zeroes. Successful empty reports display genuine zeroes.

Verification: `go test ./internal/admin -count=1` passed against an isolated
PostgreSQL 18 database with no skips; `go build ./...`, all 201 frontend admin
tests and `bun run build` passed. The narrow browser preview used synthetic
counts. Focused feature tests cover Kabul boundaries, exclusions, relationship
deduplication, invitation expiry and recorded author evidence.

## Test data and frozen weeks

One definition of test data applies to every install metric: the Overview KPIs
and chart, weekly growth, cohorts, adoption and the funnel
(`internal/admin/report_exclusions.go`, `reportExclusionCTEs`). An install is
left out when:

- it was excluded by hand (`outreach_exclusions` kind `install`), or
- it is or was linked to an excluded account — an account in
  `OPERATOR_ACCOUNT_IDS`, or one excluded by hand (kind `account`). "Linked"
  means `installs.account_id`, any `auth_credentials` row for the account
  (revoked or not), or `installs.deletion_account_id`. The last keeps a device
  excluded after its account is deleted and purged (the purge nulls
  `account_id`), so deleting a reviewer or operator account never puts its
  devices back.

A vault exclusion leaves install totals unchanged. It removes the vault from
the "kaatas using settle-up" adoption count and the collaboration report's
shared-tally, shared-kaata and note metrics, as do vaults owned by an excluded
account. Excluded accounts also leave collaboration account counts.

How to exclude: in Users, expand a row and press "Exclude from reports" (a
device) or "Exclude account from reports", with a one-line reason; in
Outreach, the existing Exclude buttons. Both write
`POST /v1/admin/outreach/exclude` (`{kind, id, excluded, reason?}`, POST-only,
admin key, UUID in the body), so one decision shows on both pages with its
undo ("Include again" in Users, Undo in Outreach's Excluded sources). Users
hides excluded rows by default, keeps them out of its summary cards, and shows
them with "Include excluded test data"; an expanded excluded row says why.
Only a row's own exclusion can be undone there. A device left out because it
was signed in to an operator account comes back only when that id leaves
`OPERATOR_ACCOUNT_IDS` — so keep deleted operator and reviewer account ids in
the list. A device left out through an excluded account comes back with that
account's undo. Excluding a signed-out install never touches its data; it is
only left out of the numbers.

No robot heuristic exists. `installs` records no IP, user agent, device model or
test-lab flag (only `crash_reports.ip`, for installs that sent a diagnostic),
so Play pre-launch and App Review devices cannot be recognised reliably;
exclude them by hand from the Users list (they are usually unidentified
installs: tick "Include unidentified installs"). A reliable future signal would
be the app reporting Android's `firebase.test.lab` system setting at check-in.

Frozen weeks. The weekly growth accounting (new, retained, reactivated,
churned) of a completed week is recorded the first time the dashboard reports
it after Friday ends in Kabul (`admin_growth_weeks`, migrations 058/060; aggregates
only, no install or account ids) and reused from then on, so a device later
signing in to another account, an identity merge or a purge cannot change a
past week or its 7% verdict. Each row carries the fingerprint of the exclusion
rules it was computed under (`OPERATOR_ACCOUNT_IDS` plus the install/account
exclusions, not their reasons). Any change to those rules — an exclusion, an
undo, or editing `OPERATOR_ACCOUNT_IDS` — recalculates the recorded weeks once
from the activity history, which is append-only (check-ins are stamped with the
server clock, installs are never deleted). The unfinished week is always live.
The card shows when the latest completed week was recorded. Bump
`growthRulesVersion` when a change to the accounting or exclusion queries
should recalculate weeks already recorded.

Phones retired by an account deletion are not fixed by this: their check-ins
are refused (410) before any activity is recorded, so they count as churned
while still used offline, and the reset that ends the retirement mints a new
install id that counts as new. Recording an activity hour on the 410 path would
be a check-in change and a product decision; the reset severs the link to the
old id by design.

## Outreach

The Outreach section (`apps/web/src/pages/admin/Outreach.tsx`, backend
`internal/admin/outreach.go`, migrations 044, 045 and 046) lists every phone number the
server knows, one row per normalized number, so the operator can message
people on WhatsApp by hand and record where each conversation stands.

Sources: shopkeeper numbers come from `installs.self_phone` and
`accounts.phone_e164`, aggregated per number (the latest install by
`last_seen_at` supplies platform, version, locale and source; counts and usage
are summed). Customer numbers come from the ledger events of every non-purged,
non-operator vault: the backend folds each vault's events into a
`sync.Projection` and reads each relationship's person and phone, so the list
never lags the way `vault_snapshots` can. A number found on both sides is one
row of kind `both`. Numbers are merged by their libphonenumber E.164 form when
that form is valid, so "+93 0700 000 001" and "+93 700 000 001" are one row,
one outreach history and one wa.me link; a number the plan rejects keeps its
plain `+digits` form. Outreach history recorded under a non-canonical key
before this merge is not re-keyed. Operator accounts, their installs and their
vaults are excluded. Customer numbers exist only for kaatas synced while
signed in.

Test data is excluded by source, never inferred: the operator presses
"Exclude book" or "Exclude owner" in the Books list, or "Exclude this book",
"Exclude this account" or "Exclude this install" in a row's details, which
writes one row to `outreach_exclusions` (kind + UUID + reason). An excluded
book drops only its own listing from each number, so a number that also
appears in a legitimate book stays, with that book's listing only; a number is
removed only when no source is left. An excluded book also leaves its owner's
aggregates (it no longer counts toward that shopkeeper's kaatas, people,
tallies, receivable and payable totals or last tally), and the supplier and
wholesaler flags of the numbers it listed are recomputed without it. An
excluded account drops the account's own number and every book it owns
(`vaults.owner_account_id`), the way `OPERATOR_ACCOUNT_IDS` does: each owned
book is dropped before the fold exactly like an excluded book (no listings, no
owner totals, not in the Books list); a book the account is merely a member of
stays. Its exclusion label is the account's name or email, followed by
" · owns 1 book" or " · owns N books" when it owns any (every non-purged book
it owns, whatever else excludes it); an account with neither a name nor an
email is named by the first eight characters of its id instead. An excluded
install drops only its own shopkeeper contribution: excluding
one of two installs, or an install whose account has its own phone, keeps the
shopkeeper side (the row's details say so under the install list); a `both`
number becomes a customer once no shopkeeper source is left. Nothing is
excluded because of a currency or a name.

The "Excluded sources" card opens with the Books list: every non-purged book
whose people feed the directory — not operator-owned, not excluded, and not
owned by an excluded account — from the GET's `books`. A row shows the book's
name, currency and an Archived pill; the owner's name, email and phone; when
the book was created; its numbers (distinct normalized phones among its
listings), people (non-archived relationships) and tallies; its last activity
(last tally); and two actions with the usual inline reason (default "test
data"): "Exclude book", and "Exclude owner", which removes the owner's own
number and every book they own (its open reason form says so in one line above
the input). The list searches book name, owner name, email and phone (the
directory's phone matching) and sorts ("Sort books by") by Numbers, Last
activity, Created, Owner or Name. Numbers is the default and is the server's
own order, kept exactly as received: most numbers, then the newest last tally,
then name and vault id compared byte-wise (so "Zebra" precedes "apple"); the
page never re-derives it, and every other sort breaks its ties by that server
order too. It shows 25 books a page, and its count line ("N books · M numbers")
counts a number once however many of the shown books list it. An exclusion
moves the book from the Books list to the exclusions list under it at once,
then refetches; until the refetched list has arrived the exclusion counts as a
write in flight, so every write control on the page stays disabled and a number
whose only source was just excluded cannot be opened, sent or relabelled from
the stale list. Every exclusion keeps its Undo, which confirms with "Included
again: <label>".

Fold rule: per relationship, `debt` adds and `payment` subtracts, deleted
entries are excluded, and amounts are integer hundredths. A positive balance
means the person owes the shop (role `customer`), negative means the shop owes
them (`supplier`), zero is `settled`. A wholesaler is a customer number listed
in two or more books or recorded as a supplier anywhere. `mention_count` counts
those books: distinct books, not listings, so a book that lists a number twice
(two people saved with one phone) counts once. The page calls it "Books
listing it" (sort), "Min books listing it" / "Books ≥ N" (filter) and `books`
(CSV column).
A listing whose relationship is bound to a mutual tab is flagged `linked`; its
balance is the vault's local fold only (the tab's rows are not folded), so the
page labels it "Shared account" instead of presenting it as the live balance.

Statuses are `new`, `sent`, `replied`, `interested`, `installed`, `declined`,
`do_not_contact`, `no_whatsapp` and `invalid`. Every open, send, reply, skip,
retry, status change and note edit is an append-only row in `outreach_touches`
(kinds `opened`, `sent`, `replied`, `skipped`, `retry`, `status`, `note`); the
page shows the latest 20 per number as a timeline. Follow-up due means status `sent`, contacted 48 hours ago or
more, no reply. Converted means an install with that number was first seen
after the contact. Both flags are computed server-side and read as-is by the
page; the client never re-derives them.

The prospecting views (All, Prospects, Shopkeepers, Customers, Wholesalers,
To contact) hide customer numbers that are archived in every book that lists
them; the tracking views (Awaiting outcome, Follow-ups due, Sent, Replied,
Interested, Installed, Declined, Unreachable) show them, so a conversation in progress never drops out of its queue. The
summary cards and the pipeline strip are counted client-side over the same
preset filters, so a card always equals the list it opens; only the "Today"
line comes from the server's touch counts, which include every touch recorded
since Kabul midnight, also for numbers whose source has been excluded since.

**Opened is not sent.** Opening a chat — a row's WhatsApp button, "Open
next", "Open chat again" or the second half of "Sent & next" — is always
recorded before the chat opens: the page records `opened` with the row's
version, and only after the server accepted the record does the WhatsApp app
open with the message (`apps/web/src/lib/whatsapp.ts`). The page has no links
to a chat, only buttons, so a middle-click or "open in new tab" cannot open an
unrecorded chat. Copy message records `opened` too: the
clipboard write happens in the click, then `opened` is recorded the same way,
with the row's version, so a message pasted into WhatsApp by hand lands in the
strip like an opened chat; a copy the browser refuses records nothing, and a
copy whose record fails says so. `opened` sets `pending_since` and never
counts a message. A pending contact sits in the "Awaiting outcome" strip,
longest wait first, across every view and every reload, until the operator
records one outcome: Sent, Not on WhatsApp, Invalid number or Skip for now.
Skip for now is offered only for a first contact; any other pending row
(status not New, or a number already recorded as sent) offers "Close — nothing
sent" instead, which records the same skip with that reason. "Sent & next"
picks the next row of the current view before anything opens (an empty view
opens nothing), records Sent, then opens that row the same way; a failed save
never advances and never opens a chat.

Two paths count a message. The version-checked outcome `sent` (the strip's
Sent and Sent & next, or a row's Sent box) counts every message, first or
follow-up: every outcome carries `expected_version`,
`outreach_contacts.version` is bumped by every write, and a mismatch is 409
`stale outcome` with nothing written, so a double click, a retried request
after a lost response, or a second dashboard tab cannot count one message
twice. The page answers a 409 by refetching, never by retrying; a stale
version reads "Changed elsewhere — refreshed. Check the row and try again.",
since any write (a note, a language, a status from another tab) moves the
version, not only this outcome. Bulk "Mark
sent" (`mark` with `contacted: true`) records only a FIRST message: it counts
a row only if it is New, Not on WhatsApp or Invalid and was never recorded as
sent (`contact_count` 0), leaves every other row untouched and reports it as
skipped, so repeating it never counts anything twice. The row Sent box is
ticked whenever a send is on record and cannot be unticked; a further message
to the same number is recorded by opening the chat and pressing Sent in
"Awaiting outcome". The status menu relabels a row and never counts a
message; any status other than New ends the wait (clears "Awaiting outcome"
and a same-day skip), as does a reply, while New keeps it, so resetting a row
cannot silently drop a chat opened without an outcome. A `mark` that combines
`status` with `contacted: true` or `replied: true` is rejected whole (400
`invalid body`), so a status change is always its own request.

Declined and Do not contact refuse `opened`, `sent`, `no_whatsapp` and
`invalid` server-side (409 `contact stopped`, nothing written) until the
status changes; such a row shows "Stopped" instead of the WhatsApp button.
Skip always works, so a pending chat can always be closed. Not-on-WhatsApp
and Invalid rows offer only Retry. A stop is lifted only from the row's own
status menu, one row at a time: that request carries `lift_stop: true`. A
`mark` that would move a Declined or Do-not-contact row to any other status
without `lift_stop` leaves the row untouched and reports it as skipped, so a
bulk status action, which never sends the flag, cannot put a stopped number
back in the queue ("change them one at a time", the page says). Setting or
re-setting a stop always applies, and a reply or a note on a stopped row is
recorded without lifting it.

The prospect queue is the Prospects view, which a fresh tab opens on:
customer-only numbers (no install matched that number), status New, never
messaged, a valid number, a mobile number (the numbering plan's `mobile` or
`fixed_line_or_mobile`; a landline or an unknown type is not a prospect), not
archived everywhere, not awaiting an outcome, not skipped today, Afghanistan
unless the country filter says otherwise. Open
next and Prospects are first contact only, and "never messaged" is the
state's `never_messaged` flag, which the server computes over the whole
touch log (not the 20 touches the page shows): a number counts as never
messaged only if it was never recorded as sent and every chat ever opened for
it was resolved as nothing sent (Skip for now, Retry, Not on WhatsApp or
Invalid number). A chat still awaiting its outcome, or one that was opened and
then only relabelled (Interested, then New, say), counts as messaged, because
a message may have gone out; so does a number with any recorded send, even
after a reset to New. The "Messaged before" filter ("Never messaged" /
"Messaged or opened") shows the same split. Facing an older backend without
the flag, the page assumes messaged whenever a send, an open or a pending chat
is on record. Do-not-contact, declined, not-on-WhatsApp and invalid numbers
are never New, and excluded sources are gone server-side, so none of them can
be opened from the queue. "Skip for now" hides a number until the next Kabul
reporting day. `no_whatsapp` and `invalid` stay out until the operator
presses Retry, which puts the number back to New; the queue offers it again
only if it was never messaged, otherwise it is opened by hand. Retry is
refused (409 `not retryable`) for any other status.

Each preset opens in its own order. Prospects, Customers and Wholesalers sort
by last tally, newest first; a tie goes to the number more books list
(`mention_count`, distinct books, most first, in either direction), then to
the phone, and numbers with no tally at all come last. Every other view, and
the default one, sorts by last seen. Applying a preset — its tab, its summary
card, a `/outreach?view=` link, or the Prospects view a fresh tab opens on —
sets its filters and its sort; a sort picked afterwards holds until a preset
is applied again, and the highlighted tab still follows the filters alone. The
view's description under the search states its order ("Newest tally first.")
only while that order is the current sort. The
"Installed after contact" card applies the default order. The session-storage
key is `kaata_admin_outreach_filters_v3`, so a view stored before this order
existed is dropped rather than restored.

Message language. The session-wide choice is the outreach setting
`pref.message_lang` — `fa` (Dari), `en` (English) or `auto` (each shop's app
language) — picked in the Queue card and Dari when unset or unknown; the
backend stores it and never interprets it. A per-number choice,
`outreach_contacts.lang` (migration 046: `''`, `en` or `fa`, enforced by a
CHECK), set in a row's details, wins over it. For one number the message uses
its own `lang` when set, else the session's Dari or English, else (Auto) the
locale rule: Dari for a `fa` or `prs` locale (the shopkeeper's own install,
else the first listing owner's install), English otherwise. The template is
`template.<audience>.<lang>`, which is what `opened` and `sent` record. A
per-number choice is a `mark` with `lang`: it bumps the version like every
write but writes no touch (a preference, not an outreach event), and a
lang-only mark applies to a stopped row without lifting the stop. A `lang`
follows its row: whenever a mark skips a row — a `contacted` mark on a row that
is not sendable or was already messaged, or a status mark that would lift a
stop without `lift_stop` — the row keeps its `lang` too, a stopped row
included. The page toasts success only when the mark's answer carries the
requested `lang`; a backend from before migration 046 answers without it, and
the page says "Language not saved — the server is on an older version; reload
after the deploy."

An open chat keeps the language it was opened in. While a contact awaits an
outcome, `sent` — the strip's Sent, the row's Sent box, or the first half of
Sent & next — records the template key of the contact's newest `opened` touch,
not today's resolution, because the text prefilled in the WhatsApp tab is what
went out, whatever the session or the number's own language says by then. When
the newest `opened` touch names no template (or none is among the 20 touches
the page receives), Sent falls back to today's resolution and the strip shows
that language. The strip names the opened language ("opened in Dari") and adds
"· reopens in English" (or the reverse) when "Open chat again" would now use
the other; on a pending row the per-number select says the chat was opened in
that language and that a change applies to the next message.

The Queue card's next line, the "Awaiting outcome" strip, each row's WhatsApp
and Copy message buttons (a small "Dari" / "English" label before them, and
the language at the end of their accessible names) and a row's message preview
show which language the message will use, and the CSV carries the stored
`lang`. The page holds no language of its own, so every tab and device writes
the same message.

Number validity comes from libphonenumber's numbering-plan metadata
(`github.com/nyaruka/phonenumbers`, pinned in `go.mod`): every contact carries
`number.valid`, `possible`, `type` (mobile, fixed line, ...), `region` and the
national format. Open next skips invalid numbers; a row's WhatsApp button
stays as a manual override and warns that the plan calls the number invalid.
Validity says nothing about whether the number uses WhatsApp; that is the
`no_whatsapp` outcome, which only the operator can observe. Bumping the
library bumps the metadata.

Endpoints, all inside the admin-key group: `GET /v1/admin/outreach` (every
contact's `outreach` state carries `never_messaged` and `lang`; the result
carries `books`, never null, one row per book feeding the list with
`vault_id`, `name`, `currency`, `archived`, `created_at`, `owner_account_id`,
`owner_name`, `owner_email`, `owner_phone`, `member_count`, `people`,
`numbers`, `tallies` and `last_tally_at`, ordered by numbers, then last tally,
name and vault id; the page reads a missing `books` as empty and a missing
`lang` as `''`);
`POST /v1/admin/outreach/mark` with
`{phones[], status?, note?, contacted?, replied?, template_key?, lift_stop?, lang?}`
(phones only in the body, never in the path, up to 500 per call; absent fields
are left alone; `status` together with `contacted` or `replied` is 400
`invalid body`; `lang` other than `''`, `en` or `fa` is 400 `invalid lang`,
and the page sends it only for one number, from that row's language menu),
answering `{updated, skipped}`: `updated` is every requested
phone's current state in input order, `skipped` the phones the mark left
untouched (a `contacted` mark: not New, Not on WhatsApp or Invalid, or already
recorded as sent; a status mark: Declined or Do not contact without
`lift_stop`); `POST /v1/admin/outreach/outcome` with
`{phone, outcome, expected_version?, template_key?, reason?}` for ONE contact,
where outcome is `opened`, `sent`, `no_whatsapp`, `invalid`, `skip` or `retry`,
`expected_version` is required for everything but `opened` (the page sends it
with `opened` too), the answer is `{state}`, and a 409 is `stale outcome`,
`contact stopped` or `not retryable`; `POST /v1/admin/outreach/exclude` with
`{kind, id, excluded, reason?}` (kind `vault`, `account` or `install`, id a
UUID), answering the full `{exclusions}` list; `POST /v1/admin/outreach/setting`
with `{key, value}`, where an empty value deletes the row. Every POST triggers
the live invalidation so other open dashboards refresh; a 4xx does not. The
page gives every POST 20 seconds; with no answer by then it stops waiting,
says "No answer from the server in 20 s — refresh before trying again." and
never retries, since the write may still have landed (it refetches once the
request settles).

Settings keys: `template.shopkeeper.en|fa` and `template.customer.en|fa`
(placeholders `{name}`, `{shop}`, `{link}`; the link always ends up alone on
its own line), `slug.shopkeeper` (default `wa-shop`), `slug.customer` (default
`wa-cust`), `pref.message_lang` (`fa`, `en` or `auto`; Dari when unset). The
old `pref.auto_mark` key is retired: opening a chat never
marks it sent any more, so there is nothing to switch off. Message links are `https://kaata.af/download?s=<slug>`, so an
install that follows a message is attributed like a flyer scan: the slug is
stamped only when the install's first check-in comes from the same IP within
60 minutes of the visit. Someone who taps the link on mobile data and installs
later, or from another network, is not attributed; the `converted` flag
(install after contact) is the broader signal.

Only enum/number preferences are stored in sessionStorage; search text, phone
numbers, notes and the row selection are not, and neither is anything about
the message language, which lives on the server. The Books list's search,
order and page are not stored at all.

## Today, product usage and follow-ups

Today (`GET /v1/admin/today`) lists who to write to and why: planned follow-ups, unfinished checkouts, Gold that ends or has ended, unpaid invoices, new Gold customers, and people who went quiet or use a product a lot without Gold. Done, Later and Undo are kept in `operator_tasks`.

Product usage (`GET /v1/admin/product-usage`) counts the accounts that wrote something in Inventory, Roznamcha or Hawala. Stages: new (first use in the last 14 days), active (used in the last 7), quiet (8 to 30 days ago), stopped (longer), tried (one or two days of use, then nothing). Test accounts are left out like everywhere else.

Notes, WhatsApp messages opened from the admin and follow-up dates are stored per account (`customer_notes`, `customer_follow_ups`, migration 151). A WhatsApp note means the chat was opened with that text, not that it was sent. Never keep customer data in browser storage.

**Settings → Message templates** edits customer follow-up wording in Dari,
Pashto and English. The preview fills in sample details. Defaults can be
restored per reason and language. The language setting can use the customer's
app language or a fixed preference. Campaign message templates remain in
Outreach, alongside its campaign links and queue.

Clicks, installs, sign-ups and Gold per link are described in `links.md`.

## Live updates

The dashboard uses the existing Go `coder/websocket` dependency. PostgreSQL and
the authenticated HTTP queries remain authoritative. No additional service,
package, environment variable, or realtime database migration is required.

The browser requests `POST /v1/admin/live-ticket` with its usual Bearer admin
key, then connects to `/v1/admin/live?ticket=...`. Tickets are random, single-use,
and expire after 30 seconds. The long-lived admin key must never be put in the
WebSocket URL or subprotocol. Ticket and connection counts are bounded. The
admin endpoints remain disabled when `ADMIN_API_KEY` is unset.

Server frames are `{"t":"ready"}`, `{"t":"invalidate"}`, and `{"t":"ping"}`;
the browser replies with `{"t":"pong"}`. Frames contain no personal or ledger
data. The browser coalesces notifications, refetches after connecting, retries
with backoff, and closes its connection when signing out. The header displays
"Live updates" only after the server's ready frame. Ordinary 60-second polling,
manual refresh, and the Kabul-midnight refresh remain available.

Notifications follow successful relevant HTTP mutations (check-ins, visits,
account/auth, vault, sync, and share changes, and the four outreach POSTs:
mark, outcome, exclude and setting), plus GET downloads. They are
best-effort hints, not a durable changefeed. Background jobs, direct SQL edits,
and writes on another backend replica are covered by polling. Like the current
mobile live-sync broker, the ticket store and fanout live in a single backend
process. Multiple replicas would need a shared broker and ticket store (or an
appropriate routing strategy). Proxying uses the existing backend WebSocket
support; keep `/v1/admin/live` outside response-compression middleware.

## Regression checks

From `apps/backend`, run `go test ./internal/admin ./internal/checkin` with
`POSTGRES_TEST_URL` pointing at a disposable test database. The test harness
resets its schema and applies migrations; never point it at application data.
Tests cover local midnight, operator exclusion, repeated/anonymous check-ins,
calendar cutover, and PostgreSQL session timezone independence;
`report_exclusions_test.go` covers test data across every metric (deleted
accounts included), frozen weeks surviving link changes and recalculating on a
rule change, the rules fingerprint, and the Users exclusion flags.
`stats_users_test.go` verifies total-user parity with the directory, dormant
accounts, explicit/legacy/conflicting/revoked links, sign-in/unlink transitions,
all exclusion histories, concurrent first sign-in and explicit JSON zero counts.

From `apps/web`, run
`node --experimental-strip-types --test src/pages/admin/dates.test.ts src/pages/admin/users-model.test.ts src/pages/admin/outreach-model.test.ts src/pages/admin/live.test.ts src/pages/admin/weekly-growth.test.ts`,
`bun run typecheck`, and `bun run build`.
`bun test ./src/pages/admin` also runs the JSX card tests. Goal tests cover exact
compound math, fractional weeks, Kabul year-end boundaries, missing/zero/invalid
snapshots, late-time overflow, reached/closed states, rounding and separation
from weekly active-install growth. Local rendered previews at 320, 390, 768
and 1440 pixels verify normal, near-complete, unavailable and final-day states.

The backend live-channel tests exercise authentication, ticket expiry/replay,
fanout, heartbeat, disconnect/shutdown, and routing through the logging/CORS
middleware. Frontend transport tests cover reconnects, burst coalescing,
in-flight refreshes, cleanup, and polling fallback.
