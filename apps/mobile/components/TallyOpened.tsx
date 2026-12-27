// What stands between an opened tally and its bar: the photos line, what a
// correction would change, and the one or two sentences that say why. Everything
// comes from lib/record-view.ts; nothing here decides anything.
import { Ionicons } from "@expo/vector-icons";
import type { ComponentProps, ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ltrIsolate } from "../lib/bidi";
import { colors } from "../lib/colors";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import type { EditKey } from "../lib/edit-copy";
import { actionLabel, changeLabel, editText, recordText, valueText } from "../lib/edit-text";
import { fonts, monoLineHeight, sansLineHeight } from "../lib/fonts";
import { formatMinorAmount } from "../lib/money";
import type {
  CompareLine,
  RecordButton,
  RecordComparison,
  RecordText,
  RecordValue,
} from "../lib/record-view";
import { icon, radius, TOUCH_MIN } from "../lib/tokens";

type IconName = ComponentProps<typeof Ionicons>["name"];

/** Always there, so nothing moves when the network has counted the files. */
export function PhotosLine({ count, onPress }: { count: number | null; onPress: () => void }) {
  const isRTL = useIsRTL();
  const label = count ? `${editText("photos")} ${ltrIsolate(`(${count})`)}` : editText("photos");
  return (
    <Pressable
      testID="tally-photos"
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [styles.photos, rowDir(isRTL), pressed && styles.pressed]}
    >
      <Ionicons name="attach-outline" size={icon.trailing} color={colors.textSubtle} />
      <Text style={styles.photosText}>{label}</Text>
      <Ionicons
        name={isRTL ? "chevron-back" : "chevron-forward"}
        size={14}
        color={colors.textMuted}
      />
    </Pressable>
  );
}

/** Whose sign stands before a sentence. The rest is plain information. */
const signs: Partial<Record<EditKey, IconName>> = {
  whySending: "cloud-offline-outline",
  undoLater: "cloud-offline-outline",
  whyMovingLater: "cloud-offline-outline",
  whyMoving: "time-outline",
  undoing: "time-outline",
  fixOutWait: "time-outline",
  dropOut: "time-outline",
  whySettled: "lock-closed-outline",
  whyClosed: "lock-closed-outline",
  whyOpening: "lock-closed-outline",
  whyPreLink: "lock-closed-outline",
  whyAdd: "lock-closed-outline",
  whyView: "lock-closed-outline",
  whyReadOnly: "lock-closed-outline",
  corrected: "git-compare-outline",
  replaced: "git-compare-outline",
  transferTo: "swap-horizontal-outline",
  transferFrom: "swap-horizontal-outline",
  conversion: "swap-horizontal-outline",
  undone: "arrow-undo-outline",
  isUndo: "arrow-undo-outline",
  whyBill: "receipt-outline",
  whyBillClosed: "receipt-outline",
  whyHawala: "receipt-outline",
  whyHawalaClosed: "receipt-outline",
  whyStockMine: "cube-outline",
  whyStockDirect: "cube-outline",
  moveFailed: "alert-circle-outline",
  fixNotSent: "alert-circle-outline",
  changeNotSent: "alert-circle-outline",
  deleteNotSent: "alert-circle-outline",
  whyLinkedTheirs: "alert-circle-outline",
  whyLinkedDirect: "alert-circle-outline",
  otherSignIn: "alert-circle-outline",
  otherSignInDirect: "alert-circle-outline",
  whyDeleting: "cloud-offline-outline",
  thenTheyOwe: "calculator-outline",
  thenYouOwe: "calculator-outline",
  thenEven: "calculator-outline",
};

/** What somebody asks for, and what did not work, is said in full ink. */
const loud: readonly EditKey[] = [
  "dropIn",
  "fixNotSent",
  "changeNotSent",
  "deleteNotSent",
  "otherSignIn",
  "otherSignInDirect",
];

function Line({
  name,
  onPress,
  onClose,
  closing,
  children,
}: {
  name: IconName;
  /** The link at the end of the sentence. The whole line takes the press, so it is
   *  as easy to hit as a button. */
  onPress?: () => void;
  /** The cross at the end. A line has it or the link, never both. */
  onClose?: () => void;
  closing?: boolean;
  children: ReactNode;
}) {
  const isRTL = useIsRTL();
  const content = (
    <>
      <Ionicons
        name={name}
        size={icon.trailing}
        color={colors.textSubtle}
        style={styles.sign}
        accessibilityElementsHidden
        importantForAccessibility="no"
      />
      <Text style={[styles.reasonText, textDir(isRTL)]}>{children}</Text>
    </>
  );
  if (!onPress)
    return (
      <View style={[styles.reason, rowDir(isRTL)]}>
        {content}
        {onClose ? (
          <Pressable
            testID="tally-close-reason"
            accessibilityRole="button"
            accessibilityLabel={editText("close")}
            disabled={closing}
            onPress={onClose}
            style={({ pressed }) => [
              styles.close,
              isRTL ? styles.closeRTL : styles.closeLTR,
              (pressed || closing) && styles.pressed,
            ]}
          >
            <Ionicons name="close" size={icon.trailing} color={colors.textSubtle} />
          </Pressable>
        ) : null}
      </View>
    );
  return (
    <Pressable
      testID="tally-link"
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.reason,
        styles.pressable,
        rowDir(isRTL),
        pressed && styles.pressed,
      ]}
    >
      {content}
    </Pressable>
  );
}

/** What a credit limit says about the last try. */
export function TallyNotice({ text }: { text?: string | null }) {
  return text ? (
    <View accessibilityLiveRegion="polite">
      <Line name="alert-circle-outline">{text}</Line>
    </View>
  ) : null;
}

/** Sentences of one thought stand together, and the balance afterwards follows what
 *  somebody asks for. A refusal has a cross: it goes when it was read. */
export function TallyReasons({
  reasons,
  link,
  onLink,
  onClose,
  closing,
}: {
  reasons: readonly RecordText[];
  link?: RecordButton | null;
  onLink?: () => void;
  onClose?: () => void;
  closing?: boolean;
}) {
  if (!reasons.length) return null;
  const [first] = reasons;
  return (
    <Line
      name={signs[first.key] ?? "information-circle-outline"}
      onPress={link ? onLink : undefined}
      onClose={onClose}
      closing={closing}
    >
      {reasons.map((reason, at) => (
        <Text key={reason.key} style={loud.includes(reason.key) && styles.loud}>
          {at ? " " : ""}
          {recordText(reason)}
          {reason.key === "dropIn" && at < reasons.length - 1 ? "." : ""}
        </Text>
      ))}
      {link && onLink ? (
        <>
          {" "}
          <Text style={styles.link}>{actionLabel(link)}</Text>
        </>
      ) : null}
    </Line>
  );
}

/** Amounts without the currency: the row above has just said it. */
function shown(value: RecordValue | null): string {
  if (!value) return editText("nothing");
  return "money" in value ? ltrIsolate(formatMinorAmount(value.money.minor)) : valueText(value);
}

function Change({ line }: { line: CompareLine }) {
  const isRTL = useIsRTL();
  const money = line.field === "amount";
  const note = line.field === "note";
  return (
    <View
      accessible
      accessibilityLabel={changeLabel(line)}
      style={[styles.change, rowDir(isRTL)]}
    >
      <Text style={[styles.field, textDir(isRTL)]}>{editText(line.field)}</Text>
      <View style={[styles.values, rowDir(isRTL)]}>
        <Text
          style={[styles.old, money && styles.money, note && styles.note, textDir(isRTL)]}
          numberOfLines={note ? 2 : undefined}
        >
          {shown(line.before)}
        </Text>
        <Ionicons
          name={isRTL ? "arrow-back" : "arrow-forward"}
          size={14}
          color={colors.textMuted}
          style={styles.arrow}
        />
        <Text
          style={[styles.new, money && styles.money, note && styles.note, textDir(isRTL)]}
          numberOfLines={note ? 2 : undefined}
        >
          {shown(line.after)}
        </Text>
      </View>
    </View>
  );
}

/** Only what differs. A screen reader hears "Amount: before 5,000 AFN, now 500 AFN". */
export function TallyComparison({ compare }: { compare: RecordComparison }) {
  const isRTL = useIsRTL();
  return (
    <View testID="tally-compare" style={styles.compare}>
      <Text style={[styles.compareTitle, textDir(isRTL)]}>{recordText(compare.title)}</Text>
      {compare.lines.map((line) => (
        <Change key={line.field} line={line} />
      ))}
    </View>
  );
}

const text13 = { fontSize: 13, lineHeight: sansLineHeight(13, 20) } as const;
const styles = StyleSheet.create({
  photos: {
    alignItems: "center",
    alignSelf: "stretch",
    gap: 6,
    minHeight: TOUCH_MIN,
    paddingHorizontal: 14,
  },
  pressed: { opacity: 0.6 },
  photosText: {
    fontSize: 12,
    fontFamily: fonts.sansRegular,
    lineHeight: sansLineHeight(12, 19),
    color: colors.textSubtle,
  },
  reason: {
    gap: 8,
    alignItems: "flex-start",
    paddingTop: 2,
    paddingHorizontal: 14,
    paddingBottom: 10,
  },
  pressable: { minHeight: TOUCH_MIN },
  sign: { marginTop: 2 },
  reasonText: {
    ...text13,
    flex: 1,
    minWidth: 0,
    fontFamily: fonts.sansRegular,
    color: colors.textSubtle,
  },
  // Keep the whole 44pt target but align its icon with the first line.
  close: { width: TOUCH_MIN, height: TOUCH_MIN, alignItems: "center", paddingTop: 2 },
  closeLTR: { marginRight: -14 },
  closeRTL: { marginLeft: -14 },
  loud: { fontFamily: fonts.sansSemi, color: colors.textEmphasis },
  link: {
    fontFamily: fonts.sansSemi,
    color: colors.textEmphasis,
    textDecorationLine: "underline",
  },
  compare: {
    marginHorizontal: 14,
    marginTop: 2,
    marginBottom: 10,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.sm,
    backgroundColor: colors.bgDefault,
  },
  compareTitle: { ...text13, fontFamily: fonts.sansSemi, color: colors.textEmphasis },
  change: { alignItems: "flex-start", gap: 10, paddingTop: 6 },
  field: { ...text13, minWidth: 52, fontFamily: fonts.sansRegular, color: colors.textSubtle },
  values: { flex: 1, minWidth: 0, flexWrap: "wrap", alignItems: "flex-start", columnGap: 8 },
  old: { ...text13, flexShrink: 1, fontFamily: fonts.sansRegular, color: colors.textMuted },
  new: { ...text13, flexShrink: 1, fontFamily: fonts.sansBold, color: colors.textEmphasis },
  money: { fontFamily: fonts.monoSemi, lineHeight: monoLineHeight(13, 20) },
  note: { flexBasis: "100%" },
  arrow: { marginTop: 3 },
});
