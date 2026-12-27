// Editing, deleting and recording a bill again, for every test that opens a bill:
// the real words, the real buttons of the bar, the real drafts and questions. Only
// the bill store behind lib/bill-replacement.ts is played by the test.
import type { BillReplacementNote } from "../bill-replacement";
import type { LocaleCode } from "../i18n";
import { editWords, plain } from "./edit-words-fixture";
import { compileUI, nodes, type UINode } from "./ui-fixture";

type Bar = typeof import("../../components/RecordActions");
type BarProps = Parameters<Bar["RecordActions"]>[0];
const bars = new Map<LocaleCode, Bar>();

/** The bar keeps its name in the tree, so a test reads what it was given. */
export function recordBar(locale: LocaleCode): Bar {
  const known = bars.get(locale);
  if (known) return known;
  const bar = {
    ...compileUI("../../components/RecordActions", {
      react: {},
      "react/jsx-runtime": {},
      "react-native": { StyleSheet: { create: (styles: unknown) => styles } },
      "@expo/vector-icons": {},
      "../lib/colors": require("../colors"),
      "../lib/direction": {},
      "../lib/edit-text": editWords(locale),
      "../lib/record-view": require("../record-view"),
      "../lib/tokens": { icon: {}, radius: {}, space: {}, typography: {}, TOUCH_MIN: 44 },
    }),
    RecordActions: "RecordActions",
  } as unknown as Bar;
  bars.set(locale, bar);
  return bar;
}

/** A bar in the tree: its two words, and how to press them. */
export function barIn(tree: unknown, testID?: string) {
  const props = nodes(tree).find(
    (node) => node.type === "RecordActions" && (!testID || node.props.testID === testID),
  )?.props as BarProps | undefined;
  const button = (item: BarProps["start"] | BarProps["end"]) =>
    item && "onPress" in item ? item : null;
  const start = button(props?.start);
  const end = button(props?.end);
  return {
    there: !!props,
    words: [start?.label ?? null, end?.label ?? null].map((word) => word && plain(word)),
    start,
    end,
    word: props?.end && "word" in props.end ? props.end.word : null,
  };
}

/** Everything a tree says, one line per text, without direction marks. */
export const linesIn = (tree: unknown) =>
  nodes(tree)
    .filter((node: UINode) => node.type === "Text")
    .map(({ props }) =>
      plain([props.children].flat(9).filter((child) => typeof child === "string").join("")),
    );

export function billAgainFixture(options: {
  vault: string;
  locale: () => LocaleCode;
  account: () => string | null;
  gold: () => boolean;
  meta?: Map<string, string>;
}) {
  const meta = options.meta ?? new Map<string, string>();
  const calls: unknown[][] = [];
  const store = {
    notes: [] as BillReplacementNote[],
    calls,
    removal: { ok: true } as object,
    copy: null as object | null,
    saved: { ok: true, value: { replacementId: "new" } } as object,
    removed: { ok: true, value: "pending" } as object,
    syncs: 0,
    sync: async () => {},
  };
  const dbTx = {
    getAccountIdSync: options.account,
    getActiveVaultIdSyncMaybe: () => options.vault,
    getAppMetaSync: (key: string) => meta.get(key) ?? null,
    getDb: async () => meta,
    setAppMetaInTx: async (_db: unknown, key: string, value: string) => meta.set(key, value),
  };
  const drafts = compileUI("../correction-draft", {
    "./db-tx": dbTx,
  }) as typeof import("../correction-draft");
  const again = compileUI("../bill-again", {
    "./auth": { captureCurrentSession: async () => ({ accountId: options.account() }) },
    "./bidi": require("../bidi"),
    "./bill-book": require("../bill-book"),
    "./bill-book-copy": require("../bill-book-copy"),
    "./bill-replacement": {
      readBillRemoval: async (_session: unknown, _vault: string, id: string) => {
        calls.push(["check", id]);
        return store.removal;
      },
      copyBillForReplacement: async (_s: unknown, _v: string, id: string, target: object) => {
        calls.push(["copy", id, target]);
        return store.copy;
      },
      saveBillReplacement: async (_s: unknown, draft: object, input: object) => {
        calls.push(["save", draft, input]);
        return store.saved;
      },
      listBillReplacementNotes: async () => ({ ok: true, value: store.notes }),
      removeOriginalBillForReplacement: async (
        _session: unknown,
        _vault: string,
        old: string,
        id: string,
      ) => {
        calls.push(["remove", old, id]);
        return store.removed;
      },
      dismissBillReplacement: async (_s: unknown, _v: string, old: string, id: string) => {
        calls.push(["dismiss", old, id]);
        return { ok: true };
      },
    },
    "./correction-draft": drafts,
    "./db": { setAppMeta: async (key: string, value: string) => meta.set(key, value) },
    "./db-tx": dbTx,
    "./i18n": { getLocale: options.locale, t: String },
    "./inventory-copy": require("../inventory-copy"),
    "./pro": { hasGold: options.gold },
    "./pro-copy": { proCopy: () => ({ stockRequired: "stock requires Gold" }) },
    "./receipt-method": require("../receipt-method"),
    "./transaction-copy": require("../transaction-copy"),
    "./transaction-sync": {
      syncTransactions: async () => {
        store.syncs++;
        await store.sync();
      },
    },
    "./transaction-view": require("../transaction-view"),
  }) as typeof import("../bill-again");
  return { again, store, meta, drafts };
}
