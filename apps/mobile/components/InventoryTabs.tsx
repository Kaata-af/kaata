import { useIsFocused } from "expo-router";
import { useEffect, useState, type ReactNode } from "react";
import { Keyboard, Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { setAppMeta } from "../lib/db";
import { getAppMetaSync } from "../lib/db-tx";
import { rowDir, useIsRTL } from "../lib/direction";
import { getLocale } from "../lib/i18n";
import { inventoryCopy } from "../lib/inventory-copy";
import { space, TOUCH_MIN, typography } from "../lib/tokens";

const tabs = ["products", "pos"] as const;
type Tab = (typeof tabs)[number];
const preferences = new Map<string, { tab: Tab; write?: Promise<void> }>();
/** Known before the first frame, so neither tab stands there for a moment. */
function chosenTab(preference: string): Tab {
  const kept = preferences.get(preference);
  if (kept) return kept.tab;
  const tab = getAppMetaSync(preference) === "pos" ? "pos" : "products";
  preferences.set(preference, { tab });
  return tab;
}

export function InventoryTabs({
  scope,
  products,
  pos,
}: {
  scope: string;
  products: ReactNode;
  pos: ReactNode;
}) {
  const copy = inventoryCopy[getLocale()];
  const rtl = useIsRTL();
  const focused = useIsFocused();
  const preference = `inventory_tab:${scope}`;
  const [selection, setSelection] = useState<{ tab: Tab; visitedBoth: boolean }>(() => ({
    tab: chosenTab(preference),
    visitedBoth: false,
  }));

  useEffect(() => {
    if (!focused) return;
    // Another screen can have chosen the other one in the meantime.
    const tab = chosenTab(preference);
    setSelection((current) => (current.tab === tab ? current : { tab, visitedBoth: true }));
  }, [focused, preference]);

  function select(tab: Tab) {
    if (selection.tab === tab) return;
    Keyboard.dismiss();
    setSelection({ tab, visitedBoth: true });
    // Serialize rapid switches so a pending write cannot restore the older tab.
    const write = Promise.resolve(preferences.get(preference)?.write)
      .then(() => setAppMeta(preference, tab))
      .catch(() => {});
    preferences.set(preference, { tab, write });
  }

  return (
    <View style={s.grow}>
      <View accessibilityRole="tablist" style={[s.tabs, rowDir(rtl)]}>
        {tabs.map((tab) => {
          const selected = selection.tab === tab;
          return (
            <Pressable
              key={tab}
              testID={`inventory-tab-${tab}`}
              accessibilityRole="tab"
              accessibilityLabel={tab === "pos" ? copy.posTitle : copy.active}
              accessibilityState={{ selected }}
              onPress={() => select(tab)}
              style={[s.tab, selected && s.selected]}
            >
              <Text style={[s.label, selected && s.selectedLabel]}>
                {tab === "pos" ? copy.pos : copy.active}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {tabs.map((tab) =>
        selection.visitedBoth || selection.tab === tab ? (
          <View key={tab} style={selection.tab === tab ? s.grow : s.hidden}>
            {tab === "products" ? products : pos}
          </View>
        ) : null,
      )}
    </View>
  );
}

const s = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  hidden: { display: "none" },
  tabs: {
    paddingHorizontal: space.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  tab: {
    flex: 1,
    minHeight: TOUCH_MIN,
    padding: space.sm,
    alignItems: "center",
    justifyContent: "center",
    borderBottomWidth: 2,
    borderBottomColor: "transparent",
  },
  selected: { borderBottomColor: colors.textEmphasis },
  label: { ...typography.label, color: colors.textSubtle, textAlign: "center" },
  selectedLabel: { ...typography.labelBold, color: colors.textEmphasis },
});
