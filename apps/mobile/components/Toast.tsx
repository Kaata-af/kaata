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
import {
  AccessibilityInfo,
  Animated,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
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
// Only the most recent ToastHost draws the queue. The root takes over when
// no screen or sheet has its own host. The absolute wrapper lets touches
// outside the cards pass through to the screen.

type ToastKind = "success" | "error" | "info";

/** One thing that can still be done about it, such as Undo. */
export type ToastAction = {
  label: string;
  /** Lives outside the pages: the message may outlast the one that sent it. */
  run: () => void;
  /** When the offer ends, in epoch ms. It belongs to the data, so the message
   *  stays exactly that long. Without it: ACTION_DURATION_MS. */
  until?: number;
  /** The word that closes the message for somebody with a screen reader. For them
   *  it stays after `until`, without the button. */
  close?: string;
};

type Toast = {
  id: string;
  message: string;
  kind: ToastKind;
  action?: ToastAction;
  /** The offer is over and a screen reader is on: it waits to be closed. */
  held?: string;
  exiting: boolean;
};

// A queue item can change native hosts without replaying its entrance.
const presented = new WeakSet<Toast>();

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
type PendingToast = { id: string; message: string; kind: ToastKind; action?: ToastAction };
const pendingToasts: PendingToast[] = [];
const pendingListeners = new Set<() => void>();
const retractListeners = new Set<(id: string) => void>();
const newId = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

export function queuePendingToast(
  message: string,
  kind: ToastKind = "info",
  action?: ToastAction,
): void {
  showToast(message, kind, action);
}

/** The same, and the answer takes the message back when what it says is no
 *  longer true. */
export function showToast(message: string, kind: ToastKind, action?: ToastAction): () => void {
  const id = newId();
  pendingToasts.push({ id, message, kind, action });
  for (const fn of pendingListeners) {
    try {
      fn();
    } catch {
      /* */
    }
  }
  return () => {
    const waiting = pendingToasts.findIndex((toast) => toast.id === id);
    if (waiting >= 0) pendingToasts.splice(waiting, 1);
    else for (const fn of retractListeners) fn(id);
  };
}

function drainPendingToasts(): PendingToast[] {
  const drained = pendingToasts.splice(0, pendingToasts.length);
  return drained;
}

type ToastContextValue = {
  push: (message: string, kind?: ToastKind, action?: ToastAction) => void;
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
// Long enough to notice the mistake, read the button and reach it.
const ACTION_DURATION_MS = 8000;
const EXIT_MS = 240;
// Swipe-to-dismiss thresholds. Either condition triggers commit on release:
//   - drag distance ≥ 80px (about a quarter of a typical phone width)
//   - velocity ≥ 600 px/s (a clear flick, in either direction)
// Below both → spring back to zero translation.
const SWIPE_DISMISS_DISTANCE = 80;
const SWIPE_DISMISS_VELOCITY = 600;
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
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>()).current;
  const [hosts, setHosts] = useState<symbol[]>([]);
  const registerHost = useCallback((id: symbol) => {
    setHosts((current) => [...current.filter((host) => host !== id), id]);
    return () => setHosts((current) => current.filter((host) => host !== id));
  }, []);
  const activeHost = hosts.at(-1) ?? null;

  // Let the active viewport finish sliding the card out before releasing its row.
  const remove = useCallback(
    (id: string) => {
      const timer = timers.get(id);
      if (timer !== undefined) clearTimeout(timer);
      timers.delete(id);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    },
    [timers],
  );

  useEffect(
    () => () => {
      timers.forEach((timer) => clearTimeout(timer));
      timers.clear();
    },
    [timers],
  );

  const leave = useCallback(
    (id: string) => {
      const timer = timers.get(id);
      if (timer !== undefined) clearTimeout(timer);
      timers.delete(id);
      setToasts((prev) => prev.map((t) => (t.id === id ? { ...t, exiting: true } : t)));
    },
    [timers],
  );

  // Start one timer per committed message. Changing screens or adding a
  // second card keeps the first card's original deadline.
  useEffect(() => {
    for (const { id, exiting, action, held } of toasts) {
      if (exiting || held || timers.has(id)) continue;
      const end = () => {
        const close = action?.until === undefined ? undefined : action.close;
        if (!close) return leave(id);
        void AccessibilityInfo.isScreenReaderEnabled()
          .catch(() => false)
          .then((reading) => {
            if (!reading) return leave(id);
            timers.delete(id);
            setToasts((prev) =>
              prev.map((t) => (t.id === id ? { ...t, action: undefined, held: close } : t)),
            );
          });
      };
      const stays =
        action?.until !== undefined
          ? Math.max(0, action.until - Date.now())
          : action
            ? ACTION_DURATION_MS
            : DURATION_MS;
      timers.set(id, setTimeout(end, stays));
    }
  }, [leave, timers, toasts]);

  const add = useCallback(({ id, message, kind, action }: PendingToast) => {
    setToasts((prev) => [...prev, { id, message, kind, action, exiting: false }]);
    // iOS VoiceOver needs an explicit announcement. Host transfers stay silent.
    AccessibilityInfo.announceForAccessibility(message);
  }, []);
  const push = useCallback(
    (message: string, kind: ToastKind = "info", action?: ToastAction) =>
      add({ id: newId(), message, kind, action }),
    [add],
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
      items.forEach(add);
    };
    drain();
    pendingListeners.add(drain);
    retractListeners.add(leave);
    return () => {
      pendingListeners.delete(drain);
      retractListeners.delete(leave);
    };
  }, [add, leave]);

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

/** A focused screen or native sheet can position the shared queue in its own content area. */
export function ToastHost({ bottom }: { bottom?: number } = {}) {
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
    <ToastViewport bottom={bottom} toasts={context.toasts} onDismiss={context.onDismiss} />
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
  bottom,
}: {
  toasts: Toast[];
  onDismiss: (id: string) => void;
  bottom?: number;
}) {
  const insets = useSafeAreaInsets();
  if (toasts.length === 0) return null;
  return (
    <View
      pointerEvents="box-none"
      onLayout={({ nativeEvent }) => publishToastHeight(nativeEvent.layout.height)}
      style={[styles.viewport, { bottom: bottom ?? VIEWPORT_BOTTOM_MARGIN + insets.bottom }]}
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
  const { width } = useWindowDimensions();
  // Use the entire window, including room for the card shadow, on phones and tablets.
  const travel = width + 32;
  const exitDirection = isRTL ? -1 : 1;
  const [expiredAtMount] = useState(toast.exiting);
  const [startX] = useState(() =>
    reducedMotion || toast.exiting || presented.has(toast) ? 0 : -exitDirection * travel,
  );
  const [translateX] = useState(() => new Animated.Value(startX));
  const motion = useRef<Animated.CompositeAnimation | null>(null);
  const dismissing = useRef(false);
  const mounted = useRef(false);
  const latest = useRef({ reducedMotion, onDismiss, travel });
  latest.current = { reducedMotion, onDismiss, travel };

  const finishDismiss = useCallback(() => {
    if (!mounted.current || !dismissing.current) return;
    dismissing.current = false;
    latest.current.onDismiss(toast.id);
  }, [toast.id]);

  const dismiss = useCallback(
    (direction: number, duration: number) => {
      if (!mounted.current || dismissing.current) return;
      dismissing.current = true;
      motion.current?.stop();
      if (latest.current.reducedMotion) {
        finishDismiss();
        return;
      }
      motion.current = Animated.timing(translateX, {
        toValue: direction * latest.current.travel,
        duration,
        useNativeDriver: true,
      });
      motion.current.start(finishDismiss);
    },
    [finishDismiss, translateX],
  );

  useLayoutEffect(() => {
    mounted.current = true;
    if (startX !== 0) {
      // Arrive already moving at the screen edge. The native spring samples
      // elapsed time at the display's refresh rate and stops at the center.
      motion.current = Animated.spring(translateX, {
        toValue: 0,
        velocity: -startX * 5,
        stiffness: 320,
        damping: 30,
        overshootClamping: true,
        isInteraction: false,
        useNativeDriver: true,
      });
      motion.current.start();
    }
    return () => {
      mounted.current = false;
      dismissing.current = false;
      motion.current?.stop();
    };
  }, [startX, translateX]);

  useLayoutEffect(() => {
    // When navigation replaces a host mid-exit the departing card has already
    // left with the old host. Never draw it at the center of the new screen.
    if (expiredAtMount) {
      latest.current.onDismiss(toast.id);
      return;
    }
    if (!toast.exiting) presented.add(toast);
    if (reducedMotion) {
      if (dismissing.current) {
        finishDismiss();
        motion.current?.stop();
        return;
      }
      motion.current?.stop();
      translateX.setValue(0);
    }
    if (toast.exiting) dismiss(exitDirection, EXIT_MS);
  }, [toast, expiredAtMount, reducedMotion, dismiss, exitDirection, finishDismiss, translateX]);

  if (expiredAtMount) return null;

  // A manual swipe uses the finger's direction. Timed exits always use the
  // trailing edge, even if the user interrupted the entrance with a short drag.
  const pan = Gesture.Pan()
    .activeOffsetX([-8, 8])
    .runOnJS(true)
    .onUpdate((e) => {
      if (!mounted.current || dismissing.current) return;
      motion.current?.stop();
      motion.current = null;
      translateX.setValue(e.translationX ?? 0);
    })
    .onEnd((e) => {
      if (!mounted.current || dismissing.current) return;
      const tx = e.translationX ?? 0;
      const vx = e.velocityX ?? 0;
      if (Math.abs(tx) > SWIPE_DISMISS_DISTANCE || Math.abs(vx) > SWIPE_DISMISS_VELOCITY) {
        dismiss(Math.sign(tx || vx), SWIPE_DISMISS_DURATION);
      } else if (latest.current.reducedMotion) {
        translateX.setValue(0);
      } else {
        motion.current?.stop();
        motion.current = Animated.spring(translateX, {
          toValue: 0,
          useNativeDriver: true,
          friction: 9,
          tension: 110,
        });
        motion.current.start();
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
        style={[styles.toast, rowDir(isRTL), { transform: [{ translateX }] }]}
      >
        <Ionicons name={ICON_FOR_KIND[toast.kind]} size={22} color={iconColor} />
        <Text style={[styles.message, textDir(isRTL), trackingSafe(isRTL)]} numberOfLines={2}>
          {toast.message}
        </Text>
        {toast.action ? (
          <Pressable
            onPress={() => {
              if (dismissing.current) return;
              dismiss(exitDirection, EXIT_MS);
              toast.action?.run();
            }}
            hitSlop={{ top: 14, bottom: 14, left: 12, right: 16 }}
            accessibilityRole="button"
            style={({ pressed }) => pressed && { opacity: 0.6 }}
          >
            <Text style={[styles.action, trackingSafe(isRTL)]}>{toast.action.label}</Text>
          </Pressable>
        ) : toast.held ? (
          <Pressable
            onPress={() => dismiss(exitDirection, EXIT_MS)}
            hitSlop={{ top: 14, bottom: 14, left: 12, right: 16 }}
            accessibilityRole="button"
          >
            <Text style={[styles.action, trackingSafe(isRTL)]}>{toast.held}</Text>
          </Pressable>
        ) : null}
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
  action: {
    color: colors.textEmphasis,
    fontFamily: fonts.sansSemi,
    fontSize: 14,
    lineHeight: sansLineHeight(14, 19),
    letterSpacing: -0.1,
    textDecorationLine: "underline",
  },
});
