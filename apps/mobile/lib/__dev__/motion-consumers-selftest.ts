// Exercise decorative motion consumers against the system preference. No device,
// account, recovery operation, notification or financial record is accessed.
import assert from "node:assert/strict";
import { compileUI, flattenStyle, jsx, nodes, uiHooks } from "./ui-fixture";

class Value {
  writes: number[] = [];
  constructor(public value: number) {}
  setValue(value: number) {
    this.value = value;
    this.writes.push(value);
  }
  interpolate(options: any) {
    return { value: this, options };
  }
}
class Motion {
  started = false;
  stopped = false;
  callback?: (result: { finished: boolean }) => void;
  constructor(
    public kind: string,
    public value?: Value,
    public options?: any,
    public children: Motion[] = [],
  ) {}
  start(callback?: Motion["callback"]) {
    this.started = true;
    this.callback = callback;
  }
  stop() {
    if (this.stopped) return;
    this.stopped = true;
    this.children.forEach((child) => child.stop());
    this.callback?.({ finished: false });
  }
  finish(force = false) {
    if (this.stopped && !force) return;
    this.children.forEach((child) => child.finish(force));
    if (this.value) this.value.setValue(this.options.toValue);
    this.callback?.({ finished: true });
  }
}
function nativeMotion() {
  const motions: Motion[] = [];
  const values: Value[] = [];
  const make = (kind: string, value?: Value, options?: any, children?: Motion[]) => {
    const item = new Motion(kind, value, options, children);
    motions.push(item);
    return item;
  };
  return {
    motions,
    values,
    Animated: {
      Value: class extends Value {
        constructor(value: number) {
          super(value);
          values.push(this);
        }
      },
      View: "AnimatedView",
      timing: (value: Value, options: any) => make("timing", value, options),
      spring: (value: Value, options: any) => make("spring", value, options),
      sequence: (children: Motion[]) => make("sequence", undefined, undefined, children),
      parallel: (children: Motion[]) => make("parallel", undefined, undefined, children),
      loop: (child: Motion) => make("loop", undefined, undefined, [child]),
    },
  };
}
const shared = {
  "react/jsx-runtime": { jsx, jsxs: jsx },
  "../lib/colors": { colors: {} },
  "../lib/fonts": { fonts: {}, sansLineHeight: (_size: number, height: number) => height },
  "../lib/direction": {
    useIsRTL: () => false,
    textDir: () => ({}),
    rowDir: () => ({}),
    trackingSafe: () => ({}),
  },
};

{
  const hooks = uiHooks(),
    native = nativeMotion();
  let reduced = true;
  let decorative = false;
  const { LoadingIndicator } = compileUI("../../components/LoadingIndicator", {
    ...shared,
    react: hooks.react,
    "react-native": {
      Animated: native.Animated,
      Easing: { linear: "linear" },
      StyleSheet: { create: (value: any) => value },
      View: "View",
    },
    "../lib/i18n": { t: (key: string) => key },
    "../lib/reduced-motion": { useReducedMotion: () => reduced },
  });
  const render = () => hooks.render(() => LoadingIndicator({ decorative, color: "test-color" }));
  const dots = () => nodes(hooks.tree).filter((node) => node.type === "AnimatedView");
  render();
  assert.equal(native.motions.length, 0);
  assert.equal(dots().length, 3);
  assert.ok(dots().every((dot) => dot.props.style.transform === undefined));
  assert.ok(dots().every((dot) => dot.props.style.backgroundColor === "test-color"));
  assert.equal(hooks.tree.props.accessibilityRole, "progressbar");
  assert.equal(hooks.tree.props.accessibilityLabel, "common.loading");
  reduced = false;
  decorative = true;
  render();
  const loop = native.motions.at(-1)!;
  assert.equal(loop.kind, "loop");
  assert.equal(loop.started, true);
  assert.equal(loop.children[0].options.useNativeDriver, true);
  assert.equal(loop.children[0].options.isInteraction, false);
  assert.equal(native.values.length, 1, "The dots share one animation clock");
  assert.equal(hooks.tree.props.pointerEvents, "none");
  assert.equal(hooks.tree.props.importantForAccessibility, "no-hide-descendants");
  reduced = true;
  render();
  assert.equal(loop.stopped, true);
  assert.ok(dots().every((dot) => typeof dot.props.style.opacity === "number"));
  reduced = false;
  render();
  const resumed = native.motions.at(-1)!;
  assert.notEqual(resumed, loop);
  assert.equal(resumed.started, true);
  hooks.unmount();
  assert.equal(resumed.stopped, true);
}

{
  const hooks = uiHooks();
  const native = nativeMotion();
  let reduced = false;
  const { LoadingSkeleton } = compileUI("../../components/LoadingSkeleton", {
    ...shared,
    react: hooks.react,
    "react-native": {
      Animated: native.Animated,
      Easing: { ease: "ease", inOut: (easing: string) => easing },
      StyleSheet: { create: (value: unknown) => value, hairlineWidth: 1 },
      View: "View",
    },
    "../lib/i18n": { t: (key: string) => key },
    "../lib/reduced-motion": { useReducedMotion: () => reduced },
    "../lib/tokens": { radius: {}, space: {} },
  });
  const render = () => hooks.render(() => LoadingSkeleton({ variant: "ledger" }));
  render();
  assert.equal(native.motions.filter((motion) => motion.kind === "loop").length, 1);
  assert.equal(native.motions[0].options.useNativeDriver, true);
  assert.equal(native.motions[0].options.isInteraction, false);
  assert.equal(hooks.tree.props.accessibilityRole, "progressbar");
  assert.equal(hooks.tree.props.accessibilityLabel, "common.loading");
  assert.equal(hooks.tree.props.pointerEvents, "none");
  const loop = native.motions.at(-1)!;
  assert.equal(loop.started, true);
  reduced = true;
  render();
  assert.equal(loop.stopped, true);
  assert.equal(flattenStyle(hooks.tree.props.children.props.style).opacity, 1);
  reduced = false;
  render();
  const resumed = native.motions.at(-1)!;
  assert.notEqual(resumed, loop);
  hooks.unmount();
  assert.equal(resumed.stopped, true);
}

// Validation remains visible without a shake; changing the OS preference during
// a shake settles it without replaying the error when normal motion returns.
{
  const hooks = uiHooks(),
    native = nativeMotion();
  let reduced = true;
  let rtl = false;
  const { FormField } = compileUI("../../components/FormField", {
    ...shared,
    "./CalculatorTextInput": { CalculatorTextInput: "CalculatorTextInput" },
    react: { ...hooks.react, forwardRef: (fn: any) => fn },
    "react-native": {
      ...native,
      Animated: native.Animated,
      StyleSheet: { create: (v: any) => v },
      Text: "Text",
      TextInput: "Input",
      View: "View",
    },
    "./SheetBackdrop": { useSheetMotionPreference: () => reduced },
    "../lib/design-tokens": { SETTINGS_DISABLED_OPACITY: 0.5 },
    "../lib/direction": {
      ...shared["../lib/direction"],
      useIsRTL: () => rtl,
      rowDir: (rtl: boolean) => ({ flexDirection: rtl ? "row-reverse" : "row" }),
    },
    "../lib/tokens": { space: { xs: 4, md: 12 }, TOUCH_MIN: 44 },
  });
  let error: string | null = null;
  const render = () =>
    hooks.render(() => FormField({ label: "Name", hint: "Full name", error }, null));
  const hintVisible = () => nodes(hooks.tree).some((n) => n.props.children === "Full name");
  render();
  assert.equal(hintVisible(), true);
  assert.equal(
    nodes(hooks.tree).find((n) => n.type === "Input")!.props.accessibilityHint,
    "Full name",
  );
  error = "Required";
  render();
  assert.equal(hintVisible(), false, "Show only the actionable error when validation fails");
  assert.equal(
    nodes(hooks.tree).find((n) => n.type === "Input")!.props.accessibilityHint,
    undefined,
  );
  assert.equal(native.motions.length, 0);
  assert.ok(
    nodes(hooks.tree).some(
      (n) => n.props.accessibilityLiveRegion === "polite" && n.props.children === "Required",
    ),
  );
  reduced = false;
  render();
  assert.equal(native.motions.length, 0, "Enabling motion does not shake an existing error");
  error = null;
  render();
  assert.equal(hintVisible(), true, "Guidance returns after the user edits the field");
  error = "Again";
  render();
  const shake = native.motions.at(-1)!;
  assert.equal(shake.kind, "sequence");
  reduced = true;
  render();
  assert.equal(shake.stopped, true);
  assert.equal(native.values[0].value, 0);
  const count = native.motions.length;
  reduced = false;
  render();
  assert.equal(native.motions.length, count);
  const currency = jsx("Currency", {});
  for (rtl of [false, true]) {
    hooks.render(() =>
      FormField(
        { label: "Amount", keyboardType: "decimal-pad", placeholder: "0", trailing: currency },
        null,
      ),
    );
    const [label, inputRow] = hooks.tree.props.children;
    assert.ok(nodes(label).some((node) => node.props.children?.includes?.("Amount")));
    const rowStyle = flattenStyle(inputRow.props.style);
    assert.equal(rowStyle.alignItems, "center");
    assert.equal(rowStyle.flexDirection, rtl ? "row-reverse" : "row");
    assert.ok(nodes(inputRow).includes(currency));
    const input = nodes(inputRow).find((node) => node.type === "CalculatorTextInput")!;
    assert.equal(input.props.accessibilityLabel, "Amount");
    assert.equal(input.props.placeholder, "0");
    assert.equal(flattenStyle(input.props.style).textAlignVertical, "center");
  }
  hooks.unmount();
}

// System Reduce Motion retains actual progress without repeating shimmer.
// Normal shimmer uses a native transform.
{
  const hooks = uiHooks(),
    native = nativeMotion();
  let reduced = true;
  const keyed = (type: any, props: any, key?: string) => ({ ...jsx(type, props), key });
  const { RestoreProgress } = compileUI("../../components/RestoreProgress", {
    ...shared,
    "react/jsx-runtime": { jsx: keyed, jsxs: keyed },
    react: hooks.react,
    "react-native": {
      Animated: native.Animated,
      Easing: { out: (v: any) => v, inOut: (v: any) => v, cubic: "cubic", ease: "ease" },
      StyleSheet: { create: (v: any) => v },
      Text: "Text",
      View: "View",
    },
    "./SheetBackdrop": { useSheetMotionPreference: () => reduced },
    "../lib/i18n": { t: (key: string) => key },
  });
  let fraction: number | undefined;
  const render = () =>
    hooks.render(() => RestoreProgress({ fraction, label: "Restoring", isRTL: true }));
  render();
  nodes(hooks.tree)
    .find((n) => n.props.onLayout)!
    .props.onLayout({ nativeEvent: { layout: { width: 200 } } });
  render();
  assert.equal(native.motions.length, 0);
  // One view for both bars would keep the shift of the loading one (seen on a phone).
  const bar = () => (nodes(hooks.tree).find((n) => n.props.onLayout)!.props.children as any).key;
  const loading = bar();
  assert.equal(
    native.values[1].value,
    0.5,
    "An unknown progress stage retains a static centered segment",
  );
  fraction = 0.25;
  render();
  assert.equal(native.values[0].value, 0.25);
  assert.ok(loading && bar() && bar() !== loading);
  assert.deepEqual(hooks.tree.props.accessibilityValue, { min: 0, max: 100, now: 25 });
  fraction = undefined;
  reduced = false;
  render();
  const loop = native.motions.at(-1)!;
  assert.equal(loop.kind, "loop");
  assert.equal(loop.children[0].options.useNativeDriver, true);
  reduced = true;
  render();
  assert.equal(loop.stopped, true);
  assert.equal(native.values[1].value, 0.5);
  hooks.unmount();
}

function toastFixture(initialReduced: boolean, rtl = false, width = 390) {
  const provider = uiHooks(),
    native = nativeMotion();
  let item = uiHooks();
  let active = provider;
  let reduced = initialReduced;
  let expire: () => void;
  const contexts = new Map<object, any>();
  let pan: any;
  const hook =
    (name: keyof typeof provider.react) =>
    (...args: any[]) =>
      (active.react[name] as any)(...args);
  const module = compileUI(
    "../../components/Toast",
    {
      ...shared,
      "../lib/direction": { ...shared["../lib/direction"], useIsRTL: () => rtl },
      react: {
        ...Object.fromEntries(Object.keys(provider.react).map((name) => [name, hook(name as any)])),
        useLayoutEffect: hook("useEffect"),
        createContext: (value: any) => {
          const context = { Provider: {} };
          contexts.set(context.Provider, value);
          return context;
        },
        useContext: (context: any) => contexts.get(context.Provider),
      },
      "react-native": {
        Animated: native.Animated,
        AccessibilityInfo: { announceForAccessibility() {} },
        useWindowDimensions: () => ({ width }),
        Platform: { OS: "android", select: (value: any) => value.android },
        StyleSheet: { create: (v: any) => v },
        Text: "Text",
        View: "View",
      },
      "@expo/vector-icons": { Ionicons: "Icon" },
      "react-native-safe-area-context": { useSafeAreaInsets: () => ({ bottom: 0 }) },
      "./SheetBackdrop": { useSheetMotionPreference: () => reduced },
      "react-native-gesture-handler": {
        GestureDetector: "GestureDetector",
        Gesture: {
          Pan: () => {
            const value: any = {};
            for (const name of ["activeOffsetX", "runOnJS", "onUpdate", "onEnd"])
              value[name] = (arg: any) => {
                if (name.startsWith("on")) value[name + "Handler"] = arg;
                return value;
              };
            pan = value;
            return value;
          },
        },
      },
    },
    {
      setTimeout: (callback: () => void, delay: number) => {
        assert.equal(delay, 2500);
        expire = callback;
        return 1;
      },
      clearTimeout: () => {},
    },
  );
  function renderProvider() {
    active = provider;
    const tree = provider.render(() => module.ToastProvider({ children: jsx("App", {}) }));
    contexts.set(tree.type, tree.props.value);
    contexts.set(tree.props.children.type, tree.props.children.props.value);
    return tree.props.children.props.children[1];
  }
  renderProvider();
  module.useToast().push("Saved");
  const dismissals: string[] = [];
  const render = () => {
    const viewport = renderProvider();
    const child = nodes(viewport.type(viewport.props)).find((n) => n.props.toast)!;
    active = item;
    return item.render(() =>
      child.type({
        ...child.props,
        onDismiss: (id: string) => {
          dismissals.push(id);
          child.props.onDismiss(id);
        },
      }),
    );
  };
  render();
  return {
    native,
    get item() {
      return item;
    },
    render,
    dismissals,
    moveHost: () => {
      item.unmount();
      item = uiHooks();
      render();
    },
    expire: () => {
      expire();
      render();
    },
    remaining: () => renderProvider().props.toasts.length,
    get pan() {
      return pan;
    },
    systemPreference(value: boolean) {
      reduced = value;
      render();
    },
  };
}

for (const rtl of [false, true]) {
  const width = rtl ? 1024 : 390;
  const toast = toastFixture(false, rtl, width);
  const sign = rtl ? -1 : 1;
  const style = flattenStyle(toast.item.tree.props.children.props.style);
  assert.deepEqual(style.transform, [{ translateX: toast.native.values[0] }]);
  assert.ok(style.transform[0].translateX.value * sign <= -width);
  const entrance = toast.native.motions.at(-1)!;
  assert.equal(entrance.kind, "spring");
  assert.ok(
    entrance.options.velocity * sign > 0,
    "Enter already moving toward center in LTR and RTL",
  );
  assert.equal(entrance.options.overshootClamping, true, "Stop at center without bouncing");
  assert.equal(entrance.options.isInteraction, false);
  assert.equal(entrance.options.useNativeDriver, true);
  assert.equal(entrance.options.toValue, 0);
  toast.render();
  assert.equal(toast.native.motions.length, 1, "Rerenders cannot restart a slide-in");
  entrance.finish();
  assert.equal(toast.native.values[0].value, 0);
  toast.expire();
  const exit = toast.native.motions.at(-1)!;
  assert.equal(exit.kind, "timing");
  assert.equal(exit.options.duration, 240);
  assert.ok(exit.options.toValue * sign >= width, "Timed exits clear the opposite window edge");
  assert.equal(exit.options.useNativeDriver, true);
  assert.equal(toast.remaining(), 1, "The card remains mounted until the exit finishes");
  toast.pan.onUpdateHandler({ translationX: -50 });
  toast.pan.onEndHandler({ translationX: -110, velocityX: 0 });
  assert.equal(exit.stopped, false, "A late swipe cannot interrupt a timed exit");
  exit.finish();
  assert.equal(toast.remaining(), 0);
  assert.equal(toast.dismissals.length, 1);
  toast.item.unmount();
}

const reducedExpiry = toastFixture(true);
reducedExpiry.expire();
assert.equal(reducedExpiry.native.motions.length, 0);
assert.equal(reducedExpiry.remaining(), 0);
reducedExpiry.item.unmount();

const interruptedEntrance = toastFixture(false);
const entering = interruptedEntrance.native.motions.at(-1)!;
interruptedEntrance.systemPreference(true);
assert.equal(entering.stopped, true, "Reduced motion stops an in-progress slide-in");
assert.equal(interruptedEntrance.native.values[0].value, 0);
interruptedEntrance.systemPreference(false);
assert.equal(interruptedEntrance.native.motions.length, 1, "The entrance never replays");
interruptedEntrance.item.unmount();

const movingToast = toastFixture(false);
movingToast.native.motions.at(-1)!.finish();
movingToast.moveHost();
assert.equal(movingToast.native.motions.length, 1, "Tab changes do not replay the entrance");
movingToast.expire();
const interruptedExit = movingToast.native.motions.at(-1)!;
movingToast.moveHost();
assert.equal(movingToast.item.tree, null, "Switching tabs mid-exit never redraws an expired card");
assert.equal(movingToast.remaining(), 0);
interruptedExit.finish(true);
assert.equal(movingToast.dismissals.length, 1);
movingToast.item.unmount();

const racingToast = toastFixture(false);
racingToast.native.motions.at(-1)!.finish();
racingToast.pan.onEndHandler({ translationX: -120, velocityX: 0 });
const swipe = racingToast.native.motions.at(-1)!;
assert.ok(swipe.options.toValue < 0);
racingToast.expire();
assert.equal(racingToast.native.motions.at(-1), swipe, "Expiry keeps the manual swipe direction");
swipe.finish();
assert.equal(racingToast.remaining(), 0);
racingToast.item.unmount();

const changingPreference = toastFixture(false);
changingPreference.expire();
changingPreference.systemPreference(true);
assert.equal(changingPreference.dismissals.length, 1);
assert.equal(changingPreference.remaining(), 0);
changingPreference.item.unmount();

const staticToast = toastFixture(true);
assert.equal(staticToast.native.motions.length, 0);
assert.equal(staticToast.native.values[0].value, 0);
staticToast.pan.onUpdateHandler({ translationX: 25 });
assert.equal(staticToast.native.values[0].value, 25, "Direct touch feedback remains usable");
staticToast.pan.onEndHandler({ translationX: 25, velocityX: 0 });
assert.equal(staticToast.native.values[0].value, 0);
staticToast.pan.onEndHandler({ translationX: 100, velocityX: 0 });
assert.equal(staticToast.dismissals.length, 1);
assert.equal(staticToast.native.motions.length, 0, "Reduced toast dismissal is immediate");
staticToast.item.unmount();

const changedToast = toastFixture(false);
changedToast.native.motions.at(-1)!.finish();
changedToast.pan.onEndHandler({ translationX: 100, velocityX: 0 });
const leaving = changedToast.native.motions.at(-1)!;
changedToast.systemPreference(true);
assert.equal(leaving.stopped, true);
assert.equal(
  changedToast.dismissals.length,
  1,
  "An OS preference change completes pending dismissal",
);
leaving.finish(true);
assert.equal(changedToast.dismissals.length, 1, "A stale completion cannot dismiss twice");
changedToast.item.unmount();

const unmountedToast = toastFixture(false);
unmountedToast.pan.onEndHandler({ translationX: 100, velocityX: 0 });
const pending = unmountedToast.native.motions.at(-1)!;
unmountedToast.item.unmount();
pending.finish(true);
assert.equal(unmountedToast.dismissals.length, 0, "An unmounted toast ignores queued completions");
console.log(
  "PASS system motion consumers: static validation/progress/toasts, native shimmer, live OS preference changes, direct gestures and stale/unmount cleanup",
);
