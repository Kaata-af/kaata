import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../../lib/i18n";
import { hawalaCopy, hawalaMessage, type HawalaRecord } from "../../lib/mobile-domain";
import type { WebEntry, WebLedger } from "../../lib/web-ledger";
import { EntryNote, OpenHawala } from "./EntryNote";
import { exceedsHawalaCredit, reviewHawala } from "./hawala-review";
import { HawalaActions } from "./HawalaActions";
import { HawalaCashRows } from "./HawalaCash";
import { allHawalas, daybookHawalaCash } from "./hawala-journal-model";
import { HawalaDialog, recentCashContacts } from "./HawalaDialog";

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

function render(existing: HawalaRecord | null, origin = row.origin, ledger = book) {
  return renderToStaticMarkup(
    <I18nProvider>
      <HawalaDialog
        existing={existing}
        ledger={ledger}
        rows={[row]}
        initialDirection="sent"
        initialRoute={{ origin, destination: row.destination }}
        canWrite
        onClose={() => {}}
        onSettled={() => {}}
      />
    </I18nProvider>,
  );
}

test("only authorized users can change a hawala, cancelled records retain history with no share actions", () => {
  const owner = render(row);
  assert.match(owner, /Edit hawala/);
  assert.match(owner, /Cancel hawala/);
  const cancelled = { ...row, cancelled: true };
  const html = render(cancelled);
  assert.match(html, /Cancelled/);
  assert.match(html, /History/);
  assert.doesNotMatch(html, /Edit hawala|Cancel hawala|hawala-message|wa\.me|t\.me|Print|Copy/);
  assert.deepEqual(recentCashContacts([cancelled], "سیلاب"), []);
  assert.doesNotMatch(render(row, "", { ...book, role: "clerk" }), /Edit hawala|Cancel hawala/);
  assert.doesNotMatch(
    render(row, "", { ...book, permissions: ["entry.amend", "entry.delete"] }),
    /Edit hawala|Cancel hawala/,
  );
  const editor = render(row, "", { ...book, permissions: ["entry.create", "entry.amend"] });
  assert.match(editor, /Edit hawala/);
  assert.doesNotMatch(editor, /Cancel hawala/);
});

const relationship_id = row.sender.relationship_id!;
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

test("a linked tally offers the journal only when the current book grants access", () => {
  const renderNote = (authorized: boolean) =>
    renderToStaticMarkup(
      <I18nProvider>
        <OpenHawala.Provider value={authorized ? () => {} : undefined}>
          <EntryNote entry={entry} />
        </OpenHawala.Provider>
      </I18nProvider>,
    );
  assert.match(renderNote(true), /Open hawala/);
  assert.doesNotMatch(renderNote(false), /button|Open hawala/);
  assert.match(renderNote(false), /#2107/);
});

test("the Daybook cash report links to the source and never exposes private details or a second posting action", () => {
  const cash = daybookHawalaCash([row], allHawalas, "");
  const html = renderToStaticMarkup(
    <I18nProvider>
      <HawalaCashRows view={cash} limit={10} onOpen={() => {}} />
    </I18nProvider>,
  );
  assert.match(html, /Open hawala #2107/);
  assert.match(html, /28,030 AFN/);
  assert.match(html, /−28,030/);
  assert.doesNotMatch(html, /0700|رحیم|حبیب|Add transaction|Edit transaction|WhatsApp/);
  assert.ok(!html.includes(relationship_id));
});

test("review checks the net movement and resulting balance, and reverses the prior cash date", () => {
  const ledger: WebLedger = {
    ...book,
    entries: [entry],
    people: [
      {
        relationship_id,
        user_id: crypto.randomUUID(),
        name: row.sender.name,
        phone_e164: null,
        default_entry_currency: null,
        archived_at: null,
        read_only: false,
        read_only_reason: null,
      },
    ],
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

function whatsappLinks(html: string) {
  return Array.from(
    html.matchAll(/href="(https:\/\/wa\.me\/[^"]+)"/g),
    (match) => new URL(match[1]),
  );
}

test("the journal goes to the recipient, while the receipt offers distinct chat shortcuts", () => {
  function journal(entry: HawalaRecord) {
    return renderToStaticMarkup(
      <I18nProvider>
        <HawalaActions row={entry} compact />
      </I18nProvider>,
    );
  }
  const paths = (html: string) => whatsappLinks(html).map((url) => url.pathname);
  assert.deepEqual(paths(journal(row)), ["/93700200200"]);
  assert.deepEqual(paths(journal({ ...row, direction: "received" })), ["/93700200200"]);
  assert.deepEqual(paths(render(row)), ["/93700200200", "/93700100100", "/"]);
  const missing = { ...row, recipient: { ...row.recipient, phone: "" } };
  assert.deepEqual(paths(journal(missing)), ["/"]);
  assert.deepEqual(paths(render(missing)), ["/", "/93700100100"]);
  assert.deepEqual(paths(render({ ...missing, sender: { ...row.sender, phone: "123" } })), ["/"]);
  const same = { ...row, sender: { ...row.sender, phone: "+93 700 200 200" } };
  assert.deepEqual(paths(render(same)), ["/93700200200", "/"]);
});

test("addressed WhatsApp links keep both fathers and phone numbers out of the message in all languages", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "window");
  try {
    for (const lang of ["en", "fa", "ps"] as const) {
      Object.defineProperty(globalThis, "window", {
        configurable: true,
        value: { localStorage: { getItem: () => lang } },
      });
      const [detail, share] = render(row).split('class="hawala-message"');
      assert.ok(detail.includes(hawalaCopy[lang].fatherName));
      assert.match(detail, /رحیم/);
      assert.match(detail, /حبیب/);
      assert.match(detail, /0700 100 100/);
      assert.ok(share.includes(hawalaMessage(row)));
      assert.ok(share.includes(hawalaCopy[lang].whatsappTo));
      assert.ok(share.includes(hawalaCopy[lang].chooseChat));
      assert.ok(share.includes(hawalaCopy[lang].whatsappHint));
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
