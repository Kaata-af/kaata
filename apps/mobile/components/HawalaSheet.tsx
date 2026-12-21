import { randomUUID } from "expo-crypto";
import { useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { captureCurrentSession } from "../lib/auth";
import { billBookCopy } from "../lib/bill-book-copy";
import { useCalendar } from "../lib/calendar";
import { colors } from "../lib/colors";
import { getCurrentCurrencyCode, getEnabledCurrencies } from "../lib/currency";
import { customerReference } from "../lib/customer-reference";
import { toAsciiDigits } from "../lib/digits";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { withEntryDay } from "../lib/entry-date";
import { formatDate } from "../lib/format";
import { hawalaCopy } from "../lib/hawala-copy";
import {
  hawalaMessage,
  hawalaNumber,
  hawalaWhatsAppPhone,
  makeHawala,
  type HawalaDraft,
  type HawalaInput,
  type HawalaRecord,
  type HawalaWhatsAppTarget,
} from "../lib/hawala-model";
import {
  HawalaError,
  prepareHawala,
  reviewHawala,
  submitHawala,
  type HawalaAccount,
  type HawalaReview,
} from "../lib/hawalas";
import { getLocale } from "../lib/i18n";
import { toMinorUnits } from "../lib/money";
import { isMetal } from "../lib/receipt-method";
import { PHONE_SEARCH_MIN_DIGITS, searchContacts, searchPeople } from "../lib/search";
import { syncActiveVaultNow } from "../lib/sync";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { transactionCopy } from "../lib/transaction-copy";
import { syncTransactions } from "../lib/transaction-sync";
import { formatTransactionAmount as money } from "../lib/transaction-view";
import { transferCopy } from "../lib/transfer-copy";
import { readTransferAccounts } from "../lib/transfers";
import { Button } from "./Button";
import { CalendarDayPicker } from "./CalendarDayPicker";
import { ConfirmDialog } from "./ConfirmDialog";
import { CurrencySelector } from "./CurrencySelector";
import { EmptyState } from "./EmptyState";
import { FormField, LTR_INPUT } from "./FormField";
import { LoadingIndicator } from "./LoadingIndicator";
import { SheetFlatList, SheetKeyboardAvoidingView, SheetScrollView } from "./PageSheet";
import { ProtectedModal } from "./ProtectedModal";
import { ScreenHeader } from "./SettingsScreen";
import { useSheetMotionPreference } from "./SheetBackdrop";
import { SheetSurface } from "./SheetSurface";
import { ToastHost, useToast } from "./Toast";

type Side = "sender" | "recipient";
type Props = {
  vault: string;
  entries: HawalaRecord[];
  initial: "new" | HawalaRecord;
  direction: HawalaInput["direction"];
  current: () => boolean;
  share: (
    entry: HawalaRecord,
    app: "whatsapp" | "telegram" | "copy" | "print",
    target?: HawalaWhatsAppTarget,
  ) => void;
  onClose: () => void;
  onSaved: (record: HawalaRecord) => void;
};

export function HawalaSheet({
  vault,
  entries,
  initial,
  direction,
  current,
  share,
  onClose,
  onSaved,
}: Props) {
  const lang = getLocale();
  const c = hawalaCopy[lang],
    tx = transactionCopy[lang],
    transfer = transferCopy[lang];
  const rtl = useIsRTL(),
    dir = textDir(rtl),
    row = rowDir(rtl);
  const reduced = useSheetMotionPreference();
  const calendar = useCalendar();
  const toast = useToast();
  const [draft, setDraft] = useState<HawalaDraft>(() => ({
    id: randomUUID(),
    direction,
    number: hawalaNumber(entries, direction),
    origin: "",
    destination: "",
    district: "",
    currency: "",
    amount: "",
    sender: { name: "", phone: "" },
    recipient: { name: "", phone: "" },
    occurred_at_ms: Date.now(),
  }));
  const [review, setReview] = useState<HawalaReview | null>(null);
  const [accounts, setAccounts] = useState<HawalaAccount[]>([]);
  const [currencies, setCurrencies] = useState<string[] | null>(null);
  const [dateOpen, setDateOpen] = useState(false);
  const [picking, setPicking] = useState<Side | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [discard, setDiscard] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [load, setLoad] = useState(0);
  const mounted = useRef(true);
  const writing = useRef(false);
  const pending = useRef<Awaited<ReturnType<typeof prepareHawala>> | null>(null);
  const saved = initial === "new" ? null : initial;
  const detail = saved ?? review?.input;
  const live = () => mounted.current && current();

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (saved) return;
    let stopped = false;
    setError("");
    void captureCurrentSession()
      .then(async (session) => {
        const [{ accounts, canCreate }, enabled] = await Promise.all([
          readTransferAccounts(session, vault),
          getEnabledCurrencies(vault),
        ]);
        if (stopped) return;
        if (!canCreate) throw new HawalaError("access");
        const codes = enabled.filter((code) => !isMetal(code));
        if (!codes.length) throw new HawalaError("invalid");
        const preferred = getCurrentCurrencyCode();
        setAccounts(accounts);
        setCurrencies(codes);
        setDraft((old) => ({ ...old, currency: codes.includes(preferred) ? preferred : codes[0] }));
      })
      .catch((e) => {
        if (!stopped) setError(e instanceof HawalaError ? c[e.code] : transfer.failed);
      });
    return () => {
      stopped = true;
    };
  }, [load, vault, saved, c, transfer]);

  const options = useMemo(() => {
    if (!picking) return [];
    const other = draft[picking === "sender" ? "recipient" : "sender"].relationship_id;
    const list = accounts.filter((a) => a.relationshipId !== other);
    const search = toAsciiDigits(query.trim());
    return /^[+\d\s()-]+$/.test(search) &&
      search.replace(/\D/g, "").length >= PHONE_SEARCH_MIN_DIGITS
      ? searchContacts("", "", search, list)
      : searchPeople(search, list);
  }, [picking, accounts, draft, query]);

  function back() {
    if (writing.current) return;
    Keyboard.dismiss();
    if (saved) onClose();
    else if (picking) setPicking(null);
    else if (review && !pending.current) {
      setReview(null);
      setError("");
    } else if (dirty && !pending.current) setDiscard(true);
    else onClose();
  }
  function update(change: Partial<HawalaDraft>) {
    if (writing.current || review || saved) return;
    setDraft((old) => ({ ...old, ...change }));
    setError("");
    setDirty(true);
  }

  async function submit() {
    if (!live() || writing.current || saved || !currencies) return;
    Keyboard.dismiss();
    writing.current = true;
    setBusy(true);
    setError("");
    try {
      if (!review) {
        let input: HawalaInput;
        try {
          input = makeHawala(
            { ...draft, occurred_at_ms: withEntryDay(Date.now(), draft.occurred_at_ms) },
            currencies,
          );
        } catch {
          throw new HawalaError("invalid");
        }
        if (entries.some((r) => r.direction === input.direction && r.number === input.number))
          throw new HawalaError("duplicate");
        const snapshot = await reviewHawala(await captureCurrentSession(), vault, input);
        if (live()) setReview(snapshot);
        return;
      }
      if (!pending.current)
        pending.current = await prepareHawala(await captureCurrentSession(), vault, review);
      if (!live()) return;
      const record = await submitHawala(pending.current);
      if (live()) {
        onSaved(record);
        toast.push(c.saved, "success");
      }
      // Pull the authoritative entries into the local projection, then
      // refresh the cash book too. A delayed pull cannot undo a saved slip.
      void syncActiveVaultNow();
      void syncTransactions(vault, true).catch(() => {});
    } catch (e) {
      if (!live()) return;
      // Timeout or a malformed response may follow a committed POST. Retry
      // only the identical signed request or close and check the journal.
      if (e instanceof HawalaError && e.code !== "storage") pending.current = null;
      setError(e instanceof HawalaError ? c[e.code] : c.storage);
    } finally {
      writing.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  function party(side: Side) {
    const person = draft[side];
    const account = accounts.find((a) => a.relationshipId === person.relationship_id);
    return (
      <View style={s.card}>
        <Text style={[s.title, dir]}>{c[side]}</Text>
        <View style={[row, s.row]}>
          <View style={s.grow}>
            <Button
              label={c.cash}
              variant={account ? "secondary" : "primary"}
              onPress={() => {
                if (person.relationship_id)
                  update({ [side]: { ...person, relationship_id: undefined } });
              }}
            />
          </View>
          <View style={s.grow}>
            <Button
              label={c.account}
              variant={account ? "primary" : "secondary"}
              onPress={() => {
                Keyboard.dismiss();
                setQuery(account ? "" : person.name);
                setPicking(side);
              }}
            />
          </View>
        </View>
        {account ? (
          <Text style={[s.label, dir]}>
            {bidiIsolate(account.name)} · {customerReference(account)}
          </Text>
        ) : (
          <FormField
            required
            label={c.name}
            testID={"hawala-" + side}
            value={person.name}
            maxLength={100}
            onChangeText={(name) => update({ [side]: { ...person, name } })}
          />
        )}
        <FormField
          label={c.fatherName}
          accessibilityLabel={c[side] + " · " + c.fatherName}
          testID={"hawala-" + side + "-father"}
          placeholder={c.optional}
          value={person.father_name ?? ""}
          maxLength={100}
          autoCorrect={false}
          onChangeText={(father_name) => update({ [side]: { ...person, father_name } })}
        />
        <FormField
          label={c.phone}
          accessibilityLabel={c[side] + " · " + c.phone}
          hint={
            (side === "recipient" || person.phone.trim()) && !hawalaWhatsAppPhone(person.phone)
              ? c.whatsappPhone
              : undefined
          }
          placeholder={c.optional}
          style={LTR_INPUT}
          keyboardType="phone-pad"
          maxLength={32}
          value={person.phone}
          onChangeText={(phone) => update({ [side]: { ...person, phone } })}
        />
      </View>
    );
  }
  const title = saved ? c.title : picking ? c.choose : review ? c.review : c.new;
  const recipient = saved && hawalaWhatsAppPhone(saved.recipient.phone);
  const sender = saved && hawalaWhatsAppPhone(saved.sender.phone);
  function whatsappButton(target: HawalaWhatsAppTarget, number: string | null, primary = false) {
    if (!saved) return null;
    const label =
      target === "choose" || !number
        ? c.chooseChat
        : c.whatsappTo +
          " " +
          bidiIsolate(saved[target].name) +
          "\n" +
          c[target] +
          " · " +
          ltrIsolate("+" + number);
    return (
      <Button
        fullWidth
        label={label}
        icon="logo-whatsapp"
        variant={primary ? "primary" : "secondary"}
        onPress={() => share(saved, "whatsapp", target)}
      />
    );
  }
  return (
    <ProtectedModal
      visible
      sheet={busy || discard ? "locked" : saved ? "dismissible" : "guarded"}
      animationType={reduced ? "none" : "slide"}
      onRequestClose={back}
    >
      <SheetSurface fullScreen style={s.page}>
        <ScreenHeader title={title} isRTL={rtl} onBack={back} backDisabled={busy} />
        <SheetKeyboardAvoidingView
          style={s.grow}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          {detail ? (
            <SheetScrollView key={saved ? "receipt" : "review"} contentContainerStyle={s.form}>
              {!saved && <HawalaDetails input={detail} review={review} />}
              <View style={s.message}>
                <Text style={[s.hint, dir]}>{c.message}</Text>
                <Text selectable style={[s.title, textDir(true)]}>
                  {hawalaMessage(detail)}
                </Text>
              </View>
              <Text style={[s.hint, dir]}>{c.private}</Text>
              {saved ? (
                <>
                  <View style={s.whatsapp}>
                    {whatsappButton(recipient ? "recipient" : "choose", recipient, true)}
                    {sender && sender !== recipient && whatsappButton("sender", sender)}
                    {recipient && whatsappButton("choose", null)}
                    <Text style={[s.hint, dir]}>{c.whatsappHint}</Text>
                  </View>
                  <Button
                    fullWidth
                    variant="secondary"
                    label="Telegram"
                    icon="paper-plane-outline"
                    onPress={() => share(saved, "telegram")}
                  />
                  <View style={[s.row, row]}>
                    <View style={s.grow}>
                      <Button
                        label={c.copy}
                        icon="copy-outline"
                        variant="secondary"
                        onPress={() => share(saved, "copy")}
                      />
                    </View>
                    <View style={s.grow}>
                      <Button
                        label={c.print}
                        icon="print-outline"
                        variant="secondary"
                        onPress={() => share(saved, "print")}
                      />
                    </View>
                  </View>
                  <HawalaDetails input={saved} review={review} />
                  <Button fullWidth label={c.close} variant="muted" onPress={onClose} />
                </>
              ) : (
                <>
                  <Text style={[s.hint, dir]}>{c.recordOnly}</Text>
                  {review?.warning && <Text style={[s.error, dir]}>{transfer.creditWarning}</Text>}
                  {!!error && (
                    <Text accessibilityRole="alert" style={[s.error, dir]}>
                      {error}
                    </Text>
                  )}
                  <Button
                    fullWidth
                    label={pending.current && !busy ? c.retry : c.confirm}
                    loading={busy}
                    onPress={submit}
                  />
                  <Button
                    fullWidth
                    label={pending.current ? c.close : c.back}
                    variant="secondary"
                    disabled={busy}
                    onPress={back}
                  />
                </>
              )}
            </SheetScrollView>
          ) : !currencies ? (
            error ? (
              <EmptyState
                title={error}
                isRTL={rtl}
                action={<Button label={c.retry} onPress={() => setLoad((n) => n + 1)} />}
              />
            ) : (
              <LoadingIndicator color={colors.textDefault} style={s.grow} />
            )
          ) : picking ? (
            <View style={[s.form, s.grow]}>
              <FormField
                autoFocus
                placeholder={transfer.search}
                accessibilityLabel={transfer.search}
                value={query}
                onChangeText={setQuery}
              />
              <Text style={[s.hint, dir]}>{transfer.privateOnly}</Text>
              <SheetFlatList
                data={options}
                keyExtractor={(item) => item.id}
                keyboardShouldPersistTaps="handled"
                ListEmptyComponent={
                  <EmptyState
                    size="inline"
                    title={query ? transfer.noMatches : c.noAccounts}
                    isRTL={rtl}
                  />
                }
                renderItem={({ item }) => (
                  <Pressable
                    style={s.choice}
                    accessibilityRole="button"
                    onPress={() => {
                      Keyboard.dismiss();
                      // Re-selecting keeps private details. A different account
                      // must never inherit the previous person's father's name.
                      if (draft[picking].relationship_id !== item.relationshipId)
                        update({
                          [picking]: {
                            relationship_id: item.relationshipId,
                            name: item.name,
                            phone: item.phone ?? "",
                          },
                        });
                      setPicking(null);
                    }}
                  >
                    <Text style={[s.label, dir]}>{item.name}</Text>
                    <Text style={[s.hint, dir]}>{customerReference(item)}</Text>
                  </Pressable>
                )}
              />
            </View>
          ) : (
            <>
              <SheetScrollView
                key="form"
                keyboardShouldPersistTaps="handled"
                keyboardDismissMode="on-drag"
                contentContainerStyle={s.form}
                pointerEvents={busy ? "none" : "auto"}
              >
                <View style={[s.row, row]}>
                  {(["sent", "received"] as const).map((key) => (
                    <View key={key} style={s.grow}>
                      <Button
                        label={c[key]}
                        icon={key === "sent" ? "arrow-up-outline" : "arrow-down-outline"}
                        variant={draft.direction === key ? "primary" : "secondary"}
                        onPress={() => {
                          if (draft.direction !== key)
                            update({ direction: key, number: hawalaNumber(entries, key) });
                        }}
                      />
                    </View>
                  ))}
                </View>
                <FormField
                  label={c.number}
                  required
                  value={draft.number}
                  style={LTR_INPUT}
                  autoCorrect={false}
                  maxLength={32}
                  onChangeText={(number) => update({ number })}
                />
                <FormField
                  label={c.amount}
                  required
                  keyboardType="decimal-pad"
                  value={draft.amount}
                  style={LTR_INPUT}
                  onChangeText={(amount) => update({ amount })}
                  trailing={
                    <CurrencySelector
                      compact
                      value={draft.currency}
                      allowedCurrencies={currencies}
                      onChange={(currency) => {
                        if (currency !== draft.currency) update({ currency, amount: "" });
                      }}
                    />
                  }
                />
                <FormField
                  label={c.origin}
                  value={draft.origin}
                  maxLength={80}
                  placeholder={c.optional}
                  onChangeText={(origin) => update({ origin })}
                />
                <FormField
                  label={c.destination}
                  required
                  value={draft.destination}
                  maxLength={80}
                  onChangeText={(destination) => update({ destination })}
                />
                <FormField
                  label={c.district}
                  placeholder={c.optional}
                  value={draft.district}
                  maxLength={80}
                  onChangeText={(district) => update({ district })}
                />
                {party("sender")}
                {party("recipient")}
                <Button
                  fullWidth
                  label={c.date + " · " + formatDate(draft.occurred_at_ms)}
                  icon="calendar-outline"
                  variant="secondary"
                  onPress={() => {
                    Keyboard.dismiss();
                    setDateOpen((v) => !v);
                  }}
                />
                {dateOpen && (
                  <CalendarDayPicker
                    calendar={calendar}
                    value={draft.occurred_at_ms}
                    isRTL={rtl}
                    minimum={new Date(1970, 0, 2).getTime()}
                    onChange={(occurred_at_ms) => {
                      update({ occurred_at_ms });
                      setDateOpen(false);
                    }}
                  />
                )}
              </SheetScrollView>
              <View style={s.footer}>
                {!!error && (
                  <Text accessibilityRole="alert" style={[s.error, dir]}>
                    {error}
                  </Text>
                )}
                <Button label={c.review} loading={busy} fullWidth onPress={submit} />
              </View>
            </>
          )}
        </SheetKeyboardAvoidingView>
        <ConfirmDialog
          visible={discard}
          title={tx.draftTitle}
          description={tx.draftBody}
          destructive
          confirmLabel={billBookCopy[lang].discard}
          onConfirm={onClose}
          onCancel={() => setDiscard(false)}
        />
        <ToastHost />
      </SheetSurface>
    </ProtectedModal>
  );
}

function HawalaDetails({ input, review }: { input: HawalaInput; review: HawalaReview | null }) {
  const c = hawalaCopy[getLocale()],
    tr = transferCopy[getLocale()];
  const dir = textDir(useIsRTL());
  const amount = (minor: bigint | number) => ltrIsolate(money(minor) + " " + input.currency);
  const balance = (value: bigint) =>
    value === 0n
      ? tr.settled
      : (value > 0n ? c.debt : c.payment) + " " + amount(value > 0n ? value : -value);
  return (
    <>
      <View style={s.card}>
        <Text style={[s.hint, dir]}>
          {c[input.direction]} · {bidiIsolate("#" + input.number)} ·{" "}
          {formatDate(input.occurred_at_ms)}
        </Text>
        <Text style={[s.amount, dir]}>{amount(input.amount_minor)}</Text>
        <Text style={[s.label, dir]}>
          {[input.origin, input.destination, input.district]
            .filter(Boolean)
            .map(bidiIsolate)
            .join(" · ")}
        </Text>
        {(["sender", "recipient"] as const).map((side) => {
          const party = input[side],
            sender = side === "sender";
          const account = review?.parties.find((a) => a.side === side);
          const before = account && BigInt(toMinorUnits(account.balance));
          const flow = party.relationship_id
            ? sender
              ? c.debit
              : c.creditEntry
            : sender
              ? c.cashIn
              : c.cashOut;
          return (
            <View key={side} style={s.choice}>
              <Text style={[s.label, dir]}>
                {c[side]} · {bidiIsolate(party.name)}
                {party.phone ? " · " + ltrIsolate(party.phone) : ""}
              </Text>
              {!!party.father_name && (
                <Text style={[s.hint, dir]}>
                  {c.fatherName} · {bidiIsolate(party.father_name)}
                </Text>
              )}
              <Text
                style={[s.label, dir, { color: sender ? colors.collectStrong : colors.payStrong }]}
              >
                {sender ? "↙ " : "↗ "}
                {flow} · {amount(input.amount_minor)}
              </Text>
              {party.relationship_id && (
                <Text style={[s.hint, dir]}>
                  {c.account} · {account ? bidiIsolate(account.name) + " · " : ""}
                  {customerReference({ id: party.relationship_id, phone: account?.phone })}
                </Text>
              )}
              {before !== undefined && (
                <Text style={[s.hint, dir]}>
                  {tr.before} · {balance(before)}
                  {"\n"}
                  {tr.after} ·{" "}
                  {balance(before + BigInt(sender ? input.amount_minor : -input.amount_minor))}
                </Text>
              )}
            </View>
          );
        })}
      </View>
    </>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  grow: { flex: 1, minWidth: 0 },
  row: { alignItems: "center", gap: space.sm },
  form: { padding: space.lg, gap: space.lg },
  whatsapp: { gap: space.sm },
  card: {
    gap: space.md,
    borderRadius: radius.lg,
    padding: space.lg,
    borderWidth: 1,
    borderColor: colors.borderDefault,
  },
  footer: {
    padding: space.lg,
    gap: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderDefault,
  },
  choice: {
    gap: space.xs,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderDefault,
    paddingVertical: space.md,
    minHeight: TOUCH_MIN,
  },
  message: {
    gap: space.sm,
    borderRadius: radius.md,
    padding: space.lg,
    backgroundColor: colors.bgMuted,
  },
  title: { ...typography.title, color: colors.textEmphasis },
  label: { ...typography.labelBold, color: colors.textDefault },
  amount: { ...typography.heading, color: colors.textEmphasis },
  hint: { ...typography.body, color: colors.textSubtle },
  error: { ...typography.body, color: colors.payText },
});
