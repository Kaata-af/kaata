import assert from "node:assert/strict";
import { compileUI, flattenStyle, jsx, nodes, uiHooks } from "./ui-fixture";

const hooks = uiHooks();
const measures: ((x: number, y: number, width: number, height: number) => void)[] = [];
const target = {
  measureInWindow: (done: (typeof measures)[number]) => measures.push(done),
};
const visibility: boolean[] = [];
const timers = new Map<number, () => void>();
const identities = new Set<() => void>();
const animations: { duration: number; finish?: (result: { finished: boolean }) => void }[] = [];
let nextTimer = 0;
let focused = true;
let locked = false;
let reducedMotion = false;
let account = "first";
let disabled = false;
let header = true;
let height = 800;
let opens = 0;
let viewAll = 0;
let destination: (() => boolean) | null = null;

const { useNotificationDropdown } = compileUI(
  "../../components/NotificationDropdown",
  {
    "react/jsx-runtime": { jsx, jsxs: jsx },
    react: hooks.react,
    "expo-router": { useIsFocused: () => focused },
    "react-native-safe-area-context": {
      useSafeAreaInsets: () => ({ top: 40, bottom: 32, left: 8, right: 0 }),
    },
    "react-native": {
      View: "View",
      Text: "Text",
      Pressable: "Pressable",
      StyleSheet: { create: (style: unknown) => style },
      useWindowDimensions: () => ({ height }),
      Animated: {
        View: "AnimatedView",
        Value: class {
          constructor(public value: number) {}
          setValue(value: number) {
            this.value = value;
          }
        },
        timing: (_: unknown, { duration }: { duration: number }) => {
          const animation: (typeof animations)[number] = { duration };
          animations.push(animation);
          return {
            start: (finish?: (result: { finished: boolean }) => void) => {
              animation.finish = finish;
            },
            stop: () => animation.finish?.({ finished: false }),
          };
        },
      },
    },
    "../lib/app-lock-privacy": {
      getAppLockPrivacy: () => locked,
      useAppLockPrivacy: () => locked,
    },
    "../lib/db-tx": {
      getSessionAccountIdSync: () => account,
      onAccountIdentityChanged: (listener: () => void) => {
        identities.add(listener);
        return () => identities.delete(listener);
      },
    },
    "../lib/colors": { colors: {} },
    "../lib/i18n": { t: (key: string) => key },
    "../lib/tokens": { TOUCH_MIN: 44, radius: { lg: 16 }, typography: { hint: {} } },
    "./HomeTabBar": { HomeNotificationButton: "Bell" },
    "./ProtectedModal": { ProtectedModal: "Modal" },
    "./SheetBackdrop": {
      SheetBackdrop: "Backdrop",
      useSheetMotionPreference: () => reducedMotion,
    },
  },
  {
    setTimeout: (run: () => void) => {
      timers.set(++nextTimer, run);
      return nextTimer;
    },
    clearTimeout: (id: number) => timers.delete(id),
  },
);

const onVisibilityChange = (visible: boolean) => visibility.push(visible);
const render = () =>
  hooks.render(() => {
    const dropdown = useNotificationDropdown({
      count: 3,
      disabled,
      onOpen: () => opens++,
      onSeeAll: () => viewAll++,
      onVisibilityChange,
      children: (navigate: (after: (current: () => boolean) => void) => void) =>
        jsx("Destination", {
          onPress: () =>
            navigate((current) => {
              destination = current;
            }),
        }),
    });
    dropdown.trigger.props.ref.current = header ? target : null;
    return jsx("Root", { children: [header && dropdown.trigger, dropdown.popup] });
  });
const find = (type: string) => nodes(hooks.tree).find((node) => node.type === type)!;
const panel = () =>
  nodes(hooks.tree).find((node) => node.props.testID === "notification-dropdown")!;
const footer = () => nodes(hooks.tree).find((node) => node.type === "Pressable")!;
const finishFade = () => animations.at(-1)!.finish?.({ finished: true });
const runTimers = () => {
  for (const [id, run] of [...timers]) {
    timers.delete(id);
    run();
  }
};
const openAt = (y: number) => {
  find("Bell").props.onPress();
  measures.shift()!(0, y, 44, 44);
  render();
  assert.equal(find("Bell").props.expanded, true);
};

render();
assert.equal(find("Modal").props.visible, false);
assert.equal(find("Bell").props.count, 3);
openAt(120);
assert.equal(opens, 1);
assert.equal(visibility.at(-1), true);
const nativeFlags = () => {
  const { transparent, statusBarTranslucent, navigationBarTranslucent, hardwareAccelerated } =
    find("Modal").props;
  assert.deepEqual(
    [transparent, statusBarTranslucent, navigationBarTranslucent, hardwareAccelerated],
    [true, true, true, true],
  );
};
nativeFlags();
assert.equal(animations.at(-1)!.duration, 140);
assert.equal(flattenStyle(panel().props.style).top, 170);
assert.equal(flattenStyle(panel().props.style).left, 20);
find("Backdrop").props.onDismiss();
render();
assert.equal(find("Modal").props.visible, true, "finish fade before native dismissal");
assert.equal(find("AnimatedView").props.pointerEvents, "none");
assert.equal(animations.at(-1)!.duration, 120);
finishFade();
render();
nativeFlags();
assert.equal(find("Modal").props.visible, false);
assert.equal(visibility.at(-1), false);
assert.equal(flattenStyle(panel().props.style).top, 170, "retain last native dismissal frame");

openAt(110);
find("Modal").props.onRequestClose();
render();
assert.equal(find("Modal").props.visible, true, "Android back starts the same fade");
reducedMotion = true;
render();
assert.equal(find("Modal").props.visible, false, "reduced motion finishes an in-flight dismissal");
openAt(700);
assert.equal(flattenStyle(panel().props.style).top, 576, "reserve room below the anchor");
height = 245;
render();
const { top, maxHeight } = flattenStyle(panel().props.style);
assert.ok(top >= 40 && top + maxHeight <= height - 32 - 12, "fit a short safe viewport");
height = 800;
render();
footer().props.onPress();
footer().props.onPress();
render();
assert.equal(find("Modal").props.visible, false, "reduced motion closes immediately");
assert.equal(timers.size, 1);
assert.equal(viewAll, 0);
runTimers();
assert.equal(viewAll, 1);

openAt(130);
const oldDestinationTap = find("Destination").props.onPress;
oldDestinationTap();
render();
openAt(140);
runTimers();
assert.equal(destination, null, "reopening cancels navigation from the previous presentation");
oldDestinationTap();
render();
assert.equal(
  find("Modal").props.visible,
  true,
  "a stale row tap cannot close the reopened dropdown",
);
find("Destination").props.onPress();
header = false;
render();
runTimers();
const current = destination as (() => boolean) | null;
assert.ok(current?.(), "a destination survives its popup and anchor disappearing");

account = "second";
for (const reset of identities) reset();
account = "first";
for (const reset of identities) reset();
assert.equal(current?.(), false, "returning to the original account does not revive navigation");

header = true;
render();
find("Bell").props.onPress();
const staleMeasure = measures.shift()!;
focused = false;
render();
focused = true;
render();
staleMeasure(0, 150, 44, 44);
render();
assert.equal(find("Modal").props.visible, false);

openAt(160);
footer().props.onPress();
locked = true;
render();
runTimers();
assert.equal(viewAll, 1, "app lock cancels a deferred route");
locked = false;
disabled = true;
render();
find("Bell").props.onPress();
assert.equal(measures.length, 0, "disabled headers cannot open the dropdown");
disabled = false;
render();
find("Bell").props.onPress();
hooks.unmount();
measures.shift()!(0, 170, 44, 44);
assert.equal(hooks.lateWrites, 0);
assert.equal(identities.size, 0);
console.log("PASS: notification dropdown anchors, dismisses, and routes safely.");
