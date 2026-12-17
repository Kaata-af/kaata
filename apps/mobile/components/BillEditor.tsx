import { Ionicons } from "@expo/vector-icons";
import { useIsFocused, useRouter } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  addBillProduct,
  availableBillProducts,
  billCustomers,
  billFailure,
  blankLine,
  calculateBill,
  hasBillDebt,
  prepareBill,
  startBill,
  type BillCustomer,
  type BillDraft,
  type BillRow,
  type DraftLine,
} from "../lib/bill-book";
import { billBookCopy } from "../lib/bill-book-copy";
import { useCalendar } from "../lib/calendar";
import { colors } from "../lib/colors";
import { getCurrentCurrencyCode, getEnabledCurrencies } from "../lib/currency";
import { customerReference } from "../lib/customer-reference";
import { listAllPeopleForSearch } from "../lib/db";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { formatDate } from "../lib/format";
import { getLocale, t } from "../lib/i18n";
import { useInventory } from "../lib/inventory";
import { inventoryCopy, inventoryPreviewCopy } from "../lib/inventory-copy";
import { formatQuantity, stockSource, type Product } from "../lib/inventory-model";
import { projectedStock, sameStock, stockProblem } from "../lib/inventory-view";
import { useLedgerRefresh } from "../lib/ledger-events";
import { fromMinorUnits } from "../lib/money";
import { usePro } from "../lib/pro";
import { proCopy } from "../lib/pro-copy";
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
import { BillPicker } from "./BillPicker";
import { Button } from "./Button";
import { CalendarDayPicker } from "./CalendarDayPicker";
import { ConfirmDialog } from "./ConfirmDialog";
import { CurrencySelector } from "./CurrencySelector";
import { FormField, LTR_INPUT } from "./FormField";
import { SheetKeyboardAvoidingView, SheetScrollView } from "./PageSheet";
import { ProtectedModal } from "./ProtectedModal";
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
  close: (id?: string, saved?: { date: string; currency: string }) => void;
};

export function BillEditor({
  vault,
  book,
  original,
  initialDate,
  initialCurrency,
  initialProduct,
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
  const stockReady =
    gold && inventory.ready && !inventory.unavailable && inventory.vaultId === vault;
  const locked = hasBillDebt(original);
  const stockBaseline = original ? stockSource(original)?.stock : undefined;
  const legacy =
    original && !original.bill.customer_id && original.bill.paid_minor < original.amount_minor;
  const [party, setParty] = useState(!!(original?.bill.customer_id || legacy));
  // Keep both sides of the switch while editing. A walk-in sale is paid in
  // full and must never inherit a previously selected account or its debt.
  const walkIn = useRef(legacy ? original.bill.customer : "");
  const previousParty = useRef<Pick<BillDraft, "customer" | "customerId" | "paid">>({
    customer: "",
    paid: null,
  });
  const [initial, setInitial] = useState<BillDraft>();
  const [draft, setDraft] = useState<BillDraft>();
  const latest = useRef<BillDraft | undefined>(undefined);
  const [showCalendar, setShowCalendar] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [confirmLeave, setConfirmLeave] = useState(false);
  const writing = useRef(false);
  const mounted = useRef(true);
  const nextKey = useRef(original?.bill.items.length ?? 1);

  useEffect(() => {
    mounted.current = true;
    walkIn.current = legacy ? original.bill.customer : "";
    previousParty.current = { customer: "", customerId: undefined, paid: null };
    setParty(!!(original?.bill.customer_id || legacy));
    let active = true;
    void getEnabledCurrencies(vault)
      .then((codes) => {
        if (!active) return;
        const choices = codes.filter((code) => !isMetal(code));
        const current =
          initialCurrency && choices.includes(initialCurrency)
            ? initialCurrency
            : getCurrentCurrencyCode();
        const start = startBill(
          choices.includes(current) ? current : (choices[0] ?? ""),
          original,
          billBookCopy[getLocale()].amount,
        );
        if (!original && initialProduct) {
          if (!choices.includes(initialProduct.currency)) {
            setError(t("entry.currency.disabled"));
            return;
          }
          start.currency = initialProduct.currency;
          start.items = addBillProduct(start, initialProduct, 0);
        }
        if (
          !original &&
          typeof initialDate === "string" &&
          /^(19|[2-9]\d)\d{2}-\d\d-\d\d$/.test(initialDate) &&
          transactionDay(transactionTime(initialDate)) === initialDate
        )
          start.date = initialDate;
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
  }, [vault, original, initialDate, initialCurrency, initialProduct]);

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
  const changeParty = (next: boolean) => {
    const current = latest.current;
    if (!current || writing.current || locked || party === next) return;
    Keyboard.dismiss();
    setParty(next);
    if (next) {
      walkIn.current = current.customer;
      update(previousParty.current);
      if (!previousParty.current.customerId) chooseAccount();
    } else {
      const { customer, customerId, paid } = current;
      previousParty.current = { customer, customerId, paid };
      setPicker(null);
      update({ customer: walkIn.current, customerId: undefined, paid: null });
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
  const dirty = useMemo(() => JSON.stringify(initial) !== JSON.stringify(draft), [initial, draft]);
  const leave = () => {
    if (writing.current) return;
    Keyboard.dismiss();
    if (JSON.stringify(initial) === JSON.stringify(latest.current)) close();
    else setConfirmLeave(true);
  };
  async function save() {
    if (!latest.current || writing.current || !mounted.current || !focused) return;
    Keyboard.dismiss();
    if (party && !latest.current.customerId) return chooseAccount();
    const prepared = prepareBill(latest.current, original, customers);
    if ("error" in prepared) {
      setError((prepared.line ? c.item + " " + prepared.line + " · " : "") + c[prepared.error]);
      return;
    }
    if (!book.canAccessTransactions || !(original ? book.canEdit : book.canCreate)) return;
    const lines = prepared.input.stock ?? [];
    if (!sameStock(original?.stock ?? [], lines)) {
      if (!stockReady) {
        setError(gold ? stock.failed : proCopy().stockRequired);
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
    setBusy(true);
    setError("");
    try {
      const id = await book.save(prepared.input, original);
      if (mounted.current)
        close(id, { date: prepared.input.date, currency: prepared.input.currency });
    } catch (reason) {
      writing.current = false;
      if (mounted.current) {
        setBusy(false);
        const failure = billFailure(reason);
        setError(failure ? c[failure] : trans.saveFailed);
      }
    }
  }
  const values = draft && calculateBill(draft);
  const selected = draft?.customerId
    ? customers?.find((p) => p.id === draft.customerId)
    : undefined;
  const reference = selected && customerReference(selected);
  const customerLabel =
    draft?.customer && reference
      ? `${bidiIsolate(draft.customer)} · ${reference}`
      : draft?.customer;
  const hasStock = draft?.items.some((line) => !!line.productId);
  const owing = (values?.due ?? 0) > 0;
  const needsAccount = party && (!selected || (owing && selected.shared));
  const quick = draft?.items.length === 1 && draft.items[0].amountOnly;
  return (
    <ProtectedModal
      sheet={busy || confirmLeave || upgrade ? "locked" : dirty ? "guarded" : "dismissible"}
      visible={focused}
      animationType={reduced ? "none" : "slide"}
      onRequestClose={leave}
    >
      <SheetSurface fullScreen style={s.page}>
        <ScreenHeader
          title={original ? c.edit : c.create}
          isRTL={rtl}
          onBack={leave}
          backDisabled={busy}
        />
        {!draft || !choices || !values ? (
          error ? (
            <Text style={[s.message, dir]}>{error}</Text>
          ) : (
            <ActivityIndicator style={s.flex} />
          )
        ) : !draft.currency ? (
          <Text style={[s.message, dir]}>{c.invalidCurrency}</Text>
        ) : (
          <SheetKeyboardAvoidingView
            style={s.flex}
            behavior={Platform.OS === "ios" ? "padding" : "height"}
          >
            <SheetScrollView
              keyboardShouldPersistTaps="handled"
              keyboardDismissMode="on-drag"
              contentContainerStyle={s.body}
            >
              {!locked && (
                <View style={[s.switcher, row]}>
                  {[false, true].map((isParty) => {
                    const active = party === isParty;
                    const label = isParty ? c.party : c.cash;
                    return (
                      <Pressable
                        key={label}
                        accessibilityRole="radio"
                        accessibilityLabel={label}
                        accessibilityState={{ checked: active, disabled: busy }}
                        disabled={busy}
                        onPress={() => changeParty(isParty)}
                        style={[s.choice, row, active && s.selected]}
                      >
                        <Ionicons
                          name={isParty ? "person-outline" : "cash-outline"}
                          size={18}
                          color={active ? colors.textEmphasis : colors.textSubtle}
                        />
                        <Text style={[active ? s.title : s.label, dir]}>{label}</Text>
                      </Pressable>
                    );
                  })}
                </View>
              )}
              <View style={[s.row, row]}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: showCalendar }}
                  disabled={busy}
                  style={[s.row, row, s.flex, s.date]}
                  onPress={() => {
                    Keyboard.dismiss();
                    setShowCalendar(!showCalendar);
                  }}
                >
                  <Ionicons name="calendar-outline" size={19} color={colors.textSubtle} />
                  <Text style={[s.label, dir]}>{formatDate(transactionTime(draft.date))}</Text>
                </Pressable>
                <CurrencySelector
                  compact
                  value={draft.currency}
                  allowedCurrencies={original ? [original.currency] : choices}
                  disabled={busy || !!original || !!hasStock}
                  onOpen={Keyboard.dismiss}
                  onChange={(currency) => update({ currency })}
                />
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
                />
              )}
              {party ? (
                <View style={[s.notice, s.row, row]}>
                  <Pressable
                    style={[s.flex, s.person]}
                    accessibilityRole={locked ? undefined : "button"}
                    accessibilityLabel={locked ? undefined : c.chooseAccount}
                    accessibilityValue={customerLabel ? { text: customerLabel } : undefined}
                    disabled={busy || locked}
                    onPress={chooseAccount}
                  >
                    <Text style={[s.title, dir]}>
                      {draft.customerId ? bidiIsolate(draft.customer) : c.chooseAccount}
                    </Text>
                    {!draft.customerId && !!draft.customer && (
                      <Text style={[s.hint, dir]}>{bidiIsolate(draft.customer)}</Text>
                    )}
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
                  </Pressable>
                  {!locked && !!draft.customerId && (
                    <Pressable
                      style={s.remove}
                      accessibilityRole="button"
                      accessibilityLabel={c.unlink}
                      disabled={busy}
                      onPress={() => update({ customer: "", customerId: undefined })}
                    >
                      <Ionicons name="close-outline" size={24} color={colors.textDefault} />
                    </Pressable>
                  )}
                </View>
              ) : (
                <FormField
                  accessibilityLabel={c.customerHint}
                  placeholder={c.customerHint}
                  value={draft.customer}
                  editable={!busy}
                  maxLength={200}
                  onChangeText={(customer) => update({ customer, customerId: undefined })}
                />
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
                  <ActivityIndicator color={colors.textDefault} />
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
                    : stockBaseline?.length
                      ? c.stockCorrection
                      : c.stockHint}
                </Text>
              )}
              {draft.items.map((item, index) => {
                if (quick)
                  return (
                    <FormField
                      key={item.key}
                      label={c.amount}
                      placeholder="0"
                      keyboardType="decimal-pad"
                      style={LTR_INPUT}
                      maxLength={24}
                      editable={!busy}
                      value={item.price}
                      onChangeText={(price) => lineChange(item.key, { price })}
                    />
                  );
                const amount = billSubtotal([values.items[index]]);
                const product =
                  stockReady && item.productId
                    ? inventory.products.find((p) => p.id === item.productId)
                    : undefined;
                const frozen =
                  !!item.productId && (!product || product.archived || stockProblem(product));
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
                          editable={!busy && !frozen}
                          value={item.quantity}
                          maxLength={16}
                          selectTextOnFocus
                          onChangeText={(quantity) => lineChange(item.key, { quantity })}
                        />
                      </View>
                      <View style={s.price}>
                        <FormField
                          label={c.price}
                          style={LTR_INPUT}
                          keyboardType="decimal-pad"
                          editable={!busy && !frozen}
                          value={item.price}
                          maxLength={24}
                          placeholder="0"
                          onChangeText={(price) => lineChange(item.key, { price })}
                        />
                      </View>
                    </View>
                  </View>
                );
              })}
              {draft.items.length < 50 && (
                <View style={[s.actions, row]}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={c.addStock + " · " + proCopy().title}
                    disabled={busy || (gold && !stockReady)}
                    style={[s.addStock, row, gold && !stockReady && s.waiting]}
                    onPress={() => {
                      Keyboard.dismiss();
                      if (stockReady) setPicker("product");
                      else if (!gold) setUpgrade(true);
                    }}
                  >
                    <Ionicons name="cube-outline" size={18} color={colors.gold} />
                    <Text style={[s.title, s.goldAction, dir]}>{c.addItem}</Text>
                    <Text style={[s.gold, dir]}>{c.gold}</Text>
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
              {!quick && (
                <View style={[s.row, row]}>
                  <Text style={[s.label, s.flex, dir]}>{c.subtotal}</Text>
                  <Text style={s.amount}>
                    {Number.isFinite(values.subtotal) ? money(values.subtotal) : "—"}
                  </Text>
                </View>
              )}
              <FormField
                label={c.discount}
                placeholder="0"
                keyboardType="decimal-pad"
                style={LTR_INPUT}
                maxLength={24}
                editable={!busy}
                value={draft.discount}
                onChangeText={(discount) => update({ discount })}
              />
              {party && (
                <>
                  <View style={[s.row, s.paymentRow, row]}>
                    <Text style={[s.label, s.flex, dir]}>{c.paid}</Text>
                    <View style={[s.row, row, s.presets]}>
                      <Button
                        label={c.unpaid}
                        variant="muted"
                        disabled={busy || values.paid === 0}
                        onPress={() => {
                          Keyboard.dismiss();
                          update({ paid: "0" });
                        }}
                      />
                      <Button
                        label={c.full}
                        variant="muted"
                        disabled={busy || draft.paid === null}
                        onPress={() => {
                          Keyboard.dismiss();
                          update({ paid: null });
                        }}
                      />
                    </View>
                  </View>
                  <FormField
                    accessibilityLabel={c.paid}
                    style={LTR_INPUT}
                    keyboardType="decimal-pad"
                    selectTextOnFocus
                    maxLength={24}
                    editable={!busy}
                    value={
                      draft.paid ??
                      (values.total != null ? String(fromMinorUnits(values.total)) : "")
                    }
                    onChangeText={(paid) => update({ paid })}
                  />
                </>
              )}
              {values.paid !== 0 && (original || draft.date !== transactionDay(Date.now())) && (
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
            <View style={s.footer}>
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
                <View style={s.flex}>
                  <Button
                    fullWidth
                    label={
                      needsAccount && !locked
                        ? c.chooseAccount
                        : original
                          ? t("entry.saveChanges")
                          : c.save
                    }
                    loading={busy}
                    onPress={needsAccount && !locked ? chooseAccount : save}
                  />
                </View>
              </View>
            </View>
          </SheetKeyboardAvoidingView>
        )}
        {picker === "customer" && customers && !locked && (
          <BillPicker
            mode="customer"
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
              update({ customer: person.name, customerId: person.id });
              setPicker(null);
            }}
          />
        )}
        {picker === "product" && stockReady && draft && (
          <BillPicker
            mode="product"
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
              if (focused && !gold && !writing.current) router.push("/pro");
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
  date: { minHeight: TOUCH_MIN },
  person: { minHeight: TOUCH_MIN, justifyContent: "center" },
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
    paddingBottom: space.xxxl,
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
  paymentRow: { flexWrap: "wrap" },
  presets: { gap: space.sm, flexWrap: "wrap", maxWidth: "100%" },
  notice: {
    gap: space.xs,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.bgMuted,
  },
  footer: {
    padding: space.lg,
    gap: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle,
  },
});
