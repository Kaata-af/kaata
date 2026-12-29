import assert from "node:assert/strict";
import { test } from "node:test";
import { transferUndoEntryId, transferUndoId } from "../../../../mobile/lib/entry-correction-ids";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { ToastProvider } from "../../components/Toast";
import { I18nProvider } from "../../lib/i18n";
import type { WebLedger, WebPerson } from "../../lib/web-ledger";
import {
  canCreateInWebBook,
  canActInWebBook,
  hideWebTotals,
  limitedWebBook,
  privateWebLedger,
  webBookScope,
} from "../../lib/web-visibility";
import { PersonPane } from "./PersonPane";
import { TransferDialog } from "./TransferDialog";
import { EntryHistory } from "./EntryHistory";
import { WorkspaceModal } from "./WorkspaceModal";
import { NO_FACTS } from "../../lib/mobile-domain";
import type { CurrencyBalance } from "./model";
import { tallyPlaces } from "./tally-entry";
import { tallyWords } from "./tally-words";
import { TallyEditor } from "./TallyEditor";
import { workspaceCopy } from "./copy";
import { WebVaultSettings } from "./WebVaultSettings";
import { CustomerBillLanguages } from "./CustomerBillLanguages";
import { WebProAccess } from "./WebPro";

const person: WebPerson = {
  relationship_id: "customer",
  user_id: "user",
  name: "Private customer",
  phone_e164: null,
  default_entry_currency: null,
  note: "Internal staff note",
  archived_at: null,
  read_only: false,
  read_only_reason: null,
};

const book: WebLedger = {
  vault_id: "book",
  name: "Shop",
  role: "clerk",
  currency: "AFN",
  legacy_currency: "AFN",
  default_entry_currency: "AFN",
  enabled_currencies: ["AFN"],
  archived_at_ms: null,
  server_seq: 0,
  hlc_last: { pms: 1, l: 0, did: "device" },
  device_registered: true,
  incomplete_people: 0,
  people: [person, { ...person, relationship_id: "shared", read_only_reason: "shared_tab" }],
  entries: [
    {
      id: "entry",
      relationship_id: person.relationship_id,
      type: "debt",
      amount_afn: "13",
      currency: "AFN",
      note: "My entry",
      created_at: 100,
      updated_at: 100,
      current_event_id: "created",
      is_deleted: false,
      read_only: true,
      settled_at: null,
    },
  ],
};

/** The tallies of one customer as the page shows them. */
function history(
  ledger: WebLedger,
  {
    balances = [],
    hideTotals = false,
    opened,
  }: { balances?: CurrencyBalance[]; hideTotals?: boolean; opened?: string } = {},
) {
  const [who] = ledger.people;
  return renderToStaticMarkup(
    <I18nProvider>
      <ToastProvider>
        <EntryHistory
          ledger={ledger}
          person={who}
          entries={ledger.entries.filter((row) => row.relationship_id === who.relationship_id)}
          balances={balances}
          places={tallyPlaces({ ledger, person: who, writable: true, books: true })}
          ready
          opened={opened}
          roads={{ person: () => {}, transfer: () => {} }}
          hideTotals={hideTotals}
          onSettled={() => {}}
        />
      </ToastProvider>
    </I18nProvider>,
  );
}

const full = { own_entries_only: false, hide_totals: false, hide_members: false };
const restricted = { ...full, own_entries_only: true, hide_totals: true };

test("scope changes invalidate stale ledgers even if the preset and vault did not change", () => {
  assert.equal(webBookScope(book), webBookScope({ ...book, visibility: full }));
  assert.equal(limitedWebBook({ ...book, visibility: full }), false);
  assert.equal(privateWebLedger(book), book);
  assert.equal(canCreateInWebBook(book, "person.add"), true);
  for (const visibility of [
    restricted,
    { ...full, hide_members: true },
    { ...full, hide_totals: true },
  ]) {
    const changed = { ...book, visibility };
    assert.notEqual(webBookScope(book), webBookScope(changed));
    assert.ok(limitedWebBook(changed));
    assert.equal(canCreateInWebBook(changed, "entry.create"), false);
  }
  assert.equal(hideWebTotals({ ...book, visibility: { ...full, hide_members: true } }), false);
  assert.equal(hideWebTotals({ ...book, visibility: { ...full, own_entries_only: true } }), true);
});

test("the bill editor is scoped to live full-access Kaata settings for owners and managers", () => {
  function render(ledger: WebLedger) {
    return renderToStaticMarkup(
      <I18nProvider>
        <WebVaultSettings
          vault={{ ...ledger, members_count: 2 }}
          ledger={ledger}
          online
          onClose={() => {}}
          onSaveBills={async () => {}}
          onRename={async () => {}}
        />
      </I18nProvider>,
    );
  }
  const configured = {
    ...book,
    can_manage_bill_settings: true,
    can_manage_customer_bill_languages: true,
    people: [{ ...person, bill_language: "fa" as const }],
    bill_language: "ps" as const,
    bill_messages: { ps: "مننه {name}" },
  };
  for (const role of ["manager", "owner"] as const) {
    const ledger = { ...configured, role };
    assert.match(render(ledger), /مننه \{name\}/);
    assert.match(render(ledger), /Language by customer/);
    assert.doesNotMatch(render(ledger), /Private customer/);
    assert.doesNotMatch(
      render({ ...ledger, can_manage_customer_bill_languages: undefined }),
      /Language by customer/,
    );
    assert.doesNotMatch(render({ ...ledger, visibility: restricted }), /Language by customer/);
    assert.doesNotMatch(render({ ...ledger, can_manage_bill_settings: false }), /مننه \{name\}/);
    assert.doesNotMatch(render({ ...ledger, archived_at_ms: 1 }), /مننه \{name\}/);
    assert.doesNotMatch(render({ ...ledger, visibility: restricted }), /مننه \{name\}/);
  }
  for (const role of ["clerk", "viewer", "editor"] as const) {
    assert.doesNotMatch(render({ ...configured, role }), /مننه \{name\}|Language by customer/);
  }
});

test("only an active owner can set income and inventory access within each member’s role", () => {
  function render(ledger: WebLedger) {
    return renderToStaticMarkup(
      <I18nProvider>
        <WebVaultSettings
          vault={{
            ...ledger,
            members_count: 3,
            members: [
              { account_id: "owner", role: "owner", name: "Owner" },
              {
                account_id: "manager",
                role: "manager",
                name: "Manager",
                is_gold: true,
                can_access_transactions: true,
                inventory_access: "legacy",
              },
              {
                account_id: "viewer",
                role: "viewer",
                inventory_access: "view",
                name: "Viewer",
                can_access_transactions: false,
              },
            ],
          }}
          ledger={ledger}
          online
          onClose={() => {}}
          onTransactionAccess={async () => {}}
          onInventoryAccess={async () => {}}
          onRename={async () => {}}
        />
      </I18nProvider>,
    );
  }
  const html = render({ ...book, role: "owner" });
  assert.equal(html.match(/aria-label="Kaata Gold"/g)?.length, 1);
  assert.match(html, /aria-label="Kaata Gold"[^>]*>.*?<bdi[^>]*>Manager<\/bdi>/);
  assert.match(html, /Daybook · Manager" checked=""/);
  assert.match(html, /Daybook · Viewer"\/>/);
  assert.doesNotMatch(html, /Daybook · Owner/);
  const viewer = /aria-label="Inventory access · Viewer"[^>]*>(.*?)<\/select>/.exec(html)?.[1];
  assert.match(viewer ?? "", /value="view" selected="">View only/);
  assert.doesNotMatch(viewer ?? "", /value="use"|value="manage"/);
  const manager = /aria-label="Inventory access · Manager"[^>]*>(.*?)<\/select>/.exec(html)?.[1];
  assert.match(manager ?? "", /value="legacy" disabled="" selected=""/);
  assert.match(manager ?? "", /value="manage"/);
  for (const role of ["manager", "editor", "clerk", "viewer"] as const) {
    assert.doesNotMatch(render({ ...book, role }), /Daybook/);
    assert.doesNotMatch(render({ ...book, role }), /Inventory access ·/);
  }
  assert.doesNotMatch(render({ ...book, role: "owner", archived_at_ms: 100 }), /Daybook/);
});

test("customer languages list existing preferences first and keep large books searchable", () => {
  const people = [
    ...Array.from({ length: 30 }, (_, i) => ({
      ...person,
      user_id: `user-${i}`,
      relationship_id: `row-${i}`,
      name: `Buyer ${i}`,
    })),
    { ...person, name: "Zara", bill_language: "fa" as const },
    { ...person, user_id: "archived", name: "Archived", archived_at: 123 },
  ];
  const html = renderToStaticMarkup(
    <I18nProvider>
      <CustomerBillLanguages
        ledger={{ ...book, people }}
        changes={[]}
        label="Language by customer"
        ask="Ask each time"
        disabled={false}
        onChange={() => {}}
      />
    </I18nProvider>,
  );
  assert.match(html, /Search name or phone/);
  assert.match(html, /Zara.*دری.*Buyer 0.*Kaata default/s);
  assert.doesNotMatch(html, /Archived|Buyer 20/);
  assert.match(html, /1–5.*31/);
});

test("a limited clerk can record entries without balances, exports, or customer tools", () => {
  const ledger = privateWebLedger({
    ...book,
    people: book.people.map((row) => ({ ...row, bill_language: "fa" })),
    can_manage_customer_bill_languages: true,
    bill_language: "ps",
    bill_messages: { ps: "مننه" },
    bill_links_enabled: true,
    can_manage_bill_settings: true,
    permissions: ["entry.create"],
    visibility: restricted,
    entries: [...book.entries, { ...book.entries[0], id: "other", relationship_id: "shared" }],
  });
  assert.equal(canCreateInWebBook(ledger, "entry.create"), true);
  assert.equal(canCreateInWebBook(ledger, "person.add"), false);
  assert.equal(canCreateInWebBook({ ...ledger, role: "viewer" }, "entry.create"), false);
  assert.equal(ledger.people.length, 1);
  assert.equal(ledger.people[0].note, undefined);
  assert.equal(ledger.bill_messages, undefined);
  assert.equal(ledger.bill_language, undefined);
  assert.equal(ledger.bill_links_enabled, false);
  assert.equal(ledger.can_manage_bill_settings, false);
  assert.equal(ledger.can_manage_customer_bill_languages, false);
  assert.equal(ledger.people[0].bill_language, undefined);
  assert.equal(ledger.entries.length, 1);
  const noop = () => {};
  const html = renderToStaticMarkup(
    <I18nProvider>
      <ToastProvider>
      <PersonPane
        ledger={ledger}
        person={ledger.people[0]}
        balances={[{ currency: "AFN", balance: 98765n }]}
        entries={ledger.entries}
        ready
        canRecordShared
        canWrite
        canAmend={false}
        canEditPeople={false}
        canEditNote={false}
        canConfigure={false}
        canStartShared={false}
        sharedRefreshVersion={0}
        onBack={noop}
        opened="entry"
        onNewEntry={noop}
        onTransfer={noop}
        onExport={noop}
        onAssignGroups={noop}
        onPendingChange={noop}
        onNoteSettled={noop}
        onChanged={async () => {}}
        onRemoved={noop}
      />
      </ToastProvider>
    </I18nProvider>,
  );
  assert.match(html, /My entry/);
  // The tally is open, and what is in it stays hidden from this seat too.
  assert.match(html, /tally-panel/);
  assert.match(html, /Record a correction/);
  assert.doesNotMatch(html, />Edit<|>Delete<|Edit or|Remove from list|Hide from my list/);
  assert.match(html, /person-entry-actions/);
  assert.doesNotMatch(
    html,
    /987\.65|person-balances|entry-history-summary|person-details|person-share-actions|balance-check|export|transfer/i,
  );
});

test("the transfer draft offers private accounts and review before recording", () => {
  function render(ledger: WebLedger) {
    return renderToStaticMarkup(
      <MemoryRouter>
        <I18nProvider>
          <WebProAccess.Provider value="free">
            <TransferDialog
              ledger={ledger}
              initialFrom={ledger.people[0]}
              canWrite
              onRefresh={async () => {}}
              onClose={() => {}}
            />
          </WebProAccess.Provider>
        </I18nProvider>
      </MemoryRouter>,
    );
  }
  const unavailable = render(book);
  assert.match(unavailable, /two private customer accounts/);
  assert.doesNotMatch(unavailable, /Review transfer/);
  const people = [...book.people, { ...person, relationship_id: "other", user_id: "other" }];
  const draft = render({ ...book, people });
  assert.match(draft, /Private customer/);
  assert.match(draft, /Swap accounts/);
  assert.match(draft, /No money is sent/);
  assert.match(draft, /Review transfer/);
  assert.doesNotMatch(draft, /Record transfer/);
  assert.match(draft, /Amount <bdi dir="ltr">\(AFN\)<\/bdi>/);
  assert.doesNotMatch(draft, /aria-label="[^"]+ · Currency"/);
  assert.equal(draft.match(/inputMode="decimal"/gi)?.length, 1);

  const metalsBook = {
    ...book,
    people,
    default_entry_currency: "AUM",
    enabled_currencies: ["AUM", "AFN"],
  };
  const free = render(metalsBook);
  assert.match(free, /Amount to the second account <bdi dir="ltr">\(mg gold\)<\/bdi>/);
  assert.equal(free.match(/aria-label="[^"]+ · Currency"/g)?.length, 2);
  const metalOnly = render({ ...metalsBook, enabled_currencies: ["AUM"] });
  assert.doesNotMatch(metalOnly, /Kaata Gold/);
  assert.match(metalOnly, /Amount <bdi dir="ltr">\(mg gold\)<\/bdi>/);
});

test("the balance conversion draft keeps one customer and requires two cash denominations", () => {
  function render(enabled_currencies: string[]) {
    return renderToStaticMarkup(
      <MemoryRouter>
        <I18nProvider>
          <WebProAccess.Provider value="active">
            <TransferDialog
              ledger={{ ...book, enabled_currencies, people: [person] }}
              initialFrom={person}
              conversion
              canWrite
              onRefresh={async () => {}}
              onClose={() => {}}
            />
          </WebProAccess.Provider>
        </I18nProvider>
      </MemoryRouter>,
    );
  }
  const draft = render(["AFN", "USD", "AUM"]);
  assert.match(draft, /Convert balance/);
  assert.match(draft, /Private customer/);
  assert.match(draft, /Original currency · Amount/);
  assert.match(draft, /Replacement currency · Amount/);
  assert.match(draft, /No cash moves/);
  assert.match(draft, /type="submit"[^>]*>Review</);
  assert.doesNotMatch(draft, /Choose destination account|Record conversion|AUM|Swap accounts/);
  assert.equal(draft.match(/inputMode="decimal"/gi)?.length, 2);
  const unavailable = render(["AFN", "AUM"]);
  assert.match(unavailable, /two enabled cash currencies/);
  assert.doesNotMatch(unavailable, /type="submit"|Kaata Gold/);
});

test("a one-currency tally shows its unit in Amount, and editing keeps the currency it has", () => {
  const render = (ledger: WebLedger) =>
    renderToStaticMarkup(
      <I18nProvider>
        <WorkspaceModal
          ledger={ledger}
          modal={{
            kind: "entry",
            person,
            direction: "debt",
          }}
          c={workspaceCopy.en}
          onClose={() => {}}
          onSaved={async () => {}}
        />
      </I18nProvider>,
    );
  const single = render(book);
  assert.match(single, /Amount <bdi dir="ltr">\(AFN\)<\/bdi>/);
  assert.doesNotMatch(single, /Calculate from grams/);
  // Gold and silver are free, and so is working out their weight.
  const metal = render({ ...book, enabled_currencies: ["AUM"], default_entry_currency: "AUM" });
  assert.match(metal, /Calculate from grams/);
  assert.doesNotMatch(single, /workspace-currency-picker/);
  assert.match(
    render({ ...book, enabled_currencies: ["AFN", "USD"] }),
    /workspace-currency-picker/,
  );
  // Its own currency is not in use any more, and it is not turned into another one.
  const old = { ...book.entries[0], read_only: false, currency: "USD" };
  const edit = renderToStaticMarkup(
    <I18nProvider>
      <TallyEditor
        ledger={{ ...book, role: "owner" }}
        person={person}
        entry={old}
        live={old}
        facts={NO_FACTS}
        canMove
        removal={null}
        balanceOf={() => null}
        hideTotals={false}
        words={tallyWords("en", { incoming: "I received", outgoing: "I gave" })}
        onMoving={() => () => {}}
        onSaved={() => {}}
        onUnsure={() => {}}
        onClose={() => {}}
      />
    </I18nProvider>,
  );
  assert.match(edit, /workspace-currency-picker/);
  assert.match(edit, /<summary[^>]*><bdi>USD<\/bdi>/);
  assert.match(edit, /value="13"/);
});

test("full visibility preserves independent server restrictions on private writes", () => {
  const custom: WebLedger = {
    ...book,
    role: "editor",
    permissions: ["entry.delete", "person.edit"],
  };
  assert.equal(limitedWebBook(custom), false);
  assert.equal(canActInWebBook(custom, "entry.delete"), true);
  assert.equal(canActInWebBook(custom, "entry.amend"), false);
  assert.equal(canActInWebBook(custom, "person.edit"), true);
  assert.equal(canActInWebBook(custom, "person.add"), false);
  assert.equal(canActInWebBook(custom, "entry.create"), false);
  assert.equal(canActInWebBook({ ...custom, permissions: undefined }, "entry.amend"), true);
  assert.equal(canActInWebBook({ ...custom, role: "clerk" }, "entry.delete"), false);
  assert.equal(canActInWebBook({ ...custom, permissions: [] }, "person.edit"), false);
  const render = (permissions: WebLedger["permissions"], opened?: string) => {
    const ledger = { ...custom, permissions, entries: [{ ...book.entries[0], read_only: false }] };
    return history(ledger, { opened });
  };
  // The pencil and the bin on the closed row, and the same two with words when it is open.
  const deleting = render(["entry.delete"]);
  assert.match(deleting, /title="Delete"/);
  assert.doesNotMatch(deleting, /title="Edit"/);
  assert.doesNotMatch(deleting, /aria-label="Currency"/);
  assert.match(render(["entry.delete"], "entry"), /<span>Delete<\/span>/);
  assert.doesNotMatch(render(["entry.delete"], "entry"), /<span>Edit<\/span>/);
  const editing = render(["entry.amend"]);
  assert.match(editing, /title="Edit"/);
  assert.doesNotMatch(editing, /title="Delete"/);
  assert.match(render(["entry.amend"], "entry"), /<span>Edit<\/span>/);
  assert.doesNotMatch(render(["entry.amend"], "entry"), /<span>Delete<\/span>/);
  const both = render(undefined);
  assert.match(both, /title="Edit"[\s\S]*title="Delete"/);
});

test("each entry says what was left after it, and only when the account adds up", () => {
  const row = (id: string, type: "debt" | "payment", amount: string, day: number, more = {}) => ({
    ...book.entries[0],
    id,
    type,
    amount_afn: amount,
    created_at: Date.UTC(2026, 0, day),
    settled_at: null,
    ...more,
  });
  const entries = [
    row("first", "debt", "10", 1, { settled_at: 5 }),
    row("paid", "payment", "10", 2, { settled_at: 5 }),
    // Recorded after the account was settled, for a day before that.
    row("late", "debt", "1234.5", 1),
    row("refused", "debt", "99", 4, { disputed_at: 5 }),
    row("back", "payment", "2000", 5),
    row("dollars", "debt", "7", 3, { currency: "USD" }),
  ];
  const left = (balance: bigint, hideTotals = false) => {
    const html = history(
      { ...book, entries },
      {
        hideTotals,
        balances: [
          { currency: "AFN", balance },
          { currency: "USD", balance: 700n },
        ],
      },
    );
    return html
      .split("<li ")
      .slice(1)
      .map((item) =>
        (/entry-history-left">(.*?)<\/span>/.exec(item)?.[1] ?? "-").replace(/<.*?>/g, ""),
      );
  };
  // Newest first: back, refused, dollars, late. The settled ones are folded.
  assert.deepEqual(left(-76_550n), ["You owe 765.50", "-", "They owe 7", "They owe 1,234.50"]);
  assert.deepEqual(left(-76_551n), ["-", "-", "They owe 7", "-"]);
  assert.deepEqual(left(-76_550n, true), ["-", "-", "-", "-"]);
});

test("a transfer undo shows its other customer only when that side is visible", () => {
  const transfer_id = transferUndoId("7b0c0f2e-1d5b-4a35-9c5f-1a2b3c4d5e6f")!;
  const leg = {
    ...book.entries[0],
    id: transferUndoEntryId(transfer_id, "from"),
    read_only: true,
    note: "Transfer out #" + transfer_id.replaceAll("-", "").slice(0, 12).toUpperCase(),
    transfer_id,
    transfer_side: "from" as const,
  };
  const recipient = { ...person, relationship_id: "recipient", user_id: "other", name: "Recipient" };
  const other = {
    ...leg,
    id: transferUndoEntryId(transfer_id, "to"),
    relationship_id: "recipient",
    type: "payment" as const,
    transfer_side: "to" as const,
  };
  const render = (people: WebPerson[]) =>
    history({ ...book, role: "owner", people, entries: [leg, other] }, { opened: leg.id });
  const html = render([person, recipient]);
  assert.match(html, /Transfer · \u2068Recipient\u2069/);
  assert.doesNotMatch(html, /Transfer out #/);
  assert.doesNotMatch(render([person]), /Recipient|Transfer out #/);
});

test("a transfer names the other customer and is undone as a whole, never edited in one half", () => {
  const leg = {
    ...book.entries[0],
    read_only: true,
    note: null,
    transfer_id: "7b0c0f2e-1d5b-4a35-9c5f-1a2b3c4d5e6f",
  };
  const recipient = { ...person, relationship_id: "recipient", user_id: "other", name: "Recipient" };
  const html = history(
    {
      ...book,
      role: "owner",
      people: [person, recipient],
      entries: [
        { ...leg, transfer_side: "from" },
        {
          ...leg,
          id: "other-half",
          relationship_id: "recipient",
          type: "payment",
          transfer_side: "to",
        },
      ],
    },
    { opened: "entry" },
  );
  assert.match(html, /Transfer with \u2068?Recipient/);
  assert.match(html, /To change it, undo it first/);
  assert.match(html, /Open \u2068?Recipient/);
  assert.match(html, /<span>Undo transfer<\/span>/);
  assert.doesNotMatch(html, /title="Edit"|title="Delete"|<span>Edit<|<span>Delete</);
});
