import { Ionicons } from "@expo/vector-icons";
import { StyleSheet, Text, View } from "react-native";
import { rowDir, useIsRTL } from "../lib/direction";
import { fonts } from "../lib/fonts";
import { t } from "../lib/i18n";
import { radius } from "../lib/tokens";

/** Always label the check with the plan. It denotes membership, never identity verification. */
export function ProBadge({ compact = false }: { compact?: boolean }) {
  const rtl = useIsRTL();
  return (
    <View
      accessible
      accessibilityLabel={t("peopleSearch.proMember")}
      style={[styles.badge, compact && styles.compact, rowDir(rtl)]}
    >
      <Ionicons
        name="checkmark-circle"
        size={compact ? 15 : 18}
        color="#A96B00"
        accessible={false}
      />
      <Text style={[styles.text, compact && styles.short]} numberOfLines={1}>
        {t(compact ? "peopleSearch.proShort" : "peopleSearch.proBadge")}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingVertical: 3,
    paddingHorizontal: 9,
    backgroundColor: "#FFF3D3",
    borderRadius: radius.pill,
    flexShrink: 0,
  },
  compact: { paddingVertical: 1, paddingHorizontal: 5, gap: 2 },
  text: { color: "#714600", fontSize: 13, fontFamily: fonts.sansSemi },
  short: { fontSize: 11 },
});
