import { useIsFocused } from "expo-router";
import { useEffect, useState } from "react";
import { setAppMeta } from "./db";
import { getAppMetaSync } from "./db-tx";

export type InventoryTab = "sell" | "goods";
// The stored words are older than the names of the tabs.
const stored = { sell: "pos", goods: "products" } as const;
const preferences = new Map<string, { tab: InventoryTab; write?: Promise<void> }>();

/** Known before the first frame, so neither tab stands there for a moment. */
function chosenTab(preference: string): InventoryTab {
  const kept = preferences.get(preference);
  if (kept) return kept.tab;
  const tab = getAppMetaSync(preference) === stored.sell ? "sell" : "goods";
  preferences.set(preference, { tab });
  return tab;
}

/** The tab this account last used in this kaata, on this phone. */
export function useInventoryTab(scope: string) {
  const preference = `inventory_tab:${scope}`;
  const focused = useIsFocused();
  const [tab, setTab] = useState(() => chosenTab(preference));
  useEffect(() => {
    // Another screen can have chosen the other one in the meantime.
    if (focused) setTab(chosenTab(preference));
  }, [focused, preference]);
  const select = (next: InventoryTab) => {
    if (next === tab) return;
    setTab(next);
    // Serialize rapid switches so a pending write cannot restore the older tab.
    const write = Promise.resolve(preferences.get(preference)?.write)
      .then(() => setAppMeta(preference, stored[next]))
      .catch(() => {});
    preferences.set(preference, { tab: next, write });
  };
  return [tab, select] as const;
}
