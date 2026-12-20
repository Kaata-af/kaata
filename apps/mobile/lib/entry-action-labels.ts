import { useSyncExternalStore } from "react";
import { getAppMeta, setAppMeta } from "./db";
import { getLocale, t, type LocaleCode } from "./i18n";

export const ENTRY_ACTION_PRESETS = ["default", "money", "formal", "flow"] as const;
export type EntryActionPreset = (typeof ENTRY_ACTION_PRESETS)[number];

type EntryActionLabels = { incoming: string; outgoing: string };
const labels: Record<
  LocaleCode,
  Record<Exclude<EntryActionPreset, "default">, EntryActionLabels>
> = {
  en: {
    money: { incoming: "I got money", outgoing: "I gave money" },
    formal: { incoming: "Received", outgoing: "Paid" },
    flow: { incoming: "Money in", outgoing: "Money out" },
  },
  fa: {
    money: { incoming: "پول گرفتم", outgoing: "پول دادم" },
    formal: { incoming: "دریافت", outgoing: "پرداخت" },
    flow: { incoming: "ورود پول", outgoing: "خروج پول" },
  },
  ps: {
    money: { incoming: "پیسې مې واخیستې", outgoing: "پیسې مې ورکړې" },
    formal: { incoming: "ترلاسه کول", outgoing: "ورکول" },
    flow: { incoming: "راتلونکې پیسې", outgoing: "وتونکې پیسې" },
  },
};

export function getEntryActionLabels(preset: EntryActionPreset): EntryActionLabels {
  return preset === "default"
    ? { incoming: t("person.action.iReceived"), outgoing: t("person.action.iGave") }
    : labels[getLocale()][preset];
}

const PREF_KEY = "entry_action_preset";
let current: EntryActionPreset = "default";
let tail = Promise.resolve();
const listeners = new Set<() => void>();

const snapshot = () => current;
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function publish(preset: EntryActionPreset) {
  if (preset === current) return;
  current = preset;
  for (const listener of [...listeners]) listener();
}

function queue(work: () => Promise<void>): Promise<void> {
  const operation = tail.then(work);
  tail = operation.catch(() => {});
  return operation;
}

/** Load this device's wording before the navigator renders. */
export function initEntryActionPreset(): Promise<void> {
  return queue(async () => {
    const stored = await getAppMeta(PREF_KEY).catch(() => undefined);
    if (stored === undefined) return;
    publish(ENTRY_ACTION_PRESETS.find((preset) => preset === stored) ?? "default");
  });
}

/** Keep rapid selections in order and publish only after a successful write. */
export function setEntryActionPreset(preset: EntryActionPreset): Promise<void> {
  return queue(async () => {
    if (preset === current) return;
    await setAppMeta(PREF_KEY, preset);
    publish(preset);
  });
}

export function useEntryActionPreset(): EntryActionPreset {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
