import { ProtectedModal as Modal } from "./ProtectedModal";
import { SheetBackdrop } from "./SheetBackdrop";
import { useOverlayAnimation } from "../lib/use-overlay-animation";
import { useSheetDrag } from "../lib/use-sheet-drag";
import { SheetHandle } from "./SheetHandle";
import { SheetSurface } from "./SheetSurface";
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Animated,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ViewInstance,
} from "react-native";
import type { ComponentProps, ReactNode } from "react";
import { colors } from "../lib/colors";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { fonts } from "../lib/fonts";
import { t } from "../lib/i18n";
import { icon, radius, TOUCH_MIN, typography } from "../lib/tokens";

export type SheetAction = {
  label: string;
  icon?: ComponentProps<typeof Ionicons>["name"];
  destructive?: boolean;
  disabled?: boolean;
  /** A reviewed action may replace its question with newer information. */
  keepOpen?: boolean;
} & (
  | { onPress: () => void; step?: undefined }
  /** Shows this in the same sheet, instead of closing it and opening another
   *  window. onPress runs at once, for what the step needs. */
  | { step: SheetStep; onPress?: () => void }
);

/** What takes the place of the sheet's content. The first line leads back, and so
 *  does Android's back button. */
export type SheetStep = {
  /** A refreshed question starts a new reading and tap guard in the same sheet. */
  reviewKey?: string;
  title: string;
  description?: string;
  children?: ReactNode;
  actions: SheetAction[];
};

const OFFSCREEN = 600;
// Exit animation: timing(translateY, 180ms) + timing(opacity, 160ms). We wait
// slightly longer than the longest leg so the sheet's <Modal> has unmounted
// before the action fires — critical for actions that present another Modal
// (e.g. Edit → router.push to a modal screen). Without this delay, the two
// Modals overlap mid-frame on Android and the second one renders blank.
const EXIT_DURATION_MS = 220;
// The rows of a step stand where the menu was a moment ago. The second tap of a
// double tap must not choose one of them, so the start of the press decides.
const STEP_ARM_MS = 350;

export function BottomSheet(props: {
  visible: boolean;
  title?: string;
  description?: string;
  children?: ReactNode;
  actions: SheetAction[];
  onDismiss: () => void;
}) {
  const { rendered, opacity, position: translateY } = useOverlayAnimation(props.visible, OFFSCREEN);
  const drag = useSheetDrag(props.visible, translateY, props.onDismiss);
  const isRTL = useIsRTL();
  const actionPending = useRef(false);
  const actionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The labels that were chosen, so that a step keeps showing its live content.
  const [path, setPath] = useState<readonly string[]>([]);
  const [wasVisible, setWasVisible] = useState(props.visible);
  if (wasVisible !== props.visible) {
    setWasVisible(props.visible);
    if (props.visible && path.length) setPath([]);
  }
  const stepShownAt = useRef<number | null>(null);
  const pressedAt = useRef<number | null>(null);
  const backRow = useRef<ViewInstance | null>(null);
  let step: SheetStep | null = null;
  let level = props.actions;
  let depth = 0;
  for (const label of path) {
    const next: SheetStep | undefined = level.find((action) => action.label === label)?.step;
    if (!next) break;
    step = next;
    level = next.actions;
    depth++;
  }
  useEffect(
    () => () => {
      if (actionTimer.current) clearTimeout(actionTimer.current);
    },
    [],
  );

  useEffect(() => {
    if (props.visible) {
      actionPending.current = false;
      if (actionTimer.current) clearTimeout(actionTimer.current);
      actionTimer.current = null;
    }
  }, [props.visible]);

  useEffect(() => {
    if (!step?.reviewKey) return;
    stepShownAt.current = Date.now();
    pressedAt.current = null;
  }, [step?.reviewKey]);

  // A screen reader stands on a row that is gone now: take it to the new title.
  const shown = useRef(0);
  useEffect(() => {
    if (shown.current === depth) return;
    shown.current = depth;
    if (depth && backRow.current)
      AccessibilityInfo.sendAccessibilityEvent(backRow.current, "focus");
  }, [depth]);

  if (!rendered) return null;
  const go = (next: readonly string[]) => {
    stepShownAt.current = Date.now();
    pressedAt.current = null;
    setPath(next);
  };
  const back = () => go(path.slice(0, depth - 1));
  const tooEarly = () => {
    const began = pressedAt.current;
    pressedAt.current = null;
    if (began === null || stepShownAt.current === null) return false;
    const age = began - stepShownAt.current;
    return age >= 0 && age < STEP_ARM_MS;
  };
  const notePressStart = () => {
    pressedAt.current = Date.now();
  };
  const { title, description, children, actions } = step ?? props;
  const hasBody = children != null;
  // Customer menus can exceed a short screen. Keep their handle and title
  // accessible while scrolling the actions, with only one drag-aware scroller.
  const longMenu = !hasBody && actions.length > 5;
  const wrapActions = (rows: ReactNode) =>
    longMenu ? (
      <ScrollView key={depth} {...drag.scrollProps} style={styles.bounded} bounces={false}>
        {rows}
      </ScrollView>
    ) : rows;

  return (
    <Modal
      visible
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={depth && props.visible ? back : drag.dismiss}
    >
      <Animated.View style={[StyleSheet.absoluteFill, { opacity }]}>
        <SheetBackdrop onDismiss={drag.dismiss} />
      </Animated.View>

      <Animated.View
        style={[styles.sheetContainer, { transform: [{ translateY: drag.translateY }] }]}
        pointerEvents={props.visible ? "box-none" : "none"}
      >
        <SheetSurface
          {...drag.surfacePanHandlers}
          maxHeightRatio={hasBody || longMenu ? 0.75 : undefined}
          style={styles.sheetWrap}
        >
          <View style={[styles.sheet, (hasBody || longMenu) && styles.bounded]}>
            <SheetHandle panHandlers={drag.panHandlers} onDismiss={drag.dismiss} />
            {step ? (
              <Pressable
                ref={backRow}
                testID="sheet-step-back"
                accessibilityRole="button"
                accessibilityLabel={`${t("common.back")}, ${title}`}
                onPressIn={notePressStart}
                onPress={() => {
                  if (!tooEarly()) back();
                }}
                style={({ pressed }) => [
                  styles.back,
                  rowDir(isRTL),
                  pressed && { backgroundColor: colors.bgMuted },
                ]}
              >
                <Ionicons
                  name={isRTL ? "chevron-forward" : "chevron-back"}
                  size={icon.row}
                  color={colors.textEmphasis}
                />
                <Text style={[styles.stepTitle, textDir(isRTL)]}>{title}</Text>
              </Pressable>
            ) : title ? (
              <Text style={[styles.title, textDir(isRTL)]}>{title}</Text>
            ) : null}
            {description ? (
              <Text style={[styles.description, textDir(isRTL)]}>{description}</Text>
            ) : null}
            {hasBody ? (
              <ScrollView key={step?.reviewKey ?? depth} {...drag.scrollProps} style={styles.bounded} bounces={false}>
                {children}
              </ScrollView>
            ) : null}
            {wrapActions(actions.map((a, i) => {
              const color = a.destructive ? colors.danger : colors.textEmphasis;
              return (
                <Pressable
                  key={`${depth}-${i}`}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !!a.disabled }}
                  disabled={a.disabled}
                  onPressIn={notePressStart}
                  onPress={() => {
                    if (actionPending.current || tooEarly()) return;
                    if (a.step) {
                      a.onPress?.();
                      go([...path.slice(0, depth), a.label]);
                      return;
                    }
                    if (a.keepOpen) return a.onPress();
                    actionPending.current = true;
                    props.onDismiss();
                    actionTimer.current = setTimeout(a.onPress, EXIT_DURATION_MS);
                  }}
                  style={({ pressed }) => [
                    styles.row,
                    rowDir(isRTL),
                    a.disabled && { opacity: 0.4 },
                    i !== actions.length - 1 && styles.rowDivider,
                    pressed && { backgroundColor: colors.bgMuted },
                  ]}
                >
                  {a.icon ? (
                    <Ionicons
                      name={a.icon}
                      // icon.row (22) — matches the NavRow leading-icon size the
                      // rest of the app uses, and exactly fills styles.rowIcon's
                      // 22px box (which doubles as the spacer for icon-less rows).
                      size={icon.row}
                      color={color}
                      style={[styles.rowIcon, isRTL ? styles.rowIconRTL : styles.rowIconLTR]}
                    />
                  ) : (
                    <View style={[styles.rowIcon, isRTL ? styles.rowIconRTL : styles.rowIconLTR]} />
                  )}
                  <Text style={[styles.rowText, textDir(isRTL), { color }]}>{a.label}</Text>
                </Pressable>
              );
            }))}
          </View>
        </SheetSurface>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  sheetContainer: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
  },
  sheetWrap: {
    backgroundColor: colors.bgDefault,
    // Screen-anchored sheet top — radius.sheet (18), not the 16 used by
    // floating inset surfaces. Same value as before, now named.
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
    borderTopWidth: 1,
    borderTopColor: colors.borderDefault,
  },
  sheet: { paddingTop: 8, paddingBottom: 8 },
  bounded: { flexGrow: 0, flexShrink: 1, minHeight: 0 },
  title: {
    fontSize: 11,
    fontFamily: fonts.sansSemi,
    color: colors.textSubtle,
    paddingHorizontal: 20,
    paddingVertical: 10,
    textTransform: "uppercase",
    // NO letterSpacing, and NOT merely trackingSafe(isRTL) — this title carries
    // USER-ENTERED content: app/index.tsx:1175 passes a customer's name. An
    // Afghan shopkeeper running the app in English routinely has customers
    // whose names are Persian script, so gating tracking on the app's locale
    // would still shred those names. Content we didn't author gets no tracking
    // in either language. (textTransform is harmless — Persian has no case.)
  },
  description: {
    fontSize: 13,
    fontFamily: fonts.sansRegular,
    color: colors.textSubtle,
    paddingHorizontal: 20,
    paddingBottom: 10,
  },
  back: {
    alignItems: "center",
    gap: 8,
    minHeight: TOUCH_MIN,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  stepTitle: { ...typography.labelBold, flex: 1, minWidth: 0, color: colors.textEmphasis },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  rowDivider: {
    borderBottomWidth: 1,
    borderBottomColor: colors.borderSubtle,
  },
  // Fixed leading slot: renders the icon OR an empty spacer, so icon-less
  // actions still align their label with the iconed ones. Width is tied to
  // icon.row so the two can never drift apart.
  rowIcon: { width: icon.row },
  rowIconLTR: { marginRight: 12 },
  rowIconRTL: { marginLeft: 12 },
  rowText: { flex: 1, minWidth: 0, fontSize: 15, fontFamily: fonts.sansMedium },
});
