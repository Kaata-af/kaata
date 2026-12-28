import assert from "node:assert/strict";
import { test } from "node:test";
import { isValidElement, type ComponentProps, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { ToastProvider } from "../../components/Toast";
import { I18nProvider } from "../../lib/i18n";
import type { WebLedger } from "../../lib/web-ledger";
import {
  exchangeRates,
  type ExchangeRates,
  type RateSettings as Settings,
} from "../../lib/web-rates";
import { BalanceOverview } from "./BalanceOverview";
import { PersonTotal } from "./CombinedTotal";
import { workspaceCopy } from "./copy";
import { OwnPrices } from "./OwnPrices";
import { RateField } from "./RateField";
import { Rates } from "./Rates";
import { RateSettings } from "./RateSettings";
import { AmountRate } from "./RateSuggestion";
import { ExchangeRatesContext, type ExchangeRatesState } from "./useExchangeRates";

const at = Date.now() - 60_000;
const ledger = {
  vault_id: crypto.randomUUID(),
  name: "Bahar Market",
  enabled_currencies: ["AFN", "USD", "PKR"],
} as WebLedger;
const off: Settings = { revision: 0, source: "off", currency: "", total: false, own: {} };
const on: Settings = { ...off, revision: 1, source: "sarai-shahzada", currency: "AFN" };
const board = (settings: Settings, parts: Partial<ExchangeRates> = {}) =>
  exchangeRates({
    settings,
    can_manage: true,
    market: {
      checked_at: at,
      failed: false,
      prices: {
        "USD/AFN": { buy: "67.55", sell: "67.6", was: "67.65", at },
        "PKR/AFN": { buy: "0.236", sell: "0.236", at },
        "EUR/AFN": { buy: "72.2", sell: "72.4", at },
      },
    },
    world: { checked_at: at, failed: false, at, per_dollar: { TJS: "9.3" } },
    ...parts,
  });

function render(child: ReactNode, state: Partial<ExchangeRatesState> = {}, path = "/app") {
  const loaded = state.loaded ?? state.rates ?? null;
  return renderToStaticMarkup(
    <I18nProvider>
      <MemoryRouter initialEntries={[path]}>
        <ToastProvider>
          <ExchangeRatesContext.Provider
            value={{
              on: !!state.rates,
              rates: null,
              failed: false,
              accept() {},
              reload() {},
              ...state,
              loaded,
            }}
          >
            {child}
          </ExchangeRatesContext.Provider>
        </ToastProvider>
      </MemoryRouter>
    </I18nProvider>,
  );
}
const text = (html: string) =>
  html
    .replace(/<(?:bdi|\/bdi)[^>]*>/g, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
const settings = (rates: ExchangeRates | null, path?: string, disabled = false) =>
  render(<RateSettings ledger={ledger} disabled={disabled} />, { loaded: rates }, path);

test("exchange rates start off and describe the editable sale midpoint", () => {
  const html = settings(board(off, { market: null, world: null }));
  assert.match(text(html), /New sales start with the middle rate, which you can change/);
  assert.match(html, /<input type="checkbox" role="switch"[^>]*(?<!checked="")\/>/);
  // No source is chosen for anybody.
  assert.doesNotMatch(html, /type="radio"|sarafi|Sarai|checked=""/);
  assert.match(html, /<button type="submit"[^>]*disabled=""/);
});

test("switched on, the settings name every source and lead to the prices", () => {
  const html = settings(board({ ...on, source: "khorasan-market" }));
  const chosen = html.match(/<label><input type="radio"[^>]*checked=""[^>]*\/><span>([^<]*)/)?.[1];
  assert.equal(chosen, "Khorasan Market, Herat");
  assert.equal(html.match(/type="radio"/g)?.length, 5);
  assert.match(html, /<a [^>]*href="\/app\/rates"[^>]*>Open rates<\/a>/);
  assert.doesNotMatch(html, /Only the owner and managers/);

  // Whoever cannot change them still sees what is chosen.
  const reader = settings(board(on, { can_manage: false }));
  assert.match(reader, /Only the owner and managers can change this/);
  assert.match(reader, /<fieldset disabled="">/);
  assert.match(settings(board(on), "/app", true), /<fieldset disabled="">/);
  assert.match(settings(null), /role="status"|aria-busy/);
  const failed = render(<RateSettings ledger={ledger} disabled={false} />, { failed: true });
  assert.match(text(failed), /could not be loaded. Try again/);
});

test("the offer of one total only opens the switch, with that wish already ticked", () => {
  const totals = [
    { currency: "AFN", collect: 100_00n, pay: 0n },
    { currency: "USD", collect: 10_00n, pay: 0n },
  ];
  const overview = (canCombine: boolean, rates: ExchangeRates | null) =>
    render(<BalanceOverview totals={totals} copy={workspaceCopy.en} canCombine={canCombine} />, {
      rates,
    });
  const to = "/app/settings/currencies#rates";
  assert.ok(overview(true, null).includes(`href="${to}"`));
  assert.ok(!overview(false, null).includes("#rates"));
  // Without the switch every currency stays on its own.
  for (const rates of [null, board(on)]) assert.ok(!overview(true, rates).includes("≈"));

  const switches = (html: string) =>
    [...html.matchAll(/<input type="checkbox"[^>]*>/g)].map(([tag]) => /checked=""/.test(tag));
  assert.deepEqual(switches(settings(board(on), "/app/settings/currencies")), [true, false]);
  assert.deepEqual(switches(settings(board(off), to)), [false], "still off, and nothing is saved");
});

test("one total stands in front of the currencies, and never looks like an exact figure", () => {
  const totals = [
    { currency: "AFN", collect: 10_000_00n, pay: 2_000_00n },
    { currency: "USD", collect: 200_00n, pay: 0n },
    { currency: "AUM", collect: 5_00n, pay: 0n },
  ];
  const html = render(<BalanceOverview totals={totals} copy={workspaceCopy.en} canCombine />, {
    rates: board({ ...on, total: true }),
  });
  assert.equal(html.match(/role="tab"/g)?.length, 4);
  assert.match(
    text(html.slice(0, html.indexOf('role="tabpanel"'))),
    /^≈ All in AFN Net to collect \+21,515 ؋ AFN Net to collect \+8,000 \$ USD Net to collect \+200/,
  );
  const figures = html.slice(html.indexOf('role="tabpanel"'), html.indexOf("currency-sheet"));
  assert.match(
    text(figures),
    /People owe you ≈ 23,515 AFN You owe people ≈ 2,000 AFN Net to collect ≈ 21,515 AFN At the middle price 1 USD = 67\.575 AFN Sarai Shahzada, Kabul \d\d:\d\d Without Gold in milligrams \(no rate\)/,
  );
  assert.ok(figures.includes('<bdi dir="ltr">1 USD = 67.575 AFN</bdi>'));
  assert.ok(!html.includes("#rates"), "it is on already");
  // The accounts themselves stay in the list, exact.
  assert.match(
    text(html.slice(html.indexOf("currency-sheet"))),
    /USD US Dollar People owe you 200/,
  );
});

test("the homepage pairs each applied rate with its own source and shows fixed conversions", () => {
  const homepage = (codes: string[], rates: ExchangeRates) => {
    const totals = codes.map((currency) => ({ currency, collect: 100_00n, pay: 0n }));
    return text(render(<BalanceOverview totals={totals} copy={workspaceCopy.en} />, { rates }));
  };
  const own = { "USD/AFN": { buy: "68", sell: "68.2", at } };
  assert.match(
    homepage(["USD", "PKR"], board({ ...on, total: true, own })),
    /At the middle price 1 USD = 68\.1 AFN My prices \d\d:\d\d 1,000 PKR = 236 AFN Sarai Shahzada, Kabul/,
  );
  assert.match(
    homepage(["IRT", "IRR"], board({ ...on, total: true, currency: "IRR" })),
    /At the middle price 1 IRT = 10 IRR/,
  );
});

test("a customer with several currencies gets the same total below them, only on request", () => {
  const balances = [
    { currency: "AFN", balance: 1_000_00n },
    { currency: "USD", balance: -200_00n },
  ];
  assert.equal(text(render(<PersonTotal balances={balances} />, { rates: board(on) })), "");
  const rates = board({ ...on, total: true });
  assert.match(
    text(render(<PersonTotal balances={balances} />, { rates })),
    /^All in AFN You owe them ≈ 12,515 AFN At the middle price/,
  );
  assert.equal(text(render(<PersonTotal balances={balances.slice(0, 1)} />, { rates })), "");
});

test("a rate that is typed with Persian digits is shown with English ones", () => {
  // Runs the field inside another component, which types into it once.
  function typed(text: string) {
    let sent = "";
    let shown: unknown;
    let done = false;
    const props = {
      currency: "AFN",
      code: "USD",
      hint: "",
      onChange: (rate: string) => (sent = rate),
    };
    const input = (node: ReactNode): ReactElement<ComponentProps<"input">> | undefined => {
      if (Array.isArray(node)) return node.map(input).find(Boolean);
      if (!isValidElement<{ children?: ReactNode }>(node)) return;
      return node.type === "input" ? (node as never) : input(node.props.children);
    };
    function Probe() {
      const { props: field } = input(RateField({ ...props, rate: sent }))!;
      if (!done) {
        done = true;
        field.onChange!({ currentTarget: { value: text } } as never);
      }
      shown = field.value;
      return null;
    }
    render(<Probe />, { rates: null });
    return [sent, shown];
  }
  assert.deepEqual(typed("70.5"), ["1/70.5", "70.5"]);
  assert.deepEqual(typed("۷۰٫۵"), ["1/70.5", "70.5"]);
});

test("prices only offer themselves beside a field, and never fill it in", () => {
  const field = (rates: ExchangeRates | null, disabled = false) =>
    render(
      <RateField
        currency="AFN"
        code="USD"
        rate=""
        hint=""
        disabled={disabled}
        onChange={() => assert.fail("nobody tapped")}
      />,
      { rates },
    );
  const offered = field(board(on));
  assert.match(offered, /<input [^>]*value=""/);
  assert.match(
    text(offered),
    /How much AFN buys 1 USD\?.*Buy 67.55 Sell 67.60 Sarai Shahzada, Kabul · \d\d:\d\d$/,
  );
  assert.equal(offered.match(/<button type="button"/g)?.length, 2);
  for (const html of [field(null), field(board(on), true)]) assert.doesNotMatch(html, /<button/);

  const amounts = (minor: number, to = "PKR", rates: ExchangeRates | null = board(on)) =>
    render(
      <AmountRate
        from={{ currency: "AFN", minor }}
        to={{ currency: to, minor: 0 }}
        onChange={() => assert.fail("nobody tapped")}
      />,
      { rates },
    );
  // One price for both directions is one button.
  assert.match(text(amounts(100_00)), /^1,000 PKR 236 AFN Sarai Shahzada/);
  for (const html of [amounts(0), amounts(100_00, "AFN"), amounts(100_00, "PKR", null)])
    assert.equal(text(html), "");
});

test("the page shows both prices, what moved, and where they come from", () => {
  const html = render(<Rates ledger={ledger} online />, { rates: board(on) });
  const rows = [...html.matchAll(/<tr>(.*?)<\/tr>/g)].map(([, row]) => text(row));
  assert.deepEqual(rows, [
    "Prices in AFN Buy Sell",
    "$ US Dollar 1 USD Down by 0.05 ▼ 0.05 67.55 67.60",
    "₨ Pakistani Rupee 1,000 PKR 236.00 236.00",
  ]);
  assert.match(html, /Show all prices/);
  assert.match(html, /<a href="https:\/\/sarafi\.af" target="_blank" rel="noreferrer"/);
  // The world's rates are named only where one of them is shown.
  assert.doesNotMatch(html, /exchangerate-api/);
  const somoni = { ...ledger, enabled_currencies: ["AFN", "TJS"] };
  assert.match(
    render(<Rates ledger={somoni} online />, { rates: board(on) }),
    /World rate.*href="https:\/\/www\.exchangerate-api\.com"/,
  );
  assert.match(html, /Set my prices/);
  const reader = render(<Rates ledger={ledger} online />, {
    rates: board(on, { can_manage: false }),
  });
  assert.doesNotMatch(reader, /Set my prices/);
});

test("own prices stand beside the market's, and a silent market says so", () => {
  const own = { "USD/AFN": { buy: "68", sell: "68.2", at } };
  const html = render(<Rates ledger={ledger} online />, {
    rates: board({ ...on, own }, { market: { checked_at: at, failed: true, prices: {} } }),
  });
  assert.match(text(html), /Sarai Shahzada, Kabul is not answering. These are its last prices/);
  const beside = render(<Rates ledger={ledger} online />, { rates: board({ ...on, own }) });
  assert.match(text(beside), /1 USD My price \d\d:\d\d 68.00 Market 67.55 68.20 Market 67.60/);
  const alone = board({ ...on, source: "own" }, { market: null, world: null });
  assert.match(
    text(render(<Rates ledger={ledger} online />, { rates: alone })),
    /No prices yet Set your prices, and Kaata offers them beside your amounts/,
  );
  const failed = render(<Rates ledger={ledger} online />, { on: true, failed: true });
  assert.match(text(failed), /could not be loaded. Try again/);
});

test("the form for own prices shows the market's as a hint and has nothing to save at first", () => {
  const own = { "PKR/AFN": { buy: "0.24", sell: "0.241", at } };
  const rates = board({ ...on, own });
  const html = render(
    <OwnPrices ledger={ledger} rates={rates} disabled={false} onClose={() => {}} />,
  );
  const fields = [...html.matchAll(/<input dir="ltr"[^>]*>/g)].map(([tag]) => [
    tag.match(/placeholder="([^"]*)"/)?.[1],
    tag.match(/value="([^"]*)"/)?.[1],
  ]);
  assert.deepEqual(fields, [
    ["67.55", ""],
    ["67.60", ""],
    ["236", "240"],
    ["236", "241"],
  ]);
  assert.match(html, /<textarea [^>]*dir="auto"/);
  assert.match(html, /<button type="submit"[^>]*disabled=""/);
  assert.match(html, /Remove all/);
  assert.match(html, /An empty row follows the market/);
});
