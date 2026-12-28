import { Ionicons } from "@expo/vector-icons";
import type { ComponentProps, ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { colors } from "../../lib/colors";
import { rowDir, textDir } from "../../lib/direction";
import { fonts } from "../../lib/fonts";
import { t } from "../../lib/i18n";
import { icon as iconSize, typography } from "../../lib/tokens";
import { PublicPersonAvatar } from "../PublicPersonAvatar";

const AVATAR = 40;
const FRAME = 4; // PublicPersonAvatar's own, so the circle sits on the 20 px line
const DOT = 12;

/** One person: picture, name, what they may do. Everything else is a tap away. */
export function PersonRow(props: {
  name: string;
  /** Stands in front of the sentence, a little stronger. */
  role?: string | null;
  line: string;
  picture?: string | null;
  gold?: boolean;
  online?: boolean;
  /** In the picture's place, for somebody who is leaving or a link. */
  icon?: ComponentProps<typeof Ionicons>["name"];
  onPress?: () => void;
  disabled?: boolean;
  chevron?: boolean;
  trailing?: ReactNode;
  isRTL: boolean;
  isLast?: boolean;
}) {
  const { isRTL, onPress } = props;
  const spoken = [
    props.gold ? `${props.name}, ${t("peopleProfile.gold")}` : props.name,
    props.role,
    props.line,
  ].filter(Boolean);
  const body = (
    <View
      style={[styles.row, rowDir(isRTL), isRTL ? styles.paddingRTL : styles.padding]}
    >
      <View style={styles.avatar}>
        {props.icon ? (
          <Ionicons name={props.icon} size={iconSize.row} color={colors.textSubtle} />
        ) : (
          <PublicPersonAvatar
            size={AVATAR}
            person={{
              name: props.name,
              picture_url: props.picture ?? undefined,
              is_gold: props.gold,
            }}
          />
        )}
        {props.online ? (
          <View style={[styles.dot, isRTL ? { left: FRAME - 1 } : { right: FRAME - 1 }]} />
        ) : null}
      </View>
      <View style={styles.text}>
        <Text style={[styles.name, textDir(isRTL)]} numberOfLines={1}>
          {props.name}
        </Text>
        <Text
          style={[styles.line, textDir(isRTL)]}
          numberOfLines={2}
          accessibilityLiveRegion={props.trailing ? "polite" : "none"}
        >
          {props.role ? <Text style={styles.role}>{props.role}</Text> : null}
          {props.role ? " · " : null}
          {props.line}
        </Text>
      </View>
      {props.trailing}
      {props.chevron ? (
        <Ionicons
          name={isRTL ? "chevron-back" : "chevron-forward"}
          size={iconSize.trailing}
          color={colors.textMuted}
        />
      ) : null}
    </View>
  );
  const divider = props.isLast ? null : (
    <View style={[styles.divider, isRTL ? styles.insetRTL : styles.inset]} />
  );
  if (!onPress)
    return (
      <View collapsable={false} accessible={!props.trailing} accessibilityLabel={spoken.join(". ")}>
        {body}
        {divider}
      </View>
    );
  return (
    <Pressable
      onPress={onPress}
      disabled={props.disabled}
      accessibilityRole="button"
      accessibilityLabel={spoken.join(". ")}
      accessibilityState={{ disabled: !!props.disabled }}
      style={({ pressed }) => pressed && { backgroundColor: colors.bgMuted }}
    >
      {body}
      {divider}
    </Pressable>
  );
}

const TEXT_INSET = 16 + AVATAR + 2 * FRAME + 12;

const styles = StyleSheet.create({
  row: { minHeight: 72, alignItems: "center", gap: 12, paddingVertical: 10 },
  padding: { paddingLeft: 16, paddingRight: 20 },
  paddingRTL: { paddingLeft: 20, paddingRight: 16 },
  avatar: {
    width: AVATAR + 2 * FRAME,
    height: AVATAR + 2 * FRAME,
    alignItems: "center",
    justifyContent: "center",
  },
  dot: {
    position: "absolute",
    bottom: FRAME - 1,
    width: DOT,
    height: DOT,
    borderRadius: DOT / 2,
    // A literal on purpose: "reachable nearby" is no balance color, and
    // lib/colors has no bright green that isn't one.
    backgroundColor: "#22c55e",
    borderWidth: 2,
    borderColor: colors.bgDefault,
  },
  text: { flex: 1, minWidth: 0 },
  name: { ...typography.title, color: colors.textEmphasis },
  line: { ...typography.bodySm, color: colors.textSubtle, marginTop: 1 },
  role: { fontFamily: fonts.sansMedium, color: colors.textDefault },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.borderSubtle },
  inset: { marginLeft: TEXT_INSET },
  insetRTL: { marginRight: TEXT_INSET },
});
