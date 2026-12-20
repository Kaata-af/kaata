import { Ionicons } from "@expo/vector-icons";
import { useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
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
import { BillAttachmentList } from "../components/BillAttachments";
import { BillEditor } from "../components/BillEditor";
import { Button } from "../components/Button";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { EmptyState } from "../components/EmptyState";
import type { DockScroll } from "../components/HomeTabBar";
import { LoadingSkeleton } from "../components/LoadingSkeleton";
import { NEW_BILL_CLEARANCE, NewBillButton } from "../components/NewBillButton";
import { OptionSheet } from "../components/OptionSheet";
import { ScreenHeader } from "../components/SettingsScreen";
import { ToastHost } from "../components/Toast";
import {
  billFailure,
  billNumber,
  billPaperSize,
  billPaperSizes,
  billStockMatches,
  canShareBill,
  hasBillDebt,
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
import { getAppMeta, setAppMeta } from "../lib/db";
import { getAccountIdSync, getActiveVaultIdSyncMaybe } from "../lib/db-tx";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { formatDate } from "../lib/format";
import { getLocale, t } from "../lib/i18n";
import { inventoryCopy } from "../lib/inventory-copy";
import { formatQuantity } from "../lib/inventory-model";
import { usePro } from "../lib/pro";
import { proCopy } from "../lib/pro-copy";
import { isMetal } from "../lib/receipt-method";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { transactionCopy } from "../lib/transaction-copy";
import { billSubtotal } from "../lib/transaction-model";
import {
  formatTransactionAmount as money,
  needsReview,
  transactionTime,
  transactionDay,
} from "../lib/transaction-view";
import { useTransactions } from "../lib/transactions";

type Book = ReturnType<typeof useTransactions>;
type Action = "share" | "print" | "remove" | "discard";
const amount = (value: number, currency: string) => ltrIsolate(money(value) + " " + currency);

export default function BillBookScreen() {
  const params = useLocalSearchParams<{
    id?: string;
    new?: string;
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
          key={JSON.stringify([getAccountIdSync(), book.vaultId, params.id, params.new])}
          vault={book.vaultId}
          book={book}
          id={params.id}
          create={params.new === "1" && !params.id}
          defaults={params}
          back={back}
        />
      ) : (
        <>
          <ScreenHeader title={c.title} onBack={back} isRTL={rtl} />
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
  defaults: { currency?: string; date?: string };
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
  const [editor, setEditor] = useState<{ original?: BillRow } | null>(() =>
    create && book.canCreate ? {} : null,
  );
  const [confirmation, setConfirm] = useState<{
    action: "remove" | "discard";
    mutation: string;
  } | null>(null);
  const [busy, setBusy] = useState<Action | null>(null);
  const [error, setError] = useState("");
  const acting = useRef(false);
  const mounted = useRef(true);
  const [account] = useState(getAccountIdSync);
  const [paper, setPaper] = useState<BillPaperSize | null>(null);
  const [choosingPaper, setChoosingPaper] = useState(false);
  const paperKey = `bill_paper:${account}:${vault}`;
  useEffect(() => {
    if (!id) return;
    let live = true;
    void getAppMeta(paperKey)
      .then((value) => {
        if (live) setPaper((chosen) => chosen ?? billPaperSize(value));
      })
      .catch(() => {}); // A preference read must never block a receipt.
    return () => {
      live = false;
    };
  }, [id, paperKey]);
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
  const bills = useMemo(() => {
    const matches = listBills(book.rows, id ? "" : query);
    if (!from || !to) return matches;
    return matches.filter((bill) => {
      const { date } = listedBill(bill);
      return date >= from && date <= to;
    });
  }, [book.rows, id, query, from, to]);
  const detail = id ? bills.find((bill) => bill.id === id) : undefined;
  const viewable = !!detail && !detail.deleted && !needsReview(detail);
  const accepted = detail?.posting?.deferred ? detail.server : detail;
  const canExport = canShareBill(detail);
  const stockLocked = !!(detail?.stock?.length || accepted?.stock?.length) && !gold;
  const deletable = viewable && book.canDelete && !stockLocked && billStockMatches(detail);
  const editable =
    viewable && book.canEdit && billStockMatches(detail) && !isMetal(detail.currency);
  // A refreshed or corrected sale needs its own destructive confirmation.
  const confirm =
    confirmation &&
    confirmation.mutation === detail?.mutation_id &&
    (confirmation.action === "discard" ? needsReview(detail) : deletable)
      ? confirmation.action
      : null;
  const latest = useRef({ detail, focused, book, deletable });
  latest.current = { detail, focused, book, deletable };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const current = () =>
    mounted.current &&
    latest.current.focused &&
    latest.current.book.canAccessTransactions &&
    account === getAccountIdSync() &&
    vault === getActiveVaultIdSyncMaybe();
  function open(bill: BillRow) {
    if (!current() || acting.current) return;
    Keyboard.dismiss();
    router.push({ pathname: "/bill-book", params: { id: bill.id } });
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
  function closeEditor(saved?: string) {
    if (!current()) return;
    setEditor(null);
    if (saved && !id) {
      const route = { pathname: "/bill-book", params: { id: saved } } as const;
      if (create) router.replace(route);
      else router.push(route);
    } else if (create) back?.();
  }
  async function run(action: Action) {
    if (
      !current() ||
      acting.current ||
      !detail ||
      latest.current.detail?.mutation_id !== detail.mutation_id
    )
      return;
    if (action === "remove" && !latest.current.deletable) return;
    if (action === "discard" && !needsReview(latest.current.detail)) return;
    if ((action === "print" || action === "share") && !canShareBill(latest.current.detail)) return;
    acting.current = true;
    setConfirm(null);
    setBusy(action);
    setError("");
    try {
      if (action === "remove" || action === "discard") {
        await book[action](detail);
        if (current()) back?.();
      } else {
        await outputBill(
          action,
          vault,
          detail,
          () =>
            current() &&
            canShareBill(latest.current.detail) &&
            latest.current.detail.mutation_id === detail.mutation_id,
          paper ?? "A4",
        );
      }
    } catch (reason) {
      const failure = billFailure(reason);
      if (current())
        setError(
          failure
            ? c[failure]
            : action === "remove" || action === "discard"
              ? trans.saveFailed
              : c.failed,
        );
    } finally {
      acting.current = false;
      if (mounted.current) setBusy(null);
    }
  }
  const createBill = () => {
    if (current() && latest.current.book.canCreate) {
      Keyboard.dismiss();
      setEditor({});
    }
  };
  const editorAllowed = editor && (editor.original ? editable : book.canCreate);
  useEffect(() => {
    if (!editorAllowed || !onEditorChange) return;
    onEditorChange(true);
    return () => onEditorChange(false);
  }, [!!editorAllowed, onEditorChange]);
  const listClearance = bottomClearance + (book.canCreate ? NEW_BILL_CLEARANCE : 0);
  return (
    <>
      {back && (
        <ScreenHeader
          title={detail ? c.bill : c.title}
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
            <ScrollView contentContainerStyle={s.detail}>
              <BillReceipt bill={detail} online={book.onlineAccount} />
              <BillAttachmentList vault={vault} id={detail.id} />
              {detail.bill.customer_id && (
                <Button
                  disabled={!!busy}
                  label={c.account}
                  icon="person-outline"
                  variant="secondary"
                  onPress={openCustomer}
                />
              )}
              {!billStockMatches(detail) && <Text style={[s.hint, dir]}>{c.unmatchedStock}</Text>}
              {stockLocked && <Text style={[s.hint, dir]}>{proCopy().stockRequired}</Text>}
              {needsReview(detail) ? (
                <>
                  <Text style={[s.hint, dir]}>
                    {detail.posting?.refusal === "credit_limit_exceeded"
                      ? c.creditLimit
                      : detail.posting?.refusal === "bill_requires_private_customer"
                        ? c.sharedHint
                        : detail.status === "blocked"
                          ? trans.blockedHint
                          : trans.conflictHint}
                  </Text>
                  <Button
                    label={c.discard}
                    variant="secondary"
                    disabled={!!busy}
                    onPress={() => setConfirm({ action: "discard", mutation: detail.mutation_id })}
                  />
                </>
              ) : (
                <View style={[s.row, row]}>
                  {editable && (
                    <View style={s.flex}>
                      <Button
                        label={c.edit}
                        icon="create-outline"
                        variant="muted"
                        disabled={!!busy}
                        onPress={() => setEditor({ original: detail })}
                      />
                    </View>
                  )}
                  {deletable && (
                    <View style={s.flex}>
                      <Button
                        label={c.removeBill}
                        icon="trash-outline"
                        variant="secondary"
                        disabled={!!busy}
                        onPress={() =>
                          setConfirm({ action: "remove", mutation: detail.mutation_id })
                        }
                      />
                    </View>
                  )}
                </View>
              )}
              {!!error && (
                <Text accessibilityLiveRegion="polite" style={[s.label, dir]}>
                  {error}
                </Text>
              )}
            </ScrollView>
            {viewable && (
              <View style={s.footer}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={c.paperSize}
                  accessibilityValue={{ text: paperLabel(paper ?? "A4") }}
                  accessibilityState={{ expanded: choosingPaper, disabled: !!busy || !canExport }}
                  disabled={!!busy || !canExport}
                  style={({ pressed }) => [s.paperChoice, row, pressed && s.pressed]}
                  onPress={() => setChoosingPaper(true)}
                >
                  <Ionicons name="document-outline" size={19} color={colors.textDefault} />
                  <Text style={[s.label, dir]}>{c.paperSize}</Text>
                  <Text style={[s.title, s.flex, trailing]}>{paperLabel(paper ?? "A4")}</Text>
                  <Ionicons name="chevron-down" size={16} color={colors.textSubtle} />
                </Pressable>
                <OptionSheet
                  visible={choosingPaper && canExport && focused}
                  title={c.paperSize}
                  description={c.paperHint}
                  isRTL={rtl}
                  selected={paper ?? "A4"}
                  options={billPaperSizes.map((key) => ({ key, label: paperLabel(key) }))}
                  onDismiss={() => setChoosingPaper(false)}
                  onSelect={(key) => {
                    setChoosingPaper(false);
                    if (!current() || acting.current || !canShareBill(latest.current.detail))
                      return;
                    const size = billPaperSize(key);
                    setPaper(size);
                    void setAppMeta(paperKey, size).catch(() => {});
                  }}
                />
                <View style={[s.row, row]}>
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
                      disabled={!!busy || !canExport}
                      loading={busy === "share"}
                      onPress={() => run("share")}
                    />
                  </View>
                </View>
              </View>
            )}
            <ConfirmDialog
              visible={!!confirm}
              destructive
              title={confirm === "discard" ? trans.discardTitle : c.removeBill}
              description={
                confirm === "discard"
                  ? trans.discardBody
                  : [
                      c.removeHint,
                      hasBillDebt(accepted) && c.removeDebt,
                      !!accepted?.stock?.length && c.restoreStock,
                    ]
                      .filter(Boolean)
                      .join(" ")
              }
              confirmLabel={confirm === "discard" ? c.discard : c.removeBill}
              onCancel={() => setConfirm(null)}
              onConfirm={() => {
                if (confirm) void run(confirm);
              }}
            />
          </>
        ) : (
          <EmptyState title={c.missing} isRTL={rtl} />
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
              !!(bills.length || query || range) ? (
                <View style={s.listHeader}>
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
                  onPress={() => open(draft)}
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
                      draft.posting?.deferred && <Text style={[s.hint, dir]}>{trans.pending}</Text>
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
          close={closeEditor}
          initialCurrency={create ? defaults.currency : undefined}
          initialDate={create ? defaults.date : undefined}
        />
      )}
    </>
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
      {bill.posting?.deferred && !needsReview(bill) && (
        <Text style={[s.hint, dir]}>{c.deferred}</Text>
      )}
      {items.map((item, index) => (
        <View style={[s.line, s.row, row]} key={index}>
          <View style={s.flex}>
            <Text style={[s.label, dir]}>{bidiIsolate(item.name)}</Text>
            <Text style={[s.hint, dir]}>
              {ltrIsolate(formatQuantity(item.qty_milli) + " × " + money(item.unit_minor))}
              {item.product_id ? " · " + inventoryCopy[locale].stockOut : ""}
            </Text>
          </View>
          <Text style={s.money}>{ltrIsolate(money(billSubtotal([item])))}</Text>
        </View>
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
    paddingHorizontal: space.lg,
    paddingBottom: space.lg,
    gap: space.xs,
    borderTopColor: colors.borderSubtle,
    borderTopWidth: StyleSheet.hairlineWidth,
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
