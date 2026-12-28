import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import type { AdminProStatus } from "./admin-pro";
import { PaymentFields } from "./AdminPaymentFields";
import { GoldUseLine } from "./AdminProPayments";
import { AdminNavigation } from "./admin-navigation";
import { AdminTokenContext } from "./api";
import Billing from "./Billing";
import {
  goldUseMark,
  goldUseQuery,
  goldUseText as withFixedSpaces,
  parseGoldUse,
  type GoldUse,
  type GoldUseIndex,
} from "./gold-use";

const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;
const use = (n: number, change: Partial<GoldUse>): GoldUse => ({
  account_id: id(n),
  days: 0,
  inventory_days: 0,
  photos: 0,
  voice_notes: 0,
  pdfs: 0,
  ...change,
});
const index = parseGoldUse({
  accounts: [
    use(1, { days: 16, inventory_days: 14, photos: 8, voice_notes: 3 }),
    use(2, { days: 1, photos: 1 }),
  ],
});

// A number stays on one line with its word.
const goldUseText = (use?: GoldUse) => withFixedSpaces(use).replaceAll("\u00a0", " ");

test("the line names what was used and leaves out what wasn't", () => {
  assert.equal(
    goldUseText(index.get(id(1))),
    "a lot · Inventory on 14 days · 8 photos · 3 voice notes",
  );
  assert.equal(goldUseText(index.get(id(2))), "a little · 1 photo");
  assert.equal(goldUseText(index.get(id(3))), "not at all");
  assert.equal(
    goldUseText(use(4, { days: 1, inventory_days: 1, voice_notes: 1, pdfs: 1 })),
    "a little · Inventory on 1 day · 1 voice note · 1 PDF",
  );
  assert.match(goldUseText(use(4, { days: 7, photos: 1200 })), /^a little · 1,200 photos$/);
  assert.match(goldUseText(use(4, { days: 8, photos: 9 })), /^a lot · /);
});

test("the list marks whoever had Gold, and nobody while the numbers are missing", () => {
  assert.equal(goldUseMark({ id: id(1), expires: 0 }, index), "a lot");
  assert.equal(goldUseMark({ id: id(3), expires: 1 }, index), "not at all");
  assert.equal(goldUseMark({ id: id(3), expires: 0 }, index), null);
  assert.equal(goldUseMark({ id: id(3), expires: 1 }, undefined), null);
});

test("an incomplete answer is an error, never somebody who used nothing", () => {
  for (const accounts of [
    undefined,
    [null],
    [use(1, { days: -1 })],
    [{ account_id: id(1), days: 3 }],
  ])
    assert.throws(() => parseGoldUse({ accounts } as never), /Invalid Gold use/);
});

async function draw(node: React.ReactNode, uses: GoldUseIndex | "failed" | undefined) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, retryOnMount: false, staleTime: Infinity } },
  });
  const query = goldUseQuery("test");
  if (uses === "failed")
    await client.prefetchQuery({ ...query, queryFn: () => Promise.reject(new Error("503")) });
  else if (uses) client.setQueryData(query.queryKey, uses);
  client.setQueryData(["admin", "directory", "test"], {
    accounts: [1, 2, 3].map((n) => ({
      account_id: id(n),
      name: "Customer " + n,
      email: "",
      ledger_name: "",
      ledger_phone: "",
      shop_name: "",
      created_at: "2026-10-01T00:00:00Z",
    })),
    anonymous: [],
  } as never);
  client.setQueryData(
    ["admin", "billing-index", "test"],
    new Map([[id(3), { account_id: id(3), paid_expires_at: "2026-12-01T00:00:00Z" }]]),
  );
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <AdminTokenContext.Provider value="test">
        <AdminNavigation.Provider value={{ url: "/billing", guard: { current: null }, open() {} }}>
          {node}
        </AdminNavigation.Provider>
      </AdminTokenContext.Provider>
    </QueryClientProvider>,
  );
  client.clear();
  return html;
}

test("the customer's line says when the numbers are missing", async () => {
  const known = await draw(<GoldUseLine accountID={id(1)} />, index);
  assert.match(known, /Gold use, last 30 days: a lot · Inventory on 14\u00a0days/);
  assert.match(known, /as far as Kaata can count it/);
  assert.match(await draw(<GoldUseLine accountID={id(3)} />, index), /30 days: not at all/);
  const failed = await draw(<GoldUseLine accountID={id(1)} />, "failed");
  assert.match(failed, /30 days: couldn’t be loaded/);
  const waiting = await draw(<GoldUseLine accountID={id(1)} />, undefined);
  assert.match(waiting, /30 days: loading…/);
  for (const html of [failed, waiting]) assert.doesNotMatch(html, /not at all/);
});

test("the billing list shows everybody, with or without the marks", async () => {
  const known = await draw(<Billing />, index);
  assert.deepEqual(known.match(/data-use="[^"]+"/g)?.sort(), [
    'data-use="a little"',
    'data-use="a lot"',
    'data-use="not at all"',
  ]);
  for (const uses of ["failed", undefined] as const) {
    const html = await draw(<Billing />, uses);
    assert.match(html, /Customer 1[\s\S]*Customer 2|Customer 2[\s\S]*Customer 1/);
    assert.doesNotMatch(html, /data-use=/);
    assert.equal(html.includes("Gold use couldn’t be loaded"), uses === "failed");
  }
});

test("Me2U says what revenue counts, and only Me2U does", () => {
  const status = { me2u_available: true, grant_history: [], manual_grant: null } as unknown;
  const note = (method: "me2u" | "cash" | "") =>
    renderToStaticMarkup(
      <PaymentFields
        draft={{ method, reference: "" }}
        status={status as AdminProStatus}
        busy={false}
        error=""
        update={() => {}}
      />,
    ).includes("Revenue counts the plan price, without the extra for the transfer.");
  assert.deepEqual([note("me2u"), note("cash"), note("")], [true, false, false]);
});
