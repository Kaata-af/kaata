# Google Play — Data Safety answers (Kaata)

Original audit: app **0.8.6 / versionCode 19**, with shared-account and notification
implementation updates on **2 October 2026**. The audit covered `apps/mobile`
and `apps/backend`. When data flows change, use the code to update this document
and the Play form together.

**Previous form — 11 October 2026, 2.1.1 / versionCode 50.** The table in §2
records the answers saved for review at that time. The separate **3.0.0 /
versionCode 107** checklist records proposed changes for Play Console.

**Collection channels**

1. **Check-in** — `POST /v1/check-in`, every launch, **no opt-out → "required"**.
   Carries install/usage/diagnostics **AND the shopkeeper's own `self_name` /
   `self_phone` / `shop_name`** (migration 028). So own-identity leaves the device
   with **no sign-in required**.
2. **Sign-in + cloud sync** — Google, Apple, or a Kaata email + password account (2.1.1
   build 50, `docs/kaata-accounts.md`), **only if the user signs in → "optional"**.
   Account identity + the **full customer ledger** (names, phones, amounts, notes),
   uploaded server-readable (`/v1/sync/push`, plaintext JSON over TLS — signed, not
   encrypted).
3. **WhatsApp "full ledger" share** — `POST /v1/shared`, **user-initiated, no auth,
   works offline too**. Uploads **one customer's** name + balance + up to 100
   transactions to a public **permanent** link (`kaata.af/v/<token>`). PAPER RULE
   (2026-08-07): a sent bill is the recipient's asset — no TTL, no revocation,
   not erased by account deletion. The snapshot lacks a live account reference but
   contains personal data; it is not anonymous.

4. **Shared account (mutual tab)** — `POST /v1/tabs*`, **user-initiated, requires sign-in
   in the app** (links are invitations, not ongoing browser access). A shared account is one
   running account held by TWO independent parties, so it is **stored server-side in
   plaintext for both of them**: each side's self-chosen **label**, and every tally's
   **amount, date, note, author and accept/reject/void status**. Authenticated parties
   and their authorized kaata members can read and append. Since D18 each party also
   reads the OTHER party's **account phone** (`accounts.phone_e164`, the number set at
   onboarding) on every shared-account payload, including the pre-join preview a
   signed-in holder of the invitation link sees — display/matching only (the join screen
   suggests which contact the invitation came from), never verified identity. It **survives either party's account
   deletion**. Live party/account links are detached; minimal durable author/reviewer
   IDs, recorded names, representative roles, decision times and action semantics
   remain for shared history — as does, since 2.1.0, who cleared a zero balance and
   when (`tab_settlements` actor ID/name/role, migration 051). These are personal
   data, not anonymised statistics.
   **Closing freezes it; it does not delete it.** Account deletion closes a tally if
   a side has no remaining authorized representative and retires invitations; it
   never accepts, rejects, cancels or settles entries. This is a product retention
   design, not a legal conclusion that all such data may be kept indefinitely.

5. **Home banner reporting** (added 15 December 2026). Updated apps automatically
   send impressions, video starts and completions, and successful link openings to
   `POST /v1/sponsor-events`, including in Ninja mode. Reports contain the banner
   ID, event time, event kind, a random event UUID and a separate random viewer
   UUID for this installation. The server stores the viewer hash and removes
   events older than 90 days daily. Reporting has no account link or advertising
   SDK. The destination receives no viewer ID. Review the app interaction and
   identifier disclosures for ad measurement in both stores before release.

6. **Home ad selection** (18 December 2026). Updated apps request ads using
   the signed-in session or a guest installation ID and the app language.
   Kaata uses existing tally counts from check-ins, activity days, installation
   age, Gold status and account-level banner rules to decide which ads to
   return. The selector reads usage summaries and account eligibility. It uses
   the installation ID from check-in, while reporting uses the separate viewer
   ID above.

7. **Inventory and attachments** (3.0.0). Signed-in inventory sync includes
   product details, prices, costs, quantities, stock adjustments and purchase and
   sale records. Users can optionally upload product photos or attach photos,
   voice recordings and PDFs to tallies and sales bills. Kaata keeps these files
   in private storage with metadata linking each file to its uploader and record.
   It checks the viewer's access to that record on download. When a user includes
   attachments in a bill link, anyone with that link can access permanent copies
   of the selected tally photos and voice notes. [Tally attachments](tally-attachments.md),
   [private media storage](media-object-store.md).

So a user who never signs in **still transmits** their own name/phone/shop (check-in),
crash+IP telemetry, and — if they use the share — a customer's ledger. **We collect
data → Yes.** Ledger data goes to **Kaata's own backend (api.kaata.af)**.

**2.0 notification delivery:** when the user grants permission and deployment
enables push, the app sends an Expo push token, installation ID, locale and party
subscription to the backend. Expo/FCM/APNs receive the actor’s party label, tally amount,
currency and outcome, plus tab/entry identifiers, party and revision. They do not receive
notes, balances or invitation credentials. Durable in-app history and per-account read
state are stored server-side; the app caches its first page per account and locale.
Notification tokens are optional for app functionality (notification delivery).
Review the current Play/Apple provider-processing declarations before release;
the old assertion that no messaging provider exists no longer describes 2.0.

---

## Screen 2 — top-level answers (tick through)

- [ ] Collects/shares required data types? → **Yes**
- [ ] All user data encrypted in transit? → **Yes** (TLS to `api.kaata.af`; the only
      cleartext transport is the LAN mesh, which is parked — `MESH_PARKED=true` — and
      doesn't ship)
- [ ] Way to request deletion? → **Yes** — ⚠️ see deletion caveat below
- [ ] Account creation methods → **Username and password**, **OAuth**
- **Account deletion URL:** `https://kaata.af/delete-account`
- **Data deletion request URL:** `https://kaata.af/delete-account`
- **Privacy policy URL:** `https://www.kaata.af/privacy`

### Deletion caveat

- In-app **Delete account** (`DELETE /v1/account`) removes the signed-in account,
  credentials, owned vaults, memberships and bound installation self-profile/crash
  records **after a 30-day recovery window** (backend migration 057,
  `docs/account-deletion-grace-window.md`): the account and its cloud data are
  kept, inaccessible, for 30 days, signing in again within them cancels the
  deletion, and an hourly purge removes everything listed here once the deadline
  passes. The Play form's "data is deleted" answer must state that 30-day delay.
  Shared history belonging to others survives. Installation tombstones
  prevent stale devices from reuploading the deleted profile; a minimal matching
  account/install receipt lets a signed session confirm deletion after a lost reply.
  The phone wipes its local ledger only after the server confirms.
- **Also kept after `DELETE /v1/account`** (none of it anonymous): the retired
  `installs` rows (usage counters, active-day/hour history, registered device key,
  source attribution, deletion receipt); claimed `web_visits` rows with IP/user agent
  (unclaimed ones are purged after 180 days); the self-profile and crash reports of
  installs that were not retired (never bound to the account, or since signed in to
  another account; crash reports are purged after 90 days); events the account wrote
  in kaatas it did not own, with their signed actor UUID; those kaatas' invitation
  history (`vault_audit_log` `invite_issued` keeps `target_email`, `invite_accepted`
  the `install_id`); and the admin outreach log (`outreach_contacts`/`outreach_touches`,
  keyed by phone with no FK, migration 044), which deletion does not touch — for the
  account's own number and for numbers from its ledgers that were messaged. The
  Privacy and Delete-account pages disclose the log and invite removal requests.
  ⚠️ Open decision: whether a request purges it (today only a hand `DELETE`; dropping
  a `do_not_contact` row would let that number be messaged again). Messaging numbers
  taken from synced ledgers is not yet a disclosed purpose (Privacy page, §2 table).
- **Gap:** a never-signed-in user's own `self_name`/`self_phone`/`shop_name` on the
  `installs` row has **no in-app delete**; `/v1/shared` bill links are **permanent and
  unrevocable by design** (paper rule 2026-08-07 — disclosed on the Privacy +
  Delete-account pages); and an open **shared account** is deliberately NOT erased by
  one party's account deletion. Deletion automatically closes an unrepresented
  tally; other authorized participants can still read/export its history. The
  email/web deletion request path (hello@kaata.af / kaata.af/delete-account) must
  handle retained personal records and local-only users too. Disclosure alone is
  not a lawful basis or an exception to platform deletion requirements.
- Before release, confirm applicable retention grounds, periods/review criteria,
  erasure exceptions and store disclosures. No universal legal retention period
  or automatic purge of shared evidence is established by this implementation.

---

## 1. Data types — what to SELECT on the "Data types" screen

### Location — select **neither**

- Approximate location — **No** (no location permission; backend does not resolve IP → region)
- Precise location — **No**

### Personal info

- [ ] Name — **✅ Yes** (own name via **check-in**, + customer/supplier names via sync)
- [ ] Email address — **✅ Yes** (own Google/Apple email, or the address of a Kaata email account)
- [ ] User IDs — **✅ Yes** (account_id, Google/Apple `sub`, the optional Kaata username)
- [ ] Phone number — **✅ Yes** (own phone via **check-in** + account, + customer/supplier phones via sync)
- Address — No · Race/ethnicity — No · Political/religious beliefs — No · Sexual orientation — No · Other info — No

### Financial info

- [ ] Other financial info — **✅ Yes** (the ledger debt/credit **amounts** — Google's
      definition of "Other financial info" literally names _"debts"_. Sent via sync
      **and** via the WhatsApp share.)
- Purchase history — Review synced purchase and sale records in the 3.0.0 checklist.
- User payment info — No (no cards/bank instruments) · Credit score — No

### Contacts — **✅ Yes** (declare defensively)

Nuance from the audit: the device **address book is read on-device only and is NOT
uploaded** (`contacts-sync.ts` uses `expo-contacts/legacy`, no network). Strictly,
"Contacts" as a _type_ isn't transmitted — a contact the user promotes to a customer
becomes ledger Name/Phone (declared under Personal info). A contact chosen as the person
who would pay the owner's debts stays on the phone (docs/debts-after-me.md). The existing defensive
Contacts declaration was retained in the 11 October form as **Optional**, for **App
functionality**. This is the runbook's declaration decision, not evidence that the
address book is uploaded or that a permission alone creates a collected data type.
Google's definitions exclude purely on-device processing. (Verified:
`app.json`, `contacts-sync.ts`, `person/new.tsx`.)

### App activity

- [ ] App interactions — **✅ Yes** (usage counters, banner impressions, video starts and completions, link opens)
- [ ] Other user-generated content — **✅ Yes** (transaction notes, shop/vault name, product details and stock adjustment notes)
- In-app search history — No · Installed apps — No · Other actions — No (folds into App interactions)

### App info and performance

- [ ] Crash logs — **✅ Yes** · Diagnostics — **✅ Yes** (app version, platform, memory figures)
- Other app performance data — No

### Device or other IDs — **✅ Yes**

`install_id` (locally-generated UUID) + device Ed25519 public keys + client **IP**
captured server-side in `crash_reports`/`web_visits` (+ the Expo push token when the
user enables notifications, see the 2.0 note above). Updated native apps also send
an app-domain-separated SHA-256 hash of Android ID or the iPhone vendor ID when
available, used only for a separate device estimate. The original OS identifier,
MAC address, IMEI and advertising ID are not collected. This hash can connect
repeat installations and can be associated with a signed-in account, so it is
pseudonymous rather than anonymous. Hard account purge clears the stored hash;
the existing recovery grace period retains it until then. Backend/web deployment
alone does not add this collection to already installed mobile builds.
The same hash lets the signed-in account see one phone once in its list of
devices after a reinstall.

For that list a signed-in phone also sends its **model** (for example "Pixel 9"),
and a web session keeps the browser's and system's name plus a keyed hash of a
random number the browser made for itself. Account purge clears all of them.
The `install_id` is **pseudonymous, not anonymous**
(matches the Privacy page's "not necessarily anonymous"): it keys the usage counters,
the check-in self-profile and crash reports, and a claimed web visit's IP. Account
deletion retires the `installs` row (self-profile cleared, crash reports deleted) but
keeps it, with its usage history and the deleted account's UUID as a deletion receipt.

### Photos, audio and files — 3.0.0

These selections cover files users upload to Kaata's servers. The earlier
assessment covered the Google profile-picture URL.

- [ ] Photos and videos → **Photos** (products, tallies and sales bills)
- [ ] Audio files → **Voice or sound recordings** (voice notes)
- [ ] Files and docs → **Files and docs** (PDF attachments)

### Select **No** for all of these

Health & fitness · Messages (the WhatsApp reminder is composed by the user and handed to
WhatsApp — the app doesn't read messages) · Videos · Music files · Other audio files ·
Calendar · Web browsing history.

---

## 2. Per-type follow-up answers

### Previous form

For **every** type in the table below, the saved answers were **Collected = Yes · Processed
ephemerally = No · Shared = No**. The off-device records described above are stored;
the retained defensive Contacts declaration is explained separately in §1.
Encrypted in transit: **Yes** (see §3).

**Provider transfers and "sharing":** Google/Apple handle user-initiated sign-in.
Resend receives the recipient's email address and the code or security notice for
delivery. When remote notifications are enabled, Expo/FCM/APNs receive the push
token and notification payload described above, including the actor's party label,
tally amount, currency, outcome and shared-account identifiers. These transfers
must be assessed under [Google's Data safety definitions](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en),
which exclude qualifying service-provider processing on the developer's behalf
and qualifying user-initiated transfers from "sharing". The saved **Shared = No**
answers use those exceptions for delivery providers and the specific user-initiated
transfers described above. Resend's [Data Processing Addendum](https://resend.com/legal/dpa)
describes processing on the customer's behalf and instructions. Reassess these
answers if a provider or use changes.
No data sold; no ad/analytics SDKs.

| Data type                                                      | Purpose(s) saved in Play Console                                                 | Collection is…                                                                   |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| Device or other IDs (`install_id`, IP)                         | App functionality, Analytics, Fraud prevention, security and compliance          | **Required** (automatic)                                                         |
| App activity → App interactions (usage counters)               | Analytics                                                                        | **Required** (automatic)                                                         |
| App info & performance → Diagnostics                           | App functionality, Analytics                                                     | **Required** (automatic)                                                         |
| App info & performance → Crash logs                            | Analytics                                                                        | **Required** (automatic)                                                         |
| Personal info → **Name**                                       | App functionality, Analytics, Account management, Developer communications       | **Required** (own name via check-in — no opt-out)                                |
| Personal info → **Phone number**                               | App functionality, Analytics, Account management, Developer communications       | **Required** (own phone is mandatory in onboarding, then sent on every check-in) |
| Personal info → Email address                                  | App functionality, Account management, Fraud prevention, security and compliance | **Optional** (sign-in only)                                                      |
| Personal info → User IDs (account_id/sub/username)             | App functionality, Account management, Fraud prevention, security and compliance | **Optional** (sign-in only)                                                      |
| Financial info → Other financial info (amounts)                | App functionality                                                                | **Optional** (requires sign-in OR a deliberate share action)                     |
| App activity → Other user-generated content (notes, shop name) | App functionality, Analytics                                                     | **Required** (shop name via automatic check-in; ledger notes remain optional)    |
| Contacts (retained defensive declaration; see §1)              | App functionality                                                                | **Optional**                                                                     |

("Required" = collected automatically, user cannot opt out. "Optional" = the user
controls it by choosing whether to sign in / share.)

The UGC type is **Required** because `shop_name` is sent automatically; transaction
notes leave only through optional sync or sharing. Developer communications for
Name/Phone covers the disclosed feedback outreach. Security purposes cover sign-in,
session protection and the HMAC-keyed address/client/account throttle records.

### 3.0.0 checks before publishing

On 20 December 2026, the public Data safety page did not list the three upload
types or advertising purposes. The app listing did not display the **Contains
ads** label. Check pending drafts separately in Play Console.
[Published Data safety disclosures](https://play.google.com/store/apps/datasafety?id=af.kaata.app&hl=en&gl=US),
[published app listing](https://play.google.com/store/apps/details?id=af.kaata.app&hl=en&gl=US).

- [ ] For **Photos**, **Voice or sound recordings** and **Files and docs**, select
      **Collected**, **Optional**, **App functionality** and **No** for ephemeral
      processing. For **Shared**, verify that Cloudflare R2 processes media on
      Kaata's behalf and that the bill review gives senders a clear choice about
      including photos and voice notes. Check these flows against
      [Google’s sharing exceptions](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en).
- [ ] Check **App functionality** for product details and stock adjustment notes
      under **Other user-generated content** and for prices and costs under
      **Other financial info**. Review synced stock purchases and sales bills
      under **Purchase history**. Google's definition includes user transactions.
      [Google’s data type definitions](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en).
- [ ] Add **Advertising or marketing** for **User IDs** (account selection),
      **Device or other IDs** (installation and separate reporting IDs) and
      **App interactions** (eligibility and banner measurement). Review whether
      account-specific choices also require **Personalization**.
      [Google’s data purposes](https://support.google.com/googleplay/android-developer/answer/10787469?hl=en).
- [ ] Set the separate **Contains ads** declaration to **Yes** under App content →
      Ads for the third-party sponsor banners Kaata serves directly.
      [Google’s ads declaration](https://support.google.com/googleplay/android-developer/answer/9859455?hl=en).

---

## 3. Security & remaining questions

- **All user data encrypted in transit?** → **Yes.** All requests use TLS to
  `https://api.kaata.af`. _(Awareness, not a form field: the ledger is plaintext JSON
  over TLS — signed but not additionally end-to-end encrypted; the server can read it.)_
- **Way to request deletion?** → **Yes** (in-app Delete account + email
  hello@kaata.af + kaata.af/delete-account) — mind the deletion caveat above.
- **Data shared with third parties?** → **No in the saved Play form**, using the
  service-provider and user-initiated-transfer exceptions described in §2. Resend
  processes email delivery; Expo/FCM/APNs process enabled remote notifications.
- **Data collected from children / Families policy?** → No (audience is shopkeepers).
- **Independent security review badge?** → No.

---

## 4. Flags worth knowing

- **Check-in is not anonymous** — it carries the shopkeeper's own name/phone/shop. This
  is why Name/Phone are "Required," not "Optional (sign-in only)."
- **The debt amounts** must be declared as **Financial info › Other financial info**, not
  only as UGC — declaring them only as UGC under-declares their financial nature.
- **Contacts** — the existing defensive declaration is retained as a runbook decision;
  the address book itself isn't uploaded (see §1).
- Crash-report `message` strings are truncated and _intended_ PII-free but not guaranteed
  — covered by declaring Crash logs.

---

## Appendix A — Apple carry-over (for the iOS build later)

**App Privacy labels** — mirror the above, all **Linked to the user**, **Not used for
tracking** (no ad/attribution SDK): Contact Info (Name/Email/Phone) · Financial Info
(debt balances) · User Content (notes) · Identifiers (User ID/Device ID) · Diagnostics ·
Usage Data.

**Export compliance** (`ITSAppUsesNonExemptEncryption`): audit is definitive — **no
proprietary/custom cryptographic _algorithm_**; all standard primitives (Ed25519,
X25519, ChaCha20-Poly1305, HKDF-SHA512, HMAC-SHA256, SHA-2) from `@noble/*` + native
`expo-crypto` (one hand-written SHA-1 for UUIDs = standard algorithm, non-security). So
Apple's "proprietary encryption?" → **No**; qualify for the **standard-cryptography
exemption**. `false` is defensible, but the honest posture is "uses encryption, all
standard/exempt" (we do use ChaCha20 in the parked mesh) — not "no encryption."

---

## Appendix B — Two things that matter more than the form (not launch blockers)

1. **`/v1/shared` is a public, no-auth link** to a named customer's debt record (name +
   balance + up to 100 transactions, **permanent**), fired by any user incl. offline.
   Token is **already fine** — 96-bit `crypto/rand`, not enumerable. The 2026-07-26
   revocation + TTL were **deliberately removed 2026-08-07** (paper rule: a sent bill
   is the recipient's asset, and the immutable bill chain is the customer's
   tamper-evidence). The permanent-retention exposure is a knowing product decision,
   disclosed on the Privacy page — do not re-flag it as an oversight. "Unrevocable"
   is product policy, not capability: the operator can still hand-delete a specific
   row (`DELETE FROM shared_ledger_snapshots WHERE token = …`) for a verified legal
   or data-subject request — the Privacy page deliberately says "we do not", never
   "we cannot".
2. **Positioning vs architecture:** cloud sync payload is server-readable plaintext
   (deliberate — AI-training angle). Legal once disclosed, but **don't market Kaata as
   "private/local"** until `/v1/sync` is E2E-encrypted. The mesh already has the
   ChaCha20-Poly1305 primitives to reuse. Near-term priority.

## Kaata email accounts (2.1.1 build 50)

- **Account creation methods** (App content → Data safety → account creation): saved
  **Username and password** as well as **OAuth** (Google, Apple). The in-app deletion path
  and the web deletion page cover every method.
- **Passwords** are stored only as argon2id hashes (`account_passwords`); Play's form has
  no password data type. The optional username is a User ID (private sign-in handle, never
  shown to other users).
- **Two-step verification** (3.2.0): the authenticator key is stored encrypted and the
  recovery codes as keyed hashes (`account_mfa`, `account_recovery_codes`). Turning it off
  and the account purge delete both. Neither adds a data type to the form.
- **Email delivery provider: Resend** (SMTP, `internal/mail`) receives the user's address
  and the code or security notice to deliver. It processes on Kaata's behalf as a
  service provider and is named in the privacy policy. The saved sharing answers
  apply Play's service-provider exception as described in §2.
- Codes (`email_codes`) are kept at most 7 days; throttle records (`auth_throttle_events`,
  HMAC keys only) and sent-mail rows (`email_outbox`, bodies cleared after sending) at most
  2 days.
