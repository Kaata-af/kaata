import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ComponentProps,
  type PropsWithChildren,
  type Ref,
} from "react";
import {
  Keyboard,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  useWindowDimensions,
  type FlatListProps,
} from "react-native";
import {
  SafeAreaProvider,
  useSafeAreaFrame,
  useSafeAreaInsets,
} from "react-native-safe-area-context";
import {
  GestureDetector,
  GestureHandlerRootView,
  GestureStateManager,
  usePanGesture,
} from "react-native-gesture-handler";
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  type SharedValue,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { SETTINGS_HEADER_HEIGHT } from "../lib/design-tokens";
import { colors } from "../lib/colors";
import { radius, TOUCH_MIN } from "../lib/tokens";
import { shouldDismissSheet } from "../lib/use-sheet-drag";
import { useSheetMotionPreference } from "./SheetBackdrop";
import { SheetHandle } from "./SheetHandle";
import { EntrySaveScope, type EntrySaveAction } from "./EntrySaveBar";

export type SheetMode = "dismissible" | "guarded" | "locked";
const ScrollTop = createContext<SharedValue<boolean> | null>(null);
/** How tall the sheet's own native window is now, and how tall it was without a keyboard. */
const WindowRoom = createContext<{ height: number; tallest: number } | null>(null);
/** By then the sheet's window has followed the app's into its new size. */
const RESIZED_MS = 500;
const HEADER = TOUCH_MIN + SETTINGS_HEADER_HEIGHT;
const hideKeyboard = () => Keyboard.dismiss();
const failGesture = GestureStateManager.fail;

export function PageSheetFrame({
  mode,
  close,
  fullScreen = false,
  children,
}: PropsWithChildren<{ mode: SheetMode; close: () => void; fullScreen?: boolean }>) {
  const panel = (
    <DraggablePanel mode={mode} close={close} fullScreen={fullScreen}>
      {children}
    </DraggablePanel>
  );
  if (Platform.OS !== "ios") return panel;
  // The native iOS page sheet owns its drag. Full-screen editors need the
  // same custom pan as Android and insets measured inside their native modal.
  return <SafeAreaProvider>{fullScreen ? panel : children}</SafeAreaProvider>;
}

function DraggablePanel({
  mode,
  close,
  fullScreen,
  children,
}: PropsWithChildren<{ mode: SheetMode; close: () => void; fullScreen: boolean }>) {
  const insets = useSafeAreaInsets();
  const headerHeight = fullScreen ? insets.top + SETTINGS_HEADER_HEIGHT : HEADER;
  const reduced = useSheetMotionPreference();
  const top = useSharedValue(true);
  const offset = useSharedValue(0);
  const room = useWindowRoom();
  const locked = mode === "locked";
  const dismiss = () => {
    if (locked) return;
    Keyboard.dismiss();
    close();
  };
  // The dialog is a separate native window. Observe the pan before a child
  // ScrollView can intercept the initial downward movement.
  const pan = usePanGesture({
    enabled: !locked,
    activeOffsetY: 8,
    failOffsetY: -8,
    failOffsetX: [-16, 16],
    maxPointers: 1,
    cancelsJSResponder: true,
    onBegin: ({ handlerTag, y }) => {
      "worklet";
      // Decide once per stroke. Reaching the top mid-scroll cannot dismiss it.
      if (y > headerHeight && !top.value) failGesture(handlerTag);
    },
    onActivate: () => {
      "worklet";
      scheduleOnRN(hideKeyboard);
    },
    onUpdate: ({ translationY }) => {
      "worklet";
      offset.value = Math.max(0, translationY);
    },
    onDeactivate: ({ translationY, velocityY, canceled }) => {
      "worklet";
      const leave = !canceled && shouldDismissSheet(translationY, translationY, velocityY / 1000);
      // A guarded sheet stays mounted while its discard prompt is visible.
      if (!leave || mode !== "dismissible") {
        offset.value = reduced
          ? 0
          : withSpring(0, { damping: 23, stiffness: 240, overshootClamping: true });
      }
      if (leave) scheduleOnRN(dismiss);
    },
  });
  const position = useAnimatedStyle(() => ({ transform: [{ translateY: offset.value }] }));
  return (
    <GestureHandlerRootView
      style={[styles.window, fullScreen ? styles.opaque : styles.scrim]}
      onLayout={(event) => room.measure(event.nativeEvent.layout)}
    >
      {!fullScreen && (
        <Pressable
          accessible={false}
          style={StyleSheet.absoluteFill}
          disabled={locked}
          onPress={dismiss}
        />
      )}
      <GestureDetector gesture={pan}>
        <Animated.View
          style={[
            styles.panel,
            !fullScreen && styles.raised,
            !fullScreen && { marginTop: insets.top + 10 },
            position,
          ]}
        >
          {!fullScreen && <SheetHandle panHandlers={{}} onDismiss={dismiss} />}
          <WindowRoom.Provider value={room.now}>
            <ScrollTop.Provider value={top}>{children}</ScrollTop.Provider>
          </WindowRoom.Provider>
        </Animated.View>
      </GestureDetector>
    </GestureHandlerRootView>
  );
}

/** Between two sizes of the app itself, only a keyboard makes a sheet's window lower. The
 *  screen says nothing about that: in split screen the window is half of it anyway. */
function useWindowRoom() {
  const app = useWindowDimensions().height;
  const [now, setNow] = useState({ height: 0, tallest: 0, width: 0 });
  const seen = useRef({ app, at: -Infinity });
  // The two sizes arrive in either order, so both start over.
  useEffect(() => {
    if (seen.current.app === app) return;
    seen.current = { app, at: Date.now() };
    setNow((old) => ({ ...old, tallest: old.height }));
  }, [app]);
  const measure = ({ height, width }: { height: number; width: number }) => {
    const resized = Date.now() - seen.current.at < RESIZED_MS;
    setNow((old) => ({
      height,
      width,
      tallest: resized || width !== old.width ? height : Math.max(height, old.tallest),
    }));
  };
  return { now, measure };
}

function useScrollTracking() {
  const top = useContext(ScrollTop);
  useEffect(
    () => () => {
      if (top) top.value = true;
    },
    [top],
  );
  if (!top) return;
  return {
    onScroll: (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      top.value = event.nativeEvent.contentOffset.y <= 1;
    },
    scrollEventThrottle: 16,
  };
}

type Tracked = "onScroll" | "scrollEventThrottle";
export function SheetScrollView(props: Omit<ComponentProps<typeof ScrollView>, Tracked>) {
  const tracking = useScrollTracking();
  return <ScrollView {...props} {...tracking} />;
}

export function SheetFlatList<T>(
  props: Omit<FlatListProps<T>, Tracked> & { ref?: Ref<FlatList<T>> },
) {
  const tracking = useScrollTracking();
  return <FlatList<T> {...props} {...tracking} />;
}

type KeyboardViewProps = Pick<
  ComponentProps<typeof KeyboardAvoidingView>,
  "style" | "behavior" | "children"
>;

/** The window may be about to make room by itself. Lifting the form before that would
 *  squeeze it twice for a moment. */
const RESIZE_MS = 50;

/** Android tells the main window about the keyboard, not the sheet's. React Native's own
 *  view takes that position minus the form's distance from its parent, so in a sheet that
 *  starts below the top edge the form ends too low, and whether that shows depends on
 *  which arrives first, the keyboard or the resized window. Heights need no position:
 *  either the sheet's window has already given up the keyboard's height, or the form does. */
function AndroidKeyboardRoom({ style, children }: KeyboardViewProps) {
  const room = useContext(WindowRoom);
  const [keyboard, setKeyboard] = useState(() => Keyboard.metrics()?.height ?? 0);
  useEffect(() => {
    let wait: ReturnType<typeof setTimeout> | undefined;
    const shown = Keyboard.addListener("keyboardDidShow", ({ endCoordinates }) => {
      clearTimeout(wait);
      wait = setTimeout(() => setKeyboard(endCoordinates.height), RESIZE_MS);
    });
    const hidden = Keyboard.addListener("keyboardDidHide", () => {
      clearTimeout(wait);
      setKeyboard(0);
    });
    return () => {
      clearTimeout(wait);
      shown.remove();
      hidden.remove();
    };
  }, []);
  const madeRoom = !!room && (!room.height || room.tallest - room.height >= keyboard);
  return (
    <View collapsable={false} style={[style, !madeRoom && { marginBottom: keyboard }]}>
      {children}
    </View>
  );
}

export function SheetKeyboardAvoidingView({
  saveAction,
  ...props
}: KeyboardViewProps & { saveAction?: EntrySaveAction }) {
  const window = useWindowDimensions();
  const frame = useSafeAreaFrame();
  // RN's keyboard coordinates are window-relative, while layout starts at
  // the top of the presented controller. iPad's narrower sheet is centered.
  const extra = Math.max(0, window.height - frame.height);
  const offset = frame.width < window.width - 1 ? extra / 2 : extra;
  const view =
    Platform.OS === "ios" ? (
      <KeyboardAvoidingView {...props} keyboardVerticalOffset={offset} />
    ) : (
      <AndroidKeyboardRoom {...props} />
    );
  return <EntrySaveScope action={saveAction}>{view}</EntrySaveScope>;
}

const styles = StyleSheet.create({
  window: { flex: 1 },
  opaque: { backgroundColor: colors.bgDefault },
  scrim: { backgroundColor: "rgba(0,0,0,0.32)" },
  panel: {
    flex: 1,
    minHeight: 0,
    overflow: "hidden",
    backgroundColor: colors.bgDefault,
  },
  raised: {
    borderTopLeftRadius: radius.sheet,
    borderTopRightRadius: radius.sheet,
  },
});
