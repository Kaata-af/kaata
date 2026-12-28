import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import type { ReactNode } from "react";
import { AdminTokenContext, AuthError } from "./api";
import { AdminNavigation } from "./admin-navigation";
import BigNetworks from "./BigNetworks";
import { DashboardHighlights } from "./DashboardHighlights";
import Revenue from "./Revenue";
import { networksQuery, revenueQuery } from "./admin-insights";
import { findNetworks, networkReport, networkSummary, type NetworkReport } from "./network-model";
import { revenueModel } from "./revenue-model";

const id = (n: number) => "00000000-0000-4000-8000-" + String(n).padStart(12, "0");
const now = "2026-12-21T09:10:00Z";
const book = {
  vault_id: id(1),
  name: "Shared book",
  owner_id: id(2),
  owner_name: "Sara",
  members: 500,
  joins: 1,
  last_join_at: "2026-12-16T05:50:00Z",
};
const account = {
  account_id: id(2),
  name: "Sara",
  kaatas: 5,
  owned: 2,
  collaborators: 499,
  joins: 0,
  last_join_at: "2026-10-12T01:00:00Z",
  largest_kaatas: [book],
};
const report: NetworkReport = {
  generated_at: now,
  thresholds: { members: 25, joins: 10, days: 7, kaatas: 10, collaborators: 50 },
  kaatas: [
    book,
    { ...book, name: "کارگاه", vault_id: id(3), members: 11, joins: 10, last_join_at: now },
  ],
  accounts: [account],
};
const revenue = {
  generated_at: now,
  days: 30,
  from: "2026-11-22",
  through: "2026-12-21",
  currency: "AFN",
  previous_minor: 100000,
  records: [
    {
      day: "2026-12-21",
      method: "cash",
      plan_id: "web_pro_monthly",
      amount_minor: 120000,
      payments: 6,
    },
  ],
};

test("large and recently growing kaatas are discoverable without a full membership list", () => {
  const result = networkReport(report);
  assert.deepEqual(networkSummary(result), { books: 2, accounts: 1, growing: 1, largest: 500 });
  assert.equal(findNetworks(result.kaatas, "ك", "joins")[0].name, "کارگاه");
  assert.equal(findNetworks(result.kaatas, "sArA", "latest")[0].name, "کارگاه");
  assert.equal(findNetworks(result.kaatas, "", "size")[0].name, "Shared book");
  assert.equal(findNetworks(result.accounts, "shared", "collaborators")[0].name, "Sara");
  assert.equal(findNetworks(result.accounts, id(2), "size").length, 1);
  assert.equal(findNetworks(result.kaatas, "unknown", "size").length, 0);
  assert.equal(report.kaatas[0].vault_id, id(1));
});

test("malformed, duplicate or below-threshold networks cannot appear as a valid watchlist", () => {
  for (const patch of [
    { generated_at: "malformed" },
    { thresholds: { ...report.thresholds, days: 0 } },
    { kaatas: [book, book] },
    { kaatas: [{ ...book, members: 24, joins: 9 }] },
    { kaatas: [{ ...book, joins: 501 }] },
    { kaatas: [{ ...book, owner_id: "bad" }] },
    { accounts: [account, account] },
    { accounts: [{ ...account, owned: 1 }] },
    { accounts: [{ ...account, collaborators: 49 }] },
    { accounts: [{ ...account, largest_kaatas: null }] },
    { accounts: [{ ...account, kaatas: 2.5 }] },
  ])
    assert.throws(() => networkReport({ ...report, ...patch } as NetworkReport), /incomplete/);
});

function render(node: ReactNode, url: string, empty = false) {
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, retry: false } },
  });
  client.setQueryData(
    networksQuery("test").queryKey,
    empty ? { ...report, accounts: [], kaatas: [] } : report,
  );
  client.setQueryData(
    revenueQuery("test", 30).queryKey,
    revenueModel(empty ? { ...revenue, records: [] } : revenue, 30),
  );
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <AdminTokenContext.Provider value="test">
        <AdminNavigation.Provider value={{ url, guard: { current: null }, open() {} }}>
          {node}
        </AdminNavigation.Provider>
      </AdminTokenContext.Provider>
    </QueryClientProvider>,
  );
  client.clear();
  return html;
}

test("dashboard links to both insights with correct customer-free totals", () => {
  const html = render(<DashboardHighlights />, "/overview");
  assert.match(html, /1,200 AFN/);
  assert.match(html, /6 payments/);
  assert.match(html, /2 kaatas · 1 account/);
  assert.match(html, /Largest has 500 members/);
  assert.doesNotMatch(html, /Shared book|Sara/);
  assert.match(render(<DashboardHighlights />, "/overview", true), /No large networks/);
});

test("network tabs and revenue show qualifying data and distinguish empty results", () => {
  const books = render(<BigNetworks />, "/big-networks");
  assert.match(books, /Fast growth/);
  assert.match(books, /25 or more members/);
  assert.match(books, /10 or more new members/);
  const accounts = render(<BigNetworks />, "/big-networks?view=accounts");
  assert.match(accounts, /499 collaborators/);
  assert.doesNotMatch(accounts, /Fast growth/);
  assert.match(render(<BigNetworks />, "/big-networks", true), /No kaatas meet these thresholds/);
  const income = render(<Revenue />, "/revenue");
  assert.match(income, /1,200 AFN/);
  assert.match(income, /200 AFN average/);
  assert.match(income, /20%/);
  assert.match(income, /Cash/);
  assert.match(income, /View chart data/);
  assert.match(render(<Revenue />, "/revenue", true), /No payments in these 30 days/);
});

test("both admin reads respect authorization, the selected period, and failure states", async () => {
  const original = globalThis.fetch;
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity, retry: false } },
  });
  const calls: string[] = [];
  try {
    globalThis.fetch = async (input, init) => {
      assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer test");
      assert.equal(init?.cache, "no-store");
      const url = new URL(String(input));
      calls.push(url.pathname + url.search);
      return Response.json(url.pathname.endsWith("revenue") ? revenue : report);
    };
    await client.fetchQuery(networksQuery("test"));
    await client.fetchQuery(revenueQuery("test", 30));
    assert.deepEqual(calls, ["/v1/admin/big-networks", "/v1/admin/pro/revenue?days=30"]);
    globalThis.fetch = async () => new Response(null, { status: 401 });
    await assert.rejects(client.fetchQuery(networksQuery("bad")), AuthError);
    globalThis.fetch = async () => new Response(null, { status: 404 });
    await assert.rejects(client.fetchQuery(revenueQuery("test", 7)), /404/);
  } finally {
    globalThis.fetch = original;
    client.clear();
  }
});
