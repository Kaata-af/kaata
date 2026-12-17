import { Ionicons } from "@expo/vector-icons";
import { Platform, Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { billBookCopy } from "../lib/bill-book-copy";
import { colors } from "../lib/colors";
import { customerReference } from "../lib/customer-reference";
import { bidiIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { getLocale, t } from "../lib/i18n";
import { extraCopy } from "../lib/tally-extras";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import type { TransferAccount } from "../lib/transfer-model";

type Props = {
  disabled: boolean;
  cash: boolean;
  incoming: boolean;
  allowCash: boolean;
  allowParty: boolean;
  gold: boolean;
  party: TransferAccount | null;
  onCash: (value: boolean) => void;
  onParty: () => void;
  onClear: () => void;
};

export function TallyCashParty(props: Props) {
  const { party, disabled, allowCash, allowParty, cash, incoming, gold } = props;
  const locale = getLocale();
  const copy = billBookCopy[locale];
  const label = extraCopy[locale];
  const rtl = useIsRTL();
  const row = rowDir(rtl);
  const dir = textDir(rtl);
  if (!allowCash && !allowParty && !party) return null;
  return (
    <View style={s.group}>
      <View style={[s.options, row]}>
        {allowCash && (
          <View style={[s.option, row]}>
            <Ionicons name="cash-outline" size={19} color={colors.textDefault} />
            <Text style={[s.title, dir]}>{copy.cash}</Text>
            <Switch
              testID="entry-cash"
              accessibilityLabel={incoming ? label.cashIn : label.cashOut}
              value={cash}
              disabled={disabled}
              trackColor={{ true: colors.textDefault }}
              thumbColor={Platform.OS === "android" ? colors.bgDefault : undefined}
              onValueChange={props.onCash}
            />
          </View>
        )}
        {allowParty && (
          <Pressable
            testID="entry-party"
            accessibilityRole="button"
            accessibilityLabel={copy.chooseAccount + (gold ? "" : " · " + copy.gold)}
            accessibilityState={{ selected: !!party, disabled }}
            onPress={props.onParty}
            disabled={disabled}
            style={({ pressed }) => [
              s.option,
              row,
              !!party && s.selected,
              (pressed || disabled) && s.dim,
            ]}
          >
            <Ionicons name="swap-horizontal-outline" size={19} color={colors.textDefault} />
            <Text style={[s.title, dir]}>{copy.party}</Text>
            {!gold && <Ionicons name="sparkles" size={16} color={colors.gold} />}
            <Ionicons
              name={rtl ? "chevron-back" : "chevron-forward"}
              size={16}
              color={colors.textSubtle}
            />
          </Pressable>
        )}
      </View>
      {party && (
        <View style={[s.chosen, row]}>
          <Text style={[s.title, dir]}>
            {bidiIsolate(party.name) + " · " + customerReference(party)}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("common.cancel") + " " + copy.party}
            style={s.clear}
            disabled={disabled}
            onPress={props.onClear}
          >
            <Ionicons name="close" size={20} color={colors.textSubtle} />
          </Pressable>
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  group: { gap: space.sm },
  options: { flexWrap: "wrap", gap: space.sm },
  option: {
    flexGrow: 1,
    flexBasis: 146,
    minHeight: TOUCH_MIN + 4,
    paddingHorizontal: space.md,
    borderWidth: 1,
    borderRadius: radius.md,
    borderColor: colors.borderDefault,
    alignItems: "center",
    gap: space.sm,
  },
  selected: { borderColor: colors.textDefault, backgroundColor: colors.bgMuted },
  chosen: {
    alignItems: "center",
    backgroundColor: colors.bgMuted,
    paddingStart: space.md,
    borderRadius: radius.md,
  },
  clear: { width: TOUCH_MIN, minHeight: TOUCH_MIN, alignItems: "center", justifyContent: "center" },
  dim: { opacity: 0.55 },
  title: { ...typography.label, color: colors.textDefault, flex: 1 },
});
