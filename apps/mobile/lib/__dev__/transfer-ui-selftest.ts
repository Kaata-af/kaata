import assert from "node:assert/strict";
import { ltrIsolate } from "../bidi";
import { editCopy } from "../edit-copy";
import { formatMinorAmount, formatMoneyAmount } from "../money";
import { NO_FACTS, undoTransferQuestion, type PeerFact } from "../record-view";
import { transferCopy } from "../transfer-copy";
import {
  movableCurrency,
  plainTransferNote,
  readTransferFill,
  shownTransferNote,
  transferAgain,
  transferParams,
  type TransferParams,
} from "../transfer-fill";
import { transferNote, type TransferAccount, type TransferDraft } from "../transfer-model";
import type { Entry, PersonWithBalance } from "../types";
import { moneyBackFixture } from "./money-back-fixture";
import { compileUI, deferred, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

class TransferError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

function fixture(
  locale: TransferDraft["locale"] = "en",
  currencies = ["AFN", "USD", "XAU"],
  conversion = false,
  params: TransferParams = conversion
    ? { convert: "a", currency: "USD" }
    : { from: "a", currency: "USD" },
) {
  const hooks = uiHooks();
  const copy = transferCopy[locale];
  const state = {
    account: "owner",
    canCreate: true,
    canAddPerson: true,
    routes: [] as unknown[],
    dismissed: [] as unknown[],
    pending: false,
    warning: false,
    accounts: [
      { id: "a", name: "Ahmad", balances: { USD: -12, AFN: 200 } },
      { id: "b", name: "Maryam", phone: "+93700123456", balances: { USD: 8.25, AFN: 100 } },
      { id: "c", name: "Sara", balances: { USD: 0 } },
    ] as TransferAccount[],
  };
  const commits: { draft: TransferDraft; reviewed: { from: number; to: number } }[] = [];
  const messages: string[] = [];
  const gate = deferred<void>();
  let back = 0;
  let refresh = () => {};
  const noSubscription = () => ({ remove() {} });
  const Screen = compileUI("../../app/transfer", {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "expo-router": {
      Redirect: "Redirect",
      Stack: { Screen: "StackScreen" },
      useRouter: () => ({
        back: () => back++,
        push: (route: unknown) => state.routes.push(route),
        dismissTo: (route: unknown) => state.dismissed.push(route),
      }),
      useLocalSearchParams: () => params,
      useFocusEffect: (fn: () => void | (() => void)) => hooks.react.useEffect(fn, [fn]),
    },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "react-native": {
      AppState: { addEventListener: noSubscription },
      BackHandler: { addEventListener: noSubscription },
      Keyboard: { dismiss() {} },
      Platform: { OS: "ios" },
      ActivityIndicator: "Spinner",
      KeyboardAvoidingView: "Keyboard",
      FlatList: "List",
      View: "View",
      Text: "Text",
      ScrollView: "ScrollView",
      Pressable: "Pressable",
      useWindowDimensions: () => ({ width: locale === "en" ? 390 : 320, fontScale: 1 }),
      StyleSheet: { create: (styles: unknown) => styles },
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "../components/MoneyPaper": { MoneyPaper: "MoneyPaper" },
    "../components/Button": { Button: "Button" },
    "../components/CalendarDayPicker": { CalendarDayPicker: "Calendar" },
    "../components/CurrencySelector": { CurrencySelector: "Currency" },
    "../components/EmptyState": { EmptyState: "Empty" },
    "../components/FormField": { FormField: "Input" },
    "../components/useFieldProblem": compileUI("../../components/useFieldProblem", { react: hooks.react }),
    "../components/useMoneyBack": moneyBackFixture(hooks).module,
    "../components/SettingsScreen": { ScreenHeader: "Header" },
    "../components/Toast": { useToast: () => ({ push: (m: string) => messages.push(m) }) },
    "../lib/auth": { captureCurrentSession: async () => ({ accountId: state.account }) },
    "../lib/calendar": { useCalendar: () => "gregory" },
    "../lib/colors": require("../colors"),
    "../lib/currency": {
      getCurrencyLabel: (code: string) =>
        require("../currency-catalog").getCurrencyUnitForLocale(code, locale),
      hasCurrencyChoice: (value: string, options: string[]) =>
        options.some((code) => code !== value),
      getEnabledCurrencies: async () => currencies,
      getCurrentCurrencyCode: () => "AFN",
    },
    "../lib/customer-picker-search": require("../customer-picker-search"),
    "../lib/customer-reference": compileUI("../customer-reference", {
      "./edit-text": require("./edit-words-fixture").editWords(locale),
      "./direction": { ltrIsolate },
    }),
    "../lib/db-tx": {
      getActiveVaultIdSyncMaybe: () => "book",
      getAccountIdSync: () => state.account,
      isLimitedVault: () => false,
      onAccountIdentityChanged: () => () => {},
      onLimitedAccessChanged: () => () => {},
    },
    "../lib/direction": {
      bidiIsolate: String,
      ltrIsolate: String,
      rowDir: () => ({}),
      textDir: () => ({}),
      useIsRTL: () => locale !== "en",
    },
    "../lib/entry-date": require("../entry-date"),
    "../lib/format": {
      formatAmount: formatMoneyAmount,
      formatDate: (d: number) => new Date(d).toDateString(),
    },
    "../lib/i18n": { t: (s: string) => s, getLocale: () => locale },
    "../lib/ledger-events": {
      useLedgerRefresh: (_: unknown, cb: () => void) => {
        refresh = cb;
      },
    },
    "../lib/money": require("../money"),
    "../lib/pro": { usePro: () => ({ account: state.account }) },
    "../lib/receipt-method": require("../receipt-method"),
    "../lib/tokens": { space: {}, radius: {}, typography: {}, TOUCH_MIN: 44 },
    "../lib/from-to": require("../from-to"),
    "../lib/transfer-copy": { transferCopy },
    "../lib/transfer-fill": require("../transfer-fill"),
    "../lib/use-vault-role": { useActiveVaultWriteCaps: () => ({ ...state, resolved: true }) },
    "../lib/transfer-model": require("../transfer-model"),
    "../lib/transfers": {
      TransferError,
      readTransferAccounts: async () => ({
        accounts: structuredClone(state.accounts),
        canCreate: state.canCreate,
      }),
      transferCreditWarning: async () => state.warning,
      createTransfer: async (
        _: unknown,
        vault: string,
        draft: TransferDraft,
        reviewed: { from: number; to: number },
      ) => {
        assert.equal(vault, "book");
        commits.push({ draft, reviewed });
        await gate.promise;
        return { transferId: "paired", pending: state.pending };
      },
    },
  }).default;
  const render = () =>
    hooks.render(() => {
      const gate = Screen();
      return typeof gate.type === "function" ? gate.type(gate.props) : gate;
    });
  const flush = async () => {
    await settleUI();
    render();
  };
  const get = (type: string, index = 0) =>
    nodes(hooks.tree).filter((n) => n.type === type)[index].props;
  const id = (testID: string) => nodes(hooks.tree).find((n) => n.props.testID === testID)?.props;
  const text = () =>
    nodes(hooks.tree)
      .filter((n) => n.type === "Text")
      .map((n) => n.props.children)
      .flat()
      .join(" ");
  const select = () => {
    id("transfer-to")!.onPress();
    render();
    assert.deepEqual(
      get("List").data.map((a: TransferAccount) => a.id),
      ["b", "c"],
    );
    get("Input").onChangeText("sar");
    render();
    assert.equal(get("List").data[0].id, "c");
    get("Input").onChangeText("۰۷۰۰۱۲۳۴۵۶");
    render();
    const list = get("List");
    assert.equal(list.data.length, 1);
    assert.equal(list.data[0].id, "b");
    list.renderItem({ item: list.data[0] }).props.onPress();
    render();
  };
  const enter = (s: string) => {
    id("transfer-from-amount")!.onChangeText(s);
    render();
  };
  const review = async () => {
    assert.equal(get("Button").label, copy.review);
    assert.equal(get("Button").disabled, false);
    await get("Button").onPress();
    await flush();
    assert.equal(get("Button").label, copy.confirm);
    assert.equal(commits.length, 0);
  };
  return {
    hooks,
    copy,
    state,
    commits,
    messages,
    gate,
    get,
    id,
    text,
    flush,
    select,
    enter,
    review,
    render,
    reload: async () => {
      refresh();
      await flush();
    },
    ready: async () => {
      render();
      await flush();
    },
    backs: () => back,
  };
}

/** The other customer of an opened transfer. Who may see it, and when it is read,
 * is decided in lib/entry-facts.ts, before the row is drawn. */
function peerDetails() {
  for (const locale of ["en", "fa", "ps"] as const) {
    const { TransferPeerDetails } = compileUI("../../components/TransferPeerDetails", {
      "react/jsx-runtime": { jsx, jsxs: jsx },
      "react-native": { Text: "Text", StyleSheet: { create: (s: unknown) => s } },
      "../lib/colors": require("../colors"),
      "../lib/currency": { getCurrencyLabel: (code: string) => code },
      "../lib/direction": {
        bidiIsolate: String,
        ltrIsolate: String,
        textDir: () => ({}),
        useIsRTL: () => locale !== "en",
      },
      "../lib/money": { formatMinorAmount },
      "../lib/tokens": { space: {}, typography: {} },
    });
    const line = TransferPeerDetails({
      peer: { personId: "b", name: "Maryam", minor: 123_450, currency: "AFN", same: false },
    });
    assert.equal([line.props.children].flat(Infinity).join(""), "Maryam · 1,234.50 AFN");
  }
}

function checkTexts() {
  // These stand in saved notes, on phones and in backups. They never change.
  assert.deepEqual(
    (["en", "fa", "ps"] as const).map((locale) => {
      const copy = transferCopy[locale];
      return [copy.transferOut, copy.transferIn, copy.convertFrom, copy.convertTo];
    }),
    [
      ["Transfer out", "Transfer in", "Original currency", "Replacement currency"],
      ["انتقال از حساب", "انتقال به حساب", "واحد پول اصلی", "واحد پول جدید"],
      ["له حسابه لېږد", "حساب ته لېږد", "اصلي اسعار", "نوي اسعار"],
    ],
  );
  for (const locale of ["en", "fa", "ps"] as const) {
    const copy: Record<string, string> = transferCopy[locale];
    assert.deepEqual(Object.keys(copy).sort(), Object.keys(transferCopy.en).sort(), locale);
    // The way to undo is named with the word on its button.
    assert.ok(copy.reverseHint.includes(editCopy[locale].undoTransfer), locale);
    for (const [key, text] of Object.entries(copy)) {
      assert.equal(text, text.trim(), `${locale}, ${key}`);
      assert.doesNotMatch(text, /[—–]| {2}|\.\.\./, `${locale}, ${key}`);
      if (locale !== "en") assert.doesNotMatch(text, /[,;?]/, `${locale}, ${key}`);
    }
  }
}

const day = new Date(2026, 10, 3, 9, 30).getTime();
const tally = (more: Partial<Entry>) =>
  ({
    id: "leg",
    type: "debt",
    amount_afn: 1_250.5,
    currency: "AFN",
    note: null,
    created_at: day,
    transfer_id: "paired",
    transfer_side: "from",
    ...more,
  }) as Entry;
const maryam: PeerFact = {
  personId: "b",
  name: "Maryam",
  minor: 125_050,
  currency: "AFN",
  same: false,
};

/** What the two buttons of an opened transfer put into the page. */
function checkAgain() {
  const again = (entry: Entry, peer: PeerFact) => transferAgain(entry, peer, "a", "recordAgain");
  const turned = (entry: Entry, peer: PeerFact) => transferAgain(entry, peer, "a", "newTransfer");
  const one = { amount: "1250.5", currency: "AFN", returnTo: "a" };

  assert.deepEqual(again(tally({}), maryam), { from: "a", to: "b", ...one, date: String(day) });
  assert.deepEqual(
    again(tally({ transfer_side: "to", type: "payment" }), maryam),
    { from: "b", to: "a", ...one, date: String(day) },
    "From the other customer's page it is the same transfer",
  );
  // The way back, today.
  assert.deepEqual(turned(tally({}), maryam), { from: "b", to: "a", ...one });
  assert.deepEqual(turned(tally({ transfer_side: "to" }), maryam), { from: "a", to: "b", ...one });

  // Two currencies: every amount keeps its own.
  const dollars: PeerFact = { ...maryam, minor: 1_825, currency: "USD" };
  assert.deepEqual(again(tally({}), dollars), {
    from: "a",
    to: "b",
    amount: "1250.5",
    currency: "AFN",
    toAmount: "18.25",
    toCurrency: "USD",
    date: String(day),
    returnTo: "a",
  });
  assert.deepEqual(turned(tally({}), dollars), {
    from: "b",
    to: "a",
    amount: "18.25",
    currency: "USD",
    toAmount: "1250.5",
    toCurrency: "AFN",
    returnTo: "a",
  });

  // One customer whose balance changed its currency starts at what it was before.
  const own: PeerFact = { ...dollars, personId: "a", name: "Ahmad", same: true };
  const converted = { convert: "a", date: String(day), returnTo: "a" };
  const outOf = { amount: "1250.5", currency: "AFN", toAmount: "18.25", toCurrency: "USD" };
  const into = { amount: "18.25", currency: "USD", toAmount: "1250.5", toCurrency: "AFN" };
  assert.deepEqual(again(tally({}), { ...own, first: false }), { ...converted, ...outOf });
  assert.deepEqual(again(tally({}), { ...own, first: true }), { ...converted, ...into });
  assert.deepEqual(again(tally({}), own), { ...converted, ...outOf });
  assert.deepEqual(again(tally({ transfer_side: "to" }), own), { ...converted, ...into });

  // Only what the person wrote comes along, never the label and number in front.
  for (const locale of ["en", "fa", "ps"] as const) {
    for (const exchangeSource of [undefined, "from", "to"] as const) {
      for (const side of ["from", "to"] as const) {
        for (const text of ["", "remittance · part 2\nsecond line"]) {
          const stored = transferNote(
            "0a1b2c3d-4e5f-6071-8293-a4b5c6d7e8f9",
            side,
            text,
            locale,
            exchangeSource,
          );
          assert.notEqual(stored, text);
          // A row names the other customer, in the language of the app, whoever wrote it.
          for (const reader of ["en", "fa", "ps"] as const) {
            const copy = transferCopy[reader];
            const other = "\u2068Maryam\u2069";
            const shown = exchangeSource
              ? [exchangeSource === side ? copy.convertFrom : copy.convertTo]
              : [copy.title, other];
            assert.equal(
              shownTransferNote(stored, "Maryam", reader),
              [...shown, text].filter(Boolean).join(" · "),
            );
          }
          assert.equal(plainTransferNote(stored), text, stored);
        }
      }
    }
  }
  assert.equal(plainTransferNote("  Transfer out of the shop "), "Transfer out of the shop");
  assert.equal(plainTransferNote("Transfer out #12"), "Transfer out #12");
  assert.equal(plainTransferNote(null), "");
  assert.equal(shownTransferNote("Transfer out #12", "Maryam", "en"), "Transfer out #12");
  assert.equal(shownTransferNote(null, "Maryam", "en"), null);

  // A link that carries less, or nonsense, never invents an amount or a currency.
  const empty = { currency: "", text: "" };
  assert.deepEqual(readTransferFill({ from: "a", currency: "USD" }), {
    conversion: false,
    moving: false,
    from: { id: "a", ...empty },
    to: { id: "", ...empty },
    note: "",
    day: null,
  });
  assert.deepEqual(readTransferFill({ move: "a", to: "b", currency: "USD" }), {
    conversion: false,
    moving: true,
    from: { id: "a", ...empty },
    to: { id: "", ...empty },
    note: "",
    day: null,
  });
  assert.deepEqual(readTransferFill({ from: "a", to: "b", amount: "5" }).from, {
    id: "a",
    ...empty,
  });
  assert.deepEqual(
    readTransferFill({ from: "a", to: "a", amount: "5", currency: "AFN" }).to,
    { id: "", currency: "AFN", text: "", currencyChosen: true },
    "Never the same customer on both sides",
  );
  for (const amount of ["-5", "0", "1.234", "abc", "", "1e5"])
    assert.equal(readTransferFill({ from: "a", amount, currency: "AFN" }).from.text, "", amount);
  for (const date of ["", "abc", "-1", "1.5", "99999999999999999"])
    assert.equal(readTransferFill({ from: "a", date }).day, null, date);
  // A round trip through the route keeps the exact amount, up to the largest there is.
  const large = transferParams(
    { personId: "a", minor: 999_999_999_999, currency: "AFN" },
    { personId: "b", minor: 1, currency: "USD" },
  );
  assert.deepEqual([large.amount, large.toAmount], ["9999999999.99", "0.01"]);
  assert.equal(readTransferFill(large).from.text, "9999999999.99");
  assert.equal(readTransferFill(large).to.text, "0.01");
}

async function checkFilled() {
  const amounts = (f: ReturnType<typeof fixture>) =>
    ["transfer-from-amount", "transfer-to-amount"].map((testID) => f.id(testID)?.value);
  const people = (f: ReturnType<typeof fixture>) =>
    ["transfer-from", "transfer-to"].map(
      (testID) => f.id(testID)!.accessibilityValue?.text.split(" · ")[0],
    );
  const note = "Transfer out #0A1B2C3D4E5F · remittance";

  for (const locale of ["en", "fa", "ps"] as const) {
    // Record again: everything stands there, and nothing is written before Review.
    const f = fixture(
      locale,
      undefined,
      false,
      transferAgain(tally({ note }), maryam, "a", "recordAgain"),
    );
    await f.ready();
    assert.deepEqual(people(f), ["Ahmad", "Maryam"]);
    assert.deepEqual(amounts(f), ["1250.5", undefined]);
    assert.deepEqual([f.get("Currency").value, f.get("Currency", 1).value], ["AFN", "AFN"]);
    assert.equal(f.get("Input", 1).value, "remittance");
    assert.ok(f.text().includes(new Date(day).toDateString()));
    await f.reload();
    assert.deepEqual(amounts(f), ["1250.5", undefined], "Reading again changes nothing");
    await f.review();
    assert.deepEqual(f.state.dismissed, []);
    f.gate.resolve();
    await f.get("Button").onPress();
    const { occurredAtMs, ...draft } = f.commits[0].draft;
    assert.equal(new Date(occurredAtMs).toDateString(), new Date(day).toDateString());
    assert.deepEqual(draft, {
      locale,
      fromId: "a",
      toId: "b",
      fromAmount: 1_250.5,
      toAmount: 1_250.5,
      fromCurrency: "AFN",
      toCurrency: "AFN",
      note: "remittance",
    });
    assert.deepEqual(f.state.dismissed, [{ pathname: "/person/[id]", params: { id: "a" } }]);
    f.hooks.unmount();
  }

  // New transfer: from the other customer back, in two currencies, today.
  const dollars: PeerFact = { ...maryam, minor: 1_825, currency: "USD" };
  const back = fixture(
    "en",
    undefined,
    false,
    transferAgain(tally({}), dollars, "a", "newTransfer"),
  );
  await back.ready();
  assert.deepEqual(people(back), ["Maryam", "Ahmad"]);
  assert.deepEqual(amounts(back), ["18.25", "1250.5"]);
  assert.ok(back.text().includes(new Date().toDateString()));
  // It is a draft like any other: every value can be changed.
  back.id("transfer-to")!.onPress();
  back.render();
  const list = back.get("List");
  assert.deepEqual(
    list.data.map((item: TransferAccount) => item.id),
    ["a", "c"],
  );
  list.renderItem({ item: list.data[1] }).props.onPress();
  back.render();
  assert.deepEqual(people(back), ["Maryam", "Sara"]);
  assert.deepEqual(amounts(back), ["18.25", "1250.5"], "Another customer keeps the amounts");
  back.get("Currency", 1).onChange("XAU");
  back.render();
  assert.deepEqual(amounts(back), ["18.25", ""], "Another currency never keeps an amount");
  await back.get("Button").onPress();
  back.render();
  assert.equal(back.id("transfer-to-amount")!.error, "entry.invalidAmount");
  back.id("transfer-to-amount")!.onChangeText("2");
  back.render();
  await back.review();
  back.get("Header").onBack();
  back.render();
  assert.deepEqual(amounts(back), ["18.25", "2"]);
  back.get("Header").onBack();
  back.render();
  assert.equal(back.get("ConfirmDialog").emphasizeCancel, true);
  back.get("ConfirmDialog").onCancel();
  back.render();
  assert.deepEqual(amounts(back), ["18.25", "2"]);
  back.hooks.unmount();

  // One balance changed to another currency.
  const convert = fixture(
    "en",
    ["AFN", "USD"],
    true,
    transferAgain(
      tally({}),
      { ...dollars, personId: "a", name: "Ahmad", same: true, first: true },
      "a",
      "recordAgain",
    ),
  );
  convert.state.accounts = [{ id: "a", name: "Ahmad", balances: { USD: 40 } }];
  await convert.ready();
  assert.equal(convert.get("Header").title, convert.copy.convert);
  assert.deepEqual(
    [convert.get("Currency").value, convert.get("Currency", 1).value],
    ["USD", "AFN"],
  );
  assert.deepEqual(amounts(convert), ["18.25", "1250.5"]);
  await convert.review();
  convert.hooks.unmount();

  // Without an amount in the link, a conversion still starts in two currencies.
  const plain = fixture("en", ["AFN", "USD"], true);
  await plain.ready();
  assert.deepEqual([plain.get("Currency").value, plain.get("Currency", 1).value], ["USD", "AFN"]);
  plain.hooks.unmount();

  // The currency was switched off since: the amount keeps it, and can't be saved so.
  const off = fixture(
    "en",
    ["USD", "XAU"],
    false,
    transferAgain(tally({}), maryam, "a", "recordAgain"),
  );
  await off.ready();
  assert.deepEqual(amounts(off), ["1250.5", undefined]);
  assert.equal(off.get("Currency").value, "AFN");
  assert.ok(off.id("transfer-from-amount")!.label.includes("AFN"));
  assert.ok(off.text().includes("entry.currency.disabled"));
  assert.equal(off.get("Button").disabled, true);
  off.get("Currency").onChange("USD");
  off.render();
  off.get("Currency", 1).onChange("USD");
  off.render();
  assert.deepEqual(amounts(off), ["", undefined]);
  off.enter("7");
  assert.equal(off.get("Button").disabled, false);
  off.hooks.unmount();

  // The other customer is shared by now, or gone: it says so and picks nobody else.
  const gone = fixture(
    "en",
    undefined,
    false,
    transferAgain(tally({}), maryam, "a", "recordAgain"),
  );
  gone.state.accounts.splice(1, 1);
  await gone.ready();
  assert.deepEqual(people(gone), ["Ahmad", undefined]);
  assert.ok(gone.text().includes(gone.copy.shared));
  assert.equal(gone.get("Button").disabled, true);
  gone.hooks.unmount();
}

/** Who gets the action in the menu on Home, and in which currency. */
function checkMovable() {
  const person = (more: Partial<PersonWithBalance>) =>
    ({ id: "a", name: "Ahmad", balance: 0, currency: "AFN", ...more }) as PersonWithBalance;
  const rows = (...list: Partial<PersonWithBalance>[]) =>
    person({ currency_balances: list.map(person) });
  const of = (
    who: PersonWithBalance,
    preferred: (string | null)[] = ["AFN"],
    enabled?: string[],
  ) => movableCurrency(who, "AFN", preferred, enabled);
  assert.equal(of(person({ balance: 5 })), "AFN");
  assert.equal(of(person({ balance: -5, currency: undefined })), "AFN");
  assert.equal(of(person({})), null, "Nothing stands open");
  const two = rows({ balance: 5 }, { balance: -3, currency: "USD" });
  assert.equal(of(two), "AFN");
  assert.equal(of(two, ["USD", "AFN"]), "USD", "The currency the list is filtered by");
  assert.equal(of(two, ["EUR", null]), "AFN");
  assert.equal(of(rows({}, { balance: -3, currency: "USD" })), "USD", "Never a settled currency");
  assert.equal(of(two, ["AFN"], ["USD"]), "USD", "Never a currency that is switched off");
  assert.equal(of(person({ balance: 5 }), ["AFN"], ["USD"]), null);
  // Shared or invited in one currency is shared; a period that ended is not.
  assert.equal(of(rows({ balance: 5 }, { currency: "USD", tab_id: "t" })), null);
  assert.equal(of(person({ balance: 5, tab_id: "t", tab_closed_at: null })), null);
  assert.equal(of(person({ balance: 5, tab_id: "t", tab_closed_at: 9 })), "AFN");
  assert.equal(of(person({ balance: 5, tab_id: "t", tab_closed_at: 9, tab_close_pending: 1 })), null);
  assert.equal(of(person({ balance: 5, tab_unsynced: 1 })), null, "Not all of it is here yet");
}

/** From the menu on Home: the balance of one customer goes to another. Whoever owed
 * owes less afterwards, never more, and the currency stays. */
async function checkMove() {
  for (const locale of ["en", "fa", "ps"] as const) {
    for (const owes of [true, false]) {
      const f = fixture(locale, undefined, false, { move: "a", currency: owes ? "AFN" : "USD" });
      // The other customer usually works in dollars. That changes nothing here.
      f.state.accounts[1].currency = owes ? "USD" : "AFN";
      await f.ready();
      assert.equal(f.get("Header").title, f.copy.move);
      assert.ok(f.text().includes(owes ? f.copy.moveDebt : f.copy.moveCredit));
      // A debt is received from the first customer and given to the other one, as the two
      // saved tallies say it. Only money the shop owes goes "from" one "to" the other.
      const words = owes ? [f.copy.received, f.copy.gave] : [f.copy.from, f.copy.to];
      const label = (side: string) => nodes(f.id("transfer-" + side)!.children)
        .find((node) => node.type === "Text")!.props.children;
      assert.deepEqual([label("from"), label("to")], words);
      assert.equal(f.id("transfer-from")!.accessibilityLabel, words[0]);
      assert.equal(f.id("transfer-swap"), undefined);
      f.id("transfer-from")!.onPress && assert.equal(f.id("transfer-from")!.disabled, true);
      const selectors = () => nodes(f.hooks.tree).filter((node) => node.type === "Currency");
      assert.equal(selectors().length, 1, "One currency for both");
      assert.deepEqual(selectors()[0].props.allowedCurrencies, ["AFN", "USD"], "Only open ones");
      const most = owes ? 200 : 12;
      f.id("transfer-convert-all")!.onPress();
      f.render();
      assert.equal(f.id("transfer-from-amount")!.value, String(most));
      f.select();
      assert.equal(f.id("transfer-to-amount"), undefined, "One amount, nothing is converted");
      assert.equal(selectors()[0].props.value, owes ? "AFN" : "USD");
      f.enter(String(most + 1));
      await f.get("Button").onPress();
      f.render();
      assert.equal(f.id("transfer-from-amount")!.error, f.copy.moveAmount);
      f.enter("10");
      await f.review();
      const text = f.text();
      const at = (name: string) => text.indexOf(name);
      assert.ok(at("Ahmad") >= 0 && at("Ahmad") < at("Maryam"), "The first customer first");
      const [first, second] = nodes(f.hooks.tree)
        .filter((node) => node.type === "MoneyPaper")
        .map((card) => JSON.stringify(nodes(card).filter((node) => node.type === "Text")));
      assert.ok(first.includes("Ahmad") && first.includes(owes ? f.copy.received : f.copy.gave));
      assert.ok(second.includes("Maryam") && second.includes(owes ? f.copy.gave : f.copy.received));
      for (const [card, word] of [[first, f.copy.from], [second, f.copy.to]])
        assert.equal(card.includes(word + " · "), !owes, "No direction for a debt");
      f.gate.resolve();
      await f.get("Button").onPress();
      const { occurredAtMs, note, ...draft } = f.commits[0].draft;
      assert.ok(occurredAtMs > 0);
      assert.equal(note, "");
      const currency = owes ? "AFN" : "USD";
      assert.deepEqual(draft, {
        locale,
        // "I gave" makes the other customer owe, "I received" relieves this one.
        ...(owes ? { fromId: "b", toId: "a" } : { fromId: "a", toId: "b" }),
        fromAmount: 10,
        toAmount: 10,
        fromCurrency: currency,
        toCurrency: currency,
      });
      assert.deepEqual(f.commits[0].reviewed, owes ? { from: 100, to: 200 } : { from: -12, to: 8.25 });
      assert.equal(f.backs(), 1, "Back to Home");
      // A debt goes to the other customer, but its two tallies are those of a transfer the
      // other way round. So nothing said about them afterwards may name a direction.
      const names = { a: "Ahmad", b: "Maryam" } as Record<string, string>;
      for (const side of ["from", "to"] as const) {
        const [own, other] = side === "from" ? [draft.fromId, draft.toId] : [draft.toId, draft.fromId];
        const tally = { id: "t", type: side === "from" ? "debt" : "payment", amount_afn: 10, currency,
          transfer_id: "pair", transfer_side: side } as unknown as Entry;
        const peer = { personId: other, name: names[other], same: false, minor: 1000, currency };
        const { body } = undoTransferQuestion(tally, { ...NO_FACTS, peer }, names[own]);
        assert.deepEqual(body, [{ key: "undoTransferBody", values: {
          amount: { money: { minor: 1000, currency } },
          name: { text: names[own] },
          other: { text: names[other] },
        } }]);
      }
      for (const key of ["undoTransferBody", "transferWith"] as const)
        assert.doesNotMatch(editCopy[locale][key], /\b(from|to) \{|(^| )(از|به|له) \{|\} ته/, key);
      f.hooks.unmount();
    }
  }
  // Another currency of the same customer: the amount goes, both sides change.
  const other = fixture("en", undefined, false, { move: "a", currency: "AFN" });
  await other.ready();
  other.enter("5");
  other.get("Currency").onChange("USD");
  other.render();
  assert.equal(other.id("transfer-from-amount")!.value, "");
  assert.ok(other.text().includes(other.copy.moveCredit));
  other.hooks.unmount();
  // Settled or shared since the menu was open.
  for (const [accounts, words] of [
    [[{ id: "a", name: "Ahmad", balances: { AFN: 0 } }], "moveNothing"],
    [[], "moveShared"],
  ] as const) {
    const f = fixture("en", undefined, false, { move: "a", currency: "AFN" });
    f.state.accounts = [...accounts, ...f.state.accounts.slice(1)] as TransferAccount[];
    await f.ready();
    assert.equal(f.get("Empty").title, f.copy[words]);
    f.hooks.unmount();
  }
}

async function main() {
  for (const outstanding of [200, -200]) {
    const f = fixture("en", ["AFN", "USD"], true);
    f.state.accounts = [{ id: "a", name: "Ahmad", balances: { USD: outstanding } }];
    await f.ready();
    assert.equal(f.get("Header").title, f.copy.convert);
    f.enter("201");
    f.id("transfer-to-amount")!.onChangeText("6500");
    f.render();
    await f.get("Button").onPress();
    f.render();
    assert.ok(f.text().includes(f.copy.convertAmount));
    f.enter("200");
    await f.review();
    f.gate.resolve();
    await f.get("Button").onPress();
    assert.equal(f.commits.length, 1);
    const { fromId, toId, fromCurrency, toCurrency, exchangeSource } = f.commits[0].draft;
    assert.equal(fromId, toId);
    assert.deepEqual(
      [fromCurrency, toCurrency, exchangeSource],
      outstanding > 0 ? ["AFN", "USD", "to"] : ["USD", "AFN", "from"],
    );
    f.hooks.unmount();
  }
  const single = fixture("en", ["AFN"]);
  await single.ready();
  assert.ok(!nodes(single.hooks.tree).some((node) => node.type === "Currency"));
  assert.equal(single.id("transfer-from-amount")!.label, "Amount (AFN)");
  single.select();
  single.enter("5");
  await single.review();
  assert.ok(single.text().includes("AFN"));
  single.hooks.unmount();

  const metals = fixture();
  await metals.ready();
  assert.deepEqual(metals.get("Currency").allowedCurrencies, ["AFN", "USD", "XAU"]);
  metals.hooks.unmount();
  peerDetails();
  checkTexts();
  checkAgain();
  await checkFilled();
  checkMovable();
  await checkMove();
  for (const locale of ["en", "fa", "ps"] as const) {
    const f = fixture(locale);
    await f.ready();
    assert.equal(f.get("Currency").value, "USD");
    assert.equal(f.id("transfer-from")!.accessibilityValue.text, "Ahmad · " + editCopy[locale].noPhoneInList);
    f.select();
    f.enter("10.001");
    await f.get("Button").onPress();
    f.render();
    assert.equal(f.id("transfer-from-amount")!.error, "entry.invalidAmount");
    f.enter("۱۰٫۲۵");
    assert.equal(f.id("transfer-to-amount"), undefined, "One amount in the same currency");
    f.id("transfer-swap")!.onPress();
    f.render();
    assert.equal(
      f.id("transfer-from")!.accessibilityValue.text,
      "Maryam · " + ltrIsolate("+93700123456"),
    );
    assert.equal(f.id("transfer-from-amount")!.value, "۱۰٫۲۵");
    f.id("transfer-swap")!.onPress();
    f.render();
    f.get("Input", 1).onChangeText("  remittance  ");
    f.render();
    await f.review();
    assert.ok(f.text().includes(editCopy[locale].noPhoneInList));
    assert.ok(f.text().includes(ltrIsolate("+93700123456")));
    assert.ok(f.text().includes("−1.75\u00a0USD"));
    assert.ok(f.text().includes("−2\u00a0USD"));
    assert.ok(f.text().includes(f.copy.reverseHint));
    f.get("Header").onBack();
    f.render();
    f.get("Currency", 1).onChange("AFN");
    f.render();
    await f.get("Button").onPress();
    f.render();
    assert.equal(f.id("transfer-to-amount")!.error, "entry.invalidAmount", "No guessed conversion");
    f.id("transfer-to-amount")!.onChangeText("717.50");
    f.render();
    assert.ok(f.text().includes("1 USD ≈ 70 AFN"));
    f.state.warning = true;
    f.state.pending = locale !== "en";
    await f.review();
    assert.ok(f.text().includes(f.copy.creditWarning));
    assert.ok(f.text().includes("−617.50\u00a0AFN"));
    const confirm = f.get("Button").onPress;
    const once = confirm();
    await confirm();
    await settleUI();
    assert.equal(f.commits.length, 1);
    assert.deepEqual(f.commits[0].reviewed, { from: -12, to: 100 });
    const { occurredAtMs, ...draft } = f.commits[0].draft;
    assert.ok(occurredAtMs > 0);
    assert.deepEqual(draft, {
      fromId: "a",
      toId: "b",
      fromAmount: 10.25,
      toAmount: 717.5,
      fromCurrency: "USD",
      toCurrency: "AFN",
      locale,
      note: "remittance",
    });
    f.gate.resolve();
    await once;
    await confirm();
    assert.equal(f.commits.length, 1);
    assert.equal(f.backs(), 1);
    assert.deepEqual(f.messages, [f.state.pending ? f.copy.pending : f.copy.saved]);
    f.hooks.unmount();
  }
  const namesakes = fixture("fa");
  namesakes.state.accounts = [
    { id: "a", name: "Ali", balances: {} },
    { id: "customer-abc12345", name: "Ali", balances: {} },
    { id: "customer-abc12346", name: "Ali", balances: {} },
  ];
  await namesakes.ready();
  namesakes.id("transfer-to")!.onPress();
  namesakes.render();
  const list = namesakes.get("List");
  const options = list.data.map((item: TransferAccount) => list.renderItem({ item }).props);
  const label = (id: string) => editCopy.fa.noPhoneInList + " · " + ltrIsolate(id);
  for (const [i, reference] of ["ABC12345", "ABC12346"].entries()) {
    assert.ok(options[i].accessibilityLabel.includes(label(reference)));
    assert.ok(nodes(options[i].children).some((n) => n.props.children === label(reference)));
  }
  options[1].onPress();
  namesakes.render();
  const selected = label("ABC12346");
  assert.equal(namesakes.id("transfer-to")!.accessibilityValue.text, "Ali · " + selected);
  assert.ok(namesakes.text().includes(selected));
  namesakes.enter("10");
  await namesakes.review();
  assert.ok(namesakes.text().includes(selected));
  assert.ok(!namesakes.text().includes("ABC12345"));
  namesakes.hooks.unmount();
  const fx = fixture();
  fx.state.accounts[1].currency = "AFN";
  await fx.ready();
  fx.select();
  assert.equal(fx.get("Currency", 1).value, "AFN");
  assert.ok(fx.id("transfer-to-amount"));
  fx.hooks.unmount();
  const f = fixture();
  await f.ready();
  f.select();
  f.enter("1");
  nodes(f.hooks.tree)
    .find((n) => n.props.accessibilityState?.expanded === false)!
    .props.onPress();
  f.render();
  const day = f.get("Calendar");
  day.onTyping(true);
  await f.get("Button").onPress();
  await f.flush();
  assert.equal(f.get("Button").label, f.copy.review, "Half a typed date is not reviewed");
  assert.ok(f.text().includes("person.date.typeFinish"));
  day.onTyping(false);
  await f.review();
  f.state.accounts[1].balances.USD = 3;
  await f.get("Button").onPress();
  await f.flush();
  assert.equal(f.commits.length, 0);
  assert.ok(f.text().includes(f.copy.changed));
  await f.review();
  f.state.accounts[0].name = "Replacement";
  await f.reload();
  assert.equal(f.get("Button").label, f.copy.back);
  f.state.canCreate = false;
  await f.reload();
  assert.equal(f.get("Empty").title, f.copy.access);
  assert.equal(f.text().includes("Replacement"), false);
  f.state.canCreate = true;
  f.state.canAddPerson = false;
  f.state.accounts.splice(1);
  await f.reload();
  assert.equal(f.get("Empty").title, f.copy.noAccounts);
  assert.equal(f.get("Empty").action, undefined);
  f.state.canAddPerson = true;
  f.render();
  const add = f.get("Empty").action.props.onPress;
  add();
  add();
  assert.deepEqual(f.state.routes, [
    { pathname: "/person/new", params: { mode: "add", returnTo: "transfer" } },
  ]);
  f.state.account = "another owner";
  await f.reload();
  assert.equal(f.get("Empty").title, f.copy.access);
  f.hooks.unmount();
  console.log(
    "PASS mobile transfer UI in EN/FA/PS, local phone search, swap, signed previews, explicit FX, confirmation, stale data, access and duplicate taps; filled in for Record again and New transfer",
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
