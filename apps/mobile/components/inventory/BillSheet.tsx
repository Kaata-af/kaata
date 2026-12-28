import { useEffect, useRef, useState } from "react";
import { Keyboard, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { billBookCopy } from "../../lib/bill-book-copy";
import { billCustomers, nextBillNumber } from "../../lib/bill-book";
import { wrongDiscount, type BillCustomer } from "../../lib/bill-draft";
import { billRateCurrencies } from "../../lib/bill-rates";
import { useCalendar } from "../../lib/calendar";
import { colors } from "../../lib/colors";
import { amountLabelWithCurrency, getCurrencyLabel, hasCurrencyChoice } from "../../lib/currency";
import { customerReference } from "../../lib/customer-reference";
import { listAllPeopleForSearch } from "../../lib/db";
import { bidiIsolate } from "../../lib/direction";
import { formatDate } from "../../lib/format";
import { t } from "../../lib/i18n";
import { inventoryCopy } from "../../lib/inventory-copy";
import { parsePrice } from "../../lib/inventory-view";
import { useLedgerRefresh } from "../../lib/ledger-events";
import { beyondStock, onBill } from "../../lib/sale-bill";
import { moneyText, say, stockText } from "../../lib/stock-text";
import { radius, space, TOUCH_MIN, typography } from "../../lib/tokens";
import { transactionDay, transactionTime } from "../../lib/transaction-date";
import { billSubtotal } from "../../lib/transaction-model";
import type { Paid, Sale } from "../../lib/use-sale";
import { BillPicker } from "../BillPicker";
import { Button } from "../Button";
import { CalendarDayPicker } from "../CalendarDayPicker";
import { CurrencySelector } from "../CurrencySelector";
import { EntrySaveBar } from "../EntrySaveBar";
import { FormField, LTR_INPUT } from "../FormField";
import type { Inventory } from "../InventoryControls";
import { SheetKeyboardAvoidingView, SheetScrollView } from "../PageSheet";
import { ProtectedModal } from "../ProtectedModal";
import { RateField } from "../RateField";
import { ScreenHeader } from "../SettingsScreen";
import { useSheetMotionPreference } from "../SheetBackdrop";
import { SheetSurface } from "../SheetSurface";
import { BillView, Pill, type BillLine } from "./BillView";
import { p, useLocaleText } from "./parts";

const PRESETS = [5, 10, 15, 16];

/** The running bill with everything that a sale can need: customer, day, discount,
 *  another currency. Nothing of it has to be touched to sell for cash. */
export function BillSheet({
  sale,
  inventory,
  onAnother,
  onEmpty,
  onSaved,
  close,
}: {
  sale: Sale;
  inventory: Inventory;
  onAnother: () => void;
  onEmpty: () => void;
  onSaved: (id: string) => void;
  close: () => void;
}) {
  const { c, rtl, row, dir, locale } = useLocaleText();
  const words = billBookCopy[locale];
  const calendar = useCalendar();
  const reduced = useSheetMotionPreference();
  const vault = inventory.vaultId!;
  const { sale: bill, priced, totals, problem, saving } = sale;
  const [step, setStep] = useState<"bill" | "account">("bill");
  const [shown, setShown] = useState<"date" | "discount" | "more" | null>(null);
  const [picking, setPicking] = useState<{ due: boolean } | null>(null);
  const [typingDate, setTypingDate] = useState(false);
  const toggle = (part: "date" | "discount" | "more") => {
    // Half a typed date keeps the calendar open. Its field says what is wrong.
    Keyboard.dismiss();
    if (!typingDate) setShown(shown === part ? null : part);
  };

  // Customers are only read when one is asked for. Every currency counts, because an
  // open shared account in any of them needs full payment.
  const wanted = !!picking || !!bill.customerId;
  const [people, setPeople] = useState<BillCustomer[]>();
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const arriving = useRef<Promise<BillCustomer[] | undefined>>(Promise.resolve(undefined));
  useLedgerRefresh(vault, () => {
    if (wanted) setRound((n) => n + 1);
  });
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    setFailed(false);
    arriving.current = listAllPeopleForSearch(vault, undefined, { allCurrencies: true }).then(
      (rows) => {
        const found = billCustomers(rows);
        if (live) setPeople(found);
        return found;
      },
      () => {
        if (live) setFailed(true);
        return undefined;
      },
    );
    return () => {
      live = false;
    };
  }, [vault, wanted, round]);
  const customer = bill.customerId ? people?.find((one) => one.id === bill.customerId) : undefined;

  // What was sold leaves the stock before this sheet is gone, so the warnings rest.
  const stock = useRef(inventory.products);
  if (!saving) stock.current = inventory.products;
  const beyond = beyondStock(priced, stock.current);
  const lines = priced.items.map((item, index): BillLine => {
    const product = stock.current.find((one) => one.id === item.productId);
    const sizes = product?.sizes?.filter((size) => !size.retired).reverse();
    const value = totals.items[index];
    const amount = value.qty_milli && value.unit_minor ? billSubtotal([value]) : NaN;
    const short = beyond.get(item.key);
    const { catalog } = item;
    return {
      key: String(item.key),
      name: item.name,
      unit: item.size ?? product?.unit ?? "",
      sizes: sizes && sizes.length > 1 ? sizes : undefined,
      sizeId: item.size_id,
      whole: !!item.size_id,
      quantity: item.quantity,
      price: item.price,
      priceMinor: value.unit_minor,
      totalMinor: Number.isFinite(amount) ? amount : null,
      warning:
        item.productId && !(product && onBill(product))
          ? inventoryCopy[locale].missing
          : short
            ? short.on_hand_milli > 0
              ? say(locale, "onlyLeft", { count: stockText(locale, short, short.on_hand_milli) })
              : c.soldOut
            : undefined,
      hint:
        catalog?.minor && catalog.currency !== priced.currency
          ? say(locale, "listPrice", {
              price: moneyText(catalog.minor, getCurrencyLabel(catalog.currency)),
            })
          : undefined,
      ownName: item.productId ? undefined : item.name === words.amount ? "" : item.name,
    };
  });

  const account = async (paid: string, by: "cash" | "bank") => {
    Keyboard.dismiss();
    const known = people ?? (await arriving.current);
    const id = await sale.save("account", known, paid, by);
    if (id) onSaved(id);
  };
  const pay = async (how: Paid) => {
    Keyboard.dismiss();
    if (typingDate) return sale.setProblem({ text: t("person.date.typeFinish") });
    if (how === "account") {
      // A line without a price stops here, before anybody is asked who buys.
      const known = bill.customerId ? (people ?? (await arriving.current)) : undefined;
      if (!sale.check(known)) return;
      const buyer = known?.find((one) => one.id === bill.customerId);
      if (buyer && !buyer.shared) return setStep("account");
      return setPicking({ due: true });
    }
    const known = bill.customerId ? (people ?? (await arriving.current)) : undefined;
    const id = await sale.save(how, known);
    if (id) onSaved(id);
  };
  // Go where the problem can be put right.
  const place = problem?.place;
  useEffect(() => {
    if (place === "discount" || place === "more") setShown(place);
    if (place) setStep((now) => (place === "customer" ? now : "bill"));
  }, [problem, place]);
  // The last line went, so there is no bill to show.
  const lineCount = bill.items.length;
  useEffect(() => {
    if (!lineCount && !saving) close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lineCount, saving]);

  const choose = (person: BillCustomer) => {
    sale.set({ customer: person.name, customerId: person.id });
    if (picking?.due) setStep("account");
    setPicking(null);
  };
  const onAccount = step === "account" && totals.totalMinor !== null;
  const back = () => {
    if (saving) return;
    Keyboard.dismiss();
    if (onAccount) {
      sale.setProblem(undefined);
      setStep("bill");
    } else close();
  };
  // Said once: until this bill is closed.
  const { repriced, priceSeen } = sale;
  const seen = useRef(priceSeen);
  seen.current = priceSeen;
  useEffect(() => () => seen.current(), []);
  const news =
    problem?.text ??
    repriced
      .slice(0, 3)
      .map((name) => say(locale, "priceChanged", { name }))
      .join("\n");
  const today = priced.date === transactionDay(Date.now());
  const foreign = billRateCurrencies(priced);
  // A rate is only asked for in a kaata that uses exchange rates. Without them the
  // list price stands under the line, and its price here is written by hand.
  const asksRate = sale.ratesOn && foreign.length > 0;
  const choice = !!sale.choices && hasCurrencyChoice(priced.currency, sale.choices);
  return (
    <ProtectedModal
      // From "On account" it goes back to the bill, so this sheet stays where it is.
      sheet={saving ? "locked" : onAccount ? "guarded" : "dismissible"}
      visible
      animationType={reduced ? "none" : "slide"}
      onRequestClose={back}
      over={
        picking &&
        people && (
          <BillPicker
            mode="customer"
            vault={vault}
            customers={people}
            initialCustomerName={bill.customerId ? undefined : bill.customer}
            balanceCurrency={priced.currency}
            due={picking.due}
            select={choose}
            close={() => setPicking(null)}
          />
        )
      }
    >
      <SheetSurface fullScreen style={p.page}>
        <SheetKeyboardAvoidingView
          style={p.grow}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          {onAccount ? (
            <AccountStep
              name={bill.customer}
              reference={customer && customerReference(customer)}
              currency={priced.currency}
              totalMinor={totals.totalMinor!}
              paid={bill.paid ?? ""}
              by={bill.payment === "bank" ? "bank" : "cash"}
              onPaid={(paid) => sale.set({ paid })}
              onBy={(payment) => sale.set({ payment })}
              problem={news}
              saving={!!saving}
              onBack={back}
              onCustomer={() => setPicking({ due: true })}
              onSave={account}
            />
          ) : (
            <BillView
              lines={lines}
              open={sale.open === null ? null : String(sale.open)}
              onOpen={(key) => {
                Keyboard.dismiss();
                sale.setOpen(key === null ? null : Number(key));
              }}
              currency={priced.currency}
              totalMinor={totals.totalMinor}
              discountMinor={totals.totalMinor === null ? null : totals.discount}
              problem={news}
              saving={saving}
              discountOpen={shown === "discount"}
              currencySwitch={
                choice ? (
                  <CurrencySelector
                    compact
                    codeOnly
                    label={words.billCurrency}
                    value={priced.currency}
                    allowedCurrencies={sale.choices!}
                    disabled={!!saving}
                    onOpen={Keyboard.dismiss}
                    onChange={sale.currency}
                  />
                ) : undefined
              }
              head={
                <View style={s.head}>
                  <View style={[s.pills, row]}>
                    <Pill
                      testID="bill-customer"
                      icon={bill.customerId ? "person-outline" : "person-add-outline"}
                      label={bill.customerId ? bidiIsolate(bill.customer) : c.customer}
                      chosen={!!bill.customerId}
                      clear={words.unlink}
                      onPress={() => {
                        Keyboard.dismiss();
                        setPicking({ due: false });
                      }}
                      onClear={
                        bill.customerId
                          ? () => sale.set({ customer: "", customerId: undefined })
                          : undefined
                      }
                    />
                    <Pill
                      testID="bill-date"
                      icon="calendar-outline"
                      label={
                        today ? t("person.date.today") : formatDate(transactionTime(priced.date))
                      }
                      chosen={!today}
                      expanded={shown === "date"}
                      onPress={() => toggle("date")}
                    />
                  </View>
                  {shown === "date" && (
                    <CalendarDayPicker
                      value={transactionTime(priced.date)}
                      calendar={calendar}
                      isRTL={rtl}
                      minimum={new Date(1900, 0, 1).getTime()}
                      onChange={(value) => {
                        const date = transactionDay(value);
                        sale.set({ date, dated: date !== transactionDay(Date.now()) });
                        setShown(null);
                      }}
                      onTyping={(typing) => {
                        setTypingDate(typing);
                        if (!typing) sale.setProblem(undefined);
                      }}
                    />
                  )}
                </View>
              }
              onBack={back}
              onEmpty={onEmpty}
              onAnother={onAnother}
              onAmountOnly={() => sale.amount(words.amount)}
              onDiscount={() => toggle("discount")}
              onSize={(key, sizeId) => {
                const line = bill.items.find((item) => String(item.key) === key);
                const product = inventory.products.find((one) => one.id === line?.productId);
                if (product) sale.size(Number(key), product, sizeId);
              }}
              onStep={(key, by) => sale.step(Number(key), by)}
              onQuantity={(key, value) => sale.quantity(Number(key), value)}
              onPrice={(key, value) => sale.price(Number(key), value)}
              onName={(key, name) => sale.name(Number(key), name || words.amount)}
              onRemove={(key) => sale.remove(Number(key))}
              onPaid={(how) => void pay(how)}
            >
              {shown === "discount" && (
                <Discount
                  percent={bill.percent}
                  value={bill.discount}
                  currency={priced.currency}
                  error={wrongDiscount(totals) ? words.invalidDiscount : undefined}
                  onChange={sale.set}
                />
              )}
              {asksRate && (
                <View style={s.rates}>
                  <Text style={[p.hint, dir]}>{inventoryCopy[locale].exchangeRateHint}</Text>
                  {foreign.map((code) => (
                    <RateField
                      key={code}
                      currency={priced.currency}
                      code={code}
                      rate={priced.rates?.[code]}
                      defaulted={priced.rates?.[code] !== bill.rates?.[code]}
                      onChange={(rate) => sale.rate(code, rate)}
                    />
                  ))}
                </View>
              )}
              <View style={[s.pills, row]}>
                <Pill
                  icon="document-text-outline"
                  label={c.billMore}
                  expanded={shown === "more"}
                  onPress={() => toggle("more")}
                />
              </View>
              {shown === "more" && (
                <View style={s.more}>
                  <FormField
                    label={words.number}
                    value={bill.numbered ? bill.number : nextBillNumber(inventory.book.rows)}
                    maxLength={32}
                    selectTextOnFocus
                    autoCapitalize="characters"
                    autoCorrect={false}
                    style={LTR_INPUT}
                    onChangeText={(number) => sale.set({ number, numbered: true })}
                  />
                  {!bill.customerId && (
                    <FormField
                      label={words.customerHint}
                      value={bill.customer}
                      maxLength={100}
                      onChangeText={(name) => sale.set({ customer: name })}
                    />
                  )}
                  <FormField
                    label={words.note}
                    value={bill.note}
                    multiline
                    maxLength={500}
                    onChangeText={(note) => sale.set({ note })}
                  />
                </View>
              )}
            </BillView>
          )}
        </SheetKeyboardAvoidingView>
        {picking && failed && !people && (
          // The list of customers could not be read. The bill stays as it is.
          <View style={s.failed}>
            <Text style={[p.attention, dir]}>{words.customerUnavailable}</Text>
            <Button
              variant="secondary"
              label={t("common.retry")}
              onPress={() => setRound((n) => n + 1)}
            />
          </View>
        )}
      </SheetSurface>
    </ProtectedModal>
  );
}

function Discount({
  percent,
  value,
  currency,
  error,
  onChange,
}: {
  percent: boolean;
  value: string;
  currency: string;
  error?: string;
  onChange: (change: { percent?: boolean; discount?: string }) => void;
}) {
  const { row, locale } = useLocaleText();
  const words = billBookCopy[locale];
  return (
    <View style={s.discount}>
      <FormField
        accessibilityLabel={percent ? words.percentage : words.fixed}
        placeholder="0"
        keyboardType="decimal-pad"
        style={LTR_INPUT}
        selectTextOnFocus
        maxLength={24}
        value={value}
        error={error}
        onChangeText={(discount) => onChange({ discount })}
        trailing={
          <View accessibilityRole="radiogroup" style={[s.kinds, row]}>
            {[false, true].map((kind) => (
              <Pressable
                key={String(kind)}
                accessibilityRole="radio"
                accessibilityLabel={kind ? words.percentage : words.fixed}
                accessibilityState={{ checked: percent === kind }}
                onPress={() => onChange({ percent: kind })}
                style={[s.kind, percent === kind && s.kindChosen]}
              >
                <Text style={s.kindText}>{kind ? "%" : getCurrencyLabel(currency)}</Text>
              </Pressable>
            ))}
          </View>
        }
      />
      <View style={[s.presets, row]}>
        {PRESETS.map((rate) => (
          <Pressable
            key={rate}
            accessibilityRole="button"
            onPress={() => {
              Keyboard.dismiss();
              onChange({ percent: true, discount: String(rate) });
            }}
            style={({ pressed }) => [s.preset, pressed && p.pressed]}
          >
            <Text style={s.kindText}>{rate}%</Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/** The customer takes the goods and pays later. The only question left is whether some
 *  of it was paid now. */
function AccountStep({
  name,
  reference,
  currency,
  totalMinor,
  paid,
  by,
  onPaid,
  onBy,
  problem,
  saving,
  onBack,
  onCustomer,
  onSave,
}: {
  name: string;
  reference?: string;
  currency: string;
  totalMinor: number;
  /** Kept with the bill, so a phone call or the app lock doesn't empty it. */
  paid: string;
  by: "cash" | "bank";
  onPaid: (paid: string) => void;
  onBy: (by: "cash" | "bank") => void;
  problem?: string;
  saving: boolean;
  onBack: () => void;
  onCustomer: () => void;
  onSave: (paid: string, by: "cash" | "bank") => void;
}) {
  const { c, rtl, row, dir, locale } = useLocaleText();
  const words = billBookCopy[locale];
  const now = paid.trim() ? parsePrice(paid) : 0;
  const due = now !== null && now <= totalMinor ? totalMinor - now : null;
  const label = getCurrencyLabel(currency);
  return (
    <>
      <ScreenHeader title={c.onAccount} isRTL={rtl} onBack={onBack} backDisabled={saving} />
      <SheetScrollView
        style={p.grow}
        contentContainerStyle={s.account}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        pointerEvents={saving ? "none" : "auto"}
      >
        <Pressable
          testID="account-customer"
          accessibilityRole="button"
          accessibilityHint={words.chooseAccount}
          onPress={onCustomer}
          style={({ pressed }) => [s.person, row, pressed && p.pressed]}
        >
          <View style={p.grow}>
            <Text style={[p.title, dir]}>{name}</Text>
            {!!reference && <Text style={[p.hint, dir]}>{reference}</Text>}
          </View>
          <Text style={s.change}>{c.change}</Text>
        </Pressable>
        <View style={[s.sum, row]}>
          <Text style={[p.body, p.grow, dir]}>{c.total}</Text>
          <Text style={p.amount}>{moneyText(totalMinor, label)}</Text>
        </View>
        <FormField
          label={amountLabelWithCurrency(c.paidNow, currency)}
          value={paid}
          placeholder="0"
          keyboardType="decimal-pad"
          maxLength={24}
          selectTextOnFocus
          style={LTR_INPUT}
          error={due === null ? words.invalidPaid : undefined}
          onChangeText={onPaid}
        />
        {!!now && (
          <View accessibilityRole="radiogroup" style={[s.kinds, row]}>
            {(["cash", "bank"] as const).map((way) => (
              <Pressable
                key={way}
                accessibilityRole="radio"
                accessibilityState={{ checked: by === way }}
                onPress={() => onBy(way)}
                style={[s.kind, p.grow, by === way && s.kindChosen]}
              >
                <Text style={s.kindText}>{way === "cash" ? c.cash : c.online}</Text>
              </Pressable>
            ))}
          </View>
        )}
      </SheetScrollView>
      <EntrySaveBar>
        {!!problem && (
          <Text accessibilityLiveRegion="polite" style={[p.attention, dir]}>
            {problem}
          </Text>
        )}
        <View style={[s.due, row]}>
          <Text style={[p.title, p.grow, dir]}>{say(locale, "goesOnAccount", { name })}</Text>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5} style={s.dueAmount}>
            {due === null ? "—" : moneyText(due, label)}
          </Text>
        </View>
        <Button
          size="hero"
          fullWidth
          label={c.save}
          loading={saving}
          disabled={due === null || saving}
          onPress={() => onSave(paid.trim() || "0", by)}
        />
      </EntrySaveBar>
    </>
  );
}

const s = StyleSheet.create({
  head: { gap: space.sm, paddingBottom: space.xs },
  pills: { flexWrap: "wrap", gap: space.sm, paddingTop: space.sm },
  rates: { paddingTop: space.lg, gap: space.sm },
  more: { paddingTop: space.lg },
  discount: { paddingTop: space.md },
  kinds: {
    gap: 2,
    padding: 3,
    borderRadius: radius.md,
    backgroundColor: colors.bgMuted,
  },
  kind: {
    minWidth: 58,
    minHeight: 40,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: space.sm,
    borderRadius: radius.md - 3,
    borderWidth: 1,
    borderColor: "transparent",
  },
  kindChosen: { backgroundColor: colors.bgDefault, borderColor: colors.borderEmphasis },
  kindText: { ...typography.labelBold, color: colors.textEmphasis },
  presets: { gap: space.sm, marginTop: -space.sm },
  preset: {
    flex: 1,
    minHeight: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.md,
    backgroundColor: colors.bgMuted,
  },
  failed: { gap: space.sm, padding: space.lg },
  account: { padding: space.lg, gap: space.lg },
  person: {
    minHeight: 60,
    alignItems: "center",
    gap: space.md,
    paddingHorizontal: space.md,
    paddingVertical: space.sm,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderDefault,
  },
  change: { ...typography.label, color: colors.textSubtle },
  sum: { alignItems: "center", gap: space.md },
  due: { alignItems: "center", gap: space.md },
  dueAmount: {
    ...typography.heading,
    color: colors.textEmphasis,
    flexShrink: 1,
    fontVariant: ["tabular-nums"],
  },
});
