import assert from "node:assert/strict";
import { compileUI, flattenStyle, jsx, nodes, uiHooks } from "./ui-fixture";

type GestureEvent = Record<string, any>;
type GestureMock = {
  kind: string;
  config: Record<string, any>;
  handlers: Record<string, (...args: any[]) => void>;
};

function fixture(
  os: "ios" | "android",
  rtl = false,
  reducedMotion = false,
  hasInitialMetrics = true,
) {
  const parent = uiHooks();
  let image = uiHooks();
  let active = parent;
  let focused = true;
  let uri = "file:///cache/photo.jpg";
  let mountedImage = false;
  let locked = false;
  const listeners = new Set<(state: string) => void>();
  const appState = {
    currentState: "active",
    addEventListener(_event: string, callback: (state: string) => void) {
      listeners.add(callback);
      return { remove: () => listeners.delete(callback) };
    },
  };
  const platform = { OS: os };
  const springs: unknown[] = [];
  const departures: (() => void)[] = [];
  const timers = new Map<number, { callback: () => void; delay: number }>();
  let timerId = 0;
  let stopExitAnimation = false;
  const gestures = new Map<string, GestureMock>();
  const insets = { top: os === "ios" ? 59 : 28, bottom: os === "ios" ? 34 : 24, left: 0, right: 0 };
  const build = (kind: string) => {
    const gesture: GestureMock = { kind, config: {}, handlers: {} };
    gestures.set(kind, gesture);
    const chain = new Proxy(gesture, {
      get(target, key: string) {
        if (key in target) return target[key as keyof GestureMock];
        return (value: any) => {
          if (key.startsWith("on")) target.handlers[key] = value;
          else target.config[key] = value;
          return chain;
        };
      },
    });
    return chain;
  };
  const hook =
    (name: keyof typeof parent.react) =>
    (...args: any[]) =>
      (active.react[name] as any)(...args);
  const { PhotoPreview } = compileUI(
    "../../components/TallyMediaPicker",
    {
      react: Object.fromEntries(
        Object.keys(parent.react).map((name) => [name, hook(name as keyof typeof parent.react)]),
      ),
      "react/jsx-runtime": { jsx, jsxs: jsx },
      "react-native": {
        AppState: appState,
        Image: "Image",
        Keyboard: { dismiss() {} },
        Platform: platform,
        Pressable: "Pressable",
        Text: "Text",
        View: "View",
        StyleSheet: {
          create: (styles: unknown) => styles,
          absoluteFillObject: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0 },
        },
        useWindowDimensions: () => ({ width: 390, height: 844 }),
      },
      "@expo/vector-icons": { Ionicons: "Icon" },
      "expo-file-system": {},
      "expo-modules-core": {},
      "expo-router": {
        useRouter: () => ({}),
        useFocusEffect: (callback: () => () => void) =>
          active.react.useEffect(() => (focused ? callback() : undefined), [focused, callback]),
      },
      "react-native-safe-area-context": {
        SafeAreaProvider: "SafeAreaProvider",
        SafeAreaView: "SafeAreaView",
        initialWindowMetrics: hasInitialMetrics
          ? { frame: { x: 0, y: 0, width: 390, height: 844 }, insets }
          : undefined,
        useSafeAreaInsets: () => insets,
      },
      "react-native-gesture-handler": {
        GestureHandlerRootView: "GestureRoot",
        GestureDetector: "GestureDetector",
        Gesture: {
          Pinch: () => build("pinch"),
          Pan: () => build("pan"),
          Tap: () => build("tap"),
          Simultaneous: (...children: unknown[]) => ({ children }),
          Race: (...children: unknown[]) => ({ children }),
          Exclusive: (...children: unknown[]) => ({ children }),
        },
      },
      "react-native-reanimated": {
        __esModule: true,
        default: { Image: "AnimatedImage", View: "AnimatedView" },
        useSharedValue: (value: any) => active.react.useRef({ value }).current,
        useAnimatedStyle: (read: () => any) => ({ read }),
        withSpring: (value: number) => {
          springs.push(value);
          return value;
        },
        withTiming: (value: number) => (stopExitAnimation ? value / 2 : value),
        cancelAnimation() {},
      },
      "react-native-worklets": {
        scheduleOnRN: (callback: (...args: any[]) => void, ...args: any[]) =>
          departures.push(() => callback(...args)),
      },
      "../lib/reduced-motion": { useReducedMotion: () => reducedMotion },
      "../lib/colors": require("../colors"),
      "../lib/direction": {
        rowDir: (rtl: boolean) => ({ flexDirection: rtl ? "row-reverse" : "row" }),
        textDir: () => ({}),
        useIsRTL: () => rtl,
      },
      "../lib/i18n": { getLocale: () => "en", t: (key: string) => key },
      "../lib/pro": {},
      "../lib/gold-checkout-intent": {},
      "../lib/pro-copy": {},
      "../lib/tally-media-capture": {},
      "../lib/app-lock-privacy": {
        getAppLockPrivacy: () => locked,
        useAppLockPrivacy: () => locked,
      },
      "../lib/tokens": { radius: {}, space: {}, typography: {}, TOUCH_MIN: 44 },
      "./ProtectedModal": { ProtectedModal: "ProtectedModal" },
      "./GoldFeatureButton": {},
    },
    {
      setTimeout(callback: () => void, delay: number) {
        timers.set(++timerId, { callback, delay });
        return timerId;
      },
      clearTimeout(id: number) {
        timers.delete(id);
      },
    },
  );

  function render() {
    active = parent;
    const root = parent.render(() => PhotoPreview({ uri }));
    const modal = nodes(root).find((node) => node.type === "ProtectedModal");
    if (!modal) {
      if (mountedImage) image.unmount();
      mountedImage = false;
      return root;
    }
    const receipt = nodes(modal).find((node) => node.type?.name === "ReceiptImage");
    assert.ok(receipt, "The opened preview renders the shared full-resolution image viewer");
    if (!mountedImage) image = uiHooks();
    mountedImage = true;
    active = image;
    image.render(() => receipt.type(receipt.props));
    return root;
  }
  const rootNodes = () => nodes(parent.tree);
  const modal = () => rootNodes().find((node) => node.type === "ProtectedModal");
  const imageNodes = () => nodes(image.tree);
  const close = () =>
    imageNodes().find((node) => node.props.testID === "photo-viewer-close")?.props;
  function open() {
    rootNodes()
      .find((node) => node.props.accessibilityRole === "imagebutton")!
      .props.onPress();
    render();
    assert.ok(modal());
    const view = nodes(image.tree).find((node) => node.props.onLayout)!;
    view.props.onLayout({ nativeEvent: { layout: { width: 390, height: 700 } } });
  }
  const event = (x = 0, y = 0, velocityY = 0, pointers = 1): GestureEvent => ({
    x: 100,
    y: 200,
    translationX: x,
    translationY: y,
    changeX: x,
    changeY: y,
    velocityX: 0,
    velocityY,
    numberOfPointers: pointers,
    focalX: 195,
    focalY: 350,
  });
  const call = (kind: string, method: string, ...args: any[]) =>
    gestures.get(kind)?.handlers[method]?.(...args);
  const touches = (pointers: number) => ({
    ...event(0, 0, 0, pointers),
    numberOfTouches: pointers,
    allTouches: Array.from({ length: pointers }, (_, id) => ({ id, x: 100, y: 200 })),
    changedTouches: [],
  });
  function begin() {
    call("pan", "onBegin", event());
    call("pan", "onTouchesDown", touches(1));
    call("pan", "onStart", event());
  }
  function move(x: number, y: number, velocityY = 0) {
    call("pan", "onUpdate", event(x, y, velocityY));
    call("pan", "onChange", event(x, y, velocityY));
  }
  function end(x: number, y: number, velocityY = 0, success = true) {
    call("pan", "onEnd", event(x, y, velocityY), success);
    call("pan", "onFinalize", event(x, y, velocityY), success);
  }
  function animatedStyles(kind: string) {
    return nodes(image.tree)
      .filter((node) => node.type === kind)
      .map((node) => {
        const styles = [node.props.style].flat(Infinity).filter(Boolean);
        return flattenStyle(styles.map((style) => (style.read ? style.read() : style)));
      });
  }
  function flushWorklets() {
    departures.splice(0).forEach((callback) => callback());
    render();
  }
  function flush() {
    flushWorklets();
    for (const [id, { callback }] of timers) {
      timers.delete(id);
      callback();
    }
    render();
  }
  function state(next: string) {
    appState.currentState = next;
    listeners.forEach((callback) => callback(next));
    render();
  }
  render();
  return {
    rootNodes,
    imageNodes,
    modal,
    close,
    open,
    render,
    animatedStyles,
    gestures,
    springs,
    timers,
    interruptExitAnimation() {
      stopExitAnimation = true;
    },
    begin,
    move,
    end,
    call,
    event,
    touches,
    flush,
    flushWorklets,
    state,
    focus(next: boolean) {
      focused = next;
      render();
    },
    replace(next: string) {
      uri = next;
      render();
    },
    lock(next: boolean) {
      locked = next;
      render();
    },
    unmount() {
      if (mountedImage) image.unmount();
      parent.unmount();
    },
  };
}

// The rest of the tests exercise the actual gesture callbacks registered by
// the viewer. The native recognizer and layout on a phone remain device checks.
for (const [os, rtl] of [
  ["ios", false],
  ["ios", true],
  ["android", false],
] as const) {
  const f = fixture(os, rtl);
  f.open();
  const modal = f.modal()!;
  assert.equal(
    modal.props.presentationStyle,
    "overFullScreen",
    "Viewer owns the entire native window",
  );
  assert.equal(modal.props.statusBarTranslucent, true);
  const provider = nodes(modal).find((node) => node.type === "SafeAreaProvider");
  assert.ok(provider, "Measure safe-area insets inside the modal, not its presenting page sheet");
  assert.equal(
    provider.props.initialMetrics?.insets.top,
    os === "ios" ? 59 : 28,
    "Do not seed the full-screen modal with the previous native sheet's smaller inset",
  );
  const safe = f.imageNodes().find((node) => node.type === "SafeAreaView")!;
  assert.ok(safe, "The viewer header is laid out in the modal safe area");
  assert.ok(nodes(safe).some((node) => node.props.testID === "photo-viewer-close"));
  const gestureSurface = nodes(safe).find((node) => node.type === "GestureDetector")!;
  assert.ok(
    nodes(gestureSurface).every((node) => node.props.testID !== "photo-viewer-close"),
    "Photo gestures and transforms must leave the close button outside the canvas",
  );
  assert.equal(
    safe.props.edges?.top,
    "maximum",
    "Use the larger of native top inset and fallback padding",
  );
  if (os === "ios") assert.ok(flattenStyle(safe.props.style).paddingTop >= 59);
  assert.equal(f.close()?.accessibilityRole, "button");
  assert.equal(f.close()?.accessibilityLabel, "common.close");
  const closeStyle = f.close()?.style;
  const size = flattenStyle(
    typeof closeStyle === "function" ? closeStyle({ pressed: false }) : closeStyle,
  );
  assert.ok(
    (size.width ?? size.minWidth) >= 44 && (size.height ?? size.minHeight) >= 44,
    "Close has an accessible touch target",
  );
  f.close()!.onPress();
  f.render();
  assert.equal(f.modal(), undefined);
  f.open();
  f.imageNodes()
    .find((node) => node.props.onAccessibilityEscape)!
    .props.onAccessibilityEscape();
  f.render();
  assert.equal(f.modal(), undefined, "Accessibility escape still closes the private viewer");
  f.open();
  f.modal()!.props.onRequestClose();
  f.render();
  assert.equal(f.modal(), undefined, "The native back/request-close action still works");
  f.unmount();
}

const missingMetrics = fixture("ios", false, false, false);
missingMetrics.open();
const fallback = missingMetrics.imageNodes().find((node) => node.type === "SafeAreaView")!;
assert.ok(
  flattenStyle(fallback.props.style).paddingTop >= 64,
  "Missing startup metrics still leave a safe close row below the clock",
);
missingMetrics.unmount();

const f = fixture("ios");
f.open();
assert.equal(f.gestures.get("pan")!.config.maxPointers, 1, "A pinch is not a dismissal gesture");
assert.equal(f.gestures.get("tap")!.config.numberOfTaps, 2, "Retain double-tap zoom");
const styleValue = (key: string) => {
  const styles = [...f.animatedStyles("AnimatedImage"), ...f.animatedStyles("AnimatedView")];
  return styles
    .flatMap((style) => style.transform ?? [])
    .map((transform) => transform[key])
    .filter((value) => value !== undefined);
};
const pull = (x: number, y: number, speed = 0, success = true) => {
  f.begin();
  f.move(x, y, speed);
  f.end(x, y, speed, success);
  f.flush();
};

f.begin();
f.move(0, 75);
assert.ok(
  styleValue("translateY").some((y) => y > 0),
  "The image follows the finger while pulling",
);
assert.ok(
  f.animatedStyles("AnimatedView").some((style) => style.opacity < 1),
  "The backdrop fades as the image moves",
);
f.end(0, 75);
f.flush();
assert.ok(f.modal(), "A short, slow pull cancels dismissal");
assert.ok(
  styleValue("translateY").every((y) => y === 0),
  "A canceled pull returns to fit pose",
);
assert.ok(f.springs.length > 0, "Restore motion uses a spring");
pull(160, 20, 0);
assert.ok(f.modal(), "Horizontal drags do not close the gallery");
pull(0, 200, 1000, false);
assert.ok(f.modal(), "Cancellation never closes even after crossing the threshold");
assert.ok(styleValue("translateY").every((y) => y === 0));
f.begin();
f.move(0, 95);
f.call("pan", "onFinalize", f.event(0, 95), false);
assert.ok(
  styleValue("translateY").every((y) => y === 0),
  "Finalize alone restores the image",
);

// A two-finger gesture taking over an in-progress pull must not dismiss.
f.begin();
f.move(0, 50);
f.call("pan", "onTouchesDown", f.touches(2));
f.call("pinch", "onStart", f.event());
f.call("pinch", "onUpdate", { ...f.event(), scale: 2 });
f.end(0, 200, 1100);
f.call("pinch", "onFinalize", f.event(), true);
f.flush();
assert.ok(f.modal());
assert.ok(styleValue("scale").includes(2), "Pinch at the center zooms the photo");
pull(50, 220, 1000);
assert.ok(f.modal(), "Dragging a zoomed photo pans it rather than dismissing");
assert.ok(styleValue("translateY").some((y) => Math.abs(y) > 0));
f.call("tap", "onEnd", { ...f.event(), x: 195, y: 350 }, true);
assert.ok(styleValue("scale").includes(1), "Double tap from zoom returns to fit");
f.call("tap", "onEnd", { ...f.event(), x: 195, y: 350 }, true);
assert.ok(
  styleValue("scale").some((value) => value > 1),
  "Double tap from fit zooms in",
);
f.call("tap", "onEnd", { ...f.event(), x: 195, y: 350 }, true);
// Fast, short, but deliberate flick, plus long upward/downward swipes.
pull(0, 55, 1000);
assert.equal(f.modal(), undefined, "A deliberate fast flick dismisses");
f.open();
pull(0, 170);
assert.equal(f.modal(), undefined, "Pull down to dismiss at fit scale");
f.open();
pull(0, -170);
assert.equal(f.modal(), undefined, "Flick up to dismiss at fit scale");

f.open();
f.state("background");
assert.equal(f.modal(), undefined, "Never retain image previews in the background");
f.state("active");
assert.equal(f.modal(), undefined, "Resuming does not reopen the private image");
f.open();
f.focus(false);
assert.equal(f.modal(), undefined, "Blur closes the image viewer");
f.focus(true);
f.open();
f.lock(true);
assert.equal(f.modal(), undefined, "Lock closes the private viewer");
f.lock(false);
f.open();
f.begin();
f.move(0, 160);
f.end(0, 160);
// Close and reopen before the accepted swipe's JS handoff. Its stale callback
// must not close the new preview, even if it is for the same photo.
f.close()!.onPress();
f.render();
f.open();
f.flush();
assert.ok(f.modal(), "A delayed gesture from an old viewer cannot close a newly opened one");
f.replace("file:///cache/different-photo.jpg");
assert.equal(f.modal(), undefined, "Changing attachment URI dismisses the old preview");
f.unmount();

const interrupted = fixture("android");
interrupted.interruptExitAnimation();
interrupted.open();
interrupted.begin();
interrupted.move(0, 170);
interrupted.end(0, 170);
interrupted.flushWorklets();
assert.ok(interrupted.modal(), "Let the exit animation play during its allotted time");
assert.equal(interrupted.timers.size, 1);
assert.ok(interrupted.close(), "Close stays available even with the photo halfway out");
interrupted.flush();
assert.equal(interrupted.modal(), undefined, "A committed swipe closes even if motion stalls");
interrupted.open();
interrupted.begin();
interrupted.move(0, 170);
interrupted.end(0, 170);
interrupted.flushWorklets();
interrupted.close()!.onPress();
interrupted.render();
assert.equal(interrupted.timers.size, 0, "Manual close cancels its pending swipe timer");
interrupted.open();
interrupted.flush();
assert.ok(interrupted.modal(), "The timer from a previous swipe cannot close a new opening");
interrupted.unmount();

const reduced = fixture("android", false, true);
reduced.open();
reduced.begin();
reduced.move(0, 55);
reduced.end(0, 55);
reduced.flush();
assert.ok(reduced.modal());
assert.deepEqual(reduced.springs, [], "Reduced motion skips spring animation");
reduced.begin();
reduced.move(0, 170);
reduced.end(0, 170);
reduced.flush();
assert.equal(reduced.modal(), undefined, "Reduced motion still supports swipe dismissal");
reduced.unmount();

console.log(
  "PASS photo viewer: modal-specific safe area, accessible close and back, fit-only swipe dismissal, cancel/zoom/pan, reduced motion, and private preview lifecycle",
);
