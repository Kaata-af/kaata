import { Ionicons } from "@expo/vector-icons";
import { StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { space, typography } from "../lib/tokens";
import { formatTransactionAmount } from "../lib/transaction-view";

type Props = {
  incoming: bigint;
  outgoing: bigint;
  inLabel: string;
  outLabel: string;
  incomplete?: boolean;
  testID?: string;
};

// The two widths show shares of the total. The amounts stay in minor units.
export function FlowComparison({
  incoming,
  outgoing,
  inLabel,
  outLabel,
  incomplete,
  testID,
}: Props) {
  const rtl = useIsRTL();
  const row = rowDir(rtl);
  const dir = textDir(rtl);
  const sides = [
    { label: inLabel, value: incoming, icon: "arrow-down", color: colors.collectStrong },
    { label: outLabel, value: outgoing, icon: "arrow-up", color: colors.payStrong },
  ] as const;
  return (
    <View style={s.group}>
      <View style={[s.amounts, row]}>
        {sides.map(({ label, value, icon, color }) => (
          <View key={icon} style={s.column}>
            <View style={[s.label, row]}>
              <Ionicons name={icon} size={16} color={color} style={s.arrow} />
              <Text style={[s.caption, dir]}>{label}</Text>
            </View>
            <Text style={[s.value, dir, { color }]} numberOfLines={1} adjustsFontSizeToFit>
              {incomplete ? "…" : ltrIsolate(formatTransactionAmount(value))}
            </Text>
          </View>
        ))}
      </View>
      {!incomplete && incoming + outgoing > 0 && (
        <View style={[s.ratio, row]} testID={testID}>
          {sides.map(
            ({ icon, value, color }) =>
              value > 0 && (
                <View
                  key={icon}
                  style={{ flex: Number(value), backgroundColor: color, borderRadius: 3 }}
                />
              ),
          )}
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  group: { gap: space.sm },
  amounts: { gap: space.lg, alignItems: "flex-end" },
  column: { flex: 1, minWidth: 0, gap: 2 },
  label: { alignItems: "center", gap: space.xs },
  caption: { ...typography.bodySm, flexShrink: 1, color: colors.textSubtle },
  arrow: { transform: [{ rotate: "45deg" }] },
  value: { ...typography.numRow, fontSize: 18, lineHeight: 26 },
  ratio: { height: 6, gap: 3 },
});
