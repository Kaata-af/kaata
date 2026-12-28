// Everything that ever moved one product. A tap opens a line in place: where it came
// from, and what can still be done about it (StockLineDetails).
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { captureCurrentSession } from "../../lib/auth";
import { billNumber } from "../../lib/bill-book";
import { billBookCopy } from "../../lib/bill-book-copy";
import { undoAdjustQuestion } from "../../lib/book-questions";
import { colors } from "../../lib/colors";
import { getCurrencyLabel } from "../../lib/currency";
import { unarchivePerson } from "../../lib/db";
import { sayDeleted } from "../../lib/deletions";
import { bidiIsolate, ltrIsolate } from "../../lib/direction";
import { amountText, editText } from "../../lib/edit-text";
import { formatDate } from "../../lib/format";
import { t } from "../../lib/i18n";
import { inventoryCopy } from "../../lib/inventory-copy";
import type { Movement, Product } from "../../lib/inventory-model";
import type { InventoryReportKind } from "../../lib/inventory-report";
import { inventoryReportCopy } from "../../lib/inventory-report-copy";
import { undoInventoryAdjustment } from "../../lib/inventory-undo";
import { closingQuantities, stockProblem } from "../../lib/inventory-view";
import { sayStockUndo } from "../../lib/product-list";
import type { RecordQuestion as Question } from "../../lib/record-view";
import { seenCurrencies } from "../../lib/seen-before";
import { balanceText, changeText, moneyText, say } from "../../lib/stock-text";
import { space, TOUCH_MIN, typography } from "../../lib/tokens";
import { transactionCopy } from "../../lib/transaction-copy";
import { transactionTime } from "../../lib/transaction-view";
import type { BookTransaction } from "../../lib/transactions";
import { useOpenedLines } from "../../lib/use-opened-lines";
import { BookLine } from "../BookLine";
import type { Inventory } from "../InventoryControls";
import { SheetFlatList } from "../PageSheet";
import { ProtectedModal } from "../ProtectedModal";
import { RecordQuestion } from "../RecordQuestion";
import { ScreenHeader } from "../SettingsScreen";
import { useSheetMotionPreference } from "../SheetBackdrop";
import { SheetSurface } from "../SheetSurface";
import { StockLineDetails, type StockLineActions, type UndoOutcome } from "../StockLine";
import { queuePendingToast, ToastHost } from "../Toast";
import { TransactionEditor } from "../TransactionEditor";
import { p, useLocaleText } from "./parts";

export const changeKey = (movement: Movement) => movement.kind + ":" + movement.id;

/** "Bill #12", "Purchase", "Stock correction": what the change was. */
export function changeTitle(movement: Movement, locale: "fa" | "en" | "ps") {
  // It carries the reason of the change that it undid: "Broken, + 1 tray" would be wrong.
  if (movement.undoesAdjustmentId)
    return editText("undoOf", { what: movement.note || inventoryCopy[locale].adjustment });
  if (movement.bill)
    return (
      billBookCopy[locale].bill +
      " " +
      ltrIsolate("#" + (movement.billNumber ?? billNumber(movement.id)))
    );
  return movement.kind === "sale" || movement.kind === "purchase"
    ? transactionCopy[locale][movement.kind]
    : inventoryCopy[locale][movement.kind];
}

/** What is still open about it: waiting, not accepted, or taken back since. */
export function changeStatus(movement: Movement, locale: "fa" | "en" | "ps", online: boolean) {
  if (movement.undoneByAdjustmentId) return editText("statusUndone");
  if (movement.status === "saved") return undefined;
  const tx = transactionCopy[locale];
  return movement.status === "pending" && !online ? tx.local : tx[movement.status];
}

export function HistorySheet({
  product,
  inventory,
  history,
  start,
  manageLocked,
  onCorrect,
  onReview,
  onUpgrade,
  onReport,
  onLeave,
  close,
  children,
}: {
  product: Product;
  /** Without it this is the example shop: lines to look at. */
  inventory?: Inventory;
  history: Movement[];
  /** The line that was tapped on the product's page. */
  start?: string;
  manageLocked: boolean;
  onCorrect: () => void;
  onReview: () => void;
  onUpgrade: () => void;
  onReport: (kind: InventoryReportKind) => void;
  /** Closes every sheet of the product first. */
  onLeave: (go: () => void) => void;
  close: () => void;
  children?: ReactNode;
}) {
  const router = useRouter();
  const { c, rtl, row, dir, locale } = useLocaleText();
  const reduced = useSheetMotionPreference();
  const reports = inventoryReportCopy[locale];
  const lines = useOpenedLines<Movement>({ scope: product.id });
  const openFirst = useRef(start);
  useEffect(() => {
    if (openFirst.current) lines.toggle(openFirst.current);
    openFirst.current = undefined;
    // Only the line this sheet was opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Without the sales the lines don't add up to what is left.
  const whole = !inventory || inventory.canAccessTransactions;
  const balances = useMemo(
    () => (whole ? closingQuantities(product, history) : []),
    [whole, product, history],
  );
  const online = inventory?.onlineAccount ?? false;
  const manage = !!inventory?.canManage && !stockProblem(product);

  const [transaction, setTransaction] = useState<BookTransaction | null>(null);
  // Asked about the change as it stood on the page then.
  const [question, setQuestion] = useState<{ asked: Question; undo: Movement } | null>(null);
  // What one line is doing. The page stays usable: undoing needs the network.
  const [acting, setActing] = useState<string | null>(null);
  // `stock` only where the answer was about the stock as it stood then.
  const [outcomes, setOutcomes] = useState<
    ReadonlyMap<string, { outcome: UndoOutcome; stock: string | null }>
  >(new Map());
  const working = useRef(false);
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  useEffect(() => {
    if (!manage) setQuestion(null);
  }, [manage]);
  const current = useRef(inventory);
  current.current = inventory;

  const stockNow = () =>
    JSON.stringify([
      product.on_hand_milli,
      history.map(({ kind, id, delta_milli, date, status }) => [
        kind,
        id,
        delta_milli,
        date,
        status,
      ]),
    ]);
  const readStock = useRef(stockNow);
  readStock.current = stockNow;
  const aboutStock = [...outcomes.values()].some(({ stock }) => stock !== null);
  const stock = useMemo(
    () => (aboutStock ? stockNow() : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [aboutStock, product.on_hand_milli, history],
  );
  /** "Not enough left" is true until something is added or taken out. */
  const outcomeOf = (id: string) => {
    const last = outcomes.get(id);
    return last && (last.stock === null || last.stock === stock) ? last.outcome : undefined;
  };
  /** Undoing a change that brought goods in takes them out again, on every day since. */
  const tooLittle = (m: Movement) =>
    m.delta_milli > 0 &&
    (product.on_hand_milli < m.delta_milli ||
      history.some((later, at) => {
        const closing = balances[at];
        return closing != null && later.date >= m.date && closing < m.delta_milli;
      }));

  async function undo(m: Movement) {
    const vault = inventory?.vaultId;
    const record = inventory?.records.find((r) => r.kind === "adjustment" && r.id === m.id);
    if (!vault || !record || working.current || !manage) return;
    working.current = true;
    setActing(m.id);
    const sayLater = sayStockUndo(vault, product.name);
    // A refresh may arrive while the server is deciding about the old stock.
    const requestedStock = readStock.current();
    let outcome: UndoOutcome;
    try {
      const session = await captureCurrentSession();
      const result = await undoInventoryAdjustment(session, vault, m.id, record.revision);
      outcome = result.ok || result.reason === "already_undone" ? "done" : result.reason;
    } catch {
      outcome = "unavailable";
    }
    working.current = false;
    if (!shown.current) return sayLater(outcome);
    setActing(null);
    const seen =
      outcome === "negative_stock" || outcome === "not_available_yet" ? requestedStock : null;
    setOutcomes((old) => new Map(old).set(m.id, { outcome, stock: seen }));
    if (outcome === "pro_required") onUpgrade();
  }

  const actions: StockLineActions = {
    openBill: (m) => {
      const now = current.current;
      if (now?.canAccessTransactions && now.movements.some((x) => x.bill && x.id === m.id))
        onLeave(() => router.push({ pathname: "/bill-book", params: { id: m.id } }));
    },
    openTransaction: (m) =>
      setTransaction(current.current?.book.rows.find((item) => item.id === m.id) ?? null),
    openTally: ({ personId, currency }, m) =>
      onLeave(() =>
        router.push({ pathname: "/person/[id]", params: { id: personId, entry: m.id, currency } }),
      ),
    bringCustomerBack: async (tally, m, read) => {
      const vault = inventory?.vaultId;
      if (!vault || working.current || !inventory.isCurrent()) return;
      working.current = true;
      setActing(m.id);
      try {
        const before = read();
        if (!before?.removed || before.personId !== tally.personId) {
          queuePendingToast(editText("changedSince"), "error");
          return;
        }
        await unarchivePerson(tally.personId, vault);
        // It answers nothing, also where another phone was faster or the link is gone.
        if (!inventory.isCurrent()) return;
        const now = read();
        if (!now || now.personId !== tally.personId)
          queuePendingToast(editText("changedSince"), "error");
        else if (now.removed) queuePendingToast(t("peopleRemoved.restoreFailed"), "error");
        else
          queuePendingToast(
            t("peopleRemoved.restoredToast", { name: bidiIsolate(now.name) }),
            "success",
          );
      } catch {
        if (inventory.isCurrent()) queuePendingToast(t("peopleRemoved.restoreFailed"), "error");
      } finally {
        working.current = false;
        if (shown.current) setActing(null);
      }
    },
    adjust: onCorrect,
    undo: (m) =>
      setQuestion({
        asked: undoAdjustQuestion(
          changeText(locale, product, m),
          balanceText(locale, product, product.on_hand_milli - m.delta_milli),
          m.date,
          m.note,
        ),
        undo: m,
      }),
    review: onReview,
    upgrade: onUpgrade,
    signIn: () => onLeave(() => router.push("/sign-in")),
  };

  return (
    <ProtectedModal
      sheet={question ? "locked" : "dismissible"}
      visible
      animationType={reduced ? "none" : "slide"}
      onRequestClose={close}
      over={
        <>
          {inventory && transaction && (
            <TransactionEditor
              book={{
                ...inventory.book,
                // The line leaves the stock history, so a message says that it worked.
                remove: async (tx: BookTransaction) => {
                  const id = await inventory.book.remove(tx);
                  const amount = amountText(tx.amount_minor, tx.currency);
                  sayDeleted({ text: editText("deleted", { amount }) });
                  return id;
                },
              }}
              original={transaction}
              currency={transaction.currency}
              enabled={
                (inventory.vaultId && seenCurrencies(inventory.vaultId)) || [transaction.currency]
              }
              close={() => setTransaction(null)}
            />
          )}
          <RecordQuestion
            question={question?.asked ?? null}
            onKeep={() => setQuestion(null)}
            onConfirm={() => {
              setQuestion(null);
              if (question) void undo(question.undo);
            }}
          />
          {children}
        </>
      }
    >
      <SheetSurface fullScreen style={p.page}>
        <ScreenHeader title={c.history} isRTL={rtl} onBack={close} />
        <View style={p.grow}>
          <SheetFlatList
            {...lines.scroll}
            ref={lines.list}
            style={p.grow}
            data={history}
            keyExtractor={changeKey}
            contentContainerStyle={s.content}
            ListHeaderComponent={
              <View style={s.top}>
                <Text accessibilityRole="header" style={[s.name, dir]}>
                  {product.name}
                </Text>
                <View style={[s.reports, row]}>
                  {(whole ? (["in", "out"] as const) : []).map((kind) => (
                    <Pressable
                      key={kind}
                      testID={"product-report-" + kind}
                      accessibilityRole="button"
                      onPress={() => onReport(kind)}
                      style={({ pressed }) => [s.report, row, pressed && p.pressed]}
                    >
                      <Ionicons
                        name={kind === "in" ? "arrow-down" : "arrow-up"}
                        size={16}
                        color={colors.textSubtle}
                      />
                      <Text style={s.link}>{reports[kind]}</Text>
                    </Pressable>
                  ))}
                </View>
              </View>
            }
            renderItem={({ item: m, index }) => {
              const key = changeKey(m);
              const open = !!inventory && lines.opened.has(key);
              const status = changeStatus(m, locale, online);
              const closing = balances[index];
              return (
                <BookLine
                  testID={"stock-line-" + key}
                  opens={inventory ? "here" : null}
                  open={open}
                  onPress={() => lines.toggle(key)}
                  onShown={(line) => lines.shown(key, index, line)}
                  details={
                    open && inventory ? (
                      <StockLineDetails
                        movement={m}
                        product={product}
                        inventory={inventory}
                        short={tooLittle(m)}
                        outcome={outcomeOf(m.id)}
                        busy={acting === m.id}
                        disabled={!!acting}
                        manage={inventory.canManage}
                        manageLocked={manageLocked}
                        upgradeLabel={c.needsGold}
                        actions={actions}
                        isScrolling={lines.isScrolling}
                      />
                    ) : null
                  }
                >
                  <Ionicons
                    name={m.delta_milli > 0 ? "arrow-down" : "arrow-up"}
                    size={18}
                    color={colors.textSubtle}
                  />
                  <View style={p.grow}>
                    <Text style={[p.title, dir]}>{changeTitle(m, locale)}</Text>
                    {m.date !== "" && (
                      <Text style={[p.hint, dir]}>{formatDate(transactionTime(m.date))}</Text>
                    )}
                    {!!m.unit_minor && m.currency && (
                      <Text style={[p.hint, dir]}>
                        {moneyText(m.unit_minor, getCurrencyLabel(m.currency)) +
                          " " +
                          say(locale, "per", { unit: m.size ?? product.unit })}
                      </Text>
                    )}
                    {closing != null && (
                      <Text style={[p.hint, dir]}>
                        {say(locale, "dayEnd", { count: balanceText(locale, product, closing) })}
                      </Text>
                    )}
                    {!!m.note && !m.undoesAdjustmentId && (
                      <Text style={[p.body, dir]}>{m.note}</Text>
                    )}
                    {!!status && <Text style={[p.hint, dir]}>{status}</Text>}
                  </View>
                  <Text style={[s.count, { writingDirection: rtl ? "rtl" : "ltr" }]}>
                    {changeText(locale, product, m)}
                  </Text>
                </BookLine>
              );
            }}
          />
          {/* A message of the page behind would lie under this sheet. */}
          <ToastHost bottom={space.md} />
        </View>
      </SheetSurface>
    </ProtectedModal>
  );
}

const s = StyleSheet.create({
  content: { padding: space.lg },
  top: { gap: space.xs, paddingBottom: space.sm },
  name: { ...typography.heading, color: colors.textEmphasis },
  reports: { gap: space.lg, flexWrap: "wrap" },
  report: { minHeight: TOUCH_MIN, alignItems: "center", gap: 6 },
  link: {
    ...typography.bodySm,
    fontFamily: typography.labelBold.fontFamily,
    color: colors.textEmphasis,
  },
  count: {
    ...typography.body,
    fontFamily: typography.label.fontFamily,
    color: colors.textEmphasis,
    maxWidth: "46%",
  },
});
