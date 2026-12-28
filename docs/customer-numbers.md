# Customer numbers

Type `25` to find the customer on paper page 25. The number belongs to one (vault, relationship).
Use existing IDs for every write, link and bill. One person can have different numbers in different books.

Paths use M = apps/mobile/lib, A = apps/mobile/app, C = apps/mobile/components,
S = apps/backend/internal/sync, W = apps/web/src/lib and P = apps/web/src/pages/workspace.

## Signed writes
- Today `person_added` creates a user and relationship. Rename and phone changes target
  the user. `person_note_set` targets the relationship. Each field has its own hybrid
  logical clock (HLC) on mobile (M/event-log.ts:878,1047–1082, M/projection/persons.ts:31,68,101,144,189–205).
  The phone signs, stores and pushes the full payload (M/event-log.ts:123, M/projection/index.ts:170, M/sync/push.ts:436–449).
- Go preserves payloads, ignores extra add fields and folds in clock order, including note clears
  (S/service.go:945–966,1546–1548, S/project.go:161–166,337,665–695, S/person_notes.go:16–25,67–74).
  Web reads projected people, signs each full payload and applies only known fields locally
  (S/web_ledger.go:546–552, W/web-ledger.ts:585–623, W/web-projection.ts:60–94).
- Add optional `customer_number: "25"` to schema 1 `person_added`. Omission makes no
  number write. Read it separately as raw JSON so bad metadata cannot fail the add.
  Preserve the signed payload. Keep the wire version and event types. Allow duplicates.
  If a pulled add lacks `customer_number_verified: true`, only the author keeps the local label until a signed setting corrects it.
- For a later assignment or correction use signed `vault_setting_set`, key
  `customer_number:<relationship_id>`, value `"25"` or `""` for an explicit clear.
  This follows per-customer language settings (S/bill_settings.go:21,100–117,
  M/event-log.ts:1416–1433). Resending a stale name or note just to carry a number
  could overwrite it on older phones (M/events.ts:174–194, S/person_notes.go:20–23).
- Project only verified writes for that vault and relationship. Keep nullable text,
  its own HLC and event ID on the relationship in SQLite and Go, and return them to
  full web readers. Apply the greatest (HLC, event ID), including clears, independent
  of delivery order. Retry missing relationships. Never advance financial activity
  (S/project.go:219–235, M/projection/persons.ts:197–205, S/snapshot.go:733).
- Concurrent changes to one customer follow the same latest-write rule as names.
  In private activity show who set which number or cleared it, without a conflict prompt
  (M/projection/audit-log-local.ts:26,31,138–144, M/audit-text.ts:60–84, S/service.go:1053–1065).

## Installed phones
Line pairs below refer to 3.0.1 `f64e7537` and 3.1.1 `bd641457` first, then 3.2.0 `9c37abbf` and 3.2.1 `fbc0f0c7`.
- All four sign the whole payload (M/event-sig.ts:115), carry it through pull and
  JSON storage (M/projection/ingest-row.ts:203/200,140/134), and read only known
  add fields (M/projection/persons.ts:42/43). Their own adds stay unnumbered.
- Edits compare name, phone and note separately (M/projection/persons.ts:100/101,143/144,198/199).
  All four store new keys silently (M/projection/vault_settings.ts:20–27,59–93). They neither show nor clear numbers.

## Assignment and access
- Default off. One signed `vault_setting_set` key `auto_customer_numbers` (`"true"` or `"false"`)
  controls new adds once received. Existing customers stay blank until assigned by hand.
  Turning it off keeps numbers, manual entry and search (M/projection/vault_settings.ts:41–81).
- Accept 1–6 digits after trimming, convert Persian, Pashto and Arabic-Indic input
  to English digits, strip leading zeros (`۰۲۵` → `25`), reject zero, signs, spaces
  inside and separators. Store and show ASCII digits left to right. Six digits
  stay below public phone discovery (M/digits.ts:1–15, M/bidi.ts:3, M/people-search.ts:58–66).
  Offer to save without an invalid number. Typing overrides auto. Clearing the suggestion skips it.
- At save, query the highest current number as an integer in this vault, including
  removed customers, and add one (start at 1). Cleared and replaced values stop counting.
  Correcting 9999 to 99 lets the next be 100 if 99 is highest. No stored counter or history wait.
  Return one computed maximum to full web clients. Include pending adds locally, serialize
  picks before signing and reuse on retry. At the limit save blank and tell the author
  (M/projection/index.ts:170–176, S/web_ledger.go:541–554, W/web-outbox.ts:1403).
- Two offline adds can both be 25. Keep both unchanged. Warn on a known duplicate or reuse
  of an archived number. Allow either, flag duplicates after sync and show all matches
  with name and phone. Never merge, auto-select or renumber. Archive retains the number.
  Restore brings it back. Count numbered contacts as nonempty so removal is reversible
  (M/db.ts:5608–5616,5673, W/web-operations.ts:535–546, P/Workspace.tsx:896–900).
- Owners, managers, editors and clerks with full visibility and `person.add` may number at creation.
  An owner or manager with `vault.settings` can switch auto, assign later, change or clear.
  Viewers can search and read only. Respect custom restrictions on phone and server
  (M/projection/role-gate.ts:76,99, S/permissions.go:169–193, S/custom_roles.go:108–120).
  Limited helpers cannot read or set numbers. Keep both allowlists (S/visibility.go:95–102, S/web_ledger.go:395–416).

**Later option only.** “Number the customers I already have” could take active blanks oldest
first (created time, then relationship ID), in batches of 100. One signed setting each means
100, 1,000 or 5,000 events and about 61,500, 617,000 or 3,093,000 bytes of upload respectively
(compact JSON, UUIDs, numbers and author sequences from 1, before HTTP overhead, M/sync/push.ts:434–449,509–514).
Allow one online run per book. A second phone joins it. Resume after interruption by retrying
saved event IDs and checking for blanks again under the book lock at each write (S/handler.go:31, S/service.go:237, M/projection/index.ts:174).

## Find and show
- Show in add/edit, customer header, Home/Search and bill picker. In private references use
  phone, then the assigned number, then the old ID suffix (M/customer-reference.ts:3–4).
  All callers are internal display or confirmation. Pass the number to these private views
  (A/index.tsx:1188,3662, A/person/new.tsx:571, C/AllKaataResults.tsx:146, C/PersonRow.tsx:81,
  C/CustomerList.tsx:129, C/BillAddCustomer.tsx:249, C/BillEditor.tsx:624, C/inventory/BillSheet.tsx:214,
  C/RecurringPlanForm.tsx:617, C/TallyCashParty.tsx:79, A/transfer.tsx:402,501,634, M/tally-transfer.ts:71,
  A/entry/new.tsx:1862, C/HawalaSheet.tsx:673,1157,1570, C/BillPicker.tsx:242).
- For a digits-only query normalized as above, rank every exact number first within
  visible filters, even with amount sort. No partial number matches. Then keep today's
  whole number in name, partial name digits and phone tiers. Phones start at three
  digits. Keep the old query for those tiers and the short-query fallback on a miss
  (M/contacts-merge.ts:129–139, M/search.ts:11,168–188, M/customer-list.ts:515–533).
- Home and Search share this path (A/customer-search.tsx:4, A/index.tsx:1157–1168).
  Preserve book labels, access checks and picker ties (M/all-kaata-search.ts:55–65,175–184,
  C/BillPicker.tsx:87, M/customer-picker-search.ts:8–10).
  Apply the same priority in the web list and separate sale picker (P/model.ts:110–124,
  175–178, P/InventoryPOS.tsx:1118–1124). Keep exact amount matches in tally history
  (M/tally-search.ts:59–81, W/web-history.ts:36–58). Customer lists have no amount lookup.

## Privacy and recovery
- Only full members of this book get numbers (S/service.go:1421, S/person_notes_http.go:93–104).
  Tab access alone grants none. Never append this label to names, notes, invites or notifications
  (apps/backend/internal/tabs/service.go:224–241,303–308). Never send the formatted reference
  or whole person to statements, links, slips or WhatsApp. Keep explicit output fields
  (M/hawala-model.ts:608–625, M/share.ts:28–45, W/web-bill.ts:138–145, S/live_link.go:131–137).
- Adding a phone contact follows normal creation. Never copy a customer number to or from contacts
  (A/person/new.tsx:543–547, M/db.ts:5131–5137). Bulk file import remains out of scope (docs/backlog.md:180–205).
  Exclude from PDF and CSV, even with notes (M/export/pdf.ts:873, M/export/csv.ts:516–525,
  P/model.ts:359–379). SQLite backups retain it. Accept older schemas on restore
  (M/personal-backup-db.ts:88–105,676–701,1485).
- Follow customer notes with optional snapshot `customer_number_events` containing signed numbered
  adds, corrections, clears and the switch, folded only for numbering before the tail
  (S/snapshot.go:84,780–792, M/restore.ts:861–877). All four ignore extra fields (M/restore.ts:774,783,266,266
  respectively), so after an old restore use the notes' one-time paged catch-up on upgrade,
  deduplicating by event ID without resetting sync (M/person-note-sync.ts:44–50, M/sync/pull.ts:330).

## Build and test in order
1. **Server.** Test signed adds and settings, malformed extras, permissions, reordered clears, recovery and public responses.
2. **Phone data.** Test migration, all four old clients, upgrade after restore, backup, two offline 25s and zero bulk writes.
3. **Web data.** Test retries, last-write wins, duplicate results, correcting or clearing the maximum, archive and limited access.
4. **Existing screens.** Check English, Dari and Pashto, fallback codes, sort, picker, duplicate warnings and private activity.
   Verify a distinctive number stays out of tab responses, links, messages, printed slips, PDF and CSV.

**Product question.** Should the bulk button follow later? Recommend waiting for demand and shipping manual assignment first.
