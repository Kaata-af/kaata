import assert from "node:assert/strict";
import { test } from "node:test";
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
        onEditPerson={noop}
        onNewEntry={noop}
        onTransfer={noop}
        onEditEntry={noop}
        onDeleteEntry={noop}
        onExport={noop}
        onAssignGroups={noop}
        onPendingChange={noop}
        onNoteSettled={noop}
        onChanged={async () => {}}
        onLifecycleChanged={async () => {}}
        onRemoved={noop}
      />
    </I18nProvider>,
  );
  assert.match(html, /My entry/);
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
  assert.match(free, /Amount for destination <bdi dir="ltr">\(Au mg\)<\/bdi>/);
  assert.equal(free.match(/aria-label="[^"]+ · Currency"/g)?.length, 2);
  const metalOnly = render({ ...metalsBook, enabled_currencies: ["AUM"] });
  assert.doesNotMatch(metalOnly, /Kaata Gold/);
  assert.match(metalOnly, /Amount <bdi dir="ltr">\(Au mg\)<\/bdi>/);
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

test("a one-currency tally shows its unit in Amount and preserves historical choices on edit", () => {
  const render = (ledger: WebLedger, currency?: string) =>
    renderToStaticMarkup(
      <I18nProvider>
        <WorkspaceModal
          ledger={ledger}
          modal={{
            kind: "entry",
            person,
            direction: "debt",
            entry: currency ? { ...book.entries[0], currency } : undefined,
          }}
          c={workspaceCopy.en}
          onClose={() => {}}
          onSaved={async () => {}}
        />
      </I18nProvider>,
    );
  const single = render(book);
  assert.match(single, /Amount <bdi dir="ltr">\(AFN\)<\/bdi>/);
  assert.doesNotMatch(single, /workspace-currency-picker/);
  assert.match(
    render({ ...book, enabled_currencies: ["AFN", "USD"] }),
    /workspace-currency-picker/,
  );
  const historical = render(book, "USD");
  assert.match(historical, /workspace-currency-picker/);
  assert.match(historical, /<summary[^>]*><bdi>USD<\/bdi>/);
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
  const render = (canAmend: boolean, canDelete: boolean) =>
    renderToStaticMarkup(
      <I18nProvider>
        <ToastProvider>
          <EntryHistory
            ledger={book}
            entries={[{ ...book.entries[0], read_only: false }]}
            balances={[]}
            canAmend={canAmend}
            canDelete={canDelete}
            hideTotals={false}
            onEdit={() => {}}
            onDelete={() => {}}
          />
        </ToastProvider>
      </I18nProvider>,
    );
  const deleting = render(false, true);
  assert.match(deleting, /title="Delete entry"/);
  assert.doesNotMatch(deleting, /title="Edit entry"/);
  assert.doesNotMatch(deleting, /aria-label="Currency"/);
  const editing = render(true, false);
  assert.match(editing, /title="Edit entry"/);
  assert.doesNotMatch(editing, /title="Delete entry"/);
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
    const html = renderToStaticMarkup(
      <I18nProvider>
        <ToastProvider>
          <EntryHistory
            ledger={book}
            entries={entries}
            balances={[
              { currency: "AFN", balance },
              { currency: "USD", balance: 700n },
            ]}
            canAmend={false}
            hideTotals={hideTotals}
            onEdit={() => {}}
            onDelete={() => {}}
          />
        </ToastProvider>
      </I18nProvider>,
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

test("a transfer reference replaces the controls for independently editing or deleting its leg", () => {
  const html = renderToStaticMarkup(
    <I18nProvider>
      <ToastProvider>
        <EntryHistory
          ledger={book}
          entries={[
            {
              ...book.entries[0],
              read_only: false,
              note: null,
              transfer_id: "abcdef123456",
              transfer_side: "from",
            },
          ]}
          balances={[]}
          canAmend
          hideTotals={false}
          onEdit={() => {}}
          onDelete={() => {}}
          peers={{
            linked: new Map([["abcdef123456", { ...person, name: "Recipient" }]]),
            open: () => {},
          }}
        />
      </ToastProvider>
    </I18nProvider>,
  );
  assert.match(html, /Transfer out #ABCDEF123456/);
  assert.match(html, /Recipient/);
  assert.match(html, /opposite direction/);
  assert.doesNotMatch(html, /entry-history-controls/);
});
