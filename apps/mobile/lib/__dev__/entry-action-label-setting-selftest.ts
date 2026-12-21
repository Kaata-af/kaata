import assert from "node:assert/strict";
import type { EntryActionPreset } from "../entry-action-labels";
import { entryActionLabels } from "../entry-action-presets";
import { compileUI, jsx, nodes, uiHooks } from "./ui-fixture";

const hooks = uiHooks();
const labels = {
  default: { incoming: "I received", outgoing: "I gave" },
  ...entryActionLabels.en,
};
let preset: EntryActionPreset = "default";
let fail = false;
const { EntryActionLabelSetting } = compileUI("../../components/EntryActionLabelSetting", {
  react: hooks.react,
  "react/jsx-runtime": { jsx, jsxs: jsx },
  "react-native": { StyleSheet: { create: (value: unknown) => value }, Text: "Text", View: "View" },
  "../lib/colors": { colors: {} },
  "../lib/direction": { textDir: () => ({}) },
  "../lib/entry-action-labels": {
    ENTRY_ACTION_PRESETS: Object.keys(labels),
    getEntryActionLabels: (key: EntryActionPreset) => labels[key],
    useEntryActionPreset: () => preset,
    setEntryActionPreset: async (key: EntryActionPreset) => {
      if (fail) throw new Error("Storage unavailable");
      preset = key;
    },
  },
  "../lib/i18n": { t: (key: string) => key },
  "../lib/tokens": { gutter: {}, space: {}, typography: {} },
  "./Button": { Button: "Button" },
  "./EntryActionPair": { EntryActionPair: "EntryActionPair" },
  "./OptionSheet": { OptionSheet: "OptionSheet" },
  "./SettingsScreen": { NavRow: "NavRow" },
});

const render = () => hooks.render(() => EntryActionLabelSetting({ isRTL: true }));
const row = () => nodes(hooks.tree).find((n) => n.type === "NavRow")!.props;
const sheet = () => nodes(hooks.tree).find((n) => n.type === "OptionSheet")!.props;
const footer = () => nodes(sheet().footer);
const preview = () => footer().find((n) => n.type === "EntryActionPair")!.props;

async function verify() {
  render();
  assert.equal(sheet().visible, false);
  row().onPress();
  render();
  assert.equal(sheet().visible, true);
  assert.equal(sheet().selected, "default");
  assert.equal(sheet().options[0].label, "I received / I gave");
  assert.equal(sheet().options[0].hint, "settings.entryActionLabels.default");
  assert.deepEqual(
    sheet().options.map((choice: { key: string }) => choice.key),
    Object.keys(labels),
  );
  assert.equal(preview().rtl, true);
  assert.equal(preview().incoming.label, labels.default.incoming);
  assert.ok(footer().some((n) => n.props.pointerEvents === "none"));

  await sheet().onSelect("flow");
  render();
  assert.equal(sheet().visible, true, "Keep the picker open to preview the new labels");
  assert.equal(sheet().selected, "flow");
  assert.equal(preview().incoming.label, labels.flow.incoming);
  assert.equal(preview().outgoing.label, labels.flow.outgoing);
  assert.equal(row().hint, "Money in / Money out");

  await sheet().onSelect("role");
  render();
  assert.equal(preview().incoming.label, "Creditor");
  assert.equal(preview().outgoing.label, "Debtor");

  fail = true;
  await sheet().onSelect("formal");
  render();
  assert.equal(sheet().selected, "role", "A failed write leaves the last saved selection active");
  assert.ok(footer().some((n) => n.props.accessibilityRole === "alert"));
  fail = false;
  await sheet().onSelect("default");
  render();
  assert.equal(sheet().selected, "default");
  assert.ok(footer().every((n) => n.props.accessibilityRole !== "alert"));
  assert.equal(preview().incoming.label, labels.default.incoming);
  assert.equal(preview().outgoing.label, labels.default.outgoing);

  footer()
    .find((n) => n.props.label === "common.done")!
    .props.onPress();
  render();
  assert.equal(sheet().visible, false);
  hooks.unmount();
  console.log("PASS tally button label setting: defaults, live preview, failure, and reset");
}

void verify();
