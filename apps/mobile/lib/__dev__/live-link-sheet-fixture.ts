// The live link's sheet, drawn for real with a server and a clock the test holds.
import type { LocaleCode } from "../i18n";
import { liveLinkCopy, liveLinkText, type LiveLinkKey } from "../live-link-copy";
import type { LiveLinkResult, LiveLinkState } from "../live-link-model";
import * as view from "../live-link-view";
import { compileUI, deferred, jsx, nodes, settleUI, uiHooks, type UINode } from "./ui-fixture";

const { colors } = require("../colors") as typeof import("../colors");
export const tokens: typeof import("../tokens") = compileUI("../tokens", {
  "./fonts": {
    fonts: { sansRegular: "400", sansMedium: "500", sansSemi: "600", sansBold: "700" },
    monoLineHeight: (_: number, line: number) => line,
    sansLineHeight: (_: number, line: number) => line,
  },
});

export const URL = "https://kaata.af/v3/live/" + "a".repeat(32);
export const URL2 = "https://kaata.af/v3/live/" + "b".repeat(32);

export type Call = {
  what: "read" | "create" | "renew" | "off" | "notes_on" | "notes_off";
  review: unknown;
  answer: (result: Partial<LiveLinkResult> & { ok: boolean }) => Promise<void>;
};

const target = {
  vaultId: "book",
  relationshipId: "relation",
  personId: "person",
  name: "احمد",
  phone: "+93 700 123 456" as string | null,
};

export function liveLinkSheet({
  locale = "en",
  cached = null,
  phone = target.phone,
  linksOn = true,
  billLanguage = "auto",
  whatsApp = true,
  fontScale = 1,
}: {
  locale?: LocaleCode;
  cached?: LiveLinkState | null;
  phone?: string | null;
  linksOn?: boolean;
  billLanguage?: string;
  whatsApp?: boolean;
  fontScale?: number;
} = {}) {
  const world = {
    now: 1_000_000,
    cached,
    online: true as boolean,
    calls: [] as Call[],
    opened: [] as string[],
    shared: [] as string[],
    copied: [] as string[],
    spoken: [] as string[],
    syncs: 0,
    log: [] as string[],
    timers: new Map<number, { every: boolean; run: () => void; at: number; ms: number }>(),
    active: null as null | ((state: string) => void),
    ledger: null as null | (() => void),
  };
  let timerId = 0;
  const timer = (every: boolean) => (run: () => void, ms: number) => {
    world.timers.set(++timerId, { every, run, ms, at: world.now + ms });
    return timerId;
  };
  const clear = (id: number) => void world.timers.delete(id);
  const call = (what: Call["what"], review?: unknown) => {
    const wait = deferred<LiveLinkResult>();
    world.calls.push({
      what,
      review,
      answer: async (result) => {
        const attempt =
          typeof review === "number" ? { requestId: "r1", expectedGeneration: review } : review;
        const full = {
          requestId: typeof review === "string" ? review : "r1",
          attempt: typeof attempt === "object" ? attempt : null,
          waiting: 0,
          ...(result.ok
            ? { url: null, active: false, showNotes: false, generation: 0 }
            : { reason: "unavailable", cached: null }),
          ...result,
        } as LiveLinkResult;
        if (full.ok)
          world.cached = {
            active: full.active,
            showNotes: full.showNotes,
            generation: full.generation,
          };
        wait.resolve(full);
        await settleUI();
        ui.draw();
      },
    });
    return wait.promise;
  };

  const native = {
    AccessibilityInfo: {
      announceForAccessibility: (text: string) => world.spoken.push(text),
      sendAccessibilityEvent: () => undefined,
    },
    Animated: { View: "View" },
    AppState: {
      addEventListener: (_: string, fn: (state: string) => void) => {
        world.active = fn;
        return { remove: () => (world.active = null) };
      },
    },
    Linking: {
      openURL: async (url: string) => {
        if (!whatsApp) throw new Error("no app");
        world.opened.push(url);
      },
    },
    Pressable: "Pressable",
    ScrollView: "ScrollView",
    Share: { share: async ({ message }: { message: string }) => world.shared.push(message) },
    StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
    Switch: "Switch",
    Text: "Text",
    View: "View",
    useWindowDimensions: () => ({ width: 360, height: 700, fontScale }),
  };
  const isRTL = locale !== "en";
  const hooks = uiHooks();
  const drag = {
    surfacePanHandlers: {},
    panHandlers: {},
    scrollProps: {},
    translateY: 0,
    dismiss: () => world.log.push("dismiss"),
  };
  const module = compileUI(
    "../../components/LiveLinkSheet",
    {
      react: { ...hooks.react, useLayoutEffect: hooks.react.useEffect },
      "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
      "react-native": native,
      "@expo/vector-icons": { Ionicons: "Icon" },
      "expo-clipboard": { setStringAsync: async (text: string) => world.copied.push(text) },
      "expo-network": { useNetworkState: () => ({ isConnected: world.online }) },
      "../lib/bill-link-settings": {
        getBillLinksEnabled: async () => linksOn,
        getBillPreferences: async () => ({ language: billLanguage, messages: {} }),
      },
      "../lib/colors": { colors },
      "../lib/direction": {
        bidiIsolate: (text: string) => text,
        rowDir: (rtl: boolean) => ({ flexDirection: rtl ? "row-reverse" : "row" }),
        textDir: (rtl: boolean) => ({
          textAlign: rtl ? "right" : "left",
          writingDirection: rtl ? "rtl" : "ltr",
        }),
        useIsRTL: () => isRTL,
      },
      "../lib/i18n": { getLocale: () => locale },
      "../lib/ledger-events": {
        useLedgerRefresh: (_: string, fn: () => void, on: boolean) => {
          world.ledger = on ? fn : null;
        },
      },
      "../lib/live-link": {
        cachedLiveLink: () => world.cached,
        readLiveLink: () => call("read"),
        createLiveLink: (_v: string, _r: string, review: unknown) => call("create", review),
        renewLiveLink: (_v: string, _r: string, review: unknown) => call("renew", review),
        turnOffLiveLink: (_v: string, _r: string, request: unknown) => call("off", request),
        setLiveLinkNotes: (_v: string, _r: string, on: boolean, review: unknown) =>
          call(on ? "notes_on" : "notes_off", review),
      },
      "../lib/live-link-copy": { liveLinkCopy, liveLinkText },
      "../lib/live-link-view": view,
      "../lib/sync/scheduler": {
        syncActiveVaultNow: async () => {
          world.syncs++;
        },
      },
      "../lib/tokens": tokens,
      "../lib/use-overlay-animation": {
        useOverlayAnimation: () => ({ rendered: true, opacity: 1, position: 0 }),
      },
      "../lib/use-sheet-drag": { useSheetDrag: () => drag },
      "./Button": { Button: "Button" },
      "./ProtectedModal": { ProtectedModal: "Modal" },
      "./RecordActions": { RecordActions: "RecordActions" },
      "./SheetBackdrop": { SheetBackdrop: "SheetBackdrop" },
      "./SheetHandle": { SheetHandle: "SheetHandle" },
      "./SheetSurface": { SheetSurface: "SheetSurface" },
    },
    {
      Date: { now: () => world.now },
      setTimeout: timer(false),
      setInterval: timer(true),
      clearTimeout: clear,
      clearInterval: clear,
    },
  ) as typeof import("../../components/LiveLinkSheet");

  let tree: UINode;
  const back = { current: () => false as boolean };
  const props = {
    session: { ...target, phone, start: "link" as "link" | "choose", turn: 1 },
    visible: true,
    back,
    onSendBill: () => world.log.push("bill"),
    onSignIn: () => world.log.push("sign in"),
  };
  const say = (key: LiveLinkKey, count = 0) =>
    liveLinkText(locale, key, { name: target.name, count: String(count) });

  const ui = {
    world,
    hooks,
    props,
    say,
    module,
    target: { ...target, phone },
    draw(changes: Partial<typeof props> = {}) {
      Object.assign(props, changes);
      tree = hooks.render(() => module.LiveLinkSteps(props) as unknown as UINode);
      return tree;
    },
    get tree() {
      return tree;
    },
    /** Every word on the sheet, with the words of its buttons. */
    get text() {
      return nodes(tree)
        .flatMap((node) =>
          node.type === "Text"
            ? [node.props.children].flat().filter((child) => typeof child === "string")
            : node.type === "Button"
              ? [node.props.label]
              : node.type === "RecordActions"
                ? [node.props.start?.label, node.props.end?.label].filter(Boolean)
                : [],
        )
        .join("\n");
    },
    /** A button by its word or its test name, whoever draws it. */
    find(name: string) {
      for (const node of nodes(tree)) {
        if (node.type === "Button" && node.props.label === name)
          return { ...node.props, off: !!(node.props.disabled || node.props.loading) };
        if (node.type === "RecordActions")
          for (const item of [node.props.start, node.props.end])
            if (item?.label === name) return { ...item, off: !!(item.disabled || item.busy) };
        if (
          node.type === "Pressable" &&
          (node.props.testID === name || node.props.accessibilityLabel === name)
        )
          return { ...node.props, off: !!node.props.disabled };
      }
      return null;
    },
    /** A finger, some time after the last change. Two quick ones need after = 0. */
    async press(name: string, after = 1000) {
      world.now += after;
      const item = ui.find(name);
      if (!item) throw new Error(`No button ${name} in:\n${ui.text}`);
      if (!item.off) item.onPress();
      await settleUI();
      ui.draw();
    },
    async pass(ms: number) {
      world.now += ms;
      for (const [id, one] of [...world.timers])
        if (one.at <= world.now) {
          if (one.every) one.at = world.now + one.ms;
          else world.timers.delete(id);
          one.run();
        }
      await settleUI();
      ui.draw();
    },
    /** The question to the server that is still open. */
    get call() {
      return world.calls.at(-1)!;
    },
  };
  return ui;
}

export const on = (generation = 1, more: object = {}) => ({
  ok: true,
  url: URL,
  active: true,
  showNotes: false,
  generation,
  ...more,
});
export const off = (generation = 2) => ({ ok: true, url: null, active: false, generation });
