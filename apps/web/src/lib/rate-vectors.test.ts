import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { exchangeRates, middleRate, rateBetween } from "../../../mobile/lib/exchange-rates";
import { quotePair } from "../../../mobile/lib/exchange-quote";

// The server works out the rates of a bill (internal/rates/between.go), and the
// app those of a kaata. The same prices must give both the same rate. After a
// change on purpose: UPDATE_VECTORS=1 bun test src/lib/rate-vectors.test.ts
const file = fileURLToPath(new URL("../../../_shared/rate-vectors.json", import.meta.url));

type Price = { buy: string; sell: string; at: number };
type Expected = {
  unit: string;
  count: number;
  other: string;
  price: string;
  source: string;
  at: number;
};
type Vectors = {
  market: Record<string, Price>;
  world: { at: number; per_dollar: Record<string, string> };
  cases: { board: "market" | "world" | "both"; pair: [string, string]; rate: Expected | null }[];
};

function written(price: number, exact?: boolean) {
  const places =
    price >= 1000 ? 0 : price >= 10 ? 2 : Math.max(4, 2 - Math.floor(Math.log10(price)));
  const text = exact ? price.toPrecision(12) : price.toFixed(places);
  return Number(text).toLocaleString("en-US", { useGrouping: false, maximumFractionDigits: 20 });
}

test("the app and the server find the same rate", () => {
  const vectors = JSON.parse(readFileSync(file, "utf8")) as Vectors;
  const cases = vectors.cases.map(({ board, pair }) => {
    const rates = exchangeRates({
      settings: { revision: 1, source: "sarai-shahzada", currency: "AFN", total: true, own: {} },
      can_manage: false,
      market: board === "world" ? null : { checked_at: 1, failed: false, prices: vectors.market },
      world: board === "market" ? null : { checked_at: 1, failed: false, ...vectors.world },
    });
    const { unit, count, other } = quotePair(...pair);
    const found = rateBetween(rates, unit, other);
    const rate: Expected | null = found && {
      unit,
      count,
      other,
      price: written(middleRate(found) * count, found.exact),
      source: !found.at ? "" : found.origin === "world" ? "world" : "sarai-shahzada",
      at: found.at,
    };
    return { board, pair, rate };
  });
  if (process.env.UPDATE_VECTORS)
    writeFileSync(file, JSON.stringify({ ...vectors, cases }, null, 1) + "\n");
  else assert.deepEqual(cases, vectors.cases);
});
