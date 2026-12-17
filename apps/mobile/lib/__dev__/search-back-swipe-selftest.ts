import assert from "node:assert/strict";
import { compileUI, flattenStyle, jsx, nodes, uiHooks } from "./ui-fixture";

for (const rtl of [false, true]) {
  const hooks = uiHooks();
  const queued: (() => void)[] = [];
  let reduced = false;
  let closed = 0;
  const { SearchBackSwipe } = compileUI("../../components/SearchBackSwipe", {
    react: { ...hooks.react, useLayoutEffect: hooks.react.useEffect },
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "react-native": {
      View: "View",
      useWindowDimensions: () => ({ width: 390 }),
      StyleSheet: { create: (value: unknown) => value },
    },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "react-native-gesture-handler": {
      GestureDetector: "Detector",
      usePanGesture: (config: unknown) => config,
    },
    "react-native-reanimated": {
      __esModule: true,
      default: { View: "Motion" },
      useSharedValue: (value: unknown) => hooks.react.useRef({ value }).current,
      useAnimatedStyle: (read: () => any) => ({
        get transform() {
          return read().transform;
        },
      }),
      withTiming: (target: number) => target,
    },
    "react-native-worklets": { scheduleOnRN: (run: () => void) => queued.push(run) },
    "../lib/colors": require("../colors"),
    "./SheetBackdrop": { useSheetMotionPreference: () => reduced },
  });
  const props = {
    rtl,
    enabled: true,
    scope: "first",
    scrollGesture: {},
    onBack: () => closed++,
  };
  assert.equal(SearchBackSwipe({ ...props, active: false }).type, "View");
  const render = () =>
    hooks.render(() => {
      const wrapper = SearchBackSwipe({ ...props, active: true });
      return wrapper.type(wrapper.props);
    }).props.gesture;
  const offset = () =>
    flattenStyle(nodes(hooks.tree).find((n) => n.type === "Motion")!.props.style).transform[0]
      .translateX;
  const sign = rtl ? -1 : 1;
  const swipe = (dx: number, speed = 0, dy = 0, canceled = false, pointers = 1) => {
    const pan = render();
    assert.equal(pan.block, props.scrollGesture);
    assert.deepEqual(pan.failOffsetY, [-12, 12]);
    assert.deepEqual(pan.activeOffsetX, [-14, 14]);
    assert.ok(pan.cancelsJSResponder && pan.cancelsTouchesInView);
    const start = { absoluteX: 180, absoluteY: 275 };
    const release = {
      absoluteX: 180 + sign * dx,
      absoluteY: 275 + dy,
      velocityX: sign * speed,
      numberOfPointers: pointers,
      canceled,
    };
    pan.onBegin(start);
    pan.onActivate(release);
    pan.onUpdate(release);
    if (!reduced && dx > 0 && pointers === 1) assert.ok(sign * offset() > 0);
    else assert.ok(offset() === 0);
    pan.onDeactivate(release);
    pan.onFinalize();
    assert.ok(offset() === 0);
  };
  swipe(40);
  swipe(-130, -900);
  swipe(130, 0, 120);
  swipe(130, -700);
  swipe(130, 0, 0, true);
  swipe(130, 0, 0, false, 2);
  assert.equal(queued.length, 0, "Short, wrong-way, diagonal, reversed and canceled pans stay put");
  swipe(125);
  queued.shift()!();
  reduced = true;
  swipe(50, 800);
  queued.shift()!();
  assert.equal(closed, 2, "A deliberate drag or a fast flick closes Search");
  swipe(140);
  props.enabled = false;
  assert.equal(render().enabled, false);
  props.enabled = true;
  render();
  queued.shift()!();
  swipe(120);
  props.scope = "second";
  render();
  queued.shift()!();
  swipe(120);
  hooks.unmount();
  queued.shift()!();
  assert.equal(closed, 2, "Blur, scope changes and unmount invalidate pending swipes");
}
console.log("PASS Search swipe back in both directions, canceled pans and stale releases");
