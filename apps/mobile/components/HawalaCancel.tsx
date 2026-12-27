// The one page before a hawala is cancelled: which one it is, what happens to the
// money of each side, that it stays in the journal, and why. This page is the
// question, so no second one comes after its red button.
import { StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { bidiIsolate, textDir, useIsRTL } from "../lib/direction";
import { amountText, editText, recordText, sentence } from "../lib/edit-text";
import { hawalaSides, type HawalaBalances } from "../lib/hawala-cancel";
import { fromTo } from "../lib/from-to";
import { hawalaCopy } from "../lib/hawala-copy";
import { hawalaDate, type HawalaCalendar, type HawalaRecord } from "../lib/hawala-model";
import { getLocale } from "../lib/i18n";
import { radius, space, typography } from "../lib/tokens";
import { FormField } from "./FormField";

export function HawalaCancel({
  hawala,
  balances,
  calendar,
  reason,
  locked,
  onReason,
  reasonField,
}: {
  hawala: HawalaRecord;
  balances: HawalaBalances;
  calendar: HawalaCalendar;
  reason: string;
  /** It is on its way, so the words can't change any more. */
  locked: boolean;
  onReason: (reason: string) => void;
  reasonField?: React.ComponentProps<typeof FormField>;
}) {
  const c = hawalaCopy[getLocale()];
  const rtl = useIsRTL();
  const dir = textDir(rtl);
  return (
    <>
      <View style={s.card}>
        <Text style={[s.hint, dir]}>
          {c[hawala.direction]} · {bidiIsolate("#" + hawala.number)}
        </Text>
        <Text style={[s.hint, dir]}>
          {hawalaDate(hawala, getLocale(), calendar)}
        </Text>
        <Text style={[s.amount, dir]}>{amountText(hawala.amount_minor, hawala.currency)}</Text>
        {fromTo.map(({ party }) => (
          <Text key={party} style={[s.label, dir]}>
            {c[party]} · {bidiIsolate(hawala[party].name)}
          </Text>
        ))}
      </View>
      <View style={s.effects} testID="hawala-cancel-effects">
        {hawalaSides(hawala, balances).map(({ side, name, lines }) => (
          <View key={side} style={s.side}>
            <Text style={[s.hint, dir]}>
              {c[side]} · {bidiIsolate(name)}
            </Text>
            {lines.map((line) => (
              <Text key={line.key} style={[s.label, dir]}>
                {sentence(recordText(line))}
              </Text>
            ))}
          </View>
        ))}
      </View>
      <Text style={[s.body, dir]}>{editText("hawalaCancelBody")}</Text>
      <FormField
        {...reasonField}
        label={editText("hawalaReason")}
        required
        value={reason}
        maxLength={240}
        editable={!locked}
        testID="hawala-cancel-reason"
        onChangeText={onReason}
      />
    </>
  );
}

const s = StyleSheet.create({
  card: {
    gap: space.sm,
    padding: space.lg,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderDefault,
  },
  effects: {
    gap: space.lg,
    padding: space.lg,
    borderRadius: radius.md,
    backgroundColor: colors.bgMuted,
  },
  side: { gap: space.xs },
  amount: { ...typography.heading, color: colors.textEmphasis },
  label: { ...typography.labelBold, color: colors.textDefault },
  body: { ...typography.body, color: colors.textDefault },
  hint: { ...typography.body, color: colors.textSubtle },
});
