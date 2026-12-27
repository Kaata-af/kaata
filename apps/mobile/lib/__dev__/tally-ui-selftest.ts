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
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import ts from "typescript";
import { standardPrimary } from "../primary-theme";
import { mockLoadingComponent } from "./ui-fixture";

type Node = { type: string; props: Record<string, any> };
const jsx = (type: string, props: Record<string, any>): Node => ({ type, props });
let slots: any[] = [],
  cursor = 0,
  rtl = false;
let capturedStyles: any;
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
  "./BookSourceLink": { BookSourceLink: "BookSourceLink" },
  "./HawalaNote": { EditHawalaNote: "EditHawalaNote" },
  "./InitialAvatar": { InitialAvatar: "Avatar" },
  "./SelectionMark": { SelectionMark: "SelectionMark" },
  "./CreditStatusBadge": { CreditStatusBadge: "CreditStatusBadge" },
  "../lib/attribution": { chipActorFor: () => null },
  "../lib/calendar": { useCalendar() {} },
  "../lib/colors": { colors },
  "../lib/currency": {
    getCurrentCurrencyCode: () => "AFN",
    getCurrencyLabel: (code: string) => code,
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
    formatTimestamp: () => exactTimestamp,
  },
  "../lib/bidi": require("../bidi"),
  "../lib/money": require("../money"),
  "../lib/tokens": { radius: { sm: 8, md: 12, pill: 999 } },
  "../lib/i18n": {
    t: (key: string, vars?: Record<string, string>) => {
      let value = key;
      if (key === "tab.addedBy" || key === "entry.addedBy")
        value = rtl ? "ثبت‌شده توسط {name}" : "Added by {name}";
      if (key === "entry.editedBy") value = rtl ? "ویرایش توسط {name}" : "edited by {name}";
      if (key === "entry.by.self") value = rtl ? "{name} (شما)" : "{name} (you)";
      if (key === "tab.reviewedBy") value = rtl ? "بررسی‌کننده: {name}" : "Reviewed by {name}";
      if (key === "tab.disputedReason") value = rtl ? "رد شده: {reason}" : "Rejected: {reason}";
      if (key === "tab.rejectedHint")
        value = rtl ? "در ماندهٔ حساب حساب نمی‌شود." : "Not included in the balance.";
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
const { EntryRow } = compile(readFileSync(require.resolve("../../components/EntryRow"), "utf8"));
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
const REVIEW = ["tab.reject", "tab.accept"];
assert.equal(colors.reviewPending, "#D29A00", "the only review dot is amber pending");
const base = {
  entry: { id: "1", type: "debt", amount_afn: 10, created_at: 1000, note: "Goods" },
  onAccept() {},
  onReject() {},
};
function render(props: any) {
  cursor = 0;
  return EntryRow(props);
}
function opened(props: any) {
  slots = [];
  const closed = render(props);
  body(closed)?.props.onPress();
  return render(props);
}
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
    kind: "entry",
    status: "accepted",
    local_pending: false,
    voided: false,
    recording_mode: "review",
    removal_state: null,
  };
  const bookRow = { ...base, stockVaultId: "book", selfAccountId: "self" };
  const linked = (row: any) => nodes(row).find((node) => node.type === "EntryStock")?.props;
  slots = [];
  assert.equal(linked(render(bookRow)), undefined, "collapsed rows never look up stock");
  assert.equal(linked(opened(bookRow))?.kind, "private");
  assert.equal(linked(opened({ ...bookRow, tab: accepted }))?.kind, "shared");
  assert.equal(linked(opened({ ...bookRow, tab: { ...accepted, by: "them" } })), undefined);
  assert.equal(linked(opened({ ...bookRow, tab: { ...accepted, kind: "opening" } })), undefined);
  assert.equal(linked(opened({ ...bookRow, stockVaultId: null })), undefined);
  const unpaid = { ...bookRow, entry: { ...bookRow.entry, bill_balance: 1 } };
  const receipt = (row: any) => nodes(row).find((node) => node.type === "BookSourceLink")?.props;
  slots = [];
  assert.equal(receipt(render(unpaid)), undefined);
  assert.equal(receipt(opened(unpaid))?.entry, "1");
  assert.equal(linked(opened(unpaid)), undefined, "The sale already deducted stock");
  assert.equal(receipt(opened({ ...unpaid, stockVaultId: null })), undefined);
  const transfer = { ...bookRow, entry: { ...bookRow.entry, transfer_id: "pair" } };
  const peer = (row: any) => nodes(row).find((node) => node.type === "TransferPeerDetails")?.props;
  slots = [];
  assert.equal(peer(render(transfer)), undefined, "Collapsed rows never read the peer");
  assert.equal(peer(opened(transfer))?.id, "1");
  assert.equal(linked(opened(transfer)), undefined, "Transfer rows skip stock queries");
  assert.equal(peer(opened({ ...transfer, tab: accepted })), undefined);
  assert.equal(peer(opened({ ...transfer, stockVaultId: null })), undefined);
  for (const row of [bookRow, transfer]) {
    const hawala = opened({ ...row, entry: { ...row.entry, hawala_id: "hawala" } });
    assert.equal(linked(hawala), undefined, "Hawala postings cannot move stock");
    assert.equal(peer(hawala), undefined, "Hawalas do not show transfer reversal advice");
    assert.ok(words(hawala).includes("entry.hawalaLocked"));
    assert.equal(receipt(hawala)?.hawala, "hawala", "Open the source for linked postings");
  }
  let requests = 0,
    approvals = 0;
  const request = {
    ...base,
    tab: accepted,
    onRequestRemoval: () => {
      requests++;
    },
  };
  const row = opened(request);
  const requestButton = nodes(row).find(
    (node) => node.type === "Button" && node.props.label === "tab.removal.request",
  )!;
  assert.ok(requestButton, "expanded agreed row offers a removal request");
  assert.equal(requestButton.props.wrapLabel, true);
  requestButton.props.onPress();
  assert.equal(requests, 1);
  slots = [];
  const incoming = {
    ...base,
    tab: { ...accepted, removal_state: "pending", removal_request_by: "them" },
    openRequestKey: "incoming-removal-notice",
    onApproveRemoval: () => {
      approvals++;
    },
    onDeclineRemoval: () => {},
  };
  render(incoming);
  const reviewRow = render(incoming);
  assert.ok(words(reviewRow).includes("tab.removal.awaitingApproval"));
  assert.deepEqual(
    nodes(reviewRow)
      .filter((node) => node.type === "Button")
      .map((node) => node.props.label),
    ["tab.removal.decline", "tab.removal.approve"],
  );
  nodes(reviewRow)
    .find((node) => node.props.label === "tab.removal.approve")!
    .props.onPress();
  assert.equal(approvals, 1, "incoming notice exposes the explicit approval command");
  const selecting = render({ ...incoming, selecting: true, onToggleSelection() {} });
  assert.equal(nodes(selecting).filter((node) => node.type === "Button").length, 0);
  const outgoing = opened({
    ...incoming,
    tab: { ...incoming.tab, removal_request_by: "me" },
    openRequestKey: undefined,
  });
  assert.ok(words(outgoing).includes("tab.removal.requested"));
  assert.equal(
    nodes(outgoing).filter((node) => node.type === "Button").length,
    0,
    "the requester cannot approve or decline their own pending removal",
  );
  const closed = opened({
    ...incoming,
    showRemovalStatus: false,
    onApproveRemoval: undefined,
    onDeclineRemoval: undefined,
    openRequestKey: undefined,
  });
  assert.ok(!words(closed).includes("tab.removal.awaitingApproval"));
  assert.ok(!words(closed).includes("tab.removal.requested"));
  const readOnly = opened({
    ...incoming,
    onApproveRemoval: undefined,
    onDeclineRemoval: undefined,
    openRequestKey: undefined,
  });
  assert.ok(words(readOnly).includes("tab.removal.requested"));
  assert.ok(!words(readOnly).includes("tab.removal.awaitingApproval"));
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

  let tree = render(props(short));
  const oldShortLayout = noteText(tree, short).props.onTextLayout;
  layout(oldShortLayout, 1);
  tree = render(props(short));
  assert.equal(noteText(tree, short).props.numberOfLines, 1);
  assert.equal(words(tree).includes("common.more"), false);

  tree = render(props(multiline));
  const newNote = noteText(tree, multiline);
  assert.equal(newNote.props.numberOfLines, undefined, "changed text is measured before clamping");
  const oldMultilineLayout = newNote.props.onTextLayout;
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
  assert.equal(noteText(tree, shortAgain).props.numberOfLines, undefined);
  layout(noteText(tree, shortAgain).props.onTextLayout, 1);
  layout(oldMultilineLayout, 3);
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

  slots = [];
  tree = render(props(multiline));
  layout(noteText(tree, multiline).props.onTextLayout, 3);
  tree = render(props(multiline));
  assert.equal(noteText(tree, multiline).props.numberOfLines, 1);
  for (const fontScale of [1.5, 2, 3]) {
    tallyViewport = { ...tallyViewport, width: 320, fontScale };
    tree = render(props(multiline));
    layout(noteText(tree, multiline).props.onTextLayout, 6);
    tree = render(props(multiline));
    assert.equal(
      noteText(tree, multiline).props.numberOfLines,
      undefined,
      "large system type shows the complete tally note without an extra tap",
    );
    assert.equal(words(tree).includes("common.more"), false);
    assert.ok(style(noteText(tree, multiline).props.style).fontSize >= 16);
    const date = nodes(tree).find((node) => node.type === "Text" && words(node) === exactTimestamp);
    assert.ok(date, "the full date and time remain visible at large font sizes");
    assert.equal(date?.props.numberOfLines, undefined, "large dates can wrap below the amount");
    const longAmountProps = props(multiline);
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
    undefined,
    "returning to normal size remeasures the note",
  );
  layout(noteText(tree, multiline).props.onTextLayout, 3);
  tree = render(props(multiline));
  assert.equal(noteText(tree, multiline).props.numberOfLines, 1);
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
      return PlatformEntryRow({ ...props, showFullNote });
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
    check(tree, "first paint", undefined);
    noteOf(tree).props.onTextLayout({ nativeEvent: { lines: [{}, {}, {}] } });
    tree = renderPlatform();
    check(tree, "collapsed", 1);
    assert.ok(words(tree).includes("common.more"));
    body(tree)?.props.onPress();
    tree = renderPlatform();
    check(tree, "expanded", undefined);
    assert.equal(words(noteOf(tree)), rejectedMultilineNote);
    assert.equal(words(tree).includes("common.more"), false);
    if (status === "disputed") assert.ok(words(tree).includes("در ماندهٔ حساب حساب نمی‌شود."));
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
    onCancel() {},
  };
  slots = [];
  assert.equal(
    labelled(render(selfProps), "tab.cancel").length,
    0,
    "cancel is hidden until expanded",
  );
  const own = opened(selfProps);
  assert.ok(words(own).includes(rtl ? "Matee (شما)" : "Matee (you)"));
  assert.equal(labelled(own, "tab.cancel").length, 1);
  assert.deepEqual(
    REVIEW.map((label) => labelled(own, label).length),
    [0, 0],
    "your own tally is never yours to review",
  );
  const cancel = labelled(own, "tab.cancel")[0];
  assert.deepEqual(
    buttonShape(cancel),
    {
      type: "Button",
      size: "pill",
      variant: "secondary",
      icon: "close",
      label: "tab.cancel",
      accessibilityLabel: "tab.cancel",
      disabled: false,
    },
    "Cancel tally is a white secondary pill",
  );
  const cancelRow = style(nodes(own).find((n) => kids(n).includes(cancel))?.props.style);
  assert.equal(cancelRow?.justifyContent, "flex-end", "Cancel sits on the trailing edge");
  const cancelTarget = touchTarget(cancel, cancelRow);
  assert.ok(
    cancelTarget.width >= tokens.TOUCH_MIN && cancelTarget.height >= tokens.TOUCH_MIN,
    `Cancel tally keeps a 44pt target (${cancelTarget.width}x${cancelTarget.height})`,
  );
  for (const meta of [{ status: "accepted" }, { status: "disputed" }, { by: "them" }]) {
    assert.equal(
      labelled(opened({ ...selfProps, tab: { ...selfProps.tab, ...meta } }), "tab.cancel").length,
      0,
    );
  }
  assert.equal(
    labelled(opened({ ...selfProps, onCancel: undefined }), "tab.cancel").length,
    0,
    "viewer/closed tab has no cancellation",
  );
  assert.equal(
    labelled(
      opened({ ...selfProps, tab: { ...selfProps.tab, status: "recorded", kind: "entry" } }),
      "tab.cancel",
    ).length,
    1,
    "the author may cancel an ordinary recorded tally",
  );
  assert.equal(
    labelled(
      opened({ ...selfProps, tab: { ...selfProps.tab, status: "recorded", kind: "opening" } }),
      "tab.cancel",
    ).length,
    0,
    "joined recorded openings cannot erase the private baseline",
  );
  assert.equal(
    labelled(
      opened({ ...selfProps, tab: { ...selfProps.tab, recording_mode_known: 0 } }),
      "tab.cancel",
    ).length,
    0,
    "uncertain recovered modes cannot cancel through a review control",
  );
  assert.equal(
    labelled(
      opened({ ...base, tab: { by: "them", status: "pending", recording_mode_known: 0 } }),
      "tab.accept",
    ).length,
    0,
    "uncertain recovered modes never imply a pending approval workflow",
  );
  for (const mode of ["notify", "notify_one_way", "future_unknown_mode"]) {
    const notified = opened({
      ...base,
      tab: { by: "them", status: "pending", recording_mode: mode },
    });
    assert.equal(
      labelled(notified, "tab.accept").length,
      0,
      `${mode} never asks for peer approval`,
    );
    assert.equal(labelled(notified, "tab.reject").length, 0);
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
      key: "disputed",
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
    const statusKey = "tab.status." + c.key;
    const pending = tab.status === "pending";
    const statusColor =
      c.key === "sending"
        ? colors.textMuted
        : c.key === "recorded"
          ? colors.textMuted
          : c.key === "accepted"
            ? colors.reviewAccepted
            : c.key === "disputed"
              ? colors.reviewRejected
              : colors.reviewPending;

    // "I gave" keeps its pay tile; a rejected tally's tile goes grey.
    const tile = c.key === "disputed" ? colors.bgSubtle : colors.payBg;
    slots = [];
    const collapsed = render(props);
    const collapsedTime = nodes(collapsed).find(
      (node) => node.type === "Text" && node.props.children === exactTimestamp,
    );
    assert.ok(collapsedTime, `${what}: exact date and time are visible before any tap`);
    assert.equal(
      collapsedTime.props.numberOfLines,
      undefined,
      "long localized dates can wrap without losing time",
    );
    assert.equal(words(collapsed).includes("yesterday"), false);
    assert.equal(body(collapsed)?.props.accessibilityHint, "entry.showDetails");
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
          next: words(afterDot),
          silent: closedDot?.props.accessibilityElementsHidden === true,
        },
        { shape: { width: 6, height: 6, borderRadius: 3 }, next: exactTimestamp, silent: true },
        `${what}: a silent 6px pending dot right before the time`,
      );
    }
    assert.equal(
      words(collapsed).includes("tab.status."),
      false,
      "state WORDS appear only after a tap",
    );
    const collapsedFirst = style(lines(collapsed)[0]?.props.style);
    assert.equal(
      collapsedFirst?.paddingTop ?? collapsedFirst?.paddingVertical,
      12,
      `${what}: collapsed, the amount row is the first line, at full padding`,
    );

    const tree = opened(props);
    assert.ok(
      nodes(tree).some((node) => node.type === "Text" && node.props.children === exactTimestamp),
      `${what}: tapping for details keeps the exact timestamp`,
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
      ? /^(ثبت‌شده توسط|رد شده:|بررسی‌کننده:|در ماندهٔ)/
      : /^(Added by|Rejected:|Reviewed by|Not included)/;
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
        ...(tab.status === "disputed"
          ? [rtl ? "در ماندهٔ حساب حساب نمی‌شود." : "Not included in the balance."]
          : []),
      ],
      `${what}: author, reason, reviewer and hint lines keep their content`,
    );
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
      // `parts` = the row's top-level children: an actions row is a second
      // part, so a row without actions must not leave an empty padded one.
      assert.deepEqual(
        { actions: REVIEW.map((l) => labelled(row, l).length), parts: kids(row).length },
        { actions: c.review ? [1, 1] : [0, 0], parts: c.review ? 2 : 1 },
        `${what} ${state}: ${c.review ? "Accept and Reject show" : "no review actions, no actions row"}`,
      );
      if (!c.review) continue;
      assert.deepEqual(
        buttonShape(labelled(row, "tab.reject")[0]),
        {
          type: "Button",
          size: "pill",
          variant: "secondary",
          icon: "close",
          label: "tab.reject",
          accessibilityLabel: "tab.reject",
          disabled: false,
        },
        `${what} ${state}: Reject is a white secondary pill`,
      );
      assert.deepEqual(
        buttonShape(labelled(row, "tab.accept")[0]),
        {
          type: "Button",
          size: "pill",
          variant: "primary",
          icon: "checkmark",
          label: "tab.accept",
          accessibilityLabel: "tab.accept",
          disabled: false,
        },
        `${what} ${state}: Accept is the black primary pill, never the collect green`,
      );
      assert.deepEqual(
        nodes(row)
          .filter((n) => REVIEW.includes(n.props.accessibilityLabel))
          .map((n) => n.props.accessibilityLabel),
        REVIEW,
        `${what} ${state}: Accept follows Reject, so it is the outermost pill`,
      );
      const [reject, accept] = REVIEW.map((l) => labelled(row, l)[0]);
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
    onAccept: undefined,
    onReject: undefined,
    tab: { by: "them", status: "pending" },
  });
  assert.deepEqual(
    { actions: REVIEW.map((l) => labelled(viewer, l).length), parts: kids(viewer).length },
    { actions: [0, 0], parts: 1 },
    "no review actions, and no empty actions row, without review rights",
  );
  slots = [];
  assert.equal(
    render({ ...base, tab: { by: "me", status: "pending", voided: true } }),
    null,
    "cancelled rows are absent from the everyday list",
  );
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
      status: words(solo).includes("tab.status."),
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
// Toasts lift the dock outside its compact keyboard layout. Android prepares
// that layout on search focus, before the native keyboard-shown event arrives.
assert.match(person, /translateY: compactDock \? 0 : toastOffset/);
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

// The review guard, end to end. Last, because it is the only check that has
// to await: the row re-enables its actions in a `finally` after the review.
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
  assert.equal(labelled(row, "tab.accept").length, 0, "selection suppresses final review actions");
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

void (async () => {
  rtl = false;
  slots = [];
  const calls: string[] = [];
  let settle = () => {};
  const props = {
    ...base,
    tab: { by: "them", status: "pending", author_name: "احمد" },
    onAccept: () => {
      calls.push("accept");
      return new Promise<void>((resolve) => (settle = resolve));
    },
    onReject: () => void calls.push("reject"),
  };
  labelled(render(props), "tab.accept")[0]?.props.onPress();
  const busy = render(props);
  assert.deepEqual(
    REVIEW.map((l) => labelled(busy, l)[0]?.props.disabled),
    [true, true],
    "both review actions are disabled while one is in flight",
  );
  labelled(busy, "tab.reject")[0]?.props.onPress();
  assert.deepEqual(calls, ["accept"], "a second tap mid-review never sends a second decision");
  settle();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.deepEqual(
    REVIEW.map((l) => labelled(render(props), l)[0]?.props.disabled),
    [false, false],
    "the actions come back once the review settles",
  );
  console.log("PASS: review actions disabled in flight, double tap ignored, re-enabled after");
})();
