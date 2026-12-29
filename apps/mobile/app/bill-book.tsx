import { Ionicons } from "@expo/vector-icons";
import { router as appRouter, useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  FlatList,
  Keyboard,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { BillListHeader } from "../components/BillListHeader";
import { TransactionDates, type TransactionPeriod } from "../components/TransactionDates";
import { BillAttachmentList, useBillFiles } from "../components/BillAttachments";
import { BillEditor } from "../components/BillEditor";
import { Button } from "../components/Button";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { EmptyState } from "../components/EmptyState";
import type { DockScroll } from "../components/HomeTabBar";
import { LoadingSkeleton } from "../components/LoadingSkeleton";
import { NEW_BILL_CLEARANCE, NewBillButton } from "../components/NewBillButton";
import { OptionSheet } from "../components/OptionSheet";
import { RecordActions, recordBarButton, type BarButton } from "../components/RecordActions";
import { RecordQuestion } from "../components/RecordQuestion";
import { ScreenHeader } from "../components/SettingsScreen";
import { ToastHost } from "../components/Toast";
import {
  billAgain,
  billAgainFrom,
  billChangedSince,
  billReasonText,
  billStands,
  canGoNow,
  canRecordAgain,
  deleteBillQuestion,
  deletionRefused,
  dropBillDraft,
  earlierBill,
  forgetRefusal,
  heldBill,
  holdBill,
  keepBothBills,
  openReplacements,
  originalOf,
  readBillDraft,
  refusedReplacements,
  rememberBillSent,
  removeOldBill,
  replacementOf,
  sendNewBill,
  wasBillSent,
  type BillAgain,
} from "../lib/bill-again";
import type { BillReplacementNote } from "../lib/bill-replacement";
import {
  billFailure,
  billNumber,
  billPaperSize,
  billPaperSizes,
  receiptRates,
  billStockMatches,
  canShareBill,
  deletionWaits,
  listBills,
  listedBill,
  type BillPaperSize,
  type BillRow,
} from "../lib/bill-book";
import { billBookCopy } from "../lib/bill-book-copy";
import { outputBill } from "../lib/bill-receipt";
import { useCalendar } from "../lib/calendar";
import { datePresetRange } from "../lib/tally-date-filter";
import { colors } from "../lib/colors";
import { setAppMeta } from "../lib/db";
import { getAccountIdSync, getActiveVaultIdSyncMaybe, getAppMetaSync } from "../lib/db-tx";
import { sayDeleted } from "../lib/deletions";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { editText } from "../lib/edit-text";
import { formatDate } from "../lib/format";
import { goldCheckoutRoute } from "../lib/gold-checkout-intent";
import { getLocale, t } from "../lib/i18n";
import { inventoryCopy, inventoryPreviewCopy } from "../lib/inventory-copy";
import { formatQuantity } from "../lib/inventory-model";
import { usePro } from "../lib/pro";
import { proCopy } from "../lib/pro-copy";
import { isMetal } from "../lib/receipt-method";
import type { RecordQuestion as Question } from "../lib/record-view";
import { lineText } from "../lib/stock-text";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { transactionCopy } from "../lib/transaction-copy";
import { billSubtotal } from "../lib/transaction-model";
import {
  formatTransactionAmount as money,
  needsReview,
  postedSale,
  transactionTime,
  transactionDay,
} from "../lib/transaction-view";
import { useTransactions } from "../lib/transactions";

type Book = ReturnType<typeof useTransactions>;
type Action = "share" | "print" | "remove" | "discard" | "old" | "keep";
type Editing = {
  original?: BillRow;
  /** Opens filled in: Record again. */
  again?: BillAgain;
  /** A bill that was never accepted. It goes when the new one is saved. */
  refused?: BillRow;
  /** The old bill of `again`, which is gone. What was typed is kept under its name. */
  draftOf?: string;
  /** What this form was opened from. It is told until the typed text is used or
   *  thrown away. */
  told?: BillReplacementNote;
};
const amount = (value: number, currency: string) => ltrIsolate(money(value) + " " + currency);
const numbered = (text: string, number: string) => text.replace("{number}", ltrIsolate(number));

export default function BillBookScreen() {
  const params = useLocalSearchParams<{
    id?: string;
    new?: string;
    again?: string;
    /** The bill this one was opened from. */
    from?: string;
    currency?: string;
    date?: string;
  }>();
  const router = useRouter();
  const rtl = useIsRTL();
  const locale = getLocale();
  const c = billBookCopy[locale],
    trans = transactionCopy[locale];
  const book = useTransactions();
  const denied = book.unavailable || (book.ready && !book.canAccessTransactions);
  const back = () => (router.canGoBack() ? router.back() : router.replace("/"));
  return (
    <SafeAreaView style={s.page}>
      {!denied && book.ready && book.vaultId ? (
        <BillBook
          key={JSON.stringify([
            getAccountIdSync(),
            book.vaultId,
            params.id,
            params.new,
            params.again,
          ])}
          vault={book.vaultId}
          book={book}
          id={params.id}
          create={params.new === "1" && !params.id}
          defaults={params}
          back={back}
        />
      ) : (
        <>
          <ScreenHeader title={params.id ? c.bill : c.title} onBack={back} isRTL={rtl} />
          {denied || book.loadingError ? (
            <EmptyState
              title={denied ? trans.unavailable : trans.failed}
              isRTL={rtl}
              action={
                <Button
                  label={t("common.retry")}
                  loading={book.refreshing}
                  onPress={book.refresh}
                />
              }
            />
          ) : (
            <LoadingSkeleton variant="books" style={s.flex} />
          )}
        </>
      )}
    </SafeAreaView>
  );
}

export function BillBookSection({
  book,
  bottomClearance,
  dockScroll,
  onEditorChange,
}: {
  book: Book;
  bottomClearance: number;
  dockScroll?: DockScroll;
  onEditorChange?: (open: boolean) => void;
}) {
  const tx = transactionCopy[getLocale()];
  const rtl = useIsRTL();
  const denied = book.unavailable || (book.ready && !book.canAccessTransactions);
  if (denied || (book.loadingError && !book.ready))
    return (
      <EmptyState
        title={denied ? tx.unavailable : tx.failed}
        isRTL={rtl}
        action={
          <Button label={t("common.retry")} loading={book.refreshing} onPress={book.refresh} />
        }
      />
    );
  if (!book.ready || !book.vaultId) return <LoadingSkeleton variant="books" style={s.flex} />;
  return (
    <BillBook
      book={book}
      vault={book.vaultId}
      create={false}
      defaults={{}}
      bottomClearance={bottomClearance}
      dockScroll={dockScroll}
      onEditorChange={onEditorChange}
    />
  );
}

function BillBook({
  vault,
  book,
  id,
  create,
  defaults,
  back,
  bottomClearance = 0,
  dockScroll,
  onEditorChange,
}: {
  vault: string;
  book: Book;
  id?: string;
  create: boolean;
  defaults: { again?: string; from?: string; currency?: string; date?: string };
  back?: () => void;
  bottomClearance?: number;
  dockScroll?: DockScroll;
  onEditorChange?: (open: boolean) => void;
}) {
  const router = useRouter();
  const rtl = useIsRTL(),
    row = rowDir(rtl),
    dir = textDir(rtl);
  const trailing = { ...dir, textAlign: rtl ? ("left" as const) : ("right" as const) };
  const locale = getLocale();
  const c = billBookCopy[locale],
    trans = transactionCopy[locale];
  const [query, setQuery] = useState("");
  const [editor, setEditor] = useState<Editing | null>(() =>
    create && book.canCreate ? { again: heldBill(vault, defaults.again) ?? undefined } : null,
  );
  const [confirmation, setConfirm] = useState<{
    action: "remove" | "discard" | "old";
    mutation: string;
    /** null: only the changes go, the saved bill stays. */
    question: Question | null;
  } | null>(null);
  const [needGold, setNeedGold] = useState(false);
  // A form of Record again that was begun and not saved.
  const [begun, setBegun] = useState(() => (id ? readBillDraft(vault, id) : null));
  // The old bill has a question of its own. "ask": only if it can go now.
  const [wanted, setWanted] = useState<{ ask: string } | "tell" | null>(null);
  // The server said that the old bill can't go any more.
  const [locked, setLocked] = useState(false);
  const [keepingBoth, setKeepingBoth] = useState(false);
  // The new bill, when the one that never counted could not be put away.
  const [newer, setNewer] = useState<string>();
  const [busy, setBusy] = useState<Action | null>(null);
  const [error, setError] = useState("");
  const acting = useRef(false);
  const mounted = useRef(true);
  const [account] = useState(getAccountIdSync);
  const paperKey = `bill_paper:${account}:${vault}`;
  const [paper, setPaper] = useState(() => billPaperSize(id ? getAppMetaSync(paperKey) : null));
  const [choosingPaper, setChoosingPaper] = useState(false);
  const paperLabel = (size: BillPaperSize) =>
    size === "58mm" || size === "80mm"
      ? `${c.receiptRoll} · ${size.slice(0, 2)} ${c.millimetres}`
      : size;
  const focused = useIsFocused();
  const gold = usePro().active;
  const calendar = useCalendar();
  const [period, setPeriod] = useState<TransactionPeriod>("all");
  const range =
    period === "all" || id
      ? null
      : typeof period === "object"
        ? period
        : datePresetRange(period, Date.now(), calendar);
  const from = range && transactionDay(range.start);
  const to = range && transactionDay(range.end - 1);
  // While a bill is being deleted the page stands still, until it is left.
  const [leaving, setLeaving] = useState<Pick<Book, "rows" | "billNotes"> | null>(null);
  const { rows, billNotes } = leaving ?? book;
  const bills = useMemo(() => {
    const matches = listBills(rows, id ? "" : query);
    if (!from || !to) return matches;
    return matches.filter((bill) => {
      const { date } = listedBill(bill);
      return date >= from && date <= to;
    });
  }, [rows, id, query, from, to]);
  const detail = id ? bills.find((bill) => bill.id === id) : undefined;
  const viewable = !!detail && !detail.deleted && !needsReview(detail);
  // Deleted here, and the server did not accept that: the bill still counts.
  const undeleted = !!detail && deletionRefused(detail);
  const counts = viewable || undeleted;
  const canExport = canShareBill(detail);
  const files = useBillFiles(vault, detail?.id);
  // What moved the goods can only be deleted by somebody who may move them.
  const hasGoods = !!(detail?.stock?.length || detail?.server?.stock?.length);
  const stockLocked = hasGoods && !gold;
  const stockRole = hasGoods && gold && book.canUseInventory === false;
  const deletable = counts && book.canDelete && !stockLocked && !stockRole;
  const editable =
    viewable && book.canEdit && billStockMatches(detail) && !isMetal(detail.currency);
  // Recorded again, and both bills still count.
  const both = useMemo(() => openReplacements(billNotes, rows), [billNotes, rows]);
  const refusals = useMemo(() => refusedReplacements(billNotes, both), [billNotes, both]);
  const refused = counts ? refusals.find((note) => note.originalId === detail.id) : undefined;
  const newBill = counts ? replacementOf(both, detail.id) : undefined;
  // The new one, or a change of it, was not accepted. It comes first.
  const newInReview =
    !!newBill && rows.some((row) => row.id === newBill.replacementId && needsReview(row));
  const oldBill = counts ? both.find((note) => note.replacementId === detail.id) : undefined;
  // The customer's account was settled since then, so both bills stay.
  const bothStay =
    !!newBill &&
    !newInReview &&
    (locked || (!newBill.removal.ok && newBill.removal.reason === "balance_locked"));
  const mayReplace = book.canCreate && book.canDelete;
  const waits = !!detail && deletionWaits(detail);
  // A refreshed or corrected sale needs its own destructive confirmation.
  const confirm =
    confirmation &&
    confirmation.mutation === detail?.mutation_id &&
    (confirmation.action === "discard"
      ? needsReview(detail)
      : deletable && (confirmation.action === "old") === !!newBill)
      ? confirmation
      : null;
  const latest = useRef({ detail, focused, book, deletable, newBill });
  latest.current = { detail, focused, book, deletable, newBill };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // What was typed is kept until the server has the new bill.
  const accepted = newBill?.replacementStatus === "saved" && !newBill.refusal;
  useEffect(() => {
    if (!accepted || !id) return;
    dropBillDraft(vault, id);
    setBegun(null);
  }, [accepted, vault, id]);
  // A new bill that was not taken is told about until this page was seen.
  const seen = useRef(refused);
  if (refused) seen.current = refused;
  useEffect(
    () => () => {
      const note = seen.current;
      if (!note || account !== getAccountIdSync()) return;
      // A draft can outlive its source. Its notice is then the only way back.
      if (note.refusal !== "replacement_conflict" && readBillDraft(vault, note.originalId)) return;
      void forgetRefusal(vault, note).catch(() => {});
    },
    [account, vault],
  );
  const here = () =>
    mounted.current &&
    account === getAccountIdSync() &&
    vault === getActiveVaultIdSyncMaybe();
  const current = () =>
    here() && latest.current.focused && latest.current.book.canAccessTransactions;
  // A form can end while another page is in front. Then the way goes on from here
  // when this page is seen again.
  const [later, setLater] = useState<(() => void) | null>(null);
  const goOnward = (step: () => void) => {
    if (latest.current.focused) step();
    else setLater(() => step);
  };
  useEffect(() => {
    if (!focused || !later) return;
    setLater(null);
    later();
  }, [focused, later]);
  function openBill(bill: string) {
    if (!current() || acting.current) return;
    Keyboard.dismiss();
    router.push({ pathname: "/bill-book", params: id ? { id: bill, from: id } : { id: bill } });
  }
  const standing = (bill?: string) => rows.some((row) => row.id === bill && billStands(row));
  function openRefused(note: BillReplacementNote) {
    if (!current() || acting.current) return;
    // The old bill tells about it, and what was typed goes on from there.
    if (standing(note.originalId)) return openBill(note.originalId);
    const theirs = standing(note.competingReplacementId);
    const typed = theirs ? null : readBillDraft(vault, note.originalId);
    if (typed) {
      if (book.canCreate) setEditor({ again: typed, draftOf: note.originalId, told: note });
      return;
    }
    void forgetRefusal(vault, note).catch(() => {});
    if (theirs) {
      const route = {
        pathname: "/bill-book",
        params: { id: note.competingReplacementId! },
      } as const;
      // Nobody goes back to a page that has no bill.
      return id ? router.replace(route) : router.push(route);
    }
  }
  function openCustomer() {
    const customer = detail?.bill.customer_id;
    if (
      !detail ||
      !customer ||
      !current() ||
      acting.current ||
      latest.current.detail?.mutation_id !== detail.mutation_id
    )
      return;
    router.push({ pathname: "/person/[id]", params: { id: customer, currency: detail.currency } });
  }
  function closeEditor(saved?: string, day?: { replaced?: boolean }) {
    if (!here()) return;
    const { refused, told } = editor ?? {};
    setEditor(null);
    if (id) setBegun(readBillDraft(vault, id));
    if (told && !readBillDraft(vault, told.originalId))
      void forgetRefusal(vault, told).catch(() => {});
    if (saved && day?.replaced && !refused) return setWanted({ ask: saved });
    const route = { pathname: "/bill-book", params: { id: saved } } as const;
    // The page of a bill that never counted goes on to the new one, which leads to
    // the old one while that still counts.
    if (saved && refused && day?.replaced) return goOnward(() => router.replace(route));
    if (saved && refused) return void leaveRefused(refused, saved);
    if (saved && (create || (id && !detail))) goOnward(() => router.replace(route));
    // Seen from another page, the new bill just stands in the list.
    else if (saved && !id) {
      if (latest.current.focused) router.push(route);
    } else if (create) goOnward(() => back?.());
  }
  // It never counted, and its lines are in the new bill now. Left standing, somebody
  // could record it once more.
  async function leaveRefused(refused: BillRow, saved: string) {
    acting.current = true;
    setBusy("discard");
    setError("");
    setLeaving({ rows, billNotes });
    const gone = await book.discard(refused).then(
      () => true,
      () => false,
    );
    acting.current = false;
    if (!here()) return;
    if (gone)
      return goOnward(() =>
        router.replace({ pathname: "/bill-book", params: { id: saved } }),
      );
    setNewer(saved);
    setBusy(null);
    setLeaving(null);
  }
  function ask(action: "remove" | "old" | "discard") {
    if (!detail || !current() || acting.current) return;
    if (action !== "discard" && stockLocked) return setNeedGold(true);
    // What counts now: a change that waits for an answer has not moved anything.
    const sale = action === "discard" ? null : postedSale(detail);
    const counted = sale?.bill ? { ...sale, bill: sale.bill } : undefined;
    setError("");
    setConfirm({
      action,
      mutation: detail.mutation_id,
      question:
        action === "discard" && detail.server
          ? null
          : deleteBillQuestion(detail, counted, {
              sent: wasBillSent(vault, detail.id),
              replaced: action === "old",
            }),
    });
  }
  // The old bill goes only when the new one is safe (lib/bill-replacement.ts).
  async function deleteOld() {
    if (!newBill || !current() || acting.current) return;
    setWanted(null);
    if (stockLocked) return setNeedGold(true);
    if (canGoNow(newBill, book.rows)) return ask("old");
    acting.current = true;
    setBusy("old");
    setError("");
    await sendNewBill(vault);
    if (current()) await latest.current.book.reload().catch(() => {});
    acting.current = false;
    if (!mounted.current) return;
    setBusy(null);
    setWanted("tell");
  }
  useEffect(() => {
    // After a look at another page the rows are read again, and the new bill with them.
    if (!wanted || !focused) return;
    // On return the cached rows can still show the copy before its acknowledgement.
    // Never spend the question on that snapshot or on a different replacement.
    if (wanted !== "tell" && (!newBill || newBill.replacementStatus === "pending")) return;
    setWanted(null);
    if (!newBill || (wanted !== "tell" && wanted.ask !== newBill.replacementId)) return;
    if (canGoNow(newBill, book.rows)) {
      if (deletable && !newBill.refusal) ask("old");
    } else if (wanted === "tell" && !newInReview && !newBill.removal.ok &&
      newBill.replacementStatus !== "pending")
      setError(billReasonText(newBill.removal.reason));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted, newBill, detail, focused]);
  // Both bills stay as they are, and nothing reminds of the old one any more.
  async function keepBoth() {
    setKeepingBoth(false);
    if (!newBill || !current() || acting.current) return;
    acting.current = true;
    setBusy("keep");
    setError("");
    const kept = await keepBothBills(vault, book.billNotes, newBill.originalId).catch(() => false);
    if (current()) await latest.current.book.reload().catch(() => {});
    acting.current = false;
    if (!mounted.current) return;
    setBusy(null);
    if (!kept) setError(trans.saveFailed);
  }
  // Some deletions need a yes from the server first. With internet that takes a
  // moment. Until then the bill counts, so it stays here and says so. `ask`: two bills
  // would count if the server says no, so its answer is always waited for.
  async function onlyWaits(bill: BillRow, ask: boolean) {
    if (!ask && !(await book.stillCounts(bill.id))) return false;
    await sendNewBill(vault);
    await book.reload();
    return book.stillCounts(bill.id);
  }
  async function run(action: Exclude<Action, "keep">) {
    if (
      !current() ||
      acting.current ||
      !detail ||
      latest.current.detail?.mutation_id !== detail.mutation_id
    )
      return;
    if ((action === "remove" || action === "old") && !latest.current.deletable) return;
    if (action === "discard" && !needsReview(latest.current.detail)) return;
    if ((action === "print" || action === "share") && !canShareBill(latest.current.detail)) return;
    acting.current = true;
    setConfirm(null);
    setBusy(action);
    setError("");
    let left = false;
    // Nothing of it counts, so what is discarded is gone.
    const gone = action === "discard" && !detail.server;
    if (action === "remove" || action === "old" || gone)
      setLeaving({ rows, billNotes });
    try {
      const number = billNumber(detail.id, detail.bill);
      const deleted = editText("billDeleted", { number });
      if (action === "remove" || gone) {
        // The new one for an old bill goes on from there, not as a third one.
        const again =
          book.canCreate &&
          !newer &&
          canRecordAgain(detail) &&
          !originalOf(billNotes, rows, detail.id)
            ? !begun
              ? billAgain(detail, rows, files.count > 0)
              : billChangedSince(begun, detail)
                ? billAgainFrom(detail, begun)
                : begun
            : null;
        await (gone ? book.discard(detail) : book.remove(detail));
        if (!gone && (await onlyWaits(detail, undeleted))) return;
        dropBillDraft(vault, detail.id);
        left = current();
        if (left) back?.();
        sayDeleted({ text: deleted, again: again && (() => openAgain(account, vault, again)) });
      } else if (action === "old") {
        const note = latest.current.newBill;
        if (!note) return;
        const result = await removeOldBill(vault, note);
        // One of the two was changed since then: what was just confirmed is deleted.
        if (!result.ok && canGoNow({ ...note, removal: result }, latest.current.book.rows))
          await book.remove(detail);
        else if (!result.ok) {
          if (current()) setError(billReasonText(result.reason));
          return;
        }
        await book.reload();
        if (await onlyWaits(detail, true)) return;
        dropBillDraft(vault, detail.id);
        left = current();
        // Somebody who came from the new bill goes back to it.
        if (left && defaults.from === note.replacementId) back?.();
        else if (left)
          router.replace({ pathname: "/bill-book", params: { id: note.replacementId } });
        sayDeleted({ text: deleted });
      } else if (action === "discard") {
        // The bill as it was saved stands here again.
        await book.discard(detail);
      } else {
        await outputBill(
          action,
          vault,
          detail,
          () =>
            current() &&
            canShareBill(latest.current.detail) &&
            latest.current.detail.mutation_id === detail.mutation_id,
          paper,
        );
        rememberBillSent(vault, detail.id);
      }
    } catch (reason) {
      const failure = billFailure(reason);
      if (action === "old" && failure === "balanceLocked" && !undeleted) setLocked(true);
      else if (current())
        setError(
          failure
            ? c[failure]
            : action === "print" || action === "share"
              ? c.failed
              : trans.saveFailed,
        );
    } finally {
      acting.current = false;
      if (mounted.current && !left) {
        setBusy(null);
        setLeaving(null);
      }
    }
  }
  const createBill = () => {
    if (current() && latest.current.book.canCreate) {
      Keyboard.dismiss();
      setEditor({});
    }
  };
  const editorAllowed =
    editor &&
    (editor.original
      ? editor.again
        ? mayReplace && (viewable || !!editor.refused)
        : editable
      : book.canCreate);
  useEffect(() => {
    if (!editorAllowed || !onEditorChange) return;
    onEditorChange(true);
    return () => onEditorChange(false);
  }, [!!editorAllowed, onEditorChange]);
  // The form goes by itself when its old bill does. What was typed is kept.
  useEffect(() => {
    if (editorAllowed || !editor) return;
    setEditor(null);
    if (id) setBegun(readBillDraft(vault, id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!editorAllowed]);
  // The bar and, if something is missing or waiting, one line why.
  let start: BarButton | null = null;
  let end: BarButton | null = null;
  let why = "";
  if (detail) {
    const about = numbered(c.numbered, billNumber(detail.id, detail.bill));
    const off = { about, disabled: !!busy };
    const removing = busy === "remove" || busy === "old" || busy === "discard";
    const remove = (press: () => void) =>
      recordBarButton({ action: "delete" }, press, { ...off, busy: removing });
    const open = (bill: string, number: string) =>
      recordBarButton({ action: "openBill", values: { number: { text: number } } }, () => openBill(bill), {
        disabled: !!busy,
      });
    const saved = newer && rows.find((row) => row.id === newer);
    if (undeleted) {
      why = c.deleteRefused;
      start = {
        label: editText("keep"),
        icon: "arrow-undo-outline",
        disabled: !!busy,
        onPress: () => void run("discard"),
      };
      if (book.canDelete && !stockRole)
        end = remove(() => (newBill ? void deleteOld() : ask("remove")));
    } else if (saved && saved.bill) {
      const number = billNumber(saved.id, saved.bill);
      why = numbered(c.newSaved, number);
      start = open(saved.id, number);
      end = remove(() => ask("discard"));
    } else if (needsReview(detail)) {
      why =
        detail.posting?.refusal === "credit_limit_exceeded"
          ? c.creditLimit
          : detail.posting?.refusal === "bill_requires_private_customer"
            ? c.sharedHint
            : detail.status === "blocked"
              ? trans.blockedHint
              : trans.conflictHint;
      if (detail.server)
        end = {
          label: c.discard,
          icon: "arrow-undo-outline",
          disabled: !!busy,
          busy: removing,
          onPress: () => ask("discard"),
        };
      else {
        // A new bill for an old one stays that: the old one is still told about.
        const original = mayReplace ? originalOf(billNotes, rows, detail.id) : undefined;
        const from = billNotes.find((note) => note.replacementId === detail.id);
        if (book.canCreate && canRecordAgain(detail))
          start = recordBarButton(
            { action: "recordAgain" },
            () =>
              setEditor({
                original,
                again: {
                  ...billAgain(detail, rows, files.count > 0),
                  // Its lines are those of the old bill as it was then.
                  of: from?.originalMutationId ?? original?.mutation_id,
                },
                refused: detail,
              }),
            off,
          );
        end = remove(() => ask("discard"));
      }
    } else if (waits) why = detail.posting?.deferred ? c.deleteWaits : c.deletePending;
    else if (newBill) {
      why = newInReview
        ? numbered(c.newFirst, newBill.replacementNumber)
        : bothStay
          ? c.bothStay
          : newBill.refusal
            ? refusedText(newBill, rows)
            : newBill.replacementStatus === "pending"
              ? c.newWaiting
              : editText("againLeft");
      start = open(newBill.replacementId, newBill.replacementNumber);
      if (bothStay)
        end = {
          label: c.keepBoth,
          icon: "checkmark-outline",
          disabled: !!busy,
          busy: busy === "keep",
          onPress: () => setKeepingBoth(true),
        };
      else if (book.canDelete && !stockRole && !newInReview)
        end = remove(() => void deleteOld());
    } else {
      const goOn = mayReplace && refused?.refusal !== "replacement_conflict" ? begun : null;
      const earlier =
        refused?.refusal === "replacement_source_alive"
          ? earlierBill(billNotes, rows, detail.id)
          : undefined;
      if (earlier) start = open(earlier.id, billNumber(earlier.id, earlier.bill));
      else if (goOn)
        start = recordBarButton(
          { action: "goOn" },
          () => setEditor({ original: detail, again: goOn }),
          off,
        );
      else if (editable)
        start = recordBarButton({ action: "edit" }, () => setEditor({ original: detail }), off);
      if (book.canDelete && !stockRole) end = remove(() => ask("remove"));
      if (refused) why = refusedText(refused, rows);
      else if (goOn)
        why = billChangedSince(goOn, detail) ? c.againChanged : editText("againOpen");
      else if (!book.canEdit && !book.canDelete)
        why = editText("whyView", { owner: editText("ownerWord") });
      else if (book.canEdit && !billStockMatches(detail)) why = c.unmatchedStock;
      else if (book.canDelete && stockRole) why = inventoryCopy[locale].readOnly;
    }
  }
  const listClearance = bottomClearance + (book.canCreate ? NEW_BILL_CLEARANCE : 0);
  return (
    <>
      {back && (
        <ScreenHeader
          title={
            detail
              ? numbered(c.numbered, billNumber(detail.id, detail.bill))
              : id
                ? c.bill
                : c.title
          }
          isRTL={rtl}
          onBack={back}
          backDisabled={!!busy}
        />
      )}
      {(book.syncWarning || book.loadingError) && (
        <Pressable accessibilityRole="button" style={s.banner} onPress={book.refresh}>
          <Text style={[s.hint, dir]}>{book.loadingError ? trans.failed : trans.syncFailed}</Text>
        </Pressable>
      )}
      {id ? (
        detail ? (
          <>
            <ScrollView style={s.flex} contentContainerStyle={s.detail}>
              {oldBill && (
                <Notice
                  text={numbered(c.oldCounts, oldBill.originalNumber)}
                  disabled={!!busy}
                  onPress={() => openBill(oldBill.originalId)}
                />
              )}
              <BillReceipt
                bill={undeleted ? listedBill(detail) : detail}
                online={book.onlineAccount}
              />
              {viewable && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={c.paperSize}
                  accessibilityValue={{ text: paperLabel(paper) }}
                  accessibilityState={{ expanded: choosingPaper, disabled: !!busy || !canExport }}
                  disabled={!!busy || !canExport}
                  style={({ pressed }) => [s.paperChoice, row, pressed && s.pressed]}
                  onPress={() => setChoosingPaper(true)}
                >
                  <Ionicons name="document-outline" size={19} color={colors.textDefault} />
                  <Text style={[s.label, dir]}>{c.paperSize}</Text>
                  <Text style={[s.title, s.flex, trailing]}>{paperLabel(paper)}</Text>
                  <Ionicons name="chevron-down" size={16} color={colors.textSubtle} />
                </Pressable>
              )}
              {detail.bill.customer_id && (
                <Button
                  disabled={!!busy}
                  label={c.account}
                  icon="person-outline"
                  variant="secondary"
                  onPress={openCustomer}
                />
              )}
              <BillAttachmentList files={files} />
            </ScrollView>
            <OptionSheet
              visible={choosingPaper && canExport && focused}
              title={c.paperSize}
              description={c.paperHint}
              isRTL={rtl}
              selected={paper}
              options={billPaperSizes.map((key) => ({ key, label: paperLabel(key) }))}
              onDismiss={() => setChoosingPaper(false)}
              onSelect={(key) => {
                setChoosingPaper(false);
                if (!current() || acting.current || !canShareBill(latest.current.detail)) return;
                const size = billPaperSize(key);
                setPaper(size);
                void setAppMeta(paperKey, size).catch(() => {});
              }}
            />
            {/* There from the first frame, and it stays while the bill scrolls. */}
            <View style={s.footer} testID="bill-footer">
              {!!why && <Text style={[s.hint, dir]}>{why}</Text>}
              {!!error && (
                <Text accessibilityLiveRegion="polite" style={[s.hint, s.failed, dir]}>
                  {error}
                </Text>
              )}
              {viewable && (
                <View style={[s.outputs, row]}>
                  <View style={s.flex}>
                    <Button
                      fullWidth
                      label={c.print}
                      icon="print-outline"
                      variant="secondary"
                      disabled={!!busy || !canExport}
                      loading={busy === "print"}
                      onPress={() => run("print")}
                    />
                  </View>
                  <View style={s.flex}>
                    <Button
                      fullWidth
                      label={c.share}
                      icon="share-outline"
                      variant="secondary"
                      disabled={!!busy || !canExport}
                      loading={busy === "share"}
                      onPress={() => run("share")}
                    />
                  </View>
                </View>
              )}
              <RecordActions place="inside" start={start} end={end} testID="bill-bar" />
            </View>
            <RecordQuestion
              question={confirm?.question ?? null}
              onKeep={() => setConfirm(null)}
              onConfirm={() => {
                if (confirm?.question) void run(confirm.action);
              }}
            />
            <ConfirmDialog
              visible={!!confirm && !confirm.question}
              destructive
              title={trans.discardTitle}
              description={trans.discardBody}
              confirmLabel={c.discard}
              cancelLabel={editText("keep")}
              onCancel={() => setConfirm(null)}
              onConfirm={() => {
                if (confirm && !confirm.question) void run(confirm.action);
              }}
            />
            <ConfirmDialog
              visible={keepingBoth && bothStay && focused}
              title={c.keepBothTitle}
              description={
                newBill &&
                numbered(c.keepBothBody, newBill.originalNumber).replace(
                  "{new}",
                  ltrIsolate(newBill.replacementNumber),
                )
              }
              confirmLabel={c.keepBoth}
              onCancel={() => setKeepingBoth(false)}
              onConfirm={() => void keepBoth()}
            />
            <ConfirmDialog
              visible={needGold}
              stacked
              title={proCopy().title}
              description={c.deleteGold}
              confirmLabel={inventoryPreviewCopy[locale].upgrade}
              onCancel={() => setNeedGold(false)}
              onConfirm={() => {
                setNeedGold(false);
                if (current() && !gold) router.push(goldCheckoutRoute());
              }}
            />
          </>
        ) : book.fresh === false ? (
          // It may have been saved a moment ago, after these rows were read.
          <LoadingSkeleton variant="books" style={s.flex} />
        ) : (
          <MissingBill
            note={refusals.find((note) => note.originalId === id)}
            rows={rows}
            typed={!!begun && book.canCreate}
            onOpen={openRefused}
            onGoOn={() => {
              if (begun && current()) setEditor({ again: begun, draftOf: id });
            }}
          />
        )
      ) : (
        <View style={s.flex}>
          <FlatList
            {...dockScroll}
            data={bills}
            keyExtractor={(item) => item.id}
            contentContainerStyle={[s.list, { paddingBottom: space.xl + listClearance }]}
            scrollIndicatorInsets={{ bottom: listClearance }}
            refreshing={book.refreshing}
            onRefresh={book.refresh}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            automaticallyAdjustKeyboardInsets
            ListHeaderComponent={
              !!(bills.length || refusals.length || query || range) ? (
                <View style={s.listHeader}>
                  {both.map((note) => (
                    <Notice
                      key={note.originalId}
                      text={numbered(c.oldCounts, note.originalNumber)}
                      onPress={() => openBill(note.originalId)}
                    />
                  ))}
                  {refusals.map((note) => (
                    <Notice
                      key={note.originalId}
                      text={refusedText(note, rows)}
                      onPress={() => openRefused(note)}
                    />
                  ))}
                  <TransactionDates value={period} onChange={setPeriod} />
                  <BillListHeader bills={bills} />
                  <View style={[s.search, s.row, row]}>
                    <Ionicons name="search-outline" size={20} color={colors.textMuted} />
                    <TextInput
                      accessibilityLabel={c.search}
                      placeholder={c.search}
                      placeholderTextColor={colors.textMuted}
                      style={[s.input, s.flex, dir]}
                      value={query}
                      onChangeText={setQuery}
                      maxLength={150}
                      returnKeyType="search"
                    />
                    {!!query && (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t("person.search.clear")}
                        style={s.clear}
                        onPress={() => setQuery("")}
                      >
                        <Ionicons name="close-circle" size={20} color={colors.textMuted} />
                      </Pressable>
                    )}
                  </View>
                </View>
              ) : undefined
            }
            ListEmptyComponent={
              <EmptyState
                icon="receipt-outline"
                isRTL={rtl}
                title={query || range ? c.noMatches : c.empty}
                subtitle={!query && !range && book.canCreate ? c.intro : undefined}
              />
            }
            renderItem={({ item: draft }) => {
              const item = listedBill(draft);
              return (
                <Pressable
                  accessibilityRole="button"
                  style={({ pressed }) => [s.listRow, s.row, row, pressed && s.pressed]}
                  onPress={() => openBill(draft.id)}
                >
                  <View style={s.flex}>
                    <Text style={[s.title, dir]} numberOfLines={2}>
                      {bidiIsolate(item.bill.customer || c.cash)}
                    </Text>
                    <View style={[s.metadata, row]}>
                      <Text style={[s.hint, dir]}>
                        {ltrIsolate("#" + billNumber(item.id, item.bill))}
                      </Text>
                      <Text style={[s.hint, dir]}>{formatDate(transactionTime(item.date))}</Text>
                    </View>
                    {needsReview(draft) ? (
                      <Text style={[s.hint, dir]}>{trans.review}</Text>
                    ) : (
                      deletionWaits(draft) ? (
                        <Text style={[s.hint, dir]}>{c.deletePending}</Text>
                      ) : draft.posting?.deferred && <Text style={[s.hint, dir]}>{trans.pending}</Text>
                    )}
                  </View>
                  <View style={s.listAmounts}>
                    <Text numberOfLines={1} adjustsFontSizeToFit style={[s.money, trailing]}>
                      {amount(item.amount_minor, item.currency)}
                    </Text>
                    {item.bill.paid_minor < item.amount_minor && (
                      <Text style={[s.hint, trailing]}>
                        {c.due} {ltrIsolate(money(item.amount_minor - item.bill.paid_minor))}
                      </Text>
                    )}
                  </View>
                  <Ionicons
                    name={rtl ? "chevron-back" : "chevron-forward"}
                    color={colors.textMuted}
                    size={17}
                  />
                </Pressable>
              );
            }}
          />
          {book.canCreate && !editorAllowed && (
            <NewBillButton onPress={createBill} bottomClearance={bottomClearance} />
          )}
          {back && focused && book.canCreate && !editorAllowed && (
            <ToastHost bottom={listClearance + space.md} />
          )}
        </View>
      )}
      {editorAllowed && (
        <BillEditor
          vault={vault}
          book={book}
          original={editor.original}
          again={editor.again}
          draftOf={editor.draftOf}
          close={closeEditor}
          initialCurrency={create ? defaults.currency : undefined}
          initialDate={create ? defaults.date : undefined}
        />
      )}
    </>
  );
}

/** Why the new bill is not in the book, and what comes first. */
function refusedText(note: BillReplacementNote, rows: Book["rows"]) {
  const c = billBookCopy[getLocale()];
  if (note.refusal === "changed") return numbered(c.newRefused, note.replacementNumber);
  const find = (bill?: string) => rows.find((row) => row.id === bill && billStands(row));
  if (note.refusal === "replacement_source_alive") {
    const earlier = find(note.blockingSourceId);
    const text = numbered(c.newNotTaken, note.replacementNumber);
    return earlier?.bill
      ? text + " " + numbered(c.deleteFirst, billNumber(earlier.id, earlier.bill))
      : text;
  }
  return numbered(
    find(note.competingReplacementId) ? c.newTaken : c.newTakenGone,
    note.originalNumber,
  );
}

/** The old bill is gone. If a new one was written for it here and not taken, or a form
 *  was begun, this page says so and leads on. */
function MissingBill({
  note,
  rows,
  typed,
  onOpen,
  onGoOn,
}: {
  note?: BillReplacementNote;
  rows: Book["rows"];
  typed: boolean;
  onOpen: (note: BillReplacementNote) => void;
  onGoOn: () => void;
}) {
  const rtl = useIsRTL();
  const other =
    note && rows.find((row) => row.id === note.competingReplacementId && !row.deleted);
  const label = other
    ? editText("openBill", { number: billNumber(other.id, other.bill) })
    : typed
      ? editText("goOn")
      : null;
  return (
    <EmptyState
      title={note ? refusedText(note, rows) : billBookCopy[getLocale()].missing}
      isRTL={rtl}
      action={
        label && (
          <Button
            label={label}
            variant="secondary"
            onPress={() => (note ? onOpen(note) : onGoOn())}
          />
        )
      }
    />
  );
}

// The message outlives the page it was said on.
function openAgain(account: string | null, vault: string, again: BillAgain) {
  if (getAccountIdSync() !== account || getActiveVaultIdSyncMaybe() !== vault) return;
  appRouter.push({
    pathname: "/bill-book",
    params: { new: "1", again: holdBill(vault, again) },
  });
}

/** Two bills count, or a new one was not taken: the line that leads there. */
function Notice({
  text,
  disabled,
  onPress,
}: {
  text: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  const rtl = useIsRTL();
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [s.notice, rowDir(rtl), pressed && s.pressed]}
    >
      <Ionicons name="receipt-outline" size={19} color={colors.payText} />
      <Text style={[s.label, s.flex, s.failed, textDir(rtl)]}>{text}</Text>
      <Ionicons
        name={rtl ? "chevron-back" : "chevron-forward"}
        size={17}
        color={colors.payText}
      />
    </Pressable>
  );
}

function BillReceipt({ bill, online }: { bill: BillRow; online: boolean }) {
  const rtl = useIsRTL(),
    row = rowDir(rtl),
    dir = textDir(rtl);
  const locale = getLocale();
  const c = billBookCopy[locale],
    trans = transactionCopy[locale];
  const { items, customer, discount_minor, paid_minor } = bill.bill;
  const due = bill.amount_minor - paid_minor;
  const totals = [
    [c.subtotal, billSubtotal(items)],
    [c.discount, discount_minor],
    [c.total, bill.amount_minor],
    [c.paid, paid_minor],
    [c.due, due],
  ] as const;
  return (
    <View style={s.paper}>
      <View style={[s.row, row]}>
        <Text style={[s.label, s.flex, dir]}>
          {ltrIsolate("#" + billNumber(bill.id, bill.bill))}
        </Text>
        <Text style={[s.hint, dir]}>{formatDate(transactionTime(bill.date))}</Text>
      </View>
      <Text style={[s.name, dir]}>{bidiIsolate(customer || c.walkIn)}</Text>
      {!!bill.note && <Text style={[s.hint, dir]}>{bidiIsolate(bill.note)}</Text>}
      {bill.status !== "saved" && (
        <Text style={[s.hint, dir]}>
          {bill.status === "pending" && !online ? trans.local : trans[bill.status]}
        </Text>
      )}
      {bill.posting?.deferred && !bill.deleted && !needsReview(bill) && (
        <Text style={[s.hint, dir]}>{c.deferred}</Text>
      )}
      {items.map((item, index) => (
        <View style={[s.line, s.row, row]} key={index}>
          <View style={s.flex}>
            <Text style={[s.label, dir]}>{bidiIsolate(item.name)}</Text>
            <Text style={[s.hint, dir]}>
              {item.size
                ? lineText(locale, undefined, item) + " × " + ltrIsolate(money(item.unit_minor))
                : ltrIsolate(formatQuantity(item.qty_milli) + " × " + money(item.unit_minor))}
              {item.product_id ? " · " + inventoryCopy[locale].stockOut : ""}
            </Text>
          </View>
          <Text style={s.money}>{ltrIsolate(money(billSubtotal([item])))}</Text>
        </View>
      ))}
      {receiptRates(bill).map((rate) => (
        <Text key={rate} style={[s.hint, dir]}>{ltrIsolate(rate)}</Text>
      ))}
      <View style={s.summary}>
        {totals.map(([label, value]) => (
          <View key={label} style={[s.row, row]}>
            <Text style={[s.flex, dir, label === c.total ? s.title : s.label]}>{label}</Text>
            <Text
              numberOfLines={1}
              adjustsFontSizeToFit
              style={[s.money, s.value, label === c.total && s.large]}
            >
              {amount(value, bill.currency)}
            </Text>
          </View>
        ))}
      </View>
      {due > 0 && !bill.posting?.deferred && !needsReview(bill) && (
        <Text style={[s.hint, dir]}>{bill.bill.customer_id ? c.posted : c.noDebt}</Text>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  flex: { flex: 1 },
  row: { alignItems: "center", gap: space.md },
  banner: { padding: space.md, backgroundColor: colors.bgMuted },
  list: { paddingHorizontal: space.lg },
  listHeader: { paddingTop: space.md, gap: space.sm },
  listRow: {
    paddingVertical: space.lg,
    borderBottomColor: colors.borderDefault,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  listAmounts: { maxWidth: "43%", gap: space.xs },
  metadata: { flexWrap: "wrap", columnGap: space.sm },
  title: { ...typography.labelBold, color: colors.textEmphasis },
  name: { ...typography.heading, color: colors.textEmphasis },
  label: { ...typography.label, color: colors.textDefault },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  money: { ...typography.numRow, color: colors.textEmphasis },
  value: { maxWidth: "66%" },
  large: { fontSize: 18, lineHeight: 25 },
  search: {
    backgroundColor: colors.bgMuted,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    marginVertical: space.md,
  },
  input: { ...typography.body, color: colors.textDefault, minHeight: TOUCH_MIN },
  clear: {
    minHeight: TOUCH_MIN,
    minWidth: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
  },
  footer: {
    paddingHorizontal: space.xl,
    paddingVertical: 10,
    gap: space.sm,
    backgroundColor: colors.bgDefault,
    borderTopColor: colors.borderSubtle,
    borderTopWidth: 1,
  },
  outputs: { gap: space.sm },
  failed: { color: colors.payText },
  notice: {
    minHeight: TOUCH_MIN,
    alignItems: "center",
    gap: space.sm,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    backgroundColor: colors.payBg,
  },
  paperChoice: {
    alignItems: "center",
    minHeight: TOUCH_MIN,
    gap: space.sm,
    paddingVertical: space.sm,
  },
  pressed: { backgroundColor: colors.bgSubtle },
  detail: { padding: space.lg, gap: space.md },
  paper: {
    padding: space.lg,
    gap: space.md,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.lg,
  },
  line: {
    paddingTop: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderDefault,
  },
  summary: {
    paddingTop: space.md,
    gap: space.md,
    borderTopWidth: 1,
    borderTopColor: colors.borderDefault,
  },
});
