import assert from "node:assert/strict";
import type { EntryActionPreset } from "../entry-action-labels";
import { compileUI, deferred, settleUI } from "./ui-fixture";

const language = compileUI("../i18n", {
  "expo-localization": { getLocales: () => [{ languageCode: "en" }] },
  "./db": { getAppMeta: async () => null },
}) as typeof import("../i18n");

function fixture(initial: string | null) {
  let stored = initial;
  let observed: EntryActionPreset | undefined;
  let stop: (() => void) | undefined;
  let failRead = false;
  const writes: EntryActionPreset[] = [];
  const published: EntryActionPreset[] = [];
  const gates = new Map<EntryActionPreset, ReturnType<typeof deferred<void>>>();
  const pref = compileUI("../entry-action-labels", {
    "./entry-action-presets": require("../entry-action-presets"),
    "./i18n": language,
    "./db": {
      getAppMeta: async (key: string) => {
        assert.equal(key, "entry_action_preset");
        if (failRead) throw new Error("Preference read failed");
        return stored;
      },
      setAppMeta: async (key: string, value: EntryActionPreset) => {
        assert.equal(key, "entry_action_preset");
        writes.push(value);
        await gates.get(value)?.promise;
        stored = value;
      },
    },
    react: {
      useSyncExternalStore: (
        subscribe: (listener: () => void) => () => void,
        snapshot: () => EntryActionPreset,
      ) => {
        stop ??= subscribe(() => {
          observed = snapshot();
          published.push(observed);
        });
        return (observed = snapshot());
      },
    },
  }) as typeof import("../entry-action-labels");
  return {
    pref,
    writes,
    published,
    observed: () => observed,
    stop: () => stop?.(),
    stored: () => stored,
    failReads: () => (failRead = true),
    hold(preset: EntryActionPreset) {
      const gate = deferred<void>();
      gates.set(preset, gate);
      return gate;
    },
  };
}

async function main() {
  const existing = fixture(null);
  const { pref } = existing;
  assert.deepEqual(pref.ENTRY_ACTION_PRESETS, [
    "default",
    "money",
    "formal",
    "flow",
    "customer",
    "collected",
    "account",
    "role",
  ]);
  await pref.initEntryActionPreset();
  assert.equal(pref.useEntryActionPreset(), "default");
  assert.deepEqual(existing.writes, [], "Installations without the preference keep the defaults");
  for (const locale of ["en", "fa", "ps"] as const) {
    language.setLocale(locale);
    assert.deepEqual(pref.getEntryActionLabels("default"), {
      incoming: language.t("person.action.iReceived"),
      outgoing: language.t("person.action.iGave"),
    });
    assert.deepEqual(pref.getEntryActionLabels("formal"), {
      incoming: { en: "Received", fa: "دریافت", ps: "ترلاسه کول" }[locale],
      outgoing: { en: "Paid", fa: "پرداخت", ps: "ورکول" }[locale],
    });
    for (const key of pref.ENTRY_ACTION_PRESETS) {
      const { incoming, outgoing } = pref.getEntryActionLabels(key);
      assert.ok(incoming && outgoing && incoming !== outgoing);
    }
  }

  language.setLocale("fa");
  for (const [key, incoming, outgoing] of [
    ["customer", "طلب", "گرفت"],
    ["collected", "جمع شد", "باقی شد"],
    ["account", "بنام", "گرفت"],
    ["role", "طلبکار", "بدهکار"],
  ] as const) {
    const saved = fixture(key);
    await saved.pref.initEntryActionPreset();
    assert.deepEqual(saved.pref.getEntryActionLabels(saved.pref.useEntryActionPreset()), {
      incoming,
      outgoing,
    });
    saved.stop();
  }

  const firstWrite = existing.hold("money");
  const secondWrite = existing.hold("flow");
  const first = pref.setEntryActionPreset("money");
  const second = pref.setEntryActionPreset("flow");
  await settleUI();
  assert.deepEqual(existing.writes, ["money"], "A second selection waits for the first write");
  assert.equal(existing.observed(), "default", "No wording change before persistence");
  firstWrite.resolve();
  await first;
  await settleUI();
  assert.deepEqual(existing.writes, ["money", "flow"]);
  assert.equal(existing.observed(), "money");
  secondWrite.resolve();
  await second;
  assert.equal(existing.stored(), "flow");
  assert.equal(existing.observed(), "flow");
  assert.deepEqual(existing.published, ["money", "flow"]);
  await pref.setEntryActionPreset("flow");
  assert.deepEqual(existing.writes, ["money", "flow"], "Reselecting does not write or publish");

  const failedWrite = existing.hold("formal");
  const failed = pref.setEntryActionPreset("formal");
  await settleUI();
  failedWrite.reject(new Error("Preference write failed"));
  await assert.rejects(failed, /Preference write failed/);
  assert.equal(existing.stored(), "flow");
  assert.equal(existing.observed(), "flow", "A failed write leaves the prior selection visible");

  const reopened = fixture(existing.stored());
  await reopened.pref.initEntryActionPreset();
  assert.equal(reopened.pref.useEntryActionPreset(), "flow", "Load the stored choice at startup");
  const unknown = fixture("another-style");
  await unknown.pref.initEntryActionPreset();
  assert.equal(unknown.pref.useEntryActionPreset(), "default");
  const unreadable = fixture("money");
  unreadable.failReads();
  await unreadable.pref.initEntryActionPreset();
  assert.equal(unreadable.pref.useEntryActionPreset(), "default");

  existing.stop();
  await pref.setEntryActionPreset("default");
  assert.equal(existing.stored(), "default", "Later writes recover after a failed selection");
  assert.deepEqual(existing.published, ["money", "flow"], "Unmounting stops subscription updates");
  reopened.stop();
  unknown.stop();
  unreadable.stop();
  console.log(
    "PASS tally button wording: localized defaults, startup, durable selection and retry",
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
