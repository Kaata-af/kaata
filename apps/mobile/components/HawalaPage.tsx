import { Ionicons } from "@expo/vector-icons";
import { setStringAsync } from "expo-clipboard";
import { printAsync } from "expo-print";
import { useIsFocused, useRouter } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AppState,
  FlatList,
  Keyboard,
  Linking,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { captureCurrentSession } from "../lib/auth";
import { useCalendar } from "../lib/calendar";
import { colors } from "../lib/colors";
import { getAccountIdSync } from "../lib/db-tx";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { fromTo } from "../lib/from-to";
import { hawalaCopy } from "../lib/hawala-copy";
import {
  filterHawalas,
  hawalaDate,
  hawalaLink,
  hawalaMessage,
  hawalaMethod,
  hawalaNativeLink,
  hawalaReceipt,
  hawalaRecord,
  hawalaRoute,
  hawalaSettings,
  hawalaSettlement,
  hawalaTotals,
  hawalaWhatsAppPhone,
  type HawalaRecord,
  type HawalaSettings,
  type HawalaWhatsAppTarget,
} from "../lib/hawala-model";
import {
  repeatedHawalaNumbers,
  usualHawalaNumbering,
  type HawalaNumbering,
} from "../lib/hawala-numbering";
import { hawalaCounts, type HawalaRow } from "../lib/hawala-queue";
import {
  hawalasPulledAt,
  keepHawala,
  keepHawalaSettings,
  readJournal,
  retryHawalas,
  syncHawalas,
} from "../lib/hawala-sync";
import { HawalaError, hawalaHistory } from "../lib/hawalas";
import { getLocale, t } from "../lib/i18n";
import { putAnswer, useLastAnswer } from "../lib/last-answer";
import { datePresetRange } from "../lib/tally-date-filter";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { subscribeTransactions } from "../lib/transaction-sync";
import { formatTransactionAmount as money } from "../lib/transaction-view";
import type { useTransactions } from "../lib/transactions";
import { Button } from "./Button";
import { EmptyState } from "./EmptyState";
import { FormField } from "./FormField";
import { HawalaSheet } from "./HawalaSheet";
import { HawalaSettingsSheet } from "./HawalaSettingsSheet";
import type { DockScroll } from "./HomeTabBar";
import { LoadingIndicator } from "./LoadingIndicator";
import { LoadingSkeleton } from "./LoadingSkeleton";
import { OptionSheet } from "./OptionSheet";
import { useToast } from "./Toast";
import { TransactionDates, type TransactionPeriod } from "./TransactionDates";

type Props = {
  book: ReturnType<typeof useTransactions>;
  bottomClearance: number;
  dockScroll?: DockScroll;
  standalone?: boolean;
  onEditorChange?: (open: boolean) => void;
  linked?: { id: string; close: () => void };
};

// What the page showed the last time, for the first frame of the next visit.
type Seen = {
  entries: HawalaRow[];
  complete: boolean;
  numbering: HawalaNumbering;
  settings: HawalaSettings;
};

export function HawalaPage(props: Props) {
  const { book } = props;
  const router = useRouter();
  const rtl = useIsRTL();
  const c = hawalaCopy[getLocale()];
  if (book.unavailable || book.loadingError || (book.ready && !book.canAccessTransactions))
    return (
      <EmptyState
        title={c.failed}
        isRTL={rtl}
        action={<Button label={c.retry} onPress={book.refresh} />}
      />
    );
  if (!book.ready || !book.vaultId) return <LoadingSkeleton variant="books" style={s.grow} />;
  if (!book.onlineAccount)
    return (
      <EmptyState
        title={c.signIn}
        isRTL={rtl}
        action={
          <Button label={t("menu.account.signIn.choose")} onPress={() => router.push("/sign-in")} />
        }
      />
    );
  return (
    <Journal
      key={JSON.stringify([
        getAccountIdSync(),
        book.vaultId,
        ...(props.linked ? [props.linked.id] : []),
      ])}
      {...props}
      vault={book.vaultId}
    />
  );
}

function Journal({
  book,
  vault,
  bottomClearance,
  dockScroll,
  standalone,
  onEditorChange,
  linked,
}: Props & { vault: string }) {
  const c = hawalaCopy[getLocale()];
  const rtl = useIsRTL(),
    dir = textDir(rtl),
    row = rowDir(rtl);
  const preference = useCalendar();
  const fallback =
    preference === "gregorian" || (preference === "qamari" && getLocale() === "en")
      ? "miladi"
      : "shamsi";
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [seen] = useLastAnswer<Seen | null>("hawalas", vault, null);
  const [settings, setSettings] = useState<HawalaSettings>(
    () =>
      seen?.settings ?? {
        ...hawalaSettings({ revision: 0 }, fallback),
        include_contacts: false,
      },
  );
  const currentSettings = useRef(settings);
  currentSettings.current = settings;
  const calendar = settings.calendar === "shamsi" ? "jalali" : "gregorian";
  const toast = useToast();
  const active = useIsFocused() && (!!standalone || !!onEditorChange || !!linked);
  const linkedId = linked?.id;
  const [entries, setEntries] = useState<HawalaRow[] | null>(() => seen?.entries ?? null);
  const heads = useRef(entries);
  heads.current = entries;
  const [numbering, setNumbering] = useState(() => seen?.numbering ?? usualHawalaNumbering);
  // Without the whole journal nobody knows the next number.
  const [complete, setComplete] = useState(() => seen?.complete ?? false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState("");
  const [direction, setDirection] = useState<"all" | HawalaRecord["direction"]>("all");
  const [period, setPeriod] = useState<TransactionPeriod>("all");
  const [route, setRoute] = useState("");
  const [choosing, setChoosing] = useState<"route" | "method" | null>(null);
  const [method, setMethod] = useState<"all" | ReturnType<typeof hawalaMethod>>("all");
  const methodLabels = {
    all: c.allMethods,
    cash: c.cashOnly,
    ledger: c.ledgerOnly,
    mixed: c.mixed,
  };
  const [selection, setSelection] = useState<string | null>(null);
  const found: "new" | HawalaRow | undefined =
    selection === "new" ? "new" : entries?.find((e) => e.id === (selection ?? linkedId));
  // Recording a hawala again takes the old one out of the list. The form stays
  // until it knows what became of the new one.
  const saving = useRef(false);
  const shown = useRef(found);
  if (found || !saving.current) shown.current = found;
  const editor = shown.current;
  const failedAt = useRef(0);
  const latest = useRef(book);
  latest.current = book;
  const generation = useRef(0);
  const reads = useRef(0);
  const sharing = useRef(false);
  // What this phone has. It never waits for the internet.
  const read = useCallback(async () => {
    const run = ++reads.current;
    try {
      const journal = await readJournal(await captureCurrentSession(), vault);
      if (run !== reads.current || !latest.current.isCurrent()) return;
      setEntries((old) => arrange(old, journal.rows));
      setComplete(journal.complete);
      // Another sync may have reached the server since this page failed to.
      if (failedAt.current && hawalasPulledAt(vault) > failedAt.current) {
        failedAt.current = 0;
        setError("");
      }
      setNumbering(journal.numbering ?? usualHawalaNumbering);
      // Until the settings arrive, nobody has agreed to send contact details.
      if (journal.settings) {
        const saved = hawalaSettings(journal.settings, fallback);
        setSettings((old) =>
          saved.revision < old.revision || JSON.stringify(saved) === JSON.stringify(old)
            ? old
            : saved,
        );
      }
      return journal.rows;
    } catch (error) {
      if (run !== reads.current) return;
      if (error instanceof HawalaError && error.code === "access") clear();
      setError(c.failed);
    }
  }, [vault, c, fallback]);
  useEffect(() => {
    if (entries) putAnswer("hawalas", vault, { entries, complete, numbering, settings });
  }, [vault, entries, complete, numbering, settings]);
  function clear() {
    putAnswer("hawalas", vault, null);
    setEntries(null);
    setSelection(null);
    setSettingsOpen(false);
  }
  const reload = useCallback(
    async (manual = false) => {
      const run = ++generation.current;
      const live = () => run === generation.current && latest.current.isCurrent();
      setLoading(true);
      setRefreshing(manual);
      try {
        const known = await read();
        const session = await captureCurrentSession();
        // A hawala opened from a tally may be older than the journal here.
        if (linkedId && known && !known.some((row) => row.id === linkedId)) {
          const versions = await hawalaHistory(session, vault, linkedId);
          if (!live()) return;
          await keepHawala(session, vault, hawalaRecord(versions.at(-1)));
        }
        if (!live()) return;
        if (manual) retryHawalas();
        await syncHawalas(session, vault, { settings: true });
        if (live()) setError("");
      } catch (error) {
        if (!live()) return;
        const code = error instanceof HawalaError ? error.code : null;
        failedAt.current = Date.now();
        if (code === "access") clear();
        setError(code === "upgrade" ? c.upgrade : code === "access" ? c.failed : c.offline);
      } finally {
        if (live()) await read();
        if (run === generation.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [vault, linkedId, c, read],
  );
  useEffect(() => {
    if (!active) return;
    void reload();
    const stop = subscribeTransactions((id, change) => {
      if (id === vault && change === "data") void read();
    });
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") void reload();
    });
    return () => {
      generation.current++;
      reads.current++;
      stop();
      listener.remove();
    };
  }, [active, vault, read, reload]);
  useEffect(() => {
    if (editor === "new" && !book.canCreate) setSelection(null);
  }, [editor, book.canCreate]);
  const editing = !!editor || settingsOpen;
  useEffect(() => {
    if (!editing || !onEditorChange) return;
    onEditorChange(true);
    return () => onEditorChange(false);
  }, [editing, onEditorChange]);

  const routes = useMemo(() => [...new Set(entries?.map(hawalaRoute))].sort(), [entries]);
  const matches = useMemo(() => {
    const rows = filterHawalas(entries ?? [], query, route, direction);
    const filtered = method === "all" ? rows : rows.filter((item) => hawalaMethod(item) === method);
    if (period === "all") return filtered;
    const range =
      typeof period === "object" ? period : datePresetRange(period, Date.now(), calendar);
    return filtered.filter((r) => r.occurred_at_ms >= range.start && r.occurred_at_ms < range.end);
  }, [entries, query, route, direction, calendar, period, method]);
  const totals = useMemo(() => hawalaTotals(matches.filter(hawalaCounts)), [matches]);
  const repeated = useMemo(
    () =>
      repeatedHawalaNumbers(
        (entries ?? []).filter((row) => row.unsent?.status !== "refused"),
        numbering,
      ),
    [entries, numbering],
  );
  const showCommission = totals.some((total) => total.commission > 0n);

  async function share(
    entry: HawalaRow,
    app: "whatsapp" | "telegram" | "copy" | "print",
    target: HawalaWhatsAppTarget = "recipient",
  ) {
    const valid = () =>
      active &&
      latest.current.isCurrent() &&
      currentSettings.current === settings &&
      hawalaCounts(entry) &&
      heads.current?.some(
        (row) => row.id === entry.id && row.revision === entry.revision && hawalaCounts(row),
      );
    if (!valid() || sharing.current) return;
    sharing.current = true;
    try {
      if (app === "copy") {
        if (
          !(await setStringAsync(hawalaMessage(entry, settings), {
            android: { isSensitive: true },
          }))
        )
          throw new Error();
        if (book.isCurrent()) toast.push(c.copied, "success");
      } else if (app === "print") await printAsync({ html: hawalaReceipt(entry, settings) });
      else {
        // Open the installed app directly. The public link is a fallback
        // for alternate clients and devices without the app scheme.
        try {
          await Linking.openURL(hawalaNativeLink(entry, app, target, settings));
        } catch {
          if (valid()) await Linking.openURL(hawalaLink(entry, app, target, settings));
        }
      }
    } catch {
      if (valid()) {
        setSelection(entry.id);
        toast.push(c.shareFailed, "error");
      }
    } finally {
      sharing.current = false;
    }
  }
  const keepSettings = (value: HawalaSettings) =>
    void captureCurrentSession()
      .then((session) => keepHawalaSettings(session, vault, value))
      .catch(() => {});
  function open(item: "new" | HawalaRow) {
    if (!active || !book.isCurrent() || (item === "new" && !book.canCreate)) return;
    Keyboard.dismiss();
    setSelection(item === "new" ? item : item.id);
  }
  if (!entries || (linked && !editor))
    return error ? (
      <EmptyState
        title={linked && error === c.offline ? c.failed : error}
        isRTL={rtl}
        action={<Button label={c.retry} loading={loading} onPress={() => reload(true)} />}
      />
    ) : (
      <LoadingSkeleton variant="books" style={s.grow} />
    );
  const sheet =
    editor && active && (editor !== "new" || book.canCreate) ? (
      <HawalaSheet
        vault={vault}
        entries={entries}
        complete={complete}
        numbering={numbering}
        repeated={editor !== "new" && repeated.has(editor.id)}
        settings={settings}
        initial={editor}
        offline={book.offline}
        onBusy={(busy) => {
          saving.current = busy;
        }}
        direction={direction === "received" ? direction : "sent"}
        canCreate={book.canCreate}
        canEdit={book.canCreate && book.canEdit}
        canCancel={book.canCreate && book.canDelete}
        share={share}
        onRefresh={(newer) => {
          void (async () => {
            if (newer) await keepHawala(await captureCurrentSession(), vault, newer);
          })()
            .catch(() => {})
            .then(() => reload());
        }}
        onClose={() => {
          if (linked) return linked.close();
          setSelection(null);
          void reload();
        }}
        current={book.isCurrent}
        onSaved={(saved) => {
          setEntries((old) =>
            arrange(old, [...(old ?? []).filter((row) => row.id !== saved.id), saved]),
          );
          setSelection(saved.id);
          void reload();
        }}
      />
    ) : null;
  if (linked) return sheet;
  return (
    <>
      <FlatList
        {...dockScroll}
        data={matches}
        keyExtractor={(entry) => entry.id}
        refreshing={refreshing}
        onRefresh={() => reload(true)}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        contentContainerStyle={{ padding: space.lg, paddingBottom: bottomClearance + space.lg }}
        ListHeaderComponent={
          <View style={s.header}>
            <View style={[s.line, row]}>
              <Text style={[s.heading, s.grow, dir]}>{c.journal}</Text>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={c.settings}
                style={s.icon}
                onPress={() => {
                  if (!active || !book.isCurrent()) return;
                  Keyboard.dismiss();
                  setSettingsOpen(true);
                }}
              >
                <Ionicons name="settings-outline" color={colors.textDefault} size={23} />
              </Pressable>
              {book.canCreate && <Button icon="add" label={c.new} onPress={() => open("new")} />}
            </View>
            {!!error && (
              <Button
                label={error}
                icon="refresh"
                variant="secondary"
                loading={loading}
                onPress={() => reload(true)}
              />
            )}
            {entries.length > 0 && (
              <>
                <FormField
                  value={query}
                  placeholder={c.search}
                  accessibilityLabel={c.search}
                  autoCorrect={false}
                  returnKeyType="search"
                  onChangeText={setQuery}
                />
                <TransactionDates value={period} onChange={setPeriod} calendar={calendar} />
                <View style={[s.line, row]}>
                  {(["all", "sent", "received"] as const).map((key) => (
                    <Pressable
                      key={key}
                      accessibilityRole="button"
                      accessibilityState={{ selected: direction === key }}
                      style={[s.chip, s.grow, direction === key && s.selected]}
                      onPress={() => setDirection(key)}
                    >
                      <Text style={s.label}>{c[key]}</Text>
                    </Pressable>
                  ))}
                </View>
                <View style={[s.line, row]}>
                  <View style={s.grow}>
                    <Button
                      label={route || c.routes}
                      icon="location-outline"
                      variant="secondary"
                      fullWidth
                      onPress={() => setChoosing("route")}
                    />
                  </View>
                  <View style={s.grow}>
                    <Button
                      label={methodLabels[method]}
                      icon="options-outline"
                      variant="secondary"
                      fullWidth
                      onPress={() => setChoosing("method")}
                    />
                  </View>
                </View>
                {!!totals.length && (
                  <View style={s.summary}>
                    <View style={[s.line, row]}>
                      <Text style={[s.grow, s.label, dir, s.out]}>↗ {c.sent}</Text>
                      <Text style={[s.grow, s.label, dir, s.in]}>↙ {c.received}</Text>
                      {showCommission && <Text style={[s.grow, s.label, dir]}>{c.commission}</Text>}
                    </View>
                    {totals.map((t) => (
                      <View key={t.currency} style={[s.line, row]}>
                        {(["sent", "received"] as const).map((side) => (
                          <Text key={side} style={[s.amount, s.grow, dir]}>
                            {ltrIsolate(money(t[side]) + " " + t.currency)}
                          </Text>
                        ))}
                        {showCommission && (
                          <Text style={[s.amount, s.grow, dir]}>
                            {ltrIsolate(money(t.commission) + " " + t.currency)}
                          </Text>
                        )}
                      </View>
                    ))}
                  </View>
                )}
              </>
            )}
          </View>
        }
        ListEmptyComponent={
          loading && !complete && !entries.length ? (
            <LoadingIndicator color={colors.textDefault} style={s.waiting} />
          ) : (
            <EmptyState
              title={entries.length ? c.noMatches : complete ? c.empty : c.notDownloaded}
              subtitle={entries.length || !complete ? undefined : c.intro}
              isRTL={rtl}
              icon="swap-horizontal-outline"
            />
          )
        }
        renderItem={({ item }) => {
          const sent = item.direction === "sent";
          const refused = item.unsent?.status === "refused";
          const note = item.unsent
            ? refused
              ? c.refused
              : c.notSent
            : repeated.has(item.id) && c.usedTwice;
          const rowMethod = hawalaMethod(item);
          const phone = hawalaWhatsAppPhone(item.recipient.phone);
          const whatsappLabel = phone
            ? c.whatsappTo +
              " " +
              bidiIsolate(item.recipient.name) +
              " · " +
              ltrIsolate("+" + phone)
            : c.chooseChat;
          return (
            <View style={[s.entry, row]}>
              <Pressable style={s.grow} accessibilityRole="button" onPress={() => open(item)}>
                <Text style={[s.subtle, dir]}>
                  {bidiIsolate("#" + item.number)} ·{" "}
                  {hawalaDate(item, getLocale(), settings.calendar)}
                  {" · "}
                  {methodLabels[rowMethod]}
                </Text>
                {fromTo.map(({ party }) => (
                  <Text key={party} style={[s.label, dir]}>
                    {c[party]} · {bidiIsolate(item[party].name)}
                    {!!item[party].father_name && (
                      <Text style={s.subtle}>
                        {" "}
                        ({c.fatherName} · {bidiIsolate(item[party].father_name)})
                      </Text>
                    )}
                    {rowMethod === "mixed" && (
                      <Text style={s.subtle}> · {c[hawalaSettlement(item[party])]}</Text>
                    )}
                  </Text>
                ))}
                <Text style={[s.subtle, dir]}>
                  {[item.origin, item.destination, item.district]
                    .filter(Boolean)
                    .map(bidiIsolate)
                    .join(" · ")}
                </Text>
                <Text
                  style={[
                    s.label,
                    dir,
                    item.cancelled || refused ? s.cancelled : sent ? s.out : s.in,
                  ]}
                >
                  {sent ? "↗ " : "↙ "}
                  {c[item.direction]} · {ltrIsolate(money(item.amount_minor) + " " + item.currency)}
                </Text>
                {!!note && (
                  <Text style={[s.subtle, dir, (refused || !item.unsent) && s.problem]}>
                    {note}
                  </Text>
                )}
              </Pressable>
              {item.cancelled ? (
                <Text style={[s.subtle, dir]}>{c.cancelled}</Text>
              ) : !hawalaCounts(item) ? null : settings.format === "image" ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={c.preview + " · " + c.image + " #" + item.number}
                  style={({ pressed }) => [s.icon, pressed && s.selected]}
                  onPress={() => open(item)}
                >
                  <Ionicons name="share-outline" size={23} color={colors.textDefault} />
                </Pressable>
              ) : (
                <View style={row}>
                  {(["whatsapp", "telegram"] as const).map((app) => (
                    <Pressable
                      key={app}
                      accessibilityRole="button"
                      accessibilityLabel={
                        (app === "whatsapp" ? whatsappLabel : "Telegram") + " #" + item.number
                      }
                      accessibilityHint={app === "whatsapp" ? c.whatsappHint : undefined}
                      style={({ pressed }) => [s.icon, pressed && s.selected]}
                      onPress={() => share(item, app)}
                    >
                      <Ionicons
                        name={app === "whatsapp" ? "logo-whatsapp" : "paper-plane-outline"}
                        size={23}
                        color={colors.textDefault}
                      />
                    </Pressable>
                  ))}
                </View>
              )}
            </View>
          );
        }}
      />
      <OptionSheet
        visible={choosing === "route"}
        selected={route}
        title={c.route}
        isRTL={rtl}
        options={[{ key: "", label: c.routes }, ...routes.map((key) => ({ key, label: key }))]}
        onSelect={(key) => {
          setRoute(key);
          setChoosing(null);
        }}
        onDismiss={() => setChoosing(null)}
      />
      <OptionSheet
        visible={choosing === "method"}
        selected={method}
        title={c.settlement}
        isRTL={rtl}
        options={Object.entries(methodLabels).map(([key, label]) => ({ key, label }))}
        onSelect={(key) => {
          if (key === "cash" || key === "ledger" || key === "mixed" || key === "all")
            setMethod(key);
          setChoosing(null);
        }}
        onDismiss={() => setChoosing(null)}
      />
      {sheet}
      {settingsOpen && active && (
        <HawalaSettingsSheet
          vault={vault}
          initial={settings}
          current={book.isCurrent}
          onClose={() => setSettingsOpen(false)}
          onConflict={(newer) => {
            setSettings(newer);
            keepSettings(newer);
          }}
          onSaved={(saved) => {
            setSettings(saved);
            keepSettings(saved);
            setSettingsOpen(false);
            setError("");
            toast.push(c.settingsSaved, "success");
          }}
        />
      )}
    </>
  );
}

// Newest first. A row that didn't change stays the same object, so an open slip
// isn't drawn again after every sync.
function arrange(old: HawalaRow[] | null, rows: HawalaRow[]) {
  const known = new Map(old?.map((row) => [row.id, row]));
  const next = rows
    .map((row) => {
      const same = known.get(row.id);
      return same &&
        same.revision === row.revision &&
        same.occurred_at_ms === row.occurred_at_ms &&
        JSON.stringify([same.unsent, same.previous_numbers]) ===
          JSON.stringify([row.unsent, row.previous_numbers])
        ? same
        : row;
    })
    .sort((a, b) => b.occurred_at_ms - a.occurred_at_ms || b.revision - a.revision);
  return old && old.length === next.length && next.every((row, i) => row === old[i]) ? old : next;
}

const s = StyleSheet.create({
  grow: { flex: 1, minWidth: 0 },
  header: { gap: space.md, paddingBottom: space.md },
  line: { alignItems: "center", gap: space.sm },
  heading: { ...typography.title, color: colors.textEmphasis },
  chip: {
    minHeight: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.borderDefault,
  },
  selected: { backgroundColor: colors.bgSubtle, borderColor: colors.textDefault },
  summary: {
    gap: space.sm,
    padding: space.md,
    backgroundColor: colors.bgMuted,
    borderRadius: radius.md,
  },
  entry: {
    alignItems: "center",
    paddingVertical: space.md,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderDefault,
  },
  label: { ...typography.labelBold, color: colors.textDefault },
  subtle: { ...typography.bodySm, color: colors.textSubtle },
  problem: { color: colors.payText },
  waiting: { paddingVertical: space.xl },
  cancelled: { textDecorationLine: "line-through", color: colors.textSubtle },
  amount: { ...typography.numMeta, color: colors.textDefault },
  out: { color: colors.payStrong },
  in: { color: colors.collectStrong },
  icon: {
    minWidth: TOUCH_MIN,
    minHeight: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.sm,
  },
});
