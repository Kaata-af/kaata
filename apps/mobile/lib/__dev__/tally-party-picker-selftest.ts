import assert from "node:assert/strict";
import { ltrIsolate } from "../bidi";
import { billBookCopy } from "../bill-book-copy";
import { formatMoneyAmount } from "../money";
import { transferCopy } from "../transfer-copy";
import type { TransferAccount, TransferDraft } from "../transfer-model";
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
    gold: true,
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
  const { TallyPartyPicker } = compileUI("../../components/TallyPartyPicker", {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "expo-router": { useFocusEffect: (fn: () => () => void) => hooks.react.useEffect(fn, [fn]) },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "react-native": {
      Keyboard: { dismiss: () => state.dismissals++ },
      StyleSheet: { create: (s: unknown) => s },
      Text: "Text",
      Pressable: "Pressable",
      View: "View",
      ActivityIndicator: "Loading",
    },
    "../lib/auth": { captureCurrentSession: async () => ({ accountId: state.account }) },
    "../lib/bill-book-copy": { billBookCopy },
    "../lib/colors": require("../colors"),
    "../lib/customer-reference": compileUI("../customer-reference", {
      "./direction": { ltrIsolate },
    }),
    "../lib/db-tx": {
      getActiveVaultIdSyncMaybe: () => state.vault,
      getSessionAccountIdSync: () => state.account,
      isLimitedVault: () => state.limited,
      onAccountIdentityChanged: () => () => {},
      onLimitedAccessChanged: () => () => {},
    },
    "../lib/customer-picker-search": require("../customer-picker-search"),
    "../lib/direction": {
      bidiIsolate: String,
      ltrIsolate,
      rowDir: () => ({}),
      textDir: () => ({}),
      useIsRTL: () => locale !== "en",
    },
    "../lib/format": { formatAmount: formatMoneyAmount },
    "../lib/i18n": { getLocale: () => locale, t: String },
    "../lib/ledger-events": {
      useLedgerRefresh: (_: string, fn: () => void) => {
        refresh = fn;
      },
    },
    "../lib/pro": { hasGold: () => state.gold },
    "../lib/tokens": { space: {}, typography: {}, TOUCH_MIN: 44 },
    "../lib/transfer-copy": { transferCopy },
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
    "./FormField": { FormField: "Input" },
    "./PageSheet": { SheetFlatList: "List" },
    "./ProtectedModal": { ProtectedModal: "Modal" },
    "./SettingsScreen": { ScreenHeader: "Header" },
    "./SheetBackdrop": { useSheetMotionPreference: () => false },
    "./SheetSurface": { SheetSurface: "Surface" },
  });
  const render = () =>
    hooks.render(() =>
      TallyPartyPicker({
        vault: "book",
        personId: "first",
        currency: "AFN",
        selectedId: "third-abc12346",
        onPick: (account: TransferAccount) => state.picked.push(account),
        onClose: () => state.closed++,
      }),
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
    return list.renderItem({ item: list.data[index] }).props;
  };
  render();
  return { state, hooks, get, flush, search, row, refresh: () => refresh() };
}

async function main() {
  for (const locale of ["en", "fa", "ps"] as const) {
    const f = fixture(locale);
    await f.flush();
    assert.equal(f.get("Modal")!.sheet, "dismissible");
    assert.equal(f.get("Header")!.isRTL, locale !== "en");
    assert.equal(f.get("List")!.data.length, 3);
    f.search("ali");
    assert.equal(f.get("List")!.data.length, 2);
    assert.match(f.row(0).accessibilityLabel, /#ABC12345/);
    assert.match(f.row(0).accessibilityLabel, /123 AFN/);
    assert.match(f.row(1).accessibilityLabel, /#ABC12346/);
    assert.ok(f.row(1).accessibilityLabel.includes(transferCopy[locale].weOwe));
    assert.equal(f.row(1).accessibilityState.selected, true);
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
    { gold: false },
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
    "PASS tally party search, namesakes, balances, eligibility, session and late results",
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
