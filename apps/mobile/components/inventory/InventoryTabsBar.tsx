import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "../../lib/colors";
import { space, TOUCH_MIN, typography } from "../../lib/tokens";
import { p, useLocaleText } from "./parts";

export type InventoryTab = "sell" | "goods";

/** The two jobs in a shop. Selling comes first: it happens fifty times a day. */
export function InventoryTabsBar({
  value,
  onChange,
}: {
  value: InventoryTab;
  onChange: (tab: InventoryTab) => void;
}) {
  const { c, row } = useLocaleText();
  return (
    <View accessibilityRole="tablist" style={[s.tabs, row]}>
      {(["sell", "goods"] as const).map((tab) => {
        const selected = tab === value;
        return (
          <Pressable
            key={tab}
            testID={`inventory-tab-${tab}`}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => onChange(tab)}
            style={[s.tab, p.grow, selected && s.selected]}
          >
            <Text style={[s.label, selected && s.selectedLabel]}>{c[tab]}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const s = StyleSheet.create({
  tabs: {
    marginHorizontal: space.lg,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  tab: {
    minHeight: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
    borderBottomWidth: 2,
    borderBottomColor: "transparent",
  },
  selected: { borderBottomColor: colors.textEmphasis },
  label: { ...typography.label, color: colors.textSubtle, textAlign: "center" },
  selectedLabel: { ...typography.labelBold, color: colors.textEmphasis },
});
