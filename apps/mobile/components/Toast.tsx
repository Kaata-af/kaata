import { Ionicons } from "@expo/vector-icons";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { AccessibilityInfo, Animated, Platform, StyleSheet, Text, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors } from "../lib/colors";
import { rowDir, textDir, trackingSafe, useIsRTL } from "../lib/direction";
import { fonts, sansLineHeight } from "../lib/fonts";
import { useSheetMotionPreference } from "./SheetBackdrop";

// In-app toasts. Calm white card with a single colored icon for state — the
// rest of the chrome stays monochrome, matching the wider kaata design
// vocabulary.
//
// Rendered as a regular absolute-positioned View at the root of the app
// (not inside a <Modal>) so taps on the rest of the UI still go through.
// `pointerEvents="box-none"` on the wrapper lets touches outside the toast
// items fall through to whatever is behind. Native stack sheets can mount a
// ToastHost to display this same queue inside their own native surface. Only
// the latest mounted host renders it, so feedback is not hidden behind the
// sheet or duplicated in the parent screen.

type ToastKind = "success" | "error" | "info";

type Toast = {
  id: string;
  message: string;
  kind: ToastKind;
};

// Cross-screen pending-toast queue. Used by call sites that fire
// router.replace("/") right after a success — the navigation happens
// before the toast viewport renders the push, so the toast never
// appears. queuePendingToast() stores the message in module memory; the
// ToastProvider drains the queue on mount AND whenever a new toast is
// pushed (so the next mount on the destination screen surfaces it).
//
// In-memory only — survives a synchronous router.replace but not a
// process restart. That's the right scope: a queued success message
// from an archive flow doesn't need to survive a force-quit.
type PendingToast = { message: string; kind: ToastKind };
const pendingToasts: PendingToast[] = [];
const pendingListeners = new Set<() => void>();

export function queuePendingToast(message: string, kind: ToastKind = "info"): void {
  pendingToasts.push({ message, kind });
  for (const fn of pendingListeners) {
    try {
      fn();
    } catch {
      /* */
    }
  }
}

function drainPendingToasts(): PendingToast[] {
  const drained = pendingToasts.splice(0, pendingToasts.length);
  return drained;
}

type ToastContextValue = {
  push: (message: string, kind?: ToastKind) => void;
};

const ToastContext = createContext<ToastContextValue | null>(null);

// Presentation changes must not update the stable useToast context: screens
// calling push should not rerender for every toast's appearance and expiry.
type ToastViewportContextValue = {
  toasts: Toast[];
  onDismiss: (id: string) => void;
  registerHost: (id: symbol) => () => void;
  activeHost: symbol | null;
};
const ToastViewportContext = createContext<ToastViewportContextValue | null>(null);

// Publish native measurements directly to the animated offsets. Updating
// context here would rerender the entire customer list on every toast.
let currentToastHeight = 0;
const heightListeners = new Set<(height: number) => void>();

function publishToastHeight(height: number): void {
  if (height === currentToastHeight) return;
  currentToastHeight = height;
  for (const fn of heightListeners) {
    try {
      fn(height);
    } catch {
      /* */
    }
  }
}
const DURATION_MS = 2500;
const ANIM_MS = 240;
// Swipe-to-dismiss thresholds. Either condition triggers commit on release:
//   - drag distance ≥ 80px (about a quarter of a typical phone width)
//   - velocity ≥ 600 px/s (a clear flick, in either direction)
// Below both → spring back to zero translation.
const SWIPE_DISMISS_DISTANCE = 80;
const SWIPE_DISMISS_VELOCITY = 600;
const SWIPE_DISMISS_TRAVEL = 400; // px the toast slides off-screen on commit
const SWIPE_DISMISS_DURATION = 180;
const VIEWPORT_BOTTOM_MARGIN = 24;
const BUTTON_OFFSET_ABOVE_SAFE_AREA = 20;
const LIFT_GAP = 16;
// Preserve the existing short-message spacing, including the iOS line-height
// adjustment. A wrapped filename or larger text can grow beyond this minimum.
const MIN_TOAST_HEIGHT = 52 + 2 * (sansLineHeight(14, 19) - 19);
// Room for two wrapped confirmations or one at a large accessibility size.
// Limit how far a burst of messages can push controls up the screen.
const MAX_STACK_HEIGHT = 160;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [hosts, setHosts] = useState<symbol[]>([]);
  const registerHost = useCallback((id: symbol) => {
    setHosts((current) => [...current.filter((host) => host !== id), id]);
    return () => setHosts((current) => current.filter((host) => host !== id));
  }, []);
  const activeHost = hosts.at(-1) ?? null;

  // Removal helper used by both the auto-dismiss timer and the user's swipe.
  // Calls to remove an already-gone id are a no-op (idempotent filter), so a
  // swipe-then-timer or timer-then-swipe race never causes a crash.
  const remove = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const push = useCallback(
    (message: string, kind: ToastKind = "info") => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      setToasts((prev) => [...prev, { id, message, kind }]);
      // M39: toasts are the app's ONLY transient-feedback channel (Alert is
      // banned), but accessibilityLiveRegion is Android-only and role="alert"
      // does not announce on iOS VoiceOver — so announce explicitly here so
      // screen-reader users (who can't see a "saved"/"failed" toast) hear it.
      AccessibilityInfo.announceForAccessibility(message);
      setTimeout(() => remove(id), DURATION_MS);
    },
    [remove],
  );

  // Cross-screen pending-toast drain. When a caller fires
  // queuePendingToast() right before navigating, the queue holds the
  // message until the next ToastProvider mount (or, if the provider is
  // already mounted, until the listener fires inside the same JS tick).
  // This is how vault-settings' "Kaata archived" toast survives
  // router.replace("/") to home.
  useEffect(() => {
    const drain = () => {
      const items = drainPendingToasts();
      for (const item of items) push(item.message, item.kind);
    };
    drain();
    pendingListeners.add(drain);
    return () => {
      pendingListeners.delete(drain);
    };
  }, [push]);

  // The viewport unmounts when empty, so it cannot report zero via onLayout.
  useLayoutEffect(() => {
    if (toasts.length === 0) publishToastHeight(0);
  }, [toasts.length]);

  // Stable context value — `push` is a stable useCallback, so consumers
  // (every screen calling useToast()) never re-render from toast lifecycle.
  const ctxValue = useRef<ToastContextValue>({ push }).current;

  return (
    <ToastContext.Provider value={ctxValue}>
      <ToastViewportContext.Provider
        value={{ toasts, onDismiss: remove, registerHost, activeHost }}
      >
        {children}
        {activeHost === null ? <ToastViewport toasts={toasts} onDismiss={remove} /> : null}
      </ToastViewportContext.Provider>
    </ToastContext.Provider>
  );
}

/** Mount inside an active native sheet to bring the existing toast queue above it. */
export function ToastHost() {
  const context = useContext(ToastViewportContext);
  if (!context) throw new Error("ToastHost must be used inside <ToastProvider>");
  const id = useRef<symbol | null>(null);
  id.current ??= Symbol("toast-host");
  const hostId = id.current;
  const { registerHost } = context;
  // Transfer the viewport before paint; do not create another queue, timeout,
  // or accessibility announcement when presentation moves between screens.
  useLayoutEffect(() => registerHost(hostId), [registerHost, hostId]);
  return context.activeHost === hostId ? (
    <ToastViewport toasts={context.toasts} onDismiss={context.onDismiss} />
  ) : null;
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error("useToast must be used inside <ToastProvider>");
  return ctx;
}

// Both surfaces use the same safe-area inset. Only the difference between
// their resting positions counts toward the lift.
function dockLift(height: number, bottom: number): number {
  const stack = Math.min(MAX_STACK_HEIGHT, Math.max(MIN_TOAST_HEIGHT, height));
  return VIEWPORT_BOTTOM_MARGIN + stack + LIFT_GAP - bottom;
}

/** Maximum lift for sizing the opaque background beneath the controls. */
export const TOAST_LIFT = dockLift(MAX_STACK_HEIGHT, BUTTON_OFFSET_ABOVE_SAFE_AREA);

export function useToastOffset(
  bottomOffsetAboveSafeArea = BUTTON_OFFSET_ABOVE_SAFE_AREA,
): Animated.Value {
  const reducedMotion = useSheetMotionPreference();
  const translateY = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    let animation: Animated.CompositeAnimation | null = null;
    // Dampened spring: higher friction prevents overshoot/oscillation that
    // previously left the button hanging mid-screen when rapid toast pushes
    // interrupted the animation mid-flight. We explicitly stop the in-flight
    // animation before a new one starts, otherwise the native-driver
    // animation can run concurrently with its successor and the value can
    // settle anywhere along the path.
    const apply = (height: number) => {
      const toValue = height ? -dockLift(height, bottomOffsetAboveSafeArea) : 0;
      animation?.stop();
      if (reducedMotion) {
        translateY.setValue(toValue);
        return;
      }
      animation = Animated.spring(translateY, {
        toValue,
        useNativeDriver: true,
        friction: 14, // was 10 — kill the overshoot
        tension: 110,
      });
      animation.start();
    };
    // Catch up if a toast is already visible when this consumer mounts.
    if (currentToastHeight > 0) apply(currentToastHeight);
    else translateY.setValue(0);
    heightListeners.add(apply);
    return () => {
      heightListeners.delete(apply);
      animation?.stop();
    };
  }, [translateY, bottomOffsetAboveSafeArea, reducedMotion]);

  return translateY;
}

function ToastViewport({
  toasts,
  onDismiss,
}: {
  toasts: Toast[];
  onDismiss: (id: string) => void;
}) {
  const insets = useSafeAreaInsets();
  if (toasts.length === 0) return null;
  return (
    <View
      pointerEvents="box-none"
      onLayout={({ nativeEvent }) => publishToastHeight(nativeEvent.layout.height)}
      style={[styles.viewport, { bottom: VIEWPORT_BOTTOM_MARGIN + insets.bottom }]}
    >
      {toasts.map((t) => (
        <ToastItem key={t.id} toast={t} onDismiss={onDismiss} />
      ))}
    </View>
  );
}

const ICON_FOR_KIND = {
  success: "checkmark-circle" as const,
  error: "close-circle" as const,
  info: "information-circle" as const,
};

function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: (id: string) => void }) {
  const isRTL = useIsRTL();
  const reducedMotion = useSheetMotionPreference();
  const translateY = useRef(new Animated.Value(40)).current;
  const translateX = useRef(new Animated.Value(0)).current;
  const opacity = useRef(new Animated.Value(0)).current;
  const motion = useRef<Animated.CompositeAnimation | null>(null);
  const dismissal = useRef<Animated.CompositeAnimation | null>(null);
  const dismissing = useRef(false);
  const mounted = useRef(true);
  const latest = useRef({ reducedMotion, onDismiss, id: toast.id });
  latest.current = { reducedMotion, onDismiss, id: toast.id };
  const finishDismiss = () => {
    if (!mounted.current || !dismissing.current) return;
    dismissing.current = false;
    latest.current.onDismiss(latest.current.id);
  };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      motion.current?.stop();
      dismissal.current?.stop();
    };
  }, []);

  useEffect(() => {
    motion.current?.stop();
    if (reducedMotion) {
      dismissal.current?.stop();
      translateY.setValue(0);
      translateX.setValue(0);
      opacity.setValue(1);
      finishDismiss();
      return;
    }
    motion.current = Animated.parallel([
      Animated.spring(translateY, {
        toValue: 0,
        useNativeDriver: true,
        friction: 10,
        tension: 120,
      }),
      Animated.timing(opacity, {
        toValue: 1,
        duration: ANIM_MS,
        useNativeDriver: true,
      }),
    ]);
    motion.current.start();
    return () => motion.current?.stop();
  }, [translateY, translateX, opacity, reducedMotion]);

  // Horizontal swipe-to-dismiss. Follow the finger via translateX.setValue
  // during the drag (matches the home-rail pattern), commit on release if
  // distance OR velocity crosses the threshold, otherwise spring back. The
  // commit animation fades opacity and slides off-screen in parallel; on
  // completion, we call onDismiss(id) which removes the toast from the
  // queue. The 2.5s auto-dismiss timer keeps running independently — its
  // call to remove(id) is a no-op if we beat it to it.
  const pan = Gesture.Pan()
    .activeOffsetX([-8, 8])
    // Same flag the home rail's pan carries (app/index.tsx), which has never
    // crashed: it routes the callbacks through the JS event queue instead of
    // the synchronous native→JS dispatch, so a throw inside them is a normal
    // uncaught error rather than an abort of the process.
    .runOnJS(true)
    // These callbacks run on the JS thread with NO Reanimated installed, and
    // on the new architecture gesture-handler delivers them synchronously from
    // the native gesture — so anything thrown here is not a red box, it is a
    // SIGABRT (Hermes throwPendingError → __cxa_throw → abort), which is the
    // exact stack from the 2026-09-20 iPhone crash log. AnimatedValue.setValue
    // throws on undefined, so the event fields are coalesced rather than
    // trusted; a defensive floor, not a diagnosis.
    .onUpdate((e) => {
      if (!mounted.current || dismissing.current) return;
      if (dismissal.current) {
        dismissal.current.stop();
        dismissal.current = null;
      }
      translateX.setValue(e.translationX ?? 0);
    })
    .onEnd((e) => {
      if (!mounted.current || dismissing.current) return;
      const tx = e.translationX ?? 0;
      const vx = e.velocityX ?? 0;
      const shouldDismiss =
        Math.abs(tx) > SWIPE_DISMISS_DISTANCE || Math.abs(vx) > SWIPE_DISMISS_VELOCITY;
      if (shouldDismiss) {
        dismissing.current = true;
        if (latest.current.reducedMotion) {
          finishDismiss();
          return;
        }
        const direction = tx === 0 ? Math.sign(vx) || 1 : Math.sign(tx);
        dismissal.current = Animated.parallel([
          Animated.timing(translateX, {
            toValue: direction * SWIPE_DISMISS_TRAVEL,
            duration: SWIPE_DISMISS_DURATION,
            useNativeDriver: true,
          }),
          Animated.timing(opacity, {
            toValue: 0,
            duration: SWIPE_DISMISS_DURATION,
            useNativeDriver: true,
          }),
        ]);
        dismissal.current.start(({ finished }) => {
          if (finished) finishDismiss();
        });
      } else if (latest.current.reducedMotion) {
        translateX.setValue(0);
      } else {
        dismissal.current = Animated.spring(translateX, {
          toValue: 0,
          useNativeDriver: true,
          friction: 9,
          tension: 110,
        });
        dismissal.current.start();
      }
    });

  const iconColor =
    toast.kind === "error"
      ? colors.danger
      : toast.kind === "success"
        ? colors.textEmphasis
        : colors.textSubtle;

  return (
    <GestureDetector gesture={pan}>
      <Animated.View
        // Toasts are the app's ONLY feedback channel (Alert is banned), and
        // they auto-dismiss in 2.5s — without a live region TalkBack users
        // get zero confirmation for any action they take.
        accessibilityLiveRegion="polite"
        accessibilityRole="alert"
        style={[
          styles.toast,
          rowDir(isRTL),
          { transform: [{ translateX }, { translateY }], opacity },
        ]}
      >
        <Ionicons name={ICON_FOR_KIND[toast.kind]} size={22} color={iconColor} />
        <Text style={[styles.message, textDir(isRTL), trackingSafe(isRTL)]} numberOfLines={2}>
          {toast.message}
        </Text>
      </Animated.View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  viewport: {
    position: "absolute",
    left: 16,
    right: 16,
    gap: 10,
    zIndex: 100,
    elevation: 100,
  },
  toast: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    backgroundColor: colors.bgDefault,
    ...Platform.select({
      ios: {
        shadowColor: "#000",
        shadowOpacity: 0.22,
        shadowRadius: 24,
        shadowOffset: { width: 0, height: 14 },
      },
      android: { elevation: 10 },
    }),
  },
  message: {
    flex: 1,
    color: colors.textEmphasis,
    fontFamily: fonts.sansSemi,
    fontSize: 14,
    lineHeight: sansLineHeight(14, 19),
    letterSpacing: -0.1,
  },
});
