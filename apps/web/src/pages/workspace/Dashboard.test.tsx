import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../../lib/i18n";
import type { WebEntry, WebLedger, WebVault } from "../../lib/web-ledger";
import { Dashboard } from "./Dashboard";
import { dashboardBook, dashboardBooks, dashboardDays, dashboardTotals } from "./dashboard-model";

const today = "2027-01-03";
const date = new Date(today + "T12:00:00").getTime();
const ledger: WebLedger = {
  vault_id: "primary",
  role: "viewer",
  name: "Bakery",
  currency: "AFN",
  legacy_currency: "AFN",
  default_entry_currency: "AFN",
  enabled_currencies: ["AFN", "USD"],
  archived_at_ms: null,
  server_seq: 0,
  hlc_last: { pms: 1, l: 0, did: "device" },
  device_registered: true,
  incomplete_people: 0,
  people: ["one", "two", "old"].map((id) => ({
    relationship_id: id,
    user_id: id,
    name: id,
    read_only: false,
    read_only_reason: null,
    default_entry_currency: null,
    phone_e164: null,
    archived_at: id === "old" ? 1 : null,
  })),
  entries: [],
};
const book: WebVault = { ...ledger, members_count: 1, can_access_transactions: false };
const other = { ...book, vault_id: "secondary", name: "Market" };
const limited = {
  ...book,
  vault_id: "limited",
  visibility: {
    hide_totals: true,
    own_entries_only: false,
    hide_members: false,
  },
};
const vaults = [book, other, limited, { ...book, vault_id: "archived", archived_at_ms: 1 }];

function entry(id: string, amount: string, extra: Partial<WebEntry> = {}): WebEntry {
  return {
    id,
    relationship_id: "one",
    amount_afn: amount,
    currency: "AFN",
    type: "debt",
    note: null,
    created_at: date,
    updated_at: date,
    current_event_id: id,
    is_deleted: false,
    read_only: false,
    settled_at: null,
    ...extra,
  };
}

test("all-Kaata access needs Gold and never expands ledger permissions", () => {
  assert.deepEqual(dashboardBooks(vaults, book.vault_id, false, true), [book]);
  assert.deepEqual(dashboardBooks(vaults, book.vault_id, true, false), [book]);
  assert.deepEqual(dashboardBooks(vaults, book.vault_id, true, true), [book, other]);
  assert.deepEqual(dashboardBooks(vaults, limited.vault_id, false, true), []);
  assert.throws(() => dashboardBook(book, { ...ledger, visibility: limited.visibility }, today));
  assert.throws(() => dashboardBook(book, { ...ledger, role: "manager" }, today));
  assert.throws(() => dashboardBook(other, ledger, today));
  assert.throws(() => dashboardBook(book, { ...ledger, archived_at_ms: 1 }, today));
});

test("combined balances keep exact amounts per currency, and activity excludes cancelled entries and transfers", () => {
  const first = dashboardBook(
    book,
    {
      ...ledger,
      entries: [
        entry("a", "13.01"),
        entry("b", "5.02", { type: "payment" }),
        entry("c", "99", { is_deleted: true }),
        entry("d", "19", { disputed_at: date }),
        entry("e", "1", { transfer_id: "transfer" }),
        entry("f", "1", { transfer_id: "transfer", type: "payment", relationship_id: "two" }),
        entry("g", "31", { relationship_id: "old" }),
        entry("h", "2.01", { currency: "USD" }),
        entry("i", "3.01", { created_at: new Date("2026-12-27T23:59:59").getTime() }),
      ],
    },
    today,
  );
  const second = dashboardBook(
    other,
    { ...ledger, vault_id: other.vault_id, entries: [entry("j", "9.01", { type: "payment" })] },
    today,
  );
  const both = dashboardTotals([first, second], "AFN", today);
  // A transfer changes outstanding balances on both accounts, but is not a new receipt.
  assert.equal(both.collect, 1200n);
  assert.equal(both.pay, 1001n);
  assert.deepEqual(both.days.at(-1), { date: today, gave: 1301n, received: 1403n });
  assert.equal(dashboardDays(today)[0], "2026-12-28");
  assert.equal(dashboardTotals([first, second], "USD", today).collect, 201n);
});

test("cancelling an unused invitation restores private daily activity exactly once", () => {
  const released = {
    ...ledger.people[0],
    read_only: true,
    read_only_reason: "shared_tab" as const,
    shared: {
      tabs: [
        {
          id: "unused",
          role: "a" as const,
          currency: "AFN",
          history_order: "1",
          linked_at_ms: date - 10,
          closed_at_ms: date - 5,
          recording_mode: "review" as const,
          rev: 2,
          unjoined_invitation: true,
        },
      ],
      balances: [
        { currency: "AFN", recorded: "17.04", confirmed: "0", pending: "0", private: "17.04" },
      ],
      pending_for_you: 0,
      private_writable: false, // A full-access viewer can still see these figures.
      unused_invitations_only: true,
    },
  };
  const realHistory = {
    ...released,
    ...ledger.people[1],
    read_only: true,
    read_only_reason: "shared_tab" as const,
    shared: { ...released.shared, unused_invitations_only: false, balances: [] },
  };
  const before = entry("before", "20.10", { created_at: date - 20 });
  const restored = {
    ...ledger,
    people: [released, realHistory, { ...released, relationship_id: "archived", archived_at: 1 }],
    entries: [before], // Even a stale duplicate must not be counted twice.
    shared_private_entries: [
      before,
      entry("after", "3.06", { type: "payment" }),
      entry("disputed", "99", { disputed_at: date }),
      entry("deleted", "99", { is_deleted: true }),
      entry("transfer", "99", { transfer_id: "paired" }),
      entry("archived", "99", { relationship_id: "archived" }),
      entry("shared", "99", { relationship_id: "two" }),
    ],
  };
  const values = dashboardBook(book, restored, today).currencies.get("AFN")!;
  assert.deepEqual(values.days.at(-1), { date: today, gave: 2010n, received: 306n });
  assert.equal(values.collect, 1704n);
  assert.throws(() => dashboardBook(limited, restored, today));
  released.shared.tabs[0].unjoined_invitation = false;
  assert.deepEqual(dashboardBook(book, restored, today).currencies.get("AFN")!.days.at(-1), {
    date: today,
    gave: 0n,
    received: 0n,
  });
});

test("free dashboard shows working single-Kaata charts and only links to Gold for combined reports", () => {
  function render(gold: boolean, enabled = ledger.enabled_currencies) {
    return renderToStaticMarkup(
      <MemoryRouter>
        <I18nProvider>
          <Dashboard
            ledger={{ ...ledger, enabled_currencies: enabled, entries: [entry("a", "123.45")] }}
            vaults={vaults}
            gold={gold}
            online
          />
        </I18nProvider>
      </MemoryRouter>,
    );
  }
  const free = render(false);
  assert.match(free, /123\.45/);
  assert.match(free, /href="\/app\/subscription".*All my Kaatas/);
  assert.match(free, /Private tallies/);
  assert.doesNotMatch(free, /Market|Income &amp; expenses|Daybook/);
  assert.match(free, /aria-label="Currency"/);
  const single = render(false, ["AFN"]);
  assert.match(single.replace(/<[^>]*>/g, ""), /123\.45 AFN/);
  assert.doesNotMatch(single, /aria-label="Currency"/);
  const active = render(true);
  assert.match(active, /All my Kaatas/);
  assert.doesNotMatch(active, /href="\/app\/subscription"/);
});

test("the weekly chart exposes exact daily totals and omits the axis when there is no activity", () => {
  function render(entries: WebEntry[]) {
    return renderToStaticMarkup(
      <MemoryRouter>
        <I18nProvider>
          <Dashboard ledger={{ ...ledger, entries }} vaults={vaults} gold online />
        </I18nProvider>
      </MemoryRouter>,
    );
  }
  const active = render([entry("a", "123.45", { created_at: Date.now() })]);
  assert.match(active, /aria-label="[^"]*I gave 123\.45 AFN · I received 0 AFN"/);
  assert.equal(active.match(/aria-label="[^"]*I gave/g)?.length, 7);
  assert.match(active, /class="dashboard-scale"/);
  const empty = render([]);
  assert.match(empty, /No private tallies in this currency/);
  assert.doesNotMatch(empty, /class="dashboard-scale"/);
});
