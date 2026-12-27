import { randomUUID } from "expo-crypto";
import { useEffect, useMemo, useRef, useState } from "react";
import { Keyboard, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { captureCurrentSession } from "../lib/auth";
import { billBookCopy } from "../lib/bill-book-copy";
import { colors } from "../lib/colors";
import { getCurrentCurrencyCode, getEnabledCurrencies } from "../lib/currency";
import { customerReference } from "../lib/customer-reference";
import { toAsciiDigits } from "../lib/digits";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { withEntryDay } from "../lib/entry-date";
import { formatTimestamp } from "../lib/format";
import { hawalaCopy } from "../lib/hawala-copy";
import {
  hawalaAmounts,
  hawalaCashDeltas,
  hawalaDate,
  hawalaEditDraft,
  hawalaEffect,
  hawalaInputOf,
  hawalaMessage,
  hawalaRecord,
  hawalaSettlement,
  hawalaWhatsAppPhone,
  makeHawala,
  previewHawalaAmounts,
  type HawalaCalendar,
  type HawalaChange,
  type HawalaDraft,
  type HawalaHistoryRecord,
  type HawalaInput,
  type HawalaRecord,
  type HawalaSettings,
  type HawalaWhatsAppTarget,
} from "../lib/hawala-model";
import {
  hawalaNumberUsed,
  nextHawalaNumber,
  sameHawalaCount,
  type HawalaNumbering,
  type HawalaToNumber,
} from "../lib/hawala-numbering";
import {
  hawalaDetails,
  hawalaNoteKey,
  savedHawalaNote,
  type HawalaNote,
} from "../lib/hawala-notes";
import { hawalaCounts, type HawalaRow, type HawalaUnsent } from "../lib/hawala-queue";
import {
  holdHawala,
  keepHawala,
  pullHawalas,
  recordHawala,
  removeHawala,
} from "../lib/hawala-sync";
import {
  HawalaError,
  hawalaHistory,
  hawalaRefusal,
  prepareHawala,
  reviewHawala,
  submitHawala,
  type HawalaAccount,
  type HawalaReview,
} from "../lib/hawalas";
import { getLocale, t } from "../lib/i18n";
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
import { EntrySaveBar } from "./EntrySaveBar";
import { HawalaNoteField } from "./HawalaNote";
import { HawalaPngPreview, HawalaSlipOptions } from "./HawalaSlipOptions";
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
  entries: HawalaRow[];
  complete: boolean;
  numbering: HawalaNumbering;
  repeated: boolean;
  settings: HawalaSettings;
  initial: "new" | HawalaRow;
  direction: HawalaInput["direction"];
  current: () => boolean;
  canCreate: boolean;
  canEdit: boolean;
  canCancel: boolean;
  offline: boolean;
  onBusy: (busy: boolean) => void;
  onRefresh: (newer?: HawalaRecord) => void;
  share: (
    entry: HawalaRow,
    app: "whatsapp" | "telegram" | "copy" | "print",
    target?: HawalaWhatsAppTarget,
  ) => void;
  onClose: () => void;
  onSaved: (record: HawalaRow) => void;
};

export function HawalaSheet({
  vault,
  entries,
  complete,
  numbering,
  repeated,
  settings,
  initial,
  direction,
  current,
  canCreate,
  canEdit,
  canCancel,
  offline,
  onBusy,
  onRefresh,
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
  const toast = useToast();
  const [selectedFormat, setSelectedFormat] = useState<HawalaSettings["format"] | null>(null);
  const format = selectedFormat ?? settings.format;
  // The highest number here is only the highest one once the journal is whole.
  const suggest = (hawala: HawalaToNumber) =>
    complete ? nextHawalaNumber(entries, numbering, hawala) : "";
  const [draft, setDraft] = useState<HawalaDraft>(() => ({
    id: randomUUID(),
    direction,
    number: suggest({ direction, sender: {}, recipient: {}, occurred_at_ms: Date.now() }),
    origin: "",
    destination: "",
    district: "",
    address: "",
    calendar: settings.calendar,
    currency: "",
    amount: "",
    amountMode: settings.amount_mode ?? "commission",
    sender: { name: "", phone: "", settlement: "cash" },
    recipient: { name: "", phone: "", settlement: "cash" },
    occurred_at_ms: Date.now(),
  }));
  const numberTyped = useRef(false);
  const calendar = draft.calendar ?? settings.calendar;
  const [review, setReview] = useState<HawalaReview | null>(null);
  // Kept while somebody goes back to the form, because they wrote them.
  const [notes, setNotes] = useState<Record<string, HawalaNote>>({});
  const [intent, setIntent] = useState<{
    previous: HawalaRecord;
    action: HawalaChange["action"];
  } | null>(null);
  // A hawala that the server never took is recorded again as a new one.
  const [replaces, setReplaces] = useState<HawalaRow | null>(null);
  const [removing, setRemoving] = useState(false);
  const [reason, setReason] = useState("");
  const [historyOpen, setHistoryOpen] = useState(false);
  const [history, setHistory] = useState<HawalaHistoryRecord[] | null>(null);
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
  const typingDate = useRef(false);
  const pending = useRef<Awaited<ReturnType<typeof prepareHawala>> | null>(null);
  const callbacks = useRef({ isCurrent: current, onRefresh });
  callbacks.current = { isCurrent: current, onRefresh };
  const saved = initial === "new" || intent || replaces ? null : initial;
  const unsent = saved?.unsent;
  const cancel = intent?.action === "cancel";
  const stale = replaces
    ? initial === "new" || initial.id !== replaces.id || !changeable(initial.unsent)
    : intent &&
      (initial === "new" ||
        initial.cancelled ||
        intent.previous.revision !== initial.revision ||
        intent.previous.id !== initial.id);
  const revoked = intent && !(cancel ? canCancel : canEdit);
  const detail = saved ?? review?.input;
  const removable = unsent?.other ? canCancel : changeable(unsent);
  // A correction and the history are on the server alone.
  const unreachable = !!saved && !unsent && offline;
  const needsHistory =
    historyOpen && !!saved && !saved.unsent && !(history && history[0].revision >= saved.revision);
  const live = () => mounted.current && current();
  const amountPreview = useMemo(() => {
    if (saved || cancel) return null;
    try {
      return previewHawalaAmounts(draft);
    } catch {
      return null;
    }
  }, [saved, cancel, draft]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (!needsHistory || !saved) return;
    let stopped = false;
    setHistory(null);
    setError("");
    void captureCurrentSession()
      .then((session) => hawalaHistory(session, vault, saved.id))
      .then((items) => {
        if (stopped || !callbacks.current.isCurrent()) return;
        const head = items.at(-1)!;
        if (head.revision < saved.revision) throw new HawalaError("stale");
        if (head.revision > saved.revision) callbacks.current.onRefresh(hawalaRecord(head));
        setHistory(items.reverse());
      })
      .catch((e) => {
        if (!stopped) setError(e instanceof HawalaError ? c[e.code] : c.failed);
      });
    return () => {
      stopped = true;
    };
  }, [needsHistory, saved, vault, c, load]);
  // The old version must not leave while somebody corrects it.
  const held = replaces?.id;
  useEffect(() => (held ? holdHawala(vault, held) : undefined), [held, vault]);
  useEffect(() => {
    if (saved || cancel) return;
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
        if (!intent && !replaces)
          setDraft((old) => ({
            ...old,
            currency: codes.includes(preferred) ? preferred : codes[0],
          }));
      })
      .catch((e) => {
        if (!stopped) setError(e instanceof HawalaError ? c[e.code] : transfer.failed);
      });
    return () => {
      stopped = true;
    };
  }, [load, vault, saved, c, transfer, intent, cancel, replaces]);
  // The journal can still arrive while the form is open, and so can a hawala
  // from another device with the suggested number.
  useEffect(() => {
    if (initial !== "new" || review || numberTyped.current) return;
    setDraft((old) => {
      const number = suggest(old);
      return number === old.number ? old : { ...old, number };
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initial, review, complete, entries, numbering]);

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

  function reset() {
    pending.current = null;
    setIntent(null);
    setReplaces(null);
    setReason("");
    setReview(null);
    setNotes({});
    setError("");
    setDiscard(false);
    setDirty(false);
    setPicking(null);
    setDateOpen(false);
    setCurrencies(null);
    setAccounts([]);
  }

  function start(action: HawalaChange["action"]) {
    if (
      !saved ||
      saved.unsent ||
      saved.cancelled ||
      !live() ||
      !(action === "cancel" ? canCancel : canEdit)
    )
      return;
    reset();
    setDraft(hawalaEditDraft(saved, settings.amount_mode ?? "commission"));
    setIntent({ previous: saved, action });
  }

  function recordAgain() {
    if (!saved || !changeable(unsent) || !canCreate || !live()) return;
    reset();
    // The slip may already carry this number.
    numberTyped.current = true;
    setDraft({
      ...hawalaEditDraft(saved, settings.amount_mode ?? "commission"),
      id: randomUUID(),
    });
    setReplaces(saved);
  }

  function setWriting(on: boolean) {
    writing.current = on;
    onBusy(on);
    if (mounted.current) setBusy(on);
  }

  async function remove() {
    setRemoving(false);
    if (!saved || !removable || writing.current || !live()) return;
    setWriting(true);
    try {
      await removeHawala(await captureCurrentSession(), vault, saved.id);
      if (!live()) return;
      toast.push(c.removed, "success");
      onClose();
    } catch (e) {
      if (!live()) return;
      toast.push(e instanceof HawalaError ? c[e.code] : c.unsaved, "error");
      onRefresh();
    } finally {
      setWriting(false);
    }
  }

  function abandon() {
    if ((intent || replaces) && !pending.current) reset();
    else onClose();
  }

  function back() {
    if (writing.current) return;
    Keyboard.dismiss();
    if (historyOpen) {
      setHistoryOpen(false);
      setHistory(null);
      setError("");
    } else if (saved) onClose();
    else if (picking) setPicking(null);
    else if (review && !pending.current) {
      setReview(null);
      setError("");
    } else if (dirty && !pending.current) setDiscard(true);
    else abandon();
  }
  function update(change: Partial<HawalaDraft>) {
    if (writing.current || review || saved) return;
    if (change.number !== undefined) numberTyped.current = true;
    setDraft((old) => {
      const next = { ...old, ...change };
      // The suggestion follows the direction, the partner and the date until
      // somebody types a number.
      if (!intent && !numberTyped.current && !sameHawalaCount(numbering, old, next))
        next.number = suggest(next);
      return next;
    });
    setError("");
    setDirty(true);
  }

  async function submit() {
    if (!live() || writing.current || saved || (!currencies && !cancel) || stale || revoked) return;
    Keyboard.dismiss();
    if (typingDate.current) return setError(t("person.date.typeFinish"));
    setWriting(true);
    setError("");
    try {
      if (!review) {
        let input: HawalaInput;
        try {
          input =
            cancel && intent ? hawalaInputOf(intent.previous) : makeHawala(draft, currencies ?? []);
        } catch {
          throw new HawalaError("invalid");
        }
        const others = entries.filter((row) => row.id !== replaces?.id);
        if (hawalaNumberUsed(others, numbering, input)) throw new HawalaError("duplicate");
        const correction = intent
          ? {
              previous: intent.previous,
              change: {
                id: randomUUID(),
                expected_revision: intent.previous.revision,
                action: intent.action,
                reason: reason.trim(),
              },
            }
          : undefined;
        const snapshot = await reviewHawala(
          await captureCurrentSession(),
          vault,
          input,
          correction,
          replaces ?? undefined,
        );
        if (live()) {
          setNotes((typed) => ({ ...snapshot.drafts, ...typed }));
          setReview(snapshot);
        }
        return;
      }
      const session = await captureCurrentSession();
      let record: HawalaRow;
      if (review.correction) {
        if (!pending.current) {
          // Once the request is on its way, nobody can go back to the form. So
          // find out first whether the server answers at all.
          await pullHawalas(session, vault).catch((e) => {
            const known = e instanceof HawalaError && e.code !== "storage";
            throw known ? e : new HawalaError("needsInternet");
          });
          if (!live()) return;
          pending.current = await prepareHawala(session, vault, review);
        }
        if (!live()) return;
        record = await submitHawala(pending.current);
        // Without this the next sync brings it.
        await keepHawala(session, vault, record).catch(() => {});
      } else {
        const source = noteSource(review.input);
        const text = Object.fromEntries(
          Object.keys(review.drafts).map((key) => [
            key,
            savedHawalaNote(notes[key] ?? review.drafts[key], source),
          ]),
        );
        record = await recordHawala(session, vault, { ...review, notes: text }, live);
      }
      if (live()) {
        reset();
        onSaved(record);
        const refused = record.unsent?.status === "refused";
        toast.push(
          refused
            ? c.refused
            : record.unsent
              ? c.savedHere
              : cancel
                ? c.cancelled
                : intent
                  ? c.edited
                  : c.saved,
          refused ? "error" : "success",
        );
      }
      if (record.unsent) return;
      // Request fresh passes even when the ledger or cash book is already
      // syncing. A delayed pull cannot undo a confirmed save.
      void syncActiveVaultNow();
      void syncTransactions(vault, true, false, { retryActiveFailure: true }).catch(() => {});
    } catch (e) {
      if (!live()) return;
      // Timeout or a malformed response may follow a committed POST. Retry
      // only the identical signed request or close and check the journal.
      if (e instanceof HawalaError && e.code !== "storage") pending.current = null;
      if (e instanceof HawalaError && e.code === "stale") onRefresh();
      if (review && !review.correction) {
        // Nothing is saved, neither here nor on the server. What was typed goes
        // back into the form, and the next try is another hawala.
        if (e instanceof HawalaError && e.code !== "unsaved") {
          setReview(null);
          setDraft((old) => ({ ...old, id: randomUUID() }));
        }
        setError(e instanceof HawalaError ? c[e.code] : c.unsaved);
      } else setError(e instanceof HawalaError ? c[e.code] : c.storage);
    } finally {
      setWriting(false);
    }
  }

  function party(side: Side) {
    const person = draft[side];
    const account = accounts.find((a) => a.relationshipId === person.relationship_id);
    const linked = !!person.relationship_id;
    const method = hawalaSettlement(person);
    return (
      <View style={s.card}>
        <View style={[row, s.row]}>
          <Text style={[s.title, s.grow, dir]}>{c[side]}</Text>
          <Text style={[s.hint, dir]}>{linked ? c.savedAccount : c.walkIn}</Text>
        </View>
        <View style={[row, s.row]}>
          <View style={s.grow}>
            <Button
              label={linked ? c.changeAccount : c.choose}
              accessibilityLabel={c[side] + " · " + (linked ? c.changeAccount : c.choose)}
              icon="person-outline"
              variant="secondary"
              onPress={() => {
                Keyboard.dismiss();
                setQuery(linked ? "" : person.name);
                setPicking(side);
              }}
            />
          </View>
          {linked && (
            <View style={s.grow}>
              <Button
                label={c.clearAccount}
                accessibilityLabel={c[side] + " · " + c.clearAccount}
                variant="muted"
                onPress={() =>
                  update({ [side]: { ...person, relationship_id: undefined, settlement: "cash" } })
                }
              />
            </View>
          )}
        </View>
        {person.relationship_id && (!account || account.name.trim() !== person.name.trim()) ? (
          <Text style={[s.error, dir]}>
            {bidiIsolate(person.name)} · {c.changed}
          </Text>
        ) : account ? (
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
          onChangeText={(phone) =>
            update({ [side]: { ...person, phone: toAsciiDigits(phone) } })
          }
        />
        <View style={s.settlement}>
          <Text style={[s.label, dir]}>{c.settlement}</Text>
          <View style={[row, s.row]} accessibilityRole="radiogroup">
            {(["cash", "ledger"] as const).map((choice) => {
              const checked = method === choice;
              const disabled = choice === "ledger" && !linked;
              return (
                <Pressable
                  key={choice}
                  testID={"hawala-" + side + "-" + choice}
                  accessibilityRole="radio"
                  accessibilityLabel={c[side] + " · " + c[choice]}
                  accessibilityState={{ checked, disabled }}
                  disabled={disabled}
                  style={[
                    s.grow,
                    s.method,
                    checked && s.methodSelected,
                    disabled && s.methodDisabled,
                  ]}
                  onPress={() => {
                    if (!disabled && !checked)
                      update({ [side]: { ...person, settlement: choice } });
                  }}
                >
                  <Text style={s.label}>
                    {checked ? "✓ " : ""}
                    {c[choice]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Text style={[s.hint, dir]}>
            {c[hawalaEffect(side, person)]} ·{" "}
            {!linked ? c.chooseAccountFirst : method === "cash" ? c.cashHint : c.ledgerHint}
          </Text>
        </View>
      </View>
    );
  }
  const title = historyOpen
    ? c.history
    : saved
      ? c.title
      : picking
        ? c.choose
        : review
          ? c.review
          : cancel
            ? c.cancelHawala
            : replaces?.unsent?.status === "refused"
              ? c.recordAgain
              : intent || replaces
                ? c.edit
                : c.new;
  const reasonField = intent && (
    <FormField
      label={c.reason}
      required
      value={reason}
      placeholder={c.reasonHint}
      maxLength={240}
      onChangeText={(value) => {
        setReason(value);
        setDirty(true);
        setError("");
      }}
    />
  );
  const feedback = !!error && (
    <Text accessibilityRole="alert" style={[s.error, dir]}>
      {error}
    </Text>
  );
  const reviewButton = <Button label={c.review} loading={busy} fullWidth onPress={submit} />;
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
      sheet={
        busy || discard || removing
          ? "locked"
          : saved && !historyOpen
            ? "dismissible"
            : "guarded"
      }
      animationType={reduced ? "none" : "slide"}
      onRequestClose={back}
    >
      <SheetSurface fullScreen style={s.page}>
        <ScreenHeader title={title} isRTL={rtl} onBack={back} backDisabled={busy} />
        <SheetKeyboardAvoidingView
          style={s.grow}
          behavior={Platform.OS === "ios" ? "padding" : "height"}
        >
          {stale || revoked ? (
            <EmptyState
              title={stale ? c.stale : c.access}
              isRTL={rtl}
              action={<Button label={c.back} onPress={reset} />}
            />
          ) : historyOpen ? (
            history ? (
              <SheetScrollView key="history" contentContainerStyle={s.form}>
                {history.map((version) => (
                  <View key={version.revision} style={s.whatsapp}>
                    <Text style={[s.label, dir]}>
                      {version.action === "create"
                        ? c.created
                        : version.action === "cancel"
                          ? c.cancelled
                          : c.edited}
                      {" · "}
                      {formatTimestamp(
                        version.recorded_at_ms,
                        (version.calendar ?? settings.calendar) === "shamsi"
                          ? "jalali"
                          : "gregorian",
                      )}
                    </Text>
                    <Text style={[s.hint, dir]}>
                      {c.changedBy} · {bidiIsolate(version.actor)}
                    </Text>
                    {!!version.reason && (
                      <Text style={[s.label, dir]}>
                        {c.reason} · {bidiIsolate(version.reason)}
                      </Text>
                    )}
                    <HawalaDetails input={version} review={null} calendar={settings.calendar} />
                  </View>
                ))}
              </SheetScrollView>
            ) : error ? (
              <EmptyState
                title={error}
                isRTL={rtl}
                action={<Button label={c.retry} onPress={() => setLoad((n) => n + 1)} />}
              />
            ) : (
              <LoadingIndicator color={colors.textDefault} style={s.grow} />
            )
          ) : detail ? (
            <SheetScrollView
              key={saved ? "receipt" : "review"}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={s.form}
            >
              {unsent && <UnsentNote unsent={unsent} />}
              {saved && repeated && <Text style={[s.error, dir]}>{c.usedTwiceNote}</Text>}
              {saved && removable && (
                <View style={[row, s.row]}>
                  {canCreate && changeable(unsent) && (
                    <View style={s.grow}>
                      <Button
                        label={unsent?.status === "refused" ? c.recordAgain : c.edit}
                        icon="create-outline"
                        variant="secondary"
                        disabled={busy}
                        onPress={recordAgain}
                      />
                    </View>
                  )}
                  <View style={s.grow}>
                    <Button
                      label={c.remove}
                      icon="trash-outline"
                      variant="secondary"
                      loading={busy}
                      onPress={() => setRemoving(true)}
                    />
                  </View>
                </View>
              )}
              {saved && !unsent && (
                <View style={[row, s.row]}>
                  <View style={s.grow}>
                    <Button
                      label={c.history}
                      icon="time-outline"
                      variant="secondary"
                      disabled={unreachable}
                      onPress={() => setHistoryOpen(true)}
                    />
                  </View>
                  {!saved.cancelled && canEdit && (
                    <View style={s.grow}>
                      <Button
                        label={c.edit}
                        icon="create-outline"
                        variant="secondary"
                        disabled={unreachable}
                        onPress={() => start("edit")}
                      />
                    </View>
                  )}
                </View>
              )}
              {unreachable && <Text style={[s.hint, dir]}>{c.needsInternet}</Text>}
              {saved?.cancelled && <Text style={[s.title, dir]}>{c.cancelled}</Text>}
              {!saved &&
                review &&
                (review.correction ? (
                  <CorrectionReview review={review} calendar={settings.calendar} />
                ) : (
                  <>
                    <HawalaDetails input={detail} review={review} calendar={settings.calendar} />
                    {review.deltas.map(({ relationship_id: id, currency, name }) => {
                      const key = hawalaNoteKey(id, currency);
                      const note = notes[key] ?? review.drafts[key];
                      if (!note) return null;
                      return (
                        <HawalaNoteField
                          key={key}
                          name={name}
                          note={note}
                          source={noteSource(review.input)}
                          disabled={busy}
                          onChange={(next) => setNotes((typed) => ({ ...typed, [key]: next }))}
                        />
                      );
                    })}
                  </>
                ))}
              {(!saved || hawalaCounts(saved)) && !cancel && (
                <>
                  <HawalaSlipOptions kind="format" value={format} onChange={setSelectedFormat} />
                  <Text style={[s.hint, dir]}>
                    {settings.include_contacts ? c.contactsHint : c.private}
                  </Text>
                  {format === "image" ? (
                    <HawalaPngPreview
                      key={JSON.stringify([
                        detail.id,
                        unsent ? "unsent" : saved?.revision,
                        settings.revision,
                        settings.include_contacts,
                      ])}
                      row={detail}
                      settings={settings}
                      current={saved ? live : undefined}
                    />
                  ) : (
                    <View style={s.message}>
                      <Text style={[s.hint, dir]}>{c.message}</Text>
                      <Text selectable style={[s.title, textDir(true)]}>
                        {hawalaMessage(detail, settings)}
                      </Text>
                    </View>
                  )}
                </>
              )}
              {saved ? (
                <>
                  {hawalaCounts(saved) && (
                    <>
                      {format === "text" && (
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
                        </>
                      )}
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
                    </>
                  )}
                  <HawalaDetails input={saved} review={null} calendar={settings.calendar} />
                  {canCancel && !unsent && !saved.cancelled && (
                    <Button
                      label={c.cancelHawala}
                      icon="close-circle-outline"
                      fullWidth
                      variant="secondary"
                      disabled={unreachable}
                      onPress={() => start("cancel")}
                    />
                  )}
                  <Button fullWidth label={c.close} variant="muted" onPress={onClose} />
                </>
              ) : (
                <>
                  <Text style={[cancel ? s.error : s.hint, dir]}>
                    {cancel ? c.cancelWarning : intent ? c.changeWarning : c.recordOnly}
                  </Text>
                  {review?.warning && <Text style={[s.error, dir]}>{transfer.creditWarning}</Text>}
                  {feedback}
                  <Button
                    fullWidth
                    variant={cancel ? "danger" : "primary"}
                    label={
                      pending.current && !busy
                        ? c.retry
                        : cancel
                          ? c.confirmCancel
                          : intent
                            ? c.saveChanges
                            : c.confirm
                    }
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
          ) : cancel && intent ? (
            <SheetScrollView
              key="cancel"
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={s.form}
            >
              <Text style={[s.error, dir]}>{c.cancelWarning}</Text>
              <HawalaDetails input={intent.previous} review={null} calendar={settings.calendar} />
              {reasonField}
              {feedback}
              {reviewButton}
              <Button label={c.back} variant="secondary" disabled={busy} onPress={back} />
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
                            settlement: "cash",
                            name: item.name,
                            phone: item.phone ?? "",
                          },
                        });
                      else if (draft[picking].name !== item.name)
                        update({ [picking]: { ...draft[picking], name: item.name } });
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
                          if (draft.direction !== key) update({ direction: key });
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
                  hint={complete ? undefined : c.numberOffline}
                  onChangeText={(number) => update({ number: toAsciiDigits(number) })}
                />
                <FormField
                  label={draft.amountMode === "sides" ? c.senderAmount : c.amount}
                  required
                  keyboardType="decimal-pad"
                  value={draft.amountMode === "sides" ? draft.senderAmount ?? "" : draft.amount}
                  style={LTR_INPUT}
                  onChangeText={(amount) =>
                    update(draft.amountMode === "sides" ? { senderAmount: amount } : { amount })
                  }
                  trailing={
                    <CurrencySelector
                      compact
                      value={draft.currency}
                      allowedCurrencies={currencies}
                      onChange={(currency) => {
                        if (currency !== draft.currency) {
                          update({ currency, amount: "", commission: "", senderAmount: "", recipientAmount: "" });
                        }
                      }}
                    />
                  }
                />
                {draft.amountMode === "sides" ? (
                  <FormField
                    label={c.recipientAmount}
                    required
                    keyboardType="decimal-pad"
                    value={draft.recipientAmount ?? ""}
                    style={LTR_INPUT}
                    onChangeText={(recipientAmount) => update({ recipientAmount })}
                  />
                ) : (
                  <>
                    <FormField
                      label={c.commission}
                      placeholder={c.optional}
                      keyboardType="decimal-pad"
                      value={draft.commission ?? ""}
                      style={LTR_INPUT}
                      onChangeText={(commission) => update({ commission })}
                    />
                    {!!draft.commission?.trim() && (
                      <>
                        <Text style={[s.label, dir]}>{c.commissionPayer}</Text>
                        <HawalaSlipOptions
                          kind="commissionPayer"
                          value={draft.deductCommission === false ? "sender" : "recipient"}
                          onChange={(payer) => update({ deductCommission: payer === "recipient" })}
                        />
                      </>
                    )}
                  </>
                )}
                {!!amountPreview?.commission && (
                  <View style={s.message}>
                    {draft.amountMode === "sides" ? (
                      <Text style={[s.hint, dir]}>
                        {c.commission} · {ltrIsolate(money(amountPreview.commission) + " " + draft.currency)}
                      </Text>
                    ) : (
                      <>
                        <Text style={[s.hint, dir]}>
                          {c.senderAmount} · {ltrIsolate(money(amountPreview.sender) + " " + draft.currency)}
                        </Text>
                        <Text style={[s.hint, dir]}>
                          {c.recipientAmount} · {ltrIsolate(money(amountPreview.recipient) + " " + draft.currency)}
                        </Text>
                      </>
                    )}
                  </View>
                )}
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
                <FormField
                  label={c.address}
                  placeholder={c.optional}
                  value={draft.address ?? ""}
                  maxLength={240}
                  onChangeText={(address) => update({ address })}
                />
                {party("sender")}
                {party("recipient")}
                <Text style={[s.label, dir]}>{c.calendar}</Text>
                <HawalaSlipOptions
                  kind="calendar"
                  value={calendar}
                  onChange={(calendar) => update({ calendar })}
                />
                <Button
                  fullWidth
                  label={c.date + " · " + hawalaDate(draft, lang, settings.calendar)}
                  icon="calendar-outline"
                  variant="secondary"
                  onPress={() => {
                    Keyboard.dismiss();
                    setDateOpen((v) => !v);
                  }}
                />
                {dateOpen && (
                  <CalendarDayPicker
                    calendar={calendar === "shamsi" ? "jalali" : "gregorian"}
                    value={draft.occurred_at_ms}
                    isRTL={rtl}
                    minimum={new Date(1970, 0, 2).getTime()}
                    onChange={(day) => {
                      update({ occurred_at_ms: withEntryDay(draft.occurred_at_ms, day) });
                      setDateOpen(false);
                    }}
                    onTyping={(typing) => {
                      typingDate.current = typing;
                      if (!typing) setError("");
                    }}
                  />
                )}
                {reasonField}
              </SheetScrollView>
              <EntrySaveBar>
                {feedback}
                {reviewButton}
              </EntrySaveBar>
            </>
          )}
        </SheetKeyboardAvoidingView>
        <ConfirmDialog
          visible={discard}
          title={tx.draftTitle}
          description={tx.draftBody}
          destructive
          confirmLabel={billBookCopy[lang].discard}
          onConfirm={abandon}
          onCancel={() => setDiscard(false)}
        />
        <ConfirmDialog
          visible={removing}
          title={c.removeTitle}
          description={c.removeBody}
          destructive
          confirmLabel={c.remove}
          cancelLabel={c.cancel}
          onConfirm={() => void remove()}
          onCancel={() => setRemoving(false)}
        />
        <ToastHost />
      </SheetSurface>
    </ProtectedModal>
  );
}

const noteSource = (input: HawalaInput) => ({ number: input.number, about: hawalaDetails(input) });

// One that may already be on the server can only be corrected there. One of
// another account can only be sent by that account.
const changeable = (unsent?: HawalaUnsent) =>
  !!unsent && !unsent.other && unsent.status !== "uncertain";

function UnsentNote({ unsent: { status, reason, deferred, other } }: { unsent: HawalaUnsent }) {
  const c = hawalaCopy[getLocale()];
  const dir = textDir(useIsRTL());
  const refused = status === "refused";
  const held =
    reason === "transfer_customer_pending"
      ? c.customerPending
      : reason === "future_hlc"
        ? c.wrongClock
        : reason === "hawala_upgrade_required"
          ? c.upgrade
          : "";
  const notes = refused
    ? [reason === "restored" ? c.restored : c[hawalaRefusal(reason).code], c.refusedNote]
    : other
      ? [c.otherAccount, deferred ? c.deferredNote : ""]
      : [
        held,
        deferred ? c.deferredNote : c.unsentNote,
        status === "uncertain" ? c.uncertainNote : "",
      ];
  return (
    <View style={s.message}>
      <Text accessibilityRole="header" style={[s.label, dir, refused && s.error]}>
        {refused ? c.refused : c.notSent}
      </Text>
      {notes.filter(Boolean).map((note) => (
        <Text key={note} style={[s.hint, dir]}>
          {note}
        </Text>
      ))}
    </View>
  );
}

function CorrectionReview({
  review,
  calendar,
}: {
  review: HawalaReview;
  calendar: HawalaCalendar;
}) {
  const dir = textDir(useIsRTL());
  const c = hawalaCopy[getLocale()];
  if (!review.correction) return null;
  const { previous, change } = review.correction;
  const next = change.action === "cancel" ? null : review.input;
  // A different business day moves the full cash legs between drawers,
  // even when the two amounts offset over the journal's entire lifespan.
  const cash =
    next && withEntryDay(previous.occurred_at_ms, next.occurred_at_ms) !== previous.occurred_at_ms
      ? [
          ...hawalaCashDeltas(previous, null).map((d) => ({ ...d, date: previous.occurred_at_ms })),
          ...hawalaCashDeltas(null, next).map((d) => ({ ...d, date: next.occurred_at_ms })),
        ]
      : hawalaCashDeltas(previous, next).map((d) => ({ ...d, date: previous.occurred_at_ms }));
  const signed = (amount: number, code: string) =>
    ltrIsolate((amount > 0 ? "+" : "") + money(amount) + " " + code);
  return (
    <>
      <Text style={[s.label, dir]}>
        {c.reason} · {bidiIsolate(change.reason)}
      </Text>
      <Text style={[s.label, dir]}>{c.previous}</Text>
      <HawalaDetails input={previous} review={null} calendar={calendar} />
      {next && (
        <>
          <Text style={[s.label, dir]}>{c.current}</Text>
          <HawalaDetails input={next} review={null} calendar={calendar} />
        </>
      )}
      <View style={s.message}>
        {review.deltas.length > 0 && <Text style={[s.label, dir]}>{c.accountChanges}</Text>}
        {review.deltas.map((delta) => (
          <Text key={delta.relationship_id + delta.currency} style={[s.hint, dir]}>
            {bidiIsolate(delta.name)} · {delta.amount_minor > 0 ? c.debitChange : c.creditChange}
            {" · "}
            {signed(delta.amount_minor, delta.currency)}
          </Text>
        ))}
        {cash.length > 0 && <Text style={[s.label, dir]}>{c.cashChanges}</Text>}
        {cash.map((d) => (
          <View key={d.date + d.currency}>
            <Text style={[s.hint, dir]}>
              {hawalaDate(
                next && d.date === next.occurred_at_ms ? next : previous,
                getLocale(),
                calendar,
              )}
            </Text>
            {!!d.cash_in && (
              <Text style={[s.label, dir]}>
                {c.cashIn} · {signed(d.cash_in, d.currency)}
              </Text>
            )}
            {!!d.cash_out && (
              <Text style={[s.label, dir]}>
                {c.cashOut} · {signed(d.cash_out, d.currency)}
              </Text>
            )}
          </View>
        ))}
        {!cash.length && !review.deltas.length && (
          <Text style={[s.hint, dir]}>{c.noBalanceChange}</Text>
        )}
      </View>
    </>
  );
}

function HawalaDetails({
  input,
  review,
  calendar,
}: {
  input: HawalaInput;
  review: HawalaReview | null;
  calendar: HawalaCalendar;
}) {
  const c = hawalaCopy[getLocale()],
    tr = transferCopy[getLocale()];
  const dir = textDir(useIsRTL());
  const amounts = hawalaAmounts(input);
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
          {hawalaDate(input, getLocale(), calendar)} · {c[input.calendar ?? calendar]}
        </Text>
        <Text style={[s.amount, dir]}>{amount(input.amount_minor)}</Text>
        {!!amounts.commission && input.commission_payer && (
          <Text style={[s.hint, dir]}>
            {c.commission} · {amount(amounts.commission)} · {c[input.commission_payer]}
          </Text>
        )}
        <Text style={[s.label, dir]}>
          {[input.origin, input.destination, input.district]
            .filter(Boolean)
            .map(bidiIsolate)
            .join(" · ")}
        </Text>
        {!!input.address && (
          <Text style={[s.hint, dir]}>
            {c.address} · {bidiIsolate(input.address)}
          </Text>
        )}
        {(["sender", "recipient"] as const).map((side) => {
          const party = input[side],
            sender = side === "sender";
          const sideAmount = amounts[side];
          const account = review?.parties.find((a) => a.side === side);
          const method = hawalaSettlement(party);
          const ledger = method === "ledger";
          const before =
            ledger && account?.balance != null ? BigInt(toMinorUnits(account.balance)) : undefined;
          const incoming = ledger ? !sender : sender;
          const flow = c[hawalaEffect(side, party)];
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
              <Text style={[s.hint, dir]}>
                {party.relationship_id
                  ? c.savedAccount +
                    " · " +
                    customerReference({ id: party.relationship_id, phone: account?.phone })
                  : c.walkIn}
              </Text>
              <Text
                style={[
                  s.label,
                  dir,
                  { color: incoming ? colors.collectStrong : colors.payStrong },
                ]}
              >
                {incoming ? "↙ " : "↗ "}
                {ledger && c.ledger + " · "}
                {flow} · {amount(sideAmount)}
              </Text>
              {party.relationship_id && !ledger && <Text style={[s.hint, dir]}>{c.cashHint}</Text>}
              {before !== undefined && (
                <Text style={[s.hint, dir]}>
                  {tr.before} · {balance(before)}
                  {"\n"}
                  {tr.after} ·{" "}
                  {balance(before + BigInt(sender ? sideAmount : -sideAmount))}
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
  settlement: { gap: space.sm },
  method: {
    minHeight: TOUCH_MIN,
    paddingHorizontal: space.sm,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    alignItems: "center",
    justifyContent: "center",
  },
  methodSelected: { backgroundColor: colors.bgMuted, borderColor: colors.textDefault },
  methodDisabled: { opacity: 0.5 },
  form: { padding: space.lg, gap: space.lg },
  whatsapp: { gap: space.sm },
  card: {
    gap: space.md,
    borderRadius: radius.lg,
    padding: space.lg,
    borderWidth: 1,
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
