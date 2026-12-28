import assert from "node:assert/strict";
import { ltrIsolate } from "../bidi";
import { billBookCopy } from "../bill-book-copy";
import { transferCopy } from "../transfer-copy";
import type { TransferAccount, TransferDraft } from "../transfer-model";
import { editWords, plain } from "./edit-words-fixture";
import { compileUI, deferred, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

class TransferError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}

function fixture(locale: TransferDraft["locale"] = "en") {
  const hooks = uiHooks();
  const state = {
    account: "owner",
    vault: "book",
    canCreate: true,
    limited: false,
    picked: [] as TransferAccount[],
    closed: 0,
    reads: 0,
    dismissals: 0,
    pending: undefined as Promise<void> | undefined,
    accounts: [
      { id: "first", name: "Ali", balances: {} },
      { id: "second-abc12345", name: "Ali", balances: { AFN: 123, USD: 499 } },
      { id: "third-abc12346", name: "Ali", balances: { AFN: -50 } },
      { id: "fourth", name: "Sara", phone: "+93700123456", balances: {} },
    ] as TransferAccount[],
  };
  let refresh = () => {};
  const shared = {
    react: { ...hooks.react, memo: (part: unknown) => part },
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "react-native": {
      FlatList: "FlatList",
      Keyboard: { dismiss: () => state.dismissals++ },
      Platform: { OS: "android" },
      StyleSheet: { create: (s: unknown) => s },
      Text: "Text",
      TextInput: "Input",
      Pressable: "Pressable",
      View: "View",
      ActivityIndicator: "Loading",
    },
    "../lib/colors": require("../colors"),
    "../lib/direction": {
      bidiIsolate: String,
      ltrIsolate,
      rowDir: () => ({}),
      textDir: () => ({}),
      useIsRTL: () => locale !== "en",
    },
    "../lib/i18n": { getLocale: () => locale, t: String },
    "../lib/tokens": { icon: {}, radius: {}, space: {}, typography: {}, TOUCH_MIN: 44 },
    "../lib/transfer-copy": { transferCopy },
  };
  // The list that the form of a tally shows too, with its real rows.
  const { CustomerList } = compileUI("../../components/CustomerList", {
    ...shared,
    "../lib/customer-picker-search": require("../customer-picker-search"),
    "../lib/customer-reference": compileUI("../customer-reference", {
      "./edit-text": editWords(locale),
      "./direction": { ltrIsolate },
    }),
    "../lib/edit-text": editWords(locale),
  });
  const { TallyPartyPicker } = compileUI("../../components/TallyPartyPicker", {
    ...shared,
    "expo-router": { useFocusEffect: (fn: () => () => void) => hooks.react.useEffect(fn, [fn]) },
    "../lib/auth": { captureCurrentSession: async () => ({ accountId: state.account }) },
    "../lib/bill-book-copy": { billBookCopy },
    "../lib/db-tx": {
      getActiveVaultIdSyncMaybe: () => state.vault,
      getSessionAccountIdSync: () => state.account,
      isLimitedVault: () => state.limited,
      onAccountIdentityChanged: () => () => {},
      onLimitedAccessChanged: () => () => {},
    },
    "../lib/ledger-events": {
      useLedgerRefresh: (_: string, fn: () => void) => {
        refresh = fn;
      },
    },
    "../lib/money": require("../money"),
    "../lib/transfers": {
      TransferError,
      readTransferAccounts: async (_: unknown, vault: string) => {
        assert.equal(vault, "book");
        state.reads++;
        const page = { accounts: structuredClone(state.accounts), canCreate: state.canCreate };
        await state.pending;
        return page;
      },
    },
    "./Button": { Button: "Button" },
    "./CustomerList": { CustomerList },
    "./PageSheet": { SheetFlatList: "List" },
    "./ProtectedModal": { ProtectedModal: "Modal" },
    "./SettingsScreen": { ScreenHeader: "Header" },
    "./SheetBackdrop": { useSheetMotionPreference: () => false },
    "./SheetSurface": { SheetSurface: "Surface" },
  });
  const inside = (node: any): any =>
    !node || typeof node !== "object"
      ? node
      : Array.isArray(node)
        ? node.map(inside)
        : typeof node.type === "function"
          ? inside(node.type(node.props))
          : { ...node, props: { ...node.props, children: inside(node.props?.children) } };
  const render = () =>
    hooks.render(() =>
      inside(
        TallyPartyPicker({
          vault: "book",
          personId: "first",
          currency: "AFN",
          selectedId: "third-abc12346",
          onPick: (account: TransferAccount) => state.picked.push(account),
          onClose: () => state.closed++,
        }),
      ),
    );
  const get = (type: string) => nodes(hooks.tree).find((n) => n.type === type)?.props;
  const flush = async () => {
    await settleUI();
    render();
  };
  const search = (query: string) => {
    get("Input")!.onChangeText(query);
    render();
  };
  const row = (index: number) => {
    const list = get("List")!;
    return inside(list.renderItem({ item: list.data[index] })).props;
  };
  render();
  return { state, hooks, get, flush, search, row, refresh: () => refresh() };
}

/** The same list inside the form of a tally: whose is it? */
async function whose(locale: TransferDraft["locale"]) {
  const words = editWords(locale);
  const hooks = uiHooks();
  const picked: unknown[] = [];
  const adding: (string | null)[] = [];
  const people = [
    { id: "karim", name: "Karim", currency: "AFN", balance: 7900 },
    { id: "farid", name: "Farid", currency: "AFN", balance: 0 },
    { id: "ali", name: "Ali", currency: "AFN", balance: -50, tab_id: "tab" },
  ];
  const timers = new Set<() => void>();
  const shared = {
    react: { ...hooks.react, memo: (part: unknown) => part },
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "react-native": {
      FlatList: "List",
      Platform: { OS: "android" },
      Pressable: "Pressable",
      StyleSheet: { create: (s: unknown) => s },
      Text: "Text",
      TextInput: "Input",
      View: "View",
    },
    "../lib/colors": require("../colors"),
    "../lib/direction": {
      bidiIsolate: String,
      rowDir: () => ({}),
      textDir: () => ({}),
      useIsRTL: () => locale !== "en",
    },
    "../lib/edit-text": words,
    "../lib/i18n": { getLocale: () => locale, t: String },
    "../lib/tokens": { icon: {}, radius: {}, space: {}, typography: {}, TOUCH_MIN: 44 },
    "../lib/transfer-copy": { transferCopy },
  };
  const { TallyCustomerPanel } = compileUI(
    "../../components/TallyCustomerPanel",
    {
      ...shared,
      "../lib/bill-book": { billCustomers: (all: unknown[]) => all },
      "../lib/bill-book-copy": { billBookCopy },
      "../lib/ledger-events": { useLedgerRefresh: () => {} },
      "../lib/tally-account": {
        balanceIn: (person: { balance: number }) => person.balance * 100,
        isShared: (person: { tab_id?: string }) => !!person.tab_id,
        readCustomers: async () => people,
      },
      "./BillAddCustomer": {
        BillAddCustomer: "BillAddCustomer",
        useBillCustomerAccess: () => true,
      },
      "./Button": { Button: "Button" },
      "./CustomerList": compileUI("../../components/CustomerList", {
        ...shared,
        "../lib/customer-picker-search": require("../customer-picker-search"),
        "../lib/customer-reference": compileUI("../customer-reference", {
          "./direction": { ltrIsolate },
        }),
      }),
      "./SearchKeyboardMotion": { AndroidKeyboardFrame: "Frame" },
    },
    {
      setTimeout: (run: () => void) => (timers.add(run), run),
      clearTimeout: (run: () => void) => timers.delete(run),
    },
  );
  const props = {
    vaultId: "book",
    currency: "AFN",
    customers: { list: null as unknown, failed: false, load: () => {} },
    originalId: "karim",
    selectedId: "karim",
    allowShared: false,
    adding: null as string | null,
    onAdding: (query: string | null) => adding.push(query),
    onSaving: () => {},
    onPick: (person: unknown) => picked.push(person),
  };
  const inside = (node: any): any =>
    !node || typeof node !== "object"
      ? node
      : Array.isArray(node)
        ? node.map(inside)
        : typeof node.type === "function"
          ? inside(node.type(node.props))
          : { ...node, props: { ...node.props, children: inside(node.props?.children) } };
  const render = () => hooks.render(() => inside(TallyCustomerPanel(props)));
  const get = (type: string) => nodes(hooks.tree).find((node) => node.type === type)?.props;
  const rows = () =>
    get("List")!.data.map((item: unknown) => inside(get("List")!.renderItem({ item })).props);
  render();
  assert.equal(get("LoadingIndicator"), undefined, "no sign for a moment of waiting");
  timers.forEach((run) => run());
  render();
  assert.ok(get("LoadingIndicator"));
  props.customers = { ...props.customers, failed: true };
  render();
  assert.equal(get("Button")!.label, "common.retry", "it failed: there is a way on");

  props.customers = { ...props.customers, failed: false, list: people };
  render();
  assert.deepEqual(
    rows().map(({ disabled }: { disabled?: boolean }) => !!disabled),
    [false, true],
    "the one it stands with isn't offered, a shared account can't take it",
  );
  assert.ok(rows()[1].accessibilityLabel.includes(words.editText("pickShared")));
  assert.equal(rows()[1].accessibilityState.disabled, true);
  rows()[0].onPress();
  assert.deepEqual(picked, [{ id: "farid", name: "Farid" }]);
  // Moved, and back again. A new tally can also go to a shared account.
  props.selectedId = "farid";
  props.allowShared = true;
  render();
  assert.deepEqual(
    rows().map(({ disabled, accessibilityState }: any) => [
      !!disabled,
      accessibilityState.selected,
    ]),
    [
      [false, false],
      [false, true],
      [false, false],
    ],
  );
  get("Input")!.onChangeText("Zahra ");
  render();
  assert.equal(get("List")!.data.length, 0);
  const nobody = nodes(inside(get("List")!.ListEmptyComponent));
  assert.equal(
    nobody.find(({ type }) => type === "Text")!.props.children,
    words.editText("pickNone"),
  );
  nobody.find(({ type }) => type === "Button")!.props.onPress();
  assert.deepEqual(adding, ["Zahra"], "what was searched for isn't typed again");
  props.adding = "Zahra";
  render();
  assert.equal(get("BillAddCustomer")!.query, "Zahra");
  hooks.unmount();
}

async function main() {
  for (const locale of ["en", "fa", "ps"] as const) await whose(locale);
  for (const locale of ["en", "fa", "ps"] as const) {
    const f = fixture(locale);
    await f.flush();
    assert.equal(f.get("Modal")!.sheet, "dismissible");
    assert.equal(f.get("Header")!.isRTL, locale !== "en");
    assert.equal(f.get("List")!.data.length, 3);
    f.search("ali");
    assert.equal(f.get("List")!.data.length, 2);
    assert.ok(f.row(0).accessibilityLabel.includes(editWords(locale).editText("noPhoneInList")));
    assert.match(plain(f.row(0).accessibilityLabel), /123 AFN/);
    assert.doesNotMatch(f.row(0).accessibilityLabel + f.row(1).accessibilityLabel, /ABC1234[56]/);
    assert.ok(f.row(1).accessibilityLabel.includes(transferCopy[locale].weOwe));
    assert.equal(f.row(1).accessibilityState.selected, true);
    assert.equal(f.row(0).accessibilityState.selected, false);
    assert.equal(f.get("Input")!.accessibilityLabel, transferCopy[locale].search);
    f.search("۰۷۰۰۱۲۳۴۵۶");
    assert.equal(f.get("List")!.data.length, 1);
    assert.equal(f.state.reads, 1);
    const choose = f.row(0).onPress;
    choose();
    choose();
    assert.deepEqual(f.state.picked, [f.state.accounts[3]]);
    assert.equal(f.state.dismissals, 1);
    f.hooks.unmount();
  }

  const mixed = fixture();
  mixed.state.accounts.push(
    { id: "branch", name: "Shop 123 Market", balances: {} },
    { id: "exact", name: "Shop ۱۲۳", balances: {} },
  );
  await mixed.flush();
  for (const query of ["shop 123", "SHOP ۱۲۳", "shop ١٢٣"]) {
    mixed.search(query);
    assert.deepEqual(
      mixed.get("List")!.data.map((row: TransferAccount) => row.id),
      ["exact", "branch"],
      "rank the literal name before similar names and ignore matching phone fragments",
    );
  }
  mixed.search("٠٧٠٠.١٢٣.٤٥٦");
  assert.equal(mixed.get("List")!.data[0].id, "fourth");
  mixed.hooks.unmount();

  const f = fixture();
  await f.flush();
  const oldRow = f.row(0).onPress;
  const gate = deferred<void>();
  f.state.pending = gate.promise;
  f.refresh();
  await settleUI();
  f.state.pending = undefined;
  f.state.accounts.shift(); // original customer is now shared
  f.refresh();
  await f.flush();
  gate.resolve();
  await f.flush();
  assert.equal(f.get("List"), undefined);
  assert.equal(f.get("Text")!.children, transferCopy.en.shared);
  oldRow();
  assert.equal(f.state.picked.length, 0);
  f.get("Modal")!.onRequestClose();
  assert.equal(f.state.closed, 1);
  f.hooks.unmount();

  for (const change of [
    { account: "other" },
    { vault: "new" },
    { limited: true },
    { canCreate: false },
  ]) {
    const x = fixture();
    await x.flush();
    const pick = x.row(0).onPress;
    Object.assign(x.state, change);
    x.refresh();
    pick();
    await x.flush();
    assert.equal(x.get("List"), undefined);
    assert.equal(x.state.picked.length, 0);
    x.hooks.unmount();
  }
  const late = fixture();
  late.hooks.unmount();
  await settleUI();
  assert.equal(late.hooks.lateWrites, 0);
  console.log(
    "PASS tally party search, namesakes, balances, eligibility, session and late results, and whose tally it is",
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
