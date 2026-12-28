import { Ionicons } from "@expo/vector-icons";
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useMemo, useRef, useState } from "react";
import {
  AppState,
  BackHandler,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { MoneyPaper } from "../components/MoneyPaper";
import { Button } from "../components/Button";
import { CalendarDayPicker } from "../components/CalendarDayPicker";
import { CurrencySelector } from "../components/CurrencySelector";
import { EmptyState } from "../components/EmptyState";
import { FormField, LTR_INPUT } from "../components/FormField";
import { EntrySaveBar } from "../components/EntrySaveBar";
import { AmountRate } from "../components/RateSuggestion";
import { useFieldProblem } from "../components/useFieldProblem";
import { useMoneyBack } from "../components/useMoneyBack";
import { ScreenHeader } from "../components/SettingsScreen";
import { useToast } from "../components/Toast";
import { captureCurrentSession } from "../lib/auth";
import { useCalendar } from "../lib/calendar";
import { transferSides } from "../lib/from-to";
import { colors } from "../lib/colors";
import {
  getCurrencyLabel,
  getCurrentCurrencyCode,
  getEnabledCurrencies,
  hasCurrencyChoice,
} from "../lib/currency";
import { customerPickerMatches } from "../lib/customer-picker-search";
import { customerDetails, customerReference, namesakeCodes } from "../lib/customer-reference";
import {
  getAccountIdSync,
  getActiveVaultIdSyncMaybe,
  isLimitedVault,
  onAccountIdentityChanged,
  onLimitedAccessChanged,
} from "../lib/db-tx";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { withEntryDay } from "../lib/entry-date";
import { formatAmount, formatDate } from "../lib/format";
import { getLocale, t } from "../lib/i18n";
import { useLedgerRefresh } from "../lib/ledger-events";
import { parseAmountInput, toMinorUnits } from "../lib/money";
import { usePro } from "../lib/pro";
import { isMetal } from "../lib/receipt-method";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { transferCopy } from "../lib/transfer-copy";
import { readTransferFill, type FilledLeg, type TransferParams } from "../lib/transfer-fill";
import {
  transferBalances,
  transferRate,
  validateTransfer,
  type TransferAccount,
  type TransferDraft,
} from "../lib/transfer-model";
import {
  createTransfer,
  readTransferAccounts,
  TransferError,
  transferCreditWarning,
} from "../lib/transfers";
import { useActiveVaultWriteCaps } from "../lib/use-vault-role";

type Side = "from" | "to";
type Leg = FilledLeg;
type Book = { accounts: TransferAccount[]; currencies: string[] };
type Review = {
  draft: TransferDraft;
  from: TransferAccount;
  to: TransferAccount;
  after: { from: number; to: number };
  warning: boolean;
  /** The side whose balance goes to the other one. */
  moved?: Side;
};

// Do not silently confirm a changed balance or a renamed customer. Activity
// on unrelated customers or in other currencies doesn't interrupt a review.
function unchanged(review: Review, book: Book) {
  return (["from", "to"] as const).every((side) => {
    const previous = review[side];
    const current = book.accounts.find((a) => a.id === previous.id);
    const code = side === "from" ? review.draft.fromCurrency : review.draft.toCurrency;
    return (
      book.currencies.includes(code) &&
      current?.name === previous.name &&
      current.phone === previous.phone &&
      (current.balances[code] ?? 0) === (previous.balances[code] ?? 0)
    );
  });
}

export default function TransferScreen() {
  const gold = usePro();
  return <CustomerTransfer key={gold.account} />;
}

function CustomerTransfer() {
  const router = useRouter();
  const params = useLocalSearchParams<TransferParams>();
  // Again after an undone transfer, or the other way round: filled in once, and
  // from then on it is a draft like any other.
  const [filled] = useState(() => readTransferFill(params));
  const { conversion, moving } = filled;
  const toast = useToast();
  const locale = getLocale(),
    copy = transferCopy[locale];
  const rtl = useIsRTL(),
    dir = textDir(rtl),
    row = rowDir(rtl);
  const calendar = useCalendar();
  const { fontScale, width } = useWindowDimensions();
  const stackFields = fontScale > 1.3 || width < 350;
  const [{ vault, account }] = useState(() => ({
    vault: getActiveVaultIdSyncMaybe(),
    account: getAccountIdSync(),
  }));
  const caps = useActiveVaultWriteCaps(vault);
  const addingCustomer = useRef(false);
  const focused = useRef(false);
  const generation = useRef(0);
  const writing = useRef(false);
  const typingDate = useRef(false);
  const savedWhileAway = useRef(false);
  const [busy, setBusy] = useState(false);
  const [book, setBook] = useState<Book | null>(null);
  const [failure, setFailure] = useState("");
  const [error, setError] = useState("");
  const fields = useFieldProblem(error, setError);
  const [picker, setPicker] = useState<Side | null>(null);
  const [search, setSearch] = useState("");
  const [from, setFrom] = useState<Leg>(filled.from);
  const [to, setTo] = useState<Leg>(filled.to);
  const [day, setDay] = useState(() => filled.day ?? Date.now());
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [note, setNote] = useState(filled.note);
  const [review, setReview] = useState<Review | null>(null);

  const current = useCallback(
    () =>
      focused.current &&
      !!vault &&
      getActiveVaultIdSyncMaybe() === vault &&
      getAccountIdSync() === account &&
      !isLimitedVault(vault),
    [vault, account],
  );

  const load = useCallback(async () => {
    const run = ++generation.current;
    try {
      if (!vault || !current()) throw new TransferError("access");
      const session = await captureCurrentSession();
      if (!current()) throw new TransferError("access");
      const [{ accounts, canCreate }, enabled] = await Promise.all([
        readTransferAccounts(session, vault),
        getEnabledCurrencies(vault),
      ]);
      if (generation.current !== run) return;
      if (!current() || !canCreate) throw new TransferError("access");
      const currencies = conversion ? enabled.filter((code) => !isMetal(code)) : enabled;
      const held = moving && accounts.find((a) => a.id === params.move)?.balances;
      const codes = held ? currencies.filter((code) => held[code]) : currencies;
      const defaultCode =
        [params.currency, getCurrentCurrencyCode()].find((c) => c && codes.includes(c)) ??
        codes[0] ??
        "";
      setFrom((prev) => (prev.currency ? prev : { ...prev, currency: defaultCode }));
      const targetCode = conversion
        ? (currencies.find((code) => code !== defaultCode) ?? "")
        : defaultCode;
      setTo((prev) => (prev.currency ? prev : { ...prev, currency: targetCode }));
      setBook({ accounts, currencies });
      setFailure("");
    } catch (e) {
      if (generation.current !== run) return;
      setBook(null);
      setReview(null);
      setPicker(null);
      setFailure(e instanceof TransferError ? copy[e.code] : copy.failed);
    }
  }, [vault, current, params.currency, params.move, copy, conversion, moving]);

  useLedgerRefresh(vault, () => {
    if (focused.current && !writing.current) void load();
  });
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      addingCustomer.current = false;
      setBusy(writing.current);
      const refresh = () => {
        void load();
      };
      refresh();
      const stopIdentity = onAccountIdentityChanged(refresh);
      const stopAccess = onLimitedAccessChanged(refresh);
      const state = AppState.addEventListener("change", (next) => {
        if (next === "active") refresh();
      });
      return () => {
        focused.current = false;
        generation.current++;
        stopIdentity();
        stopAccess();
        state.remove();
      };
    }, [load]),
  );

  const { request, finish: leave, dialog } = useMoneyBack(
    from.text !== filled.from.text || to.text !== filled.to.text || note !== filled.note,
    busy,
  );
  const back = useCallback(() => {
    if (writing.current) return;
    if (picker) setPicker(null);
    else if (review) {
      setReview(null);
      setError("");
    } else if (calendarOpen) setCalendarOpen(false);
    else request(() => router.back());
  }, [picker, review, calendarOpen, router, request]);
  const finish = useCallback(() => leave(() => {
    if (
      params.returnTo &&
      (params.returnTo === params.from ||
        params.returnTo === params.to ||
        params.returnTo === params.convert)
    ) {
      router.dismissTo({ pathname: "/person/[id]", params: { id: params.returnTo } });
    } else router.back();
  }), [params.from, params.to, params.convert, params.returnTo, router, leave]);
  useFocusEffect(
    useCallback(() => {
      if (savedWhileAway.current) {
        savedWhileAway.current = false;
        finish();
        return;
      }
      const listener = BackHandler.addEventListener("hardwareBackPress", () => {
        back();
        return true;
      });
      return () => listener.remove();
    }, [back, finish]),
  );

  const source = book?.accounts.find((a) => a.id === from.id);
  const destination = book?.accounts.find((a) => a.id === to.id);
  const pairCodes = source && destination ? namesakeCodes([source, destination]) : undefined;
  const pickerCodes = useMemo(() => namesakeCodes(book?.accounts ?? []), [book]);
  const same = from.currency === to.currency;
  const open = moving && source && book ? book.currencies.filter((c) => source.balances[c]) : [];
  const sourceBalance = source?.balances[from.currency] ?? 0;
  // A customer who owes the shop is relieved by a payment: the first customer
  // then stands on the second side of the saved pair.
  const sourceIsPayment = (conversion || moving) && sourceBalance > 0;
  const sent = parseAmountInput(from.text);
  const received = same ? sent : parseAmountInput(to.text);
  const stale = !!review && (!book || !unchanged(review, book));
  const disabledCode =
    book && (!book.currencies.includes(from.currency) || !book.currencies.includes(to.currency));
  const choices = useMemo(() => {
    if (!picker || !book) return [];
    const omit = picker === "from" ? to.id : from.id;
    return customerPickerMatches(
      search,
      book.accounts.filter((a) => a.id !== omit),
    );
  }, [book, picker, from.id, to.id, search]);

  function changeCurrency(side: Side, currency: string) {
    setError("");
    if (moving) {
      if (currency === from.currency) return;
      // Both sides keep the same currency. Nothing is converted here.
      setFrom({ ...from, currency, text: "", currencyChosen: true });
      setTo({ ...to, currency });
    } else if (side === "from" && currency !== from.currency) {
      setFrom({ ...from, currency, text: "", currencyChosen: true });
      if (currency === to.currency) setTo({ ...to, text: "" });
    } else if (side === "to" && currency !== to.currency) {
      setTo({ ...to, currency, text: "", currencyChosen: true });
    }
  }

  async function submit() {
    if (!book || !vault || writing.current || !current()) return;
    Keyboard.dismiss();
    if (typingDate.current) return setError(t("person.date.typeFinish"));
    if (!source) return fields.mark("from", from.id ? copy.shared : copy.chooseFrom);
    if (!destination) return fields.mark("to", to.id ? copy.shared : copy.chooseTo);
    if (!conversion && source.id === destination.id) return setError(copy.sameCustomer);
    if (!sent || !received) return fields.mark(!sent ? "fromAmount" : "toAmount", t("entry.invalidAmount"));
    if (disabledCode) return setError(t("entry.currency.disabled"));
    if (note.trim().length > 420) return setError(copy.noteLimit);
    if (conversion && (same || Math.abs(sourceBalance) < sent)) return fields.mark("fromAmount", copy.convertAmount);
    if (moving && Math.abs(sourceBalance) < sent) return fields.mark("fromAmount", copy.moveAmount);
    const [payer, payee] = sourceIsPayment ? [destination, source] : [source, destination];
    const draft: TransferDraft = review?.draft ?? {
      locale,
      fromId: payer.id,
      toId: payee.id,
      fromAmount: sourceIsPayment ? received : sent,
      toAmount: sourceIsPayment ? sent : received,
      fromCurrency: sourceIsPayment ? to.currency : from.currency,
      toCurrency: sourceIsPayment ? from.currency : to.currency,
      ...(conversion ? { exchangeSource: sourceIsPayment ? "to" : "from" } : {}),
      note: note.trim(),
      occurredAtMs: withEntryDay(Date.now(), day),
    };
    let after: Review["after"];
    try {
      validateTransfer(draft, book.currencies);
      after = transferBalances(
        payer.balances[draft.fromCurrency] ?? 0,
        payee.balances[draft.toCurrency] ?? 0,
        draft.fromAmount,
        draft.toAmount,
      );
    } catch {
      return setError(copy.invalid);
    }

    writing.current = true;
    setBusy(true);
    setError("");
    let saved = false;
    try {
      const session = await captureCurrentSession();
      if (!current()) throw new TransferError("access");
      const warning = await transferCreditWarning(session, vault, draft);
      if (!current()) throw new TransferError("access");
      if (!review) {
        setReview({
          draft,
          from: payer,
          to: payee,
          after,
          warning,
          ...(moving ? { moved: sourceIsPayment ? "to" : "from" } : {}),
        });
        return;
      }
      // Re-read on confirmation even if a live refresh hasn't yet reached this screen.
      const [{ accounts, canCreate }, currencies] = await Promise.all([
        readTransferAccounts(session, vault),
        getEnabledCurrencies(vault),
      ]);
      if (!current() || !canCreate) throw new TransferError("access");
      if (!unchanged(review, { accounts, currencies }) || (warning && !review.warning)) {
        throw new TransferError("changed");
      }
      const result = await createTransfer(session, vault, draft, {
        from: review.from.balances[draft.fromCurrency] ?? 0,
        to: review.to.balances[draft.toCurrency] ?? 0,
      });
      saved = true;
      if (current()) {
        toast.push(
          result.pending ? copy.pending : conversion ? copy.convertSaved : copy.saved,
          result.pending ? "info" : "success",
        );
      }
      if (focused.current) finish();
      else savedWhileAway.current = true;
    } catch (e) {
      if (!focused.current || saved) return;
      setReview(null);
      setError(e instanceof TransferError ? copy[e.code] : copy.storage);
      void load();
    } finally {
      // Keep the lock through the exit transition after a successful write.
      if (!saved) {
        writing.current = false;
        if (focused.current) setBusy(false);
      }
    }
  }

  function balance(value: number, code: string) {
    if (value === 0) return copy.settled;
    return `${value > 0 ? copy.theyOwe : copy.weOwe} ${ltrIsolate(`${value > 0 ? "+" : "−"}${formatAmount(value)}\u00a0${getCurrencyLabel(code)}`)}`;
  }

  function accountRow(side: Side, leg: Leg, customer?: TransferAccount) {
    const outgoing = side === "from";
    if (conversion && book) {
      return (
        <View style={s.account}>
          <CurrencySelector
            value={leg.currency}
            label={outgoing ? copy.convertFrom : copy.convertTo}
            onChange={(code) => changeCurrency(side, code)}
            disabled={busy}
            allowedCurrencies={book.currencies.filter(
              (code) => code !== (outgoing ? to.currency : from.currency),
            )}
            onOpen={Keyboard.dismiss}
          />
          <Text style={[s.body, dir]}>
            {balance(customer?.balances[leg.currency] ?? 0, leg.currency)}
          </Text>
        </View>
      );
    }
    const title = outgoing ? copy.chooseFrom : copy.chooseTo;
    // Red goes out and green comes in, also when a debt leaves the first customer.
    const gives = outgoing !== sourceIsPayment;
    const ink = gives ? colors.payText : colors.collectText;
    const fixed = moving && outgoing;
    // A debt that moves is saved as received from the first customer and given to the
    // other one. "From" and "To" would say the opposite of the two saved tallies.
    const word = moving && sourceIsPayment ? (outgoing ? copy.received : copy.gave) : copy[side];
    const reference = customer && customerReference(customer, pairCodes);
    return (
      <View ref={fields.anchor(side)} style={[s.account, !stackFields && row,
        !!fields.field(side).error && { borderWidth: 1, borderColor: colors.danger }]}>
        <Pressable
          accessibilityRole={fixed ? undefined : "button"}
          accessibilityLabel={fixed ? word : title}
          accessibilityValue={
            customer ? { text: `${bidiIsolate(customer.name)} · ${reference}` } : undefined
          }
          testID={`transfer-${side}`}
          disabled={busy || fixed}
          style={[s.choice, row, !stackFields && s.grow]}
          onPress={() => {
            Keyboard.dismiss();
            setSearch("");
            setPicker(side);
            setCalendarOpen(false);
          }}
        >
          <Ionicons
            name={gives ? "arrow-up-circle-outline" : "arrow-down-circle-outline"}
            size={24}
            color={ink}
          />
          <View style={s.grow}>
            <Text style={[s.label, dir, { color: ink }]}>{word}</Text>
            <Text style={[s.title, dir]}>{customer?.name ?? title}</Text>
            {reference && <Text style={[s.body, dir]}>{reference}</Text>}
            {customer && (
              <Text style={[s.body, dir]}>
                {balance(customer.balances[leg.currency] ?? 0, leg.currency)}
              </Text>
            )}
          </View>
          {!fixed && (
            <Ionicons
              name={rtl ? "chevron-back" : "chevron-forward"}
              size={16}
              color={colors.textSubtle}
            />
          )}
        </Pressable>
        {book && (!moving || fixed) &&
        hasCurrencyChoice(leg.currency, moving ? open : book.currencies) ? (
          <CurrencySelector
            value={leg.currency}
            label={`${word} · ${copy.currency}`}
            onChange={(code) => changeCurrency(side, code)}
            disabled={busy}
            allowedCurrencies={moving ? open : book.currencies}
            onOpen={Keyboard.dismiss}
          />
        ) : null}
      </View>
    );
  }

  function amountField(side: Side, leg: Leg) {
    const title = conversion
      ? copy.amount
      : same
        ? copy.amount
        : side === "from"
          ? copy.sourceAmount
          : copy.destinationAmount;
    return (
      <FormField
        label={`${title} (${ltrIsolate(getCurrencyLabel(leg.currency))})`}
        {...fields.field(side + "Amount")}
        testID={`transfer-${side}-amount`}
        keyboardType="decimal-pad"
        value={leg.text}
        placeholder="0"
        style={[s.amount, LTR_INPUT]}
        maxLength={24}
        editable={!busy}
        onChangeText={(text) => {
          setError("");
          (side === "from" ? setFrom : setTo)({ ...leg, text });
        }}
      />
    );
  }

  function reviewCard(data: Review, side: Side) {
    const outgoing = side === "from";
    const customer = data[side];
    const code = outgoing ? data.draft.fromCurrency : data.draft.toCurrency;
    const amount = outgoing ? data.draft.fromAmount : data.draft.toAmount;
    const ink = outgoing ? colors.payText : colors.collectText;
    const before = customer.balances[code] ?? 0;
    // A moved debt needs no "From" or "To": the line with the amount says who gave.
    const role = data.draft.exchangeSource
      ? side === data.draft.exchangeSource
        ? copy.convertFrom
        : copy.convertTo
      : data.moved === "to"
        ? null
        : copy[side];
    return (
      <MoneyPaper key={side} tone={outgoing ? "pay" : "collect"} name={code} style={s.card}>
        <Text style={[s.title, dir]}>
          {role ? `${role} · ` : ""}
          {bidiIsolate(customer.name)}
        </Text>
        <Text style={[s.body, dir]}>
          {customerReference(customer, namesakeCodes([data.from, data.to]))}
        </Text>
        <View style={[row, s.line]}>
          <Ionicons
            name={outgoing ? "arrow-up-circle-outline" : "arrow-down-circle-outline"}
            size={22}
            color={ink}
          />
          <Text style={[s.title, dir, s.grow, { color: ink }]}>
            {outgoing ? copy.gave : copy.received}{" "}
            {ltrIsolate(`${formatAmount(amount)}\u00a0${getCurrencyLabel(code)}`)}
          </Text>
        </View>
        <Text style={[s.body, dir]}>
          {copy.before} · {balance(before, code)}
        </Text>
        <Text style={[s.label, dir]}>
          {copy.after} · {balance(data.after[side], code)}
        </Text>
      </MoneyPaper>
    );
  }

  const heading = picker
    ? picker === "from"
      ? copy.chooseFrom
      : copy.chooseTo
    : review
      ? copy.review
      : conversion
        ? copy.convert
        : moving
          ? copy.move
          : copy.title;
  // What is left to convert or to move, however small.
  const outstanding = Math.abs(sourceBalance);
  const rate =
    !same && sent && received ? (
      <Text style={[s.label, dir]}>
        {copy.rate} ·{" "}
        {ltrIsolate(`1 ${from.currency} ≈ ${transferRate(sent, received)} ${to.currency}`)}
      </Text>
    ) : null;
  const message = stale
    ? copy.changed
    : disabledCode
      ? t("entry.currency.disabled")
      : (from.id && !source) || (to.id && !destination)
        ? copy.shared
        : (from.text && !sent) || (!same && to.text && !received)
          ? t("entry.invalidAmount")
          : error;
  const action = (
    <>
      {!!message && (
        <Text style={[s.error, dir]} accessibilityLiveRegion="polite">
          {message}
        </Text>
      )}
      <Button
        label={stale ? copy.back : review ? copy.confirm : copy.review}
        loading={busy}
        disabled={!stale && (!!disabledCode || (!!from.id && !source) || (!!to.id && !destination))}
        onPress={stale ? back : submit}
      />
    </>
  );
  return (
    <SafeAreaView style={s.page}>
      {dialog}
      <Stack.Screen options={{ gestureEnabled: !busy && !review && !picker }} />
      <ScreenHeader title={heading} isRTL={rtl} onBack={back} backDisabled={busy} />
      <KeyboardAvoidingView style={s.grow} behavior={Platform.OS === "ios" ? "padding" : "height"}>
        {!book ? (
          failure ? (
            <EmptyState
              title={failure}
              isRTL={rtl}
              action={<Button label={t("common.retry")} onPress={load} />}
            />
          ) : (
            <LoadingIndicator style={s.grow} color={colors.textDefault} />
          )
        ) : conversion && (!source || book.currencies.length < 2) ? (
          <EmptyState title={copy.convertUnavailable} isRTL={rtl} icon="swap-horizontal-outline" />
        ) : moving && !open.length ? (
          <EmptyState
            title={source ? copy.moveNothing : copy.moveShared}
            isRTL={rtl}
            icon="swap-horizontal-outline"
          />
        ) : !conversion && book.accounts.length < 2 ? (
          <EmptyState
            title={copy.noAccounts}
            subtitle={copy.privateOnly}
            isRTL={rtl}
            icon="swap-horizontal-outline"
            action={
              caps.resolved && caps.canAddPerson && caps.canCreate ? (
                <Button
                  label={t("personAdd.new")}
                  onPress={() => {
                    if (!current() || addingCustomer.current) return;
                    addingCustomer.current = true;
                    router.push({
                      pathname: "/person/new",
                      params: { mode: "add", returnTo: "transfer" },
                    });
                  }}
                />
              ) : undefined
            }
          />
        ) : picker ? (
          <View style={[s.form, s.grow]}>
            <FormField
              autoFocus
              value={search}
              placeholder={copy.search}
              accessibilityLabel={copy.search}
              onChangeText={setSearch}
              autoCorrect={false}
              returnKeyType="search"
            />
            <Text style={[s.body, dir]}>{copy.privateOnly}</Text>
            <FlatList
              data={choices}
              keyboardShouldPersistTaps="handled"
              keyExtractor={(a) => a.id}
              ListEmptyComponent={<EmptyState size="inline" title={copy.noMatches} isRTL={rtl} />}
              renderItem={({ item }) => {
                const leg = picker === "from" ? from : to;
                // Suggest the customer's default on first selection. Keep any
                // explicit choice and never relabel an amount already entered.
                const currency =
                  !moving &&
                  !leg.currencyChosen &&
                  !leg.text &&
                  !leg.id &&
                  item.currency &&
                  book.currencies.includes(item.currency)
                    ? item.currency
                    : leg.currency;
                const reference = customerDetails(item, pickerCodes);
                const currentBalance = balance(item.balances[currency] ?? 0, currency);
                return (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${bidiIsolate(item.name)} · ${reference} · ${currentBalance}`}
                    accessibilityState={{ selected: item.id === leg.id }}
                    style={({ pressed }) => [s.customer, row, pressed && s.pressed]}
                    onPress={() => {
                      Keyboard.dismiss();
                      (picker === "from" ? setFrom : setTo)({ ...leg, id: item.id, currency });
                      if (picker === "from" && !to.id && !to.text && !to.currencyChosen)
                        setTo({ ...to, currency });
                      setPicker(null);
                      setError("");
                    }}
                  >
                    <View style={s.grow}>
                      <Text style={[s.title, dir]}>{item.name}</Text>
                      <Text style={[s.body, dir]}>{reference}</Text>
                      <Text style={[s.body, dir]}>{currentBalance}</Text>
                    </View>
                    {item.id === leg.id && (
                      <Ionicons name="checkmark" size={20} color={colors.textDefault} />
                    )}
                  </Pressable>
                );
              }}
            />
          </View>
        ) : (
          <>
            <ScrollView
              key={review ? "review" : "form"}
              ref={fields.scroll}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={s.form}
            >
              {review ? (
                <>
                  {transferSides(review.draft.exchangeSource ?? review.moved).map((side) =>
                    reviewCard(review, side),
                  )}
                  {rate}
                  <Text style={[s.body, dir]}>
                    {copy.date} · {formatDate(review.draft.occurredAtMs)}
                  </Text>
                  {!!review.draft.note && <Text style={[s.label, dir]}>{review.draft.note}</Text>}
                  {review.warning && <Text style={[s.warning, dir]}>{copy.creditWarning}</Text>}
                  <Text style={[s.body, dir]}>
                    {copy.recordOnly} {copy.reverseHint}
                  </Text>
                  {/* On small screens, pass the amounts and credit warning before confirming. */}
                  {action}
                </>
              ) : (
                <>
                  <Text style={[s.body, dir]}>
                    {conversion
                      ? copy.convertHint
                      : moving
                        ? sourceIsPayment
                          ? copy.moveDebt
                          : copy.moveCredit
                        : copy.intro}{" "}
                    {copy.recordOnly}
                  </Text>
                  <MoneyPaper tone="neutral" name={`${from.currency}${to.currency}`} style={s.card}>
                    {accountRow("from", from, source)}
                    <View style={[row, s.line]}>
                      <View style={s.divider} />
                      {moving ? (
                        <Ionicons name="arrow-down" size={18} color={colors.textSubtle} />
                      ) : (
                        <Pressable
                          accessibilityRole="button"
                          testID="transfer-swap"
                          disabled={busy}
                          style={({ pressed }) => [s.swap, row, pressed && s.pressed]}
                          onPress={() => {
                            Keyboard.dismiss();
                            setFrom({ ...to, text: conversion ? "" : same ? from.text : to.text });
                            setTo({ ...from, text: conversion || same ? "" : from.text });
                            setError("");
                          }}
                        >
                          <Ionicons
                            name="swap-vertical-outline"
                            size={18}
                            color={colors.textEmphasis}
                          />
                          <Text style={s.label}>{conversion ? copy.swapCurrencies : copy.swap}</Text>
                        </Pressable>
                      )}
                      <View style={s.divider} />
                    </View>
                    {accountRow("to", to, destination)}
                  </MoneyPaper>
                  {amountField("from", from)}
                  {(conversion || moving) && outstanding > 0 && (
                    <Pressable
                      accessibilityRole="button"
                      testID="transfer-convert-all"
                      disabled={busy}
                      hitSlop={10}
                      style={({ pressed }) => [s.all, row, pressed && s.pressed]}
                      onPress={() => {
                        setError("");
                        setFrom({ ...from, text: String(outstanding) });
                      }}
                    >
                      <Text style={s.allText}>{conversion ? copy.convertAll : copy.moveAll}</Text>
                      <Text style={s.body}>
                        {ltrIsolate(
                          `${formatAmount(outstanding)}\u00a0${conversion ? from.currency : getCurrencyLabel(from.currency)}`,
                        )}
                      </Text>
                    </Pressable>
                  )}
                  {!same && amountField("to", to)}
                  {!same && !busy && (
                    <AmountRate
                      from={{ currency: from.currency, minor: sent ? toMinorUnits(sent) : 0 }}
                      to={{ currency: to.currency, minor: received ? toMinorUnits(received) : 0 }}
                      onChange={(side, text) => {
                        setError("");
                        if (side === "from") setFrom({ ...from, text });
                        else setTo({ ...to, text });
                      }}
                    />
                  )}
                  {rate}
                  <Pressable
                    style={[s.date, row]}
                    accessibilityRole="button"
                    disabled={busy}
                    accessibilityState={{ expanded: calendarOpen }}
                    onPress={() => {
                      Keyboard.dismiss();
                      setCalendarOpen(!calendarOpen);
                    }}
                  >
                    <Ionicons name="calendar-outline" size={20} color={colors.textSubtle} />
                    <Text style={[s.label, dir, s.grow]}>
                      {copy.date} · {formatDate(day)}
                    </Text>
                    <Ionicons
                      name={calendarOpen ? "chevron-up" : "chevron-down"}
                      size={16}
                      color={colors.textSubtle}
                    />
                  </Pressable>
                  {calendarOpen && (
                    <CalendarDayPicker
                      value={day}
                      calendar={calendar}
                      isRTL={rtl}
                      disabled={busy}
                      minimum={new Date(1970, 0, 2).getTime()}
                      onChange={(value) => {
                        setDay(value);
                        setCalendarOpen(false);
                      }}
                      onTyping={(typing) => {
                        typingDate.current = typing;
                        if (!typing) setError("");
                      }}
                    />
                  )}
                  <FormField
                    label={t("entry.note.label")}
                    value={note}
                    maxLength={420}
                    placeholder={copy.optional}
                    multiline
                    editable={!busy}
                    onChangeText={setNote}
                  />
                </>
              )}
            </ScrollView>
            {!review && <EntrySaveBar>{action}</EntrySaveBar>}
          </>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  grow: { flex: 1, minWidth: 0 },
  form: { padding: space.lg, gap: space.lg },
  account: { gap: space.md, alignItems: "stretch" },
  choice: { gap: space.sm, alignItems: "center", minHeight: TOUCH_MIN },
  title: { ...typography.title, color: colors.textEmphasis },
  body: { ...typography.body, color: colors.textSubtle },
  label: { ...typography.labelBold, color: colors.textDefault },
  card: {
    borderRadius: radius.lg,
    padding: space.lg,
    gap: space.sm,
  },
  all: { alignItems: "center", gap: space.sm, marginTop: -space.sm },
  allText: { ...typography.labelBold, color: colors.textEmphasis, textDecorationLine: "underline" },
  line: { gap: space.sm, alignItems: "center" },
  swap: {
    backgroundColor: colors.bgDefault,
    borderRadius: radius.pill,
    borderColor: colors.borderDefault,
    borderWidth: 1,
    paddingHorizontal: space.md,
    minHeight: TOUCH_MIN,
    gap: space.xs,
    alignItems: "center",
  },
  divider: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.borderEmphasis },
  amount: { ...typography.heading, lineHeight: undefined },
  date: { gap: space.sm, alignItems: "center", minHeight: TOUCH_MIN },
  warning: {
    ...typography.label,
    padding: space.md,
    borderRadius: radius.md,
    backgroundColor: colors.payBg,
    color: colors.payText,
  },
  error: { ...typography.body, color: colors.payText },
  customer: {
    alignItems: "center",
    minHeight: TOUCH_MIN,
    paddingVertical: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderDefault,
  },
  pressed: { backgroundColor: colors.bgMuted },
});
