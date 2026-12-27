// The parts of the stock page that change something: the lines of a product and what
// their buttons call. For every test that opens the page or one of its lines.
import type { LocaleCode } from "../i18n";
import type { Movement } from "../inventory-model";
import type { UndoOutcome } from "../../components/StockLine";
import type { LineTally } from "../line-tally";
import { barIn } from "./bill-fixture";
import { bookParts } from "./book-fixture";
import { editWords, plain } from "./edit-words-fixture";
import { compileUI, nodes, type uiHooks } from "./ui-fixture";

const { adjustmentUndoSupportKey } = compileUI(
  "../inventory-store",
  new Proxy({}, { has: () => true, get: () => ({}) }),
) as typeof import("../inventory-store");

type Said = { text: string; undo?: { run: () => Promise<boolean> }; restored?: string };

/** What the stores behind the page answer, and what the page asked of them. */
export function stockWorld(vault: string) {
  return {
    /** The server can undo a stock change. An older one never says so. */
    meta: new Map([[adjustmentUndoSupportKey(vault), "1"]]),
    supportKey: adjustmentUndoSupportKey(vault),
    calls: [] as unknown[][],
    /** Messages after something left the list, and the short ones. */
    said: [] as Said[],
    toasts: [] as [string, string][],
    /** Who is signed in and which kaata is open, when an answer comes late. */
    open: { account: "owner", vault },
    tally: null as LineTally | null,
    undo: async (): Promise<{ ok: true } | { ok: false; reason: UndoOutcome }> => ({ ok: true }),
    /** What the call does to the line's tally. It answers nothing. */
    bringCustomerBack: async () => {},
    productBack: async () => true,
  };
}

export function stockParts(
  runtime: Record<string, unknown>,
  react: ReturnType<typeof uiHooks>["react"],
  locale: LocaleCode,
  world: ReturnType<typeof stockWorld>,
) {
  const parts = bookParts(locale);
  return {
    ...parts,
    "./StockLine": compileUI("../../components/StockLine", {
      ...runtime,
      ...parts,
      // A line is drawn on its own, outside of the page's hooks.
      react: { useState: (value: unknown) => [value, () => {}] },
      "../lib/db-tx": { getAppMetaSync: (key: string) => world.meta.get(key) ?? null },
      "../lib/inventory-store": { adjustmentUndoSupportKey },
      "../lib/ledger-events": { useLedgerRefresh() {} },
      "../lib/ledger-source": require("../ledger-source"),
      "../lib/line-tally": {
        readLineTally: (...args: unknown[]) => {
          world.calls.push(["tally", ...args]);
          return world.tally;
        },
      },
      "./BookLine": { BookLine: "BookLine" },
      "./TallyOpened": { TallyReasons: "Reasons" },
    }),
    "./Toast": {
      queuePendingToast: (...message: [string, string]) => world.toasts.push(message),
      ToastHost: "ToastHost",
    },
    "./TransactionEditor": { TransactionEditor: "TransactionEditor" },
    "../lib/auth": { captureCurrentSession: async () => ({ accountId: "owner", jwt: "token" }) },
    "../lib/db": {
      unarchivePerson: async (...args: unknown[]) => {
        world.calls.push(["customer back", ...args]);
        await world.bringCustomerBack();
      },
    },
    "../lib/deletions": { sayDeleted: (message: Said) => world.said.push(message) },
    "../lib/inventory-undo": {
      undoInventoryAdjustment: (_session: unknown, ...args: unknown[]) => {
        world.calls.push(["undo", ...args]);
        return world.undo();
      },
    },
    "../lib/product-list": {
      ...compileUI("../product-list", {
        "../components/Toast": {
          queuePendingToast: (...message: [string, string]) => world.toasts.push(message),
        },
        "./auth": {},
        "./db-tx": {
          getAccountIdSync: () => world.open.account,
          getActiveVaultIdSyncMaybe: () => world.open.vault,
        },
        "./direction": { bidiIsolate: String },
        "./edit-text": editWords(locale),
        "./i18n": { getLocale: () => locale },
        "./inventory-copy": require("../inventory-copy"),
        "./inventory-store": {},
        "./transaction-sync": {},
      }),
      bringProductBack: (...args: unknown[]) => async () => {
        world.calls.push(["product back", ...args]);
        return world.productBack();
      },
    },
    "../lib/seen-before": { seenCurrencies: () => null },
    "../lib/use-opened-lines": compileUI("../use-opened-lines", {
      react,
      "./reduced-motion": { getReducedMotion: () => false },
    }),
  };
}

type StockList = {
  data: Movement[];
  renderItem: (row: { item: Movement; index: number }) => { type: any; props: any };
};

/** One line of the product's list as a person sees it. */
export function stockLineIn(
  props: Record<string, any>,
  kind: Movement["kind"],
  locale: LocaleCode,
  id?: string,
) {
  const list = props as StockList;
  const index = list.data.findIndex((item) => item.kind === kind && (!id || item.id === id));
  if (index < 0) return null;
  const words = editWords(locale);
  const element = list.renderItem({ item: list.data[index], index });
  const line = element.type(element.props);
  const part = nodes(line.props.details)[0];
  const details = part && part.type(part.props);
  const reasons = nodes(details).find((node) => node.type === "Reasons")?.props.reasons ?? [];
  return {
    opens: line.props.opens as "here" | null,
    open: line.props.open as boolean,
    tap: line.props.onPress as () => void,
    line,
    reasons: reasons.map((reason: any) => plain(words.recordText(reason))) as string[],
    bar: barIn(details),
  };
}
