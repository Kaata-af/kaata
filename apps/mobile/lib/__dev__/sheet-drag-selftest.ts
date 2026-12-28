// Execute the real hook with controlled native animation replies. Actual finger
// tracking/responder transfer and native keyboard pixels still need phones.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { compileUI, flattenStyle, jsx, nodes, uiHooks } from "./ui-fixture";

const hooks = uiHooks();
let reducedMotion = false,
  keyboardDismisses = 0,
  nativeReadRequests = 0;
const springs: { toValue: number; useNativeDriver: boolean; stopped: boolean }[] = [];
class Value {
  motion?: (typeof springs)[number];
  listeners = new Map<string, (state: { value: number }) => void>();
  listenerId = 0;
  constructor(public value: number) {}
  setValue(value: number) {
    this.value = value;
    this.listeners.forEach((listener) => listener({ value }));
  }
  stopAnimation(callback?: (value: number) => void) {
    if (this.motion) this.motion.stopped = true;
    // Match the phone failure: native getValue never calls its callback.
    if (callback) nativeReadRequests++;
  }
  addListener(listener: (state: { value: number }) => void) {
    const id = String(++this.listenerId);
    this.listeners.set(id, listener);
    return id;
  }
  removeListener(id: string) {
    this.listeners.delete(id);
  }
}
const module = compileUI("../use-sheet-drag", {
  react: hooks.react,
  "../components/SheetBackdrop": { useSheetMotionPreference: () => reducedMotion },
  "react-native": {
    Keyboard: { dismiss: () => keyboardDismisses++ },
    PanResponder: { create: (callbacks: any) => ({ panHandlers: callbacks }) },
    Animated: {
      Value,
      add: (left: Value, right: Value) => ({ left, right }),
      spring: (value: Value, config: any) => ({
        start: () => {
          const motion = { ...config, stopped: false };
          springs.push(motion);
          value.motion = motion;
        },
      }),
    },
  },
});
let dismissed = 0,
  freshDismissed = 0;
const props = { visible: true, onDismiss: () => dismissed++ };
const entrance = new Value(0);
const render = () =>
  hooks.render(() => ({
    type: "Hook",
    props: module.useSheetDrag(props.visible, entrance, props.onDismiss),
  })).props;
let drag = render();
const offset = drag.translateY.right as Value;
assert.equal(drag.translateY.left, entrance, "drag composes with the existing modal animation");
// RN's PanResponder reuses its instance's stateID across strokes; asynchronous
// native replies must be guarded by stroke identity, not a changing test ID.
const state = (_id: number, dy: number, vy = 0, dx = 0, touches = 1) => ({
  stateID: 1,
  dy,
  vy,
  dx,
  numberActiveTouches: touches,
});
const begin = (id: number) => {
  assert.equal(drag.panHandlers.onMoveShouldSetPanResponderCapture({}, state(id, 10)), true);
  drag.panHandlers.onPanResponderGrant({}, state(id, 0));
};
const move = (id: number, dy: number, touches = 1) =>
  drag.panHandlers.onPanResponderMove({}, state(id, dy, 0, 0, touches));
const release = (id: number, dy: number, vy = 0) =>
  drag.panHandlers.onPanResponderRelease({}, state(id, dy, vy, 0, 0));
const reopen = () => {
  props.visible = false;
  drag = render();
  props.visible = true;
  drag = render();
  assert.equal(offset.value, 0, "reopened sheets reset the drag offset");
};

assert.equal(
  drag.panHandlers.onStartShouldSetPanResponderCapture({}, state(1, 0)),
  false,
  "child Pressables keep first refusal of header taps",
);
assert.equal(drag.panHandlers.onStartShouldSetPanResponder({}, state(1, 0)), true);
drag.panHandlers.onPanResponderGrant({}, state(1, 0));
drag.panHandlers.onPanResponderMove({}, state(1, 3, 0, 40));
drag.panHandlers.onPanResponderRelease({}, state(1, 90, 0, 300));
assert.equal(offset.value, 0, "a plain header waits for vertical intent before following a finger");
assert.equal(dismissed, 0, "a horizontal header stroke cannot dismiss");
for (const gesture of [state(1, -30), state(1, 3), state(1, 10, 0, 30), state(1, 20, 0, 0, 2)])
  assert.equal(drag.panHandlers.onMoveShouldSetPanResponderCapture({}, gesture), false);
begin(2);
move(2, 30);
assert.equal(offset.value, 30, "the panel follows the handle's downward movement");
release(2, 30);
assert.equal(dismissed, 0, "a short drag does not dismiss");
assert.equal(springs.at(-1)?.toValue, 0);
assert.equal(springs.at(-1)?.useNativeDriver, true);

const releasedSpring = springs.at(-1)!;
reducedMotion = true;
drag = render();
assert.equal(releasedSpring.stopped, true, "Off stops a spring already running on native");
assert.equal(offset.value, 0);
reducedMotion = false;
drag = render();
begin(40);
move(40, 30);
reducedMotion = true;
drag = render();
assert.equal(offset.value, 30, "changing motion preserves a finger-controlled sheet drag");
release(40, 30);
assert.equal(offset.value, 0, "the released drag settles immediately in Off mode");
reducedMotion = false;
drag = render();
offset.setValue(0);
begin(3);
move(3, 100);
drag.panHandlers.onPanResponderTerminate({}, state(3, 100));
release(3, 100);
assert.equal(dismissed, 0, "cancelled drags spring back even after a long pull");
offset.setValue(0);
begin(4);
move(4, -12);
assert.equal(offset.value, 0, "the handle cannot pull a sheet above its open position");
release(4, -12);
begin(5);
move(5, 90, 2);
release(5, 90);
assert.equal(dismissed, 0, "a second finger cancels the close gesture");
offset.setValue(0);
begin(6);
move(6, 12);
release(6, 12, 3);
assert.equal(dismissed, 0, "a tiny accidental flick doesn't close a sheet");
offset.setValue(0);
begin(7);
move(7, 24);
release(7, 24, 1);
assert.equal(dismissed, 1, "a deliberate downward flick closes");
assert.equal(
  offset.value,
  24,
  "closing keeps the finger's position for the existing exit animation",
);
drag.dismiss();
release(7, 90);
assert.equal(dismissed, 1, "gesture, handle and Back dismissals coalesce");
reopen();
begin(8);
move(8, 75);
release(8, 75);
assert.equal(dismissed, 2, "a slow long drag also closes");

reopen();
begin(9);
move(9, 20);
release(9, 20);
offset.setValue(16); // native spring is partway home when the user grabs again
const oldSpringListener = [...offset.listeners.values()][0];
begin(10);
move(10, 8);
assert.equal(
  offset.value,
  24,
  "re-grabbing immediately continues from the observed spring position",
);
oldSpringListener({ value: 80 });
move(10, 9);
assert.equal(offset.value, 25, "a queued spring update cannot move an active finger stroke");
release(10, 8);
offset.setValue(80);
begin(16);
move(16, -60);
release(16, -60);
assert.equal(offset.value, 20, "a re-grab can pull an interrupted spring back toward open");
assert.equal(dismissed, 2, "close distance uses the final position, not the old starting offset");

reopen();
begin(11);
move(11, 80);
release(11, 80);
assert.equal(dismissed, 3, "a drag releases immediately even when native value reads never reply");

reopen();
begin(12);
move(12, 80);
const oldPresentationListener = [...offset.listeners.values()][0];
reopen();
drag.panHandlers.onPanResponderGrant({}, state(12, 0)); // delayed grant from the old presentation
move(12, 100);
release(12, 100);
begin(13);
move(13, 15);
oldPresentationListener({ value: 100 });
assert.equal(offset.value, 15, "old native listeners don't overwrite a reopened sheet's new drag");
assert.equal(dismissed, 3, "old gesture callbacks cannot dismiss a reopened sheet");
props.onDismiss = () => freshDismissed++;
drag = render();
release(13, 75);
assert.equal(freshDismissed, 1, "a live gesture uses the current dismissal callback");
assert.equal(dismissed, 3);

reopen();
reducedMotion = true;
drag = render();
const springCount = springs.length;
begin(14);
move(14, 25);
release(14, 25);
assert.equal(offset.value, 0);
assert.equal(springs.length, springCount, "Reduce Motion returns immediately without a spring");
assert.ok(keyboardDismisses > 0, "dragging/tapping the handle dismisses a search keyboard");

// Panel gestures leave a scrolled list with its native responder. Once a
// stroke begins in that list, reaching its top must not turn it into a close.
let surfaceDismissed = 0;
props.onDismiss = () => surfaceDismissed++;
drag = render();
const scroll = (y: number) => drag.scrollProps.onScroll({ nativeEvent: { contentOffset: { y } } });
const touchSurface = (inScroll = true) => {
  assert.equal(
    drag.surfacePanHandlers.onStartShouldSetPanResponderCapture({}, state(20, 0)),
    false,
    "panel taps and row actions keep their responders",
  );
  if (inScroll) drag.scrollProps.onTouchStart();
};
const claimSurface = (dy = 10, dx = 0, touches = 1) =>
  drag.surfacePanHandlers.onMoveShouldSetPanResponderCapture({}, state(20, dy, 0, dx, touches));
const pullSurface = (dy = 75) => {
  assert.equal(claimSurface(), true);
  drag.surfacePanHandlers.onPanResponderGrant({}, state(20, 0));
  drag.surfacePanHandlers.onPanResponderMove({}, state(20, dy));
  assert.equal(offset.value, dy);
  drag.surfacePanHandlers.onPanResponderRelease({}, state(20, dy));
};
const nativeList = {};
drag.scrollProps.ref(nativeList);
assert.equal(drag.scrollProps.scrollEventThrottle, 16);
scroll(200);
touchSurface();
assert.equal(claimSurface(), false, "a downward swipe in a scrolled list stays a scroll");
scroll(0);
assert.equal(claimSurface(), false, "reaching the top mid-stroke cannot close the panel");
assert.equal(surfaceDismissed, 0);
assert.equal(offset.value, 0);
touchSurface();
for (const [dy, dx, touches] of [
  [-30, 0, 1],
  [3, 0, 1],
  [10, 30, 1],
  [20, 0, 2],
])
  assert.equal(claimSurface(dy, dx, touches), false);
pullSurface();
assert.equal(surfaceDismissed, 1, "a new pull from the top dismisses the panel");
drag.dismiss();
assert.equal(surfaceDismissed, 1, "surface/handle/Back dismissal still coalesces");

reopen();
scroll(200);
touchSurface(false);
pullSurface();
assert.equal(surfaceDismissed, 2, "the header/footer can pull even when the list is scrolled");

reopen();
touchSurface();
assert.equal(claimSurface(), false, "a rapid reopen preserves its existing list position");
drag.scrollProps.ref(null);
drag.scrollProps.ref({});
touchSurface();
scroll(-8);
assert.equal(claimSurface(), true, "a fresh list and iOS top overscroll allow dismissal");
drag.surfacePanHandlers.onPanResponderGrant({}, state(20, 0));
drag.surfacePanHandlers.onPanResponderMove({}, state(20, 25));
drag.surfacePanHandlers.onPanResponderRelease({}, state(20, 25));
assert.equal(surfaceDismissed, 2, "short panel pulls restore instead of dismissing");
assert.equal(offset.value, 0);

touchSurface();
scroll(20);
assert.equal(claimSurface(), false, "content that started scrolling retains its responder");
scroll(0);
touchSurface();
assert.equal(claimSurface(), true);
drag.surfacePanHandlers.onPanResponderGrant({}, state(20, 0));
drag.surfacePanHandlers.onPanResponderMove({}, state(20, 30));
drag.surfacePanHandlers.onPanResponderStart({}, state(20, 30, 0, 0, 2));
drag.surfacePanHandlers.onPanResponderRelease({}, state(20, 90));
assert.equal(surfaceDismissed, 2, "a second finger cancels a panel pull immediately");
assert.equal(offset.value, 0);

touchSurface(false);
drag.controlProps.onTouchStart();
drag.scrollProps.onTouchStart();
assert.equal(claimSurface(90), false, "a native clock wheel keeps its vertical gesture");
assert.equal(surfaceDismissed, 2);
assert.equal(offset.value, 0);

touchSurface();
reopen();
assert.equal(claimSurface(), false, "a stale touch cannot claim a reopened panel");

begin(15);
move(15, 100);
const unmountedListener = [...offset.listeners.values()][0];
hooks.unmount();
unmountedListener({ value: 80 });
release(15, 100);
drag.dismiss();
assert.equal(freshDismissed, 1, "unmounted sheets ignore every delayed gesture/reply");
assert.equal(hooks.lateWrites, 0);
assert.equal(offset.listeners.size, 0, "unmounted sheets remove their native value listener");
assert.equal(nativeReadRequests, 0, "gesture movement and release never wait for native getValue");

let handleDismissed = 0;
const handleModule = compileUI("../../components/SheetHandle", {
  "react/jsx-runtime": { jsx, jsxs: jsx },
  "react-native": { View: "View", Pressable: "Pressable", StyleSheet: { create: (s: any) => s } },
  "../lib/colors": { colors: {} },
  "../lib/i18n": { t: (key: string) => key },
  "../lib/tokens": { radius: { grabber: 2 }, TOUCH_MIN: 44 },
});
const handle = handleModule.SheetHandle({
  panHandlers: drag.panHandlers,
  onDismiss: () => handleDismissed++,
});
assert.equal(
  handle.props.onMoveShouldSetPanResponderCapture,
  drag.panHandlers.onMoveShouldSetPanResponderCapture,
);
const target = nodes(handle).find((node) => node.type === "Pressable")!;
assert.equal(flattenStyle(target.props.style).minHeight, 44);
assert.equal(target.props.accessibilityRole, "button");
assert.equal(target.props.accessibilityLabel, "common.close");
target.props.onPress();
assert.equal(handleDismissed, 1, "the handle also offers a tap/screen-reader close action");

// Custom sheet frames have their own gesture root inside the native modal.
// Run the real pan callbacks and scroll wrappers, mocking just the native bridge.
{
  const platform = { OS: "android" };
  const frame = { width: 390, height: 760 };
  const failed: number[] = [];
  let closes = 0,
    restores = 0;
  const panel = uiHooks();
  const content = uiHooks();
  // The frame and the form in it are two components, each with its own state.
  let running = content;
  const contexts = ["ScrollTop", "WindowRoom"];
  /** What the phone gives the whole app: less of it in split screen. */
  const app = { width: 390, height: 844 };
  let clock = 10_000;
  const find = (type: string) => nodes(panel.tree).find((n) => n.type === type)!.props;
  const keyboard: { heard: Record<string, (event?: any) => void>; height?: number } = { heard: {} };
  const timers = new Map<number, () => void>();
  let timer = 0;
  const page = compileUI(
    "../../components/PageSheet",
    {
      "react/jsx-runtime": { jsx, jsxs: jsx },
      react: {
        useState: (first: unknown) => running.react.useState(first),
        useRef: (first: unknown) => running.react.useRef(first),
        useEffect: (run: () => void, deps?: unknown[]) => running.react.useEffect(run, deps),
        createContext: () => ({ Provider: contexts.shift() }),
        useContext: (context: { Provider: string }) => find(context.Provider).value,
      },
      "react-native": {
        Platform: platform,
        Dimensions: { get: () => ({ width: 390, height: 873 }) },
        Keyboard: {
          dismiss: () => keyboardDismisses++,
          metrics: () => keyboard.height && { height: keyboard.height },
          addListener: (name: string, heard: () => void) => {
            keyboard.heard[name] = heard;
            return { remove: () => delete keyboard.heard[name] };
          },
        },
        View: "View",
        FlatList: "List",
        ScrollView: "Scroll",
        Pressable: "Backdrop",
        KeyboardAvoidingView: "Avoid",
        StyleSheet: { create: (style: unknown) => style },
        useWindowDimensions: () => app,
      },
      "react-native-safe-area-context": {
        SafeAreaProvider: "Safe",
        useSafeAreaInsets: () => ({ top: 24 }),
        useSafeAreaFrame: () => frame,
      },
      "react-native-gesture-handler": {
        GestureDetector: "Detector",
        GestureHandlerRootView: "Root",
        GestureStateManager: { fail: (tag: number) => failed.push(tag) },
        usePanGesture: (events: unknown) => events,
      },
      "react-native-reanimated": {
        __esModule: true,
        default: { View: "Panel" },
        useSharedValue: (value: unknown) => ({ value }),
        useAnimatedStyle: (read: unknown) => read,
        withSpring: (target: number) => {
          restores++;
          return target;
        },
      },
      "react-native-worklets": { scheduleOnRN: (run: () => void) => run() },
      "../lib/design-tokens": { SETTINGS_HEADER_HEIGHT: 52 },
      "../lib/colors": { colors: { bgDefault: "surface" } },
      "../lib/tokens": { radius: { sheet: 18 }, TOUCH_MIN: 44 },
      "../lib/use-sheet-drag": module,
      "./SheetBackdrop": { useSheetMotionPreference: () => reducedMotion },
      "./SheetHandle": { SheetHandle: "Handle" },
    },
    {
      setTimeout: (run: () => void) => (timers.set(++timer, run), timer),
      clearTimeout: (id: number) => timers.delete(id),
      Date: { now: () => clock },
    },
  );
  const open = (mode: string, fullScreen = false) => {
    const owner = page.PageSheetFrame({ mode, fullScreen, close: () => closes++ });
    const frame = owner.type === "Safe" ? owner.props.children : owner;
    running = panel;
    assert.equal(panel.render(() => frame.type(frame.props)).type, "Root");
    running = content;
    return find("Detector").gesture;
  };
  const position = () => find("Panel").style.at(-1)().transform[0].translateY;
  reducedMotion = false;
  const pan = open("dismissible");
  assert.equal(flattenStyle(panel.tree.props.style).backgroundColor, "rgba(0,0,0,0.32)");
  assert.equal(flattenStyle(find("Panel").style).marginTop, 34);
  assert.ok(pan.enabled && pan.activeOffsetY > 0 && pan.failOffsetY < 0);
  assert.equal(pan.maxPointers, 1);
  for (const wrap of [page.SheetScrollView, page.SheetFlatList]) {
    const body = content.render(() => wrap({})).props;
    body.onScroll({ nativeEvent: { contentOffset: { y: 100 } } });
    pan.onBegin({ handlerTag: 7, y: 160 });
    pan.onBegin({ handlerTag: 8, y: 65 });
    body.onScroll({ nativeEvent: { contentOffset: { y: 0 } } });
    pan.onBegin({ handlerTag: 9, y: 160 });
    assert.deepEqual(failed.splice(0), [7], "only the scrolled body yields to native scroll");
  }
  content.tree.props.onScroll({ nativeEvent: { contentOffset: { y: 80 } } });
  content.unmount();
  pan.onBegin({ handlerTag: 10, y: 160 });
  assert.equal(failed.length, 0, "detaching the list clears its scroll position");
  const before = keyboardDismisses;
  pan.onActivate();
  assert.equal(keyboardDismisses, before + 1);
  pan.onUpdate({ translationY: -12 });
  assert.equal(position(), 0);
  const pull = (gesture: any, translationY: number, velocityY = 0, canceled = false) => {
    gesture.onUpdate({ translationY });
    assert.equal(position(), translationY);
    gesture.onDeactivate({ translationY, velocityY, canceled });
  };
  pull(pan, 100, 1500, true);
  assert.equal(position(), 0);
  assert.equal(closes, 0);
  for (const [dy, speed] of [
    [19, 2000],
    [20, 649],
    [20, 650],
    [71, 0],
    [72, 0],
  ]) {
    const count: number = closes;
    const leave = module.shouldDismissSheet(dy, dy, speed / 1000);
    pull(pan, dy, speed);
    assert.equal(closes - count, Number(leave), "RNGH velocity is per second");
    assert.equal(position(), leave ? dy : 0);
  }
  const prior = closes;
  pull(open("guarded"), 100);
  assert.equal(closes, prior + 1, "ask the editor before discarding");
  assert.equal(position(), 0, "a guarded sheet returns behind its prompt");
  assert.ok(restores > 0);
  reducedMotion = true;
  const priorRestores = restores;
  pull(open("guarded"), 25);
  assert.equal(restores, priorRestores);
  assert.equal(position(), 0);
  assert.equal(open("locked").enabled, false);
  assert.ok(find("Backdrop").disabled);
  find("Handle").onDismiss();
  assert.equal(closes, prior + 1);

  for (const os of ["android", "ios"]) {
    platform.OS = os;
    const frame = page.PageSheetFrame({ mode: "dismissible", fullScreen: true });
    if (os === "ios") assert.equal(frame.type, "Safe", "measure insets inside the iOS modal");
    const gesture = open("dismissible", true);
    assert.equal(flattenStyle(panel.tree.props.style).backgroundColor, "surface");
    const panelStyle = flattenStyle(find("Panel").style);
    assert.equal(panelStyle.marginTop, undefined, "the opaque editor fills the native window");
    assert.equal(panelStyle.borderTopLeftRadius, undefined);
    assert.ok(!nodes(panel.tree).some((n) => n.type === "Backdrop" || n.type === "Handle"));
    find("ScrollTop").value.value = false;
    gesture.onBegin({ handlerTag: 20, y: 70 });
    gesture.onBegin({ handlerTag: 21, y: 90 });
    assert.deepEqual(failed.splice(0), [21], "the safe inset and header are draggable");
    const before: number = closes;
    pull(gesture, 100);
    assert.equal(closes, before + 1, "the clean editor closes on a downward pan");
    pull(open("guarded", true), 100);
    assert.equal(closes, before + 2, "a dirty editor requests confirmation");
    assert.equal(position(), 0);
    assert.equal(open("locked", true).enabled, false, "saving disables the pan");
  }

  // The form's end over the keyboard on Android. The numbers are the ones measured on a
  // Xiaomi: a screen of 873, 14 of them for the bar at the bottom, a keyboard of 257.
  // One kind of window shrinks for the keyboard by itself, the other stays as it is. The
  // last two are the same phone in split screen, where the window is low to begin with.
  platform.OS = "android";
  const settle = () => timers.forEach((run, id) => (timers.delete(id), run()));
  for (const fullScreen of [false, true])
    for (const [tall, short] of [
      [859, 602],
      [873, 873],
      [420, 163],
      [420, 420],
    ]) {
      app.height = tall < 844 ? tall : 844;
      open("dismissible", fullScreen);
      const resize = (height: number) => {
        find("Root").onLayout({ nativeEvent: { layout: { height, width: app.width } } });
        running = panel;
        panel.render();
        running = content;
      };
      const form = uiHooks();
      const asked = page.SheetKeyboardAvoidingView({ style: { flex: 1 }, behavior: "height" });
      const room = nodes(asked).find((node) => typeof node.type === "function")!;
      const raised = () => {
        running = form;
        const style = flattenStyle(form.render(() => room.type(room.props)).props.style);
        running = content;
        assert.equal(style.flex, 1, "the form follows its window instead of a fixed height");
        return style.marginBottom ?? 0;
      };
      const show = (height = 257) =>
        keyboard.heard.keyboardDidShow({ endCoordinates: { height, screenY: 565 } });
      const left = short === tall ? 257 : 0;
      resize(tall);
      clock += 5000;
      assert.equal(raised(), 0);
      // The third opening was the one that failed: the keyboard came before the window.
      for (const first of ["window", "keyboard", "keyboard", "window", "keyboard"]) {
        if (first === "window") resize(short);
        show();
        assert.equal(raised(), 0, "the window gets a moment to make room by itself");
        if (first === "keyboard") resize(short);
        settle();
        assert.equal(raised(), left, `${first} first, window ${short}`);
        if (first === "window") resize(tall);
        keyboard.heard.keyboardDidHide();
        if (first === "keyboard") resize(tall);
        assert.equal(raised(), 0, "closing the keyboard gives the room back");
      }
      // A window that is slower than that moment ends right as well.
      show();
      settle();
      resize(short);
      assert.equal(raised(), left);
      // A row of suggestions makes the keyboard taller while it is open.
      show(300);
      settle();
      resize(short === tall ? tall : short - 43);
      assert.equal(raised(), left && 300);
      // Leaving before the moment is over changes nothing afterwards.
      show();
      form.unmount();
      settle();
      assert.equal(form.lateWrites, 0);
      assert.deepEqual(Object.keys(keyboard.heard), []);
      // A form that opens while the keyboard is up already.
      keyboard.height = 257;
      resize(short);
      const late = uiHooks();
      running = late;
      const style = flattenStyle(late.render(() => room.type(room.props)).props.style);
      running = content;
      assert.equal(style.marginBottom ?? 0, left);
      late.unmount();
      keyboard.height = undefined;

      // Somebody opens a second app beside this one while the sheet is there. Its window
      // is lower now, and that is no room for a keyboard.
      if (tall < 844) continue;
      for (const first of ["app", "window"]) {
        const half = uiHooks();
        const lift = () => {
          running = half;
          const style = flattenStyle(half.render(() => room.type(room.props)).props.style);
          running = content;
          return style.marginBottom ?? 0;
        };
        const split = (height: number) => {
          app.height = height;
          running = panel;
          panel.render();
          running = content;
        };
        resize(tall);
        clock += 5000;
        if (first === "app") split(420);
        resize(410);
        if (first === "window") split(420);
        clock += 5000;
        lift();
        show();
        if (left === 0) resize(410 - 257);
        settle();
        assert.equal(lift(), left, `split screen, the ${first} first, window ${short}`);
        keyboard.heard.keyboardDidHide();
        resize(410);
        // And back to the whole screen.
        clock += 5000;
        if (first === "app") split(844);
        resize(tall);
        if (first === "window") split(844);
        clock += 5000;
        show();
        resize(short);
        settle();
        assert.equal(lift(), left, `the whole screen again, window ${short}`);
        keyboard.heard.keyboardDidHide();
        half.unmount();
      }
    }
  app.height = 844;
  panel.unmount();

  const keyboardOffset = () =>
    nodes(page.SheetKeyboardAvoidingView({})).find((node) => node.type === "Avoid")!.props
      .keyboardVerticalOffset;
  platform.OS = "ios";
  assert.equal(page.PageSheetFrame({ mode: "dismissible" }).type, "Safe");
  assert.equal(keyboardOffset(), 84);
  frame.width = 320;
  assert.equal(keyboardOffset(), 42, "centered iPad sheet");
}

// Exercise the installed RN adapter too: the native responder names, separate
// state IDs and grant-time dy reset are absent from the callback-only fixture.
const interactionPath = join(
  dirname(require.resolve("react-native/package.json")),
  "Libraries/Interaction",
);
const interactionModules = new Map<string, any>();
function loadInteraction(name: string): any {
  if (interactionModules.has(name)) return interactionModules.get(name);
  const exports = {};
  const { code } = require("@babel/core").transformSync(
    readFileSync(join(interactionPath, `${name}.js`), "utf8"),
    {
      configFile: false,
      babelrc: false,
      plugins: [
        [require.resolve("flow-parser/babel-plugin"), { parseLangTypes: "flow" }],
        require.resolve("@babel/plugin-transform-flow-strip-types"),
        require.resolve("@babel/plugin-transform-modules-commonjs"),
      ],
    },
  );
  new Function("require", "exports", code)((dependency: string) => {
    assert.equal(dependency, "./TouchHistoryMath");
    return loadInteraction("TouchHistoryMath");
  }, exports);
  interactionModules.set(name, exports);
  return exports;
}
const nativePanResponder = loadInteraction("PanResponder").default;
for (const surface of ["handle", "header"] as const) {
  const nativeHooks = uiHooks();
  let nativeDismissed = 0;
  const real = compileUI("../use-sheet-drag", {
    react: nativeHooks.react,
    "../components/SheetBackdrop": { useSheetMotionPreference: () => false },
    "react-native": {
      PanResponder: nativePanResponder,
      Keyboard: { dismiss: () => {} },
      Animated: {
        Value,
        add: (left: Value, right: Value) => ({ left, right }),
        spring: () => ({ start: () => {} }),
      },
    },
  });
  const realDrag = nativeHooks.render(() => ({
    type: "Hook",
    props: real.useSheetDrag(true, new Value(0), () => nativeDismissed++),
  })).props;
  const handlers = realDrag.panHandlers;
  const responder =
    surface === "handle"
      ? handleModule.SheetHandle({ panHandlers: handlers, onDismiss: realDrag.dismiss }).props
      : handlers;
  let previousY = 0,
    previousX = 0;
  const event = (y: number, time: number, active = true, x = 0) => {
    const touch = {
      touchActive: active,
      startPageX: 0,
      startPageY: 0,
      startTimeStamp: 1,
      currentPageX: x,
      currentPageY: y,
      currentTimeStamp: time,
      previousPageX: previousX,
      previousPageY: previousY,
      previousTimeStamp: time - 16,
    };
    previousY = y;
    previousX = x;
    return {
      nativeEvent: { touches: active ? [touch] : [] },
      touchHistory: {
        touchBank: [touch],
        indexOfSingleActiveTouch: 0,
        numberActiveTouches: active ? 1 : 0,
        mostRecentTimeStamp: time,
      },
    };
  };
  if (surface === "header") {
    const touch = event(0, 1);
    assert.equal(responder.onStartShouldSetResponderCapture(touch), false);
    assert.equal(responder.onStartShouldSetResponder(touch), true);
    responder.onResponderGrant(touch);
    responder.onResponderMove(event(2, 17, true, 50));
    const end = event(2, 33, false, 50);
    responder.onResponderEnd(end);
    responder.onResponderRelease(end);
    assert.equal(
      realDrag.translateY.right.value,
      0,
      "a native horizontal title stroke stays still",
    );
    assert.equal(nativeDismissed, 0);
  }
  const start = event(0, 101);
  assert.equal(responder.onStartShouldSetResponderCapture(start), false);
  if (surface === "header") {
    assert.equal(responder.onStartShouldSetResponder(start), true);
    responder.onResponderGrant(start);
    responder.onResponderMove(event(10, 117));
  } else {
    const threshold = event(10, 117);
    assert.equal(responder.onMoveShouldSetResponderCapture(threshold), true);
    responder.onResponderGrant(threshold);
  }
  responder.onResponderMove(event(60, 133));
  assert.equal(
    realDrag.translateY.right.value,
    surface === "header" ? 60 : 50,
    `${surface}: native moves immediately after grant`,
  );
  responder.onResponderMove(event(90, 149));
  const end = event(90, 165, false);
  responder.onResponderEnd(end);
  responder.onResponderRelease(end);
  assert.equal(nativeDismissed, 1, `${surface}: native release closes without a value-read reply`);
  assert.equal(nativeReadRequests, 0);
  nativeHooks.unmount();
}
console.log(
  "PASS sheet drag direction, cancellation, flicks, re-grabs, lifetimes, page sheet scroll handoff, keyboard offsets and installed RN responder adapter",
);
