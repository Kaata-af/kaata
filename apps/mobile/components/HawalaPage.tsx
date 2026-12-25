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
  mergeHawalaHeads,
  type HawalaRecord,
  type HawalaSettings,
  type HawalaWhatsAppTarget,
} from "../lib/hawala-model";
import { usualHawalaNumbering } from "../lib/hawala-numbering";
import { HawalaError, hawalaHistory, listHawalas, readHawalaSettings } from "../lib/hawalas";
import { getLocale, t } from "../lib/i18n";
import { datePresetRange } from "../lib/tally-date-filter";
import { radius, space, TOUCH_MIN, typography } from "../lib/tokens";
import { formatTransactionAmount as money } from "../lib/transaction-view";
import type { useTransactions } from "../lib/transactions";
import { Button } from "./Button";
import { EmptyState } from "./EmptyState";
import { FormField } from "./FormField";
import { HawalaSheet } from "./HawalaSheet";
import { HawalaSettingsSheet } from "./HawalaSettingsSheet";
import type { DockScroll } from "./HomeTabBar";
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
  const [settings, setSettings] = useState<HawalaSettings>(() => ({
    ...hawalaSettings({ revision: 0 }, fallback),
    include_contacts: false,
  }));
  const currentSettings = useRef(settings);
  currentSettings.current = settings;
  const calendar = settings.calendar === "shamsi" ? "jalali" : "gregorian";
  const toast = useToast();
  const active = useIsFocused() && (!!standalone || !!onEditorChange || !!linked);
  const linkedId = linked?.id;
  const [entries, setEntries] = useState<HawalaRecord[] | null>(null);
  const heads = useRef(entries);
  heads.current = entries;
  const [numbering, setNumbering] = useState(usualHawalaNumbering);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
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
  const editor =
    selection === "new" ? "new" : entries?.find((e) => e.id === (linkedId ?? selection));
  const latest = useRef(book);
  latest.current = book;
  const generation = useRef(0);
  const cursor = useRef(0);
  const sharing = useRef(false);
  const reload = useCallback(async () => {
    const run = ++generation.current;
    setLoading(true);
    try {
      const session = await captureCurrentSession();
      const [{ records, numbering }, preferences] = await Promise.all([
        linkedId
          ? hawalaHistory(session, vault, linkedId).then((rows) => ({
              records: [hawalaRecord(rows.at(-1))],
              numbering: null,
            }))
          : listHawalas(session, vault, cursor.current),
        readHawalaSettings(session, vault, fallback).catch((error) => {
          if (error instanceof HawalaError && (error.code === "access" || error.code === "upgrade"))
            throw error;
          return null;
        }),
      ]);
      if (run !== generation.current || !latest.current.isCurrent()) return;
      cursor.current = records.at(-1)?.revision ?? cursor.current;
      setEntries((old) => merge(old, records));
      if (numbering) setNumbering(numbering);
      if (preferences) {
        setSettings((old) => (preferences.revision >= old.revision ? preferences : old));
      } else {
        // Never guess that a user opted into sending contact details.
        setSettings((old) => ({ ...old, include_contacts: false, format: "image" }));
      }
      setError(preferences ? "" : c.settingsFailed);
    } catch (error) {
      if (generation.current !== run) return;
      if (error instanceof HawalaError && error.code === "access") {
        cursor.current = 0;
        setEntries(null);
        setSelection(null);
        setSettingsOpen(false);
      }
      setError(error instanceof HawalaError && error.code === "upgrade" ? c.upgrade : c.failed);
    } finally {
      if (generation.current === run) setLoading(false);
    }
  }, [vault, linkedId, c, fallback]);
  useEffect(() => {
    if (!active) return;
    void reload();
    const listener = AppState.addEventListener("change", (state) => {
      if (state === "active") void reload();
    });
    return () => {
      generation.current++;
      listener.remove();
    };
  }, [active, reload]);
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
  const totals = useMemo(() => hawalaTotals(matches), [matches]);
  const showCommission = totals.some((total) => total.commission > 0n);

  async function share(
    entry: HawalaRecord,
    app: "whatsapp" | "telegram" | "copy" | "print",
    target: HawalaWhatsAppTarget = "recipient",
  ) {
    const valid = () =>
      active &&
      latest.current.isCurrent() &&
      currentSettings.current === settings &&
      !entry.cancelled &&
      heads.current?.some(
        (row) => row.id === entry.id && row.revision === entry.revision && !row.cancelled,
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
  function open(item: "new" | HawalaRecord) {
    if (!active || !book.isCurrent() || (item === "new" && !book.canCreate)) return;
    Keyboard.dismiss();
    setSelection(item === "new" ? item : item.id);
  }
  if (!entries)
    return error ? (
      <EmptyState
        title={error}
        isRTL={rtl}
        action={<Button label={c.retry} loading={loading} onPress={reload} />}
      />
    ) : (
      <LoadingSkeleton variant="books" style={s.grow} />
    );
  const sheet =
    editor && active && (editor !== "new" || book.canCreate) ? (
      <HawalaSheet
        vault={vault}
        entries={entries}
        numbering={numbering}
        settings={settings}
        initial={editor}
        direction={direction === "received" ? direction : "sent"}
        canEdit={book.canCreate && book.canEdit}
        canCancel={book.canCreate && book.canDelete}
        share={share}
        onRefresh={(newer) => {
          if (newer) setEntries((old) => merge(old, [newer]));
          void reload();
        }}
        onClose={() => {
          if (linked) return linked.close();
          setSelection(null);
          void reload();
        }}
        current={book.isCurrent}
        onSaved={(saved) => {
          setEntries((old) => merge(old, [saved]));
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
        refreshing={loading}
        onRefresh={reload}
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
            {error && <Button label={error} icon="refresh" variant="secondary" onPress={reload} />}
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
          <EmptyState
            title={entries.length ? c.noMatches : c.empty}
            subtitle={entries.length ? undefined : c.intro}
            isRTL={rtl}
            icon="swap-horizontal-outline"
          />
        }
        renderItem={({ item }) => {
          const sent = item.direction === "sent";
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
                  {rowMethod === "mixed"
                    ? c[hawalaSettlement(item.sender)] +
                      (rtl ? " ← " : " → ") +
                      c[hawalaSettlement(item.recipient)]
                    : methodLabels[rowMethod]}
                </Text>
                <Text style={[s.label, dir]}>
                  {bidiIsolate(item.sender.name)}
                  {!!item.sender.father_name && (
                    <Text style={s.subtle}>
                      {" "}
                      ({c.fatherName} · {bidiIsolate(item.sender.father_name)})
                    </Text>
                  )}
                  {rtl ? " ← " : " → "}
                  {bidiIsolate(item.recipient.name)}
                  {!!item.recipient.father_name && (
                    <Text style={s.subtle}>
                      {" "}
                      ({c.fatherName} · {bidiIsolate(item.recipient.father_name)})
                    </Text>
                  )}
                </Text>
                <Text style={[s.subtle, dir]}>
                  {[item.origin, item.destination, item.district]
                    .filter(Boolean)
                    .map(bidiIsolate)
                    .join(" · ")}
                </Text>
                <Text style={[s.label, dir, item.cancelled ? s.cancelled : sent ? s.out : s.in]}>
                  {sent ? "↗ " : "↙ "}
                  {c[item.direction]} · {ltrIsolate(money(item.amount_minor) + " " + item.currency)}
                </Text>
              </Pressable>
              {item.cancelled ? (
                <Text style={[s.subtle, dir]}>{c.cancelled}</Text>
              ) : settings.format === "image" ? (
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
          onConflict={setSettings}
          onSaved={(saved) => {
            setSettings(saved);
            setSettingsOpen(false);
            setError("");
            toast.push(c.settingsSaved, "success");
          }}
        />
      )}
    </>
  );
}

function merge(old: HawalaRecord[] | null, incoming: HawalaRecord[]) {
  return mergeHawalaHeads(old ?? [], incoming).sort(
    (a, b) => b.occurred_at_ms - a.occurred_at_ms || b.revision - a.revision,
  );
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
