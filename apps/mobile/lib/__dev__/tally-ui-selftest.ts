// Render the real row with mocked native primitives. Pins UI behavior; this
// does NOT replace Yoga/device layout checks on iOS and Android.
//
// The tally row's look is design "A · Quiet" (refined 2026-10-11), and it was already
// regressed once by an agent, so the review-state presentation is pinned here
// in EN and RTL: rows are white whatever their state and turn bgMuted when
// opened; closed rows show only a pending amber dot. Opened rows spell out every
// state beside its colored dot in a neutral centred pill; meta lines start at the start edge with
// semibold names; review actions are the shared Button's "pill" size, with
// Accept the neutral primary at the trailing end. The pills' touch targets are
// checked through the real Button: 44pt each, and neither reaching past the
// middle of the gap between Reject and Accept, because both are final.
//
// An opened tally ends with its bar, Edit at the start and Delete at the end. What
// stands there is decided by the real lib/record-view.ts and said in the real words;
// every state on its own is checked in record-view-selftest.ts, the look of the bar in
// record-actions-selftest.ts.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { standardPrimary } from "../primary-theme";
import { NO_FACTS, recordRights, type RecordAccount, type TallyChange } from "../record-view";
import { transferCopy } from "../transfer-copy";
import { editWords, plain } from "./edit-words-fixture";
import { mockLoadingComponent } from "./ui-fixture";

type Node = { type: string; props: Record<string, any> };
const jsx = (type: string, props: Record<string, any>): Node => ({ type, props });
let slots: any[] = [],
  cursor = 0,
  rtl = false;
let capturedStyles: any;
let undoStep: "open" | "final" | "undone" | "refused" = "open";
let tallyViewport = { width: 390, height: 844, fontScale: 1, scale: 3 };
const exactTimestamp = "10 Nov 2026 · 12:15 PM";
const colors = require("../colors").colors;
const mocks: Record<string, any> = {
  "./ProtectedModal": { ProtectedModal: "Modal" },
  "./SheetBackdrop": {
    SheetBackdrop: "SheetBackdrop",
    useSheetMotionPreference: () => true,
  },
  "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
  react: {
    memo: (f: any) => f,
    useState: (initial: any) => {
      const i = cursor++;
      if (!(i in slots)) slots[i] = initial;
      return [
        slots[i],
        (value: any) => {
          slots[i] = typeof value === "function" ? value(slots[i]) : value;
        },
      ];
    },
    useRef: (value: any) => {
      const i = cursor++;
      return (slots[i] ??= { current: value });
    },
    useEffect: (run: () => void, deps: unknown[]) => {
      const i = cursor++;
      if (!slots[i] || deps.some((value, index) => !Object.is(value, slots[i][index]))) {
        slots[i] = deps;
        run();
      }
    },
  },
  "react-native": {
    useWindowDimensions: () => tallyViewport,
    Pressable: "Pressable",
    Text: "Text",
    View: "View",
    StyleSheet: {
      create: (s: any) => {
        capturedStyles = s;
        return s;
      },
      hairlineWidth: 1,
    },
    Platform: { OS: "ios", select: (s: any) => s.ios ?? s.default },
  },
  "@expo/vector-icons": { Ionicons: "Icon" },
  // Opaque on purpose: the row's contract is WHICH button it renders (size,
  // variant, icon, label, disabled); Button's own geometry is Button's.
  "./Button": { Button: "Button" },
  "./EntryStock": { EntryStock: "EntryStock" },
  "./TransferPeerDetails": { TransferPeerDetails: "TransferPeerDetails" },
  "./HawalaNote": { EditHawalaNote: "EditHawalaNote" },
  "./InitialAvatar": { InitialAvatar: "Avatar" },
  "./SelectionMark": { SelectionMark: "SelectionMark" },
  "../lib/record-view": require("../record-view"),
  // The words a person reads, in the language of the direction under test.
  "../lib/edit-text": new Proxy(
    {},
    {
      get: (_, name: string) => (...args: unknown[]) =>
        (editWords(rtl ? "fa" : "en") as any)[name](...args),
    },
  ),
  // How long Undo works belongs to the data layer.
  "../lib/deletions": { useDeletion: (deletion: unknown) => (deletion ? undoStep : null) },
  "../lib/attribution": { chipActorFor: () => null },
  "../lib/calendar": { useCalendar() {} },
  "../lib/colors": { colors },
  "../lib/currency": {
    getCurrentCurrencyCode: () => "AFN",
    getCurrencyLabel: (code: string) => code === "AUM" ? "mg gold" : code,
  },
  "../lib/direction": {
    useIsRTL: () => rtl,
    rowDir: (r: boolean) => ({ flexDirection: r ? "row-reverse" : "row" }),
    textDir: (r: boolean) => ({ textAlign: r ? "right" : "left" }),
    // lib/direction.ts's contract: tracking is cancelled for Persian script.
    trackingSafe: (r: boolean) => (r ? { letterSpacing: 0 } : null),
  },
  "../lib/fonts": {
    fonts: { sansRegular: "Regular", sansSemi: "Semi", sansBold: "Bold", monoSemi: "MonoSemi" },
    sansLineHeight: (_: number, h: number) => h,
    monoLineHeight: (_: number, h: number) => h,
  },
  "../lib/format": {
    formatAmount: String,
    formatRelative: () => "yesterday",
    formatTimestamp: (ms: number) => ms === billSaved ? "saved clock" : exactTimestamp,
    formatDate: (ms: number) => ms === businessNoon ? "bill day" : "wrong day",
  },
  "../lib/bidi": require("../bidi"),
  "../lib/money": require("../money"),
  "../lib/tokens": { radius: { sm: 8, md: 12, pill: 999 }, icon: { trailing: 16 }, TOUCH_MIN: 44 },
  "../lib/transaction-date": require("../transaction-date"),
  "../lib/transfer-fill": require("../transfer-fill"),
  "../lib/i18n": {
    getLocale: () => (rtl ? "fa" : "en"),
    t: (key: string, vars?: Record<string, string>) => {
      let value = key;
      if (key === "tab.addedBy" || key === "entry.addedBy")
        value = rtl ? "ثبت‌شده توسط {name}" : "Added by {name}";
      if (key === "entry.editedBy") value = rtl ? "ویرایش توسط {name}" : "edited by {name}";
      if (key === "entry.by.self") value = rtl ? "{name} (شما)" : "{name} (you)";
      if (key === "tab.reviewedBy") value = rtl ? "بررسی‌کننده: {name}" : "Reviewed by {name}";
      if (key === "tab.disputedReason") value = rtl ? "رد شده: {reason}" : "Rejected: {reason}";
      for (const [k, v] of Object.entries(vars ?? {})) value = value.replaceAll("{" + k + "}", v);
      return value;
    },
  },
};
function compile(source: string, overrides: Record<string, any> = {}) {
  const out = {};
  const js = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.ReactJSX,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText;
  new Function("require", "exports", js)((name: string) => {
    if (name in overrides) return overrides[name];
    const native = overrides["react-native"] ?? mocks["react-native"];
    const loading = mockLoadingComponent(name, native.ActivityIndicator);
    if (loading) return loading;
    assert.ok(name in mocks, "unexpected native dependency: " + name);
    return mocks[name];
  }, out);
  return out as any;
}
// The parts of an opened row are the real ones. Only the bar itself stays a name: its
// buttons are read from its props.
const part = (file: string, overrides?: Record<string, any>) =>
  compile(readFileSync(require.resolve(file), "utf8"), overrides);
mocks["../lib/tally-when"] = compile(readFileSync(require.resolve("../tally-when"), "utf8"), {
  "./format": mocks["../lib/format"],
  "./transaction-date": require("../transaction-date"),
});
mocks["./RecordActions"] = {
  ...part("../../components/RecordActions", {
    react: { ...mocks.react, useLayoutEffect: () => {} },
    "react-native": { ...mocks["react-native"], AccessibilityInfo: {} },
    "../lib/tokens": {
      ...mocks["../lib/tokens"],
      space: {},
      typography: {},
    },
  }),
  RecordActions: "RecordActions",
};
mocks["./TallyBar"] = part("../../components/TallyBar");
mocks["./TallyOpened"] = part("../../components/TallyOpened");
const { EntryRow } = part("../../components/EntryRow");
/** The tree with every part of our own drawn, as a person sees it. */
function drawn(node: any): any {
  if (Array.isArray(node)) return node.map(drawn);
  if (!node || typeof node !== "object") return node;
  if (typeof node.type === "function") return drawn(node.type(node.props));
  if (!node.props || !("children" in node.props)) return node;
  return { ...node, props: { ...node.props, children: drawn(node.props.children) } };
}
function nodes(n: any): Node[] {
  if (Array.isArray(n)) return n.flatMap(nodes);
  if (!n || typeof n !== "object") return [];
  return [n, ...nodes(n.props?.children)];
}
function words(n: any): string {
  if (Array.isArray(n)) return n.map(words).join("");
  return typeof n === "string" ? n : n?.props ? words(n.props.children) : "";
}
const style = (s: any): any =>
  Array.isArray(s) ? Object.assign({}, ...s.filter(Boolean).map(style)) : s;
const kids = (n: any): any[] =>
  [n?.props?.children].flat(Infinity).filter((k) => k && typeof k === "object");
const pick = (o: any, keys: string[]) => Object.fromEntries(keys.map((k) => [k, o?.[k]]));
/** The date and time, with the arrow that says the row opens. */
const timeIn = (tree: any) =>
  nodes(tree).find(
    (node) => node.type === "Text" && node.props.accessibilityLabel === exactTimestamp,
  );
const labelledTest = (tree: any, id: string) =>
  nodes(tree).find((node) => node.props.testID === id);
// Lookups go by what a node announces or where it sits, never by its type and
// never with a crashing `!`, so a wrong design fails an assertion by name.
const labelled = (tree: any, label: string) =>
  nodes(tree).filter((n) => n.props.accessibilityLabel === label);
const body = (tree: any) => nodes(tree).find((n) => n.type === "Pressable");
// The tappable body's lines: [status pill (opened tab rows only), amount row].
const lines = (tree: any) => kids(body(tree));
const pillOf = (tree: any) => kids(lines(tree)[0])[0];
const buttonShape = (n: any) => ({
  type: n?.type,
  size: n?.props.size,
  variant: n?.props.variant,
  icon: String(n?.props.icon).replace(/-(outline|sharp)$/, ""),
  label: n?.props.label,
  accessibilityLabel: n?.props.accessibilityLabel,
  disabled: n?.props.disabled,
});
// Every node's own resolved style. The body is read unpressed: its one fill is
// the press feedback.
const ownStyle = (n: any) =>
  style(
    typeof n?.props.style === "function" ? n.props.style({ pressed: false }) : n?.props.style,
  ) ?? {};
// Every fill and every border in a row, named by the node that carries it.
// The quiet design allows exactly these: the row's ground, the direction tile
// and, once opened, the white status pill with its hairline and its dot. A
// state tint one element in, or a coloured edge, is the old row tint again.
function paint(tree: any, pill?: any) {
  const names = new Map<any, string>([
    [tree, "row"],
    [labelled(tree, "person.action.iGave")[0], "tile"],
  ]);
  if (pill) names.set(pill, "pill").set(kids(pill)[0], "dot");
  for (const n of nodes(tree)) if (n.props?.testID === "status-dot") names.set(n, "status dot");
  return nodes(tree)
    .flatMap((n) =>
      Object.entries(ownStyle(n))
        .filter(([key]) => key === "backgroundColor" || /^border\w*(Width|Color)$/.test(key))
        .map(([key, value]) => `${names.get(n) ?? "unexpected " + n.type} ${key} ${value}`),
    )
    .sort();
}
// The REAL Button on the real design tokens, so a pill's touch target is
// pinned as it ships, not as the row asks for it. (The row's own tree keeps
// Button opaque, above, so its props stay readable.)
const tokens = compile(readFileSync(require.resolve("../../lib/tokens"), "utf8"), {
  "./fonts": mocks["../lib/fonts"],
});
const RealButton = compile(readFileSync(require.resolve("../../components/Button"), "utf8"), {
  "../lib/primary-theme": { usePrimary: () => standardPrimary },
  "../lib/tokens": tokens,
}).Button;
const pressableOf = (button: any) => RealButton(button?.props ?? {});
function slopOf(button: any) {
  const slop = pressableOf(button).props.hitSlop ?? 0;
  const side = (key: string) => (typeof slop === "number" ? slop : (slop[key] ?? 0));
  return { top: side("top"), bottom: side("bottom"), left: side("left"), right: side("right") };
}
// A pill's finger target: its box plus its slop, the vertical slop cut at the
// actions row's padding (iOS hit-tests a child only inside its parent).
function touchTarget(button: any, actions: any) {
  const slop = slopOf(button);
  const box = style(pressableOf(button).props.style({ pressed: false }));
  return {
    width: box.minWidth + slop.left + slop.right,
    height:
      Math.min(slop.top, actions?.paddingTop) +
      box.minHeight +
      Math.min(slop.bottom, actions?.paddingBottom),
  };
}
const inWords = () => editWords(rtl ? "fa" : "en");
/** Without the invisible marks around names and numbers. */
const say = (key: Parameters<ReturnType<typeof editWords>["editText"]>[0], values = {}) =>
  plain(inWords().editText(key, values));
const text = (tree: any) => plain(words(tree));
const REVIEW = () => [say("reject"), say("accept")];
assert.equal(colors.reviewPending, "#D29A00", "the only review dot is amber pending");
const OWNER = recordRights({ write: true, amend: true, delete: true, books: true });
/** What the data layer would answer (lib/tabs/tally-policy.ts). */
const mayChange = ({ tab }: any): TallyChange =>
  tab.status === "accepted"
    ? { edit: "ask", remove: "ask" }
    : tab.by === "me" && tab.status !== "disputed"
      ? { edit: "direct", remove: "direct" }
      : { edit: null, remove: null, reason: "written_by_other_side" };
const book: RecordAccount = {
  name: "Karim",
  owner: null,
  removed: false,
  writable: true,
  signedOut: false,
  shared: null,
};
const sharedBook: RecordAccount = { ...book, shared: { ended: null, change: mayChange } };
const base = {
  entry: {
    id: "1",
    type: "debt",
    amount_afn: 10,
    currency: "AFN",
    created_at: 1000,
    note: "Goods",
  },
  rights: OWNER,
  onAction() {},
};
/** The page gives each row its account, and a shared one its meta on the tally. */
function row({ tab, ...props }: any) {
  return {
    account: tab ? sharedBook : book,
    ...props,
    entry: tab ? { ...props.entry, tab: { tab_id: "t1", kind: "entry", ...tab } } : props.entry,
  };
}
function render(props: any) {
  cursor = 0;
  return drawn(EntryRow(row(props)));
}
// Account bills use UTC noon as a day marker. In Kabul that would read 4:30 PM.
const billSaved = new Date(2026, 10, 10, 8, 17).getTime();
const businessNoon = new Date(2026, 10, 10, 12).getTime();
const billDay = Date.UTC(2026, 10, 10, 12);
for (const recorded of [billSaved, undefined, billDay, billSaved - 86400000, 0]) {
  slots = [];
  const entry = Object.freeze({ ...base.entry, created_at: billDay, recorded_at_ms: recorded, bill_balance: 1 });
  const expected = "bill day";
  const time = nodes(render({ ...base, entry })).find((n) => n.props.accessibilityLabel === expected);
  assert.ok(time && words(time).trim() === expected, "only the day is shown and announced");
  assert.ok(!words(time).includes("saved clock"));
}
slots = [];
function opened(props: any) {
  slots = [];
  const closed = render(props);
  body(closed)?.props.onPress();
  return render(props);
}
/** The bar of an opened row: what stands at its start and at its end. */
function barOf(tree: any) {
  const bar = nodes(tree).find((node) => node.type === "RecordActions")?.props;
  // Without a button it draws nothing at all (record-actions-selftest.ts).
  return bar && (bar.start || bar.end)
    ? { start: bar.start ?? null, end: bar.end ?? null }
    : undefined;
}
const barWords = (tree: any) => {
  const bar = barOf(tree);
  return (
    bar &&
    [bar.start?.label, bar.end && "word" in bar.end ? bar.end.word : bar.end?.label].map((label) =>
      label == null ? null : plain(label),
    )
  );
};
// The figure under a tally says who owes what. Unknown is not zero.
for (const [leftMinor, words] of [
  [1_114_000, "entry.left.theyOwe"],
  [-50, "entry.left.youOwe"],
  [0, "entry.left.settled"],
  [undefined, null],
] as const) {
  slots = [];
  const shown = nodes(render({ ...base, leftMinor }))
    .map((node) => String(node.props?.children ?? ""))
    .filter((text) => text.startsWith("entry.left"));
  assert.deepEqual(shown, words ? [words] : []);
}
for (const direction of [false, true]) {
  rtl = direction;
  const accepted = {
    by: "me",
    created_by: "a",
    kind: "entry",
    status: "accepted",
    local_pending: false,
    voided: false,
    recording_mode: "review",
    removal_state: null,
    rev: 2,
    seq: 4,
  };
  // What hangs on a tally was read with the list. A closed row shows none of it, an
  // opened one all of it on the same frame, without asking for anything.
  const stock = [{ name: "Rice", qty_milli: 2000, unit: "bag" }];
  const linked = (tree: any) => nodes(tree).find((node) => node.type === "EntryStock")?.props;
  const withStock = { ...base, facts: { ...NO_FACTS, stock } };
  slots = [];
  assert.equal(linked(render(withStock)), undefined, "a closed row shows no products");
  assert.deepEqual(linked(opened(withStock)), { lines: stock, outgoing: true });
  assert.equal(linked(opened(base)), undefined);
  assert.equal(
    linked(opened({ ...withStock, tab: { ...accepted, status: "disputed" } })),
    undefined,
    "a rejected tally moved no products",
  );
  const peer = {
    personId: "p2",
    name: "Farid",
    same: false,
    minor: 1000,
    currency: "AFN",
  };
  const other = (tree: any) => nodes(tree).find((node) => node.type === "TransferPeerDetails");
  const transfer = (step: string) => ({
    ...base,
    entry: { ...base.entry, transfer_id: "pair", transfer_side: "from" },
    facts: { ...NO_FACTS, peer, undo: { step, at: 1000 } },
  });
  slots = [];
  assert.equal(other(render(transfer("undone"))), undefined, "a closed row stays quiet");
  assert.equal(other(opened(transfer("undone"))), undefined, "the note names the other customer");
  const open = opened(transfer("open"));
  assert.equal(other(open), undefined);
  assert.ok(text(open).includes(say("transferWith", { name: "Farid" })));
  const dollars = transfer("open");
  Object.assign(dollars.facts, { peer: { ...peer, currency: "USD" } });
  assert.equal(other(opened(dollars))?.props.peer.currency, "USD", "their amount is new");
  // The number in the saved note says nothing to anybody. The other customer does.
  const noted = (note: string, more: object = {}) =>
    text(render({ ...transfer("open"), ...more, entry: { ...transfer("open").entry, note } }));
  const saved = "Transfer in #364E3F4822CC";
  const word = transferCopy[rtl ? "fa" : "en"].title;
  assert.ok(noted(saved).includes(`${word} · Farid`));
  assert.ok(noted(saved + " · for rent").includes(`${word} · Farid · for rent`));
  assert.ok(!noted(saved).includes("364E"));
  const unseen = noted(saved, { facts: NO_FACTS });
  assert.ok(unseen.includes(word) && !unseen.includes("364E"), "the other side may be hidden");
  const hawala = {
    ...base,
    vaultId: "book",
    entry: { ...base.entry, hawala_id: "h1" },
    facts: { ...NO_FACTS, source: { kind: "hawala", id: "h1", number: "18" } },
  };
  const noteEditor = (tree: any) => nodes(tree).find((node) => node.type === "EditHawalaNote");
  assert.equal(noteEditor(opened(hawala))?.props.entry, "1", "its note can be changed here");
  assert.equal(noteEditor(opened({ ...hawala, rights: "write" })), undefined);
  assert.deepEqual(barWords(opened(hawala)), [say("openHawala", { number: "18" }), null]);

  // Photos: the line is there from the first frame, and only its number comes later.
  const photos = (props: any) =>
    labelledTest(opened({ ...base, onPhotos() {}, ...props }), "tally-photos");
  assert.equal(text(photos({})), say("photos"), "the number is not known yet");
  assert.equal(
    text(photos({ facts: { ...NO_FACTS, photos: 3 } })),
    `${say("photos")} (3)`,
  );
  assert.ok(photos({ tab: accepted }));
  assert.equal(photos({ tab: { ...accepted, kind: "opening" } }), undefined);
  assert.equal(photos({ refusalCode: null, tab: accepted }), undefined, "it was never sent");
  slots = [];
  assert.equal(labelledTest(render({ ...base, onPhotos() {} }), "tally-photos"), undefined);

  // A request of theirs is told on the closed row, and answered only in the opened one.
  const done: string[] = [];
  const asked = {
    ...base,
    balanceMinor: 740_000,
    onAction: (_: unknown, button: any) => done.push(button.action),
    tab: { ...accepted, removal_state: "pending", removal_request_by: "them" },
  };
  slots = [];
  const waiting = render(asked);
  assert.ok(text(waiting).includes(say("dropIn", { name: "Karim" })));
  assert.ok(labelledTest(waiting, "status-dot"), "it waits for me");
  assert.equal(barOf(waiting), undefined, "read first, then answer");
  assert.deepEqual(
    REVIEW().map((label) => labelled(waiting, label).length),
    [0, 0],
    "Accept would mean the opposite of what a hurried reader thinks",
  );
  const request = opened(asked);
  assert.deepEqual(barWords(request), [say("keep"), say("yesDelete")]);
  assert.deepEqual(REVIEW().map((label) => labelled(request, label).length), [0, 0]);
  assert.ok(
    text(request).includes(
      plain(
        inWords().recordText({
          key: "thenTheyOwe",
          values: {
            name: { text: "Karim" },
            amount: { money: { minor: 739_000, currency: "AFN" } },
          },
        }),
      ),
    ),
    "the balance after a yes stands beside the question",
  );
  barOf(request)!.end.onPress();
  assert.deepEqual(done, ["yesDelete"]);
  const selecting = render({ ...asked, selecting: true, onToggleSelection() {} });
  assert.equal(barOf(selecting), undefined);
  assert.equal(nodes(selecting).filter((node) => node.type === "Button").length, 0);
  assert.deepEqual(
    barWords(opened({ ...asked, tab: { ...asked.tab, removal_request_by: "me" } })),
    [null, say("takeBack")],
    "whoever asked can only take it back",
  );

  // A link from a notification draws the tally open.
  slots = [];
  assert.ok(barOf(render({ ...asked, openRequestKey: "notice" })), "open on the first frame");
  slots = [];
  assert.ok(barOf(render({ ...base, startOpen: true })), "so is the tally that was just saved");

  // My deletion was refused while nobody looked: told on the closed row and on the
  // opened one, until it is closed.
  const refused = {
    ...asked,
    tab: { ...accepted, status: "recorded", recording_mode: "notify" },
    facts: {
      ...NO_FACTS,
      refused: "credit_limit_exceeded",
      refusedDirect: "remove",
      refusedId: "q1",
    },
    notice: "said by the button",
  };
  slots = [];
  const told = render(refused);
  assert.equal(text(labelledTest(told, "tally-refused")), say("deleteNotSent"));
  const toldOpen = opened(refused);
  assert.equal(labelledTest(toldOpen, "tally-refused"), undefined, "said once");
  assert.equal(words(toldOpen).includes("said by the button"), false, "said once");
  assert.ok(text(toldOpen).includes(say("overLimit", { name: "Karim" })));
  assert.deepEqual(barWords(toldOpen), [say("edit"), say("delete")], "and tried again");
  const cross = labelledTest(toldOpen, "tally-close-reason")!;
  assert.equal(cross.props.accessibilityLabel, say("close"));
  const box = ownStyle(cross);
  assert.deepEqual([box.width, box.height], [44, 44]);
  assert.equal(box.paddingTop, 2, "the cross aligns with the first line");
  assert.notEqual(box.justifyContent, "center");
  assert.equal(rtl ? box.marginLeft : box.marginRight, -14, "at the card's edge");
  cross.props.onPress();
  assert.deepEqual(done, ["yesDelete", "close"]);
  assert.equal(
    labelledTest(opened({ ...refused, busyAction: "close" }), "tally-close-reason")!.props.disabled,
    true,
  );
  assert.equal(labelledTest(opened(asked), "tally-close-reason"), undefined, "only a refusal");
  assert.ok(words(opened({ ...base, notice: "the limit" })).includes("the limit"));

  // Just deleted: struck through, in its place, with Undo as long as the data allows it.
  undoStep = "open";
  slots = [];
  const left = { ...base, leftMinor: 1000 };
  body(render(left))?.props.onPress();
  const height = kids(lines(render(left)).at(-1)).length;
  const gone = render({ ...left, deleted: { deletion: { token: {} } } });
  assert.deepEqual(barWords(gone), [say("undo"), say("deletedHere")]);
  assert.equal(kids(lines(gone).at(-1)).length, height, "no line leaves, so nothing moves");
  const struck = nodes(gone).find((node) => node.type === "Text" && node.props.children === "10");
  assert.equal(ownStyle(struck).textDecorationLine, "line-through");
  assert.equal(words(gone).includes("entry.left"), false, "its figure says nothing any more");
  assert.equal(body(gone)?.props.accessibilityValue.text, say("deletedHere"));
  undoStep = "final";
  assert.deepEqual(barWords(render({ ...left, deleted: { deletion: { token: {} } } })), [
    null,
    say("deletedHere"),
  ]);
  assert.deepEqual(
    barWords(render({ ...left, deleted: { deletion: null, again: true } })),
    [say("recordAgain"), say("deletedHere")],
    "a shared one is gone for the other side too",
  );
}
// Editing a tally keeps its row mounted. Its old one-line measurement must
// neither hide newly added lines nor leave a short replacement expandable.
for (const [isRTL, short, multiline, shortAgain] of [
  [false, "Goods", "Rice\n\nOil", "Paid"],
  [true, "خرید", "برنج\n\nروغن", "پرداخت شد"],
  [true, "پېرود", "وریجې\n\nغوړي", "ورکړل شول"],
] as const) {
  rtl = isRTL;
  slots = [];
  const props = (note: string, showFullNote = false) => ({
    ...base,
    entry: { ...base.entry, note },
    showFullNote,
  });
  const noteText = (tree: any, note: string) => {
    const found = nodes(tree).find(
      (node) => node.type === "Text" && node.props.accessibilityLabel === note,
    );
    assert.ok(found, "the complete authored note remains available to screen readers");
    return found;
  };
  const layout = (callback: (event: any) => void, count: number) =>
    callback({ nativeEvent: { lines: Array.from({ length: count }, () => ({})) } });

  // An unseen copy counts the lines. It takes no room, no touch and no word, and leaves
  // when it has counted, so a row has one line of note from its first frame on.
  const counter = (tree: any) => labelledTest(tree, "note-count");
  const countOf = (tree: any, note: string) => {
    const copy = counter(tree);
    assert.ok(copy, "the lines of a new note are counted");
    assert.equal(words(copy), note);
    assert.equal(copy.props.numberOfLines, undefined);
    const box = nodes(tree).find((node) => kids(node).includes(copy))!;
    assert.equal(box.props.pointerEvents, "none");
    assert.equal(box.props.importantForAccessibility, "no-hide-descendants");
    assert.equal(style(box.props.style).position, "absolute");
    assert.equal(style(box.props.style).opacity, 0);
    return copy.props.onTextLayout;
  };

  let tree = render(props(short));
  assert.equal(noteText(tree, short).props.numberOfLines, 1);
  const oldShortLayout = countOf(tree, short);
  layout(oldShortLayout, 1);
  tree = render(props(short));
  assert.equal(noteText(tree, short).props.numberOfLines, 1);
  assert.equal(counter(tree), undefined);
  assert.equal(words(tree).includes("common.more"), false);

  tree = render(props(multiline));
  assert.equal(
    noteText(tree, multiline).props.numberOfLines,
    1,
    "a changed note has one line from the first frame too",
  );
  const oldMultilineLayout = countOf(tree, multiline);
  layout(oldMultilineLayout, 3);
  // The previous native view can finish layout after the edited text did.
  layout(oldShortLayout, 1);
  tree = render(props(multiline));
  assert.equal(
    noteText(tree, multiline).props.numberOfLines,
    1,
    "closed rows retain the one-line preview",
  );
  assert.ok(
    words(tree).includes("common.more"),
    "an old short-note callback cannot hide the new lines",
  );
  body(tree)?.props.onPress();
  tree = render(props(multiline));
  const expanded = noteText(tree, multiline);
  assert.equal(expanded.props.numberOfLines, undefined);
  assert.equal(words(expanded), multiline, "expanded notes show only the original text");
  assert.equal(words(tree).includes("common.more"), false);
  body(tree)?.props.onPress();
  tree = render(props(multiline));
  assert.equal(noteText(tree, multiline).props.numberOfLines, 1);
  assert.ok(words(tree).includes("common.more"));
  tree = render(props(multiline, true));
  assert.equal(
    noteText(tree, multiline).props.numberOfLines,
    undefined,
    "search still shows the entire note",
  );

  body(tree)?.props.onPress();
  tree = render(props(shortAgain));
  assert.equal(
    noteText(tree, shortAgain).props.numberOfLines,
    undefined,
    "an opened row shows the whole note and is not measured",
  );
  assert.equal(counter(tree), undefined);
  body(tree)?.props.onPress();
  tree = render(props(shortAgain));
  layout(countOf(tree, shortAgain), 1);
  layout(oldMultilineLayout, 3);
  tree = render(props(shortAgain));
  body(tree)?.props.onPress();
  tree = render(props(shortAgain));
  assert.equal(
    body(tree)?.props.accessibilityState.expanded,
    true,
    "editing the note keeps the row's open state",
  );
  assert.equal(noteText(tree, shortAgain).props.numberOfLines, 1);
  assert.equal(
    words(tree).includes("common.more"),
    false,
    "short replacements lose the stale more cue",
  );
  assert.equal(words(noteText(tree, shortAgain)), shortAgain);

  // The page is opened again: it knows both at once.
  slots = [];
  tree = render(props(multiline));
  assert.equal(counter(tree), undefined);
  assert.ok(words(tree).includes("common.more"), "the cue is there from the first frame");
  assert.equal(noteText(tree, multiline).props.numberOfLines, 1);
  for (const fontScale of [1.5, 2, 3]) {
    tallyViewport = { ...tallyViewport, width: 320, fontScale };
    tree = render(props(multiline));
    assert.equal(counter(tree), undefined);
    assert.equal(
      noteText(tree, multiline).props.numberOfLines,
      undefined,
      "large system type shows the complete tally note without an extra tap",
    );
    assert.equal(words(tree).includes("common.more"), false);
    assert.ok(style(noteText(tree, multiline).props.style).fontSize >= 16);
    const date = timeIn(tree);
    assert.ok(date && words(date).startsWith(exactTimestamp), "the full date and time remain visible at large font sizes");
    assert.equal(date?.props.numberOfLines, undefined, "large dates can wrap below the amount");
    const longAmountProps = props(multiline);
    const metal = render({ ...longAmountProps, entry: { ...longAmountProps.entry, currency: "AUM" } });
    assert.ok(text(metal).includes("mg gold"));
    assert.ok(!text(metal).includes("AUM"));
    tree = render({
      ...longAmountProps,
      entry: { ...longAmountProps.entry, amount_afn: 12345678.9 },
    });
    const amount = nodes(tree).find(
      (node) => node.type === "Text" && node.props.children === "12345678.9",
    );
    assert.ok(amount, "the amount remains visible at large text sizes");
    assert.equal(
      style(amount.props.style).maxWidth,
      "100%",
      "long amounts wrap inside the row instead of losing leading digits in RTL",
    );
    assert.equal(style(amount.props.style).minWidth, 0);
    assert.equal(amount.props.numberOfLines, undefined);
  }
  tallyViewport = { width: 390, height: 844, fontScale: 1, scale: 3 };
  tree = render(props(multiline));
  assert.equal(
    noteText(tree, multiline).props.numberOfLines,
    1,
    "returning to normal size shortens the note again",
  );
  tallyViewport = { ...tallyViewport, width: 320 };
  tree = render(props(multiline));
  layout(countOf(tree, multiline), 1);
  tree = render(props(multiline));
  assert.equal(words(tree).includes("common.more"), false, "another width counts for itself");
  tallyViewport = { ...tallyViewport, width: 390 };
  tree = render(props(multiline));
  assert.ok(words(tree).includes("common.more"));
  // A tally that was just saved is drawn open. Its note is whole on the first frame.
  slots = [];
  const long = `${multiline}\n${short}`;
  tree = render({ ...props(long), openRequestKey: "saved" });
  assert.equal(words(noteText(tree, long)), long);
  assert.equal(noteText(tree, long).props.numberOfLines, undefined);
  assert.equal(counter(tree), undefined);
}
// The Android release crashed in ReactStrikethroughSpan.onDraw for this
// synthetic shape: a rejected 71-character Dari note with an explicit newline.
// Native layout is covered by the emulator repro. Here we pin the real row's
// safe text props through first measurement, clamping, expansion, and search.
const rejectedMultilineNote =
  "این یادداشت آزمایشی برای بررسی نمایش ردیف ردشده و نمونه ساخته شد..\n1234";
assert.equal(rejectedMultilineNote.length, 71);
assert.equal(rejectedMultilineNote.split("\n").length, 2);
for (const platform of ["android", "ios"] as const) {
  const PlatformEntryRow = compile(
    readFileSync(require.resolve("../../components/EntryRow"), "utf8"),
    {
      "react-native": {
        ...mocks["react-native"],
        Platform: {
          OS: platform,
          select: (options: any) => options[platform] ?? options.default,
        },
      },
    },
  ).EntryRow;
  for (const status of ["disputed", "accepted"] as const) {
    rtl = true;
    slots = [];
    const props = {
      ...base,
      entry: { ...base.entry, amount_afn: 12.34, note: rejectedMultilineNote },
      tab: {
        by: "me",
        status,
        kind: "entry",
        local_pending: false,
        voided: false,
        recording_mode: "review",
      },
    };
    const renderPlatform = (showFullNote = false) => {
      cursor = 0;
      return drawn(PlatformEntryRow(row({ ...props, showFullNote })));
    };
    const noteOf = (tree: any) => {
      const note = nodes(tree).find(
        (node) => node.type === "Text" && node.props.accessibilityLabel === rejectedMultilineNote,
      );
      assert.ok(note, `${platform} ${status}: the complete note stays accessible`);
      return note;
    };
    const check = (tree: any, state: string, numberOfLines: number | undefined) => {
      const note = noteOf(tree);
      const amount = nodes(tree).find(
        (node) => node.type === "Text" && node.props.children === "12.34",
      );
      assert.ok(amount, `${platform} ${status} ${state}: the amount remains visible`);
      const rejected = status === "disputed";
      assert.equal(note.props.numberOfLines, numberOfLines, `${platform} ${status} ${state}`);
      assert.equal(
        ownStyle(note).textDecorationLine,
        rejected && platform === "ios" ? "line-through" : undefined,
        `${platform} ${status} ${state}: Android notes never create the crashing strike span`,
      );
      assert.equal(
        ownStyle(note).color,
        rejected ? colors.textMuted : colors.textDefault,
        `${platform} ${status} ${state}: rejected notes remain muted and accepted notes normal`,
      );
      assert.equal(
        ownStyle(amount).textDecorationLine,
        rejected ? "line-through" : undefined,
        `${platform} ${status} ${state}: the rejected amount keeps its exclusion cue`,
      );
      assert.equal(ownStyle(amount).color, rejected ? colors.textMuted : colors.textEmphasis);
      assert.ok(words(note).startsWith(rejectedMultilineNote), "authored newlines remain intact");
    };
    let tree = renderPlatform();
    check(tree, "first paint", 1);
    const copy = labelledTest(tree, "note-count");
    if (copy) {
      assert.equal(ownStyle(copy).textDecorationLine, undefined, "the unseen copy is never struck");
      copy.props.onTextLayout({ nativeEvent: { lines: [{}, {}, {}] } });
    } else assert.equal(status, "accepted", "only the second row knows it already");
    tree = renderPlatform();
    check(tree, "collapsed", 1);
    assert.ok(words(tree).includes("common.more"));
    body(tree)?.props.onPress();
    tree = renderPlatform();
    check(tree, "expanded", undefined);
    assert.equal(words(noteOf(tree)), rejectedMultilineNote);
    assert.equal(words(tree).includes("common.more"), false);
    if (status === "disputed")
      assert.ok(plain(words(tree)).includes(say("rejectedThem", { name: "Karim" })));
    body(tree)?.props.onPress();
    tree = renderPlatform(true);
    check(tree, "search full note", undefined);
    assert.equal(words(tree).includes("common.more"), false);
  }
}
console.log("PASS: rejected multiline notes avoid Android native strike spans in every row state");

for (const isRTL of [false, true]) {
  rtl = isRTL;
  const start = rtl ? "right" : "left";
  const selfProps = {
    ...base,
    selfAccountId: "self",
    tab: { by: "me", status: "pending", author_name: "Matee", author_account_id: "self" },
  };
  slots = [];
  const shut = render(selfProps);
  assert.equal(barOf(shut), undefined, "the buttons are in the opened row");
  assert.equal(
    body(shut)?.props.accessibilityHint,
    say("a11yOpen"),
    "and a screen reader says that they are there",
  );
  const own = opened(selfProps);
  assert.ok(words(own).includes(rtl ? "Matee (شما)" : "Matee (you)"));
  assert.deepEqual(barWords(own), [say("edit"), say("delete")], "nobody has answered yet");
  const { start: edit, end: remove } = barOf(own)!;
  assert.deepEqual([edit.icon, edit.red], ["create-outline", false]);
  assert.deepEqual([remove.icon, remove.red], ["trash-outline", true]);
  assert.match(plain(remove.accessibilityLabel), /10 AFN/, "a screen reader hears which tally");
  assert.deepEqual(
    body(own)
      ?.props.accessibilityActions.map(({ name }: any) => name)
      .slice(1),
    ["edit", "delete"],
    "and can do the same from the row itself",
  );
  assert.deepEqual(
    REVIEW().map((label) => labelled(own, label).length),
    [0, 0],
    "your own tally is never yours to review",
  );
  for (const [meta, bar] of [
    [{ status: "accepted" }, ["askCorrect", "askDelete"]],
    [{ status: "disputed" }, ["recordAgain", null]],
    [{ status: "recorded", recording_mode: "notify" }, ["edit", "delete"]],
    [{ status: "recorded", recording_mode: "notify", by: "them" }, ["recordCorrection", null]],
    [{ status: "pending", local_pending: true, seq: -1 }, ["edit", "delete"]],
  ] as const)
    assert.deepEqual(
      barWords(opened({ ...selfProps, tab: { ...selfProps.tab, ...meta } })),
      bar.map((key) => key && say(key)),
      JSON.stringify(meta),
    );
  assert.equal(
    barOf(opened({ ...selfProps, rights: "" })),
    undefined,
    "somebody who only looks has no button, and reads why",
  );
  assert.ok(
    plain(words(opened({ ...selfProps, rights: "" }))).includes(
      plain(
        inWords().recordText({ key: "whyView", values: { owner: { word: "ownerWord" } } }),
      ),
    ),
  );
  for (const meta of [
    { recording_mode_known: 0 },
    { recording_mode: "notify" },
    { recording_mode: "notify_one_way" },
    { recording_mode: "future_unknown_mode" },
  ]) {
    const notified = opened({ ...base, tab: { by: "them", status: "pending", ...meta } });
    assert.deepEqual(
      REVIEW().map((label) => labelled(notified, label).length),
      [0, 0],
      `${JSON.stringify(meta)} never asks for an answer`,
    );
    assert.deepEqual(barWords(notified), [say("recordCorrection"), null], "and has a way out");
  }
  for (const authorId of ["colleague", undefined, null]) {
    const colleague = opened({
      ...selfProps,
      tab: { ...selfProps.tab, author_account_id: authorId },
    });
    assert.equal(
      words(colleague).includes(rtl ? "(شما)" : "(you)"),
      false,
      "same party or unknown author does not mean self",
    );
  }
  const selfMember = opened({ ...base, attribution: { author: { name: "Matee", isSelf: true } } });
  assert.ok(words(selfMember).includes(rtl ? "Matee (شما)" : "Matee (you)"));

  // Every review state, from both sides, plus an unsent ("Sending…") tally.
  const cases = [
    { key: "pending", tab: { by: "them", status: "pending" }, review: true },
    { key: "pending", tab: { by: "me", status: "pending" }, review: false },
    { key: "accepted", tab: { by: "them", status: "accepted" }, review: false },
    { key: "accepted", tab: { by: "me", status: "accepted" }, review: false },
    { key: "recorded", tab: { by: "them", status: "recorded" }, review: false },
    { key: "recorded", tab: { by: "me", status: "recorded" }, review: false },
    {
      key: "rejected",
      tab: { by: "them", status: "disputed", dispute_reason: "Wrong amount" },
      review: false,
    },
    { key: "sending", tab: { by: "me", status: "pending", local_pending: true }, review: false },
    { key: "sending", tab: { by: "them", status: "pending", local_pending: true }, review: false },
  ];
  for (const c of cases) {
    const tab: any = {
      other_label: "Shop",
      author_name: "احمد",
      reviewer_name: "Ahmad",
      status_at: 2000,
      ...c.tab,
    };
    const props = { ...base, tab };
    const what = `${c.tab.by}/${c.key}${rtl ? " (RTL)" : ""}`;
    const statusKey = inWords().pillText(c.key as any);
    const pending = tab.status === "pending";
    const statusColor =
      c.key === "sending"
        ? colors.textMuted
        : c.key === "recorded"
          ? colors.textMuted
          : c.key === "accepted"
            ? colors.reviewAccepted
            : c.key === "rejected"
              ? colors.reviewRejected
              : colors.reviewPending;

    // "I gave" keeps its pay tile; a rejected tally's tile goes grey.
    const tile = c.key === "rejected" ? colors.bgSubtle : colors.payBg;
    slots = [];
    const collapsed = render(props);
    const collapsedTime = timeIn(collapsed);
    assert.ok(collapsedTime && words(collapsedTime).startsWith(exactTimestamp), `${what}: exact date and time are visible before any tap`);
    assert.equal(
      collapsedTime.props.numberOfLines,
      undefined,
      "long localized dates can wrap without losing time",
    );
    assert.equal(words(collapsed).includes("yesterday"), false);
    assert.equal(
      nodes(collapsedTime).find((node) => node.type === "Icon")?.props.name,
      "chevron-down",
      "the row shows that it opens",
    );
    assert.equal(body(collapsed)?.props.accessibilityHint, say("a11yOpen"));
    assert.deepEqual(
      paint(collapsed),
      [
        `row backgroundColor ${colors.bgDefault}`,
        `tile backgroundColor ${tile}`,
        ...(pending ? [`status dot backgroundColor ${colors.reviewPending}`] : []),
      ].sort(),
      `${what}: a collapsed tally is white with only a pending amber dot`,
    );
    // Every state stays announced, including final states without a closed-row
    // dot. Pending's dot itself stays silent to screen readers.
    const closedDot = nodes(collapsed).find((n) => n.props?.testID === "status-dot");
    assert.equal(body(collapsed)?.props.accessibilityValue?.text, statusKey);
    assert.equal(!!closedDot, pending, `${what}: final states have no dot`);
    if (pending) {
      const dotRow = nodes(collapsed).find((n) => kids(n).includes(closedDot));
      const afterDot = kids(dotRow)[kids(dotRow).indexOf(closedDot) + 1];
      assert.deepEqual(
        {
          shape: pick(style(closedDot?.props.style), ["width", "height", "borderRadius"]),
          next: afterDot === timeIn(collapsed),
          silent: closedDot?.props.accessibilityElementsHidden === true,
        },
        { shape: { width: 6, height: 6, borderRadius: 3 }, next: true, silent: true },
        `${what}: a silent 6px pending dot right before the time`,
      );
    }
    assert.equal(
      nodes(collapsed).some((n) => n.type === "Text" && n.props.children === statusKey),
      false,
      "state WORDS appear only after a tap",
    );
    const collapsedFirst = style(lines(collapsed)[0]?.props.style);
    assert.equal(
      collapsedFirst?.paddingTop ?? collapsedFirst?.paddingVertical,
      12,
      `${what}: collapsed, the amount row is the first line, at full padding`,
    );

    if (tab.status === "accepted" || tab.status === "disputed") {
      for (const reviewer_name of [null, "   "]) {
        const unnamed = opened({ ...props, tab: { ...tab, reviewer_name } });
        assert.doesNotMatch(words(unnamed), /Reviewed by|بررسی‌کننده:|export.record.unknown/);
      }
    }
    const tree = opened(props);
    assert.ok(timeIn(tree), `${what}: tapping for details keeps the exact timestamp`);
    assert.equal(
      nodes(timeIn(tree)).find((node) => node.type === "Icon")?.props.name,
      "chevron-up",
    );
    assert.equal(body(tree)?.props.accessibilityHint, "entry.hideDetails");
    const pill = pillOf(tree);
    assert.deepEqual(
      paint(tree, pill),
      [
        `row backgroundColor ${colors.bgMuted}`,
        `tile backgroundColor ${tile}`,
        `pill backgroundColor ${colors.bgDefault}`,
        `pill borderWidth 1`,
        `pill borderColor ${colors.borderDefault}`,
        `dot backgroundColor ${statusColor}`,
      ].sort(),
      `${what}: an opened tally sits on bgMuted with a neutral pill and its state dot`,
    );
    const first = lines(tree)[0];
    const firstStyle = style(first?.props.style);
    assert.deepEqual(
      {
        words: words(first),
        direction: firstStyle?.flexDirection ?? "column",
        alignItems: firstStyle?.alignItems,
        paddingTop: firstStyle?.paddingTop,
      },
      { words: statusKey, direction: "column", alignItems: "center", paddingTop: 12 },
      `${what}: the opened tally's first line is its status, centred above the amount`,
    );
    assert.equal(
      nodes(tree).find((n) => n.type === "Text")?.props.children,
      statusKey,
      `${what}: the status is the first text rendered`,
    );
    const carriers = (n: any) =>
      nodes(n).filter((x) => x.type === "Text" && x.props.children === statusKey);
    assert.deepEqual(
      carriers(tree),
      carriers(first),
      `${what}: the pill is the status's only carrier (no old status text under the note)`,
    );
    assert.equal(
      style(lines(tree)[1]?.props.style)?.paddingTop,
      10,
      `${what}: the amount line tucks in under the pill`,
    );
    const pillStyle = style(pill?.props.style);
    assert.deepEqual(
      {
        ...pick(pillStyle, [
          "flexDirection",
          "alignItems",
          "alignSelf",
          "gap",
          "paddingHorizontal",
          "borderRadius",
          "borderWidth",
          "borderColor",
          "backgroundColor",
        ]),
        height22to24: pillStyle?.minHeight >= 22 && pillStyle?.minHeight <= 24,
      },
      {
        flexDirection: rtl ? "row-reverse" : "row",
        alignItems: "center",
        alignSelf: undefined,
        gap: 6,
        paddingHorizontal: 10,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: colors.borderDefault,
        backgroundColor: colors.bgDefault,
        height22to24: true,
      },
      `${what}: a neutral white pill with a hairline border`,
    );
    const pillChildren = kids(pill);
    assert.equal(pillChildren.length, 2, `${what}: every opened status label has a dot`);
    const label = pillChildren.at(-1);
    assert.deepEqual(
      pick(style(pillChildren[0]?.props.style), [
        "width",
        "height",
        "borderRadius",
        "backgroundColor",
      ]),
      { width: 6, height: 6, borderRadius: 3, backgroundColor: statusColor },
      `${what}: the status dot matches pending/accepted/rejected/sending`,
    );
    assert.equal(pillChildren[0]?.props.accessibilityElementsHidden, true);
    const labelStyle = style(label?.props.style);
    assert.deepEqual(
      {
        type: label?.type,
        text: label?.props.children,
        numberOfLines: label?.props.numberOfLines,
        ...pick(labelStyle, ["fontSize", "fontFamily", "color", "letterSpacing"]),
      },
      {
        type: "Text",
        text: statusKey,
        numberOfLines: undefined,
        fontSize: 11,
        fontFamily: "Semi",
        color: colors.textDefault,
        // Latin keeps its 0.2 tracking; trackingSafe() zeroes it for Persian.
        letterSpacing: rtl ? 0 : 0.2,
      },
      `${what}: 11px semibold label in body ink`,
    );
    if (rtl) {
      assert.deepEqual(
        nodes(tree)
          .filter((n) => n.type === "Text" && style(n.props.style)?.letterSpacing)
          .map(words),
        [],
        `${what}: no Dari text is tracked (it severs Persian joining)`,
      );
    }

    // Meta lines keep their content, start at the start edge, and name people
    // in semibold body ink.
    const metaPattern = rtl
      ? /^(ثبت‌شده توسط|رد شده:|بررسی‌کننده:)/
      : /^(Added by|Rejected:|Reviewed by)/;
    const metas = nodes(tree).filter((n) => n.type === "Text" && metaPattern.test(words(n)));
    const reviewed = !tab.local_pending && (tab.status === "accepted" || tab.status === "disputed");
    assert.deepEqual(
      metas.map(words),
      [
        rtl ? "ثبت‌شده توسط احمد" : "Added by احمد",
        ...(tab.status === "disputed"
          ? [rtl ? "رد شده: Wrong amount" : "Rejected: Wrong amount"]
          : []),
        ...(reviewed
          ? [
              rtl
                ? `بررسی‌کننده: Ahmad · ${exactTimestamp}`
                : `Reviewed by Ahmad · ${exactTimestamp}`,
            ]
          : []),
      ],
      `${what}: author, reason and reviewer lines keep their content`,
    );
    // The sentence under them says that a rejected tally does not count.
    if (tab.status === "disputed")
      assert.ok(plain(words(tree)).includes(say("rejectedMe")), `${what}: it does not count`);
    assert.deepEqual(
      metas.map((n) => pick(style(n.props.style), ["textAlign", "fontSize", "color"])),
      metas.map(() => ({ textAlign: start, fontSize: 12, color: colors.textSubtle })),
      `${what}: every meta line is 12px textSubtle at the start edge (the trailing edge is the date's)`,
    );
    const name = nodes(metas[0]).find((n) => n.type === "Text" && n.props.children === "احمد");
    assert.deepEqual(
      pick(style(name?.props.style), ["fontFamily", "color"]),
      { fontFamily: "Semi", color: colors.textDefault },
      `${what}: names are semibold body ink, not bold`,
    );

    // Review actions: the other party's pending tally only, collapsed too.
    for (const [state, row] of [
      ["collapsed", collapsed],
      ["opened", tree],
    ] as const) {
      // `parts` = the closed row's top-level children: an actions row is a second
      // part, so a row without actions must not leave an empty padded one.
      assert.deepEqual(
        {
          actions: REVIEW().map((l) => labelled(row, l).length),
          parts: state === "opened" || kids(row).length,
        },
        {
          actions: c.review ? [1, 1] : [0, 0],
          parts: state === "opened" || (c.review ? 2 : 1),
        },
        `${what} ${state}: ${c.review ? "Accept and Reject show" : "no review actions, no actions row"}`,
      );
      if (!c.review) {
        if (state === "opened")
          assert.ok(barWords(row)?.some(Boolean) || c.key === "rejected", `${what}: a way out`);
        continue;
      }
      assert.equal(barOf(row), undefined, `${what} ${state}: the two pills are its bar`);
      assert.deepEqual(
        buttonShape(labelled(row, say("reject"))[0]),
        {
          type: "Button",
          size: "pill",
          variant: "secondary",
          icon: "close",
          label: say("reject"),
          accessibilityLabel: say("reject"),
          disabled: false,
        },
        `${what} ${state}: Reject is a white secondary pill`,
      );
      assert.deepEqual(
        buttonShape(labelled(row, say("accept"))[0]),
        {
          type: "Button",
          size: "pill",
          variant: "primary",
          icon: "checkmark",
          label: say("accept"),
          accessibilityLabel: say("accept"),
          disabled: false,
        },
        `${what} ${state}: Accept is the black primary pill, never the collect green`,
      );
      assert.deepEqual(
        nodes(row)
          .filter((n) => REVIEW().includes(n.props.accessibilityLabel))
          .map((n) => n.props.accessibilityLabel),
        REVIEW(),
        `${what} ${state}: Accept follows Reject, so it is the outermost pill`,
      );
      const [reject, accept] = REVIEW().map((l) => labelled(row, l)[0]);
      const actionsStyle = style(nodes(row).find((n) => kids(n).includes(reject))?.props.style);
      // Yoga's own rule: columnGap / rowGap override the `gap` shorthand.
      const actions = {
        ...actionsStyle,
        columnGap: actionsStyle?.columnGap ?? actionsStyle?.gap,
        rowGap: actionsStyle?.rowGap ?? actionsStyle?.gap,
      };
      assert.deepEqual(
        {
          ...pick(actions, [
            "flexDirection",
            "flexWrap",
            "justifyContent",
            "columnGap",
            "paddingHorizontal",
            "backgroundColor",
          ]),
          bottom10to12: actions.paddingBottom >= 10 && actions.paddingBottom <= 12,
        },
        {
          flexDirection: rtl ? "row-reverse" : "row",
          // Too wide for one line at large text sizes, the pills wrap rather
          // than spill past the card's clipped edge.
          flexWrap: "wrap",
          justifyContent: "flex-end",
          columnGap: 8,
          paddingHorizontal: 14,
          backgroundColor: undefined,
          bottom10to12: true,
        },
        `${what} ${state}: actions hug the trailing edge on the 14px gutter`,
      );
      // Touch geometry, through the real Button. Both decisions are final and
      // unconfirmed, so a tap nearer one pill must never land on the other:
      // neither pill's slop may reach past the middle of the gap between them
      // (or of rowGap once they wrap). Overlap is worse still, because iOS and
      // Android both hit-test the LAST sibling first and give it all to
      // Accept. And each pill must still be a 44pt target.
      const [rejectSlop, acceptSlop] = [reject, accept].map(slopOf);
      const facing = rtl
        ? [rejectSlop.left, acceptSlop.right]
        : [rejectSlop.right, acceptSlop.left];
      assert.deepEqual(
        {
          sideBySide: Math.max(...facing) <= actions.columnGap / 2,
          wrapped: Math.max(rejectSlop.bottom, acceptSlop.top) <= actions.rowGap / 2,
        },
        { sideBySide: true, wrapped: true },
        `${what} ${state}: no tap nearer Reject reaches Accept, or the reverse`,
      );
      for (const button of [reject, accept]) {
        const target = touchTarget(button, actions);
        assert.ok(
          target.width >= tokens.TOUCH_MIN && target.height >= tokens.TOUCH_MIN,
          `${what} ${state}: ${button?.props.label} keeps a 44pt target (${target.width}x${target.height})`,
        );
      }
    }
    if (tab.status === "disputed") {
      const amount = nodes(tree).find((n) => n.type === "Text" && n.props.children === "10");
      assert.equal(style(amount?.props.style)?.textDecorationLine, "line-through");
    }
  }
  slots = [];
  const viewer = render({
    ...base,
    rights: "write",
    tab: { by: "them", status: "pending" },
  });
  assert.deepEqual(
    { actions: REVIEW().map((l) => labelled(viewer, l).length), parts: kids(viewer).length },
    { actions: [0, 0], parts: 1 },
    "no review actions, and no empty actions row, without review rights",
  );
  slots = [];
  assert.equal(
    render({ ...base, tab: { by: "me", status: "pending", voided: true } }),
    null,
    "cancelled rows are absent from the everyday list",
  );
  slots = [];
  const corrected = {
    ...base,
    tab: { by: "me", status: "accepted", voided: true, replaced_by_entry_id: "2" },
    facts: { ...NO_FACTS, newer: { id: "2", minor: 90000, currency: "AFN", date: 1000 } },
  };
  const old = render(corrected);
  assert.equal(
    ownStyle(nodes(old).find((n) => n.type === "Text" && n.props.children === "10"))
      .textDecorationLine,
    "line-through",
    "the old one of a correction stays beside the new one",
  );
  assert.deepEqual(barWords(opened(corrected)), [say("showNew"), null]);
  // A solo tally has no review state: no dot while closed, and it opens onto
  // the same quiet ground with no pill above it.
  slots = [];
  assert.deepEqual(
    paint(render(base)),
    [`row backgroundColor ${colors.bgDefault}`, `tile backgroundColor ${colors.payBg}`],
    "a private tally carries no status dot",
  );
  const solo = opened(base);
  const soloFirst = style(lines(solo)[0]?.props.style);
  assert.deepEqual(
    {
      paint: paint(solo),
      status: solo.props.children[0].props.children[0] !== null,
      firstPadding: soloFirst?.paddingTop ?? soloFirst?.paddingVertical,
    },
    {
      paint: [`row backgroundColor ${colors.bgMuted}`, `tile backgroundColor ${colors.payBg}`],
      status: false,
      firstPadding: 12,
    },
    "a solo tally opens onto bgMuted with no status pill",
  );
  const member = opened({
    ...base,
    attribution: {
      author: { name: "Matee", isSelf: false },
      editor: { name: "Ahmad", isSelf: false },
    },
  });
  assert.deepEqual(
    nodes(member)
      .filter((n) => n.type === "Text" && style(n.props.style)?.fontFamily === "Semi")
      .map(words),
    ["Matee", "Ahmad"],
    "member names are semibold too",
  );
}

// Execute the shipped style declarations, not a second copied fixture.
compile(readFileSync(require.resolve("../../components/EntryActionPair"), "utf8"));
assert.equal(capturedStyles.button.flex, undefined, "no vertical flex collapse");
assert.ok(capturedStyles.button.minHeight >= 52);
assert.equal(capturedStyles.wrap.flex, 1, "equal-width buttons");
assert.ok(capturedStyles.label.lineHeight >= 20, "visible Dari line box");
const person = readFileSync(require.resolve("../../app/person/[id]"), "utf8");
compile(
  'const { StyleSheet, Platform } = require("react-native"); const { colors } = require("../lib/colors"); const { fonts } = require("../lib/fonts"); const { radius } = require("../lib/tokens"); const typography = {}; const TOUCH_MIN = 44; ' +
    person.slice(person.indexOf("const styles = StyleSheet.create(")),
);
assert.equal(capturedStyles.actions.position, "absolute");
assert.equal(capturedStyles.actions.bottom, 0);
// A second tap stays on the same money button as the saved message fades.
assert.doesNotMatch(person, /useToastOffset|toastOffset/);
assert.match(person, /<ToastHost bottom=\{actionsHeight \+ TOAST_GAP\}/);
// WhatsApp sits beside the ⋯ menu, never inside it (#11). The old check here
// compared against a menu label that no longer exists (indexOf -1), so it
// passed without testing anything.
const menuStart = person.indexOf("<OverflowMenu");
assert.ok(menuStart > 0, "the header menu exists");
assert.equal(
  person.indexOf('label: t("person.ping', menuStart),
  -1,
  "no WhatsApp item in the menu",
);
const pingAt = person.indexOf('testID="whatsapp-reminder"');
assert.ok(pingAt > 0 && pingAt < menuStart, "the WhatsApp button comes before the menu");
// Spacing lives in the row's gap, so Dari's reversed row keeps it too.
assert.equal(capturedStyles.headerActions.gap, 10);
assert.equal(capturedStyles.headerShare.marginEnd, undefined);
console.log(
  "PASS: quiet closed rows with pending amber dots, colored opened status labels, accessible final states, start-aligned meta, separate 44pt review targets in EN/FA, cancelled rows hidden, floating full-size controls",
);

// Both notification entry points use the same full-width content. Only the
// standalone route owns its back button, safe area and title.
mocks.react.useEffect = () => {};
Object.assign(mocks["react-native"], {
  ScrollView: "ScrollView",
  ActivityIndicator: "ActivityIndicator",
});
Object.assign(mocks["../lib/tokens"], { TOUCH_MIN: 44, typography: {}, icon: {} });
mocks["expo-router"] = { router: { push() {}, back() {} }, useIsFocused: () => true };
mocks["react-native-safe-area-context"] = {
  SafeAreaView: "SafeAreaView",
};
mocks["./Toast"] = { useToast: () => ({ push() {} }) };
mocks["./PublicPersonAvatar"] = { PublicPersonAvatar: "PublicPersonAvatar" };
mocks["../lib/tabs/use-inbox"] = {
  useInbox: () => ({
    page: { unread: 2, items: [], next_before: "" },
    loading: false,
    failed: false,
    signedIn: true,
    reload: async () => {},
    read: async () => {},
  }),
};
mocks["../lib/tabs/open-notification"] = { openTabNotification: async () => {} };
mocks["../lib/notification-events"] = require("../notification-events");
mocks["../lib/open-connection-notification"] = { openConnectionNotification: async () => {} };
mocks["../lib/db-tx"] = { getSessionAccountIdSync: () => "test-account" };
mocks["../lib/use-customer-reminders"] = { useCustomerReminders: () => ({ due: [], rows: [] }) };
const emptyRequests = () => ({
  rows: [],
  loading: false,
  failed: false,
  signedIn: true,
  reload: async () => {},
  decline: async () => {},
  isCurrent: () => true,
});
mocks["../lib/use-people-requests"] = { usePeopleRequests: emptyRequests };
mocks["../lib/use-vault-member-requests"] = { useVaultMemberRequests: emptyRequests };
mocks["../lib/vault-member-invite-intent"] = {
  prepareVaultMemberInviteAcceptance: async () => null,
};
mocks["../lib/use-friend-requests"] = { useFriendRequests: emptyRequests };
const { useNotificationInbox, FullNotificationInbox } = compile(
  readFileSync(require.resolve("../../components/NotificationInbox"), "utf8"),
);
for (const bottomClearance of [0, 94, 124]) {
  for (const r of [false, true]) {
    rtl = r;
    slots = [];
    cursor = 0;
    const source = useNotificationInbox();
    const root = FullNotificationInbox({ source, bottomClearance });
    const page = root.type(root.props);
    assert.equal(page.type, "ScrollView");
    assert.equal(style(page.props.style).flex, 1);
    assert.ok(style(page.props.contentContainerStyle).paddingBottom >= bottomClearance);
    assert.equal(page.props.scrollIndicatorInsets.bottom, bottomClearance);
    assert.ok(!nodes(page).some((n) => n.props.children === "inbox.title"));
  }
}
mocks["../components/NotificationInbox"] = { FullNotificationInbox: "FullInbox" };
const { default: NotificationsScreen } = compile(
  readFileSync(require.resolve("../../app/notifications"), "utf8"),
);
const screen = NotificationsScreen();
const header = nodes(screen).find((n) => n.props.accessibilityRole === "header")!;
assert.equal(style(header.props.style).textAlign, "center");
assert.equal(style(header.props.style).flex, 1);
const bar = nodes(screen).find(
  (n) => Array.isArray(n.props.children) && n.props.children.includes(header),
)!;
assert.equal(
  style(bar.props.children[0].props.style).minWidth,
  style(bar.props.children[2].props.style).width,
  "symmetric back-button and spacer",
);
slots = [];
cursor = 0;
const standalone = FullNotificationInbox();
const content = standalone.type(standalone.props);
const renderedContent = content.type(content.props);
assert.equal(
  nodes(renderedContent).filter((n) => n.type === "Text" && n.props.children === "inbox.title")
    .length,
  0,
  "page title is not duplicated in the list",
);
console.log(
  "PASS: English and Dari inbox clears the dock, standalone header stays centered with no duplicate title",
);

// The identity badge stays a fixed centered scalloped glyph, not a menu icon.
mocks["@expo/vector-icons"].MaterialIcons = "MaterialIcon";
const { SharedAccountBadge, sharedAccountBadgeOffset } = compile(
  readFileSync(require.resolve("../../components/SharedAccountBadge"), "utf8"),
);
const badge = SharedAccountBadge({ size: 20 });
assert.equal(style(badge.props.style).alignItems, "center");
assert.equal(style(badge.props.style).justifyContent, "center");
assert.equal(style(badge.props.style).flexShrink, 0);
assert.equal(nodes(badge).find((n) => n.type === "MaterialIcon")?.props.name, "verified");
for (const name of ["احمد", "Matee احمد", "۱۲۳", ""]) {
  assert.equal(
    sharedAccountBadgeOffset(name, 24, 1.5),
    0,
    "Persian and mixed script alignment stays unchanged",
  );
}
assert.ok(
  sharedAccountBadgeOffset("Matee", 15, 1) < 0,
  "Latin badge aligns with visible capitals above line-box centre",
);
assert.equal(
  sharedAccountBadgeOffset("Matee", 15, 1.5),
  sharedAccountBadgeOffset("Matee", 15, 1) * 1.5,
  "alignment follows accessibility text scale",
);
assert.match(person, /icon: "link-outline" as const/);
assert.equal(person.includes('t("tab.chip.linked"'), false);
assert.equal(person.includes("confirmVoidFor"), false, "no cancellation sheet/dialog");
for (const source of [
  person,
  readFileSync(require.resolve("../../components/PersonRow"), "utf8"),
  readFileSync(require.resolve("../../app/person/new"), "utf8"),
]) {
  assert.doesNotMatch(
    source,
    /\.(other_account_name|tab_account_name)/,
    "no parenthesized identity beside contact names",
  );
}

// TallyHighlight's native effect lifecycle, preference races and touch-through
// behavior are checked separately in tally-highlight-selftest.ts.
console.log(
  "PASS: centered badge without account suffix, self attribution, inline pending-only cancellation",
);

for (const direction of [false, true]) {
  rtl = direction;
  slots = [];
  const selected: string[] = [];
  let held = 0;
  const props = {
    ...base,
    selecting: true,
    selected: true,
    onToggleSelection: (entry: any) => selected.push(entry.id),
    onLongPress: () => held++,
    tab: { by: "them", status: "pending", author_name: "Synthetic reviewer" },
  };
  const row = render(props);
  assert.ok(words(row).includes(exactTimestamp), "selection preserves the full date and time");
  assert.equal(body(row)?.props.accessibilityRole, "checkbox");
  assert.deepEqual(body(row)?.props.accessibilityState, { checked: true, disabled: undefined });
  assert.equal(
    typeof body(row)?.props.onLongPress,
    "function",
    "selection retains native release suppression",
  );
  assert.equal(labelled(row, say("accept")).length, 0, "selection suppresses final review actions");
  assert.equal(nodes(row).find((node) => node.type === "SelectionMark")?.props.selected, true);
  body(row)?.props.onPress();
  body(row)?.props.onLongPress();
  body(row)?.props.onAccessibilityAction({ nativeEvent: { actionName: "activate" } });
  assert.ok(
    words(render(props)).includes(exactTimestamp),
    "selecting a tally never switches its timestamp to relative time",
  );
  assert.deepEqual(
    selected,
    ["1", "1", "1"],
    "tap, hold and assistive activation toggle selection",
  );
  assert.equal(body(render(props))?.props.accessibilityState.expanded, undefined);
  assert.equal(held, 0, "selection suppresses the edit gesture");
  const busy = render({ ...props, selectionDisabled: true });
  assert.equal(body(busy)?.props.disabled, true);
  body(busy)?.props.onAccessibilityAction({ nativeEvent: { actionName: "activate" } });
  assert.equal(selected.length, 3, "busy rows ignore assistive activation too");
}
console.log(
  "PASS: selected tally checkboxes replace expansion/review gestures and respect busy state in EN/FA",
);

// Both answers are final. The page sends one write at a time and says which button is at
// work; the row drops what the second tap of a double tap or a stopped scroll would do.
{
  rtl = false;
  slots = [];
  const realNow = Date.now;
  let now = 1_000_000;
  Date.now = () => now;
  try {
    const calls: string[] = [];
    let moving = false;
    const props = {
      ...base,
      tab: { by: "them", status: "pending", author_name: "احمد" },
      onAction: (_: unknown, button: any) => calls.push(button.action),
      isScrolling: () => moving,
    };
    const press = (label: string) => {
      const tree = render(props);
      const button = labelled(tree, label)[0]!;
      nodes(tree)
        .find((node) => kids(node).includes(button))!
        .props.onTouchStart();
      button.props.onPress();
    };
    press(say("accept"));
    assert.deepEqual(calls, ["accept"], "it answers from the closed row");
    body(render(props))?.props.onPress();
    now += 200;
    press(say("accept"));
    assert.deepEqual(calls, ["accept"], "the second tap of a double tap is not an answer");
    now += 200;
    press(say("reject"));
    assert.deepEqual(calls, ["accept", "reject"]);
    moving = true;
    press(say("accept"));
    assert.deepEqual(calls, ["accept", "reject"], "a tap that stops the list is not an answer");
    const busy = render({ ...props, busyAction: "accept" });
    assert.deepEqual(
      REVIEW().map((l) => {
        const button = labelled(busy, l)[0]?.props;
        return [button.disabled, button.loading];
      }),
      [
        [true, false],
        [true, true],
      ],
      "both are off while one is at work, and that one shows it",
    );
    labelled(busy, say("reject"))[0]?.props.onPress();
    body(busy)?.props.onAccessibilityAction({ nativeEvent: { actionName: "reject" } });
    assert.deepEqual(calls, ["accept", "reject"], "never a second decision");
  } finally {
    Date.now = realNow;
  }
}
console.log("PASS: review actions off while one is at work, double tap and moving list ignored");
