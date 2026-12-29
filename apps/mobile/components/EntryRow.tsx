import { Ionicons } from "@expo/vector-icons";
import { memo, useEffect, useRef, useState, type ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Button } from "./Button";
import { EntryStock } from "./EntryStock";
import { TransferPeerDetails } from "./TransferPeerDetails";
import { EditHawalaNote } from "./HawalaNote";
import { InitialAvatar } from "./InitialAvatar";
import { RECORD_ARM_MS } from "./RecordActions";
import { SelectionMark } from "./SelectionMark";
import { TallyBar, type RowDeletion } from "./TallyBar";
import { PhotosLine, TallyComparison, TallyNotice, TallyReasons } from "./TallyOpened";
import { chipActorFor, initialOf, memberTintFor, type EntryAttribution } from "../lib/attribution";
import { colors } from "../lib/colors";
import { useCalendar } from "../lib/calendar";
import { getCurrencyLabel, getCurrentCurrencyCode } from "../lib/currency";
import { rowDir, textDir, trackingSafe, useIsRTL } from "../lib/direction";
import { actionLabel, editText, pillText, recordText } from "../lib/edit-text";
import { fonts, sansLineHeight } from "../lib/fonts";
import { formatAmount, formatDate, formatTimestamp } from "../lib/format";
import { transactionDay, transactionTime } from "../lib/transaction-date";
import { ltrIsolate } from "../lib/bidi";
import { fromMinorUnits } from "../lib/money";
import { getLocale, t } from "../lib/i18n";
import {
  asksForAnswer,
  balanceText,
  NO_FACTS,
  notSentView,
  recordView,
  refusalOn,
  requestOn,
  type EntryFacts,
  type RecordAccount,
  type RecordAction,
  type RecordButton,
  type RecordPill,
  type RecordRights,
  type RecordView,
} from "../lib/record-view";
import { radius } from "../lib/tokens";
import { shownTransferNote } from "../lib/transfer-fill";
import type { Entry } from "../lib/types";

// The author chip's diameter. 20 is not a round number pulled from the air:
// it is the line box of the 15px JetBrains Mono amount sitting beside it
// (15 × 1.32 ≈ 19.8), so the chip occupies height the row already had and the
// tally list's vertical rhythm is untouched by turning attribution on.
const AUTHOR_CHIP_SIZE = 20;

// Closed rows mark only pending; opened status labels mark every review state.
const STATUS_DOT_SIZE = 6;

// The action pills reach up and down only. Button's default pill slop also
// reaches 8 sideways, so Reject's and Accept's slop would BOTH cover the 8px
// gap between them, and iOS and Android both hit-test the last sibling first:
// every tap in that gap would land on Accept, which is final and asks for no
// confirmation. With no sideways reach the gap belongs to neither pill, as it
// did before the pills, and the pill's 84px minWidth already clears 44pt.
const ACTION_HIT_SLOP = { top: 6, bottom: 6, left: 0, right: 0 } as const;

// One quiet dot beside the word. Amber waits for an answer, gray says that it is
// on its way or no longer counts. Never a colour that means money.
const pillColors: Record<RecordPill, string> = {
  sending: colors.textMuted,
  pending: colors.reviewPending,
  accepted: colors.reviewAccepted,
  rejected: colors.reviewRejected,
  recorded: colors.textMuted,
  corrected: colors.textMuted,
  undone: colors.textMuted,
  fix: colors.reviewPending,
  drop: colors.reviewPending,
  notSent: colors.reviewRejected,
};

function tallyWhen(entry: Entry): string {
  if (!entry.bill_balance) return formatTimestamp(entry.created_at);
  // A bill encodes its business day as noon UTC. Older projections also
  // return that marker for a missing recording time. A backdated bill was
  // saved on a different day, so its sale time is unknown too.
  const marker = new Date(entry.created_at);
  if (!Number.isFinite(marker.getTime())) return "";
  const day = marker.toISOString().slice(0, 10);
  const saved = entry.recorded_at_ms;
  return saved && saved !== entry.created_at && transactionDay(saved) === day
    ? formatTimestamp(saved)
    : formatDate(transactionTime(day));
}

/** The state of a closed row, for a screen reader. An opened one shows its pill. */
function closedPill(entry: Entry, undone: boolean): RecordPill | null {
  const { tab } = entry;
  if (!tab) return undone ? "undone" : null;
  if (tab.voided) return "corrected";
  const request = requestOn(entry);
  if (request) return request.kind === "correction" ? "fix" : "drop";
  if (tab.local_pending || tab.direct_change) return "sending";
  return tab.status === "disputed" ? "rejected" : tab.status;
}

// Which notes need more than one line, by text, width and text size. It is kept for the
// next time the row is drawn, so the cue is there on the first frame then.
const noteOverflows = new Map<string, boolean>();
function keepNoteCount(key: string, overflows: boolean) {
  if (noteOverflows.size >= 2_000) noteOverflows.clear();
  noteOverflows.set(key, overflows);
}

const amends = (rights: RecordRights | undefined) => !!rights?.split(" ").includes("amend");

// Keep each language's word order while giving only the name semibold weight
// and body ink, one quiet step above the textSubtle line it sits in.
function namedByLine(
  key:
    | "entry.addedBy"
    | "entry.editedBy"
    | "entry.editedByOnly"
    | "tab.addedBy"
    | "tab.reviewedBy"
    | "tab.cancelledBy",
  name: string,
) {
  const [before, after] = t(key, { name: "\uFFFC" }).split("\uFFFC");
  return (
    <>
      {before}
      <Text style={styles.byName}>{name}</Text>
      {after}
    </>
  );
}

// type='debt'    → value left my hand  → "I gave"   → up arrow
// type='payment' → value came to me    → "I received" → down arrow
// Same in both directions; the row doesn't need to know which tab it lives in.
//
// Memoized with a person-style callback API (callback takes the entry) so
// parents can pass a stable handler — see PersonRow for rationale.
//
// What an opened tally shows and offers comes only from recordView
// (lib/record-view.ts). It runs for opened rows alone, from the facts that were
// read together with the list, so its bar is right on the first frame.
export const EntryRow = memo(function EntryRow(props: {
  entry: Entry;
  /** What hangs on this tally (lib/entry-facts.ts). */
  facts?: EntryFacts;
  /** One short string, so that the row can stay memo. */
  rights?: RecordRights;
  /** The day its account was settled, or null while it is open. */
  settled?: number | null;
  /** Whose account it is. The same object between renders. */
  account?: RecordAccount | null;
  /** The balance on the screen in signed cents. Only for a tally with a request
   *  that waits for my answer: the sum afterwards stands beside it. */
  balanceMinor?: number | null;
  /** It never reached the other side: why, as the server said it. null: not known. */
  refusalCode?: string | null;
  /** What a credit limit says about the last try to delete it. */
  notice?: string | null;
  /** Just deleted: struck through, in its place and at its height. */
  deleted?: RowDeletion | null;
  /** Drawn open on the first frame: the tally that was just saved or asked for. */
  startOpen?: boolean;
  /** A new value opens it later, for a link that arrives while the page is open. */
  openRequestKey?: string;
  onAction?: (entry: Entry, button: RecordButton) => void;
  /** Which of its buttons is at work. */
  busyAction?: RecordAction | null;
  onPhotos?: (entry: Entry) => void;
  /** After a tap opened it, so the page can bring the bar above the dock. */
  onOpened?: (entry: Entry) => void;
  /** True while the list moves. A press that begins then does nothing. */
  isScrolling?: () => boolean;
  vaultId?: string | null;
  // What was left on the account after this tally, in cents. Omitted when it is
  // not known, or the tally does not count.
  leftMinor?: number;
  // Omitted for a viewer (read-only) — tap-and-hold opens the edit/delete sheet.
  onLongPress?: (entry: Entry) => void;
  // Who wrote / last changed this tally. Undefined in a SOLO kaata, where the
  // answer is always "you" and a chip would be pure noise — the caller decides
  // that (app/person/[id].tsx), so this component stays dumb about membership.
  attribution?: EntryAttribution;
  selfAccountId?: string | null;
  // While a note search is on, the whole note shows: a match past the first
  // line was clipped away from the result that found it (audit #3).
  showFullNote?: boolean;
  // Selection replaces the row's expand gesture; review actions stay out of
  // the way until selection ends. Omit onToggleSelection for locked rows.
  selecting?: boolean;
  selected?: boolean;
  selectionDisabled?: boolean;
  onToggleSelection?: (entry: Entry) => void;
}) {
  const isRTL = useIsRTL();
  const { width, fontScale } = useWindowDimensions();
  useCalendar(); // This memoized row must also refresh when its calendar changes.
  const { entry, facts = NO_FACTS, account } = props;
  const { tab } = entry;
  // An opening entry has no authored note; label it in the reader's language.
  // A transfer names the other customer instead of the number in its saved note.
  const note = entry.transfer_id
    ? shownTransferNote(entry.note, facts.peer?.name ?? null, getLocale())
    : (entry.note ?? (tab?.kind === "opening" ? t("tab.opening.note") : null));
  const showFullNote = props.showFullNote || fontScale > 1.2;
  const voided = tab?.voided === true;
  // An undone transfer stands in the history beside the one that undid it.
  const undone = !tab && facts.undo?.step === "undone";
  const excluded = voided || tab?.status === "disputed" || undone || !!props.deleted;
  // Android's native text decoration can read past a clamped multiline note's
  // layout and crash the process. Keep the note muted; the amount carries the
  // rejection strike. iOS can retain its existing note decoration.
  const excludedNoteStyle = Platform.OS === "android" ? styles.voidedNote : styles.voidedAmount;
  const isGave = entry.type === "debt";
  const icon = isGave ? "arrow-up-outline" : "arrow-down-outline";
  const verb = isGave ? t("person.action.iGave") : t("person.action.iReceived");
  // Direction by color (Khatabook flow): "I gave" = value out → pay side;
  // "I received" = value in → collect side. Same axis as the balance, so one
  // color always means "money toward you".
  const tint = excluded
    ? { bg: colors.bgSubtle, fg: colors.textMuted }
    : isGave
      ? { bg: colors.payBg, fg: colors.payStrong }
      : { bg: colors.collectBg, fg: colors.collectStrong };

  // A tap expands the note and review/author details. The exact date and time
  // stay visible in both states, including while selecting tallies.
  // Closed rows keep a one-line note at standard text sizes.
  // Larger system text keeps the complete note visible. Only measured
  // overflow gets a "more" cue, and only while the note is collapsed.
  const [, noteCounted] = useState<object>();
  // Text edits and accessibility/layout changes ask for a new line count.
  const measureKey = JSON.stringify([note, width, fontScale, isRTL, props.selecting]);
  const clipped = noteOverflows.get(measureKey);
  const [open, setOpen] = useState(!!props.startOpen || !!props.openRequestKey);
  const lastRequest = useRef(props.openRequestKey);
  useEffect(() => {
    if (lastRequest.current === props.openRequestKey) return;
    lastRequest.current = props.openRequestKey;
    if (props.openRequestKey) setOpen(true);
  }, [props.openRequestKey]);
  // The second tap of a double tap must never land on Accept, which is final.
  // The start of the press decides, as in the bar and in ConfirmDialog.
  const toggledAt = useRef(0);
  const pressedAt = useRef<number | null>(null);
  const pressDropped = useRef(false);
  const toggle = () => {
    toggledAt.current = Date.now();
    if (!open) props.onOpened?.(entry);
    setOpen((value) => !value);
  };
  const answer = (button: RecordButton | null) => {
    const began = pressedAt.current;
    const dropped = pressDropped.current;
    pressedAt.current = null;
    pressDropped.current = false;
    const age = (began ?? Date.now()) - toggledAt.current;
    if (!button || props.busyAction || dropped) return;
    if (began !== null && age >= 0 && age < RECORD_ARM_MS) return;
    props.onAction?.(entry, button);
  };
  // A cancelled tally leaves the list. The old one of a correction stays beside the
  // new one, crossed out. This follows every hook, so a live change keeps their order.
  if (voided && !tab?.replaced_by_entry_id && !props.deleted) return null;
  const rowOpen = open && !props.selecting;
  const notSent = props.refusalCode !== undefined;
  const view: RecordView | null =
    rowOpen && account && !props.deleted
      ? notSent
        ? notSentView(props.refusalCode ?? null, props.rights ?? "", account)
        : recordView(entry, facts, props.rights ?? "", props.settled ?? null, account)
      : null;
  // Not counted yet, an opened row shows the whole note: it is what opening is for, and
  // a row that is drawn open must not grow a moment later.
  const expanded = rowOpen && clipped !== false && !showFullNote;
  const when = tallyWhen(entry);
  const toggleLabel = rowOpen
    ? t("entry.hideDetails")
    : account
      ? editText("a11yOpen")
      : t("entry.showDetails");

  // ATTRIBUTION (shared kaatas only; see the prop's comment).
  //
  // Collapsed, it is one 20px tinted initial in the meta slot and nothing
  // else — the brief was "vivid enough to notice, not big enough to ruin the
  // look". 20px is the exact line box of the 15px mono amount beside it, so
  // the chip adds a hue to the row without adding a pixel of height, and it
  // appears ONLY on rows somebody else touched, so a ledger you keep alone
  // looks exactly as it did before.
  //
  // Opened, the row spells the whole thing out in words. That is where a name
  // belongs: the trailing slot already carries the exact date and time,
  // and stacking a name in there would squeeze one of the two.
  const chipActor = chipActorFor(props.attribution);
  const chipTint = chipActor ? memberTintFor(chipActor.accountId) : null;
  const nameOf = (actor: { name: string | null; isSelf: boolean }) =>
    actor.isSelf
      ? actor.name?.trim()
        ? t("entry.by.self", { name: actor.name })
        : t("entry.by.you")
      : actor.name || t("entry.by.someone");
  const author = props.attribution?.author ?? null;
  const editor = props.attribution?.editor ?? null;
  const memberByLine = author ? (
    <>
      {namedByLine("entry.addedBy", nameOf(author))}
      {editor ? <> · {namedByLine("entry.editedBy", nameOf(editor))}</> : null}
    </>
  ) : editor ? (
    namedByLine("entry.editedByOnly", nameOf(editor))
  ) : null;

  // Review state is separate from money direction. Every synced tally has a
  // status, and it is QUIET (design "A · Quiet", 2026-10-03): no row tint and
  // no coloured button. A tally that waits has ONE amber 6px dot before the time;
  // accepted tallies need none, and rejected amounts already carry a strike.
  // An opened row spells its state out in a neutral pill beside its colored dot.
  const request = tab && !props.deleted ? requestOn(entry) : null;
  const asksMe = request?.by === "them" && !request.sending ? request : null;
  const waits = !props.deleted && (tab?.status === "pending" || !!asksMe);
  // A change of mine that was refused later. Somebody went on with the new amount, so
  // the closed row says it too, until it is closed.
  const lost =
    facts.refused && account && !props.deleted ? refusalOn(entry, facts, account.name) : [];
  const pill = props.deleted
    ? null
    : (view?.pill ?? (notSent ? "notSent" : closedPill(entry, undone)));
  const statusLabel = props.deleted ? editText("deletedHere") : pill ? pillText(pill) : null;
  // The other party's new tally offers Accept and Reject even while collapsed.
  // Everything else is answered in the opened row, where it can be read first.
  const showReview =
    !props.selecting &&
    !props.deleted &&
    asksForAnswer(entry) &&
    !!props.onAction &&
    (view ? view.pills : amends(props.rights) && !account?.signedOut);
  // Side A/B is not authorship: a store can have several writers.
  const byLine = tab
    ? namedByLine(
        "tab.addedBy",
        nameOf({
          name: tab.author_name ?? null,
          // Party membership is not authorship: a colleague is not "you".
          isSelf: !!props.selfAccountId && tab.author_account_id === props.selfAccountId,
        }),
      )
    : memberByLine;
  const disputeLine =
    tab && tab.status === "disputed" && !voided && tab.dispute_reason
      ? t("tab.disputedReason", { reason: tab.dispute_reason })
      : null;
  // The note already names the other customer. In another currency their amount is new.
  const peer =
    view && facts.peer && !facts.peer.same && facts.peer.currency !== (entry.currency ?? "")
      ? facts.peer
      : null;
  // A request that waits for me: its sentence, and what is left if I say yes.
  const reasons = view
    ? view.change !== null && asksMe && props.balanceMinor != null && account
      ? [
          ...view.reasons,
          balanceText(account.name, props.balanceMinor + view.change, entry.currency ?? ""),
        ]
      : view.reasons
    : [];
  const barActions = [view?.start, view?.end].filter(
    (button): button is RecordButton => !!button && !view?.pills,
  );
  // The remaining line keeps its height after a deletion, but says nothing.
  let left: ReactNode = null;
  if (props.leftMinor !== undefined && props.deleted) left = " ";
  else if (props.leftMinor !== undefined && !excluded)
    left =
      props.leftMinor === 0
        ? t("entry.left.settled")
        : t(props.leftMinor > 0 ? "entry.left.theyOwe" : "entry.left.youOwe", {
            amount: ltrIsolate(formatAmount(fromMinorUnits(Math.abs(props.leftMinor)))),
          });

  return (
    // White whatever the review state; an OPEN row turns bgMuted, actions
    // included. That grey ground is the open cue, never a review colour.
    <View
      style={[
        styles.container,
        rowOpen && styles.containerOpen,
        props.selected && styles.containerSelected,
      ]}
    >
      <Pressable
        // A row tap toggles the note and details open/closed. The
        // edit/delete sheet stays on TAP-AND-HOLD — like contact rows.
        // delayLongPress 250ms so a quick tap doesn't accidentally trigger it;
        // Pressable cancels if the finger moves enough to start a scroll, so it
        // doesn't fight the list's vertical scroll.
        onPress={() =>
          props.selecting ? props.onToggleSelection?.(entry) : toggle()
        }
        onLongPress={
          // Keep this installed when a hold enters selection: native Pressability
          // consults the new props on release before suppressing the ordinary tap.
          props.onLongPress || props.selecting
            ? () =>
                props.selecting ? props.onToggleSelection?.(entry) : props.onLongPress?.(entry)
            : undefined
        }
        disabled={props.selecting && (!props.onToggleSelection || props.selectionDisabled)}
        delayLongPress={250}
        accessibilityRole={props.selecting ? "checkbox" : "button"}
        accessibilityState={
          props.selecting
            ? {
                checked: !!props.selected,
                disabled: !props.onToggleSelection || props.selectionDisabled,
              }
            : { expanded: open }
        }
        accessibilityValue={statusLabel ? { text: statusLabel } : undefined}
        accessibilityHint={props.selecting ? t("selection.hint") : toggleLabel}
        accessibilityActions={[
          { name: "activate", label: props.selecting ? t("selection.start") : toggleLabel },
          ...barActions.map((button) => ({ name: button.action, label: actionLabel(button) })),
          ...(!props.selecting && props.onLongPress
            ? [{ name: "longpress", label: t("entry.options") }]
            : []),
        ]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === "activate") {
            if (props.selecting) {
              if (!props.selectionDisabled) props.onToggleSelection?.(entry);
            } else toggle();
            return;
          }
          if (props.selecting) return;
          if (event.nativeEvent.actionName === "longpress") props.onLongPress?.(entry);
          const button = barActions.find((item) => item.action === event.nativeEvent.actionName);
          if (button && !props.busyAction) props.onAction?.(entry, button);
        }}
        style={({ pressed }) => [pressed && { backgroundColor: colors.pressedOverlay }]}
      >
        {/* The status pill is the opened row's FIRST line, centred above the
          amount. It lives inside the Pressable, so tapping it closes the row
          like any other part of the tally. */}
        {rowOpen && pill && statusLabel ? (
          <View style={styles.statusRow}>
            <View style={[styles.statusPill, rowDir(isRTL), isRTL && styles.statusPillRTL]}>
              <View
                style={[styles.statusDot, { backgroundColor: pillColors[pill] }]}
                accessibilityElementsHidden
                importantForAccessibility="no"
              />
              {/* Tracking severs Persian joining: trackingSafe drops it in Dari. */}
              <Text style={[styles.statusText, trackingSafe(isRTL)]}>{statusLabel}</Text>
            </View>
          </View>
        ) : null}
        <View style={[styles.row, rowDir(isRTL), rowOpen && pill && styles.rowUnderStatus]}>
          {props.selecting && props.onToggleSelection ? (
            <View style={isRTL ? styles.selectionMarkRTL : styles.selectionMarkLTR}>
              <SelectionMark selected={!!props.selected} />
            </View>
          ) : null}
          <View
            style={[
              styles.iconWrap,
              { backgroundColor: tint.bg },
              isRTL ? styles.iconWrapRTL : styles.iconWrapLTR,
              // A rejected tally remains readable without competing with live amounts.
              excluded && styles.voidedTile,
            ]}
            // Direction is shown by the arrow's shape AND its color (red = I gave /
            // money out, green = I received / money in) — there's no text label —
            // so carry it for screen readers here.
            accessible
            accessibilityLabel={verb}
          >
            {/* 16 inside the 32×32 well is a composed graphic (half the tile), not
              a token slot — icon.trailing happens to be 16 but means "chevron in
              a row". Left as a literal so the arrow's ratio to its well stays. */}
            <Ionicons name={icon} size={16} color={tint.fg} />
          </View>
          <View style={styles.middle}>
            {/* Amount on the leading end, date on the trailing end — the arrow
              carries direction, so the verb label is gone. */}
            <View style={[styles.topRow, rowDir(isRTL)]}>
              <View style={[styles.amountRow, rowDir(isRTL)]}>
                {/* Rejected amounts stay visible with zero balance contribution. */}
                <Text style={[styles.amount, excluded && styles.voidedAmount]}>
                  {formatAmount(entry.amount_afn)}
                </Text>
                <Text style={styles.afn}>{getCurrencyLabel(entry.currency ?? getCurrentCurrencyCode())}</Text>
              </View>
              {/* The timestamp wraps below the amount when the row needs room.
                The author chip keeps its own fixed graphic size. */}
              <View style={[styles.meta, rowDir(isRTL)]}>
                {chipActor && chipTint ? (
                  <View
                    accessible
                    accessibilityLabel={
                      author && author.accountId === chipActor.accountId
                        ? t("entry.addedBy", { name: nameOf(chipActor) })
                        : t("entry.editedByOnly", { name: nameOf(chipActor) })
                    }
                  >
                    <InitialAvatar
                      label={initialOf(chipActor.name)}
                      size={AUTHOR_CHIP_SIZE}
                      backgroundColor={chipTint.bg}
                      color={chipTint.fg}
                    />
                  </View>
                ) : null}
                {/* Closed, a pending state is this one amber dot before the time;
                  opened, the pill above says it in words, so the dot steps
                  aside. Screen readers get the state from the row's
                  accessibilityValue, so the dot itself stays silent. */}
                {!rowOpen && waits ? (
                  <View
                    testID="status-dot"
                    style={styles.statusDot}
                    accessibilityElementsHidden
                    importantForAccessibility="no"
                  />
                ) : null}
                {/* Keep the full date and time visible, wrapping when needed. The
                  arrow is a glyph inside the same Text: no extra view for 400 rows. */}
                <Text
                  style={[styles.when, { textAlign: isRTL ? "left" : "right" }]}
                  accessibilityLabel={when}
                >
                  {when}
                  {props.selecting ? null : (
                    <>
                      {"\u00a0\u00a0"}
                      <Ionicons
                        name={rowOpen ? "chevron-up" : "chevron-down"}
                        size={18}
                        color={colors.textSubtle}
                      />
                    </>
                  )}
                </Text>
              </View>
            </View>
            {note ? (
              expanded ? (
                // A block keeps multiline notes from clipping on Android.
                <Text
                  style={[styles.noteBlock, textDir(isRTL), excluded && excludedNoteStyle]}
                  accessibilityLabel={note}
                >
                  {note}
                </Text>
              ) : (
                // Collapsed: the note has ONE line from the first frame, and the "more"
                // cue trails it on the SAME line once we know that the note overflows. An
                // unseen copy beside it counts the lines, so the row never changes its
                // height. The count is kept, so it is right at once the next time.
                //
                // The flex:1 lives on a wrapping <View>, NOT on the <Text> itself:
                // on iOS a flex:1 <Text numberOfLines={1}> computes its full
                // (untruncated) width during layout and won't cede room to a row
                // sibling, which bumped the cue onto its own line below. A View
                // wrapper gives the <Text> a definite width to ellipsize within and
                // keeps the cue inline at the end of the truncated line.
                <View style={[styles.noteRow, rowDir(isRTL)]}>
                  <View style={styles.noteFlex}>
                    <Text
                      style={[styles.note, textDir(isRTL), excluded && excludedNoteStyle]}
                      numberOfLines={showFullNote ? undefined : 1}
                      // Full note for screen readers, regardless of the visual clamp.
                      accessibilityLabel={note}
                    >
                      {note}
                    </Text>
                    {clipped === undefined && !showFullNote ? (
                      <View
                        key={measureKey}
                        style={styles.noteCount}
                        pointerEvents="none"
                        accessibilityElementsHidden
                        importantForAccessibility="no-hide-descendants"
                      >
                        <Text
                          testID="note-count"
                          style={[styles.note, textDir(isRTL)]}
                          onTextLayout={(event) => {
                            keepNoteCount(measureKey, event.nativeEvent.lines.length > 1);
                            noteCounted({});
                          }}
                        >
                          {note}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  {clipped && !showFullNote ? (
                    <Text style={styles.more}>{t("common.more")}</Text>
                  ) : null}
                </View>
              )
            ) : null}
            {left !== null ? (
              <Text style={[styles.left, textDir(isRTL)]}>{left}</Text>
            ) : null}
            {/* Somebody asks for something: said on the closed row too, because the
              answer is one tap away. Opened, the sentence below says it. */}
            {asksMe && !rowOpen && !props.selecting && account ? (
              <Text style={[styles.asks, textDir(isRTL)]}>
                {editText(asksMe.kind === "correction" ? "fixIn" : "dropIn", {
                  name: account.name,
                })}
              </Text>
            ) : null}
            {lost.length > 0 && !rowOpen && !props.selecting ? (
              <Text testID="tally-refused" style={[styles.asks, textDir(isRTL)]}>
                {recordText(lost[0])}
              </Text>
            ) : null}
            {peer ? <TransferPeerDetails peer={peer} /> : null}
            {rowOpen && !excluded && facts.stock.length ? (
              <EntryStock lines={facts.stock} outgoing={isGave} />
            ) : null}
            {view?.state === "hawala" && view.start && amends(props.rights) && props.vaultId ? (
              <EditHawalaNote
                key={props.vaultId + entry.id}
                vault={props.vaultId}
                entry={entry.id}
              />
            ) : null}
            {/* The full story, only once the row is open. Rendered even when the
              chip is absent — a tally you wrote that nobody else has touched
              still answers "who wrote this" when you ask it directly, and on a
              shared ledger that reassurance is the other half of the feature.
              Start-aligned like every meta line under the note: the trailing
              edge belongs to the date. */}
            {rowOpen && byLine ? (
              <Text style={[styles.byLine, textDir(isRTL)]}>{byLine}</Text>
            ) : null}
            {/* The dispute reason is the other party's words about THIS tally,
              so it gets the full width and no clamp: a shopkeeper resolving a
              dispute needs the whole sentence, not its first line. */}
            {rowOpen && disputeLine ? (
              <Text style={[styles.byLine, textDir(isRTL)]}>{disputeLine}</Text>
            ) : null}
            {rowOpen &&
            tab &&
            tab.reviewer_name?.trim() &&
            !tab.local_pending &&
            (tab.status === "accepted" || tab.status === "disputed") ? (
              <Text style={[styles.byLine, textDir(isRTL)]}>
                {namedByLine("tab.reviewedBy", tab.reviewer_name.trim())}
                {tab.status_at != null ? ` · ${formatTimestamp(tab.status_at)}` : ""}
              </Text>
            ) : null}
          </View>
        </View>
      </Pressable>
      {/* Outside the Pressable that opens and closes the row. The photos line is
        there from the first frame; only its number can come later. A line that was
        written by the account itself has no photos. */}
      {rowOpen && props.onPhotos && !voided && !notSent && (!tab || tab.kind === "entry") ? (
        <PhotosLine count={facts.photos} onPress={() => props.onPhotos!(entry)} />
      ) : null}
      {view?.compare ? <TallyComparison compare={view.compare} /> : null}
      {/* The answer of the last try. Where the row itself tells a refusal, once is
        enough. */}
      <TallyNotice text={rowOpen && !props.deleted && !lost.length ? props.notice : null} />
      <TallyReasons
        reasons={reasons}
        link={view?.link}
        onLink={() => view?.link && props.onAction?.(entry, view.link)}
        onClose={view?.close ? () => props.onAction?.(entry, view.close!) : undefined}
        closing={props.busyAction === "close"}
      />
      {/* Compact pill CTAs on the row's trailing edge (the shared in-list
        Button: a 34px box whose vertical hitSlop restores the 44pt target;
        see ACTION_HIT_SLOP for why it never reaches sideways). Source order
        is [Reject, Accept] under rowDir + flex-end, so Accept is the
        outermost pill in both scripts. Accept is the black primary, NEVER the
        collect green: green and red mean money direction in this app. */}
      {showReview ? (
        <View
          style={[styles.actions, rowDir(isRTL)]}
          onTouchStart={() => {
            pressedAt.current = Date.now();
            pressDropped.current = props.isScrolling?.() ?? false;
          }}
        >
          <Button
            size="pill"
            variant="secondary"
            icon="close-outline"
            label={editText("reject")}
            wrapLabel
            accessibilityLabel={editText("reject")}
            hitSlop={ACTION_HIT_SLOP}
            loading={props.busyAction === "reject"}
            showLabelWhileLoading
            disabled={!!props.busyAction}
            onPress={() => answer({ action: "reject" })}
          />
          <Button
            size="pill"
            variant="primary"
            icon="checkmark-outline"
            label={editText("accept")}
            wrapLabel
            accessibilityLabel={editText("accept")}
            hitSlop={ACTION_HIT_SLOP}
            loading={props.busyAction === "accept"}
            showLabelWhileLoading
            disabled={!!props.busyAction}
            onPress={() => answer({ action: "accept" })}
          />
        </View>
      ) : null}
      {rowOpen ? (
        <TallyBar
          entry={entry}
          view={view}
          deleted={props.deleted}
          busyAction={props.busyAction}
          onAction={props.onAction}
          isScrolling={props.isScrolling}
        />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  container: { backgroundColor: colors.bgDefault },
  containerOpen: { backgroundColor: colors.bgMuted },
  containerSelected: { backgroundColor: colors.bgSubtle },
  selectionMarkLTR: { marginRight: 12 },
  selectionMarkRTL: { marginLeft: 12 },
  // The opened row's first line: the status pill, centred.
  statusRow: { alignItems: "center", paddingHorizontal: 14, paddingTop: 12 },
  // Neutral on purpose: white, hairline border, body ink. Only the dot is
  // coloured when pending, so the pill never competes with money direction.
  statusPill: {
    maxWidth: "100%",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 22,
    paddingHorizontal: 10,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    backgroundColor: colors.bgDefault,
  },
  // The Dari mockup gives the Persian label two more pixels of pill.
  statusPillRTL: { minHeight: 24 },
  statusDot: {
    width: STATUS_DOT_SIZE,
    height: STATUS_DOT_SIZE,
    borderRadius: STATUS_DOT_SIZE / 2,
    backgroundColor: colors.reviewPending,
  },
  statusText: {
    flexShrink: 1,
    fontSize: 11,
    fontFamily: fonts.sansSemi,
    lineHeight: sansLineHeight(11, 15),
    color: colors.textDefault,
    // Latin only: the label is Persian in Dari, where trackingSafe() zeroes it.
    letterSpacing: 0.2,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  // Under the pill the amount line sits a little closer (12 above the pill
  // already separates the row from the one before it).
  rowUnderStatus: { paddingTop: 10 },
  // Trailing-edge action pills. A child's hitSlop is only reliably
  // hit-tested inside its parent's bounds, so this vertical padding is what
  // keeps the 44pt target: 4 above + the 34px pill + 6 of the 10 below = 44.
  // The pills never shrink, so at very large text sizes the pair WRAPS
  // (Accept drops under Reject, still on the trailing edge) instead of
  // spilling past the card's clipped edge. rowGap 12 is the two 6px vertical
  // slops end to end, so wrapped pills share no touch area either.
  actions: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    alignItems: "center",
    columnGap: 8,
    rowGap: 12,
    paddingHorizontal: 14,
    paddingTop: 4,
    paddingBottom: 10,
  },
  iconWrap: {
    width: 32,
    height: 32,
    borderRadius: radius.sm, // 8, unchanged — the small icon-tile step
    backgroundColor: colors.bgSubtle,
    alignItems: "center",
    justifyContent: "center",
  },
  iconWrapLTR: { marginRight: 12 },
  iconWrapRTL: { marginLeft: 12 },
  voidedTile: { opacity: 0.5 },
  // textMuted, not textSubtle: the strike already says "gone"; the colour
  // only has to stop the number competing with the live ones around it.
  voidedAmount: { textDecorationLine: "line-through", color: colors.textMuted },
  voidedNote: { color: colors.textMuted },
  byName: { fontFamily: fonts.sansSemi, color: colors.textDefault },
  middle: { flex: 1, minWidth: 0 },
  topRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  // Trailing meta: the author chip (fixed) and a timestamp that wraps within
  // the row rather than hiding the date or clock on a narrow screen.
  meta: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 1,
    minWidth: 0,
    maxWidth: "100%",
    justifyContent: "flex-end",
  },
  amountRow: {
    flexDirection: "row",
    alignItems: "baseline",
    flexWrap: "wrap",
    maxWidth: "100%",
    gap: 4,
    flexShrink: 0,
  },
  amount: {
    flexShrink: 1,
    minWidth: 0,
    maxWidth: "100%",
    fontSize: 15,
    // Bold (not semibold) so the number is unmistakably the row's anchor,
    // a clear step above the date beside it.
    fontFamily: fonts.monoBold,
    color: colors.textEmphasis,
  },
  afn: {
    fontSize: 11,
    fontFamily: fonts.sansMedium,
    color: colors.textMuted,
  },
  // 20 holds the arrow, and is the line box the amount beside it already has.
  when: {
    fontSize: 12,
    fontFamily: fonts.sansRegular,
    color: colors.textSubtle,
    lineHeight: sansLineHeight(12, 20),
    flexShrink: 1,
  },
  // Note + cue share one line; the cue trails the single-line (truncating) note.
  // alignItems:'center', NOT 'baseline' — a flex:1 child (the note wrapper)
  // under baseline alignment is mis-measured by Yoga and shoves the trailing
  // cue onto its own line below. This mirrors the proven home PersonRow row
  // (center-aligned, flex:1 text wrapper + trailing amount on one line).
  noteRow: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 5,
    gap: 6,
  },
  note: {
    fontSize: 16,
    fontFamily: fonts.sansRegular,
    color: colors.textDefault,
    lineHeight: sansLineHeight(16, 23),
  },
  // The flex lives on this wrapper (see the collapsed branch), not on the
  // truncating <Text>, so the cue stays inline at the end of the clamped line.
  // minWidth:0 lets it shrink below the note's intrinsic width on every engine.
  noteFlex: { flex: 1, minWidth: 0 },
  noteCount: { position: "absolute", top: 0, left: 0, right: 0, opacity: 0 },
  noteBlock: {
    marginTop: 5,
    fontSize: 16,
    fontFamily: fonts.sansRegular,
    color: colors.textDefault,
    lineHeight: sansLineHeight(16, 23),
  },
  more: {
    fontSize: 12,
    fontFamily: fonts.sansSemi,
    color: colors.textEmphasis,
  },
  // One step quieter than the note (textSubtle, not textDefault): it is
  // provenance, not content, and it must never out-weigh the note it sits
  // under. Every meta line (added by, reviewed by, the rejection reason and
  // hint) shares it and starts at the script's start edge.
  left: {
    marginTop: 2,
    fontSize: 12,
    fontFamily: fonts.sansRegular,
    color: colors.textSubtle,
    lineHeight: sansLineHeight(12, 17),
  },
  // Body ink and semibold: the one line on a closed row that asks for something.
  asks: {
    marginTop: 6,
    fontSize: 12,
    fontFamily: fonts.sansSemi,
    color: colors.textEmphasis,
    lineHeight: sansLineHeight(12, 19),
  },
  byLine: {
    marginTop: 6,
    fontSize: 12,
    fontFamily: fonts.sansRegular,
    color: colors.textSubtle,
    lineHeight: sansLineHeight(12, 17),
  },
});
