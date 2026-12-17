import assert from "node:assert/strict";
import { CurrencyPicker, EnabledCurrencies } from "./CurrencySettings";
import { WebProAccess } from "./WebPro";
import { useStockPicker } from "./StockPicker";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { I18nProvider } from "../../lib/i18n";
import {
  canClassifyReceipt,
  fineGrams,
  fineMetalWeight,
  isFineMetal,
  isMetal,
  metalCopy,
  metalFinenessChoices,
  metalUnitLabel,
} from "../../lib/mobile-domain";
import { MetalWeight } from "./MetalWeight";

test("both kinds of metal and adding stock are available only during an active Gold membership", () => {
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
  for (const plan of ["free", "loading", "unavailable", "active"] as const) {
    const html = renderToStaticMarkup(
      <I18nProvider>
        <WebProAccess.Provider value={plan}>
          <Composer />
        </WebProAccess.Provider>
      </I18nProvider>,
    );
    assert.equal(html.includes("Add products"), plan === "active");
    assert.equal(html.includes("Loading inventory"), false);
    for (const code of metals) {
      assert.ok(isMetal(code));
      const button = html.match(new RegExp(`<button [^>]*><bdi>${code}</bdi>`))?.[0];
      const checkbox = html.match(
        new RegExp(`<input type="checkbox"[^>]*><bdi>${code}</bdi>`),
      )?.[0];
      for (const control of [button, checkbox]) {
        assert.ok(control, code);
        assert.equal(control.includes("disabled"), plan !== "active", code);
      }
    }
  }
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
    assert.equal(metalUnitLabel(code), code);
    assert.equal(render(code), "");
  }
  for (const code of ["AUM", "AGM"]) {
    assert.equal(canClassifyReceipt("payment", code, false), false);
    assert.ok(metalFinenessChoices(code).includes("1000"));
    assert.match(render(code), /1\.001 g/);
    assert.ok(render(code).includes(code === "AUM" ? metalCopy.en.gold : metalCopy.en.silver));
  }
});
