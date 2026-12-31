# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## Commands

- `bun dev` — backend (Go), web (Vite + React), mobile (Expo) running concurrently via `concurrently`. **Does not start Postgres** — a local Postgres on `:5432` is a prerequisite (see README "Prerequisites").
  - The mobile lane goes through `apps/mobile/scripts/dev-with-qr.mjs`, which exists **only** to get the Expo Go QR back. `concurrently` gives each child a pipe rather than the terminal, and `@expo/cli`'s `isInteractive()` is `!shouldReduceLogs() && !env.CI && process.stdout.isTTY` — false under a pipe, which sends `startAsync` down a branch that logs one `Waiting on <url>` line and never calls `printDevServerInfoAsync` (the QR). So the QR was never printed, not mangled. The wrapper echoes Expo's stdout untouched, takes the **port** from that banner (never guess it — 8081 may be taken, and a second Metro for the same project answers a probe just as convincingly) and the **host** from `lan-network`, the same package Expo's `getIpAddressAsync` uses (the banner says `localhost` in this branch, and on a machine with a VPN the tunnel adapter enumerates ahead of Wi-Fi, so neither the banner nor a naive first-non-internal-IPv4 is safe). When stdout IS a TTY it hands the terminal straight to Expo and prints nothing, so a standalone run is unchanged and you never get two QR codes. The interactive keys (`r`, `m`, `j`) cannot work under `bun dev` at all — concurrently owns stdin — so run `cd apps/mobile && npx expo start` when you need them.
- `bun format` — Prettier on JS/TS + `go fmt` on backend.
- Per-app:
  - `cd apps/backend && go run ./cmd/server` — backend only
  - `cd apps/backend && go build ./...` — compile check
  - `cd apps/web && bun run dev` — web only (Vite dev server on :3000, web uses Bun)
  - `cd apps/web && bun run build` — web prod build (outputs `apps/web/dist/`)
  - `cd apps/mobile && npm run start` — mobile only (**mobile uses npm**, not Bun — match what the root `dev` script does)
  - `cd apps/mobile && npx tsc --noEmit` — mobile typecheck
  - `cd apps/web && ./node_modules/.bin/tsc --noEmit` — web typecheck (plain `npx tsc` fails to resolve TypeScript installed by Bun; call the local binary directly)
  - Mobile package adds: `cd apps/mobile && npx expo install <pkg>` (not `npm install`) — Expo picks SDK-compatible versions.

### Tests

- **Mutual-tab follow-up:** `selftest:auth-redirect` covers sign-in redirects and restore/new-account separation; `selftest:notification-navigation` covers per-tally routing and access checks. Backend migration 042 and mobile migration 030 add identity metadata only. Do not infer historical authors from the party owner. New tally authors and notification actors use authenticated account names, never store labels; foreground OS presentation is silent, and self-delivery is filtered at enqueue/delivery/inbox. The shared-account badge is not phone verification. Deploy the backend before testing new author names on the phones; legacy records without authors remain unknown.

- **Backend (Go):** `cd apps/backend && go test ./...`. These run against a REAL Postgres — no mocks, because the schema, partial unique indexes and `ON CONFLICT` arbiters _are_ the behaviour under test. `internal/testutil.ConnectTestDB` resets `public` with `DROP SCHEMA` and replays the full migration chain, so it must NEVER be pointed at the dev database. It reads `POSTGRES_TEST_URL`, defaulting to `postgres://kaata:kaata@localhost:5432/kaata_test`; if that server is unreachable every DB-backed test SKIPS, so a green run means nothing until you check for `ok` vs `[no tests to run]`. The `kaata` role has no CREATEDB, so creating the database needs the superuser: `psql -h localhost -U postgres -c "CREATE DATABASE kaata_test OWNER kaata"`. Without the postgres password, the throwaway-cluster route works and touches nothing: `initdb -D <tmp> -U postgres --auth=trust`, `pg_ctl -D <tmp> -o "-p 55432" start`, create role + db there, then `POSTGRES_TEST_URL=postgres://kaata@localhost:55432/kaata_test go test ./...`, and `pg_ctl stop` after. Binaries live in `C:\Program Files\PostgreSQL\18\bin`.
- **Mobile:** `cd apps/mobile && npm run selftest:<name>` — `hlc`, `jalali`, `ingest`, `migration-014`, `money`, `person-save`, `device-key`, `attribution`, `tabs`, `notifications`, `inbox`, `inbox-reads`, `tally-ui`, `bell-badge`, `invite-dialog`, `tab-join`, `install-retired`, `email-auth`, `account-security`, among others: the complete set is every `selftest:*` script in `apps/mobile/package.json`, and a full check runs them all plus `tsc`. Plain Node scripts against the real modules, no test runner. `email-auth` pins the Kaata email + password accounts (docs/kaata-accounts.md) against the real `lib/auth.ts` and sign-in screen: the email functions and their error codes, the server-driven different-account resend for email and Google, the retry fallback after a lost reply, the pending code step, and backing out of Google's chooser being a silent cancel that never reopens it. `inbox-reads` pins the offline "handled means read" queue (`lib/tabs/inbox-reads.ts`): announce-then-queue ordering, the exact-rev-over-entry precedence, dedupe/cap/30-day aging, oldest-first flush, verdict-vs-transport-vs-version-skew handling, the acknowledged `through_rev` short-circuit, the focus+AppState gate of `markTabNoticesSeen`, server-read announcements and per-account isolation; `inbox` covers the hook's optimistic flip, the cache patch made while the bell is away, mark-all badge arithmetic and flush-before-fetch; `notifications` the OS-tray dismissal, the server-read dismissal and the resume/pull tray sweep. `tab-join` pins the join screen's currency plan and contact suggestion (`lib/tabs/join-plan.ts`) and the kaata+phone-book list merge shared with person/new (`lib/contacts-merge.ts`) against a verbatim copy of that screen's old memo logic. `jalali` shares its vectors with Go's `TestBillDateGoldenVectors` — add a case to one, add it to the other. `notifications` stubs only the native/network boundaries; it cannot verify APNs/FCM delivery or Swift execution. `tally-ui` checks rendered control/name/pill structure and layout constraints; native Yoga layout still needs phone testing. `bell-badge` compiles the home bell against the REAL `lib/fonts.ts` with `Platform.OS` stubbed to each platform and pins the unread badge's centring arithmetic: mono digits, line box = the circle's inner height (`monoLineHeight(10, 15)` is 15 on both platforms), `99+` on one line, the bell's `TOUCH_MIN`.

- **Native APK checks:** from `apps/mobile/`, run `eas build --profile device-test --platform android --non-interactive --freeze-credentials` for a directly installable release APK. `device-test` extends `production`, selects the production EAS environment and reuses the existing signing key with remote credentials frozen; it distributes an APK internally without submitting to either store. Record native results separately from API/selftest coverage in `docs/kaata-2-testing.md`; booting an emulator or starting a build does not complete its phone checklist.

## Architecture

### Monorepo layout

`apps/{mobile,web,backend}` are deployable units. The Go backend is not part of any JS workspace — `bun dev` simply `cd`s into each app. There is no `packages/` directory because nothing is shared between the three apps yet.

### Mobile-first, backend is a thin phone-home

The mobile app is local-first: every ledger feature (people, entries, balances, WhatsApp share) hits only SQLite. **The customer ledger never leaves the device** in v1. The only network call is `POST /v1/check-in` on every launch, non-blocking, 5-second timeout — used solely to:

1. Record an anonymous install (UUID generated locally on first run, persisted in `app_meta.install_id` forever)
2. Receive update + announcement metadata for the banner
3. Send opaque telemetry deltas (usage counters, has_onboarded, attribution IP for QR matching) — never customer ledger content
4. Send the shopkeeper's **OWN** self profile (`self_name` / `self_phone` / `shop_name`, from `getLocalSelf()`) so the admin dashboard can show who's using the app **regardless of sign-in** (operator outreach for churn interviews). Stored on the `installs` row (migration 028, latest-non-empty/COALESCE semantics). **Scope is the local-self user only — never customers/suppliers.** This is a deliberate narrowing of the old "no name/phone leaves the device without sign-in" stance; `apps/backend/internal/admin/users.go` also uses these as a fallback for signed-in accounts that never backed up a vault (snapshot identity still wins when present).

The check-in path lives in `apps/mobile/lib/api.ts` and `apps/mobile/app/_layout.tsx`'s `BackgroundCheckIn` component. The response is persisted to `app_meta` and consumed by `apps/mobile/components/UpdateBanner.tsx`. **`force_update` is held in memory only — never persisted** so an updated client cannot be falsely locked out by a stale flag.

### Two completely separate schemas

- **Mobile (SQLite)** — schema lives in `apps/mobile/lib/db.ts` as TypeScript-driven migrations. Has its own `schema_migrations` table. Migrations are async functions (`runMigration001`, `runMigration002`, …) gated by `hasRunMigration()`. **Migrations are append-only**: never modify a migration that's been applied — add a new `00X_…` migration that conditionally `ALTER`s.
- **Backend (Postgres)** — SQL files in `apps/backend/internal/db/migrations/`. `db.Migrate()` runs each `.sql` file once, tracked in its own `schema_migrations` table.

The two schemas have nothing in common. Ledger data lives only on mobile; the backend stores installs + releases + announcements + web_visits (for QR attribution) only.

### "users + relationships" data model (mobile)

Every entity — shopkeeper (the local self), a person they owe / are owed by — is a `users` row. `relationships` rows bind two users with a `context` enum (`'customer' | 'supplier' | 'peer'`) — the column still exists for forward compatibility, but **migration 003 collapsed every active relationship to `'peer'`**. The UI is direction-free: there's no "customer flow" or "supplier flow"; every new contact gets a single `peer` relationship and the direction (To collect vs To pay) is derived from the running net balance per person, not stored. `entries` reference `relationships`, not people directly. Do not add a `customer_id` column on `entries` — that was the v0 model. View types are `Person` / `PersonWithBalance` (signed `balance`) / `Self` in `apps/mobile/lib/types.ts`.

Entry semantics: `entries.type` is still `'debt' | 'payment'` in the DB, but UI-wise:

- `'debt'` → "I gave" → balance += amount
- `'payment'` → "I received" → balance -= amount

The same vocabulary works whether the person is currently your debtor or your creditor.

### Decimal money amounts

`amount_afn` is a historical field name: values remain major units of the
vault's display currency, with up to two decimal places. Existing `100` still
means `100`, not `1.00`. Keep signed events, snapshots, and stored values in
these units; use `lib/money.ts` and `lib/money-sql.ts` for integer-hundredth
arithmetic. The backend uses `json.Number` for passive projection/snapshot
amounts. No migration or history rewrite is needed. All editing devices must
update before a shared kaata uses cents; old app edit code can turn `12.34`
into `1234`. See `docs/decimal-amounts.md` for rollout and regression checks.

### Mutual tab (Kaata 2.0)

A **tab** is one running account shared by two independent parties — a shopkeeper and
a counterparty, both signed in to the app. Either can add a tally; the other can
accept or reject it, and only the author can void it. Rejected tallies remain
visible but are EXCLUDED from both balances and new bills; PDF/CSV exports keep
them (and cancelled originals) as evidence that contributes zero. The wire enum
remains `disputed` for compatibility. Pending/accepted tallies count. The FIRST
accept/reject decision is final (409 `review_final`); identical retries are idempotent,
but even the rejection reason cannot be changed. Corrections require a NEW tally.
Enforce this under the backend row lock and in the local mutation transaction;
hide review controls on all non-pending rows. Existing frozen bill links never change. The normative
contract is `docs/mutual-tab-design.md` — every wire shape, table and signature lives
there, and the decision letters (D1…D17) cited below are its table. Change that
document before changing the model.

- **The server is the source of truth, and the tab is NEVER mirrored into the vault
  event log (D2).** Mobile keeps a plain cache — `tab_links` / `tab_entries` /
  `tab_outbox` (migration 028) — and `lib/db.ts`'s read sites JOIN it. A mirror was
  tried on paper and fails four ways at once: the mirror event would be signed by
  THIS device and attributed to THIS account, so the counterparty's tally would be
  painted as yours; a viewer/clerk device could not mint it at all (role gate);
  `entry_deleted` is a sticky hidden tombstone, so a VISIBLE void is impossible; and
  mirrors enter the vault push outbox and replicate to members as shop-authored
  events. Two parties plus a server need no CRDT — that is the whole point.
- **The cursor rule: an op ack never advances `rev`.** `tab_links.rev` means "every
  row with rev ≤ this is cached", and only a PULL can promise that. An append/accept/
  dispute response carries ONE row plus the tab's current rev; the other party's rows
  written in between are not in it. Advancing the cursor on an ack skipped them
  permanently, because the pull that followed asked `after_rev=<ack rev>` and got
  nothing. Acks apply with `advanceCursor:false` (`lib/tabs/db.ts upsertTabFromWire`)
  and the pull after every flush starts from the untouched cursor; re-fetching the
  acked row is an idempotent upsert.
- **Closing a tab FREEZES it; it does not un-happen it (D8) — so no read site may
  filter on `closed_at IS NULL`.** Once a contact has ever been linked, its account is
  the tab's rows plus any local tallies written after the link, and the pre-link local
  rows stay excluded FOREVER because the tab's opening entry already carries their sum.
  Reverting a closed tab's contact to its bare local book does both halves of the
  damage at once: every tally of the shared months disappears from the contact, and the
  stale pre-link number reappears on the home screen as if it were today's. The read
  sites therefore join the open tab **or the most recent closed one**
  (`PERSON_BALANCE_SQL` / `TAB_LINK_JOIN` in `lib/db.ts`, `getLatestTabLinkForPerson`),
  while the WRITE paths keep using `getTabLinkForPerson` (open only) so a closed tab
  offers no verbs — a frozen row gets no long-press sheet rather than a menu of
  no-ops. `signedEntryMinorSumSql(alias, onlyWhen)`'s second argument exists for the
  `e.created_at > tl.linked_at` cut, so the sign-and-rounding rule is never re-derived.
  `selftest:tabs` case 14 pins the whole sequence: link → close → the balance holds →
  a new local tally adds on top of it.
- **Currency is fixed at creation and locks the kaata (D9).** A tab takes the
  creator's vault currency and can only be joined into a kaata with the same one; the
  app never computes a rate, so a mixed-currency balance would be a lie.
  `changeVaultCurrency` refuses while `vaultHasOpenTab(vaultId)` (`VaultHasOpenTabError`
  → `t('tab.currencyLocked')`), and the join screen offers to create a kaata in the
  tab's currency rather than bending either side.
- **The duplicate hint fires on the SAME absolute direction, not the opposite one
  (D17).** Both parties recording one cash handover is the settlement double-log: B
  pays A 500, A records "received" (`b_to_a`) and B records "gave" (`b_to_a`) — an
  identical pair that doubles the balance. Opposite directions are the ordinary
  goods-then-cash pair and net correctly. v1 is a warning toast within ±24 h, not a
  handshake.
- **Shared accounts require a session JWT.** An invitation token only permits
  a signed-in first claim; it is not read/write authority. Once bound, forwarded
  links cannot replace the account. Migration 040's sticky `account_bound_once`
  flag prevents deleted accounts (FK SET NULL) from reopening old invitations.
  Vault members retain role-gated access: clerk+ appends, editor+ reviews.
- **Restore uses `GET /v1/tabs/mine`.** Legacy unbound tabs may be claimed once
  with a session plus the saved party token. Never retry a refused JWT as an
  anonymous capability. A 401 must keep queued intent for a later signed-in retry.
  A link discovered but not yet pulled (`tab_links.last_synced_at IS NULL`) is
  `tab_unsynced`: its contact shows "…" and "not downloaded yet", never a
  balance of 0 with its pre-link tallies folded away. Discovery failures and
  the parties it could not bind (no contact, contact not on this phone yet,
  refused locally) are counted on the App health report's "Shared accounts"
  line (`tabDiscoveryStatus`); a closed account's contact says when it closed,
  because tallies written after it are private.
- **Web `/t/{token}` is only an app-opening invitation.** No names, balances,
  financial previews, polling or mutation UI. Sign-in/join happen in the app;
  `/v/{token}` remains the separate read-only permanent bill. Preserve no-referrer
  headers and token redaction in request/analytics logs.
- **Mobile realtime** is `{"t":"tab_poke","tab_id"}` on the existing `/v1/sync/live`
  socket under an `acct:<id>` pseudo-key; pokes are lossy by design and the backstop is
  `startTabSyncLoop` (`<TabSync/>` in `_layout.tsx`). `lib/tabs/notify.ts` renews per-party Expo push subscriptions;
  `internal/tabs/push.go` delivers actor-and-amount alerts from a transactional outbox and
  checks receipts/revocations. Enable `TAB_PUSH_ENABLED` only after FCM/APNs native
  credentials are configured. Expo Go skips notifications; see `docs/kaata-2-testing.md`.
  Refused offline intent is retained in `tab_failed_ops` (migration 029), separately
  from the shared balance, and shown under the contact's “Not sent” fold.
- **Tests:** `cd apps/mobile && npm run selftest:tabs` (direction mapping, balances
  against `apps/_shared/tab-vectors.json`, outbox ordering/backoff, the wire merge) and
  `./node_modules/.bin/tsc --noEmit`; `cd apps/backend && go test ./internal/tabs/...`
  (real Postgres — `POSTGRES_TEST_URL`, never the dev DB). The balance vectors are
  shared between Go and mobile like the Jalali ones: add a case to one, add it to the
  other. `TestAppOnlyInvitation` checks the generic landing and script escaping.
- **Notification reviews** use locale-specific categories with Accept/Reject.
  Android receives action responses through TaskManager; iOS uses the local
  `kaata-notification-actions` module to persist the tap and grant bounded
  background time before JS queues it. Keep UIKit work on main. SQL receipts
  dedupe taps across foreground/headless/launch paths; `expected_rev` rejects
  stale actions. Payloads carry opaque IDs and revisions, never amounts, names
  or authentication tokens. Test real native builds: Expo Go and a JS bundle
  check cannot prove APNs/FCM delivery or Swift background execution.

### A kaata's name lives in TWO tables, and both projections must mirror it

`vaults.name` and `shop_profile.shop_name` are one user-perceived name. The vault switcher reads the first, the home header reads `COALESCE(shop_profile.shop_name, vaults.name)` (`getLocalSelf`), so a stale shop name **shadows** a correct vault name. A rename emits `vault_setting_set{key:"name"}` and nothing else — no `shop_profile_updated` is ever emitted for it — so **every applier that handles `vault_setting_set` must mirror onto the shop profile too**, under the same per-field HLC comparison a `shop_profile_updated` would use. Both sides now do: `apps/mobile/lib/projection/vault_settings.ts` and Go's `applyVaultSettingSet` (`internal/sync/project.go`).

The Go half is the one that bites, because that projection is what a **snapshot** is built from, and a snapshot is the entire starting state for a reinstalling device and for every new member. Without the mirror the snapshot carried the current name in `vault.name` and the pre-rename name in `shop_profile.shop_name`; the restore cursor is set past the rename event (`restore.ts` → `setLastPulledServerSeq`), so the rename is never pulled and the mobile mirror never runs to repair it. The wrong name was permanent on that device, and it bled into share text, PDF exports and sync notifications, which all read `shop_name`. Pinned by `TestRenameMirrorsOntoShopProfile`.

Related, same file: every table seeded by `restoreFromSnapshot` must get a `floorFieldHLCs(...)` value for its `field_hlcs` column. A NULL there floors every field to `FIELD_HLC_INIT`, so the next `*_updated` event wins the per-field comparison **even when it is older** than what was just restored. `shop_profile` was missing this while its three siblings had it.

Known and currently unreachable: `vault_settings` rows carry HLCs locally but are not in the snapshot wire, so a restored device has no floor for them. Server pull cannot deliver a pre-snapshot rename (cursor), but a mesh peer could, and it would be applied unconditionally and regress the name. Harmless while `MESH_PARKED` is true; fix before un-parking by putting `vault_settings` plus their HLCs into `SnapshotResponse`.

### PDF exports (`lib/export/pdf.ts`)

Rebuilt 2026-09 after a shopkeeper called the old statement ugly and unreadable, sending a competitor's document he preferred. The shape now is masthead → party card → summary cards → titled section → one table with a dark header band, row numbers and zebra striping. Rules worth keeping:

- **`print-color-adjust: exact` is load-bearing.** WebView print drops background colors by default, which renders the masthead and the table header band white-on-white. `thead { display: table-header-group }` likewise — these statements routinely run several pages and the column band must repeat.
- **The running-balance column is gone on purpose.** Three numeric columns competing for one glance was the clutter; the summary cards answer the balance question above the table. The CSV still carries it — that is a machine contract and was deliberately left alone.
- **Amounts are coloured by direction and never signed in rows.** "I gave" is garnet, "I received" is emerald, per `lib/colors.ts`. A sign there would encode the opposite axis, since a gave row increases what the customer owes. Signs appear only on balances, where they mean one thing.
- **`.num` (`direction:ltr; unicode-bidi:isolate`) is for numbers only.** Wrapping a localized DATE in it reorders the Dari date. Dates are prose; give them `dir="auto"`.
- **Isolate every item in a dot-separated meta line.** Without `unicode-bidi:isolate` per item, the bidi algorithm runs a date and the count after it together, so `۱۴۰۵ · ۴۸` renders as one nonsense number. The dot alone is not a boundary.
- **Never reuse a UI chip string carrying `·` in a document.** In Dari that middle dot lands against the date's leading digit and reads as a Persian zero: `۱۳ سنبله` became `۱۳۰ سنبله`. `export.doc.settledOn` spells the word out instead.
- Counts inside prose take the locale's digits (`countIn`); money and row indices stay Latin, matching the app and the reference document.

`npm run preview:pdf -- <outDir>` writes the exact HTML both builders hand to expo-print, using a Dari fixture with Afghan month names. Open it in a browser, or screenshot it with headless Chrome, and look — none of the failure modes above are catchable by assertion. `selftest:money` group 6 pins the decimal cents through the new amount cells and summary cards.

**"Save to phone" goes through `modules/kaata-save-file`, never a directory picker.** The old path used expo-file-system's `Directory.pickDirectoryAsync` on both platforms and was broken on both: since Android 11 the system forbids that picker from granting the Downloads folder or the storage root, so users were bounced between folders they could not choose ("keeps asking for a new folder"); and on iOS the round-trip crashed the app — SIGABRT from an uncaught JS exception during the tap's re-render, reproduced on 1.1.1 from the store, cause never symbolicated. The module writes to `MediaStore.Downloads` on Android (public Downloads, no picker, no permission on 10+; `E_UNSUPPORTED` below 10 and the caller opens the share sheet instead) and presents `UIDocumentPickerViewController(forExporting:asCopy:)` on iOS (the system Save-to-Files for one file; iOS does the copy). `saveExportFile` returns a `SaveOutcome` so the two call sites word the confirmation through one `savedMessage`. Failures are queued to the crash outbox with the stage (`export:save:pdf`) so the next launch can report what a dead process could not. Any selftest that loads `lib/export/data.ts` must stub `react-native` and `kaata-save-file` (see `money-selftest.ts`).

Two rules learned from the crash logs of that rewrite, both cheap to break again:

- **An Expo `AsyncFunction` that presents UI must end in `.runOnQueue(.main)`.** Expo runs async functions on `expo.modules.AsyncFunctionQueue`; `Utilities.currentViewController()` is MainActor-isolated and traps with SIGTRAP when called from there. Build 19 crashed on every export until the exporter moved to main.
- **Gesture callbacks are fatal if they throw.** With gesture-handler and NO Reanimated on the new architecture, `Gesture.Pan().onUpdate/.onEnd` are delivered synchronously from the native gesture; a JS exception inside them is `HermesRuntimeImpl::throwPendingError → __cxa_throw → abort`, not a red box. `AnimatedValue.setValue` throws on `undefined`, so never feed `e.translationX` straight in; coalesce, and add `.runOnJS(true)` (the home rail has always had it). The toast's swipe-to-dismiss lacked both and killed the app when a toast was tapped, since 2026-06.
- iOS has no exit-reason telemetry (`getLastExitReasons` is Android-only), so an iPhone crash leaves nothing in the App health report. Ask for the `.ips` from Settings → Privacy & Security → Analytics Data; the `exception.signal` and faulting thread name it in seconds (SIGABRT + hermesvm = JS throw made fatal; SIGTRAP + AsyncFunctionQueue = a Swift isolation assert).

**Where each export lives, and who it is for.** The customer downloads their OWN ledger from the bill link (`internal/shared/templates.go`, "Save as PDF"), which is the right channel — they already have it, and it needs no app. The in-app statement export is the SHOPKEEPER's copy, and it sits on the person screen, not the edit screen: exporting is a READ, and the edit pencil only renders when `canAmend`, so parking it there silently denied it to clerks and viewers who may read the ledger perfectly well.

**The bill page's Save-as-PDF uses the browser's own print pipeline** — no server-side PDF engine. Three things hold it up, all of which fail silently if removed: `print-color-adjust: exact` (browsers drop backgrounds, so the graph paper behind the figures and the arrow chips print white); a print rule that unwraps `.rnote` (notes are clipped to one line on screen with a "more" cue that print hides, so a clipped note loses what the entry was for); and the button forcing settled history OPEN before printing (the page does the same on `beforeprint`, for the browser's own Print), because that history is a re-render rather than a CSS toggle — print CSS alone cannot reveal it, and a collapsed bill would print as a partial account, which the paper rule forbids. Preview it with `go test ./internal/shared/ -run TestWriteBillPreview -v -preview-out <dir>`; that test uses `html/template`, the same package the handler uses, because `text/template` emits `{{.Token}}` unquoted inside the script and previews a page that never ships.

**The bill's look is one stylesheet kept as two files with the same text**: `apps/backend/internal/shared/bill.css`, which `templates.go` embeds into the page kaata.af serves, and `apps/web/src/pages/CustomerView.css`, for the website's copy of that page (`CustomerView.tsx`; its `Ledger` is also the preview in the web app's bill dialog). Both renderers write the same class names under a `.bill` root. Its motion is shared the same way: `apps/web/src/pages/bill-motion.js` and `apps/backend/internal/shared/bill.js`, which `templates.go` puts into the page's own `<script>` without comments and `export`, so comments there stay on lines of their own. A third pair, `apps/web/src/pages/bill-all.js` and `apps/backend/internal/shared/bill_all.js`, merges the tallies of all currencies and works out the estimate in one currency. Change the web file, run Prettier on it and copy it over the other one, because `.prettierignore` skips `backend/`. Go's `TestBillStylesheetIsTheWebsitesCopy` and web's `scripts/bill-styles.test.mjs` fail when the two differ. In a bill of several currencies the statements and lists that aren't in view carry `hidden`, and the print rules bring them back, because paper must hold the whole bill. The view of all currencies together (`.statement.all`, `.rows.every`) and its estimate never print, and choosing one side of the list (`data-side`) hides nothing on paper. The second also refuses `:has()`, `:dir()`, nesting, `color-mix()` and `@container`, because old phones open these links, and a size in container units needs a line before it that works without them. The bill carries the light look's tokens itself, so it stays light inside the dark web app. An amount never breaks in the middle: `--wide` (Go's `amountWide`, web's `billAmountWide`) says how many digits wide it is and the stylesheet makes a long one smaller; check new layouts with billions at 320 px. In Dari the totals read **مجموع طلب** and **مجموع گرفتم** (Matee, 2026-12-27); English and Pashto kept their words.

**A bill converts nothing until its reader asks for it.** Choosing one currency for all of them calls the public `GET /v1/shared/rates?codes=AFN,USD` (`internal/shared/rates.go`), which answers with the middle rate of Sarai Shahzada, or the world rate where that market has none, plus the source and its time. The request names currencies only, never the bill. The rate rules are the app's (`rateBetween` and `quotePair` in `apps/mobile/lib`), ported to Go in `internal/rates/between.go`. `apps/_shared/rate-vectors.json` pins both: `UPDATE_VECTORS=1 bun test src/lib/rate-vectors.test.ts` in `apps/web` rewrites it from the app's code.

### Store updates and announcements

App updates are delivered through Google Play and the App Store; the release
procedure is below. Once both stores offer a version to everyone, one
`app_releases` row per platform makes older versions show the update alert on
Home. [`docs/architecture.md`](docs/architecture.md#switching-the-update-alert-on-and-off)
has the SQL and what each column does to older versions. Update actions always
open the platform's official store. Announcements use check-in too and persist
in `app_meta` for offline display.

### Backend URL soft-migration (`migrate_to_backend_url`)

The mobile app's backend URL is **not** hard-baked into the APK in a way that locks you in. Resolution at runtime is: `app_meta.backend_url_override` (if set) → `EXPO_PUBLIC_BACKEND_URL` (build-time default from `apps/mobile/eas.json`). The override is populated by the backend itself:

- Backend has env var `MIGRATE_TO_BACKEND_URL`. When non-empty, every check-in response includes `migrate_to_backend_url: "<that value>"`.
- Mobile sees it on the response, calls `setAppMeta("backend_url_override", value)`, and the _next_ check-in goes to the new URL.
- Send `""` (empty string) to explicitly clear an existing override on clients. Omit the field (nil) to leave the client's current setting alone.

To change the backend's domain in production: deploy the new backend at the new URL, set `MIGRATE_TO_BACKEND_URL=https://new-host` on the _old_ backend's env in Dokploy, watch installs migrate, then tear down the old backend after a migration window. **No mobile rebuild required.**

### Env vars (one place per concern)

- **`apps/backend/.env.example`** — `POSTGRES_URL`, `BACKEND_PORT`, `MIGRATE_TO_BACKEND_URL` (optional, soft-migration), `GOOGLE_WEB_CLIENT_ID` (Google sign-in audience), `APPLE_CLIENT_ID` (Apple sign-in audience = iOS bundle id; compiled default `af.kaata.app`, must match `apps/mobile/app.json` `ios.bundleIdentifier`), `JWT_SECRET` (session JWTs; legacy alias `SESSION_JWT_SECRET`), `ADMIN_API_KEY` + `OPERATOR_*` (admin dashboard), `MAIL_DRIVER` + `SMTP_*` + `MAIL_FROM` (email codes for Kaata accounts, `docs/kaata-accounts.md`), plus optional share-link origins and mesh signing keys (full docs in the file).
- **`apps/mobile/.env.example`** — `EXPO_PUBLIC_BACKEND_URL` (first-launch fallback only; documented above), `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`, `EXPO_PUBLIC_SOLO_STORE_MODE`. Sign in with Apple needs **no mobile env var** — the audience is the bundle id configured in `app.json` (`ios.usesAppleSignIn: true` + the `expo-apple-authentication` plugin).
- **`apps/mobile/eas.json`** — `env` blocks on `preview` / `production` profiles set `EXPO_PUBLIC_BACKEND_URL` + `EXPO_PUBLIC_SOLO_STORE_MODE` at build time.
- **`apps/web/.env.example`** — `VITE_BACKEND_URL`, `VITE_WHATSAPP_CONTACT_URL`. All read from `apps/web/src/env.ts` with safe defaults.
- **`.env.production` at repo root** — Dokploy paste-source for all three services; per-app `.env.production` files mirror their slice.

### Phone is canonical identity

`apps/mobile/lib/phone.ts` normalizes national input using the selected country, or respects an explicit international prefix, to E.164. Afghan landlines and international contacts are supported; validation checks number shape, not reachability. Migration 007 removed the old global `users.phone_e164` UNIQUE constraint. `createPerson` / `updatePerson` check phone conflicts among active contacts within a vault and return discriminated results (`phone_invalid`, `phone_conflict`, `phone_is_self`). **Never silently replace a rejected phone number with NULL.** Archiving deliberately clears the phone only when no other active relationship still references that user. Save regressions, including Australian numbers and post-commit usage-counter failures, are covered by `cd apps/mobile && npm run selftest:person-save`. Usage counters are best effort and must never turn a committed contact or tally into a failed save. Unexpected contact-save diagnostics contain only an allowlisted code, stage, and timestamp in the local App health report; never store raw errors, phone numbers, names, or SQL there. Migration-001's legacy normalization counters remain separate and are sent at check-in.

### Device signing key: SecureStore seed + app_meta mirror must agree

Every local ledger write is Ed25519-signed inside `applyEvent` with the device key from `apps/mobile/lib/mesh/device-key.ts`. The private seed lives ONLY in expo-secure-store; the public key is mirrored in `app_meta.mesh_device_ed25519_pubkey` (inside `kaata.db`). **The two halves travel differently:** `plugins/withBackupRules.js` deliberately backs up `SQLite/` and excludes the SecureStore sharedprefs (Keystore-wrapped values cannot be decrypted on another device), so an Android phone that was restored from cloud backup, transferred device-to-device, or **uninstalled and reinstalled with Google backup on** boots with the mirror but no seed. Until 2026-09 nothing validated the pair: `ensureDeviceKey()` trusted the mirror, the sign call threw a plain Error mid-transaction, and every contact and tally failed with the generic "Couldn't save. Try again." forever (the cousin-in-Australia report, 2026-09-02). Do not tell such a user to reinstall; on Android that reproduces the state.

Rules that now hold, in priority order:

- **`ensureDeviceKey()` is the only cold path and it repairs.** No mirror → generate. Mirror + matching seed → warm. Mirror + seed for another pubkey → ADOPT the seed (convergent; never mints a third key after a half-landed repair). Mirror + missing/corrupt seed → generate and RETIRE the mirrored pubkey. A SecureStore read that THROWS does not repair (locked iOS keychain, Keystore hiccup); it surfaces as `DeviceKeyUnavailableError` — until it has thrown on three consecutive foreground launches/saves (`interactive: true` callers only; a Keystore blob that will never decrypt again), which is then treated as a lost seed. Concurrent cold callers share one in-flight promise; the transaction probe is re-taken around the app_meta write, and a transaction that slipped in leaves the caches cold so the next call converges through adopt.
- **Never repair inside a SQLite transaction.** `setAppMeta` is a bare statement on the shared connection and would join, and roll back with, whatever transaction is open. `ensureDeviceKey` refuses (`in_transaction`) when `isInTransactionSync()` is true; code that runs inside `applyEvent` or the sweep (role gate, `resolveAccountIdCandidates`) uses the read-only `readOwnDevicePubkeys()` / `isOwnDevicePubkey()` and never `ensureDeviceKey`. `applyEvent` takes a `getDeviceSigner()` snapshot BEFORE its transaction and signs with that snapshot only; `_layout.tsx` runs the check once at boot.
- **A fatal boot `step()` must never decrypt SecureStore unconditionally.** A step that throws shows "Couldn't start" on every launch, so a Keystore blob that never decrypts again would lock the user out of the whole ledger. Read a key that is normally ABSENT first: an absent entry needs no decrypt. Android only checks SharedPreferences; iOS runs a keychain query that returns errSecItemNotFound, though other keychain statuses can still throw. `account_deletion_cleanup` does exactly this; it reads the session only when a deletion receipt exists (`selftest:account-deletion`). Anything else goes outside `step()`, bounded, like the device-key check.
- **Retired pubkeys stay identity.** `app_meta.retired_device_pubkeys` feeds `buildLocalAccountId` candidates, the LOCAL trust-anchor carve-outs (role gate, transfer), and `reconcileVaultRegistrations`, so vaults and membership rows minted under the old key still resolve as "mine". REMOTE signature verification never consults it. `vaults.vault_trust_anchor_pubkey` is never rewritten, and `runGenesisBackfill` keeps its strict current-key compare on purpose (a genesis signed by the new key can never fold).
- **After a rotation:** `device_key_reregister_pending` makes the next check-in / sign-in re-POST the key (UPSERT by install_id); `device_key_rebind_pending` is expanded by `ensureChainBackfillAllVaults` into per-vault witnessed re-binds, which run only after the re-registration succeeded (the witness attests the server-registered key). Ordinary entry/person pushes are JWT-ACL'd server-side and work immediately. Known gap: a signed-in owner of a vault created before sign-in cannot re-bind through the witness (chain owner is the old sentinel); local writes and cloud sync still work, only mesh peers would quarantine.
- `npm run selftest:device-key` pins every branch above; `selftest:person-save` covers the "missing key → `EventSigningUnavailableError`, no rows" shape. The App health report prints a `Device key:` status line (never material).

### Retired installs (HTTP 410 after an account deletion)

Deleting an account retires every install whose `installs.account_id` is that account. A server sign-out keeps that link, so a phone that signed in to it once and then signed out is retired too. After that, `/v1/check-in` and `/v1/auth/{google,apple}` answer **410** for that install_id, whichever account signs in. Nothing else on those endpoints returns 410, so 410 means retired. `checkIn` and `readAuthResponse` turn it into `InstallRetiredError` (a `SignInFailedError`, `server 410`) and set `app_meta.install_retired = "1"` through `markInstallRetired`, one conditional statement that writes only while that id is still current, so a reset that races the request never flags the fresh install. A later successful check-in (a reply with `server_time`) or sign-in (a `session_jwt`) for the same id clears it through `clearInstallRetired`, the same one-statement id check. A stray 410 from a proxy or captive portal is therefore cleared by the next accepted check-in or sign-in, but a host that answers 410 to every request still pins the notice, because the status alone is the signal. A success for an id a reset has replaced clears nothing. Both sign-in error paths show the `account.retired.*` copy, not "(server 410)"; it says the ledger still works and that only signing in and backing up need the reset. **A 410 is not terminal during the 30-day deletion window** (`docs/account-deletion-grace-window.md`): it carries `recoverable_until`, which `markInstallRetired` keeps in `app_meta.install_retired_recoverable_until`, and signing in again with the deleted account cancels the deletion and un-retires every install. The retired copy and the Account card say so (`account.retired.pending*`) and offer that sign-in before the reset; only after the purge is the reset the way out. Settings opens `/sign-in`, whose known-410 notice offers "Reset this phone" through its own explicit destructive confirmation. Account also shows a notice card while the flag is set, signed in or not. For a genuinely retired install the only way out is `resetRetiredInstall()`: the account-deletion local wipe (`clearDeletedAccountLocally`) plus both deletion keys, serialized by `mutateLocalSession`, bumping the binding version, minting a fresh install id and making no request. Only `apple_pending_display_name` survives it, because Apple sends a name once and that sign-in may be the one that got the 410. It runs only from an explicit destructive `ConfirmDialog`, whose destructive buttons ignore presses that START within `DESTRUCTIVE_ARM_MS` (350 ms) of each open. A screen-reader activation has no press start and is judged by its own time. So neither a double tap nor a slow second tap confirms it. **Never wipe on a bare 401 or 410 without that confirmation.** An Android Auto Backup restore can bring the retired id back with `SQLite/`; the confirmed reset is still the answer. `selftest:install-retired` pins the 410 mapping (Google, Apple, check-in), the flag write and clear, the reset itself (with the Apple name), the copy, the onboarding/auth screen and ConfirmDialog's early-tap guard. It renders neither the settings sign-in transition, nor the Account card, nor BackgroundCheckIn; those need separate UI/device checks.

### Calendar system (Gregorian vs Afghan Solar Hijri)

A **global** display preference in `app_meta.calendar_pref` = `'auto' | 'gregorian' | 'jalali'`, owned by `apps/mobile/lib/calendar.ts` (module global + listener set + `useCalendar()`, modeled on `lib/i18n.ts`'s locale machinery). `'auto'` is the default and resolves to Jalali when the app language is Persian — byte-identical to the pre-setting behaviour, so upgrading moves nobody's dates.

**Calendar and language are independent axes.** Calendar picks _which months exist_; language picks _how they are written_:

|             | English UI    | Persian UI    |
| ----------- | ------------- | ------------- |
| Gregorian   | `5 Aug 2026`  | `۵ اگست ۲۰۲۶` |
| Solar Hijri | `5 Asad 1405` | `۵ اسد ۱۴۰۵`  |

All four are day-first. Before this, one boolean drove both, so "Dari language, Gregorian dates" was inexpressible.

- **Month names are the AFGHAN zodiac set** (حمل … حوت), never the Iranian names ICU ships for `fa` (فروردین …). Same calendar, same arithmetic, different vocabulary — this is the single easiest thing to get wrong. Four tables live together in `lib/jalali.ts`.
- **Render-time only.** Every stored timestamp stays epoch ms — SQLite, event payloads, the sync wire, bill snapshots. A Jalali value written to any of them is a bug.
- **Bills freeze their calendar.** `lib/share.ts` writes `calendar` into the `/v1/shared` snapshot at issue time, because the paper rule (`apps/backend/internal/shared/service.go`) makes a bill the recipient's permanent asset and the recipient has no settings of ours. Snapshots predating the setting lack the field; `resolveCalendar` (Go) and the equivalent ternary in `CustomerView.tsx` fall back to deriving it from `locale`, which is what those bills were originally rendered with. Never resolve a bill's calendar against the viewer.
- **Four implementations must stay in lockstep** — `lib/jalali.ts`, `internal/shared/jalali.go`, the inline `fmtDate` in `internal/shared/templates.go` (the primary renderer in production), and `CustomerView.tsx`. A customer sees two of them side by side: the WhatsApp link preview and the page it opens. `npm run selftest:jalali` and Go's `TestBillDateGoldenVectors` pin the SAME vectors — add a case to one, add it to the other. The Qamari vectors (and the offset vectors below) are also in Go's `TestQamariBillDateAndInlineGoldens`, which runs the real inline script under Node, and in web's `customer-dates.test.ts`.
- **Qamari is the tabular (Islamic civil) calendar, so it carries an adjustment.** It can sit a day or two off the local moon sighting, so `app_meta.qamari_offset` (whole days, −2…+2, Account → Adjust Qamari date) moves every Qamari date on the phone: `toQamari`/`formatCalendarDate` default to it, so the date grid, search month words, PDF/CSV and reminders all agree. A bill freezes it as `qamari_offset` beside `calendar` (only when non-zero); all four renderers clamp it and fall back to no adjustment when absent or invalid. A date the shift moves before the Hijri epoch prints its own, unshifted, Gregorian date. A Qamari CSV adds one `Date (Qamari)` column just before the entry id; every other calendar's CSV is unchanged.
- **`toJalali` throws on a non-finite timestamp, deliberately.** `jalCal`'s range check is `jy < lo || jy >= hi`, and both comparisons are false for NaN, so a corrupt ms used to sail through and render the literal string `"NaN undefined NaN"` into a bill.

### Routing

Mobile uses `expo-router` (file-based). `apps/mobile/app/_layout.tsx` is the root: it wraps the Stack in `GestureHandlerRootView` → `SafeAreaProvider` → `ToastProvider` → `AppMetaProvider`, runs `ensureInstallId()` → `initDb()` → checks for `getLocalSelf()` to decide between `/onboarding` and `/`. Stack-modal screens are `person/new`, `person/[id]/edit`, `entry/new`, `entry/[id]/edit`; a regular push screen is `settings` (reachable by tapping the identity row in the home header). Any screen can read toast state via `useToast()` / `useToastOffset()`, app-meta via `useAppMeta()`.

Fresh onboarding chooses language → calendar → sign-in. Persian devices skip
the language choice but still choose Gregorian/Shamsi/Qamari. `lib/onboarding-route.ts`
owns the resumable route and retains authentication/restore precedence.
Language and date format are device settings, not account data: "Switch, start
fresh" on the different-account question keeps `locale_pref` and
`calendar_pref` across its wipe (`wipeLocalPhone({ keepDevicePrefs: true })`).
Account deletion and the retired-install reset still keep only the Apple name.

### Customer tools

Home sorting/filtering is presentation only. Its compact sheet selects a sort
and any of the kaata's customer groups (a customer can be in several; the
membership is one last-writer-wins set per customer, `person_group_set`). Home
names the active filter in a clearable chip, and the filtered hint states what
the shown customers come to; the hero totals stay whole-side on purpose. Group
events use existing signed role gates and HLC sync; removing a group retains
its tombstone and financial history. The picker, Manage groups and a group's
member checklist (`app/group-members.tsx`) are modal screens; the picker and
the checklist save on leave. Mobile migration 039 re-reads multi-group
assignments that 2.2.0 test builds 33/53 stored as one group. See
`docs/customer-groups.md`.

The person header shows known Given/Received totals and counts opposite the
balance. Opening net balances do not count as new handovers. Rejected, voided,
deleted and deferred admission rows contribute nothing to these statistics.

Credit limits are directional exact cents, configured by owner/manager. Warning
mode leaves writing possible; hard mode checks clerk writes against serialized
server truth. Clerks record offline unless the customer is under a known hard
limit; only those tallies wait for HTTPS admission (Matee, 2026-10-12; the
earlier "every cloud clerk append waits" rule blocked clerks without internet).
A hard limit the clerk had not pulled yet is refused on push, and the phone
moves that tally from the balance to the refused list (`revertRefusedClerkTally`).
A kaata-wide default limit (all-zero relationship id on the server, mobile table
`kaata_credit_defaults`) covers customers without their own limit; their own
limit wins. Hard activation requires cloud enrollment and an online save.
A shared account's bound account demoted to clerk is held to the limit too
(`Party.BoundMemberRole`). Every refused over-limit attempt (kaata push or shared
append) keeps its customer, direction, amount and clerk (backend migration 059);
owners and managers read the last 30 days from `GET /v1/sync/credit-refusals`,
shown on the customer's page. Entry and edit forms warn live as the amount is
typed. Repayments that reduce exposure remain allowed. Deferred clerk
intents are durable evidence outside the recorded ledger, balance, statistics
and exports until HTTPS admission; mesh receipt cannot admit them. Never turn a
waiting/refused intent into an ordinary pending monetary row. See
`docs/customer-credit-limits.md` for authority, enrollment and rollout boundaries.

Customer reminders are personal state, never shared ledger events. They use a
private SecureStore device key, excluding reminders from activation on a phone
that receives a copied SQLite/OS backup. Schedules use civil local clock times,
not fixed 24-hour durations. Mark done advances a recurrence or disables a
one-off. Opening a customer or WhatsApp never proves a message was sent.
Only prefixed customer-reminder notifications may be cancelled/dismissed;
account changes and revoked access invalidate stale scheduling and tap work.
Reminders are scoped by the SESSION's account (`getSessionAccountIdSync`), not
`getAccountIdSync`: boot primes the account id from `app_meta.account_id`, which
a sign-out keeps, so sign-out and an expired session also set
`app_meta.session_ended` (every sign-in clears it), or a relaunch would bring a
signed-out account's reminders back. A one-off date is picked on a month grid in
the app's calendar (`CalendarDayPicker`), never the phone's Gregorian picker.
See `docs/customer-reminders.md` for task completion, private-device ownership
and native-delivery boundaries.

### Mobile UI patterns (non-obvious from a file scan)

These are coordination patterns that recur across screens and bit us once each. Reuse the patterns; don't rediscover the failure modes.

- **Home uses one reusable page.** `apps/mobile/app/index.tsx` loads all people via `listAllPeople()` and derives both directions from that one query. `use-home-page-transition.ts` runs a short native slide before changing the rendered direction. Keep the page and ScrollView keyed by account/vault scope, not direction: remounting hundreds of rows on each switch caused visible lag. Idle financial rows reuse native slots; search, selection and neutral rows retain customer-ID keys. `PersonRow` binds held presses to the original customer so a recycled slot cannot open another customer. Each direction keeps its own scroll offset; restore on direction/layout changes while interaction and scroll recording are paused. Gestures commit on release using **500 px/s velocity OR 30% screen-width distance**, with one soft haptic and no per-frame JS updates. Keep the transition cancellation and stale scope guards; do not restore the old two-page rail or per-direction fetching.

- **Bottom-anchored UI lifts for toasts via `useToastOffset()`** (`apps/mobile/components/Toast.tsx`). The person screen's search/action dock and the home dock both subscribe to this hook (the person dock is opaque and carries a `DOCK_SKIRT` below it, so a lifted dock never shows rows underneath or passes taps through to them), which returns an `Animated.Value` that springs to `-(VIEWPORT_BOTTOM_MARGIN + TOAST_HEIGHT_SINGLE - BUTTON_OFFSET_ABOVE_SAFE_AREA + LIFT_GAP)` when any toast is visible and back to 0 when the queue empties. **Two math constraints:**
  - The insets cancel between the toast viewport (`bottom: 24 + insets.bottom`) and the lifted UI (whose visible bottom should also sit `X + insets.bottom` above the screen). The lift constant therefore has **no `insets.bottom` term**; adding one stacks 24-34px of phantom gap on real devices.
  - Any new bottom-anchored UI must have its visible bottom at `BUTTON_OFFSET_ABOVE_SAFE_AREA` (currently 20px) above the safe area; otherwise the lift is wrong. See the long comment block on `useToastOffset`.

- **BottomSheet defers action callbacks by 220ms.** `apps/mobile/components/BottomSheet.tsx` wraps each action's `onPress` in `setTimeout(handler, EXIT_DURATION_MS)` so the sheet's `<Modal>` fully unmounts before any follow-up `router.push` to another modal screen. Without this, two native modals stack in the same frame on Android and the second one renders blank-but-tappable — touches go through to the React tree but layout/paint never runs. Symptom: user taps Edit → sees a white page, taps fields → keyboard appears, taps Save → save fires. If you build a new action that doesn't navigate, the delay is harmless.

- **Edit screens focus inputs via `ref + setTimeout(280ms)`, not `autoFocus`.** `autoFocus` on a TextInput inside a modally-presented screen fires before the modal's slide-in animation finishes — focus succeeds but the soft keyboard never opens (Android specifically). The pattern is `useEffect(() => { if (loaded && found) { const t = setTimeout(() => ref.current?.focus(), 280); return () => clearTimeout(t); } }, [loaded, found])`. Gate on whatever async load state your screen has, so it doesn't fire on a "not found" branch.

- **Android does not shrink the window for the keyboard; don't rely on `adjustResize`.** Android is edge-to-edge (mandatory: RN calls `setDecorFitsSystemWindows(false)`), and in that mode `adjustResize` passes the IME inset through without resizing anything. A form whose fields or button sit low therefore needs a `KeyboardAvoidingView` with `behavior="height"` and `enabled={Platform.OS === "android"}`. iOS uses `automaticallyAdjustKeyboardInsets` instead. A KAV enabled there would compensate twice, and it also arms a stray LayoutAnimation on every keyboard show. 2.1.0's onboarding rewrite dropped the Android KAV on that false premise, which left the phone field and Continue under the keyboard. `selftest:onboarding-keyboard` now asserts the wrapper exists. **One deliberate exception:** the person screen's lower search dock uses a KAV on both platforms (`padding` on iOS, `height` on Android) with `automaticallyAdjustKeyboardInsets={false}` on its ScrollView, because the dock is absolute and nothing else would lift it; `selftest:person-detail` pins that pairing.

- **Text line heights go through `sansLineHeight()` / `monoLineHeight()` (`lib/fonts.ts`) — never a raw number below the font's natural height.** The whole app renders in Vazirmatn (English included — see fonts.ts for why), whose metrics are 1.5625em (JetBrains Mono: 1.32em). Android trims the excess via `includeFontPadding:false`, so tight boxes look right there; iOS has no trim and **clips the glyph tops** (English caps beheaded, Dari marks gone — first hit on the home header). The helpers keep the designed tight value on Android and floor iOS at the natural height. System-font text (no `fontFamily`) is exempt. When a fixed-height container encodes a text height (e.g. `TOAST_HEIGHT_SINGLE`), check the iOS floor still fits before changing either side.

- **Toasts and dialogs are fully custom — `Alert.alert` is banned.** `BottomSheet`, `ConfirmDialog`, and the toast viewport all use RN `<Modal>` purely as portal transport; the visible UI is BlurView + Animated + custom Pressables with kaata fonts. `Alert` is not imported anywhere in `apps/mobile/**`; new code should use `useToast()` for transient feedback and `ConfirmDialog` (with the optional `description` prop) for confirmations. Note: the toast viewport itself is **not** wrapped in `<Modal>` — it's a plain absolute-positioned View at the ToastProvider's level, because Modal's native Dialog window on Android blocks all touches passing through even with `pointerEvents="box-none"`. Trade-off: toasts won't render above stack-modal screens; in-modal errors are queued and surface when the user returns to the parent. If a screen needs in-modal error UI, use inline error text below the relevant input.

- **`archivePerson` nulls `users.phone_e164` in its transaction** (see Phone canonical identity above). Don't refactor it without preserving this.

- **Current Kaata visual direction (Matee, 2026-12-03):** soft red/garnet and green/emerald with blurred gradients/glows and frosted-glass surfaces. Do not describe Kaata as purple/Aubergine. The app still uses neutral reading surfaces and black primary actions; red and green communicate give/pay and receive/collect. Keep those meanings, labels/arrows, legibility, and reduced-transparency behavior. Follow `docs/brand-language.md` and the current tokens in `apps/mobile/lib/colors.ts`, `apps/mobile/components/MoneyPaper.tsx`, and `apps/web/src/theme.ts`.

  `apps/_shared/brand-palette.json`, `marketing/assets/logo.png`, `marketing/recolor_logo.py`, and the existing flyer/social generators still contain the old Aubergine/Saffron identity. They are legacy reproduction assets, not current brand guidance; do not use them for new artwork. Past Canva work may use blue-and-glass styling and is historical, superseded by the newer red/green direction.

- **Member attribution: colour identifies a PERSON in exactly one place, and only in shared kaatas.** `colors.memberTints` (six soft-tint + strong-ink pairs) is the app's only per-person palette; member tints must stay distinct from the current red/garnet and green/emerald direction colors. Neutral reading surfaces use the current app tokens, not the legacy marketing palette. The rules that hold it together: no tint may sit near emerald (collect) or garnet (pay), because a green-ish chip on a ledger row that encodes give/receive in colour is a lie; the tint is derived from the account id with an FNV hash (`memberTintFor`) so two members' phones never disagree about who is what colour; and `app/person/[id].tsx` gates the whole thing on `useMembersCount(vaultId) > 1`, so a solo kaata never even runs the query. The collapsed tally row shows a 20px chip ONLY when someone other than you last touched that entry — 20px is the 15px mono amount's line box, so turning attribution on costs zero row height — and the words ("Added by X · edited by Y") appear only when the row is tapped open. `lib/attribution.ts` resolves the author from `event_log(relationship_id, target_id, actor_account_id)`, falling back to `vault_device_registry` when the actor is NULL (pre-sign-in events; the local `account_bound` applier is a deliberate no-op). Self-identity must be matched against the FULL `resolveAccountIdCandidates` set, never one id, or a user's own pre-sign-in and post-key-rotation tallies get painted as a stranger's. `npm run selftest:attribution` pins all of it.

- **A tally’s review state is QUIET: pending-only dots on closed rows, colored dots beside opened status labels, never a row tint** (design "A · Quiet", refined 2026-10-11; `components/EntryRow.tsx`). Every tally row is white whatever its state, and an opened row turns `bgMuted`. A CLOSED pending shared tally has one 6px amber dot right before the time; accepted tallies have none, and rejected amounts already carry a strike. Queued unsent tallies are pending too, but their accessible state and opened label say Sending. Private tallies have no review state. Every shared state remains announced through the row’s `accessibilityValue`. An OPENED row spells the state out in a centred white pill with a hairline border beside a 6px amber pending, green accepted, red rejected or gray sending dot (`colors.reviewPending` / `reviewAccepted` / `reviewRejected` / `textMuted`); the label’s tracking is cancelled for Persian via `trackingSafe(isRTL)`. Meta lines are start-aligned with semibold names. Accept and Reject of a tally nobody has answered yet are `Button size="pill"` on the trailing edge: Accept is the black `primary` and is never the collect green, because green and red mean money direction here. They pass `ACTION_HIT_SLOP` (vertical only): Button's default pill slop reaches 8px sideways, so both pills would cover the 8px gap and, because iOS and Android hit-test the LAST sibling first, every tap in it would become a final, unconfirmed Accept. The actions row wraps at large text sizes instead of clipping, with `rowGap` 12 so wrapped pills share no slop either. This look was already regressed once by an agent (pale full-row tints and 48px buttons); `npm run selftest:tally-ui` pins it in EN and RTL, so change the design doc and that test together, never the row alone.

- **Edit and Delete: one bar, always the last line of what was opened** (`components/RecordActions.tsx`, DESIGN.md "Edit and delete"). Changing stands at the start (left in English, right in Dari and Pashto), what takes something away at the end, and a button that stands alone keeps its side. Which buttons an opened tally has, and the one or two sentences above them, come only from `recordView` in `lib/record-view.ts`: it is pure, it knows every state, and it runs only for opened rows. Never decide it again in a screen. What may be done with a shared tally is the answer of `getTallyChangeCapabilities`, asked through `lib/tally-change.ts`. Everything it needs is loaded together with the rows, so the buttons are right on the first frame and nothing appears later. A press that began within 350 ms of the bar appearing, or while the list scrolls, does nothing. The question comes from `lib/record-view.ts` too and is drawn by `components/RecordQuestion.tsx`; a deletion goes through `lib/deletions.ts`, which keeps its Undo outside the pages. The end time of an Undo belongs to `lib/deletion-undo.ts`, never to a screen. All words are in `lib/edit-copy.ts`. `selftest:record-view`, `selftest:record-actions`, `selftest:record-undo` and `selftest:words` pin all of it.

- **One word for one thing, in all three languages** (`selftest:words`): Delete (it disappears), Remove from list and Bring back (customers and products), Hide (a shared customer, only for me), Undo, Cancel (a hawala, nothing else), Ask to correct or delete, Take back, Record a correction, Record again, Accept and Reject. Void, Archive, Withdraw, Dispute, Approve, Decline and Entry are gone from what people read. برگرداندن is only Undo.

- **App is locked to LTR via `I18nManager.allowRTL(false)` + `forceRTL(false)`** at the top of `apps/mobile/app/_layout.tsx`. The UI was designed LTR (kaata. wordmark left, chevrons right, ping bar bottom, swipe "left = next" semantic) and auto-RTL on Persian/Dari/Arabic/Urdu locales breaks it. Don't remove this until a proper RTL design pass ships (queued with Persian translations — see `docs/backlog.md`). On Android, applying the lock takes effect on the _next_ launch — the current launch on an already-RTL device stays RTL.

- **INVARIANT: "I gave" is always on the RIGHT, "I received" on the LEFT** (see `apps/mobile/app/person/[id].tsx`). This is cultural — the right hand is the giving hand. The ordering must survive any future RTL implementation; if you add I18nManager-driven row-reverse anywhere, the actions row needs to opt out. Comment is inline at the row.

- **INVARIANT: the home add button stays on the RIGHT side of the home screen** (see `apps/mobile/app/index.tsx`). Same cultural reason as the give/receive row — actions originate from the right hand. Home has one bottom dock (`styles.dock`, a plain `row`): sort on the left, the customer search in the middle (its contents mirror in Dari), and the black "+" on the right. Under `I18nManager.swapLeftAndRightInRTL` the row would flip; if full RTL is ever wired up, the dock needs an explicit opt-out that keeps "+" on the right.

- **The home "+" only adds** (`personAdd.new`, "Add person"; it opens `person/new` in add mode). Finding a customer moved to home's own search field (c549e04), so the old rounded-square "add or find" mark is gone; don't bring it back. Copy that names the button by its **position** (`onboardingSuccess.body`, `guide.p2`, `home.empty.collect.subtitle`, en + fa) is still true: "bottom right" holds in Persian too, because the app is locked LTR. The web mockup (`apps/web/src/components/PhoneMockups.tsx`) and the store-screenshot generators (`docs/store-assets/gen-screens.js`, shared with `gen-tablet10.js`) hand-redraw home and drift silently — nothing tests them.

### Dev workflow quirks

- **Local Postgres only for dev.** `docker-compose.yml` exists at the repo root but is **production-only** and not used by `bun dev`. The `apps/backend/internal/db/db.go`'s `Open()` retries the Ping for 15 s, so it tolerates a slow-starting Postgres.
- **Phone testing via Expo Go**: `apps/mobile/.env.local` must set `EXPO_PUBLIC_BACKEND_URL=http://<LAN-IP>:8080`. `localhost` on the phone is the phone itself, not the dev machine. A VPN on either the phone or the dev box also breaks Metro's LAN connection — turn it off or use `npx expo start --tunnel`.
  - **Never statically import `expo-notifications` from a module that loads at startup.** Importing it runs `DevicePushTokenAutoRegistration.fx`, which registers a push-token listener at module scope, and since SDK 53 that **throws on Android in Expo Go** ("Android Push notifications … was removed from Expo Go"). `index.js` imports `lib/mesh/bg-notify.ts` before any UI exists, so a static import there was a red screen at boot for every Expo Go session — for a feature that posts purely LOCAL notifications and never requests a push token. It now loads the module lazily and skips the subscription entirely under `isRunningInExpoGo()`. Dev and store builds are unaffected.
  - The two local native modules (`modules/kaata-gatt-server`, `modules/kaata-bt-classic`) resolve their native side lazily inside `getNative()`, so importing them in Expo Go is safe and only a _call_ would throw. Keep it that way; a top-level `requireNativeModule` in either would break Expo Go the same way.
  - Expo Go still cannot provide those native modules, so anything touching Bluetooth, the GATT server, or the memory/exit probe degrades there. For full parity use a development build: `eas build --profile development --platform android` (the profile already sets `developmentClient: true`), install the APK, then `npx expo start --dev-client`. Same fast refresh, no missing natives.
- **EAS builds must run from `apps/mobile/`**, not the repo root. Running `eas build` from the root generates a bogus `@user/kaata-monorepo` project and uses a fresh keystore — existing installs cannot update without a full wipe. The saved keystore (`apps/mobile/eas.json` projectId `a612156b-…`) is irrecoverable if lost; never regenerate.
- **Prettier reformats files frequently** — quotes shift between `'` and `"` between sessions. Don't fight it; let the linter pass do its thing.

### Where future Claude should look first

- `docs/backlog.md` lists near-term deferred work. **Personal backup/restore is implemented**: automatic Google Drive and iCloud Drive backups use readable ZIP files, with manual ZIP restoration in Backups. See `lib/personal-cloud-backup.ts`, `lib/personal-backup.ts`, and `lib/drive-backup.ts`. These personal copies are separate from signed-in Kaata server sync.
- Multi-shop / vaults support is planned but not built — see `docs/phase-2-roadmap.md` "Multi-shop / vaults".
- `docs/refactor-notes.md` documents the v0 → v1 schema move (function signature changes, what stayed, what didn't).
- `docs/architecture.md` is the backend operations playbook — check-in compatibility, announcements, version comparison and force-update behavior.
- `docs/emergency-ledger-recovery.md` — how and when to recover a HARD-DELETED vault/account and re-import it (the `apps/backend/scratch-reimport/` kit, built for the 2026-10-07 accidental "Delete account"). Time-critical, forensic, partial; keep it until the deletion grace window ships. Its `out/` holds the customer ledger in plaintext and is gitignored — never commit it.
- `docs/account-deletion-grace-window.md` — implemented local development contract for 30-day recoverable account deletion (backend migration 057). Backup preflight preserves unsaved phone edits; proved re-sign-in cancels through the shared auth tail and opens cloud restoration. Hourly locked purge completes deletion after the deadline. Deploy backend/web before distributing new mobile builds. Private reminders and Not sent drafts live only on the phone and are lost (the confirmation says so; the app cannot export them). Kaatas the phone can no longer reach (archived, left or removed) are skipped by the backup preflight rather than dead-ending it. The forced cloud restore after a cancelling sign-in is only for a phone without a ledger: `account_deletion_cancelled` is written only when the phone has no local self, so a phone that kept its ledger is never held at the restore screen.
- `docs/kaata-accounts.md` — Kaata's own accounts (email + password, optional username) next to Google and Apple: the principles (signed-out flows never add a password to an existing account; throttles count requests, not outcomes; one credential per install; the server decides "different account"), the API, mail delivery and its setup, the Play review account, and what is deferred.

### Release / deploy flow

Distribution is through Google Play for Android and the App Store for iOS.
Testing releases go to TestFlight and Play closed testing, with native results
recorded before production promotion. When Matee requests production directly,
use the internal Android staging flow below and submit iOS for App Store review
after its TestFlight upload; keep closed testing unchanged unless requested.
Pushing `main` automatically redeploys the backend and web in Dokploy. No
repository tags are required. The update alert for older versions is a separate
step after both stores are public, when Matee asks for it (see "Store updates and
announcements").

Shared-account safety is integrated into local `main` for the 2.3.0 preparation.
Follow the rollout gate in
[`docs/next-release-refinements.md`](docs/next-release-refinements.md#before-the-next-release)
and [the preparation record](docs/2.3.0-release-preparation.md). Coordinate backend
deployment with updated mobile apps: store Android code 73 cannot provide the
new relinking history receipts. The later October 27 request authorized pushing
`main`, deploying matching services and testing distribution. Android 2.3.0/code
75 is on internal testing (replacing startup-failing 74); iOS 2.3.0/build 42 is
valid in the existing internal TestFlight group. Matching bill-v3/web/snapshot
support is live. See [the testing delivery record](docs/2.3.0-testing-distribution.md)
for artifact provenance, the Android constructor fix and verification limits.
At that testing checkpoint, neither public mobile production release had been
promoted or submitted for review. On October 30, Matee authorized production
with new screenshots: Android **2.3.0/code 82** is published; iOS **2.3.0/build 48**
is waiting for App Store review with automatic release after approval. All 36
refreshed store images were uploaded and verified. The same tested binaries
were reused. See [the production record](docs/2.3.0-production-release.md) for
readiness checks, store receipts and retained limitations.

**Store reviewers need a way to sign in. Play reviews closed-testing releases too.**

- **What happened.** On 2026-10-02 Google rejected 2.1.0's alpha release (46) with "Login credentials are missing". Shared accounts, backup and account deletion sit behind Google/Apple sign-in, even though the ledger itself works offline.
- **Current reviewer account.** Both stores use the ordinary Kaata email account `kaata.team@gmail.com` (optional sign-in username `play_demo_reviewer`), seeded with Demo Shop and Demo Partner. App Store Connect → App Review Information and Play Console → Policy and programs → App content → Sign-in details must use its stable password and English instructions. Email/password sign-in works without a Google account on the device or a fresh email code. Keep its account ID in `OPERATOR_ACCOUNT_IDS`.
- **Exact reviewer route.** "Tap Continue with email, then Already have an account? Sign in. Enter the email and password below and tap Sign in, then Restore from cloud. Please do not use Continue with Google." This route passed on a fresh Android emulator. Reviewers restore the demo; seeding or retaining Matee's own ledgers is not part of it.
- **Why email.** On 2026-10-09 Google rejected 49: "Login credentials restricted by device authentication" (Android Google sign-in only uses accounts already on the phone). Build 50 adds Kaata email + password accounts for everyone (`docs/kaata-accounts.md`). The older Google reviewer instructions, recovery-email fallback and 2-Step Verification settings are obsolete for the current review account.
- **Seeding.** Use a clean device holding only demo data. Account deletion retires every install signed in to the account, so review notes ask reviewers not to delete it.
- **Upkeep.** Keep a shared account with pending tallies in it, and re-check it before every submission. A reviewer may accept, reject or even delete it.
- **Credentials.** The stable password and review notes live outside Git in `C:/Users/Matee/Documents/Security/Kaata/play-email-review-credentials.json` (`{"username","password","notes"}`). Pass that file to `asc-submit.mjs --review-account` and use the same account in Play's saved sign-in details. Keep the file contents and password out of repository files and command output.

1. **Bump native build identifiers** in `apps/mobile/app.json`:
   `android.versionCode` and `ios.buildNumber` must increase for each upload.
   Whenever changed code leaves this computer, give it a new `version`,
   including TestFlight and closed testing. Both platforms for a version
   must come from the same Git commit. Immediately after a release, move
   main to the next version and native build numbers.

   Register the full source commit, version and both native build numbers
   in `apps/mobile/scripts/release-sources.json` in a separate commit that
   changes only this list. Build the registered source commit. Add the verified
   build commits and Android bundle SHA-256 or Apple build ID to that row
   as they become available. Never replace an existing source or artifact.
   Use the release scripts with the matching app.json and the current list.
   `appVersionSource` is `"local"`; no profile auto-increments. Order is
   bump → verify → commit/push when authorized → build, so artifacts match
   their source commit. Use the existing project, signing keys and store credentials.

   **`eas.json` takes NO comments.** It is strict JSON validated against a schema; any unknown key — including a `_comment` string — fails the build with `"eas.json is not valid"`. Document build/submit config decisions here instead.

2. **Build both platforms from the registered commit** (must run from `apps/mobile/`; running from the repo root would create a bogus project with a fresh keystore — see Dev workflow quirks):

   ```
   eas build --profile production --platform all --non-interactive
   ```

   Invoke the store scripts directly with `node`, as below. PowerShell/npm can
   consume flags such as `--status`; never use that ambiguous wrapper for read-only checks.
   Set `EXPO_APPLE_TEAM_ID=2JPK69B8Z2` for non-interactive credential validation.
   Check the log says `Using Keystore from configuration` (never `Creating`). The `testing` submit profile puts Android on the Play **closed testing** track (`alpha`; `internal` = Internal testing, `beta` = Open testing) and uploads iOS to TestFlight. Both use the same `production` BUILD profile; only the destination differs. A phone joins the closed test once via `https://play.google.com/apps/testing/af.kaata.app` (its Google account must be on the track's tester list), then Play offers the build as a normal update. Keep installed app data intact; do not uninstall to test updates.

   **Free iOS builds without a local Mac or EAS cloud credits:** manually run `.github/workflows/ios-production-local.yml` from GitHub Actions on `main`, supplying the exact pushed commit SHA. It uses the standard `macos-26` runner and refuses private repositories; standard runners are free for this public repository. When GitHub has no Mac free, start it with `runner=macos-26-intel`, also a free standard runner, which builds the same arm64 app. Configure a separate Expo access token as the encrypted `EXPO_TOKEN` Actions secret, never in source or chat. The workflow runs EAS CLI `--local --freeze-credentials --non-interactive` from `apps/mobile/` with the existing production signing credentials. It builds an IPA and identity receipt, retained for one day, and does not upload to either store. Verify the downloaded IPA independently before TestFlight upload and App Store submission. When preparing another release, update the workflow's explicit version/build assertions together with `app.json` after checking the target build number is unused.

3. **Promote Android** once the phones check out. `eas submit --profile production` is refused for a versionCode that is already on a track ("You've already submitted this version") — Play treats it as one release to promote, and EAS has no promote command. `apps/mobile/scripts/play-promote.mjs` is that button via the Edits API, run from `apps/mobile/`:

   ```
   node scripts/play-promote.mjs --dry-run          # shows what would move, discards the edit
   node scripts/play-promote.mjs                        # alpha -> production, 100%
   node scripts/play-promote.mjs --rollout 0.2       # staged rollout instead
   ```

   It reads the package + versionCode from `app.json` and authenticates with the SAME service account EAS Submit uses (`kaata-eas-deploy@…`), expected at `credentials/google-service-account.json` (gitignored; Matee keeps the original under Documents/Security/Kaata) or passed with `--key`. Release notes on the closed-testing release travel with it. Play still runs its own review before the production rollout goes live. The manual equivalent is Play Console → Testing → Closed testing → alpha → the release → Promote release → Production.

   **To ship a build to production while leaving closed testing alone** (2.1.0 build 48, 2026-10-03), build without auto-submit and stage it on the internal track first. Google does not review internal releases.

   ```
   eas submit --platform android --profile internal --id <build>
   node scripts/play-promote.mjs --from internal --to production --notes-file scripts/release-notes/<v>-play.txt
   ```

   The second command attaches the notes in the same single production commit.

   **While the app is rejected**, Play refuses commits that would send changes for review automatically. Upload with `eas submit --platform android --profile internal-hold --id <build>` (`changesNotSentForReview`), stage each track with `play-promote.mjs --from internal --to <track> --no-send`, then press Send changes for review once in Play Console → Publishing overview. Never keep either as the default: once the app is in good standing Play refuses the flag instead (`docs/kaata-accounts.md`).

   **Never open a second Play edit while an EAS Android submission is running.** That includes `play-promote.mjs --dry-run` and any script that lists tracks. Play keeps ONE open edit per app, so a new one expires EAS's mid-upload edit: the log shows "This edit has expired", then "Fastlane supply failed". On 2026-10-03 a track listing killed build 48's internal upload this way. Wait for the submission to finish before inspecting the tracks.

4. **iOS — actually submit for review.** ⚠️ **`eas submit` never submits an iOS build for App Store review.** EAS Submit implements binary _upload_ only; every iOS flag it has is TestFlight-only. The `submit.production.ios` and `submit.testing.ios` blocks are byte-identical for this reason, and the CLI's "✔ Submitted your app to App Store Connect!" means TestFlight. **It has already cost two releases — 1.0.7 and 1.0.8 were built, uploaded and committed, and never reached a single user.** The second half is `apps/mobile/scripts/asc-submit.mjs`, run from `apps/mobile/` once `--status` shows the build `VALID`:

   ```
   node scripts/asc-submit.mjs --status
   node scripts/asc-submit.mjs --notes-file notes.txt --review-account C:/Users/Matee/Documents/Security/Kaata/play-email-review-credentials.json --dry-run
   node scripts/asc-submit.mjs --notes-file notes.txt --review-account C:/Users/Matee/Documents/Security/Kaata/play-email-review-credentials.json
   node scripts/asc-submit.mjs --notes-file notes.txt --review-account C:/Users/Matee/Documents/Security/Kaata/play-email-review-credentials.json --supersede
   ```

   It reads version + buildNumber from `app.json` and the ASC API key from the `eas.json` submit profile. It creates the App Store version (ASC copies description, keywords, screenshots and review contact forward), attaches the matching build, writes "What's New", and submits; `--manual` holds at Pending Developer Release. `--status` lists any train that exists as a build but has no App Store version — the 1.0.7/1.0.8 failure, surfaced. **`--supersede`** is for the case that recurs when a fix lands while the previous version is still `WAITING_FOR_REVIEW`: ASC allows ONE non-live version per platform, so the script cancels that review submission, renames the version to `app.json`'s, waits for it to read editable (`DEVELOPER_REJECTED`; ASC is eventually consistent, so a plain re-run may be needed), then continues. Never rename a version Apple has already approved.

   `--review-account` uses the private Kaata email credential file above and sets "Sign-in required", the demo account and the exact email sign-in/restore instructions before submitting. Write "What's New" against the last version that **actually shipped** on that platform, not the last one built; `--status` shows which. Needs `credentials/AuthKey_*.p8`, which is **gitignored** — re-download it from App Store Connect → Users and Access → Integrations on a fresh clone.

5. **Verify delivery** in TestFlight and the Play testing track. Record build identifiers and submission status; upload completion is not production approval.

### Analytics queries (Postgres on production)

Admin activity charts and DAU both count distinct check-in installs, including read-only and signed-out use. Reporting rolls over at **midnight Asia/Kabul**, independent of the server/browser timezone. Migration 036 preserves earlier UTC daily history explicitly; do not reinterpret those date-only rows as Kabul timestamps or switch the chart back to synced ledger events. See `docs/admin-analytics.md` for the calendar cutover, shared reporting views, and regression checks.

Admin live updates reuse Go's existing `coder/websocket` dependency and a separate admin invalidation stream. Connect with a single-use 30-second ticket obtained through the existing Bearer-protected HTTP endpoint; never put the long-lived admin key in a WebSocket URL. Keep authenticated HTTP queries, 60-second polling, and the Kabul-midnight refresh authoritative. The in-process broker/ticket store assumes one backend replica; no Redis or new realtime service is required. See `docs/admin-analytics.md` for protocol and limits.

The `web_visits` (kind `'visit'` / `'download'`, with `source` + IP) and `installs` (`has_onboarded`, `usage_*`, `attribution_method`) tables hold the full funnel. Query via `docker exec -it $(docker ps -q -f name=kaata-database-nz3gqb | head -n1) psql -U kaata -d kaata` — the database runs as a Dokploy Swarm service whose container name ends in a task ID that changes on every restart, so a saved full name stops working ("No such container"). The `web_visits.ip` + 60-min window is how the backend stamps `installs.source` on first check-in (QR attribution); see `apps/backend/internal/checkin/service.go`.

### Notification inbox and customer actions (2026-09-25)

Migration 041 adds append-only party-scoped notification history independently of the
push delivery queue. Reads and mark-read re-check current JWT/party/vault membership;
read state belongs to the account, not the installation. Home's bell previews five
notices; /notifications pages through all history. History begins with this migration,
not fabricated from old tallies' latest statuses. There is no ledger rewrite.

Alert copy now includes the party label and signed tally amount/currency (recipient's
balance perspective); no notes, balance or invitation credential. This supersedes the
old generic-only policy. Keep Privacy.tsx and data-safety notes aligned.

Android notification masks must NOT reuse the opaque launcher icon. The code-native
notification-icon.svg is rendered to a 96×96 white/transparent PNG by
scripts/render-notification-icon.cjs; --check verifies the checked-in asset. A native
Android rebuild is required. Existing APNs/FCM review actions stay unchanged.

Person actions live at the bottom (received LEFT, gave RIGHT in both locales);
they step aside while the search keyboard is open. The WhatsApp ping is a header
button beside ⋯ (10px apart in both languages), and right after a save a one-tap
"send it on WhatsApp?" nudge appears; export, edit and shared-account management
live in the ellipsis bottom sheet. SharedAccountBadge is a blue shared-account
marker, not verified identity.
Phone display uses LRI/PDI, not forced RTL or FSI alone; never persist isolates.

Pending-only cancellation: `tabs.Service.Void` checks status under the same locks
as accept/reject. Accepted AND rejected tallies return `review_final` without any
balance/revision/notification change. The mobile outbox applies the same guard
atomically; stale offline cancellations are refused and repaired from server state.
Cancel tally is inline on expanded own pending rows, never in a long-press sheet.
Do not infer “you” from party membership; compare the recorded author account ID.

Contacts access: `useDeviceContacts` silently loads/refreshes on app resume; only
the explicit button above the Add/find contact list may request permission.
Blocked or limited access routes to Settings and reloads on return. Keep the
`expo-contacts/legacy` import. Run `selftest:contacts-access` for the recovery paths.

### Admin Outreach section (2026-09-29)

Matee decided to grow by WhatsApp-messaging, personally and by hand, both the shopkeepers
who installed Kaata and the people they recorded in their ledgers. The admin dashboard's
**Outreach** section (`apps/web/src/pages/admin/Outreach.tsx`, pure logic in
`outreach-model.ts` + its node test) lists every phone number the server holds:
shopkeepers from `installs.self_phone` and `accounts.phone_e164`, ledger contacts folded
per vault from `events` with `sync.ApplyEvents` (NOT `vault_snapshots`, which lag by up to
1000 events or 24 h; and `admin.snapDoc` in users.go never matched the stored shape), merged
by normalized `+digits` string into `kind = shopkeeper | customer | both`. The ledger fold
also yields per-listing balance and direction (positive = the person owes the shop): a
number that is a supplier anywhere or appears in two or more books is flagged
`is_wholesaler`, the highest-value segment. A listing whose relationship is bound to a
mutual tab carries `linked: true`, because its balance is the LOCAL fold only (the tab's
rows are not folded), so the page labels it "Shared account · local tallies only" rather
than showing a number the app itself would not show. Sent-tracking is manual: `outreach_contacts`
(migration 044; keyed by the phone string, no FK, so history survives account deletion),
an append-only `outreach_touches` timeline, and `outreach_settings` for templates, link
slugs and prefs. Endpoints, all behind `ADMIN_API_KEY`: `GET /v1/admin/outreach`,
`POST /v1/admin/outreach/mark`, `POST /v1/admin/outreach/setting`. Phones travel only in
JSON bodies, never in paths: the request logger prints paths. POSTs, not PUT/PATCH: CORS
allows only GET/POST. Operator accounts, their installs and their vaults are excluded like
the Users page. `converted` = the number appeared as an install after `contacted_at`;
`follow_up_due` = status `sent` for 48 h with no reply. Attribution of a message to an
install is the existing IP match within 60 minutes of tapping `kaata.af/download?s=<slug>`
(per-audience slugs `wa-shop` / `wa-cust`, editable on the page), so it under-counts on
shared networks; the manual sent/replied ticks are the reliable half of the funnel. The
mobile app was deliberately left untouched by this work.

**Batch 2 (2026-09-30), after a tour of the live page:** opening a chat records `opened`
only, never `sent`. A contact that was opened without an outcome is `pending`
(`pending_since` set, server-side) and shows in the "Awaiting outcome" strip until one of
Sent, Not on WhatsApp, Invalid number or Skip for now is recorded through
`POST /v1/admin/outreach/outcome`; that endpoint is single-contact and version-checked
(`expected_version` vs `outreach_contacts.version`, which every write bumps; a mismatch is
409 `stale outcome`), which is what makes "Sent & next" safe against double clicks and
second tabs. The client creates the tab synchronously in the click (`window.open("about:blank")`,
opener nulled) and only navigates it after the outcome saved, so a failed save never
advances. "Skip for now" hides a number from the queue for the rest of the Kabul reporting
day (the session definition; there is no session table). `no_whatsapp` and `invalid` are
statuses that stay out until an explicit Retry. Number plausibility is libphonenumber
(`github.com/nyaruka/phonenumbers`) on the server (`number.valid/possible/type/region`) and
is deliberately separate from WhatsApp availability, which only the operator can observe.
Test data is excluded BY SOURCE through `outreach_exclusions` (vault, account or install,
migration 045, `POST /v1/admin/outreach/exclude`): an excluded book drops only its own
listing, so a number that also appears in a legitimate book stays, and it no longer counts
toward its owner's kaatas or totals. Nothing infers test data from currency or names.
Deferred on purpose: priority scoring, named saved views, session charts.

Rules the review of batch 2 added, all load-bearing for "never message anyone twice":
the handler REQUIRES `expected_version` for every outcome except `opened`; there is no
`<a href>` to wa.me on the page, every chat opens through the record-then-navigate helper
(a middle-click on a link used to open an unrecorded chat), and Copy message records
`opened` too; the row Sent box is one-way (checked once anything was counted) and the
status menu relabels without counting; bulk "Mark sent" records FIRST sends only (New /
Not on WhatsApp / Invalid with `contact_count == 0`) and reports the rest as `skipped`, so
repeating it counts nothing, while every further message goes through the versioned
outcome; a body mixing `status` with `contacted` or `replied` is a 400; any explicit status
other than New ends the wait; Declined and Do not contact refuse `opened` / `sent` /
`no_whatsapp` / `invalid` with 409 `contact stopped` (Skip always works, it is the exit for a
pending row), and a bulk status change skips stopped rows, so a stop is lifted only from
that row's own status menu (`lift_stop: true`). Open next and the Prospects view are first
contact only, decided by the server's `never_messaged`: no counted send, and every chat
ever opened was resolved as nothing sent (skip, retry, not on WhatsApp, invalid), read
from the FULL touch log. That closes the path open → reply → relabel "Interested" →
reset to New, which used to look never-messaged. Contact keys are libphonenumber E.164
when the number is valid, so the trunk-zero spelling "+93 0700…" (common in pre-2026-08
app data) merges with "+93 700…" instead of queueing one person twice; keys therefore
depend on the pinned metadata, and outreach rows stored under a non-canonical key before
this change are not re-keyed.

**Batch 3 (2026-09-30):** excluding an ACCOUNT now also drops every book it OWNS, the
same as `OPERATOR_ACCOUNT_IDS` (books it is merely a member of stay), and the GET carries
`books`, every book whose people feed the list with its owner's name, email and phone, so
test data is excluded from one Books list instead of by first finding a number inside the
book. Message language resolves: the person's `lang` (migration 046, written by mark, no
touch) → the session setting `pref.message_lang` (default Dari) → Auto (the shop's app
language); the old in-memory per-row override is gone, so a reload no longer changes the
language. An OPEN chat keeps the language it was opened in: `sent` records the template
key of the newest `opened` touch (`openedTemplateKey`), because the prefilled text in the
WhatsApp tab is what went out, whatever the settings say by the time Sent is pressed.
`mention_count` counts distinct BOOKS, not listings (one book can hold a number twice), so
"wholesaler" means two or more books or a supplier anywhere. Prospects, Customers and
Wholesalers default to latest ledger activity first (ties: how many books list the
number), because Open next follows the view's order and "Last seen" is empty for
customers; Prospects is mobile numbers only. An exclusion keeps every write control
disabled until the refreshed list has arrived, so a just-excluded number cannot be opened
in the gap.

### First-kaata uploads and pre-sign-in history

The initial signed membership event can target `local:<16 base64url chars>`
before sign-in. Rejecting that target as non-UUID rejects the ENTIRE upload
batch: an invite succeeds but the member sees an empty kaata. Backend migration
043 adds nullable `events.local_target_id`; UUID targets and existing records
are untouched. Only member add/role/remove events with matching payload targets
and verified M2 signatures may use it. Pull, snapshot tails, membership chains,
and snapshot replay must read `COALESCE(local_target_id, target_id::text)`.
Never replace the local target with the signed-in account or drop the genesis.

`actor_account_id` is signed too. Binding resolution must NOT replace NULL on
signed pulled events; doing so invalidates their proof on peers. Unsigned legacy
events still get resolved attribution. If an account binding's cutoff event is
itself unsynced, only that exact event ID from the binding's device at/before the
binding HLC can bootstrap the cutoff; normal account-equality/role checks remain.
Invalidate binding misses after successful pushes so earlier queued rows drain.

Regression: Go `TestPreSignInFirstVaultDrainsAndRestores` uploads 18 people and
70 tallies, preserves signatures/amounts/notes through pull and snapshots, and
delivers the invitee's admission to the owner. `npm run selftest:sync-push` checks
104 queued records survive a 400 and drain unchanged on retry. Push diagnostics
include only allowlisted validation text, never arbitrary response/payload data.
This is backward-compatible with 1.2.0; deploy the backend/migration for the fix
to take effect. Do not tell affected users to clear data or recreate their kaata.
