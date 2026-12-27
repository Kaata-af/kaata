import { Ionicons } from "@expo/vector-icons";
import { useIsFocused, useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import {
  addBillProduct,
  availableBillProducts,
  BILL_ITEM_LIMIT,
  billCustomers,
  billFailure,
  blankLine,
  calculateBill,
  changeBillCurrency,
  duplicateBillNumber,
  nextBillNumber,
  hasBillDebt,
  prepareBill,
  setBillRate,
  startBill,
  type BillCustomer,
  type BillDraft,
  type BillRow,
  type DraftLine,
} from "../lib/bill-book";
import { billBookCopy } from "../lib/bill-book-copy";
import { billRateCurrencies, pricedBillDraft } from "../lib/bill-rates";
import { useCalendar } from "../lib/calendar";
import { colors } from "../lib/colors";
import {
  amountLabelWithCurrency,
  getCurrentCurrencyCode,
  getEnabledCurrencies,
  hasCurrencyChoice,
} from "../lib/currency";
import { customerReference } from "../lib/customer-reference";
import { listAllPeopleForSearch } from "../lib/db";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { badRate } from "../lib/exchange-quote";
import { parseExchangeRate } from "../lib/exchange-rate";
import type { ExchangeRates } from "../lib/exchange-rates";
import { useRates } from "../lib/exchange-rates-store";
import { formatDate } from "../lib/format";
import { getLocale, t } from "../lib/i18n";
import { useInventory } from "../lib/inventory";
import { inventoryCopy, inventoryPreviewCopy } from "../lib/inventory-copy";
import { formatQuantity, stockSource, type Product } from "../lib/inventory-model";
import { projectedStock, sameStock, stockProblem } from "../lib/inventory-view";
import { useLedgerRefresh } from "../lib/ledger-events";
import { fromMinorUnits } from "../lib/money";
import { usePro } from "../lib/pro";
import { goldCheckoutRoute } from "../lib/gold-checkout-intent";
import { proCopy } from "../lib/pro-copy";
import { ratesCopy } from "../lib/rates-copy";
import { saleBoard } from "../lib/rates-model";
import { isMetal } from "../lib/receipt-method";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { transactionCopy } from "../lib/transaction-copy";
import { billSubtotal } from "../lib/transaction-model";
import {
  formatTransactionAmount as money,
  transactionDay,
  transactionTime,
} from "../lib/transaction-view";
import type { useTransactions } from "../lib/transactions";
import { BillAttachments, useBillAttachments } from "./BillAttachments";
import { BillPicker } from "./BillPicker";
import { Button } from "./Button";
import { CalendarDayPicker } from "./CalendarDayPicker";
import { ConfirmDialog } from "./ConfirmDialog";
import { CurrencySelector } from "./CurrencySelector";
import { EntrySaveBar } from "./EntrySaveBar";
import { FormField, LTR_INPUT } from "./FormField";
import { LoadingIndicator } from "./LoadingIndicator";
import { LoadingSkeleton } from "./LoadingSkeleton";
import { SheetKeyboardAvoidingView, SheetScrollView } from "./PageSheet";
import { ProtectedModal } from "./ProtectedModal";
import { RateField } from "./RateField";
import { ScreenHeader } from "./SettingsScreen";
import { useSheetMotionPreference } from "./SheetBackdrop";
import { SheetSurface } from "./SheetSurface";

type Props = {
  vault: string;
  book: ReturnType<typeof useTransactions>;
  original?: BillRow;
  initialDate?: string;
  initialCurrency?: string;
  initialProduct?: Product;
  initialProducts?: readonly { product: Product; quantity: string }[];
  mode?: "pos";
  close: (id?: string, saved?: { date: string; currency: string }) => void;
};

export function BillEditor({
  vault,
  book,
  original,
  initialDate,
  initialCurrency,
  initialProduct,
  initialProducts,
  mode,
  close,
}: Props) {
  const rtl = useIsRTL(),
    row = rowDir(rtl),
    dir = textDir(rtl);
  const locale = getLocale();
  const router = useRouter();
  const focused = useIsFocused();
  const c = billBookCopy[locale],
    stock = inventoryCopy[locale],
    trans = transactionCopy[locale];
  const calendar = useCalendar();
  const reduced = useSheetMotionPreference();
  const [choices, setChoices] = useState<string[]>();
  const [directory, setDirectory] = useState<{ revision: number; customers: BillCustomer[] }>();
  const customers = directory?.customers;
  const [failedCustomers, setFailedCustomers] = useState(false);
  const [revision, setRevision] = useState(0);
  const [picker, setPicker] = useState<"customer" | "product" | null>(null);
  const [upgrade, setUpgrade] = useState(false);
  const gold = usePro().active;
  const inventory = useInventory();
  const stockNeedsRole = inventory.roleCanUse === false;
  const stockReady =
    gold &&
    inventory.canUse &&
    inventory.ready &&
    !inventory.unavailable &&
    inventory.vaultId === vault;
  const locked = hasBillDebt(original);
  const stockBaseline = original ? stockSource(original)?.stock : undefined;
  const legacy =
    original && !original.bill.customer_id && original.bill.paid_minor < original.amount_minor;
  const media = useBillAttachments(vault, original?.id);
  // Snapshot the suggestion when the sheet opens. A sync while typing must
  // never reset this draft. Check the latest list again before saving.
  const [suggested] = useState(() => nextBillNumber(book.rows));
  const [showName, setShowName] = useState(false);
  const [showDiscount, setShowDiscount] = useState(false);
  const [reviewCurrency, setReviewCurrency] = useState(false);
  const walkIn = useRef("");
  const lastPayment = useRef<string | null>(null);
  const [initial, setInitial] = useState<BillDraft>();
  const [draft, setDraft] = useState<BillDraft>();
  const latest = useRef<BillDraft | undefined>(undefined);
  // A sale of today starts with today's middle rate, for a kaata that switched
  // exchange rates on. The draft keeps only what somebody entered.
  const { rates } = useRates();
  const board = useRef<ExchangeRates | null>(null);
  const pricing = (from: BillDraft) => {
    const today = !original && from.date === transactionDay(Date.now());
    board.current = saleBoard(board.current, today ? rates : null, billRateCurrencies(from));
    return pricedBillDraft(from, board.current);
  };
  const [showCalendar, setShowCalendar] = useState(false);
  const typingDate = useRef(false);
  const [saving, setSaving] = useState(false);
  const busy = saving || media.busy;
  const [error, setError] = useState("");
  const [confirmLeave, setConfirmLeave] = useState(false);
  const writing = useRef(false);
  const mounted = useRef(true);
  const nextKey = useRef(original?.bill.items.length ?? 1);

  useEffect(() => {
    mounted.current = true;
    walkIn.current = "";
    lastPayment.current = null;
    setShowName(!!original?.bill.customer && !original.bill.customer_id);
    setShowDiscount(false);
    setReviewCurrency(false);
    let active = true;
    void getEnabledCurrencies(vault)
      .then((codes) => {
        if (!active) return;
        const choices = codes.filter((code) => !isMetal(code));
        const seed =
          initialProducts ?? (initialProduct ? [{ product: initialProduct, quantity: "1" }] : []);
        const current = [initialCurrency, seed[0]?.product.currency, getCurrentCurrencyCode()].find(
          (code) => code !== undefined && choices.includes(code),
        );
        const start = startBill(
          current ?? choices[0] ?? "",
          original,
          billBookCopy[getLocale()].amount,
          suggested,
        );
        if (!original && seed.length) {
          for (const [key, { product, quantity }] of seed.entries())
            start.items = addBillProduct(start, product, key, quantity);
          if (start.items.filter((line) => line.productId).length !== seed.length) {
            setError(inventoryCopy[getLocale()].missing);
            return;
          }
        }
        if (
          !original &&
          typeof initialDate === "string" &&
          /^(19|[2-9]\d)\d{2}-\d\d-\d\d$/.test(initialDate) &&
          transactionDay(transactionTime(initialDate)) === initialDate
        )
          start.date = initialDate;
        nextKey.current = start.items.length;
        setInitial(start);
        latest.current = start;
        setDraft(start);
        setChoices(choices);
      })
      .catch(() => {
        if (active) setError(trans.failed);
      });
    return () => {
      active = false;
      mounted.current = false;
    };
  }, [vault, original, initialDate, initialCurrency, initialProduct, initialProducts, suggested]);

  // Check every currency for an open shared account. A typed walk-in name
  // never triggers a directory lookup or silently becomes a customer ID.
  const needCustomers = picker === "customer" || !!draft?.customerId;
  useLedgerRefresh(vault, () => {
    if (needCustomers) setRevision((n) => n + 1);
  });
  useEffect(() => {
    if (!needCustomers) {
      setDirectory(undefined);
      return;
    }
    let active = true;
    setFailedCustomers(false);
    void listAllPeopleForSearch(vault, undefined, { allCurrencies: true })
      .then((people) => {
        if (active) setDirectory({ revision, customers: billCustomers(people) });
      })
      .catch(() => {
        if (active) {
          setDirectory(undefined);
          setFailedCustomers(true);
        }
      });
    return () => {
      active = false;
    };
  }, [vault, needCustomers, revision]);

  const chooseAccount = () => {
    if (writing.current || locked) return;
    Keyboard.dismiss();
    setPicker("customer");
  };

  const update = (patch: Partial<BillDraft>) => {
    if (latest.current && !writing.current) {
      latest.current = { ...latest.current, ...patch };
      setDraft(latest.current);
      setError("");
    }
  };
  const lineChange = (key: number, patch: Partial<DraftLine>) => {
    if (latest.current)
      update({
        items: latest.current.items.map((line) =>
          line.key === key ? { ...line, ...patch } : line,
        ),
      });
  };
  const selectCurrency = (currency: string) => {
    const current = latest.current;
    if (
      original ||
      !current ||
      !choices?.includes(currency) ||
      current.currency === currency ||
      writing.current
    )
      return;
    setReviewCurrency(
      current.items.some((line) => !!line.price) ||
        (!current.percent && !!current.discount) ||
        !!current.paid,
    );
    lastPayment.current = null;
    update(changeBillCurrency(current, currency));
  };
  const dirty =
    useMemo(() => JSON.stringify(initial) !== JSON.stringify(draft), [initial, draft]) ||
    !!media.drafts.length;
  const leave = () => {
    if (writing.current || media.busy) return;
    Keyboard.dismiss();
    if (!media.drafts.length && JSON.stringify(initial) === JSON.stringify(latest.current)) close();
    else setConfirmLeave(true);
  };
  async function save() {
    if (!latest.current || writing.current || media.busy || !mounted.current || !focused) return;
    Keyboard.dismiss();
    if (typingDate.current) return setError(t("person.date.typeFinish"));

    const priced = pricing(latest.current);
    if (billRateCurrencies(priced).some((code) => badRate(priced.rates?.[code]))) {
      setError(ratesCopy[getLocale()].badRate);
      return;
    }
    const prepared = prepareBill(priced, original, customers);
    if ("error" in prepared) {
      setError((prepared.line ? c.item + " " + prepared.line + " · " : "") + c[prepared.error]);
      return;
    }
    if (
      (!original || initial?.number !== latest.current.number) &&
      duplicateBillNumber(book.rows, latest.current.number, original?.id)
    ) {
      setError(c.duplicateNumber);
      return;
    }
    if (!book.canAccessTransactions || !(original ? book.canEdit : book.canCreate)) return;
    const lines = prepared.input.stock ?? [];
    if (!sameStock(original?.stock ?? [], lines)) {
      if (!stockReady) {
        setError(!gold ? proCopy().stockRequired : inventory.ready ? stock.readOnly : stock.failed);
        return;
      }
      for (const line of lines) {
        const product = inventory.products.find((p) => p.id === line.product_id);
        const previous = original?.stock?.find((p) => p.product_id === line.product_id);
        if (
          !product ||
          ((product.archived || stockProblem(product)) && previous?.qty_milli !== line.qty_milli)
        ) {
          setError(stock.missing);
          return;
        }
      }
    }
    writing.current = true;
    setSaving(true);
    setError("");
    try {
      if (!original) {
        const enabled = (await getEnabledCurrencies(vault)).filter((code) => !isMetal(code));
        if (!mounted.current) return;
        if (!enabled.includes(prepared.input.currency)) {
          setChoices(enabled);
          setError(t("entry.currency.disabled"));
          setSaving(false);
          writing.current = false;
          return;
        }
      }
      const id = await book.save(prepared.input, original, media.drafts);
      if (mounted.current)
        close(id, { date: prepared.input.date, currency: prepared.input.currency });
    } catch (reason) {
      writing.current = false;
      if (mounted.current) {
        setSaving(false);
        const failure = billFailure(reason);
        setError(failure ? c[failure] : trans.saveFailed);
      }
    }
  }
  const priced = draft && pricing(draft);
  const values = priced && calculateBill(priced);
  const selected = draft?.customerId
    ? customers?.find((p) => p.id === draft.customerId)
    : undefined;
  const reference = selected && customerReference(selected);
  const customerLabel =
    draft?.customer && reference
      ? `${bidiIsolate(draft.customer)} · ${reference}`
      : draft?.customer;
  const hasStock = draft?.items.some((line) => !!line.productId);
  const quick = draft?.items.length === 1 && draft.items[0].amountOnly;
  const showCurrency =
    !!draft && !!choices && !original && hasCurrencyChoice(draft.currency, choices);
  const moneyLabel = (label: string) =>
    draft && (!quick || !showCurrency) ? amountLabelWithCurrency(label, draft.currency) : label;
  const owing = (values?.due ?? 0) > 0;
  const needsAccount =
    (!!draft?.customerId && !selected) || (owing && (!selected || selected.shared));
  const payment =
    draft?.payment ??
    (!original ? "cash" : !original.bill.paid_minor ? "unpaid" : original.payment_method);
  const foreignCurrencies = draft ? billRateCurrencies(draft) : [];
  const currencySelector =
    showCurrency && draft ? (
      <CurrencySelector
        compact
        label={c.billCurrency}
        value={draft.currency}
        allowedCurrencies={choices}
        disabled={busy}
        onOpen={Keyboard.dismiss}
        onChange={selectCurrency}
      />
    ) : null;
  const chooseAccountToSave = needsAccount && !locked;
  const saveAction = {
    label: chooseAccountToSave
      ? c.chooseAccount
      : original
        ? t("entry.saveChanges")
        : mode === "pos"
          ? c.completeSale
          : c.save,
    loading: saving,
    disabled: media.busy,
    onPress: chooseAccountToSave ? chooseAccount : save,
  };
  return (
    <ProtectedModal
      sheet={busy || confirmLeave || upgrade ? "locked" : dirty ? "guarded" : "dismissible"}
      visible={focused}
      animationType={reduced ? "none" : "slide"}
      onRequestClose={leave}
    >
      <SheetSurface fullScreen style={s.page}>
        <ScreenHeader
          title={original ? c.edit : mode === "pos" ? c.checkout : c.create}
          isRTL={rtl}
          onBack={leave}
          backDisabled={busy}
        />
        {!draft || !priced || !choices || !values ? (
          error ? (
            <Text style={[s.message, dir]}>{error}</Text>
          ) : (
            <LoadingSkeleton variant="list" style={s.flex} />
          )
        ) : !draft.currency ? (
          <Text style={[s.message, dir]}>{c.invalidCurrency}</Text>
        ) : (
          <SheetKeyboardAvoidingView
            style={s.flex}
            behavior={Platform.OS === "ios" ? "padding" : "height"}
            saveAction={chooseAccountToSave ? undefined : saveAction}
          >
            <SheetScrollView
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              contentContainerStyle={s.body}
            >
              <View style={[s.row, row, s.meta]}>
                <View style={s.flex}>
                  <FormField
                    label={c.number}
                    value={draft.number}
                    maxLength={32}
                    selectTextOnFocus
                    autoCapitalize="characters"
                    autoCorrect={false}
                    editable={!busy && !locked}
                    style={[LTR_INPUT, s.number]}
                    onChangeText={(number) => update({ number })}
                  />
                </View>
                <View style={s.price}>
                  <Text style={[s.caption, dir]}>{trans.date}</Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={trans.date}
                    accessibilityValue={{ text: formatDate(transactionTime(draft.date)) }}
                    accessibilityState={{ expanded: showCalendar }}
                    disabled={busy}
                    style={[s.row, row, s.date]}
                    onPress={() => {
                      Keyboard.dismiss();
                      setShowCalendar(!showCalendar);
                    }}
                  >
                    <Ionicons name="calendar-outline" size={18} color={colors.textSubtle} />
                    <Text style={[s.label, dir]}>{formatDate(transactionTime(draft.date))}</Text>
                  </Pressable>
                </View>
              </View>
              {showCalendar && (
                <CalendarDayPicker
                  value={transactionTime(draft.date)}
                  calendar={calendar}
                  isRTL={rtl}
                  minimum={new Date(1900, 0, 1).getTime()}
                  disabled={busy}
                  onChange={(value) => {
                    update({ date: transactionDay(value) });
                    setShowCalendar(false);
                  }}
                  onTyping={(typing) => {
                    typingDate.current = typing;
                    if (!typing) setError("");
                  }}
                />
              )}
              <View style={[s.customer, s.row, row]}>
                <Pressable
                  style={[s.flex, s.person, row]}
                  accessibilityRole={locked ? undefined : "button"}
                  accessibilityLabel={locked ? undefined : c.chooseAccount}
                  accessibilityValue={customerLabel ? { text: customerLabel } : undefined}
                  disabled={busy || locked}
                  onPress={chooseAccount}
                >
                  <Ionicons
                    name={draft.customerId ? "person-outline" : "person-add-outline"}
                    size={19}
                    color={colors.textDefault}
                  />
                  <View style={s.flex}>
                    <Text style={[s.title, dir]}>
                      {draft.customerId ? bidiIsolate(draft.customer) : c.addCustomer}
                    </Text>
                    {selected && (
                      <Text style={[s.hint, dir]}>
                        {reference}
                        {selected.shared ? " · " + c.shared : ""}
                      </Text>
                    )}
                    {draft.customerId && !selected && (customers || failedCustomers) && (
                      <Text style={[s.hint, dir]}>{c.customerUnavailable}</Text>
                    )}
                    {locked && <Text style={[s.hint, dir]}>{c.lockedCustomer}</Text>}
                  </View>
                </Pressable>
                {!locked &&
                  (draft.customerId ? (
                    <Pressable
                      style={s.remove}
                      accessibilityRole="button"
                      accessibilityLabel={c.unlink}
                      disabled={busy}
                      onPress={() => update({ customer: walkIn.current, customerId: undefined })}
                    >
                      <Ionicons name="close-outline" size={24} color={colors.textDefault} />
                    </Pressable>
                  ) : (
                    <Pressable
                      style={[s.walkIn, row]}
                      accessibilityRole="button"
                      accessibilityLabel={c.walkIn}
                      disabled={busy}
                      accessibilityState={{ expanded: showName }}
                      onPress={() => setShowName(!showName)}
                    >
                      <Text style={[s.hint, dir]}>{c.walkIn}</Text>
                      <Ionicons name="pencil-outline" size={15} color={colors.textSubtle} />
                    </Pressable>
                  ))}
              </View>
              {!draft.customerId && showName && (
                <View style={s.tight}>
                  <FormField
                    accessibilityLabel={c.customerHint}
                    placeholder={c.customerHint}
                    value={draft.customer}
                    editable={!busy}
                    maxLength={200}
                    onChangeText={(customer) => update({ customer })}
                  />
                </View>
              )}
              {needCustomers &&
                !customers &&
                (failedCustomers ? (
                  <Button
                    variant="secondary"
                    label={t("common.retry")}
                    onPress={() => setRevision((n) => n + 1)}
                  />
                ) : (
                  <LoadingIndicator size="small" />
                ))}
              {legacy && <Text style={[s.hint, dir]}>{c.legacy}</Text>}
              {original?.posting?.deferred && <Text style={[s.hint, dir]}>{c.deferred}</Text>}
              {gold && !stockReady && inventory.failed && (
                <Button
                  variant="secondary"
                  label={stock.failed + " " + t("common.retry")}
                  onPress={inventory.refresh}
                  loading={inventory.refreshing}
                />
              )}
              {hasStock && (
                <Text style={[s.hint, dir]}>
                  {!gold
                    ? proCopy().stockRequired
                    : inventory.ready && !inventory.canUse
                      ? stock.readOnly
                      : stockBaseline?.length
                        ? c.stockCorrection
                        : c.stockHint}
                </Text>
              )}
              {!quick && currencySelector && (
                <View style={[s.row, row]}>
                  <Text style={[s.label, s.flex, dir]}>{c.billCurrency}</Text>
                  {currencySelector}
                </View>
              )}
              {reviewCurrency && (
                <Text style={[s.hint, dir]} accessibilityLiveRegion="polite">
                  {c.reviewCurrencyAmounts}
                </Text>
              )}
              {foreignCurrencies.length > 0 && (
                <View style={s.card}>
                  <Text style={[s.hint, dir]}>{stock.exchangeRateHint}</Text>
                  {foreignCurrencies.map((source) => (
                    <RateField
                      key={source}
                      currency={draft.currency}
                      code={source}
                      rate={priced.rates?.[source]}
                      defaulted={priced.rates?.[source] !== draft.rates?.[source]}
                      disabled={busy}
                      onChange={(rate) => {
                        if (latest.current) update(setBillRate(latest.current, source, rate));
                      }}
                    />
                  ))}
                </View>
              )}
              {priced.items.map((item, index) => {
                if (quick) return null;
                const amount = billSubtotal([values.items[index]]);
                const product =
                  stockReady && item.productId
                    ? inventory.products.find((p) => p.id === item.productId)
                    : undefined;
                const frozen =
                  !!item.productId && (!product || product.archived || stockProblem(product));
                const foreignCatalog =
                  item.catalog?.currency !== draft.currency ? item.catalog : undefined;
                const quote = foreignCatalog?.minor
                  ? priced.rates?.[foreignCatalog.currency]
                  : undefined;
                const line = values.items[index];
                const after =
                  product && line.qty_milli
                    ? projectedStock(
                        product,
                        { lines: stockBaseline ?? [], direction: "out" },
                        { ...line, product_id: product.id },
                        "out",
                      )
                    : null;
                const removable =
                  !item.productId ||
                  stockReady ||
                  !original?.stock?.some((p) => p.product_id === item.productId);
                return (
                  <View key={item.key} style={s.card}>
                    <View style={[s.itemHeader, s.row, row]}>
                      <Text style={[s.title, s.flex, dir]}>
                        {item.productId ? bidiIsolate(item.name) : c.item + " " + (index + 1)}
                      </Text>
                      <Text style={s.amount}>
                        {Number.isFinite(amount) ? ltrIsolate(money(amount)) : "—"}
                      </Text>
                      {removable && (
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={c.remove + " " + (index + 1)}
                          disabled={busy}
                          style={s.remove}
                          onPress={() =>
                            update({
                              items:
                                draft.items.length === 1
                                  ? [blankLine(nextKey.current++, c.amount)]
                                  : draft.items.filter((line) => line.key !== item.key),
                            })
                          }
                        >
                          <Ionicons name="close-outline" size={24} color={colors.textDefault} />
                        </Pressable>
                      )}
                    </View>
                    {item.productId ? (
                      <View style={s.itemHeader}>
                        <Text style={[s.hint, dir]}>
                          {[
                            stock.stockOut,
                            product?.sku && bidiIsolate(product.sku),
                            product && after != null
                              ? stock.after +
                                " " +
                                ltrIsolate(formatQuantity(after)) +
                                " " +
                                bidiIsolate(product.unit)
                              : "",
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </Text>
                        {after !== null && after < 0 && (
                          <Text style={[s.hint, dir]}>{stock.negative}</Text>
                        )}
                        {frozen && stockReady && <Text style={[s.hint, dir]}>{stock.missing}</Text>}
                        {foreignCatalog && (
                          <Text style={[s.hint, dir]}>
                            {stock.catalogPrice}{" "}
                            {ltrIsolate(
                              (foreignCatalog.minor ? money(foreignCatalog.minor) : "—") +
                                " " +
                                foreignCatalog.currency,
                            )}
                          </Text>
                        )}
                      </View>
                    ) : (
                      <FormField
                        accessibilityLabel={c.item + " " + (index + 1)}
                        placeholder={c.item}
                        editable={!busy}
                        maxLength={200}
                        value={item.name}
                        onChangeText={(name) => lineChange(item.key, { name })}
                      />
                    )}
                    <View style={[s.row, row]}>
                      <View style={s.flex}>
                        <FormField
                          label={c.quantity}
                          style={LTR_INPUT}
                          keyboardType="decimal-pad"
                          calculatorPrecision={3}
                          editable={!busy && !frozen}
                          value={item.quantity}
                          maxLength={16}
                          selectTextOnFocus
                          onChangeText={(quantity) => lineChange(item.key, { quantity })}
                        />
                      </View>
                      <View style={s.price}>
                        <FormField
                          label={amountLabelWithCurrency(c.price, draft.currency)}
                          style={LTR_INPUT}
                          keyboardType="decimal-pad"
                          editable={!busy && !frozen}
                          value={item.price}
                          maxLength={24}
                          placeholder="0"
                          error={
                            quote && parseExchangeRate(quote) && !item.price && !item.priceOverride
                              ? stock.rateOutOfRange
                              : null
                          }
                          onChangeText={(price) =>
                            lineChange(item.key, {
                              price,
                              ...(item.catalog ? { priceOverride: !!price.trim() } : {}),
                            })
                          }
                        />
                      </View>
                    </View>
                  </View>
                );
              })}
              {draft.items.length < BILL_ITEM_LIMIT && (
                <View style={[s.actions, row]}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={
                      stockNeedsRole ? stock.readOnly : c.addStock + " · " + proCopy().title
                    }
                    disabled={busy || stockNeedsRole || (gold && !stockReady)}
                    style={[
                      s.addStock,
                      row,
                      (stockNeedsRole || (gold && !stockReady)) && s.waiting,
                    ]}
                    onPress={() => {
                      Keyboard.dismiss();
                      if (stockReady) setPicker("product");
                      else if (!gold) setUpgrade(true);
                    }}
                  >
                    <Ionicons name="cube-outline" size={18} color={colors.gold} />
                    <Text style={[s.title, s.goldAction, dir]}>{c.addItem}</Text>
                    {!stockNeedsRole && <Text style={[s.gold, dir]}>{c.gold}</Text>}
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={c.manual}
                    disabled={busy}
                    style={[s.manual, row]}
                    onPress={() => {
                      const current = latest.current?.items;
                      if (!current) return;
                      const item = blankLine(nextKey.current++);
                      // Expand an amount to a named line without losing its price.
                      update({
                        items: current[0]?.amountOnly
                          ? [{ ...item, price: current[0].price }]
                          : [...current, item],
                      });
                    }}
                  >
                    <Ionicons name="add" size={18} color={colors.textDefault} />
                    <Text style={[s.label, dir]}>{c.manual}</Text>
                  </Pressable>
                </View>
              )}
              {quick ? (
                <View style={s.tight}>
                  <FormField
                    label={moneyLabel(c.amount)}
                    placeholder="0"
                    keyboardType="decimal-pad"
                    style={[LTR_INPUT, s.invoice]}
                    maxLength={24}
                    editable={!busy}
                    value={draft.items[0].price}
                    onChangeText={(price) => lineChange(draft.items[0].key, { price })}
                    trailing={currencySelector}
                  />
                </View>
              ) : (
                <View>
                  <Text style={[s.hint, dir]}>{moneyLabel(c.subtotal)}</Text>
                  <Text style={[s.amount, dir]}>
                    {Number.isFinite(values.subtotal) ? money(values.subtotal) : "—"}
                  </Text>
                </View>
              )}
              <Pressable
                style={[s.row, row, s.disclosure]}
                accessibilityRole="button"
                accessibilityLabel={c.discount}
                accessibilityState={{ expanded: showDiscount }}
                disabled={busy}
                onPress={() => {
                  Keyboard.dismiss();
                  setShowDiscount(!showDiscount);
                }}
              >
                <Ionicons name="pricetag-outline" size={18} color={colors.textSubtle} />
                <Text style={[s.label, s.flex, dir]}>{c.discount}</Text>
                <Text style={[s.label, dir]}>
                  {draft.percent && draft.discount ? ltrIsolate(draft.discount + "%") + " · " : ""}
                  {values.discount == null
                    ? "—"
                    : ltrIsolate(money(values.discount) + " " + draft.currency)}
                </Text>
                <Ionicons
                  name={showDiscount ? "chevron-up" : "chevron-down"}
                  size={17}
                  color={colors.textSubtle}
                />
              </Pressable>
              {showDiscount && (
                <>
                  <View style={[s.row, row]}>
                    <View style={[s.flex, s.tight]}>
                      <FormField
                        accessibilityLabel={draft.percent ? c.percentage : c.fixed}
                        placeholder="0"
                        keyboardType="decimal-pad"
                        style={LTR_INPUT}
                        selectTextOnFocus
                        maxLength={24}
                        editable={!busy}
                        value={draft.discount}
                        onChangeText={(discount) => update({ discount })}
                      />
                    </View>
                    <View style={[s.price, s.switcher, row]}>
                      {[false, true].map((percent) => (
                        <Pressable
                          key={String(percent)}
                          style={[s.choice, draft.percent === percent && s.selected]}
                          accessibilityRole="radio"
                          accessibilityLabel={percent ? c.percentage : c.fixed}
                          accessibilityState={{ checked: draft.percent === percent }}
                          disabled={busy}
                          onPress={() => update({ percent })}
                        >
                          <Text style={s.title}>{percent ? "%" : draft.currency}</Text>
                        </Pressable>
                      ))}
                    </View>
                  </View>
                  <View style={[s.presets, row]}>
                    {[5, 10, 15, 16].map((rate) => (
                      <Pressable
                        key={rate}
                        style={s.rate}
                        accessibilityRole="button"
                        accessibilityLabel={rate + "%"}
                        disabled={busy}
                        onPress={() => {
                          Keyboard.dismiss();
                          update({ percent: true, discount: String(rate) });
                        }}
                      >
                        <Text style={s.label}>{rate}%</Text>
                      </Pressable>
                    ))}
                  </View>
                </>
              )}
              {values.discount === null ||
              (Number.isFinite(values.subtotal) && values.discount >= values.subtotal) ? (
                <Text style={[s.problem, dir]}>{c.invalidDiscount}</Text>
              ) : null}
              <View style={s.tight}>
                <FormField
                  placeholder={c.note}
                  accessibilityLabel={c.note}
                  editable={!busy}
                  multiline
                  maxLength={500}
                  value={draft.note}
                  onChangeText={(note) => update({ note })}
                />
              </View>
              <BillAttachments media={media} disabled={saving} />
              {values.total !== null && (
                <>
                  <View
                    style={[s.switcher, row]}
                    accessibilityRole="radiogroup"
                    accessibilityLabel={c.payment}
                  >
                    {(["unpaid", "cash", "bank"] as const).map((method) => {
                      const active = payment === method;
                      const label =
                        method === "unpaid" ? c.unpaid : method === "cash" ? c.cash : c.online;
                      return (
                        <Pressable
                          key={method}
                          style={[s.choice, active && s.selected]}
                          accessibilityRole="radio"
                          accessibilityLabel={label}
                          accessibilityState={{ checked: active }}
                          disabled={busy}
                          onPress={() => {
                            Keyboard.dismiss();
                            if (method === payment) return;
                            if (method === "unpaid") lastPayment.current = draft.paid;
                            update({
                              payment: method,
                              paid:
                                method === "unpaid"
                                  ? "0"
                                  : payment === "unpaid"
                                    ? lastPayment.current
                                    : draft.paid,
                            });
                          }}
                        >
                          <Text style={[active ? s.title : s.label, dir]}>{label}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  {payment !== "unpaid" && (
                    <View style={s.tight}>
                      <FormField
                        label={moneyLabel(c.advance)}
                        style={LTR_INPUT}
                        keyboardType="decimal-pad"
                        selectTextOnFocus
                        maxLength={24}
                        editable={!busy}
                        value={draft.paid ?? String(fromMinorUnits(values.total))}
                        onChangeText={(paid) => update({ paid })}
                        trailing={
                          <Pressable
                            style={s.full}
                            accessibilityRole="button"
                            accessibilityLabel={c.full}
                            disabled={busy || draft.paid === null}
                            onPress={() => {
                              Keyboard.dismiss();
                              update({ paid: null });
                            }}
                          >
                            <Text style={[s.label, dir]}>{c.full}</Text>
                          </Pressable>
                        }
                      />
                    </View>
                  )}
                  {values.due === null && <Text style={[s.problem, dir]}>{c.invalidPaid}</Text>}
                </>
              )}
              {values.total != null &&
                values.paid !== 0 &&
                (original || draft.date !== transactionDay(Date.now())) && (
                  <Text style={[s.hint, dir]}>{original ? c.originalDate : c.paidDate}</Text>
                )}
              {values.due != null && values.due > 0 && (
                <View style={s.notice}>
                  <View style={[s.row, row]}>
                    <Text style={[s.title, s.flex, dir]}>
                      {c.due}
                      {!needsAccount ? " · " + bidiIsolate(draft.customer) : ""}
                    </Text>
                    <Text style={s.amount}>
                      {ltrIsolate(money(values.due) + " " + draft.currency)}
                    </Text>
                  </View>
                  <Text style={[s.hint, dir]}>
                    {needsAccount
                      ? selected?.shared
                        ? c.sharedHint
                        : c.choosePrivate
                      : locked
                        ? c.willCorrect
                        : c.willPost}
                  </Text>
                </View>
              )}
              {locked && values.due === 0 && <Text style={[s.hint, dir]}>{c.willClear}</Text>}
            </SheetScrollView>
            <EntrySaveBar>
              {!!error && (
                <Text accessibilityLiveRegion="polite" style={[s.hint, dir]}>
                  {error}
                </Text>
              )}
              <View style={[s.row, row]}>
                <View style={s.flex}>
                  <Text style={[s.hint, dir]}>{c.total}</Text>
                  <Text style={[s.amount, dir]} adjustsFontSizeToFit numberOfLines={1}>
                    {ltrIsolate(
                      (values.total == null ? "—" : money(values.total)) + " " + draft.currency,
                    )}
                  </Text>
                  {values.due != null && values.due > 0 && (
                    <Text style={[s.hint, dir]}>
                      {c.due} {ltrIsolate(money(values.due))}
                    </Text>
                  )}
                </View>
              </View>
              <Button {...saveAction} fullWidth />
            </EntrySaveBar>
          </SheetKeyboardAvoidingView>
        )}
        {picker === "customer" && customers && !locked && (
          <BillPicker
            mode="customer"
            vault={vault}
            initialCustomerName={draft?.customerId ? undefined : draft?.customer}
            customers={customers}
            balanceCurrency={
              directory?.revision === revision &&
              book.ready &&
              book.vaultId === vault &&
              book.canAccessTransactions &&
              !book.loadingError &&
              !book.refreshing &&
              !book.syncFailed
                ? draft?.currency
                : undefined
            }
            due={owing}
            close={() => setPicker(null)}
            select={(person) => {
              if (owing && person.shared) return;
              if (!draft?.customerId) walkIn.current = draft?.customer ?? "";
              update({ customer: person.name, customerId: person.id });
              setPicker(null);
            }}
          />
        )}
        {picker === "product" && stockReady && draft && (
          <BillPicker
            mode="product"
            vault={vault}
            inventory={inventory}
            currency={draft.currency}
            products={availableBillProducts(inventory.products, draft.items)}
            close={() => setPicker(null)}
            select={(product) => {
              if (!latest.current || !stockReady) return;
              update({ items: addBillProduct(latest.current, product, nextKey.current++) });
              setPicker(null);
            }}
          />
        )}
        <ConfirmDialog
          visible={confirmLeave}
          title={trans.draftTitle}
          description={trans.draftBody}
          destructive
          confirmLabel={c.discard}
          onCancel={() => setConfirmLeave(false)}
          onConfirm={() => close()}
        />
        {upgrade && (
          <ConfirmDialog
            visible
            stacked
            title={proCopy().title}
            description={c.inventoryGold}
            confirmLabel={inventoryPreviewCopy[locale].upgrade}
            onCancel={() => setUpgrade(false)}
            onConfirm={() => {
              setUpgrade(false);
              if (focused && !gold && !writing.current) router.push(goldCheckoutRoute());
            }}
          />
        )}
      </SheetSurface>
    </ProtectedModal>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  flex: { flex: 1 },
  price: { flex: 1.45 },
  row: { alignItems: "center", gap: space.md },
  meta: { alignItems: "flex-start", marginBottom: -space.md },
  caption: {
    fontSize: 13,
    fontFamily: typography.label.fontFamily,
    color: colors.textDefault,
    marginBottom: space.sm,
  },
  date: {
    minHeight: TOUCH_MIN,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    gap: space.sm,
  },
  person: { minHeight: TOUCH_MIN, alignItems: "center", gap: space.sm },
  customer: {
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.md,
    paddingHorizontal: space.md,
    paddingVertical: space.xs,
  },
  walkIn: { minHeight: TOUCH_MIN, alignItems: "center", gap: space.xs },
  disclosure: { minHeight: TOUCH_MIN, gap: space.sm },
  tight: { marginBottom: -space.md },
  invoice: { ...typography.numRow, lineHeight: undefined },
  number: { paddingVertical: 0 },
  rate: {
    backgroundColor: colors.bgMuted,
    borderRadius: radius.md,
    flex: 1,
    minHeight: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
  },
  full: {
    minHeight: TOUCH_MIN,
    paddingHorizontal: space.md,
    justifyContent: "center",
    backgroundColor: colors.bgMuted,
    borderRadius: radius.md,
  },
  problem: { ...typography.bodySm, color: colors.danger },
  switcher: {
    backgroundColor: colors.bgMuted,
    borderRadius: radius.lg,
    padding: space.xs,
  },
  choice: {
    flex: 1,
    minHeight: TOUCH_MIN,
    borderRadius: radius.md,
    gap: space.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  selected: {
    backgroundColor: colors.bgDefault,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderDefault,
  },
  actions: { gap: space.sm, flexWrap: "wrap" },
  addStock: {
    flexGrow: 1,
    minHeight: TOUCH_MIN,
    paddingHorizontal: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.gold + "55",
    backgroundColor: colors.gold + "0B",
    gap: space.xs,
    alignItems: "center",
    justifyContent: "center",
  },
  manual: {
    flexGrow: 1,
    minHeight: TOUCH_MIN,
    backgroundColor: colors.bgMuted,
    borderRadius: radius.md,
    paddingHorizontal: space.sm,
    gap: space.xs,
    alignItems: "center",
    justifyContent: "center",
  },
  waiting: { opacity: 0.5 },
  goldAction: { color: colors.gold },
  gold: {
    ...typography.caption,
    color: colors.gold,
    backgroundColor: colors.gold + "19",
    overflow: "hidden",
    borderRadius: radius.pill,
    paddingHorizontal: space.sm,
    paddingVertical: 2,
  },
  message: { ...typography.body, color: colors.textDefault, padding: space.xl },
  label: { ...typography.label, color: colors.textDefault, flexShrink: 1 },
  title: { ...typography.labelBold, color: colors.textEmphasis },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  amount: { ...typography.numRow, color: colors.textEmphasis },
  body: {
    paddingHorizontal: space.lg,
    paddingTop: space.sm,
    paddingBottom: space.lg,
    gap: space.sm,
  },
  itemHeader: { marginBottom: space.sm },
  card: {
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.lg,
    padding: space.md,
    paddingBottom: 0,
  },
  remove: {
    minWidth: TOUCH_MIN,
    minHeight: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
  },

  presets: { gap: space.sm, flexWrap: "wrap", maxWidth: "100%" },
  notice: {
    gap: space.xs,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.bgMuted,
  },
});
