// Execute the real provider/host lifecycle with native drawing mocked. The
// search route test separately checks that its host is inside the native sheet.
import assert from "node:assert/strict";
import { compileUI, flattenStyle, jsx, nodes, settleUI, uiHooks, type UINode } from "./ui-fixture";

const providerHooks = uiHooks();
let currentHooks = providerHooks;
const contextValues = new Map<object, unknown>();
const announcements: string[] = [];
const timers = new Map<number, () => void>();
let nextTimer = 0;
let expectedDelay = 2500;
let reducedMotion = false;
let screenReader = false;
let now = 1_000_000;
class AnimatedValue {
  constructor(public value: number) {}
  setValue(value: number) {
    this.value = value;
  }
}
const springs: { value: AnimatedValue; target: number; stopped: boolean }[] = [];
const hook =
  (name: keyof typeof providerHooks.react) =>
  (...args: any[]) =>
    (currentHooks.react[name] as (...values: any[]) => any)(...args);
const react = {
  ...Object.fromEntries(Object.keys(providerHooks.react).map((name) => [name, hook(name as any)])),
  useLayoutEffect: hook("useEffect"),
  createContext: (initial: unknown) => {
    const context = { Provider: {} };
    contextValues.set(context.Provider, initial);
    return context;
  },
  useContext: (context: { Provider: object }) => contextValues.get(context.Provider),
};
const {
  ToastProvider,
  ToastHost,
  useToast,
  useToastOffset,
  TOAST_LIFT,
  queuePendingToast,
  showToast,
} = compileUI(
  "../../components/Toast",
  {
    react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "react-native": {
      AccessibilityInfo: {
        announceForAccessibility: (message: string) => announcements.push(message),
        isScreenReaderEnabled: async () => screenReader,
      },
      Animated: {
        Value: AnimatedValue,
        spring: (value: AnimatedValue, options: { toValue: number; useNativeDriver: boolean }) => {
          assert.equal(options.useNativeDriver, true);
          const spring = { value, target: options.toValue, stopped: false };
          springs.push(spring);
          return {
            start: () => {
              value.value = options.toValue;
            },
            stop: () => {
              spring.stopped = true;
            },
          };
        },
      },
      Platform: { OS: "ios", select: (options: any) => options.ios },
      StyleSheet: { create: (styles: unknown) => styles },
      Text: "Text",
      View: "View",
    },
    "react-native-gesture-handler": {},
    "react-native-safe-area-context": { useSafeAreaInsets: () => ({ bottom: 20 }) },
    "../lib/colors": { colors: {} },
    "../lib/direction": {},
    "../lib/fonts": { fonts: {}, sansLineHeight: () => 22 },
    "./SheetBackdrop": { useSheetMotionPreference: () => reducedMotion },
  },
  {
    setTimeout: (callback: () => void, delay: number) => {
      assert.equal(delay, expectedDelay, "The feedback stays for its own time");
      const id = ++nextTimer;
      timers.set(id, callback);
      return id;
    },
    clearTimeout: (id: number) => {
      timers.delete(id);
    },
    Date: { now: () => now },
  },
);

let rootViewport: UINode | null = null;
let queue: {
  toasts: {
    id: string;
    exiting: boolean;
    held?: string;
    action?: { label: string; run: () => void };
  }[];
  onDismiss: (id: string) => void;
};
const viewportBottom = (viewport: UINode) =>
  flattenStyle(viewport.type(viewport.props).props.style).bottom;
const measureViewport = (viewport: UINode, height: number) => {
  const tree = viewport.type(viewport.props);
  tree.props.onLayout({ nativeEvent: { layout: { height } } });
};
const renderProvider = () => {
  currentHooks = providerHooks;
  const tree = providerHooks.render(() => ToastProvider({ children: jsx("AppStack", {}) }));
  contextValues.set(tree.type, tree.props.value);
  const presentation = tree.props.children;
  queue = presentation.props.value;
  contextValues.set(presentation.type, queue);
  rootViewport = presentation.props.children[1];
  // Simulate the initial native layout for short messages, including the
  // viewport's spacing. A wrapped filename can subsequently change height.
  const count = rootViewport?.props.toasts.length ?? 0;
  if (rootViewport && count) measureViewport(rootViewport, 52 * count + 10 * (count - 1));
};
const makeHost = (bottom?: number) => {
  const hooks = uiHooks();
  return {
    render(nextBottom = bottom) {
      currentHooks = hooks;
      return hooks.render(() =>
        nextBottom === undefined ? ToastHost() : ToastHost({ bottom: nextBottom }),
      );
    },
    unmount: hooks.unmount,
  };
};
const messages = (viewport: UINode | null) => {
  if (!viewport) return [];
  // Execute the actual viewport, which positions the existing toast items.
  // Items' animation/gesture drawing is immaterial to queue ownership.
  const tree = viewport.type(viewport.props);
  return nodes(tree)
    .filter((node) => node.props.toast)
    .map((node) => node.props.toast.message);
};
const expire = (id: number, duringExit?: (toastId: string) => void) => {
  const previousIds = queue.toasts.map((toast) => toast.id);
  const callback = timers.get(id);
  assert.ok(callback);
  timers.delete(id);
  callback();
  renderProvider();
  assert.deepEqual(
    queue.toasts.map((toast) => toast.id),
    previousIds,
    "Expiry leaves the toast mounted until the exit animation completes",
  );
  const exiting = queue.toasts.filter((toast) => toast.exiting);
  assert.equal(exiting.length, 1, "Only the due toast begins its exit");
  const toastId = exiting[0].id;
  duringExit?.(toastId);
  // Native drawing is mocked. Complete the item's exit via the live provider.
  queue.onDismiss(toastId);
  renderProvider();
  assert.deepEqual(
    queue.toasts.map((toast) => toast.id),
    previousIds.filter((id) => id !== toastId),
    "Exit completion removes just the expired toast",
  );
};

renderProvider();
const toast = useToast();
toast.push("2 customers removed", "success");
renderProvider();
assert.deepEqual(messages(rootViewport), ["2 customers removed"]);
assert.deepEqual(announcements, ["2 customers removed"]);
assert.equal(timers.size, 1);
const originalTimer = nextTimer;
const originalToast = queue!.toasts[0];
assert.equal(originalToast.exiting, false);
assert.equal(viewportBottom(rootViewport!), 44, "Root rests at the safe inset plus 24");

const firstHost = makeHost(92);
firstHost.render();
renderProvider();
const firstViewport = firstHost.render();
assert.equal(rootViewport, null, "Root has no hidden duplicate while the sheet owns feedback");
assert.deepEqual(messages(firstViewport), ["2 customers removed"]);
assert.equal(
  firstViewport.props.toasts[0],
  originalToast,
  "The custom host uses the original queue",
);
assert.equal(viewportBottom(firstViewport), 92, "A custom bottom includes all intended clearance");
assert.equal(viewportBottom(firstHost.render(0)), 0, "A zero bottom is an explicit override");
assert.equal(
  viewportBottom(firstHost.render(74)),
  74,
  "Host position can change without remounting",
);
assert.equal(useToast(), toast, "Moving feedback preserves the stable push context");
assert.equal(timers.size, 1, "Host mounting does not restart or duplicate expiry");
assert.deepEqual(announcements, ["2 customers removed"], "Host mounting does not announce again");

// A new search can mount before an old route finishes unmounting. Only the
// newer surface should display feedback; late cleanup cannot steal its queue.
const secondHost = makeHost();
secondHost.render();
renderProvider();
assert.equal(firstHost.render(), null, "Older hosts cannot display a second copy");
assert.equal(
  viewportBottom(secondHost.render()),
  44,
  "Default sheet host uses the safe inset plus 24",
);
assert.equal(secondHost.render().props.toasts[0], originalToast, "A sheet inherits the live queue");
assert.deepEqual(messages(secondHost.render()), ["2 customers removed"]);
firstHost.unmount();
renderProvider();
assert.equal(rootViewport, null, "Older cleanup leaves the newer host active");
assert.deepEqual(messages(secondHost.render()), ["2 customers removed"]);
expire(originalTimer, (id) => {
  assert.equal(id, originalToast.id);
  const exiting = secondHost.render().props.toasts[0];
  assert.equal(exiting.exiting, true);
  const topSheet = makeHost(80);
  topSheet.render();
  renderProvider();
  assert.equal(secondHost.render(), null);
  assert.equal(
    topSheet.render().props.toasts[0],
    exiting,
    "A new sheet keeps the exit in progress",
  );
  assert.equal(viewportBottom(topSheet.render()), 80);
  topSheet.unmount();
  renderProvider();
  assert.equal(secondHost.render().props.toasts[0], exiting);
  assert.equal(timers.size, 0, "Ownership changes do not restart the timer");
  assert.deepEqual(announcements, ["2 customers removed"]);
});
assert.deepEqual(messages(secondHost.render()), [], "Original expiry also removes sheet feedback");

queuePendingToast("1 customer could not be removed", "error");
renderProvider();
const failedViewport = secondHost.render();
assert.deepEqual(messages(failedViewport), ["1 customer could not be removed"]);
assert.equal(announcements.length, 2, "Pending feedback is drained and announced only once");
assert.equal(timers.size, 1);

// Dismiss from the actual sheet viewport and then return to the parent. The
// provider's queue is shared, so dismissed messages must not replay below it.
const failedItem = nodes(failedViewport.type(failedViewport.props)).find(
  (node) => node.props.toast,
)!;
failedItem.props.onDismiss(failedItem.props.toast.id);
renderProvider();
assert.deepEqual(messages(secondHost.render()), []);
secondHost.unmount();
renderProvider();
assert.deepEqual(messages(rootViewport), [], "A sheet-dismissed toast cannot reappear at root");
assert.equal(timers.size, 0, "Manual dismissal cancels the outstanding timer");

toast.push("Saved", "success");
renderProvider();
const thirdHost = makeHost();
thirdHost.render();
renderProvider();
assert.deepEqual(messages(thirdHost.render()), ["Saved"]);
thirdHost.unmount();
renderProvider();
assert.deepEqual(
  messages(rootViewport),
  ["Saved"],
  "A live toast returns to root after sheet closes",
);
assert.deepEqual(announcements, [
  "2 customers removed",
  "1 customer could not be removed",
  "Saved",
]);
assert.equal(timers.size, 1, "Moving back to root retains the original expiry");
expire(nextTimer);
assert.deepEqual(messages(rootViewport), []);

// A message with a button stays long enough to reach it, also across screens.
let undone = 0;
expectedDelay = 8000;
queuePendingToast("Karim removed", "success", { label: "Undo", run: () => undone++ });
renderProvider();
assert.deepEqual(messages(rootViewport), ["Karim removed"]);
assert.equal(queue!.toasts[0].action!.label, "Undo");
queue!.toasts[0].action!.run();
assert.equal(undone, 1);
expire(nextTimer);
expectedDelay = 2500;

// Different resting heights must clear the same toast without adding the
// device's safe-area inset again. The offset channel updates controls directly.
const makeOffset = (bottom?: number) => {
  const hooks = uiHooks();
  let offset: AnimatedValue;
  const render = (nextBottom = bottom) => {
    currentHooks = hooks;
    hooks.render(() => {
      offset = useToastOffset(nextBottom);
      return jsx("Dock", {});
    });
    return offset!;
  };
  return { render, unmount: hooks.unmount, offset: render() };
};
const customer = makeOffset();
const secondary = makeOffset(12);
assert.equal(springs.length, 0, "Empty feedback leaves resting controls in place");
toast.push("First feedback");
renderProvider();
const firstOffsetTimer = nextTimer;
assert.equal(customer.offset.value, -78, "Existing short iOS toast lift stays unchanged");
assert.equal(
  secondary.offset.value,
  customer.offset.value - 8,
  "The secondary control starts lower",
);
assert.equal(
  12 - secondary.offset.value,
  20 - customer.offset.value,
  "Both docks clear the same toast top",
);
const late = makeOffset(12);
assert.equal(
  late.offset.value,
  secondary.offset.value,
  "A newly mounted dock catches up immediately",
);
const previousSprings = springs.slice();
toast.push("Second feedback");
renderProvider();
assert.ok(
  previousSprings.every((spring) => spring.stopped),
  "Rapid feedback stops older springs",
);
expire(firstOffsetTimer);
assert.ok(
  secondary.offset.value < 0,
  "One expired message does not drop controls over the remaining toast",
);
assert.equal(
  secondary.render(20),
  secondary.offset,
  "Changing dock geometry retains its animated value",
);
assert.equal(
  secondary.offset.value,
  customer.offset.value,
  "Live geometry changes update the lift",
);
expire(nextTimer);
toast.push("Saved to Downloads as statement-a-long-customer-name-2026-12-16.pdf", "success");
renderProvider();
for (const height of [68, 74, 106]) {
  measureViewport(rootViewport!, height);
  const toastTop = 24 + height;
  assert.equal(20 - customer.offset.value - toastTop, 16, "PDF clears the customer actions");
  assert.equal(
    20 - secondary.offset.value - toastTop,
    16,
    "The secondary control clears a wrapped filename",
  );
}
measureViewport(rootViewport!, 250);
assert.equal(customer.offset.value, -TOAST_LIFT, "A large stack stays within the dock background");
expire(nextTimer);
assert.equal(customer.offset.value, 0);
reducedMotion = true;
secondary.render(12);
const liteSpringCount = springs.length;
toast.push("Static feedback");
renderProvider();
assert.equal(
  secondary.offset.value,
  -78 - 8,
  "Reduced motion retains the required toast clearance",
);
assert.equal(
  springs.length,
  liteSpringCount + 2,
  "Only dock subscriptions allowing system motion animate before rerender",
);
// Consumers receive the shared preference update together in the real tree.
customer.render();
late.render(12);
const fullyReducedSpringCount = springs.length;
toast.push("More static feedback");
renderProvider();
assert.equal(
  springs.length,
  fullyReducedSpringCount,
  "Reduced docks never start spring animations",
);
secondary.offset.setValue(-10);
secondary.render(12);
assert.equal(secondary.offset.value, -10, "Unrelated renders do not replay lift writes");
reducedMotion = false;
secondary.render(12);
assert.equal(
  secondary.offset.value,
  -(24 + 52 * 2 + 10 + 16 - 12),
  "Re-enabling animation catches up to the live queue",
);
expire(nextTimer);
expire(nextTimer - 1);
secondary.render(20);
assert.equal(customer.offset.value, 0);
assert.equal(secondary.offset.value, 0);
assert.equal(late.offset.value, 0);
secondary.offset.setValue(-10); // Native drawing sampled during the return spring.
secondary.render(12);
assert.equal(secondary.offset.value, 0, "Idle geometry changes cannot stop the dock partway down");
customer.unmount();
secondary.unmount();
late.unmount();
const completedSpringCount = springs.length;
toast.push("Feedback after unmount");
renderProvider();
assert.equal(
  springs.length,
  completedSpringCount,
  "Unmounted docks do not keep offset subscriptions",
);
expire(nextTimer);

async function offers() {
  // An offer that ends with the data stays exactly as long as the data allows it,
  // and not from the moment it is drawn.
  const offer = { label: "Undo", until: now + 15_000, close: "Close", run: () => undone++ };
  const end = async () => {
    const callback = timers.get(nextTimer)!;
    timers.delete(nextTimer);
    callback();
    await settleUI();
    renderProvider();
  };
  now += 400;
  expectedDelay = 14_600;
  queuePendingToast("Bill 24 deleted", "success", offer);
  renderProvider();
  await end();
  assert.equal(queue.toasts[0].exiting, true, "The offer and its message end together");
  queue.onDismiss(queue.toasts[0].id);
  renderProvider();

  // Somebody who listens needs longer: the offer ends, the message waits.
  screenReader = true;
  now = offer.until;
  expectedDelay = 0;
  queuePendingToast("Bill 25 deleted", "success", offer);
  renderProvider();
  await end();
  const [held] = queue.toasts;
  assert.deepEqual(
    [held.exiting, held.action, held.held],
    [false, undefined, "Close"],
    "Without the button that no longer works, and it can be closed",
  );
  assert.equal(announcements.filter((text) => text === "Bill 25 deleted").length, 1);
  renderProvider();
  assert.equal(timers.size, 0, "A message that waits starts no second timer");
  queue.onDismiss(held.id);
  renderProvider();
  screenReader = false;

  // What it says is no longer true: it goes, and nothing runs.
  expectedDelay = 15_000;
  const takeBack = showToast("Karim removed", "success", { ...offer, until: now + 15_000 });
  renderProvider();
  takeBack();
  renderProvider();
  assert.equal(queue.toasts[0].exiting, true);
  assert.equal(timers.size, 0, "Its timer is gone with it");
  queue.onDismiss(queue.toasts[0].id);
  renderProvider();
  takeBack();
  renderProvider();
  assert.deepEqual(queue.toasts, [], "Taking it back twice is harmless");
  assert.equal(undone, 1);
  expectedDelay = 2500;
}

void offers().then(() => {
  toast.push("Feedback before leaving");
  toast.push("Another pending message");
  renderProvider();
  assert.equal(timers.size, 2);
  providerHooks.unmount();
  assert.equal(timers.size, 0, "Provider unmount cancels every pending timer");
  console.log(
    "Toast host selftest passed: single queue, exact host placement, sheet transfer, dock lift, interrupted spring cleanup, animated exit, offers with an end and timer cleanup.",
  );
});
