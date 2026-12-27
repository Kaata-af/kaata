import assert from "node:assert/strict";
import { CurrencyPicker, EnabledCurrencies } from "./CurrencySettings";
import { WebProAccess } from "./WebPro";
import { useStockPicker } from "./StockPicker";
import { InventoryBookSeat, InventoryModuleVisible } from "./use-inventory";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../../lib/i18n";
import {
  canClassifyReceipt,
  fineGrams,
  fineMetalWeight,
  getCurrencyNameForLocale,
  isFineMetal,
  isMetal,
  metalCopy,
  metalFinenessChoices,
  metalUnitLabel,
} from "../../lib/mobile-domain";
import { MetalWeight } from "./MetalWeight";

test("gold and silver are free, and adding stock needs an active Gold membership", () => {
  const metals = ["XAU", "XAG", "AUM", "AGM"];
  function Composer() {
    const stock = useStockPicker({
      vaultID: "book",
      source: { kind: "private" },
      direction: "in",
      currency: "USD",
      amount: "",
      setAmount: () => {},
      disabled: false,
    });
    return (
      <>
        <CurrencyPicker codes={["USD", ...metals]} value="USD" onChange={() => {}} />
        <EnabledCurrencies defaultCurrency="USD" value={["USD"]} onChange={() => {}} />
        {stock.picker}
      </>
    );
  }
  const view = (plan: "free" | "loading" | "unavailable" | "active", showInventory = true) =>
    renderToStaticMarkup(
      <I18nProvider>
        <WebProAccess.Provider value={plan}>
          <InventoryModuleVisible.Provider value={showInventory}>
            <Composer />
          </InventoryModuleVisible.Provider>
        </WebProAccess.Provider>
      </I18nProvider>,
    );
  assert.doesNotMatch(view("active", false), /Add products/);
  for (const plan of ["free", "loading", "unavailable", "active"] as const) {
    const html = view(plan);
    assert.equal(html.includes("Add products"), plan === "active");
    assert.equal(html.includes("Loading inventory"), false);
    for (const code of metals) {
      assert.ok(isMetal(code));
      // A stamp and a name, where a currency has its code.
      const label = `<bdi><svg(?:(?!</bdi>).)*</bdi><span>${getCurrencyNameForLocale(code, "en")}<small>`;
      const button = html.match(new RegExp("<button [^>]*>" + label))?.[0];
      const checkbox = html.match(new RegExp('<input type="checkbox"[^>]*>' + label))?.[0];
      for (const control of [button, checkbox]) {
        assert.ok(control, code);
        assert.equal(control.includes("disabled"), false, code);
      }
    }
  }
});

test("stock composer keeps prior lines visible when a Free reader cannot change them", () => {
  function Composer() {
    const stock = useStockPicker({
      vaultID: "book",
      source: {
        kind: "transaction",
        previous: "out",
        original: [{ product_id: "fixture-product", qty_milli: 2000, unit_minor: 500 }],
      },
      direction: "out",
      currency: "USD",
      amount: "10",
      setAmount: () => {},
      disabled: false,
    });
    assert.deepEqual(stock.lines, [
      { product_id: "fixture-product", qty_milli: 2000, unit_minor: 500 },
    ]);
    assert.equal(stock.invalid, false);
    assert.equal(stock.changed, false);
    return stock.picker;
  }
  const html = renderToStaticMarkup(
    <I18nProvider>
      <MemoryRouter>
        <WebProAccess.Provider value="free">
          <InventoryBookSeat.Provider value="manage">
            <Composer />
          </InventoryBookSeat.Provider>
        </WebProAccess.Provider>
      </MemoryRouter>
    </I18nProvider>,
  );
  assert.match(html, /<input[^>]*disabled=""[^>]*value="2"/);
  assert.doesNotMatch(html, /Add products/);
});

test("fine weights keep the exact ledger unit, including localized digits", () => {
  for (const weight of ["250.350", "۲۵۰٫۳۵۰", "٢٥٠٫٣٥٠"]) {
    assert.deepEqual(fineMetalWeight(weight, "۸۷۵"), {
      amount: "219056.25",
      grams: "219.05625",
      rounded: false,
    });
  }
  assert.equal(fineMetalWeight("100", "875")?.amount, "87500");
  assert.equal(fineGrams("131556.25"), "131.55625");
  assert.equal(fineGrams("1"), "0.001");
  assert.equal(fineMetalWeight(".001", "1000")?.amount, "1");
  assert.deepEqual(fineMetalWeight(".001", "925"), {
    amount: "0.93",
    grams: "0.00093",
    rounded: true,
  });
  assert.deepEqual(fineMetalWeight("12.345", "999"), {
    amount: "12332.66",
    grams: "12.33266",
    rounded: true,
  });
});

test("ambiguous inputs, out-of-range amounts and zero are never applied", () => {
  for (const grams of ["", ".", "0", "1,000", "1٬234", "1.2345", "5e1", "-1", "10000000"]) {
    assert.equal(fineMetalWeight(grams, "1000"), null, grams);
  }
  for (const purity of ["", "0", "1001", "+1", "18K", "1.5"]) {
    assert.equal(fineMetalWeight("1", purity), null, purity);
  }
  assert.equal(fineMetalWeight(".001", "1"), null);
  assert.equal(fineGrams("0.001"), null);
  assert.equal(fineMetalWeight("9999999.999", "1000")?.amount, "9999999999");
});

test("fine weights are opt-in, never cash receipts and separate from ounce accounts", () => {
  const render = (code: string) =>
    renderToStaticMarkup(
      <I18nProvider>
        <MetalWeight code={code} amount="1001" disabled={false} onApply={() => {}} />
      </I18nProvider>,
    );
  for (const code of ["USD", "XAU", "XAG"]) {
    assert.equal(isFineMetal(code), false);
    assert.equal(metalUnitLabel(code) === code, code === "USD");
    assert.equal(render(code), "");
  }
  for (const code of ["AUM", "AGM"]) {
    assert.equal(canClassifyReceipt("payment", code, false), false);
    assert.ok(metalFinenessChoices(code).includes("1000"));
    assert.match(render(code), /1\.001 g/);
    assert.ok(render(code).includes(code === "AUM" ? metalCopy.en.gold : metalCopy.en.silver));
  }
});
