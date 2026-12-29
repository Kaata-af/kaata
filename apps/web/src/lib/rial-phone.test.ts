// Optional synthetic HTTP capture from TestRialBookPostgres + TestRialLongHistory.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { balanceMap } from "./web-balances";
import { webCashbookView } from "./web-cashbook";
import { inventoryView, type InventoryRecord } from "./mobile-domain";
import { inventoryValues } from "../../../mobile/lib/inventory-report";

const directory = process.env.KAATA_RIAL_FIXTURES;
// Bun ignores the skip option of node:test, so choose the function instead.
(directory ? test : test.skip)("web and phone agree across conversion, undo and later reverse", () => {
  for (const stage of [
    "initial",
    "switched",
    "undo",
    "again",
    "reverse",
    "long-initial",
    "long-switched",
  ]) {
    const fixture = JSON.parse(readFileSync(join(directory!, stage + ".json"), "utf8"));
    const book = fixture.web;
    const unit = book.currency;
    const k = unit === "IRR" ? 10 : 1;
    const feed = (name: string) => fixture["/v1/vaults/" + book.vault_id + "/" + name];
    const balances = balanceMap(book.entries, book.people);
    assert.equal(balances.size, 1);
    assert.deepEqual(
      [...balances.get(book.people[0].relationship_id)!],
      [[unit, BigInt(1250 * k + (stage === "reverse" ? 1000 : 0))]],
    );
    const { transactions } = feed("transactions");
    const { records } = feed("cashbook");
    const hawalas = feed("hawalas").records;
    const { day } = webCashbookView({
      currency: unit,
      date: "2026-11-01",
      enabled: [unit],
      caps: { create: true, amend: true, delete: true },
      records,
      transactions,
      hawalas,
      snapshot: { sources: [], sourcesIncomplete: false, supportsExchanges: false },
    });
    assert.deepEqual(
      [day.opening, day.income, day.sales, day.expected, day.counted, day.difference],
      [BigInt(1200 * k), BigInt(130 * k), BigInt(130 * k), BigInt(1330 * k), 1330 * k, 0n],
    );
    const { products } = inventoryView(
      feed("inventory").records.map((r: InventoryRecord) => ({ ...r, status: "saved" })),
      transactions,
    );
    assert.deepEqual(inventoryValues(products), [
      { currency: unit, valueMinor: 30 * k, incomplete: false },
    ]);
    assert.deepEqual(
      [
        products[0].price_minor,
        products[0].sizes?.[0].price_minor,
        transactions[0].bill.items[0].unit_minor,
        transactions[0].bill.discount_minor,
        transactions[0].bill.paid_minor,
        hawalas[0].amount_minor,
        hawalas[0].commission_minor,
      ],
      [60, 2, 70, 10, 130, 90, 2].map((n) => n * k),
    );
  }
});
