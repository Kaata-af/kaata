import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { colors } from "../lib/colors";
import {
  getActiveVaultIdSyncMaybe,
  getDb,
  onAccountIdentityChanged,
  onBookContextChanged,
  onLimitedAccessChanged,
} from "../lib/db-tx";
import { bidiIsolate, ltrIsolate, textDir, useIsRTL } from "../lib/direction";
import { getLocale } from "../lib/i18n";
import { useLedgerRefresh } from "../lib/ledger-events";
import { formatMinorAmount } from "../lib/money";
import {
  acknowledgeCashCount,
  setAsideCashCount,
  dismissRialNotice,
  postRialReview,
  readRialReview,
  skipRialDraft,
} from "../lib/rial-review";
import { otherUnit } from "../lib/rial-toman";
import { radius, space, typography } from "../lib/tokens";
import { Button } from "./Button";
import { DESTRUCTIVE_ARM_MS } from "./ConfirmDialog";
import { ProtectedModal } from "./ProtectedModal";
import { ScreenHeader } from "./SettingsScreen";

const copy = {
  en: {
    title: "Rial and Toman",
    changed: "The owner changed this kaata’s currency.",
    paused:
      "Recurring tallies in the old currency are paused. Review their amounts before resuming.",
    waiting:
      "These tallies are saved on this phone. They are outside the balance until you record them again.",
    hold: "The owner changed the currency. This phone still shows the old book. Some work has not synced.",
    help: "Keep this phone online. Ask the owner to check these items before recording anything again. Only a bill you know was never sent can be deleted here and entered again after sync.",
    review: "Review",
    done: "Done",
    save: "Record all in the new currency",
    answered: "Recorded again",
    skip: "Do not record",
    confirmSkip: "Confirm without adding to the balance",
    skipped: "Left out of the balance",
    blocked: "Still waiting. Check the customer, settlement and credit limit with the owner.",
    failed: "Check the remaining tallies and try again.",
    tally: "Tally",
    bill: "Bill",
    cash: "Cash book",
    opening: "Opening",
    counted: "Counted",
    setAside: "Keep as a note only",
    confirmAside: "Keep the note and cancel sending this count",
    compare: "Count kept as a note. Check it against the cash book with the owner.",
    checked: "I checked this count",
    stock: "Goods",
    hawala: "Hawala",
    other: "Other changes",
    debt: "I gave",
    payment: "I received",
  },
  fa: {
    title: "ریال و تومان",
    changed: "صاحب کاتا واحد پول را تغییر داد.",
    paused: "ثبت‌های تکراری با واحد قبلی متوقف شدند. پیش از شروع دوباره مبلغ‌ها را بررسی کنید.",
    waiting: "این ثبت‌ها در تلفون مانده‌اند. تا دوباره ثبت نکنید، در بیلانس حساب نمی‌شوند.",
    hold: "صاحب کاتا واحد پول را تغییر داد. این تلفون هنوز حساب قبلی را نشان می‌دهد. چند ثبت فرستاده نشده است.",
    help: "تلفون را به اینترنت وصل نگه دارید. پیش از ثبت دوباره، از صاحب کاتا بخواهید این موارد را بررسی کند. فقط بلی را که مطمئن هستید فرستاده نشده، پاک کنید و پس از همگام‌سازی دوباره بنویسید.",
    review: "بررسی",
    done: "تمام",
    save: "ثبت همه با واحد تازه",
    answered: "دوباره ثبت شد",
    skip: "ثبت نکن",
    confirmSkip: "تأیید بدون افزودن به بیلانس",
    skipped: "به بیلانس افزوده نشد",
    blocked: "هنوز ثبت نشده. مشتری، تصفیه و حد قرض را با صاحب کاتا بررسی کنید.",
    failed: "ثبت‌های باقی‌مانده را بررسی کنید و دوباره کوشش کنید.",
    tally: "ثبت",
    bill: "بل",
    cash: "کتاب نقدی",
    opening: "اول روز",
    counted: "شمارش‌شده",
    setAside: "فقط به شکل یادداشت نگه دار",
    confirmAside: "یادداشت را نگه دار و فرستادن این شمارش را لغو کن",
    compare: "شمارش به شکل یادداشت ماند. آن را با صاحب کاتا در کتاب نقدی بررسی کنید.",
    checked: "این شمارش را بررسی کردم",
    stock: "کالا",
    hawala: "حواله",
    other: "تغییرات دیگر",
    debt: "دادم",
    payment: "گرفتم",
  },
  ps: {
    title: "ریال او تومان",
    changed: "د کاټه خاوند د پیسو واحد بدل کړ.",
    paused: "په پخواني واحد تکراري ثبتونه درېدلي دي. تر بیا پیل مخکې مبلغونه وګورئ.",
    waiting: "دا ثبتونه په موبایل کې دي. تر بیا ثبت پورې په بیلانس کې نه حسابېږي.",
    hold: "د کاټه خاوند د پیسو واحد بدل کړ. دا موبایل لا پخوانی حساب ښيي. ځینې ثبتونه نه دي لېږل شوي.",
    help: "موبایل له انټرنېټ سره وصل وساتئ. تر بیا ثبت مخکې د کاټه له خاوند څخه وغواړئ چې دا توکي وګوري. یوازې هغه بل پاک کړئ چې ډاډه یاست نه دی لېږل شوی او له همغږۍ وروسته یې بیا ولیکئ.",
    review: "کتنه",
    done: "بشپړ",
    save: "ټول په نوي واحد ثبت کړئ",
    answered: "بیا ثبت شول",
    skip: "مه یې ثبتوئ",
    confirmSkip: "بیلانس ته له زیاتولو پرته تایید کړئ",
    skipped: "بیلانس ته زیات نه شو",
    blocked: "لا نه دی ثبت شوی. پېرودونکی، تصفیه او د پور حد د کاټه له خاوند سره وګورئ.",
    failed: "پاتې ثبتونه وګورئ او بیا هڅه وکړئ.",
    tally: "ثبت",
    bill: "بل",
    cash: "د نغدو کتاب",
    opening: "د ورځې پیل",
    counted: "شمېرل شوې",
    setAside: "یوازې د یادښت په توګه یې وساته",
    confirmAside: "یادښت وساته او د دې شمېر لېږل لغوه کړه",
    compare: "شمېر د یادښت په توګه پاتې شو. د کاټه له خاوند سره یې د نغدو په کتاب کې وګورئ.",
    checked: "دا شمېر مې وکوت",
    stock: "توکي",
    hawala: "حواله",
    other: "نور بدلونونه",
    debt: "ورکړل",
    payment: "واخیستل",
  },
};
type Review = Awaited<ReturnType<typeof readRialReview>>;
const money = (minor: number, unit: string) => formatMinorAmount(minor) + " " + unit;

export function RialReview({ vault }: { vault: string }) {
  const c = copy[getLocale()],
    rtl = useIsRTL(),
    dir = textDir(rtl);
  const [data, setData] = useState<Review | null>(null);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [skip, setSkip] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const run = useRef(0);
  // Disable the second action at press-in as well as in its callback.
  const [armed, setArmed] = useState<string | null>(null);
  useEffect(() => {
    setArmed(null);
    if (!skip) return;
    const timer = setTimeout(() => setArmed(skip), DESTRUCTIVE_ARM_MS);
    return () => clearTimeout(timer);
  }, [skip]);
  const read = useCallback(() => {
    const generation = ++run.current;
    void (async () => {
      const db = await getDb();
      // The common, unchanged book pays for one indexed lookup only.
      const changed = await db.getFirstAsync(
        "SELECT 1 FROM app_meta WHERE key IN (?,?)",
        "rial_version:" + vault,
        "rial_hold:" + vault,
      );
      const rows = changed ? await readRialReview(vault) : null;
      const old = rows?.notice?.split(":")[1];
      const stopped =
        old &&
        (await (await import("../lib/recurring-store")).listRecurringPlans().catch(() => [])).some(
          (x) => x.paused && x.currency === old,
        );
      if (run.current === generation && getActiveVaultIdSyncMaybe() === vault) {
        setData(rows);
        setPaused(!!stopped);
      }
    })().catch(() => {
      if (run.current === generation) setData(null);
    });
  }, [vault]);
  useLedgerRefresh(vault, read);
  useFocusEffect(
    useCallback(() => {
      read();
      const reset = () => {
        run.current++;
        setData(null);
        setOpen(false);
        setFailed(false);
        setSkip(null);
      };
      const off = onAccountIdentityChanged(reset),
        stop = onBookContextChanged(reset),
        access = onLimitedAccessChanged(reset);
      return () => {
        off();
        stop();
        access();
        run.current++;
      };
    }, [read]),
  );
  if (
    !data ||
    (!data.status &&
      !data.held.length &&
      !data.notice &&
      !data.counts.length &&
      !data.waiting.length &&
      !open)
  )
    return null;
  const previous = data.notice?.split(":")[1];
  const changed = previous
    ? c.changed + " " + ltrIsolate(previous + " → " + otherUnit(previous))
    : "";
  const result = data.answered.some((d) => !d.skipped)
    ? c.answered
    : data.answered.length
      ? c.skipped
      : c.title;
  const info = data.status
    ? c.hold
    : data.held.length
      ? c.help
      : data.waiting.length
        ? [changed, c.waiting].filter(Boolean).join(" ")
        : changed || (data.counts.length ? c.compare : result);
  const close = () => {
    if (busy) return;
    setOpen(false);
    setSkip(null);
    if (data.notice)
      void dismissRialNotice(vault, data.notice)
        .then(read)
        .catch(() => {});
  };
  async function omit(row: Review["waiting"][number]) {
    if (busy) return;
    if (skip !== row.id) {
      setSkip(row.id);
      return;
    }
    if (armed !== row.id) return;
    setBusy(true);
    setFailed(false);
    try {
      await skipRialDraft(vault, row);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
      setSkip(null);
      read();
    }
  }
  async function countAction(count: Review["counts"][number], saved: boolean) {
    if (busy) return;
    if (!saved && skip !== count.mutation_id) {
      setSkip(count.mutation_id);
      return;
    }
    if (!saved && armed !== count.mutation_id) return;
    setBusy(true);
    setFailed(false);
    try {
      if (saved) await acknowledgeCashCount(vault, count);
      else await setAsideCashCount(vault, count);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
      setSkip(null);
      read();
    }
  }
  const countRow = (count: Review["counts"][number], saved: boolean) => {
    const unit = count.id.slice(0, 3);
    return (
      <View key={count.mutation_id} style={styles.row}>
        <Text style={[styles.title, dir]}>
          {c.cash} · {ltrIsolate(count.id.slice(4))}
        </Text>
        {saved && <Text style={[styles.text, dir]}>{c.compare}</Text>}
        {(
          [
            [c.opening, count.opening_minor],
            [c.counted, count.counted_minor],
          ] as const
        ).map(([label, n]) => (
          <Text key={label} style={[styles.text, dir]}>
            {label} · {n === null ? "—" : ltrIsolate(money(n, unit))}
          </Text>
        ))}
        {(!saved || !data.status) && (
          <Button
            variant="muted"
            disabled={busy || (!saved && skip === count.mutation_id && armed !== skip)}
            label={saved ? c.checked : skip === count.mutation_id ? c.confirmAside : c.setAside}
            onPress={() => void countAction(count, saved)}
          />
        )}
      </View>
    );
  };
  async function save(rows: Review) {
    if (busy) return;
    setBusy(true);
    setFailed(false);
    setSkip(null);
    try {
      await postRialReview(vault, rows.waiting);
      void import("../lib/sync/scheduler").then((s) => s.syncActiveVaultNow()).catch(() => {});
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
      read();
    }
  }
  return (
    <View style={styles.card} testID="rial-review">
      <Text style={[styles.title, dir]}>{info}</Text>
      {paused && <Text style={[styles.text, dir]}>{c.paused}</Text>}
      {data.status ||
      data.held.length ||
      data.counts.length ||
      data.waiting.length ||
      data.answered.length ? (
        <Button size="pill" variant="muted" label={c.review} onPress={() => setOpen(true)} />
      ) : (
        <Button size="pill" variant="muted" label={c.done} onPress={close} />
      )}
      <ProtectedModal visible={open} onRequestClose={close} presentationStyle="fullScreen">
        <SafeAreaView style={styles.page}>
          <ScreenHeader title={c.title} isRTL={rtl} onBack={close} backDisabled={busy} />
          <ScrollView contentContainerStyle={styles.items}>
            <Text style={[styles.title, dir]}>{info}</Text>
            {!!data.status && <Text style={[styles.text, dir]}>{c.help}</Text>}
            {data.counts.map((count) => countRow(count, true))}
            {data.held.map((line, index) =>
              line.count ? (
                countRow(line.count, false)
              ) : (
                <View style={styles.row} key={index}>
                  <Text style={[styles.title, dir]}>
                    {c[line.kind]} · {bidiIsolate(line.name)}
                  </Text>
                  {line.unit && Number.isSafeInteger(line.minor) && (
                    <Text style={styles.text}>{ltrIsolate(money(line.minor!, line.unit))}</Text>
                  )}
                </View>
              ),
            )}
            {[
              data.waiting,
              data.answered.filter((d) => !d.skipped),
              data.answered.filter((d) => d.skipped),
            ].map((rows, i) => (
              <View key={i}>
                {!!i && !!rows.length && (
                  <Text style={[styles.title, dir]}>{i === 1 ? c.answered : c.skipped}</Text>
                )}
                {rows.map((d) => (
                  <View key={d.id} style={styles.row}>
                    <Text style={[styles.title, dir]}>
                      {bidiIsolate(d.name)} · {c[d.direction]}
                    </Text>
                    <Text style={[styles.text, dir]}>
                      {ltrIsolate(
                        money(d.minor, d.from) + " → " + money(d.converted, otherUnit(d.from)),
                      )}
                    </Text>
                    {!i && !data.status && (
                      <>
                        {failed && <Text style={[styles.text, dir]}>{c.blocked}</Text>}
                        <Button
                          variant="muted"
                          label={skip === d.id ? c.confirmSkip : c.skip}
                          disabled={busy || (skip === d.id && armed !== skip)}
                          onPress={() => void omit(d)}
                        />
                      </>
                    )}
                    {!!d.note && <Text style={[styles.text, dir]}>{bidiIsolate(d.note)}</Text>}
                  </View>
                ))}
              </View>
            ))}
            {failed && (
              <Text role="alert" style={[styles.text, dir]}>
                {c.failed}
              </Text>
            )}
            {!data.status && !!data.waiting.length && (
              <Button label={c.save} disabled={busy} onPress={() => void save(data)} />
            )}
            <Button label={c.done} variant="muted" disabled={busy} onPress={close} />
          </ScrollView>
        </SafeAreaView>
      </ProtectedModal>
    </View>
  );
}
const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgWarm },
  items: { padding: space.lg, gap: space.md },
  card: {
    padding: space.md,
    gap: space.sm,
    marginHorizontal: space.lg,
    marginBottom: space.md,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    backgroundColor: colors.bgMuted,
  },
  row: {
    gap: space.sm,
    paddingVertical: space.md,
    borderBottomWidth: 1,
    borderColor: colors.borderDefault,
  },
  title: { ...typography.labelBold, color: colors.textEmphasis },
  text: { ...typography.bodySm, color: colors.textDefault },
});
