import { useSyncExternalStore } from "react";
import { getAppMeta, setAppMeta } from "./db";
import {
  ENTRY_ACTION_PRESETS,
  entryActionLabels,
  type EntryActionLabels,
  type EntryActionPreset,
} from "./entry-action-presets";
import { getLocale, t } from "./i18n";

export { ENTRY_ACTION_PRESETS, type EntryActionPreset };

export function getEntryActionLabels(preset: EntryActionPreset): EntryActionLabels {
  return preset === "default"
    ? { incoming: t("person.action.iReceived"), outgoing: t("person.action.iGave") }
    : entryActionLabels[getLocale()][preset];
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

/** For words that are put together outside a component. */
export const getEntryActionPreset = snapshot;

export function useEntryActionPreset(): EntryActionPreset {
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
