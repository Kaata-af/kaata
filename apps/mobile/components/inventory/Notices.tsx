import { Ionicons } from "@expo/vector-icons";
import type { ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "../../lib/colors";
import { inventoryCopy } from "../../lib/inventory-copy";
import { countDigits } from "../../lib/stock-text";
import { radius, space, TOUCH_MIN } from "../../lib/tokens";
import { transactionCopy } from "../../lib/transaction-copy";
import type { Inventory } from "../InventoryControls";
import { p, useLocaleText } from "./parts";

export function NoticeText({ attention, children }: { attention?: boolean; children: ReactNode }) {
  const { dir } = useLocaleText();
  return (
    <Text accessibilityLiveRegion="polite" style={[attention ? p.attention : p.hint, dir]}>
      {children}
    </Text>
  );
}

/** Above both lists: what waits on this phone, what failed, what somebody has to look
 *  at. Nothing at all while everything is in order. */
export function Notices({
  inventory,
  problems,
  onReview,
  onTransactions,
}: {
  inventory: Inventory;
  problems: number;
  onReview: () => void;
  onTransactions: () => void;
}) {
  const { locale, row, rtl, dir } = useLocaleText();
  const copy = inventoryCopy[locale];
  const tx = transactionCopy[locale];
  const waiting =
    inventory.records.some((record) => record.status === "pending") ||
    inventory.movements.some((m) => m.status === "pending");
  const refused =
    inventory.canAccessTransactions &&
    inventory.movements.some(
      (m) =>
        (m.kind === "sale" || m.kind === "purchase") &&
        (m.status === "blocked" || m.status === "conflict"),
    );
  const failed = inventory.loadingError
    ? copy.failed
    : inventory.syncWarning
      ? tx.syncFailed
      : null;
  if (!waiting && !refused && !failed && !problems) return null;
  const look = (label: string, onPress: () => void, testID: string) => (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [s.look, row, pressed && p.pressed]}
    >
      <Ionicons name="alert-circle-outline" size={20} color={colors.needsYouText} />
      <Text style={[p.attention, p.grow, dir]}>{label}</Text>
      <Ionicons
        name={rtl ? "chevron-back" : "chevron-forward"}
        size={16}
        color={colors.needsYouText}
      />
    </Pressable>
  );
  return (
    <View style={s.notices}>
      {waiting && <NoticeText>{inventory.onlineAccount ? tx.pending : tx.local}</NoticeText>}
      {failed && <NoticeText attention>{failed}</NoticeText>}
      {problems > 0 &&
        look(`${copy.review} · ${countDigits(problems)}`, onReview, "inventory-review")}
      {refused && look(`${tx.title} · ${tx.review}`, onTransactions, "inventory-transactions")}
    </View>
  );
}

const s = StyleSheet.create({
  notices: { gap: space.sm },
  look: {
    minHeight: TOUCH_MIN,
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.needsYouEdge,
    backgroundColor: colors.needsYouPaper,
  },
});
