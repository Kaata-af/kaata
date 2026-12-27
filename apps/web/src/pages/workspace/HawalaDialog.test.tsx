import assert from "node:assert/strict";
import { test } from "node:test";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ToastProvider } from "../../components/Toast";
import { I18nProvider } from "../../lib/i18n";
import {
  hawalaCopy,
  hawalaDate,
  hawalaMessage,
  hawalaSettings,
  sameHawalaInput,
  usualHawalaNumbering,
  type HawalaNumbering,
  type HawalaSettings,
  type HawalaParty,
  type HawalaRecord,
} from "../../lib/mobile-domain";
import { hawalaDescription } from "../../lib/web-hawala-description";
import { hawalaNoteKey, type HawalaNote } from "../../lib/web-hawala-notes";
import type { WebEntry, WebLedger, WebPerson } from "../../lib/web-ledger";
import { EditNoteButton, EntryNote, HawalaHistoryAccess } from "./EntryNote";
import { exceedsHawalaCredit, reviewHawala } from "./hawala-review";
import { HawalaActions } from "./HawalaActions";
import { HawalaDateField, shamsiDays } from "./HawalaDateField";
import { HawalaSettingsDialog } from "./HawalaSettingsDialog";
import { HawalaCashRows } from "./HawalaCash";
import { allHawalas, daybookHawalaCash, type JournalRow } from "./hawala-journal-model";
import {
  chooseHawalaAccount,
  HawalaDialog,
  HawalaPartyFields,
  recentCashContacts,
} from "./HawalaDialog";
import { HawalaImpacts } from "./HawalaDetails";
import { HawalaNoteAccess, HawalaNoteField, HawalaNoteLanguage } from "./HawalaNotes";
import { hawalaAccountSeed } from "./HawalaAccountDialog";

const row: HawalaRecord = {
  id: crypto.randomUUID(),
  revision: 2,
  direction: "sent",
  number: "2107",
  origin: "کابل",
  destination: "خوست",
  district: "",
  occurred_at_ms: Date.now(),
  currency: "AFN",
  amount_minor: 2803000,
  sender: {
    name: "سیلاب",
    father_name: "رحیم",
    phone: "0700 100 100",
    relationship_id: crypto.randomUUID(),
  },
  recipient: { name: "قمرالله", father_name: "حبیب", phone: "0700 200 200" },
};
const book: WebLedger = {
  vault_id: crypto.randomUUID(),
  name: "Shop",
  role: "owner",
  currency: "AFN",
  legacy_currency: "AFN",
  default_entry_currency: "AFN",
  enabled_currencies: ["AFN"],
  archived_at_ms: null,
  server_seq: 0,
  hlc_last: { pms: 1, l: 0, did: "device" },
  device_registered: true,
  incomplete_people: 0,
  people: [],
  entries: [],
};

const defaults = hawalaSettings({ revision: 0 }, "shamsi");
const safeSettings: HawalaSettings = { ...defaults, format: "text", include_contacts: false };

function render(
  existing: JournalRow | null,
  origin = row.origin,
  ledger = book,
  settings: HawalaSettings | null = safeSettings,
  numbering: Partial<HawalaNumbering> = {},
  onNumbers?: () => void,
  more: Partial<ComponentProps<typeof HawalaDialog>> = {},
) {
  return renderToStaticMarkup(
    <I18nProvider>
      <ToastProvider>
        <HawalaDialog
          settings={settings}
          numbering={{ ...usualHawalaNumbering, ...numbering }}
          onNumbers={onNumbers}
          existing={existing}
          ledger={ledger}
          rows={[row]}
          initialDirection="sent"
          initialRoute={{ origin, destination: row.destination }}
          canWrite
          onClose={() => {}}
          onRefreshAccounts={async () => {}}
          onSettled={() => {}}
          {...more}
        />
      </ToastProvider>
    </I18nProvider>,
  );
}

const switchedOff = (label: string) =>
  new RegExp(`<button[^>]* disabled=""[^>]*>(?:(?!</button>).)*${label}`);

test("an unsent hawala can be changed or removed here, and never corrected in the journal", () => {
  const unsent = {
    id: crypto.randomUUID(),
    state: "waiting",
    deferred: false,
  } as const;
  const show = (more: object = {}, props: object = {}) =>
    render({ ...row, unsent: { ...unsent, ...more } }, "", book, safeSettings, {}, undefined, {
      canWrite: false,
      canRecord: true,
      online: false,
      ...props,
    });
  const waiting = show();
  assert.match(waiting, /Not sent yet/);
  assert.match(waiting, />Edit</);
  assert.match(waiting, /Delete/);
  assert.match(waiting, /Share slip|hawala-message|Print/);
  assert.doesNotMatch(waiting, /Cancel hawala|What was changed/);

  const refused = show({ state: "refused", reason: "transfer_requires_private_accounts" });
  assert.match(refused, /Not accepted/);
  assert.match(refused, /This customer was archived or is now a shared account/);
  assert.match(refused, /Record again/);
  // It never happened, so it has no slip.
  assert.doesNotMatch(refused, /Share slip|Print/);

  // It may be on the server already: only the journal can change that one.
  assert.doesNotMatch(show({ state: "uncertain" }), />Edit<|Record again|Delete/);
  const stopped = show({}, { canRecord: false });
  assert.match(stopped, switchedOff(">Edit<"));
  assert.match(stopped, /Delete/);
  assert.match(show({}, { repeated: true }), /Another hawala has the same number/);
});

test("a hawala of the journal is only corrected with internet", () => {
  const offline = render(row, "", book, safeSettings, {}, undefined, {
    canWrite: false,
    canRecord: true,
    online: false,
  });
  assert.match(offline, switchedOff(">Edit<"));
  assert.match(offline, switchedOff("Cancel hawala"));
  assert.doesNotMatch(render(row), switchedOff(">Edit<"));
});

test("a new hawala is numbered by the kaata's rule", () => {
  const number = (numbering?: Partial<HawalaNumbering>) =>
    /class="hawala-number".*?value="([^"]*)"/.exec(
      render(null, "", book, safeSettings, numbering),
    )![1];
  assert.equal(number(), "2108");
  assert.equal(number({ sent: "KBL-", digits: 5 }), "KBL-02108");
  assert.match(number({ restart: "year", digits: 4 }), /^14\d\d\/0001$/);
  // With separate counts the partner's account decides, once it is chosen.
  assert.equal(number({ count: "partner" }), "2108");
  const hint = /Choose the recipient’s saved account to go on with its numbers/;
  assert.match(render(null, "", book, safeSettings, { count: "partner" }), hint);
  assert.doesNotMatch(render(null), hint);
  // Only somebody who may change the rule gets the way to it.
  assert.doesNotMatch(render(null), /hawala-number-settings/);
  assert.match(
    render(null, "", book, safeSettings, {}, () => {}),
    /aria-label="Hawala numbers"/,
  );
});

test("only authorized users can change a hawala, cancelled records retain history with no share actions", () => {
  const owner = render(row);
  assert.match(owner, />Edit</);
  assert.match(owner, /Cancel hawala/);
  assert.ok(owner.indexOf(">Edit<") < owner.indexOf("Cancel hawala"));
  const cancelled = { ...row, cancelled: true };
  const html = render(cancelled);
  assert.match(html, /Cancelled/);
  assert.match(html, /What was changed/);
  assert.match(html, /Record again/);
  assert.doesNotMatch(html, />Edit<|Cancel hawala|hawala-message|Print|Copy/);
  assert.doesNotMatch(html, anyChat);
  assert.deepEqual(recentCashContacts([cancelled], "سیلاب"), []);
  assert.doesNotMatch(render(row, "", { ...book, role: "clerk" }), />Edit<|Cancel hawala/);
  assert.doesNotMatch(
    render(row, "", { ...book, permissions: ["entry.amend", "entry.delete"] }),
    />Edit<|Cancel hawala/,
  );
  const editor = render(row, "", { ...book, permissions: ["entry.create", "entry.amend"] });
  assert.match(editor, />Edit</);
  assert.doesNotMatch(editor, /Cancel hawala/);
});

const relationship_id = row.sender.relationship_id!;
const senderAccount: WebPerson = {
  relationship_id,
  user_id: crypto.randomUUID(),
  name: row.sender.name,
  phone_e164: "+93700100100",
  default_entry_currency: null,
  archived_at: null,
  read_only: false,
  read_only_reason: null,
};
const recipientAccount: WebPerson = {
  ...senderAccount,
  name: row.recipient.name,
  relationship_id: crypto.randomUUID(),
  user_id: crypto.randomUUID(),
  phone_e164: "+93700200200",
};

test("adding accounts from either party requires both entry and person permissions", () => {
  const html = render(null);
  assert.match(html, /aria-label="New account · Sender"/);
  assert.match(html, /aria-label="New account · Recipient"/);
  assert.doesNotMatch(render(row), /hawala-add-account/);
  for (const restricted of [
    { ...book, permissions: ["entry.create"] },
    { ...book, permissions: ["person.add"] },
    { ...book, archived_at_ms: Date.now() },
  ]) {
    assert.doesNotMatch(render(null, "", restricted), /hawala-add-account/);
  }
});

test("creating a walk-in account keeps private details on the same party and defaults to cash", () => {
  const party = { ...row.recipient, phone: "۰۷۰۰ ۲۰۰ ۲۰۰" };
  const seed = hawalaAccountSeed(party);
  assert.deepEqual(seed, { ...row.recipient, phone: recipientAccount.phone_e164 });
  assert.deepEqual(hawalaAccountSeed(party, " قمرالله "), seed);
  assert.deepEqual(chooseHawalaAccount(party, recipientAccount, seed), {
    ...seed,
    relationship_id: recipientAccount.relationship_id,
    settlement: "cash",
  });
  const withoutPhone = { ...party, phone: "" };
  assert.equal(
    chooseHawalaAccount(withoutPhone, recipientAccount, hawalaAccountSeed(withoutPhone))
      .father_name,
    party.father_name,
  );
  assert.equal(
    chooseHawalaAccount(party, { ...recipientAccount, phone_e164: senderAccount.phone_e164 }, seed)
      .father_name,
    undefined,
  );
  assert.equal(chooseHawalaAccount(party, senderAccount, seed).father_name, undefined);
  assert.equal(chooseHawalaAccount(party, recipientAccount).father_name, undefined);
  assert.deepEqual(hawalaAccountSeed(row.sender), { name: "", phone: "" });
  assert.deepEqual(hawalaAccountSeed(party, "Other"), { name: "Other", phone: "" });
  assert.deepEqual(hawalaAccountSeed(party, "۰۰۹۳۷۰۰۱۰۰۱۰۰"), {
    name: "",
    phone: senderAccount.phone_e164,
  });
  assert.deepEqual(hawalaAccountSeed(row.sender, "سیلاب"), { name: "سیلاب", phone: "" });
});

test("identity and settlement have separate controls with a cash default, including a saved account", () => {
  const fields = (party: HawalaParty, choosing = false) =>
    renderToStaticMarkup(
      <I18nProvider>
        <HawalaPartyFields
          side="sender"
          party={party}
          accounts={[senderAccount, recipientAccount]}
          rows={[row]}
          choosing={choosing}
          setChoosing={() => {}}
          onChange={() => {}}
        />
      </I18nProvider>,
    );
  const walkIn = fields(row.recipient);
  assert.match(walkIn, /aria-pressed="true"[^>]*>Walk-in/);
  assert.match(walkIn, /aria-pressed="true"[^>]*>Cash/);
  assert.match(walkIn, /disabled=""[^>]*>Ledger/);
  assert.ok(walkIn.includes(hawalaCopy.en.chooseAccountFirst));
  const picker = fields(row.recipient, true);
  assert.match(picker, /Choose a private account/);
  assert.doesNotMatch(picker, /hawala-settlement|حبیب/);
  const selected = chooseHawalaAccount(row.recipient, senderAccount);
  assert.deepEqual(selected, {
    name: senderAccount.name,
    phone: senderAccount.phone_e164,
    relationship_id,
    settlement: "cash",
  });
  const saved = fields(selected);
  assert.match(saved, /aria-pressed="true"[^>]*>Saved account/);
  assert.match(saved, /aria-pressed="true"[^>]*>Cash/);
  assert.doesNotMatch(saved, /disabled=""[^>]*>Ledger/);
  assert.ok(saved.includes(hawalaCopy.en.cashHint));
  assert.match(fields(row.sender), /aria-pressed="true"[^>]*>Ledger/);
  const cash = { ...row.sender, settlement: "cash" as const };
  const ledger = { ...cash, settlement: "ledger" as const };
  for (const party of [cash, ledger]) {
    const markup = fields(party);
    assert.match(markup, /سیلاب/);
    assert.match(markup, /value="رحیم"/);
    assert.match(markup, /value="0700 100 100"/);
    assert.ok(
      markup.includes(
        party.settlement === "cash" ? hawalaCopy.en.cashHint : hawalaCopy.en.ledgerHint,
      ),
    );
    assert.deepEqual(chooseHawalaAccount(party, senderAccount), party);
  }
  assert.deepEqual(chooseHawalaAccount(ledger, null), {
    name: ledger.name,
    phone: ledger.phone,
    father_name: ledger.father_name,
    settlement: "cash",
  });
  assert.equal(sameHawalaInput(row, { ...row, sender: ledger }), true);
  assert.equal(sameHawalaInput(row, { ...row, sender: cash }), false);
});

test("review and saved detail distinguish the same customer paying cash from posting to the ledger", () => {
  const cash = { ...row, sender: { ...row.sender, settlement: "cash" as const } };
  const linked = { ...book, people: [senderAccount, recipientAccount] };
  const bothCash = { ...cash, recipient: chooseHawalaAccount(row.recipient, recipientAccount) };
  const newCash = reviewHawala(linked, null, bothCash);
  assert.deepEqual(newCash.accounts, []);
  assert.equal(newCash.cash[0].cash_in, row.amount_minor);
  assert.equal(newCash.cash[0].cash_out, row.amount_minor);
  const html = render(bothCash);
  assert.match(html, /Sender · Saved account/);
  assert.match(html, /Recipient · Saved account/);
  assert.match(html, /Cash in/);
  assert.match(html, /Cash out/);
  assert.doesNotMatch(html, /Debit sender account|Credit recipient account/);
  assert.match(render(row), /Debit sender account/);
  const newMixed = {
    ...bothCash,
    recipient: { ...bothCash.recipient, settlement: "ledger" as const },
  };
  assert.match(render(newMixed), /Credit recipient account/);
  const switched = reviewHawala(linked, bothCash, newMixed);
  assert.equal(switched.cash[0].cash_out, -row.amount_minor);
  assert.equal(switched.cash[0].cash_in, 0);
  assert.equal(switched.accounts.length, 1);
  assert.equal(switched.accounts[0].relationship_id, recipientAccount.relationship_id);
  assert.equal(switched.accounts[0].after, -2803000n);
  const impact = renderToStaticMarkup(
    <I18nProvider>
      <HawalaImpacts review={switched} />
    </I18nProvider>,
  );
  assert.match(impact, /Credit/);
  assert.match(impact, /−28,030 AFN/);
  assert.deepEqual(
    reviewHawala(linked, row, cash).accounts.map((d) => d.after - d.before),
    [-2803000n],
  );
  assert.equal(hawalaMessage(newMixed), hawalaMessage(bothCash));
});
const entry: WebEntry = {
  id: crypto.randomUUID(),
  relationship_id,
  hawala_id: row.id,
  type: "debt",
  currency: "AFN",
  amount_afn: "28030",
  note: "حواله #2107",
  created_at: 1,
  updated_at: 1,
  current_event_id: crypto.randomUUID(),
  is_deleted: false,
  read_only: true,
  settled_at: null,
};

const accountRoute = {
  sender: "Ahmad",
  recipient: "Mahmoud",
  sender_account: true,
  recipient_account: true,
};

test("a linked tally shows the route above its original reference only with journal access", () => {
  const renderNote = (authorized: boolean, posting = entry, showJournal = true) =>
    renderToStaticMarkup(
      <I18nProvider>
        <HawalaHistoryAccess.Provider
          value={authorized ? { open: showJournal ? () => {} : undefined } : undefined}
        >
          <EntryNote entry={posting} />
        </HawalaHistoryAccess.Provider>
      </I18nProvider>,
    );
  assert.match(renderNote(true), /Open hawala/);
  assert.doesNotMatch(renderNote(false), /button|Open hawala/);
  assert.match(renderNote(false), /#2107/);
  const described = { ...entry, hawala_description: { ...accountRoute, destination: "Herat" } };
  assert.match(
    renderNote(true, described),
    /<p dir="auto">From Ahmad’s account to Mahmoud’s account · Herat<\/p>.*<button.*#2107.*Open hawala/,
  );
  const hiddenJournal = renderNote(true, described, false);
  assert.match(hiddenJournal, /From Ahmad’s account to Mahmoud’s account · Herat.*#2107/);
  assert.doesNotMatch(hiddenJournal, /Open hawala/);
  for (const html of [
    renderNote(false, described),
    renderNote(true, { ...described, is_deleted: true }),
    renderNote(true, { ...described, hawala_id: null }),
  ]) {
    assert.doesNotMatch(html, /Ahmad|Mahmoud|Herat|button/);
    assert.match(html, /#2107/);
  }
});

test("the note of a hawala can be edited in the account and on the saved hawala, and nothing else can", () => {
  const button = (allowed: boolean, posting = entry) =>
    renderToStaticMarkup(
      <I18nProvider>
        <HawalaNoteAccess.Provider
          value={allowed ? { ledger: book, edit() {}, refresh: async () => {} } : undefined}
        >
          <EditNoteButton entry={posting} />
        </HawalaNoteAccess.Provider>
      </I18nProvider>,
    );
  assert.match(button(true), /aria-label="Edit note · حواله #2107"/);
  assert.equal(button(false), "");
  assert.equal(button(true, { ...entry, hawala_id: null }), "");
  assert.equal(button(true, { ...entry, is_deleted: true }), "");

  const own = { ...entry, note: "حواله #2107 برای نادر شاه" };
  const posted = { ...book, people: [senderAccount], entries: [own], hawala_notes: true };
  const saved = render(row, "", posted);
  assert.match(saved, /Notes in accounts/);
  assert.match(saved, /حواله #2107 برای نادر شاه/);
  assert.match(saved, /aria-label="Edit note · سیلاب"/);
  for (const locked of [
    { ...posted, hawala_notes: undefined },
    { ...posted, role: "clerk" as const },
    { ...posted, permissions: ["entry.create" as const] },
  ]) {
    const html = render(row, "", locked);
    assert.match(html, /حواله #2107 برای نادر شاه/);
    assert.doesNotMatch(html, /Edit note/);
  }
  assert.doesNotMatch(render(row), /Notes in accounts/);
});

const wholeNote = "حواله #2107 · از حساب سیلاب به قمرالله به‌صورت نقدی · خوست";
const wholeDetails = {
  sender: "سیلاب",
  recipient: "قمرالله",
  sender_account: true,
  recipient_account: false,
  destination: "خوست",
};

test("the note field shows the whole note and its three languages at once", () => {
  const field = (note: HawalaNote, number: string | null = "2107") =>
    renderToStaticMarkup(
      <I18nProvider>
        <HawalaNoteField
          label="Note in Ali’s account"
          note={note}
          source={number === null ? null : { number, about: wholeDetails }}
          onChange={() => {}}
        />
      </I18nProvider>,
    );
  const html = field({ language: "fa", follows: "all", words: " برای نادر" });
  assert.ok(html.includes(">" + wholeNote + " برای نادر</textarea>"));
  assert.match(html, /role="group" aria-label="Note language"/);
  assert.match(html, /aria-pressed="true">دری</);
  assert.equal(html.match(/aria-pressed="false">(پښتو|English)</g)?.length, 2);
  // A note without the automatic part belongs to no language, yet any brings it back.
  const own = field({ language: "fa", follows: "nothing", words: "پول نادر" });
  assert.equal(own.match(/aria-pressed="false"/g)?.length, 3);
  // An empty field shows what it saves.
  const empty = field({ language: "fa", follows: "nothing", words: "" });
  assert.ok(empty.includes(`placeholder="${wholeNote}"`));
  assert.match(empty, /dir="rtl"/);
  assert.doesNotMatch(field({ language: "fa", follows: "nothing", words: "x" }, null), /<button/);
});

test("a whole note is shown once, beside its language and the way to the hawala", () => {
  const line = (posting: WebEntry, allowed = true, open = true) =>
    renderToStaticMarkup(
      <I18nProvider>
        <ToastProvider>
          <HawalaHistoryAccess.Provider value={open ? { open() {} } : undefined}>
            <HawalaNoteAccess.Provider
              value={allowed ? { ledger: book, edit() {}, refresh: async () => {} } : undefined}
            >
              <EntryNote entry={posting} />
            </HawalaNoteAccess.Provider>
          </HawalaHistoryAccess.Provider>
        </ToastProvider>
      </I18nProvider>,
    );
  const posting = { ...entry, note: wholeNote, hawala_description: wholeDetails };
  const html = line(posting);
  assert.equal(html.split("سیلاب").length, 2);
  assert.match(html, /<button class="hawala-ref"[^>]*>Open hawala<\/button>/);
  assert.match(html, /aria-label="Note language · دری"/);
  // The shopkeeper's own words keep the private line above them.
  const own = line({
    ...posting,
    note: "پول نادر",
    hawala_description: { ...wholeDetails, number: "2107" },
  });
  assert.match(own, /From سیلاب’s account to قمرالله in cash · خوست<\/p><p dir="auto">پول نادر/);
  assert.match(own, /aria-label="Note language"/);
  assert.doesNotMatch(line(posting, false), /Note language/);
  const guest = line(posting, false, false);
  assert.ok(guest.startsWith(`<p dir="auto">${wholeNote}</p><div popover="manual"`));
  // An entry that isn't part of a hawala has no such choice.
  assert.equal(
    renderToStaticMarkup(
      <I18nProvider>
        <HawalaNoteAccess.Provider value={{ ledger: book, edit() {}, refresh: async () => {} }}>
          <HawalaNoteLanguage entry={{ ...entry, hawala_id: null }} />
        </HawalaNoteAccess.Provider>
      </I18nProvider>,
    ),
    "",
  );
});

test("the review shows the exact note of every account, and a cash side has none", () => {
  const review = reviewHawala({ ...book, people: [senderAccount] }, null, row);
  const impact = (notes?: Record<string, string>) =>
    renderToStaticMarkup(
      <I18nProvider>
        <HawalaImpacts review={review} notes={notes} />
      </I18nProvider>,
    );
  const key = hawalaNoteKey(relationship_id, "AFN");
  assert.match(impact({ [key]: "Hawala #2107 for Nadir" }), /Hawala #2107 for Nadir/);
  assert.doesNotMatch(impact(), /hawala-impact-note/);
  assert.doesNotMatch(render(null, "", { ...book, hawala_notes: true }), /hawala-note-field/);
});

test("hawala descriptions distinguish cash and ledger sides independently of posting direction", () => {
  const localized = { ...accountRoute, sender: "احمد", recipient: "محمود", destination: "هرات" };
  const posting: WebEntry = { ...entry, type: "payment", hawala_description: localized };
  assert.equal(hawalaDescription(posting, "fa"), "از حساب احمد به حساب محمود · هرات");
  assert.equal(hawalaDescription(posting, "ps"), "د احمد له حسابه د محمود حساب ته · هرات");
  const describe = (changes: Partial<typeof accountRoute>) =>
    hawalaDescription({ ...posting, hawala_description: { ...accountRoute, ...changes } }, "en");
  assert.equal(describe({ sender_account: false }), "Cash from Ahmad to Mahmoud’s account");
  assert.equal(describe({ recipient_account: false }), "From Ahmad’s account to Mahmoud in cash");
  assert.equal(
    describe({ sender: "\u061cAhmad\u200e", recipient: "Mahmoud\u200f" }),
    "From Ahmad’s account to Mahmoud’s account",
  );
  assert.equal(describe({ sender: "\u061c" }), null);
  assert.equal(describe({ sender: " " }), null);
  assert.equal(describe({ recipient: "Mahmoud\n#123" }), null);
  assert.equal(hawalaDescription(entry, "en"), null);
});

test("the Daybook cash report links to the source and never exposes private details or a second posting action", () => {
  const cash = daybookHawalaCash([row], allHawalas, "");
  const html = renderToStaticMarkup(
    <I18nProvider>
      <HawalaCashRows view={cash} limit={10} onOpen={() => {}} />
    </I18nProvider>,
  );
  assert.match(html, /Open hawala #2107/);
  assert.match(html, /Sender · <bdi>سیلاب<\/bdi><\/span><svg[^>]*>.*?<\/svg><small[^>]*>Ledger/);
  assert.match(html, /Recipient · <bdi>قمرالله<\/bdi><\/span><small[^>]*>Cash/);
  assert.match(html, /28,030 AFN/);
  assert.match(html, /−28,030/);
  assert.doesNotMatch(html, /0700|رحیم|حبیب|Add transaction|Edit transaction|WhatsApp/);
  assert.ok(!html.includes(relationship_id));
});

test("review checks the net movement and resulting balance, and reverses the prior cash date", () => {
  const ledger: WebLedger = {
    ...book,
    entries: [entry],
    people: [senderAccount],
  };
  const cap = {
    relationship_id,
    currency: "AFN",
    max_collect_minor: 2803100,
    max_pay_minor: 0,
    mode: "warn" as const,
    restrict_editors: false,
    updated_at_ms: 1,
  };
  const increased = reviewHawala(ledger, row, { ...row, amount_minor: 2803100 });
  const separate = reviewHawala(ledger, row, {
    ...row,
    commission_minor: 101,
    commission_payer: "sender",
  });
  assert.equal(separate.accounts[0].after, 2803101n);
  assert.equal(exceedsHawalaCredit(separate, [cap]), true);
  assert.deepEqual(separate.cash, []);
  const deducted = reviewHawala(ledger, row, {
    ...row,
    commission_minor: 101,
    commission_payer: "recipient",
  });
  assert.deepEqual(deducted.accounts, []);
  assert.equal(deducted.cash[0].cash_out, -101);
  assert.equal(increased.accounts[0].after, 2803100n);
  assert.equal(increased.cash[0].cash_out, 100);
  assert.equal(exceedsHawalaCredit(increased, [cap]), false);
  assert.equal(exceedsHawalaCredit(increased, [{ ...cap, max_collect_minor: 2803099 }]), true);
  const cancel = reviewHawala(ledger, row, null);
  assert.equal(cancel.accounts[0].after, 0n);
  assert.equal(cancel.cash[0].cash_out, -2803000);
  assert.equal(exceedsHawalaCredit(cancel, [cap]), false);
  const changedCurrency = reviewHawala(ledger, row, { ...row, currency: "USD" });
  assert.deepEqual(
    changedCurrency.accounts.map((a) => [a.currency, a.after]),
    [
      ["AFN", 0n],
      ["USD", 2803000n],
    ],
  );
  const moved = reviewHawala(ledger, row, {
    ...row,
    occurred_at_ms: row.occurred_at_ms - 2 * 86400000,
  });
  assert.deepEqual(moved.accounts, []);
  assert.deepEqual(
    moved.cash.map((r) => r.cash_out),
    [-2803000, 2803000],
  );
  assert.notEqual(moved.cash[0].date, moved.cash[1].date);
  assert.deepEqual(reviewHawala(ledger, row, { ...row, district: "متون" }), {
    accounts: [],
    cash: [],
  });
});

test("cash lookup uses either party, folds Dari spellings and keeps distinct namesakes without account IDs", () => {
  const namesake = { name: "سیلاب", father_name: "کریم", phone: "0700100100" };
  const older = {
    ...row,
    revision: 1,
    sender: { name: "سيلاب", father_name: "رحيم", phone: "۰۷۰۰۱۰۰۱۰۰" },
    recipient: namesake,
  };
  const rows = [row, older];
  assert.deepEqual(
    recentCashContacts([{ ...row, sender: { ...row.sender, settlement: "ledger" } }], "سیلاب"),
    [{ name: "سیلاب", father_name: "رحیم", phone: "0700 100 100" }],
  );
  assert.deepEqual(recentCashContacts(rows, "  "), []);
  assert.deepEqual(recentCashContacts(rows, "سيل"), [
    { name: "سیلاب", father_name: "رحیم", phone: "0700 100 100" },
    namesake,
  ]);
  assert.deepEqual(recentCashContacts(rows, "قمر"), [row.recipient]);
  assert.deepEqual(recentCashContacts(rows, "missing"), []);
  assert.ok(row.sender.relationship_id);
});

test("new drafts prefill just the chosen route with optional fathers and no previous contacts", () => {
  const html = render(null);
  assert.match(html, /value="کابل"/);
  assert.match(html, /required=""[^>]*value="خوست"/);
  assert.match(html, /aria-label="Swap origin and destination"/);
  assert.ok(html.includes(hawalaCopy.en.whatsappPhone));
  assert.match(html, /aria-describedby="hawala-phone-recipient"/);
  assert.doesNotMatch(html, /aria-describedby="hawala-phone-sender"/);
  assert.match(render(null, ""), /aria-label="Swap origin and destination" disabled=""/);
  assert.equal(
    html.match(/Father’s name<input(?![^>]*required)[^>]*placeholder="Optional"/g)?.length,
    2,
  );
  assert.doesNotMatch(html, /سیلاب|قمرالله|رحیم|حبیب|0700|Recent contacts/);
});

// The links open the app itself. A web address on the way spoils the emoji.
const anyChat = /whatsapp:|whatsapp\.com|wa\.me|t\.me/;
function whatsappLinks(html: string) {
  assert.doesNotMatch(html, /whatsapp\.com|wa\.me/);
  return Array.from(
    html.matchAll(/href="(whatsapp:\/\/send\?[^"]+)"/g),
    (match) => new URL(match[1].replaceAll("&amp;", "&")),
  );
}

test("the journal goes to the recipient, while the receipt offers distinct chat shortcuts", () => {
  function journal(entry: HawalaRecord) {
    return renderToStaticMarkup(
      <I18nProvider>
        <HawalaActions row={entry} compact settings={safeSettings} />
      </I18nProvider>,
    );
  }
  // No number lets the user choose the chat.
  const phones = (html: string) => whatsappLinks(html).map((url) => url.searchParams.get("phone"));
  assert.deepEqual(phones(journal(row)), ["93700200200"]);
  assert.deepEqual(phones(journal({ ...row, direction: "received" })), ["93700200200"]);
  assert.deepEqual(phones(render(row)), ["93700200200", "93700100100", null]);
  const missing = { ...row, recipient: { ...row.recipient, phone: "" } };
  assert.deepEqual(phones(journal(missing)), [null]);
  assert.deepEqual(phones(render(missing)), [null, "93700100100"]);
  assert.deepEqual(phones(render({ ...missing, sender: { ...row.sender, phone: "123" } })), [null]);
  const same = { ...row, sender: { ...row.sender, phone: "+93 700 200 200" } };
  assert.deepEqual(phones(render(same)), ["93700200200", null]);
});

test("opting out of contacts keeps both fathers and phone numbers out of the public message in all languages", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  try {
    for (const lang of ["en", "fa", "ps"] as const) {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: { localStorage: { getItem: () => lang } },
      });
      const [detail, share] = render(row).split('class="hawala-message"');
      assert.ok(detail.includes(hawalaCopy[lang].fatherName));
      assert.ok(detail.includes(hawalaCopy[lang].savedAccount));
      assert.ok(detail.includes(hawalaCopy[lang].walkIn));
      assert.ok(detail.includes(hawalaCopy[lang].ledger));
      assert.ok(detail.includes(hawalaCopy[lang].cashOut));
      assert.match(detail, /رحیم/);
      assert.match(detail, /حبیب/);
      assert.match(detail, /0700 100 100/);
      assert.ok(share.includes(hawalaMessage(row)));
      assert.ok(share.includes(hawalaCopy[lang].whatsappTo));
      assert.ok(share.includes(hawalaCopy[lang].chooseChat));
      assert.ok(share.includes(hawalaCopy[lang].whatsappHint));
      assert.equal(whatsappLinks(share).length, 3);
      for (const link of whatsappLinks(share)) {
        assert.equal(link.searchParams.get("text"), hawalaMessage(row));
      }
      assert.doesNotMatch(decodeURIComponent(share), /رحیم|حبیب|0700/);
      assert.ok(!share.includes(row.sender.relationship_id!));
    }
  } finally {
    if (original) Object.defineProperty(globalThis, "window", original);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("Shamsi dates use real month lengths and match the Miladi business date", () => {
  assert.equal(shamsiDays(1403, 12).length, 30);
  assert.equal(shamsiDays(1404, 12).length, 29);
  assert.equal(shamsiDays(1405, 1)[0], "2026-03-21");
  const html = (calendar: HawalaSettings["calendar"]) =>
    renderToStaticMarkup(
      <I18nProvider>
        <HawalaDateField
          label="Date"
          calendar={calendar}
          value="2026-03-21"
          today="2026-06-30"
          onChange={() => {}}
        />
      </I18nProvider>,
    );
  assert.match(html("miladi"), /type="date"[^>]*value="2026-03-21"/);
  assert.match(html("shamsi"), /selected="">1405<\/option>/);
  assert.equal(html("shamsi").match(/value="1" selected=""/g)?.length, 2);
  const draft = render(null);
  assert.match(draft, /Delivery address<input[^>]*maxLength="240"/i);
  assert.match(draft, /hawala-date-parts/);
  assert.match(render(null, "", book, { ...defaults, calendar: "miladi" }), /type="date"/);
});

test("slips wait for settings, open in image mode by default and honor contact and calendar options in text mode", () => {
  const addressed = { ...row, address: "دوکان ۲۵", calendar: "miladi" as const };
  const waiting = render(addressed, "", book, null);
  assert.doesNotMatch(waiting, /hawala-message|hawala-share-preview|Print|Copy/);
  assert.doesNotMatch(waiting, anyChat);
  const png = render(addressed, "", book, defaults);
  assert.match(png, /hawala-image-preview/);
  assert.match(png, /Ctrl\+V/);
  assert.match(png, /Copy image and open WhatsApp · Recipient[^"]*93700200200/);
  assert.match(png, /Copy image and open WhatsApp · Sender[^"]*93700100100/);
  const noSender = render(
    { ...addressed, sender: { ...addressed.sender, phone: "123" } },
    "",
    book,
    defaults,
  );
  assert.match(noSender, /Copy image and open WhatsApp · Recipient/);
  assert.doesNotMatch(noSender, /Copy image and open WhatsApp · Sender/);
  assert.ok(png.includes(hawalaCopy.en.downloadImage));
  assert.doesNotMatch(png, /hawala-message/);
  assert.doesNotMatch(png, anyChat);
  assert.ok(png.includes(hawalaDate(addressed, "en")));
  assert.match(png, /دوکان ۲۵/);
  const opts: HawalaSettings = { ...defaults, format: "text", company: "My Exchange" };
  const text = render(addressed, "", book, opts);
  const links = whatsappLinks(text);
  assert.equal(links.length, 3);
  for (const link of links) {
    const slip = link.searchParams.get("text")!;
    assert.equal(slip, hawalaMessage(addressed, opts));
    for (const field of [
      opts.company,
      addressed.address,
      "رحیم",
      "حبیب",
      row.sender.phone,
      row.recipient.phone,
      "میلادی",
    ])
      assert.ok(slip.includes(field));
    assert.ok(!slip.includes(relationship_id));
  }
});

test("settings show the optional logo, identity and sample without sharing or printing", () => {
  const html = renderToStaticMarkup(
    <I18nProvider>
      <HawalaSettingsDialog
        vault={book.vault_id}
        initial={{ ...safeSettings, company: "My Exchange" }}
        online
        onClose={() => {}}
        onDenied={() => {}}
        onUpdate={() => {}}
      />
    </I18nProvider>,
  );
  for (const key of [
    "chooseLogo",
    "office",
    "note",
    "phones",
    "company",
    "includeContacts",
    "calendar",
    "format",
  ] as const)
    assert.ok(html.includes(hawalaCopy.en[key]));
  assert.match(html, /image\/png,image\/jpeg/);
  assert.match(html, /hawala-message/);
  assert.match(html, /My Exchange/);
  assert.doesNotMatch(html, /Print|Copy/);
  assert.doesNotMatch(html, anyChat);
});
