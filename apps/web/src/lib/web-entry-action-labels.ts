import { useSyncExternalStore } from "react";
import type { Lang } from "./i18n";
import { ENTRY_ACTION_PRESETS, entryActionLabels, type EntryActionPreset } from "./mobile-domain";

const key = "kaata_entry_action_preset";

export function readWebEntryPreset(): EntryActionPreset {
  if (typeof window === "undefined") return "default";
  try {
    const saved = window.localStorage.getItem(key);
    return ENTRY_ACTION_PRESETS.find((preset) => preset === saved) ?? "default";
  } catch {
    return "default";
  }
}

export function setWebEntryPreset(preset: EntryActionPreset) {
  window.localStorage.setItem(key, preset);
  // The browser only emits storage events in other tabs.
  window.dispatchEvent(new Event(key));
}

function subscribe(refresh: () => void) {
  window.addEventListener(key, refresh);
  window.addEventListener("storage", refresh);
  return () => {
    window.removeEventListener(key, refresh);
    window.removeEventListener("storage", refresh);
  };
}

export function useWebEntryPreset() {
  return useSyncExternalStore(subscribe, readWebEntryPreset, readWebEntryPreset);
}

type Defaults = { received: string; gave: string };

export function webEntryLabels(lang: Lang, preset: EntryActionPreset, defaults: Defaults) {
  return preset === "default"
    ? { incoming: defaults.received, outgoing: defaults.gave }
    : entryActionLabels[lang][preset];
}

export function useWebEntryLabels(lang: Lang, defaults: Defaults) {
  return webEntryLabels(lang, useWebEntryPreset(), defaults);
}
