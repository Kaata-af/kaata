import assert from "node:assert/strict";
import { compileUI, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

async function check(lang: string, held: boolean, omit = false) {
  const ui = uiHooks();
  let submitted = 0,
    dismissed = 0,
    reset = () => {};
  let aside = false,
    skipped = false;
  const count = {
    id: "IRR-2026-01-01",
    opening_minor: 700,
    counted_minor: 4000,
    mutation_id: "cash",
  };
  const waiting = [
    { id: "1", name: "Private", from: "IRR", minor: 12500, converted: 1250, direction: "debt" },
  ];
  const { RialReview } = compileUI("../../components/RialReview", {
    react: ui.react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "expo-router": { useFocusEffect: (fn: () => void) => ui.react.useEffect(fn, [fn]) },
    "./ProtectedModal": { ProtectedModal: "Modal" },
    "react-native": {
      ScrollView: "ScrollView",
      StyleSheet: { create: (s: unknown) => s },
      Text: "Text",
      View: "View",
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "../lib/colors": { colors: {} },
    "../lib/tokens": { space: {}, radius: {}, typography: {} },
    "../lib/db-tx": {
      getDb: async () => ({ getFirstAsync: async () => ({}) }),
      getActiveVaultIdSyncMaybe: () => "v",
      onAccountIdentityChanged: (fn: () => void) => {
        reset = fn;
        return () => {};
      },
      onBookContextChanged: () => () => {},
      onLimitedAccessChanged: () => () => {},
    },
    "../lib/direction": {
      bidiIsolate: String,
      ltrIsolate: String,
      textDir: () => ({}),
      useIsRTL: () => lang !== "en",
    },
    "../lib/i18n": { getLocale: () => lang },
    "../lib/ledger-events": { useLedgerRefresh: () => {} },
    "../lib/money": { formatMinorAmount: (n: number) => String(n / 100) },
    "../lib/rial-review": {
      readRialReview: async () => ({
        notice: held || omit || dismissed ? null : "3:IRR",
        status: held ? "3:IRR" : null,
        waiting: held || submitted || skipped ? [] : waiting,
        answered: submitted ? waiting : skipped ? [{ ...waiting[0], skipped: true }] : [],
        counts: aside ? [count] : [],
        held: held
          ? [
              { name: "Private", kind: "bill", unit: "IRR", minor: 1300 },
              ...(aside ? [] : [{ kind: "cash", count }]),
            ]
          : [],
      }),
      setAsideCashCount: async (v: string, row: unknown) => {
        assert.equal(v, "v");
        assert.equal(row, count);
        aside = true;
      },
      skipRialDraft: async () => {
        skipped = true;
      },
      postRialReview: async (v: string, rows: unknown) => {
        assert.equal(v, "v");
        assert.equal(rows, waiting);
        if (omit) throw Error("blocked");
        submitted++;
      },
      dismissRialNotice: async () => {
        dismissed++;
      },
    },
    "../lib/rial-toman": require("../rial-toman"),
    "../lib/recurring-store": {
      listRecurringPlans: async () => [{ paused: true, currency: "IRR" }],
    },
    "../lib/sync/scheduler": { syncActiveVaultNow: () => {} },
    "./ConfirmDialog": { DESTRUCTIVE_ARM_MS: 350 },
    "./Button": { Button: "Button" },
    "./SettingsScreen": { ScreenHeader: "Header" },
  });
  ui.render(() => RialReview({ vault: "v" }));
  await settleUI();
  const all = () => nodes(ui.render());
  const actions = () => all().filter((n) => n.type === "Button");
  actions()[0].props.onPress();
  assert.equal(all().find((n) => n.type === "Modal")?.props.visible, true);
  const content = JSON.stringify(ui.tree);
  assert.match(content, /Private/);
  assert.doesNotMatch(content, /کاته|[۰-۹٠-٩]/);
  if (held) {
    assert.match(content, /13 IRR/);
    assert.match(content, /7 IRR/);
    assert.match(content, /40 IRR/);
    assert.equal(actions().length, 3);
    actions()[1].props.onPress();
    assert.equal(aside, false);
    assert.equal(actions()[1].props.disabled, true);
    await new Promise((resolve) => setTimeout(resolve, 360));
    actions()[1].props.onPress();
    await settleUI();
    assert.equal(aside, true);
    assert.equal(actions().length, 2);
  } else if (omit) {
    actions()[2].props.onPress();
    await settleUI();
    const alert = () => all().some((n) => n.props.role === "alert");
    assert.ok(alert());
    actions()[1].props.onPress();
    actions()[1].props.onPress();
    await settleUI();
    assert.equal(skipped, false, "ignore the second tap");
    assert.equal(actions()[1].props.disabled, true);
    await new Promise((resolve) => setTimeout(resolve, 360));
    actions()[1].props.onPress();
    await settleUI();
    assert.equal(skipped, true);
    assert.ok(!alert());
    if (lang === "en") assert.doesNotMatch(JSON.stringify(ui.tree), /Recorded again/);
  } else {
    assert.match(content, /125 IRR → 12\.5 IRT/);
    assert.match(content, /IRR → IRT/);
    assert.equal(actions().length, 4);
    const skip = actions()[1].props.label;
    actions()[1].props.onPress();
    assert.notEqual(actions()[1].props.label, skip);
    assert.equal(submitted, 0);
    actions()[2].props.onPress();
    await settleUI();
    assert.equal(submitted, 1);
    assert.equal(actions().length, 2);
  }
  actions().at(-1)!.props.onPress();
  await settleUI();
  assert.equal(dismissed, held || omit ? 0 : 1);
  if (!held) assert.equal(ui.render(), null);
  reset();
  assert.equal(ui.render(), null);
}
async function main() {
  for (const lang of ["en", "fa", "ps"]) for (const held of [true, false]) await check(lang, held);
  for (const lang of ["en", "fa", "ps"]) await check(lang, false, true);
  console.log("Rial notice, held work, review and account change passed in all three languages");
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
