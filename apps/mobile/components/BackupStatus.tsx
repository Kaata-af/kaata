import { Ionicons } from "@expo/vector-icons";
import type { ComponentProps, ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { toneOf, type PlaceMark, type PlaceTone } from "../lib/backup-places";
import { colors, moneyPaper } from "../lib/colors";
import { rowDir, textDir } from "../lib/direction";
import { t } from "../lib/i18n";
import { gutter, icon, radius, ROW_MIN, space, typography } from "../lib/tokens";
import { markInk, SafetyMark } from "./SafetyMark";

const SHEET: Record<PlaceTone, { backgroundColor: string; borderColor: string }> = {
  good: { backgroundColor: moneyPaper.collect.paper, borderColor: moneyPaper.collect.edge },
  attention: { backgroundColor: colors.needsYouPaper, borderColor: colors.needsYouEdge },
  quiet: { backgroundColor: colors.bgMuted, borderColor: colors.borderSubtle },
};

/** The answer for all kaatas, first on the Backups page. */
export function BackupHeadline(props: {
  mark: PlaceMark;
  answer: string;
  /** Which kaatas it is about, when there are several. */
  who?: string;
  /** Where they are, or why something isn't there yet. */
  places: string;
  /** Up to when everything had arrived. */
  until?: string;
  when?: string;
  isRTL: boolean;
  /** What puts it right, and what came of it. */
  children?: ReactNode;
}) {
  const direction = textDir(props.isRTL);
  return (
    <View style={[s.sheet, SHEET[toneOf(props.mark)]]}>
      <View style={[s.headline, rowDir(props.isRTL)]} accessible>
        <SafetyMark mark={props.mark} size={44} />
        <View style={s.words}>
          <Text style={[s.answer, direction, { color: markInk(props.mark) }]}>{props.answer}</Text>
          {props.who ? <Text style={[s.who, direction]}>{props.who}</Text> : null}
          <Text style={[s.where, direction]}>{props.places}</Text>
          {props.until ? <Text style={[s.where, direction]}>{props.until}</Text> : null}
          {props.when ? <Text style={[s.last, direction]}>{props.when}</Text> : null}
        </View>
      </View>
      {props.children}
    </View>
  );
}

/** One place the kaatas are saved in. What can be done there unfolds below it. */
export function PlaceRow(props: {
  icon: ComponentProps<typeof Ionicons>["name"];
  label: string;
  mark: PlaceMark;
  state: string;
  when?: string;
  note?: string;
  open: boolean;
  disabled?: boolean;
  onPress: () => void;
  isRTL: boolean;
}) {
  const direction = textDir(props.isRTL);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[props.label, props.state, props.when, props.note]
        .filter(Boolean)
        .join(". ")}
      accessibilityHint={t(props.open ? "common.close" : "backups.manage")}
      accessibilityState={{ expanded: props.open, disabled: !!props.disabled }}
      disabled={props.disabled}
      onPress={props.onPress}
      style={({ pressed }) => [
        s.place,
        rowDir(props.isRTL),
        !props.open && s.divider,
        pressed && s.pressed,
      ]}
    >
      <Ionicons name={props.icon} size={icon.row} color={colors.textDefault} />
      <View style={s.words}>
        <Text style={[s.label, direction]}>{props.label}</Text>
        <View style={[s.state, rowDir(props.isRTL)]}>
          <SafetyMark mark={props.mark} size={18} />
          <Text style={[s.stateText, direction, { color: markInk(props.mark) }]}>
            {props.state}
          </Text>
        </View>
        {props.when ? <Text style={[s.meta, direction]}>{props.when}</Text> : null}
        {props.note ? <Text style={[s.meta, direction]}>{props.note}</Text> : null}
      </View>
      <Ionicons
        name={props.open ? "chevron-up" : "chevron-down"}
        size={icon.trailing}
        color={colors.textMuted}
      />
    </Pressable>
  );
}

const s = StyleSheet.create({
  sheet: {
    marginHorizontal: gutter.ledger,
    marginTop: space.lg,
    padding: space.lg,
    gap: space.lg,
    borderWidth: 1,
    borderRadius: radius.lg,
  },
  headline: { alignItems: "center", gap: space.md },
  words: { flex: 1, minWidth: 0 },
  answer: typography.heading,
  who: { ...typography.label, color: colors.textEmphasis, marginTop: 2 },
  where: { ...typography.bodySm, color: colors.textDefault, marginTop: space.xs },
  last: { ...typography.label, color: colors.textEmphasis, marginTop: 6 },
  place: {
    alignItems: "center",
    gap: 14,
    minHeight: ROW_MIN,
    paddingHorizontal: gutter.settings,
    paddingVertical: space.md,
  },
  divider: {
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  pressed: { backgroundColor: colors.bgMuted },
  label: { ...typography.label, color: colors.textEmphasis },
  state: { alignItems: "center", gap: 6, marginTop: 2 },
  stateText: { ...typography.labelBold, flex: 1 },
  meta: { ...typography.bodySm, color: colors.textSubtle, marginTop: 2 },
});
