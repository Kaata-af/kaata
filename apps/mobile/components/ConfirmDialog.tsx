import { ProtectedModal as Modal } from "./ProtectedModal";
import { SheetBackdrop } from "./SheetBackdrop";
import { useOverlayAnimation } from "../lib/use-overlay-animation";
import { useEffect, useRef } from "react";
import { Animated, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { usePrimary } from "../lib/primary-theme";
import { rowDir, textDir, trackingSafe, useIsRTL } from "../lib/direction";
import { fonts } from "../lib/fonts";
import { t } from "../lib/i18n";
import { radius, TOUCH_MIN, typography } from "../lib/tokens";

// shadcn-style confirmation dialog. Left-aligned title + optional description,
// right-aligned footer with a ghost Cancel and a filled Confirm. Destructive
// variant paints the Confirm button red on a white card; the rest of the chrome
// stays calm.

// How long a destructive button (Confirm when `destructive`, the third action
// when `tertiaryDestructive`) ignores presses after each open. The card takes
// taps while it is still fading in, because opacity does not stop hit-testing,
// so the second tap of a double tap on whatever opened the dialog could erase
// or delete before anyone has read it. 350 ms covers the 180 ms fade and a
// double-tap interval (300 ms on Android). Cancel, the backdrop and every
// non-destructive button answer at once.
export const DESTRUCTIVE_ARM_MS = 350;

export function ConfirmDialog(props: {
  visible: boolean;
  title: string;
  description?: string;
  scrollable?: boolean;
  confirmDisabled?: boolean;
  confirmLabel?: string;
  cancelLabel?: string;
  emphasizeCancel?: boolean;
  /** Keep longer localized actions readable on narrow screens. */
  stacked?: boolean;
  // Phase 4.1: optional third action. When present, appears between Cancel
  // and Confirm in the footer. Used by the "different account on this
  // phone?" prompt to surface a destructive "wipe & start fresh" option
  // alongside the primary "keep my data" action.
  tertiaryLabel?: string;
  tertiaryDestructive?: boolean;
  destructive?: boolean;
  /** Give the confirm button the same moment as a destructive one, although it is
   *  not red: it sends something to somebody else, for example. */
  guarded?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
  onDismiss?: () => void;
  onTertiary?: () => void;
}) {
  const primary = usePrimary();
  const { rendered, opacity, position: scale } = useOverlayAnimation(props.visible, 0.96, true);
  const isRTL = useIsRTL();
  // When the dialog last opened, for DESTRUCTIVE_ARM_MS.
  const openedAt = useRef(0);
  // When the current press on a destructive button STARTED. A slow second tap
  // can start inside the window and lift after it, so the start decides; a
  // screen reader's activation has no press-in and falls back to "now".
  const pressStartedAt = useRef<number | null>(null);

  useEffect(() => {
    if (props.visible) {
      openedAt.current = Date.now();
      pressStartedAt.current = null;
    }
  }, [props.visible, props.scrollable && props.description]);

  if (!rendered) return null;

  // A destructive press inside the window is dropped, not queued. A clock that
  // jumped backwards (negative elapsed time) arms at once rather than leaving
  // the button dead until the clock catches up.
  const tooEarly = () => {
    const startedAt = pressStartedAt.current ?? Date.now();
    pressStartedAt.current = null;
    const elapsed = startedAt - openedAt.current;
    return elapsed >= 0 && elapsed < DESTRUCTIVE_ARM_MS;
  };
  const notePressStart = () => {
    pressStartedAt.current = Date.now();
  };

  const primaryButton = [styles.confirmPrimary, primary.fill];
  const confirmStyle = props.emphasizeCancel ? styles.btnGhost : props.destructive ? styles.confirmDestructive : primaryButton;
  const confirmTextStyle = props.emphasizeCancel ? styles.btnGhostText : props.destructive
    ? styles.confirmDestructiveText
    : styles.confirmPrimaryText;
  const hasThirdAction = !!(props.onTertiary && props.tertiaryLabel);
  const stacked = props.stacked || hasThirdAction;

  const body = (
    <View style={styles.body}>
      <Text style={[styles.title, textDir(isRTL), trackingSafe(isRTL)]}>{props.title}</Text>
      {props.description ? <Text style={[styles.description, textDir(isRTL)]}>{props.description}</Text> : null}
    </View>
  );

  return (
    <Modal
      visible
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={props.onDismiss ?? props.onCancel}
    >
      <Animated.View style={[StyleSheet.absoluteFill, { opacity }]}>
        <SheetBackdrop onDismiss={props.onDismiss ?? props.onCancel} />
      </Animated.View>

      <View style={styles.center} pointerEvents="box-none">
        <Animated.View
          style={[styles.card, props.scrollable && { maxHeight: "100%" }, { opacity, transform: [{ scale }] }]}
          onStartShouldSetResponder={() => true}
        >
          {props.scrollable ? (
            <ScrollView key={props.description} style={{ flexShrink: 1 }} bounces={false}>
              {body}
            </ScrollView>
          ) : body}

          <View style={[styles.footer, stacked ? styles.stacked : rowDir(isRTL)]}>
            <Pressable
              onPress={props.onCancel}
              accessibilityRole="button"
              accessibilityLabel={props.cancelLabel ?? t("common.cancel")}
              style={({ pressed }) => [
                props.emphasizeCancel ? primaryButton : styles.btnGhost,
                pressed && (props.emphasizeCancel ? { opacity: 0.85 } : { backgroundColor: colors.bgMuted }),
              ]}
            >
              <Text style={props.emphasizeCancel ? styles.confirmPrimaryText : styles.btnGhostText}>{props.cancelLabel ?? t("common.cancel")}</Text>
            </Pressable>
            {hasThirdAction ? (
              <Pressable
                onPressIn={props.tertiaryDestructive ? notePressStart : undefined}
                onPress={() => {
                  if (props.tertiaryDestructive && tooEarly()) return;
                  props.onTertiary?.();
                }}
                accessibilityRole="button"
                accessibilityLabel={props.tertiaryLabel}
                style={({ pressed }) => [
                  props.tertiaryDestructive ? styles.confirmDestructive : primaryButton,
                  pressed && { opacity: 0.85 },
                ]}
              >
                <Text
                  style={
                    props.tertiaryDestructive
                      ? styles.confirmDestructiveText
                      : styles.confirmPrimaryText
                  }
                >
                  {props.tertiaryLabel}
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              disabled={props.confirmDisabled}
              onPressIn={props.destructive || props.guarded ? notePressStart : undefined}
              onPress={() => {
                if ((props.destructive || props.guarded) && tooEarly()) return;
                props.onConfirm();
              }}
              accessibilityRole="button"
              accessibilityLabel={props.confirmLabel ?? t("common.ok")}
              style={({ pressed }) => [confirmStyle, (pressed || props.confirmDisabled) && { opacity: 0.85 }]}
            >
              <Text style={confirmTextStyle}>{props.confirmLabel ?? t("common.ok")}</Text>
            </Pressable>
          </View>
        </Animated.View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  center: {
    ...StyleSheet.absoluteFill,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  card: {
    width: "100%",
    maxWidth: 380,
    backgroundColor: colors.bgDefault,
    // Floating inset surface, not a screen-anchored sheet → radius.lg (16),
    // the same value this card already carried.
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    overflow: "hidden",
    ...Platform.select({
      ios: {
        shadowColor: "#000",
        shadowOpacity: 0.18,
        shadowRadius: 24,
        shadowOffset: { width: 0, height: 12 },
      },
      android: { elevation: 12 },
    }),
  },
  body: {
    paddingHorizontal: 22,
    paddingTop: 22,
    paddingBottom: 8,
  },
  // 17 → title (16). Same step the in-screen ScreenHeader title uses, so the
  // dialog's headline and the header it interrupts now read at one size. The
  // existing -0.2 tracking survives untouched (it is cancelled for Persian by
  // the trackingSafe() already applied at the JSX).
  title: {
    ...typography.title,
    color: colors.textEmphasis,
    letterSpacing: -0.2,
  },
  // Was 13 / sansRegular / sansLineHeight(13, 19) written out by hand — which
  // is bodySm exactly. Same pixels, one fewer place that has to remember to
  // route its line height.
  description: {
    ...typography.bodySm,
    marginTop: 8,
    color: colors.textSubtle,
  },
  stacked: { flexDirection: "column-reverse", flexWrap: "nowrap" },
  footer: {
    flexDirection: "row",
    // Two longer words at a large text size stand under each other.
    flexWrap: "wrap",
    justifyContent: "flex-end",
    gap: 8,
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 16,
  },
  // 9 + 9 padding around a 14px label computed to ~40 — the whole app's
  // destructive flows (archive, delete, sign out, wipe) funnel through this
  // one button pair, so it was the most-tapped sub-44 target we had. The
  // padding stays as designed; minHeight only raises the floor and the
  // content re-centers inside it.
  btnGhost: {
    minHeight: TOUCH_MIN,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: radius.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  btnGhostText: {
    fontSize: 14,
    fontFamily: fonts.sansSemi,
    color: colors.textDefault,
  },
  confirmPrimary: {
    minHeight: TOUCH_MIN, // see btnGhost — same 40 → 44 floor, kept in step
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: radius.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  confirmPrimaryText: {
    fontSize: 14,
    fontFamily: fonts.sansSemi,
    color: colors.textInverted,
  },
  confirmDestructive: {
    minHeight: TOUCH_MIN, // see btnGhost — same 40 → 44 floor, kept in step
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: radius.sm,
    backgroundColor: colors.danger,
    alignItems: "center",
    justifyContent: "center",
  },
  confirmDestructiveText: {
    fontSize: 14,
    fontFamily: fonts.sansSemi,
    color: colors.textInverted, // was "#FFFFFF" — identical value, now the token
  },
});
