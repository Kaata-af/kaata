// Minimal hook/JSX boundary for tests that execute real screens and effects.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { exchangeRates } from "../exchange-rates";
import { standardPrimary } from "../primary-theme";

export type UINode = { type: any; props: Record<string, any> };
export const jsx = (type: any, props: Record<string, any>): UINode => ({ type, props });
export const nodes = (node: any): UINode[] =>
  Array.isArray(node)
    ? node.flatMap(nodes)
    : !node || typeof node !== "object"
      ? []
      : [node, ...nodes(node.props?.children)];
export const flattenStyle = (style: any): any =>
  Array.isArray(style) ? Object.assign({}, ...style.filter(Boolean).map(flattenStyle)) : style;
const same = (a?: unknown[], b?: unknown[]) =>
  !!a && !!b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));

export function mockLoadingComponent(name: string, nativeIndicator?: unknown) {
  const component = name.split("/").at(-1);
  if (component === "LoadingIndicator")
    return { LoadingIndicator: nativeIndicator ?? "LoadingIndicator" };
  if (component === "LoadingSkeleton") return { LoadingSkeleton: "LoadingSkeleton" };
}

// Exchange rates are off unless a test is about them, as they are in a kaata.
const ratesOff = { on: false, rates: null, loaded: null, failed: false };
const ratesParts: Record<string, () => unknown> = {
  "exchange-rates-store": () => ({ useRates: () => ratesOff }),
  RateField: () => ({ RateField: "RateField" }),
  RateSuggestion: () => ({ RateSuggestion: "RateSuggestion", AmountRate: "AmountRate" }),
  CombinedTotal: () => ({ CombinedTotal: "CombinedTotal" }),
  "rates-copy": () => require("../rates-copy"),
  "rates-model": () => require("../rates-model"),
  "exchange-quote": () => require("../exchange-quote"),
  "bill-rates": () => require("../bill-rates"),
  "transaction-date": () => require("../transaction-date"),
  // Gold and silver: the words are the real ones, the drawing is a name.
  MetalMark: () => ({ MetalMark: "MetalMark" }),
  "metal-weight": () => require("../metal-weight"),
  "currency-catalog": () => require("../currency-catalog"),
  currency: () => ({ getCurrencyLabel: (code: string) => code }),
  // Nobody is named for the owner's debts. How that works is debts-after-me-selftest.ts.
  "debts-after-copy": () => require("../debts-after-copy"),
  "debts-after-store": () => ({
    useDebtsAfter: () => ({ value: { name: "" } }),
    debtsAfterScope: () => "local",
    currentDebtsAfter: () => ({ name: "" }),
  }),
};
export const mockRates = (name: string) => ratesParts[name.split("/").at(-1)!]?.();
// The number of a customer: real words and real labels, and no number in the form. How
// the field itself works is customer-number-ui-selftest.ts, on a real database.
const noNumber = {
  active: false,
  text: "",
  set() {},
  reset() {},
  number: null,
  before: "",
  invalid: false,
  changed: false,
  holders: [],
  full: false,
  suggested: null,
  value: undefined,
  check: async () => true,
} satisfies import("../use-customer-number").CustomerNumberState;
const numberParts: Record<string, (i18n: unknown) => unknown> = {
  CustomerNumberField: () => ({ CustomerNumberField: "CustomerNumberField" }),
  "use-customer-number": () => ({ useCustomerNumber: () => noNumber }),
  "customer-number-copy": (i18n) =>
    compileUI("../customer-number-copy", {
      "./bidi": require("../bidi"),
      "./i18n": i18n ?? { getLocale: () => "en" },
    }),
  "customer-number-words": () => require("../customer-number-words"),
  "customer-numbers": () => require("../customer-numbers"),
};
export const mockCustomerNumber = (name: string, mocks: Record<string, any>) =>
  name in mocks
    ? undefined
    : numberParts[name.split("/").at(-1)!]?.(mocks[name.replace(/[^/]+$/, "i18n")]);
/** What a kaata with the market's prices has when a dollar costs this much. */
export const dollarAt = (buy: string, sell: string) =>
  exchangeRates({
    settings: { revision: 1, source: "sarai-shahzada", currency: "AFN", total: false, own: {} },
    market: { checked_at: Date.now(), prices: { "USD/AFN": { buy, sell, at: Date.now() } } },
  });

/** A test that opens many screens reads and translates each file once. */
const compiled = new Map<string, string>();

// Queries that several files share, without the storage they normally run on.
export const { unansweredCash } = compileUI(
  "../cash-book-store",
  new Proxy({}, { has: () => true, get: () => ({}) }),
) as typeof import("../cash-book-store");

export function compileUI(
  file: string,
  mocks: Record<string, any>,
  globals: Record<string, any> = {},
) {
  const exports: any = {};
  const path = require.resolve(file);
  const code =
    compiled.get(path) ??
    ts.transpileModule(readFileSync(path, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText;
  compiled.set(path, code);
  new Function("require", "exports", ...Object.keys(globals), code)(
    (name: string) => {
      if (file === "../customer-reference" && !(name in mocks)) {
        if (name === "./search") return require("../search");
        if (name === "./edit-text") return require("./edit-words-fixture").editWords("en");
      }
      if (name === "./home-scope" && !(name in mocks) && mocks["./db-tx"]) {
        const tx=mocks["./db-tx"];
        let epoch=0;
        if (file === "../home-memory") {
          tx.onAccountIdentityChanged?.(()=>epoch++);
          tx.onLimitedAccessChanged?.(()=>epoch++);
        }
        const customerScope=(vaultId=tx.getActiveVaultIdSyncMaybe())=>
          vaultId && vaultId===tx.getActiveVaultIdSyncMaybe() && !tx.isLimitedVault?.(vaultId)
            ? {vaultId,accountId:tx.getAccountIdSync(),epoch} : null;
        const currentAmounts=(scope:ReturnType<typeof customerScope>)=>
          !!scope && JSON.stringify(scope)===JSON.stringify(customerScope());
        return {customerScope,currentAmounts,belongsToOpenKaata:currentAmounts};
      }
      const number = mockCustomerNumber(name, mocks);
      if (number) return number;
      if (name.endsWith("/rial-restore") && !(name in mocks)) return require("../rial-restore");
      if (name.endsWith("/currency-sync") && !(name in mocks)) return require("../currency-sync");
      // How a product's sizes are counted and said has no boundary to stand in for.
      const words = /\/(inventory-units|sale-bill|stock-copy|stock-text)$/.exec(name);
      if (words && !(name in mocks)) return require("../" + words[1]);
      if (name.endsWith("/inventory/parts") && !(name in mocks))
        return { SearchBar: "SearchBar", Segments: "Segments", StockLeft: "StockLeft" };
      if (name === "./vault-preferences-model") return require("../vault-preferences-model");
      if (name.endsWith("/lib/primary-theme") && !(name in mocks))
        return { usePrimary: () => standardPrimary };
      if (name.endsWith("/EntrySaveBar") && !(name in mocks))
        return { EntrySaveBar: "EntrySaveBar", EntrySaveScope: "EntrySaveScope" };
      const loading =
        !(name in mocks) && mockLoadingComponent(name, mocks["react-native"]?.ActivityIndicator);
      if (loading) return loading;
      const rates = !(name in mocks) && mockRates(name);
      if (rates) return rates;
      assert.ok(name in mocks, `Unexpected dependency ${name} in ${file}`);
      return mocks[name];
    },
    exports,
    ...Object.values(globals),
  );
  return exports;
}

export function uiHooks() {
  let slots: any[] = [],
    cursor = 0,
    dirty = false,
    unmounted = false;
  let pending: (() => void)[] = [];
  let lastRender: () => UINode;
  let tree: UINode;
  let lateWrites = 0;
  const react = {
    useState(initial: any) {
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial;
      return [
        slots[i],
        (value: any) => {
          if (unmounted) {
            lateWrites++;
            return;
          }
          const next = typeof value === "function" ? value(slots[i]) : value;
          if (!Object.is(next, slots[i])) {
            slots[i] = next;
            dirty = true;
          }
        },
      ];
    },
    useRef(value: any) {
      const i = cursor++;
      return (slots[i] ??= { current: value });
    },
    useMemo(fn: () => any, deps: unknown[]) {
      const i = cursor++;
      if (!(i in slots) || !same(slots[i].deps, deps)) slots[i] = { deps, value: fn() };
      return slots[i].value;
    },
    useCallback(fn: () => any, deps: unknown[]) {
      return react.useMemo(() => fn, deps);
    },
    useEffect(fn: () => void | (() => void), deps?: unknown[]) {
      const i = cursor++,
        before = slots[i];
      if (before && same(before.deps, deps)) return;
      slots[i] = { deps };
      pending.push(() => {
        before?.cleanup?.();
        slots[i].cleanup = fn();
      });
    },
  };
  function render(fn = lastRender) {
    lastRender = fn;
    let count = 0;
    do {
      assert.ok(count++ < 20, "Effect/render loop");
      dirty = false;
      cursor = 0;
      tree = fn();
      const effects = pending;
      pending = [];
      effects.forEach((run) => run());
    } while (dirty);
    return tree;
  }
  return {
    react,
    render,
    get tree() {
      return tree;
    },
    get lateWrites() {
      return lateWrites;
    },
    unmount() {
      unmounted = true;
      slots.forEach((slot) => slot?.cleanup?.());
    },
  };
}

export function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
export const settleUI = async () => {
  for (let i = 0; i < 12; i++) await Promise.resolve();
};

// Home integration tests control the portal boundary. The real shell has its
// own measurement, motion and deferred navigation coverage.
export function mockNotificationDropdown(
  useState: ReturnType<typeof uiHooks>["react"]["useState"],
) {
  return {
    useNotificationDropdown({
      count,
      disabled,
      onOpen,
      onSeeAll,
      onVisibilityChange,
    }: Parameters<
      typeof import("../../components/NotificationDropdown").useNotificationDropdown
    >[0]) {
      const [open, setOpen] = useState(false);
      const close = () => {
        setOpen(false);
        onVisibilityChange?.(false);
      };
      return {
        trigger: jsx("HomeNotificationButton", {
          count,
          disabled,
          onPress: () => {
            if (disabled) return;
            onOpen?.();
            setOpen(true);
            onVisibilityChange?.(true);
          },
        }),
        popup: open
          ? jsx("NotificationDropdown", {
              onDismiss: close,
              onSeeAll: () => {
                close();
                onSeeAll();
              },
            })
          : null,
      };
    },
  };
}
