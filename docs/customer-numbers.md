# Customer numbers

Type `25` to find the customer on paper page 25. The number belongs to one (vault, relationship).
Use existing IDs for every write, link and bill. One person can have different numbers in different books.

Paths use M = apps/mobile/lib, A = apps/mobile/app, S = apps/backend/internal/sync,
W = apps/web/src/lib and P = apps/web/src/pages/workspace.

## Signed writes
- Today `person_added` creates a user and relationship. Rename and phone changes target
  the user. `person_note_set` targets the relationship. Each field has its own hybrid
  logical clock (HLC) on mobile (M/event-log.ts:878,1047–1082, M/projection/persons.ts:31,68,101,144,189–205).
  The phone signs the entire payload, saves it with the projection and pushes it
  (M/event-sig.ts:108–121, M/event-log.ts:123, M/projection/index.ts:170, M/sync/push.ts:436–449).
- Go stores and returns the full payload. Its typed JSON decoder ignores unknown add fields.
  It folds in clock order and checks the note clock even on clear
  (S/service.go:945–966,1546–1548, S/project.go:161–166,337,665–695, S/person_notes.go:16–25,67–74).
  Web reads projected people, signs each full payload and applies only known fields locally
  (S/web_ledger.go:546–552, W/web-ledger.ts:585–623, W/web-projection.ts:60–94).
- Add optional `customer_number: "25"` to schema 1 `person_added`. Omission makes no
  number write. Read it separately as raw JSON so bad metadata cannot fail the add.
  Preserve the signed payload. Keep the wire version and event types. Allow duplicates.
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
- Confirm changes and clears with the previous value. Recheck the event ID at save.
  On a remote change or a conflicting offline edit, show the previous and winning
  numbers until acknowledged, including a losing local value. Retain signed history
  (compare W/web-operations.ts:638–648).

## Installed phones

Line pairs below refer to 3.0.1 `f64e7537` and 3.1.1 `bd641457` first, then 3.2.0 `9c37abbf` and 3.2.1 `fbc0f0c7`.

- All four sign the whole payload (M/event-sig.ts:115), carry it through pull and
  JSON storage (M/projection/ingest-row.ts:203/200,140/134), and read only known
  add fields (M/projection/persons.ts:42/43). Their own adds stay unnumbered.
- Edits compare name, phone and note separately (M/projection/persons.ts:100/101,143/144,198/199).
  All four store unfamiliar setting keys by clock without mirroring them
  (M/projection/vault_settings.ts:20–27,59–93). They neither show nor clear numbers.

## Assignment and access
- Default off. One signed `vault_setting_set` key `auto_customer_numbers` (`"true"` or `"false"`)
  controls new adds once received. Existing customers stay blank until assigned by hand.
  No bulk writes or ordering. Turning it off preserves numbers, manual entry and search
  (M/projection/vault_settings.ts:41–81).
- Accept 1–6 digits after trimming, convert Persian, Pashto and Arabic-Indic input
  to English digits, strip leading zeros (`۰۲۵` → `25`), reject zero, signs, spaces
  inside and separators. Store and show ASCII digits left to right. Six digits
  stay below public phone discovery (M/digits.ts:1–15, M/bidi.ts:3, M/people-search.ts:58–66).
  Offer to save without an invalid number. Typing overrides auto. Clearing the suggestion skips it.
- At save, take one above the highest number ever seen in this book, starting at 1.
  Include typed, pending, replaced, cleared and archived values. Return this maximum
  to full web clients and retain it on restore. Serialize local picks before signing and
  reuse on retry. If auto reaches its limit or history is loading, save blank and notify the author
  (M/projection/index.ts:170–176, M/hawala-numbering.ts:114–118, W/web-outbox.ts:1403).
- Two offline adds can both be 25. Keep both unchanged. Warn on a known duplicate or reuse
  of an archived number. Allow either, flag duplicates after sync and show all matches
  with name and phone. Never merge, auto-select or renumber. Archive retains the number.
  Restore brings it back. Count numbered contacts as nonempty so removal is reversible
  (M/db.ts:5608–5616,5673, W/web-operations.ts:535–546, P/Workspace.tsx:896–900).
- Owners, managers, editors and clerks with full visibility and `person.add` may number at creation.
  An owner or manager with `vault.settings` can switch auto, assign later, change or clear.
  Viewers can search and read only. Respect custom restrictions on phone and server
  (M/projection/role-gate.ts:76,99, S/permissions.go:169–193, S/custom_roles.go:108–120).
  Limited helpers cannot read or set numbers. Their permitted adds stay unnumbered.
  Preserve both strict allowlists (S/visibility.go:95–102, S/web_ledger.go:395–416).

## Find and show
- Show in add/edit, the customer header, Home/Search rows and the bill picker on phone
  and web. Use existing settings for auto. Keep phone and fallback reference separate
  (M/customer-reference.ts:3, M/bill-draft.ts:32–38).
- For a digits-only query normalized as above, rank every exact number first within
  visible filters, even with amount sort. No partial number matches. Then keep today's
  whole number in name, partial name digits and phone tiers. Phones start at three
  digits. Keep the old query for those tiers and the short-query fallback on a miss
  (M/contacts-merge.ts:129–139, M/search.ts:11,168–188, M/customer-list.ts:515–533).
- Home and Search share this path (A/customer-search.tsx:4, A/index.tsx:1157–1168).
  Include the field in all-book search with book labels and access checks, and in the
  bill picker keeping ties stable (M/all-kaata-search.ts:55–65,175–184,
  apps/mobile/components/BillPicker.tsx:87, M/customer-picker-search.ts:8–10).
  Apply the same priority in the web list and separate sale picker (P/model.ts:110–124,
  175–178, P/InventoryPOS.tsx:1118–1124). Keep exact amount matches in tally history
  (M/tally-search.ts:59–81, W/web-history.ts:36–58). Customer lists have no amount lookup.

## Privacy and recovery
- Only full members of this book get numbers (S/service.go:1421, S/person_notes_http.go:93–104).
  Tab access alone grants none. Keep numbers out of names, notes, labels, invites and
  notifications. The other phone gets a separate tab response without the private number
  (apps/backend/internal/tabs/service.go:224–241,303–308). Keep explicit field lists
  for WhatsApp, frozen and live links (M/share.ts:28–45, W/web-bill.ts:138–145,
  S/live_link.go:131–137). Never serialize the whole person into a public response.
- Adding a phone contact follows normal creation. Never copy a customer number to or from contacts
  (A/person/new.tsx:543–547, M/db.ts:5131–5137). Bulk file import remains out of scope (docs/backlog.md:180–205).
  Exclude from PDF and CSV, even with notes (M/export/pdf.ts:873, M/export/csv.ts:516–525,
  P/model.ts:359–379). SQLite backups retain it. Accept older schemas on restore
  (M/personal-backup-db.ts:88–105,676–701,1485).
- Snapshots omit arbitrary settings. After snapshot or upgrade, rebuild from applied local
  events and page signed numbered adds and settings independently of the main cursor.
  Fold only number data, including clears, maximum and switch. Never recreate people. Deduplicate
  by event ID across the tail (S/snapshot.go:72–84, M/restore.ts:613–643, M/person-note-sync.ts:44–50).

## Build and test in order

1. **Server.** Test signed adds and settings, malformed extras, permissions, reordered clears, recovery and public responses.
2. **Phone data.** Test migration, all four old clients, upgrade after restore, backup, two offline 25s and zero bulk writes.
3. **Web data.** Test signed retry, stale edits, duplicate results, archived maximum, limited access and unchanged bills.
4. **Existing screens.** Check English, Dari and Pashto, RTL paste, amount sort, bill picker, warnings and shared output.

## Product decisions

- Should existing books start numbering automatically? Recommend opt-in for new adds only.
- Should editors correct numbers too? Recommend owner and manager only to reuse signed settings unchanged.
