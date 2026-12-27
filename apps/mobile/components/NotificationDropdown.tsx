import { useIsFocused } from "expo-router";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import {
  Animated,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type ViewInstance,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { getAppLockPrivacy, useAppLockPrivacy } from "../lib/app-lock-privacy";
import { colors } from "../lib/colors";
import { getSessionAccountIdSync, onAccountIdentityChanged } from "../lib/db-tx";
import { t } from "../lib/i18n";
import { radius, TOUCH_MIN, typography } from "../lib/tokens";
import { HomeNotificationButton } from "./HomeTabBar";
import { ProtectedModal } from "./ProtectedModal";
import { SheetBackdrop, useSheetMotionPreference } from "./SheetBackdrop";

type Navigate = (after: (isCurrent: () => boolean) => void) => void;
type Phase = "closed" | "measuring" | "open" | "closing";

/** Keep the modal and its pending destinations alive as Home replaces page headers. */
export function useNotificationDropdown({
  count,
  disabled = false,
  onOpen,
  onVisibilityChange,
  onSeeAll,
  children,
}: {
  count: number;
  disabled?: boolean;
  onOpen?: () => void;
  onVisibilityChange?: (visible: boolean) => void;
  onSeeAll: () => void;
  children: (navigate: Navigate) => ReactNode;
}) {
  const anchor = useRef<ViewInstance>(null);
  const focused = useIsFocused();
  const locked = useAppLockPrivacy();
  const reducedMotion = useSheetMotionPreference();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const [opacity] = useState(() => new Animated.Value(0));
  const [position, setPosition] = useState<number | null>(null);
  const [visible, setVisible] = useState(false);
  const [closing, setClosing] = useState(false);
  const lifetime = useRef({
    mounted: false,
    generation: 0,
    phase: "closed" as Phase,
    account: null as string | null,
    animation: null as Animated.CompositeAnimation | null,
    timer: null as ReturnType<typeof setTimeout> | null,
    finishClose: null as (() => void) | null,
    /** Goes to the chosen page once the window is gone. */
    leave: null as (() => void) | null,
  });
  const latest = useRef({ focused, disabled, onSeeAll, reducedMotion });
  latest.current = { focused, disabled, onSeeAll, reducedMotion };

  const invalidate = useCallback(() => {
    const state = lifetime.current;
    state.generation++;
    state.phase = "closed";
    state.finishClose = null;
    state.leave = null;
    if (state.timer) clearTimeout(state.timer);
    state.timer = null;
    state.animation?.stop();
    state.animation = null;
    opacity.setValue(0);
    if (state.mounted) {
      setVisible(false);
      setClosing(false);
    }
  }, [opacity]);

  useEffect(() => {
    lifetime.current.mounted = true;
    const unsubscribe = onAccountIdentityChanged(invalidate);
    return () => {
      lifetime.current.mounted = false;
      unsubscribe();
      invalidate();
    };
  }, [invalidate]);
  useEffect(() => {
    if (!focused || locked) invalidate();
  }, [focused, locked, invalidate]);
  useEffect(() => {
    onVisibilityChange?.(visible);
  }, [onVisibilityChange, visible]);
  useEffect(() => {
    if (!reducedMotion) return;
    const state = lifetime.current;
    state.animation?.stop();
    if (state.phase === "closing") state.finishClose?.();
    else opacity.setValue(state.phase === "open" ? 1 : 0);
  }, [reducedMotion, opacity]);

  function isCurrent(generation: number, account: string | null) {
    const state = lifetime.current;
    return (
      state.mounted &&
      state.generation === generation &&
      latest.current.focused &&
      !getAppLockPrivacy() &&
      getSessionAccountIdSync() === account
    );
  }

  function open() {
    const state = lifetime.current;
    const target = anchor.current;
    if (
      !target ||
      disabled ||
      !focused ||
      getAppLockPrivacy() ||
      state.phase === "open" ||
      state.phase === "closing"
    )
      return;
    invalidate();
    const generation = state.generation;
    const account = getSessionAccountIdSync();
    state.account = account;
    state.phase = "measuring";
    onOpen?.();
    target.measureInWindow((_x, y, _w, h) => {
      if (
        !isCurrent(generation, account) ||
        target !== anchor.current ||
        latest.current.disabled ||
        state.phase !== "measuring" ||
        !Number.isFinite(y + h) ||
        h <= 0
      )
        return;
      setPosition(y + h + 6);
      state.phase = "open";
      setVisible(true);
      const reduce = latest.current.reducedMotion;
      opacity.setValue(reduce ? 1 : 0);
      if (!reduce) {
        state.animation = Animated.timing(opacity, {
          toValue: 1,
          duration: 140,
          useNativeDriver: true,
        });
        state.animation.start();
      }
    });
  }

  function close(after?: Parameters<Navigate>[0]) {
    const state = lifetime.current;
    if (state.phase === "closing") return;
    if (state.phase !== "open") {
      if (state.phase === "measuring") invalidate();
      return;
    }
    const generation = ++state.generation;
    const account = state.account;
    state.phase = "closing";
    setClosing(true);
    state.animation?.stop();
    const finish = () => {
      if (!isCurrent(generation, account) || state.phase !== "closing") return;
      state.phase = "closed";
      state.finishClose = null;
      opacity.setValue(0);
      setVisible(false);
      setClosing(false);
      if (after) {
        const leave = () => {
          if (state.leave !== leave) return;
          state.leave = null;
          if (state.timer) clearTimeout(state.timer);
          state.timer = null;
          const current = () => isCurrent(generation, account);
          if (current()) after(current);
        };
        state.leave = leave;
        // iOS can't open a page while this window is still leaving, and says when it
        // is gone. The timer is for the case that it never says so.
        state.timer = setTimeout(leave, Platform.OS === "ios" ? 250 : 0);
      }
    };
    state.finishClose = finish;
    // A chosen notification opens at once. Only closing without a choice fades.
    if (after || latest.current.reducedMotion) finish();
    else {
      state.animation = Animated.timing(opacity, {
        toValue: 0,
        duration: 120,
        useNativeDriver: true,
      });
      state.animation.start(({ finished }) => {
        if (finished) finish();
      });
    }
  }

  const showing =
    visible && focused && !locked && lifetime.current.account === getSessionAccountIdSync();
  const presentation = lifetime.current.generation;
  const closeDisplayed = (after?: Parameters<Navigate>[0]) => {
    if (presentation === lifetime.current.generation) close(after);
  };
  const sideInset = Math.max(insets.left, insets.right) + 12;
  const bottom = Math.max(insets.top, height - insets.bottom - 12);
  // Retain the measured top during native dismissal to avoid a final jump to
  // the status bar. Clamp it if a narrow safe viewport limits the available room.
  const top = Math.max(insets.top, Math.min(position ?? insets.top, bottom - 180));
  const maxHeight = Math.max(0, Math.min(height * 0.65, bottom - top));
  return {
    trigger: (
      <View ref={anchor} collapsable={false}>
        <HomeNotificationButton
          count={count}
          disabled={disabled}
          expanded={showing && !closing}
          onPress={open}
        />
      </View>
    ),
    popup: (
      <ProtectedModal
        transparent
        visible={showing}
        animationType="none"
        hardwareAccelerated
        statusBarTranslucent
        navigationBarTranslucent
        onRequestClose={() => closeDisplayed()}
        onDismiss={() => lifetime.current.leave?.()}
      >
        <Animated.View
          style={[styles.overlay, { opacity }]}
          pointerEvents={closing ? "none" : "auto"}
        >
          <SheetBackdrop onDismiss={() => closeDisplayed()} disabled={closing} />
          <View
            testID="notification-dropdown"
            accessibilityViewIsModal
            style={[styles.popup, { left: sideInset, right: sideInset, top, maxHeight }]}
          >
            {children(closeDisplayed)}
            <Pressable
              accessibilityRole="button"
              style={styles.more}
              onPress={() => closeDisplayed(() => latest.current.onSeeAll())}
            >
              <Text style={styles.moreText}>{t("inbox.seeAll")}</Text>
            </Pressable>
          </View>
        </Animated.View>
      </ProtectedModal>
    ),
  };
}

const styles = StyleSheet.create({
  overlay: { flex: 1 },
  popup: {
    position: "absolute",
    borderRadius: radius.lg,
    backgroundColor: colors.bgDefault,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    overflow: "hidden",
    elevation: 8,
    boxShadow: "0 8px 28px rgba(0,0,0,0.12)",
  },
  more: {
    minHeight: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  moreText: { ...typography.hint, color: colors.textEmphasis, textAlign: "center" },
});
