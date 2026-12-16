import { ProtectedModal as Modal } from "./ProtectedModal";
import { SheetBackdrop } from "./SheetBackdrop";
import { useOverlayAnimation } from "../lib/use-overlay-animation";
import { useSheetDrag } from "../lib/use-sheet-drag";
import { SheetHandle } from "./SheetHandle";
import { SheetSurface } from "./SheetSurface";
import { Ionicons } from "@expo/vector-icons";
import { useEffect, useRef } from "react";
import { Animated, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import type { ComponentProps, ReactNode } from "react";
import { colors } from "../lib/colors";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { fonts } from "../lib/fonts";
import { icon, radius } from "../lib/tokens";

export type SheetAction = {
  label: string;
  icon?: ComponentProps<typeof Ionicons>["name"];
  onPress: () => void;
  destructive?: boolean;
  disabled?: boolean;
};

const OFFSCREEN = 600;
// Exit animation: timing(translateY, 180ms) + timing(opacity, 160ms). We wait
// slightly longer than the longest leg so the sheet's <Modal> has unmounted
// before the action fires — critical for actions that present another Modal
// (e.g. Edit → router.push to a modal screen). Without this delay, the two
// Modals overlap mid-frame on Android and the second one renders blank.
const EXIT_DURATION_MS = 220;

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

  if (!rendered) return null;
  const hasBody = props.children != null;
  // Customer menus can exceed a short screen. Keep their handle and title
  // accessible while scrolling the actions, with only one drag-aware scroller.
  const longMenu = !hasBody && props.actions.length > 5;
  const wrapActions = (actions: ReactNode) =>
    longMenu ? (
      <ScrollView {...drag.scrollProps} style={styles.bounded} bounces={false}>
        {actions}
      </ScrollView>
    ) : actions;

  return (
    <Modal
      visible
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={drag.dismiss}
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
            {props.title ? <Text style={[styles.title, textDir(isRTL)]}>{props.title}</Text> : null}
            {props.description ? (
              <Text style={[styles.description, textDir(isRTL)]}>{props.description}</Text>
            ) : null}
            {hasBody ? (
              <ScrollView {...drag.scrollProps} style={styles.bounded} bounces={false}>
                {props.children}
              </ScrollView>
            ) : null}
            {wrapActions(props.actions.map((a, i) => {
              const color = a.destructive ? colors.danger : colors.textEmphasis;
              return (
                <Pressable
                  key={i}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !!a.disabled }}
                  disabled={a.disabled}
                  onPress={() => {
                    if (actionPending.current) return;
                    actionPending.current = true;
                    props.onDismiss();
                    actionTimer.current = setTimeout(a.onPress, EXIT_DURATION_MS);
                  }}
                  style={({ pressed }) => [
                    styles.row,
                    rowDir(isRTL),
                    a.disabled && { opacity: 0.4 },
                    i !== props.actions.length - 1 && styles.rowDivider,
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
