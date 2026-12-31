# Debts after me

A private page in the profile: the one person who would pay the owner's debts after
their death, what the owner owes in all their own kaatas, and a few words for that
person. The setup asks once, after the first kaata. The owner sends the list
themselves, in WhatsApp or as a PDF. Kaata never sends it to anybody, and it never
finds out that somebody died.

## On this phone only

The name, the number and the words are one row in `app_meta`:
`debts_after_me:account:<id>`, or `debts_after_me:local` for somebody who never signed
in (`apps/mobile/lib/debts-after-store.ts`, `debts-after-model.ts`).

- **No server gets them.** There is no route, no event and no usage count for them, and
  no log and no crash report may quote them.
- **No backup that Kaata makes carries them** (`lib/personal-backup-db.ts`). A restore
  keeps the rows that are on the phone. The phone's own Google or iCloud backup can
  still copy the whole database.
- **Only the right person sees them.** The account in the database, the session and the
  installation have to agree (`debtsAfterScope`). Otherwise the page asks to sign in.
  The first sign-in takes the row of a guest along, in the same statement as the account.

A new export, backup, sync or diagnostics report has to leave these rows out.

## The list

`lib/debts-after-list.ts` reads the balances again each time. It takes the kaatas that
the owner owns, keeps every currency apart, and stores nothing. When a debt may be
missing (a kaata that is not completely on this phone, an entry that waits, an
unanswered review after a change of currency), the page, the message and the PDF say so.

Before something goes out, everything is read twice (`lib/debts-after-send.ts`). Only a
list that stayed the same goes out, and only to the person whose name was on the button.
WhatsApp shows the first debts of a long list, the PDF shows all of them. Both say that
this is not an official will.

## Known limits

- A role that changes in the moment between the second reading and WhatsApp opening is
  not noticed.
- If the person is changed between preparing a restored backup and the restart, that
  start shows the error page once and restores nothing. The next start is normal.
- When a damaged database is replaced by the copy that the app keeps on the phone, a
  person who was deleted since that copy is back.

Test: `npm run selftest:debts-after-me` in `apps/mobile`.
