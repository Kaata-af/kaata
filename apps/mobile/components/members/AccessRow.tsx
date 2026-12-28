import { Ionicons } from "@expo/vector-icons";
import type { ComponentProps, ReactNode } from "react";
import { Pressable, StyleSheet, Switch, Text, View } from "react-native";
import { colors } from "../../lib/colors";
import {
  SETTINGS_ROW_HINT_MARGIN_TOP,
  SETTINGS_ROW_ICON_GAP,
  SETTINGS_ROW_PADDING_X,
  SETTINGS_ROW_PADDING_Y,
} from "../../lib/design-tokens";
import { rowDir, textDir } from "../../lib/direction";
import { usePrimary } from "../../lib/primary-theme";
import { icon as iconSize, typography } from "../../lib/tokens";
import { Appear } from "./Appear";
import { DIMMED } from "./ChoiceMark";

type IconName = ComponentProps<typeof Ionicons>["name"];
/** Where the words of a row begin; what a row opens starts there too. */
export const WORDS_AT = iconSize.row + SETTINGS_ROW_ICON_GAP;

type RowProps = {
  icon?: IconName;
  label: string;
  value?: string | null;
  /** The usual line, or "Saving…" and what came of it, in the same place. */
  line?: string | null;
  disabled?: boolean;
  isRTL: boolean;
  isLast?: boolean;
};

function RowBody(props: RowProps & { end: ReactNode }) {
  const { isRTL, disabled } = props;
  const inset = SETTINGS_ROW_PADDING_X + (props.icon ? 0 : WORDS_AT);
  return (
    <View
      style={[
        styles.row,
        !props.icon && styles.nested,
        rowDir(isRTL),
        isRTL ? { paddingRight: inset } : { paddingLeft: inset },
        !props.isLast && styles.divider,
      ]}
    >
      {props.icon ? (
        <Ionicons
          name={props.icon}
          size={iconSize.row}
          color={colors.textDefault}
          style={disabled && { opacity: DIMMED }}
        />
      ) : null}
      <View style={styles.text}>
        <Text style={[styles.label, textDir(isRTL)]}>{props.label}</Text>
        {props.value ? (
          <Text style={[styles.value, textDir(isRTL)]}>{props.value}</Text>
        ) : null}
        {props.line ? (
          <Text style={[styles.line, textDir(isRTL)]} accessibilityLiveRegion="polite">
            {props.line}
          </Text>
        ) : null}
      </View>
      <View collapsable={false} style={disabled && { opacity: DIMMED }}>{props.end}</View>
    </View>
  );
}

/** On means they see it. The whole row answers, not only the switch. */
export function SwitchRow(props: RowProps & { on: boolean; onChange: (on: boolean) => void }) {
  const primary = usePrimary();
  return (
    <Pressable
      onPress={() => props.onChange(!props.on)}
      disabled={props.disabled}
      accessibilityRole="switch"
      accessibilityLabel={props.label}
      accessibilityHint={props.line ?? undefined}
      accessibilityState={{ checked: props.on, disabled: !!props.disabled }}
      style={({ pressed }) => pressed && { backgroundColor: colors.bgMuted }}
    >
      <RowBody
        {...props}
        end={
          <View pointerEvents="none" importantForAccessibility="no-hide-descendants">
            <Switch
              value={props.on}
              accessible={false}
              trackColor={{ false: colors.borderDefault, true: primary.color }}
            />
          </View>
        }
      />
    </Pressable>
  );
}

/** Shows what is chosen; a tap opens the choices in the same place. */
export function ChoiceRow(
  props: RowProps & {
    open: boolean;
    /** Absent when there is nothing to open; the line says why. */
    onToggle?: () => void;
    children?: ReactNode;
  },
) {
  const { open, onToggle, disabled } = props;
  const off = disabled || !onToggle;
  return (
    <>
      <Pressable
        onPress={onToggle}
        disabled={off}
        accessibilityRole="button"
        accessibilityLabel={[props.label, props.value].filter(Boolean).join(". ")}
        accessibilityHint={props.line ?? undefined}
        accessibilityState={{ expanded: open, disabled: !!off }}
        style={({ pressed }) => pressed && { backgroundColor: colors.bgMuted }}
      >
        <RowBody
          {...props}
          end={
            <Ionicons
              name={open ? "chevron-up" : "chevron-down"}
              size={iconSize.trailing}
              color={colors.textMuted}
              style={!onToggle && !disabled && { opacity: DIMMED }}
            />
          }
        />
      </Pressable>
      {open && !off ? <Appear>{props.children}</Appear> : null}
    </>
  );
}

const styles = StyleSheet.create({
  row: {
    alignItems: "center",
    minHeight: 56,
    gap: SETTINGS_ROW_ICON_GAP,
    paddingVertical: SETTINGS_ROW_PADDING_Y,
    paddingHorizontal: SETTINGS_ROW_PADDING_X,
  },
  nested: { minHeight: 52, paddingVertical: 8 },
  divider: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.borderSubtle },
  text: { flex: 1, minWidth: 0 },
  label: { ...typography.label, color: colors.textDefault },
  value: { ...typography.bodySm, color: colors.textSubtle, marginTop: 1 },
  line: { ...typography.hint, color: colors.textSubtle, marginTop: SETTINGS_ROW_HINT_MARGIN_TOP },
});
