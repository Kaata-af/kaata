import assert from "node:assert/strict";
import type { KaataSafety } from "../backup-status";
import { compileUI, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

async function main() {
  const hooks = uiHooks();
  const language = compileUI("../i18n", {
    "expo-localization": { getLocales: () => [{ languageCode: "en" }] },
    "./db": { getAppMeta: async () => null },
  }) as typeof import("../i18n");
  let safety: KaataSafety | null = { kind: "waiting" };
  let fails = false;
  let online = true;
  let rtl = false;
  const opened: string[] = [];
  let tick = async () => {};
  let saved = () => {};
  let asked = 0;
  const { HomeSafetyLine } = compileUI("../../components/HomeSafetyLine", {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "react-native": {
      Pressable: "Pressable",
      Text: "Text",
      StyleSheet: { create: (value: object) => value },
    },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "expo-network": {
      useNetworkState: () => ({ isConnected: online, isInternetReachable: online }),
    },
    "expo-router": {
      useFocusEffect: (effect: () => () => void) => hooks.react.useEffect(effect, [effect]),
      useRouter: () => ({ push: (path: string) => opened.push(path) }),
    },
    "../lib/backup-status": {
      readKaataSafety: async (vault: string) => {
        asked++;
        assert.equal(vault, "vault");
        if (fails) throw new Error("no answer");
        return safety;
      },
    },
    "../lib/colors": require("../colors"),
    "../lib/direction": {
      rowDir: () => ({}),
      textDir: () => ({}),
      useIsRTL: () => rtl,
    },
    "../lib/format": {
      formatRelative: (at: number, now: number) => `${Math.round((now - at) / 1000)}s`,
    },
    "../lib/i18n": language,
    "../lib/ledger-events": {
      useLedgerRefresh: (_: string, onSave: () => void) => {
        saved = onSave;
      },
    },
    "../lib/tokens": {
      gutter: { ledger: 16 },
      space: { sm: 8 },
      typography: { hint: {} },
    },
    "../lib/use-vault-summary": {
      startForegroundRefresh: (read: () => Promise<void>) => {
        tick = read;
        void read();
        return () => {};
      },
    },
  }) as typeof import("../../components/HomeSafetyLine");
  const line = () =>
    nodes(hooks.render(() => HomeSafetyLine({ vault: "vault" }) as any)).find(
      (node) => node.props.testID === "home-safety",
    );
  const realNow = Date.now;
  let clock = 1_000_000;
  Date.now = () => clock;
  const later = async (ms: number) => {
    clock += ms;
    await tick();
    await settleUI();
    return line()?.props.accessibilityLabel;
  };
  const afterSave = async (ms: number) => {
    clock += ms;
    saved();
    await settleUI();
    return line()?.props.accessibilityLabel;
  };
  try {
    assert.equal(line(), undefined, "Nothing is claimed before the first answer");
    await settleUI();
    const saving = "Saving to Kaata Cloud…";
    assert.equal(line()?.props.accessibilityLabel, saving);
    assert.equal(await later(29_000), saving);
    assert.equal(await later(2_000), "Some entries aren't in Kaata Cloud yet");
    online = false;
    assert.match(line()!.props.accessibilityLabel, /^Saved on this phone\./);
    await later(60_000);
    online = true;
    assert.equal(
      line()?.props.accessibilityLabel,
      saving,
      "Hours without internet are not a slow upload",
    );
    safety = { kind: "cloud", at: clock };
    assert.equal(await later(5_000), "Safe in Kaata Cloud · 5s");
    const before = asked;
    for (let i = 0; i < 5; i++) await later(5_000);
    assert.equal(asked, before, "A quiet kaata isn't read through every five seconds");
    assert.equal(await later(5_000), "Safe in Kaata Cloud · 35s");
    assert.equal(asked, before + 1);
    safety = { kind: "waiting" };
    assert.equal(await afterSave(1_000), saving, "A save shows at once");
    await later(5_000);
    await later(5_000);
    assert.equal(asked, before + 4, "Work on its way is followed closely");
    safety = { kind: "cloud", at: clock + 90_000 };
    assert.equal(await later(0), "Safe in Kaata Cloud · 0s", "A wrong clock is not the future");
    safety = { kind: "personal", at: clock, destination: "googleDrive" };
    assert.equal(await afterSave(3_000), "Backed up to Google Drive · 3s");
    safety = { kind: "phone" };
    assert.equal(await afterSave(0), "Only on this phone. Set up a backup");
    safety = { kind: "signedOut" };
    assert.match((await afterSave(0))!, /^You're signed out\./);
    line()!.props.onPress();
    assert.deepEqual(opened, ["/backups"]);
    rtl = true;
    for (const locale of ["fa", "ps"] as const) {
      language.setLocale(locale);
      safety = { kind: "cloud", at: clock };
      assert.doesNotMatch(await afterSave(0), /[·A-Za-z]{3}|·/, "No dot beside Persian digits");
    }
    fails = true;
    assert.equal(await afterSave(0), undefined, "Without an answer Home says nothing");
  } finally {
    Date.now = realNow;
  }
  console.log("PASS home safety line: cloud, waiting, offline, own backup and phone only");
}

void main();
