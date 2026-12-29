import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  AppState,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { LoadingIndicator } from "../../components/LoadingIndicator";
import { Button } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { CurrencySelector } from "../../components/CurrencySelector";
import { CalculatorTextInput } from "../../components/FormField";
import { LeaveLimited } from "../../components/members/LeaveLimited";
import { ScreenHeader } from "../../components/SettingsScreen";
import { colors } from "../../lib/colors";
import {
  amountLabelWithCurrency,
  getCurrencyLabel,
  hasCurrencyChoice,
} from "../../lib/currency";
import { usePrimary } from "../../lib/primary-theme";
import {
  getLimitedState,
  getSessionAccountIdSync,
  onAccountIdentityChanged,
  onLimitedAccessChanged,
} from "../../lib/db-tx";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../../lib/direction";
import { getEntryActionLabels, useEntryActionPreset } from "../../lib/entry-action-labels";
import { formatAmount } from "../../lib/format";
import { tallyWhen } from "../../lib/tally-when";
import { getLocale, t } from "../../lib/i18n";
import {
  limitedBalances,
  LimitedWriteRejected,
  loadLimitedBook,
  omitLimitedChange,
  saveLimitedChange,
  type LimitedBookView,
  type LimitedEntry,
  type LimitedInput,
  type LimitedPerson,
} from "../../lib/limited-ledger";
import { parseAmountInput } from "../../lib/money";
import { useTallyAttachments } from "../../lib/use-tally-attachments";
import { radius, typography } from "../../lib/tokens";

function copy(en: string, fa: string, ps: string) {
  return getLocale() === "fa" ? fa : getLocale() === "ps" ? ps : en;
}

export default function LimitedScreen() {
  const { vaultId } = useLocalSearchParams<{ vaultId: string }>();
  const account = useSyncExternalStore(
    onAccountIdentityChanged,
    getSessionAccountIdSync,
    getSessionAccountIdSync,
  );
  const access = useSyncExternalStore(onLimitedAccessChanged, getLimitedState, getLimitedState);
  const seat = access.books.find(
    (row) => row.owner === account && row.id === vaultId && row.active,
  );
  const [active, setActive] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setActive(AppState.currentState === "active");
      const listener = AppState.addEventListener("change", (state) =>
        setActive(state === "active"),
      );
      return () => {
        setActive(false);
        listener.remove();
      };
    }, []),
  );
  // Drop all protected rows and form state on blur or account switch.
  return active ? (
    <Workspace key={String(account) + "/" + vaultId + "/" + seat?.policy} id={vaultId} />
  ) : null;
}

function Workspace({ id }: { id: string }) {
  const primary = usePrimary();
  const router = useRouter();
  const rtl = useIsRTL();
  const dir = textDir(rtl);
  const entryActionLabels = getEntryActionLabels(useEntryActionPreset());
  const [book, setBook] = useState<LimitedBookView | null>(null);
  const [omitting, setOmitting] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [search, setSearch] = useState("");
  const [showMembers, setShowMembers] = useState(false);
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [type, setType] = useState<LimitedEntry["type"] | null>(null);
  const [amount, setAmount] = useState("");
  const [currency, setCurrency] = useState("");
  const [note, setNote] = useState("");
  const working = useRef(false);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    if (working.current) return;
    working.current = true;
    setLoading(true);
    try {
      const view = await loadLimitedBook(id);
      if (mounted.current) setBook(view);
    } catch {
      if (mounted.current) setBook(null);
    } finally {
      working.current = false;
      if (mounted.current) setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    return () => {
      mounted.current = false;
    };
  }, [refresh]);

  const ledger = book?.ledger;
  const people = useMemo(
    () => ledger?.people.filter((row) => row.archived_at == null && !row.shared) ?? [],
    [ledger],
  );
  const person = people.find((p) => p.relationship_id === selected);
  const entries = useMemo(() => {
    const visible = new Set(people.map((p) => p.relationship_id));
    return (
      ledger?.entries.filter(
        (row) =>
          !row.is_deleted &&
          row.disputed_at == null &&
          (person
            ? row.relationship_id === person.relationship_id
            : visible.has(row.relationship_id)),
      ) ?? []
    );
  }, [ledger, people, person]);
  const totals = useMemo(
    () => (ledger ? limitedBalances(entries, ledger.visibility) : null),
    [entries, ledger],
  );
  const attachmentFor = useTallyAttachments(person ? (ledger?.vault_id ?? null) : null, entries);
  const rows = useMemo(
    () =>
      person
        ? [...entries].sort((a, b) => b.created_at - a.created_at)
        : people.filter((row) => row.name.toLowerCase().includes(search.trim().toLowerCase())),
    [entries, people, person, search],
  );
  const busy = loading || saving;
  const money = (n: number, code: string) =>
    ltrIsolate(formatAmount(n) + " " + getCurrencyLabel(code));

  function select(relationship: string | null) {
    setSelected(relationship);
    setType(null);
    setAmount("");
    setNote("");
    setCurrency("");
    setAdding(false);
    setName("");
    setMessage("");
  }
  function back() {
    if (person || adding) select(null);
    else if (router.canGoBack()) router.back();
    else router.replace("/");
  }

  async function omit() {
    if (!book?.held || omitting !== book.held.id || working.current) return;
    working.current = true;
    setSaving(true);
    setOmitting(null);
    setMessage("");
    try {
      await omitLimitedChange(book);
      if (mounted.current) select(null);
    } catch {
      if (mounted.current)
        setMessage(
          copy(
            "Check the waiting tally again.",
            "ثبت در انتظار را دوباره بررسی کنید.",
            "پاتې ثبت بیا وګورئ.",
          ),
        );
    } finally {
      working.current = false;
      if (mounted.current) {
        setSaving(false);
        await refresh();
      }
    }
  }
  async function save(input?: LimitedInput) {
    if (!book || working.current) return;
    working.current = true;
    setSaving(true);
    setMessage("");
    try {
      const relationship = await saveLimitedChange(book, input);
      if (mounted.current) {
        select(relationship);
        setSearch("");
        setMessage(copy("Saved", "ذخیره شد", "خوندي شو"));
      }
    } catch (error) {
      if (mounted.current) {
        if (error instanceof LimitedWriteRejected && error.message === "credit_limit_exceeded")
          setMessage(t("credit.blocked"));
        else if (error instanceof LimitedWriteRejected)
          setMessage(
            copy(
              "Couldn’t save. Check your access and the details.",
              "ذخیره نشد. دسترسی و معلومات را بررسی کنید.",
              "خوندي نه شو. خپل لاسرسی او معلومات وګورئ.",
            ),
          );
        else
          setMessage(
            copy("Couldn’t confirm the save.", "ذخیره شدن تأیید نشد.", "خوندي کېدل تایید نه شول."),
          );
      }
    } finally {
      working.current = false;
      if (mounted.current) {
        setSaving(false);
        await refresh();
      }
    }
  }
  const field = [s.field, dir];
  const allowed = ledger?.enabled_currencies ?? [];
  const chosen =
    currency ||
    (person?.default_entry_currency && allowed.includes(person.default_entry_currency)
      ? person.default_entry_currency
      : (ledger?.default_entry_currency ?? ""));
  const showCurrency = hasCurrencyChoice(chosen, allowed);
  const amountLabel = showCurrency || !chosen
    ? t("creditAlerts.amount")
    : amountLabelWithCurrency(t("creditAlerts.amount"), chosen);
  const direction = (value: LimitedEntry["type"]) =>
    value === "debt" ? t("person.action.iGave") : t("person.action.iReceived");

  const header =
    book && ledger ? (
      <View style={s.gap}>
        <View style={[s.line, rowDir(rtl)]}>
          <Ionicons name="lock-closed-outline" size={18} color={colors.textSubtle} />
          <Text style={[s.hint, s.flex, dir]}>
            {ledger.visibility.own_entries_only
              ? copy(
                  "Online only · Your tallies with private customers",
                  "فقط آنلاین · ثبت‌های خودتان برای مشتریان خصوصی",
                  "یوازې آنلاین · له شخصي پېرودونکو سره ستاسو ثبتونه",
                )
              : copy(
                  "Online only · Private customers",
                  "فقط آنلاین · مشتریان خصوصی",
                  "یوازې آنلاین · شخصي پېرودونکي",
                )}
          </Text>
        </View>
        {totals &&
          [...totals].map(([code, value]) => (
            <View key={code} style={[s.line, rowDir(rtl)]}>
              <View style={[s.flex, s.card, s.green]}>
                <Text style={[s.text, dir]}>{t("home.tab.collect")}</Text>
                <Text style={[s.number, dir, s.greenText]}>{money(value.collect, code)}</Text>
              </View>
              <View style={[s.flex, s.card, s.red]}>
                <Text style={[s.text, dir]}>{t("home.tab.pay")}</Text>
                <Text style={[s.number, dir, s.redText]}>{money(value.pay, code)}</Text>
              </View>
            </View>
          ))}
        {!!message && (
          <Text accessibilityLiveRegion="polite" style={[s.text, dir]}>
            {message}
          </Text>
        )}
        {book.held ? (
          <View style={s.card}>
            <Text style={[s.text, dir]}>
              {book.held.name} ·{" "}
              {book.held.type === "debt" ? entryActionLabels.outgoing : entryActionLabels.incoming}{" "}
              · {money(book.held.amount, book.held.currency)}
            </Text>
            <Text style={[s.text, dir]}>
              {copy(
                "The currency changed. Check with the owner before entering this tally again.",
                "واحد پول تغییر کرد. پیش از ثبت دوباره، با صاحب کاتا بررسی کنید.",
                "د پیسو واحد بدل شو. تر بیا ثبت مخکې د کاتا له خاوند سره یې وګورئ.",
              )}
            </Text>
            <Button
              label={copy("Do not record", "ثبت نکن", "مه یې ثبتوئ")}
              disabled={busy}
              onPress={() => setOmitting(book.held?.id ?? null)}
            />
            <ConfirmDialog
              visible={omitting === book.held.id}
              destructive
              title={copy(
                "Stop sending this tally?",
                "فرستادن این ثبت متوقف شود؟",
                "د دې ثبت لېږل ودرول شي؟",
              )}
              description={book.held.name + " · " + money(book.held.amount, book.held.currency)}
              confirmLabel={copy("Do not record", "ثبت نکن", "مه یې ثبتوئ")}
              onConfirm={() => void omit()}
              onCancel={() => setOmitting(null)}
            />
          </View>
        ) : (
          book.pending && (
            <View style={s.card}>
              <Text style={[s.text, dir]}>
                {copy(
                  "A save is waiting for confirmation. Retry to check it safely.",
                  "یک ثبت در انتظار تأیید است. برای بررسی دوباره تلاش کنید.",
                  "یو ثبت تایید ته منتظر دی. د کتلو لپاره بیا هڅه وکړئ.",
                )}
              </Text>
              <Button
                label={t("common.retry")}
                onPress={() => void save()}
                disabled={busy}
                loading={saving}
              />
            </View>
          )
        )}
        {!person && !ledger.visibility.hide_members && book.members.length > 0 && (
          <>
            <Button
              variant="muted"
              label={t("members.title")}
              icon={showMembers ? "chevron-up" : "chevron-down"}
              onPress={() => setShowMembers((v) => !v)}
            />
            {showMembers &&
              book.members.map((member) => (
                <Text key={member.account_id} style={[s.text, dir]}>
                  {member.name || member.email || member.role}
                </Text>
              ))}
          </>
        )}
        {!person &&
          !book.pending &&
          ledger.permissions.includes("person.add") &&
          (adding ? (
            <View style={s.card}>
              <TextInput
                value={name}
                onChangeText={setName}
                maxLength={120}
                editable={!busy}
                style={field}
                placeholder={t("personEdit.name.label")}
                accessibilityLabel={t("personEdit.name.label")}
              />
              <Button
                label={t("entry.save")}
                loading={saving}
                disabled={busy || !name.trim()}
                onPress={() => void save({ kind: "person", name })}
              />
              <Button
                variant="muted"
                label={t("common.cancel")}
                disabled={busy}
                onPress={() => select(null)}
              />
            </View>
          ) : (
            <Button
              label={t("personAdd.new")}
              icon="person-add-outline"
              disabled={busy}
              onPress={() => {
                setAdding(true);
                setMessage("");
              }}
            />
          ))}
        {!person && people.length > 0 && (
          <TextInput
            style={field}
            value={search}
            onChangeText={setSearch}
            placeholder={t("groups.members.search")}
            accessibilityLabel={t("groups.members.search")}
          />
        )}
        {person &&
          !person.read_only &&
          !book.pending &&
          ledger.permissions.includes("entry.create") && (
            <View style={s.gap}>
              <View style={[s.line, rowDir(rtl)]}>
                {(["debt", "payment"] as const).map((value) => (
                  <Pressable
                    key={value}
                    accessibilityRole="button"
                    disabled={busy}
                    accessibilityState={{ selected: value === type, disabled: busy }}
                    style={[
                      s.choice,
                      value === "debt" ? s.red : s.green,
                      value === type && primary.border,
                      rowDir(rtl),
                    ]}
                    onPress={() => {
                      setType(value);
                      setMessage("");
                    }}
                  >
                    <Ionicons
                      name={value === "debt" ? "arrow-up-outline" : "arrow-down-outline"}
                      size={18}
                      color={value === "debt" ? colors.payText : colors.collectText}
                    />
                    <Text
                      style={[s.label, s.choiceLabel, value === "debt" ? s.redText : s.greenText]}
                    >
                      {value === "debt" ? entryActionLabels.outgoing : entryActionLabels.incoming}
                    </Text>
                  </Pressable>
                ))}
              </View>
              {type && (
                <>
                  {!showCurrency ? <Text style={[s.label, dir]}>{amountLabel}</Text> : null}
                  <View style={[s.line, rowDir(rtl)]}>
                    <CalculatorTextInput
                      style={[field, s.amountField, s.flex]}
                      value={amount}
                      onChangeText={setAmount}
                      keyboardType="decimal-pad"
                      editable={!busy}
                      placeholder={showCurrency ? amountLabel : "0"}
                      accessibilityLabel={amountLabel}
                    />
                    {showCurrency ? (
                      <CurrencySelector
                        value={chosen}
                        onChange={setCurrency}
                        allowedCurrencies={allowed}
                        disabled={busy}
                        compact
                      />
                    ) : null}
                  </View>
                  <TextInput
                    style={field}
                    value={note}
                    onChangeText={setNote}
                    maxLength={500}
                    editable={!busy}
                    placeholder={t("entry.note.label")}
                    accessibilityLabel={t("entry.note.label")}
                  />
                  <Button
                    label={t("entry.save")}
                    disabled={
                      busy ||
                      !parseAmountInput(amount) ||
                      !allowed.includes(chosen)
                    }
                    loading={saving}
                    onPress={() =>
                      void save({
                        kind: "entry",
                        relationship: person.relationship_id,
                        amount,
                        type,
                        currency: chosen,
                        note,
                      })
                    }
                  />
                </>
              )}
            </View>
          )}
      </View>
    ) : null;

  return (
    <SafeAreaView style={s.screen}>
      <ScreenHeader
        title={person?.name ?? ledger?.name ?? "Kaata"}
        isRTL={rtl}
        onBack={back}
        backDisabled={saving}
        trailing={
          <Pressable
            accessibilityLabel={t("diagnostics.refresh")}
            accessibilityRole="button"
            disabled={busy}
            onPress={() => void refresh()}
            style={s.icon}
          >
            <Ionicons name="refresh-outline" size={22} color={colors.textDefault} />
          </Pressable>
        }
      />
      <KeyboardAvoidingView style={s.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        {!ledger ? (
          loading ? (
            <LoadingIndicator />
          ) : (
            <View style={s.body}>
              {!!message && <Text style={[s.text, dir]}>{message}</Text>}
              <Text style={[s.text, dir]}>
                {copy(
                  "Can’t open this Kaata. Check your connection and access.",
                  "این کاتا باز نشد. اینترنت و دسترسی خود را بررسی کنید.",
                  "دا کاټه نه خلاصېږي. انټرنېټ او خپل لاسرسی وګورئ.",
                )}
              </Text>
              <Button onPress={() => void refresh()} label={t("common.retry")} />
            </View>
          )
        ) : (
          <FlatList<LimitedPerson | LimitedEntry>
            data={rows}
            key={person?.relationship_id ?? "people"}
            keyExtractor={(item) => ("id" in item ? item.id : item.relationship_id)}
            contentContainerStyle={s.body}
            ListHeaderComponent={header ?? undefined}
            ListFooterComponent={
              !person && !adding && !book?.pending ? (
                <View style={s.leave}>
                  <LeaveLimited vaultId={id} disabled={busy} isRTL={rtl} />
                </View>
              ) : undefined
            }
            keyboardShouldPersistTaps="handled"
            refreshing={loading}
            onRefresh={() => void refresh()}
            ListEmptyComponent={
              <Text style={[s.hint, dir]}>
                {person
                  ? t("person.empty.title")
                  : search
                    ? t("personAdd.noMatch", { query: search })
                    : t("home.empty.title")}
              </Text>
            }
            renderItem={({ item }) =>
              "id" in item ? (
                <View style={s.row}>
                  <View style={[s.line, rowDir(rtl)]}>
                    <Text style={[s.label, dir, s.flex]}>{direction(item.type)}</Text>
                    <Text style={[s.number, item.type === "debt" ? s.redText : s.greenText]}>
                      {money(Number(item.amount_afn), item.currency)}
                    </Text>
                  </View>
                  {!!item.note && <Text style={[s.text, dir]}>{item.note}</Text>}
                  <Text style={[s.hint, dir]}>{tallyWhen(item)}</Text>
                  {attachmentFor(item) ? (
                    <Pressable style={[s.line, rowDir(rtl), { minHeight: 44 }]}
                      accessibilityRole="button" onPress={attachmentFor(item)?.press}>
                      <Ionicons name="attach-outline" size={18} color={colors.textSubtle} />
                      <Text style={[s.hint, dir]}>{attachmentFor(item)?.label}</Text>
                    </Pressable>
                  ) : null}
                </View>
              ) : (
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  style={[s.row, s.line, rowDir(rtl)]}
                  onPress={() => select(item.relationship_id)}
                >
                  <Text style={[s.label, dir, s.flex]}>{item.name}</Text>
                  <Ionicons
                    name={rtl ? "chevron-back" : "chevron-forward"}
                    size={18}
                    color={colors.textMuted}
                  />
                </Pressable>
              )
            }
          />
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bgDefault },
  flex: { flex: 1 },
  body: { padding: 18, gap: 10 },
  gap: { gap: 12 },
  // The settings row brings its own edges.
  leave: { marginHorizontal: -18, marginTop: 24 },
  line: { alignItems: "center", gap: 8 },
  icon: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  card: { gap: 8, padding: 12, borderRadius: radius.lg, backgroundColor: colors.bgMuted },
  row: {
    minHeight: 52,
    paddingVertical: 10,
    gap: 5,
    borderBottomWidth: 1,
    borderColor: colors.borderSubtle,
  },
  choice: {
    flex: 1,
    minHeight: 48,
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    borderWidth: 1,
    borderColor: "transparent",
    borderRadius: radius.md,
  },
  number: { ...typography.numRow },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  text: { ...typography.body, color: colors.textDefault },
  label: { ...typography.labelBold, color: colors.textEmphasis },
  choiceLabel: { flexShrink: 1, textAlign: "center" },
  green: { backgroundColor: colors.collectBg },
  greenText: { color: colors.collectText },
  red: { backgroundColor: colors.payBg },
  redText: { color: colors.payText },
  amountField: { lineHeight: undefined, textAlignVertical: "center" },
  field: {
    ...typography.label,
    color: colors.textDefault,
    minHeight: 48,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.md,
    padding: 12,
    backgroundColor: colors.bgDefault,
  },
});
