// The form of a saved tally on a phone that isn't there: the real form, its state,
// its sums, its words and its saving, on top of a small imitation of the data layer.
import { formatCalendarDate } from "../jalali";
import assert from "node:assert/strict";
import * as calculatorInput from "../calculator-input";
import { NO_FACTS, type EntryFacts } from "../record-view";
import { TabApiError, TabAuthUnavailableError } from "../tabs/errors";
import * as tabErrors from "../tabs/errors";
import type { TabEntryMeta, TabLink } from "../tabs/types";
import * as tallyForm from "../tally-form";
import type { Entry, PersonWithBalance } from "../types";
import { editWords, plain } from "./edit-words-fixture";
import { moneyBackFixture } from "./money-back-fixture";
import { compileUI, deferred, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

export { TabApiError, TabAuthUnavailableError };

export const DAY = new Date(2026, 11, 27, 14, 5).getTime();
export const tally = (change: Partial<Entry> = {}): Entry => ({
  id: "old",
  relationship_id: "r-karim",
  type: "debt",
  amount_afn: 5000,
  currency: "AFN",
  note: "2 bags of rice",
  created_at: DAY,
  updated_at: 10,
  current_event_id: "event-1",
  deleted_at: null,
  proposed_by_user_id: null,
  accepted_at: null,
  disputed_at: null,
  disputed_reason: null,
  settled_at: null,
  ...change,
});
export const meta = (change: Partial<TabEntryMeta> = {}): TabEntryMeta => ({
  tab_id: "tab",
  by: "me",
  created_by: change.by === "them" ? "b" : "a",
  status: "accepted",
  dispute_reason: null,
  kind: "entry",
  voided: false,
  local_pending: false,
  other_label: "Karim",
  recording_mode: "review",
  recording_mode_known: 1,
  seq: 4,
  rev: 2,
  ...change,
});
export const link = (change: Partial<TabLink> = {}) =>
  ({
    tab_id: "tab",
    vault_id: "vault",
    relationship_id: "r-karim",
    currency: "AFN",
    role: "a",
    recording_mode: "review",
    recording_mode_known: 1,
    closed_at: null,
    ...change,
  }) as TabLink;
export const person = (id: string, name: string, balance: number, more = {}): PersonWithBalance =>
  ({
    id,
    name,
    currency: "AFN",
    balance,
    last_entry_at: 1,
    phone: "0700",
    ...more,
  }) as PersonWithBalance;

export type Refusal = { ok: false; reason: string };
type Move = {
  ok: true;
  entryId: string;
  moveId: string;
  pending: boolean;
  credit_pending: boolean;
};
type Stock = { product_id: string; qty_milli: number; unit_minor: number };

/** What is on the phone. A test changes it like another phone would. */
export function phone(entry: Entry | null = tally()) {
  return {
    vault: "vault",
    account: "account" as string | null,
    sessionEnded: false,
    signedOut: false,
    jwt: "session" as string | null,
    entry,
    facts: { ...NO_FACTS, photos: 0 } as EntryFacts,
    people: [person("karim", "Karim Ahmadi", 7900), person("farid", "Farid Noori", 0)],
    currencies: ["AFN", "USD"],
    /** The customer page read them before the form was opened. */
    readAhead: true,
    /** Open shared accounts, and the rows in them. */
    links: [] as TabLink[],
    rows: [] as Entry[],
    rights: { create: true, amend: true, remove: true },
    stock: [] as Stock[],
    meta: new Map<string, string>(),
    overLimit: false,
    writes: [] as [name: string, ...args: any[]][],
    /** What the next write answers. A function can wait, throw or change the phone. */
    answer: {} as Record<string, (...args: any[]) => any>,
    saved: [] as [string, string][],
    toasts: [] as { text: string; kind: string; action?: { label: string; run: () => void } }[],
    routes: [] as unknown[],
  };
}
export type Phone = ReturnType<typeof phone>;

class SessionChangedError extends Error {}
class EntryCorrectionError extends Error {
  constructor(public reason: string) {
    super(reason);
  }
}
class EntryEditChangedError extends Error {}
class EntryEditCurrencyDisabledError extends Error {}
class SettledChapterError extends Error {}
class RoleGateRejectionError extends Error {}
class EventSigningUnavailableError extends Error {}
class EntryCurrencyBaselineRequiredError extends Error {}
export const errors = {
  SessionChangedError,
  EntryCorrectionError,
  EntryEditChangedError,
  SettledChapterError,
  RoleGateRejectionError,
};

const words = editWords("en");
export const say = (key: Parameters<typeof words.editText>[0], values?: Record<string, string>) =>
  plain(words.editText(key, values));
const format = {
  // The app's plain date. words.valueText adds hidden direction marks for a sentence.
  formatDate: (date: number) => formatCalendarDate(date, "en", "gregorian"),
  formatTimestamp: (moment: number) => words.valueText({ moment }),
};
const i18n = { t: (key: string) => key, getLocale: () => "en" };

export type Options = {
  mode?: tallyForm.FormMode;
  /** The row that was tapped, if the phone knows better by now. */
  row?: Entry;
  os?: "ios" | "android";
  height?: number;
  width?: number;
  fontScale?: number;
};

/** Opens the page /entry/[id]/edit on this phone. */
export function openForm(on: Phone, options: Options = {}) {
  const { mode = "edit", os = "android", height = 844, width = 390, fontScale = 1 } = options;
  const db = {
    getEntry: async (id: string) => (on.entry?.id === id && !on.entry.tab ? on.entry : null),
    getPerson: async (id: string) => on.people.find((item) => item.id === id) ?? null,
    listAllPeopleForSearch: async () => on.people,
    createEntryDetailed: write("createEntryDetailed", () => ({ entry_id: "new" })),
    updateEntry: write("updateEntry", () => ({ pending: true, credit_pending: false })),
    softDeleteEntry: write("softDeleteEntry", () => ({ ok: true, credit_pending: false })),
    EntryEditChangedError,
    EntryEditCurrencyDisabledError,
    SettledChapterError,
  };
  function write(name: string, usual: () => any) {
    return async (...args: any[]) => {
      on.writes.push([name, ...args]);
      return on.answer[name] ? on.answer[name](...args) : usual();
    };
  }
  const clock = new Map<number, { run: () => void; delay: number }>();
  let ticks = 0;
  const time = {
    setTimeout: (run: () => void, delay = 0) => {
      clock.set(++ticks, { run, delay });
      return ticks;
    },
    clearTimeout: (id: number) => void clock.delete(id),
  };
  const dbTx = {
    getAccountIdSync: () => on.account,
    getActiveVaultIdSyncMaybe: () => on.vault,
    getInstallIdSync: () => "install",
    isSessionEnded: () => on.sessionEnded,
    getDb: async () => ({
      getFirstAsync: async (sql: string) =>
        sql.includes("tab_entries")
          ? on.rows.length
            ? { tab_id: "tab", person_id: "karim" }
            : null
          : { person_id: "karim" },
    }),
    getAppMetaSync: (key: string) => on.meta.get(key) ?? null,
    setAppMetaInTx: async (_db: unknown, key: string, value: string) =>
      void on.meta.set(key, value),
  };
  const auth = {
    SessionChangedError,
    captureCurrentSession: async () => ({ jwt: on.jwt, accountId: on.account, bindingVersion: 1 }),
    onSessionBindingChanged: () => () => {},
  };
  const tabsDb = {
    getTabLink: async () => on.links[0] ?? null,
    getTabLinkForPerson: async (id: string) => (id === "karim" ? (on.links[0] ?? null) : null),
    listOpenTabLinksForPerson: async (id: string) =>
      id === "karim" ? on.links.filter((item) => item.closed_at == null) : [],
    listTabEntriesAsEntries: async () => on.rows,
  };
  const recording = require("../tabs/recording-mode");
  const account = compileUI("../tally-account", {
    "./db": db,
    "./db-tx": dbTx,
    "./entry-facts": {
      readEntryFacts: async ({ entries }: { entries: Entry[] }) =>
        new Map(entries.map(({ id }) => [id, on.facts])),
    },
    "./money": require("../money"),
    "./multi-currency-view": require("../multi-currency-view"),
    "./new-tally-start": {
      newTallyStart: () => (on.readAhead ? { currencies: on.currencies } : null),
    },
    "./person-currency": { getPersonEnabledCurrencies: async () => on.currencies },
    "./record-view": require("../record-view"),
    "./tabs/db": tabsDb,
    "./tabs/recording-mode": recording,
  }) as typeof import("../tally-account");
  const tabsLink = {
    replaceTallyDirect: write("replaceTallyDirect", () => ({ requestId: "q", status: "done" })),
    removeTallyDirect: write("removeTallyDirect", () => ({ requestId: "q", status: "done" })),
    requestCorrection: write("requestCorrection", () => "request"),
    changeTallyRemoval: write("changeTallyRemoval", () => undefined),
    withdrawProposal: write("withdrawProposal", () => undefined),
  };
  const deletion = compileUI("../shared-deletion", { "./tabs/link": tabsLink });
  const drafts = compileUI("../correction-draft", {
    "./db-tx": dbTx,
  }) as typeof import("../correction-draft");
  const move = (): Move => ({
    ok: true,
    entryId: "moved",
    moveId: "move",
    pending: true,
    credit_pending: false,
  });
  const save = compileUI("../tally-save", {
    "./auth": auth,
    "./db-tx": dbTx,
    "./db": db,
    "./deletions": { deleteTallies: write("deleteTallies", () => ({ ok: true, pending: false })) },
    "./edit-text": words,
    "./entry-corrections": {
      EntryCorrectionError,
      moveEntryToPerson: write("moveEntryToPerson", move),
      recordEntryAgain: write("recordEntryAgain", move),
    },
    "./entry-save-errors": compileUI("../entry-save-errors", {
      "./db": db,
      "./event-log": { EventSigningUnavailableError, RoleGateRejectionError },
      "./projection/errors": { EntryCurrencyBaselineRequiredError },
      "./tabs/errors": tabErrors,
    }),
    "./event-log": { RoleGateRejectionError },
    "./i18n": i18n,
    "./money": require("../money"),
    "./receipt-method": require("../receipt-method"),
    "./record-view": require("../record-view"),
    "./shared-deletion": deletion,
    "./tabs/db": tabsDb,
    "./tabs/direction": require("../tabs/direction"),
    "./tabs/errors": tabErrors,
    "./tabs/link": tabsLink,
    "./tabs/not-sent": {
      dismissNotSentTallies: write("dismissNotSentTallies", () => ({ ok: true })),
    },
    "./tabs/wire": require("../tabs/wire"),
  });

  const hooks = uiHooks();
  let refreshLedger: () => void = () => {};
  let stockKey: string | null = null;
  let stockLines: Stock[] = [];
  const router = {
    back: () => on.routes.push("back"),
    push: (to: unknown) => on.routes.push(to),
  };
  // The real rules of the picker (components/StockPicker.tsx), without the store.
  function useStockSelection(props: any) {
    const chosen = stockKey === props.scope;
    const source = props.entryId && on.stock.length ? on.stock : undefined;
    const current = source ?? [];
    const lines = chosen ? stockLines : current;
    const turned = lines.length > 0 && props.direction !== "out";
    const dirty = chosen && JSON.stringify(current) !== JSON.stringify(lines);
    return {
      ...props,
      gold: true,
      inventory: { ready: true, canUse: true, unavailable: false, roleCanUse: true },
      original: source && { id: "old", kind: "private", stock: source, voided: false },
      lines,
      dirty,
      invalid: turned,
      apply: (next: Stock[]) => {
        stockKey = props.scope;
        stockLines = next;
      },
    };
  }
  const useTallyForm = compileUI(
    "../../components/useTallyForm",
    {
      react: hooks.react,
      "expo-crypto": { randomUUID: () => "uuid" },
      "expo-router": { useRouter: () => router },
      "./useMoneyBack": moneyBackFixture(hooks).module,
      "../lib/calculator-input": calculatorInput,
      "../lib/correction-draft": drafts,
      "../lib/credit-limits": {
        creditWarning: async (...args: unknown[]) => (
          on.writes.push(["limit", ...args]),
          on.overLimit
        ),
        creditWarningForEdit: async (...args: unknown[]) => (
          on.writes.push(["limitForEdit", ...args]),
          on.overLimit
        ),
      },
      "../lib/currency": { getCurrencyLabel: (code: string) => code },
      "../lib/db-tx": dbTx,
      "../lib/edit-copy": require("../edit-copy"),
      "../lib/edit-text": words,
      "../lib/format": format,
      "../lib/i18n": i18n,
      "../lib/ledger-events": {
        useLedgerRefresh: (_vault: string, run: () => void) => {
          refreshLedger = run;
        },
      },
      "../lib/metal-weight": require("../metal-weight"),
      "../lib/money": require("../money"),
      "../lib/recent-entry": {
        noteSavedEntry: (personId: string, entryId: string) => on.saved.push([personId, entryId]),
      },
      "../lib/record-view": require("../record-view"),
      "../lib/tabs/recording-mode": recording,
      "../lib/tally-account": account,
      "../lib/tally-change": require("../tally-change"),
      "../lib/tally-extras": require("../tally-extras"),
      "../lib/tally-form": tallyForm,
      "../lib/tally-save": save,
      "../lib/types": { ENTRY_NOTE_MAX_LENGTH: 500 },
      "../lib/use-signed-out": {
        useSignedOut: (shared: boolean) => shared && on.signedOut,
      },
      "../lib/use-vault-role": {
        peekVaultAction: () => on.rights.remove,
        useActiveVaultWriteCaps: () => ({
          role: "owner",
          resolved: true,
          canCreate: on.rights.create,
          canAmend: on.rights.amend,
          canDelete: on.rights.remove,
        }),
      },
      "./StockPicker": { useStockSelection },
      "./Toast": {
        queuePendingToast: (text: string, kind: string, action?: any) =>
          on.toasts.push({ text: plain(text), kind, action }),
      },
    },
    time,
  ).useTallyForm;
  const backs = new Set<() => boolean>();
  const typography = new Proxy({}, { get: () => ({}) });
  const TallyForm = compileUI(
    "../../components/TallyForm",
    {
      "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
      react: { ...hooks.react, useId: () => "accessory" },
      "@expo/vector-icons": { Ionicons: "Ionicons" },
      "expo-router": {
        useRouter: () => router,
        useFocusEffect: (run: () => void) => hooks.react.useEffect(run, [run]),
      },
      "react-native": {
        BackHandler: {
          addEventListener: (_name: string, run: () => boolean) => {
            backs.add(run);
            return { remove: () => backs.delete(run) };
          },
        },
        InputAccessoryView: "InputAccessoryView",
        Keyboard: { addListener: () => ({ remove: () => {} }), dismiss: () => {} },
        Platform: { OS: os },
        Pressable: "Pressable",
        ScrollView: "ScrollView",
        StyleSheet: { create: (styles: object) => styles, absoluteFill: {}, hairlineWidth: 1 },
        TextInput: "TextInput",
        View: "View",
        useWindowDimensions: () => ({ width, height, fontScale, scale: 3 }),
      },
      "react-native-safe-area-context": {
        SafeAreaView: "SafeAreaView",
        useSafeAreaFrame: () => ({ width, height }),
        useSafeAreaInsets: () => ({ top: 32, bottom: 16, left: 0, right: 0 }),
      },
      "../lib/bill-book-copy": require("../bill-book-copy"),
      "../lib/calculator-input": calculatorInput,
      "../lib/colors": require("../colors"),
      "../lib/currency": { currencyNeedsPrecisionHint: () => false },
      "../lib/direction": { rowDir: () => ({}), textDir: () => ({}), useIsRTL: () => false },
      "../lib/edit-text": words,
      "../lib/gold-checkout-intent": { goldCheckoutRoute: () => "/pro" },
      "../lib/i18n": i18n,
      "../lib/metal-weight": require("../metal-weight"),
      "../lib/pro": { usePro: () => ({ active: true, ready: true }) },
      "../lib/reduced-motion": { getReducedMotion: () => false },
      "../lib/tally-extras": require("../tally-extras"),
      "../lib/tally-form": tallyForm,
      "../lib/tokens": { radius: {}, space: {}, TOUCH_MIN: 44, typography },
      "./Button": { Button: "Button" },
      "./EntryCalculator": { EntryCalculator: "EntryCalculator" },
      "./EntryDateField": { EntryDateField: "EntryDateField" },
      "./EntrySaveBar": { EntrySaveBar: "EntrySaveBar" },
      "./EntryStock": { EntryStock: "EntryStock" },
      "./GoldFeatureButton": { GoldFeatureButton: "GoldFeatureButton" },
      "./MetalWeight": { MetalWeight: "MetalWeight" },
      "./RecordActions": {
        RecordActions: "RecordActions",
        recordBarButton: (button: { action: string }, onPress: () => void, more: object) => ({
          action: button.action,
          onPress,
          ...more,
        }),
      },
      "./RecordQuestion": { RecordQuestion: "RecordQuestion" },
      "./SearchKeyboardMotion": { AndroidKeyboardFrame: "AndroidKeyboardFrame" },
      "./SignInHere": { SignInHere: "SignInHere" },
      "./StockPicker": { StockPicker: "StockPicker" },
      "./TallyCustomerPanel": {
        TallyCustomerPanel: "TallyCustomerPanel",
        useCustomers: () => ({ list: on.people, failed: false, load: () => {} }),
      },
      "./TallyFormParts": Object.fromEntries(
        [
          "AmountField",
          "CustomerLine",
          "FormHeader",
          "FormNotice",
          "LineAboveSave",
          "MoreRow",
          "NoteBox",
          "SideTiles",
        ].map((name) => [name, name]),
      ),
      "./useTallyForm": { useTallyForm },
    },
    time,
  ).TallyForm;

  const entry = options.row ?? on.entry ?? on.rows[0];
  const first = account.firstAccount(on.vault, { entry, facts: on.facts, person: on.people[0] });
  assert.ok(first, "there is always a row to start from");
  const kept = drafts.readDraft<any>(on.vault, entry.id, "tally")?.value ?? null;
  const reads: boolean[] = [];
  const props = {
    first,
    mode,
    vaultId: on.vault,
    draft: mode === "again" ? kept : null,
    read: (fresh: boolean) => {
      reads.push(fresh);
      return account.readTallyAccount(
        on.vault,
        entry.id,
        { entry, facts: on.facts, person: on.people[0] },
        fresh,
      );
    },
    onClose: router.back,
  };
  const render = () => hooks.render(() => TallyForm(props));
  const find = (type: string) => nodes(hooks.tree).find((node) => node.type === type);
  const get = (type: string) => {
    const node = find(type);
    assert.ok(node, `there is a ${type}`);
    return node.props;
  };
  async function settle() {
    for (let i = 0; i < 4; i++) {
      await settleUI();
      render();
    }
  }
  render();
  return {
    hooks,
    reads,
    drafts,
    render,
    settle,
    find,
    get,
    has: (type: string) => !!find(type),
    /** Lets the time pass that a timer of this length waits for. */
    after: async (delay: number) => {
      for (const [id, timer] of [...clock]) {
        if (timer.delay !== delay) continue;
        clock.delete(id);
        timer.run();
      }
      await settle();
    },
    refresh: async () => {
      refreshLedger();
      await settle();
    },
    pressBack: () => {
      const handled = [...backs].at(-1)?.();
      render();
      return handled;
    },
    amount: (text: string) => {
      get("AmountField").onDraft(calculatorInput.calculatorDraft(text));
      render();
    },
    key: (name: Parameters<typeof calculatorInput.calculatorKey>[1]) => {
      const { draft } = get("EntryCalculator");
      get("EntryCalculator").onChange(calculatorInput.calculatorKey(draft, name));
      render();
    },
    side: (side: "gave" | "received") => {
      get("SideTiles").onChange(side);
      render();
    },
    note: (text: string) => {
      get("NoteBox").onChange(text);
      render();
    },
    date: (date: number) => {
      get("EntryDateField").onChange(date);
      render();
    },
    customer: async (id: string) => {
      get("CustomerLine").onChange();
      render();
      const { name } = on.people.find((item) => item.id === id)!;
      get("TallyCustomerPanel").onPick({ id, name });
      await settle();
    },
    /** The sentences above Save. */
    lines: () => {
      const { lines, problem } = get("LineAboveSave");
      return problem ? [`! ${plain(problem)}`] : lines.map((line: any) => plain(line.text));
    },
    button: () => {
      const { label, disabled, loading, variant } = get("Button");
      return { label, disabled, loading, variant };
    },
    press: async () => {
      get("Button").onPress();
      await settle();
    },
    /** Presses it like a finger does: not at all while it is off. */
    save: async () => {
      if (!get("Button").disabled) get("Button").onPress();
      await settle();
    },
    end: () => find("RecordActions")?.props.end ?? null,
    question: () => get("RecordQuestion").question,
    answer: async (yes: boolean) => {
      const { question, onConfirm, onKeep } = get("RecordQuestion");
      assert.ok(question, "a question is open");
      if (yes) onConfirm(question);
      else onKeep();
      await settle();
    },
    writes: () => on.writes.filter(([name]) => !name.startsWith("limit")),
    unmount: () => hooks.unmount(),
  };
}
export { deferred, plain, words };
