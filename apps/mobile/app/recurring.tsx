import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AppState,
  BackHandler,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "../components/Button";
import { EmptyState } from "../components/EmptyState";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { SheetScrollView } from "../components/PageSheet";
import { ProtectedModal } from "../components/ProtectedModal";
import { formatRecurringDate } from "../components/RecurringEditor";
import { ScreenHeader } from "../components/SettingsScreen";
import { useSheetMotionPreference } from "../components/SheetBackdrop";
import { SheetSurface } from "../components/SheetSurface";
import { getAppLockPrivacy, useAppLockPrivacy } from "../lib/app-lock-privacy";
import { colors } from "../lib/colors";
import {
  getAccountIdSync,
  getActiveVaultIdSyncMaybe,
  isLimitedVault,
  onAccountIdentityChanged,
  onLimitedAccessChanged,
} from "../lib/db-tx";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { getLocale, t } from "../lib/i18n";
import { faDigits } from "../lib/jalali";
import { useLedgerRefresh } from "../lib/ledger-events";
import { recurringCopy } from "../lib/recurring-copy";
import { recurringAccrual } from "../lib/recurring-schedule";
import {
  listRecurringPlans,
  onRecurringChanged,
  postRecurringOccurrence,
  setRecurringPaused,
  skipRecurringOccurrence,
  type RecurringPlan,
} from "../lib/recurring-store";
import { radius, space, typography } from "../lib/tokens";
import { transactionCopy } from "../lib/transaction-copy";
import { formatTransactionAmount } from "../lib/transaction-view";

const intervalKeys = {
  daily: "everyDaily",
  weekly: "everyWeekly",
  monthly: "everyMonthly",
  yearly: "everyYearly",
} as const;
const isDue = ({ paused, dueDate, today }: RecurringPlan) =>
  !paused && !!dueDate && dueDate <= today;
const amount = (minor: number, currency: string) =>
  ltrIsolate(`${formatTransactionAmount(minor)} ${currency}`);

function planDirection(plan: RecurringPlan) {
  const { template } = plan;
  if (template.kind === "tally")
    return t(template.direction === "debt" ? "person.action.iGave" : "person.action.iReceived");
  const c = transactionCopy[getLocale()];
  return template.direction === "income" ? c.moneyIn : c.moneyOut;
}

function planFrequency({ schedule }: RecurringPlan) {
  const locale = getLocale();
  const c = recurringCopy[locale];
  if (schedule.mode === "daily-accrual") return c.dailyAccrual;
  const { pattern } = schedule;
  if (pattern.frequency === "custom") return c.custom;
  const n = pattern.interval ?? 1;
  if (n === 1) return c[pattern.frequency];
  return c[intervalKeys[pattern.frequency]].replace(
    "{n}",
    locale === "en" ? String(n) : faDigits(n),
  );
}

type Notice =
  | "posted"
  | "postPending"
  | "postRefused"
  | "alreadyResolved"
  | "skipped"
  | "changeFailed"
  | "planUnavailable"
  | "targetChanged"
  | "currencyDisabled";
type Action = "post" | "skip" | "pause" | "resume";
const postingNotices = {
  posted: "posted",
  pending: "postPending",
  refused: "postRefused",
  already: "alreadyResolved",
} as const;
const errorNotices = {
  recurring_unavailable: "planUnavailable",
  recurring_target_changed: "targetChanged",
  recurring_currency_disabled: "currencyDisabled",
} as const;

function errorNotice(error: unknown): Notice {
  const code = error instanceof Error ? error.message : "";
  return Object.hasOwn(errorNotices, code)
    ? errorNotices[code as keyof typeof errorNotices]
    : "changeFailed";
}

export default function RecurringScreen() {
  const router = useRouter();
  const { kind, personId } = useLocalSearchParams<{ kind?: string; personId?: string }>();
  const filterKind = kind === "tally" || kind === "transaction" ? kind : undefined;
  const filterPerson =
    typeof personId === "string" && filterKind !== "transaction" ? personId : undefined;
  const rtl = useIsRTL();
  const dir = textDir(rtl);
  const c = recurringCopy[getLocale()];
  const locked = useAppLockPrivacy();
  const reduced = useSheetMotionPreference();
  const [scope] = useState(() => ({
    vault: getActiveVaultIdSyncMaybe(),
    account: getAccountIdSync(),
  }));
  const [plans, setPlans] = useState<RecurringPlan[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [review, setReview] = useState<{ id: string; dueDate: string } | null>(null);
  const focus = useRef(false);
  const reading = useRef(0);
  const working = useRef(false);
  const wasLocked = useRef(locked);

  const sameScope = useCallback(
    () =>
      !!scope.vault &&
      getActiveVaultIdSyncMaybe() === scope.vault &&
      getAccountIdSync() === scope.account &&
      !isLimitedVault(scope.vault),
    [scope],
  );
  const current = useCallback(
    () => focus.current && sameScope() && !getAppLockPrivacy(),
    [sameScope],
  );

  const reload = useCallback(async () => {
    const run = ++reading.current;
    if (!current()) return;
    setRefreshing(true);
    try {
      const next = await listRecurringPlans({ kind: filterKind, personId: filterPerson });
      if (current() && reading.current === run) {
        setPlans(next);
        setFailed(false);
      }
    } catch {
      if (current() && reading.current === run) setFailed(true);
    } finally {
      if (current() && reading.current === run) setRefreshing(false);
    }
  }, [current, filterKind, filterPerson]);

  useLedgerRefresh(
    scope.vault,
    () => {
      if (current() && !working.current) void reload();
    },
    !locked && !!scope.vault,
  );

  useFocusEffect(
    useCallback(() => {
      focus.current = true;
      setBusy(working.current);
      setReview(null);
      void reload();
      const stopChanged = onRecurringChanged(() => {
        if (!working.current) void reload();
      });
      const validateScope = () => {
        if (!sameScope()) {
          reading.current++;
          setPlans(null);
          setReview(null);
          setNotice(null);
          setRefreshing(false);
        } else if (!working.current) void reload();
      };
      const stopIdentity = onAccountIdentityChanged(validateScope);
      const stopAccess = onLimitedAccessChanged(validateScope);
      const app = AppState.addEventListener("change", (state) => {
        if (state === "active") validateScope();
      });
      const back = BackHandler.addEventListener("hardwareBackPress", () => working.current);
      return () => {
        focus.current = false;
        reading.current++;
        stopChanged();
        stopIdentity();
        stopAccess();
        app.remove();
        back.remove();
      };
    }, [reload, sameScope]),
  );

  useEffect(() => {
    if (wasLocked.current === locked) return;
    wasLocked.current = locked;
    if (locked) {
      reading.current++;
      setReview(null);
      setPlans(null);
      setNotice(null);
      setRefreshing(false);
    } else if (focus.current) {
      setBusy(working.current);
      void reload();
    }
  }, [locked, reload]);

  async function change(plan: RecurringPlan, action: Action) {
    if (!current() || working.current) return;
    const dueDate = plan.dueDate;
    if ((action === "post" || action === "skip") && (!dueDate || !isDue(plan))) return;
    if (action === "skip" && plan.posting) return;
    working.current = true;
    setBusy(true);
    setNotice(null);
    try {
      let message: Notice | null = null;
      if (action === "post" && dueDate) {
        message = postingNotices[await postRecurringOccurrence(plan.id, dueDate)];
      } else if (action === "skip" && dueDate) {
        await skipRecurringOccurrence(plan.id, dueDate);
        message = "skipped";
      } else await setRecurringPaused(plan.id, action === "pause");
      if (current()) {
        if (message !== "postPending" && message !== "postRefused") setReview(null);
        setNotice(message);
        await reload();
      }
    } catch (error) {
      if (current()) {
        setNotice(errorNotice(error));
        await reload();
      }
    } finally {
      working.current = false;
      if (focus.current) setBusy(false);
    }
  }

  const available = !locked && sameScope();
  const duePlans = plans?.filter(isDue) ?? [];
  const otherPlans = plans?.filter((plan) => !isDue(plan)) ?? [];
  const reviewed =
    available &&
    review &&
    duePlans.find((plan) => plan.id === review.id && plan.dueDate === review.dueDate);
  const closeReview = () => {
    if (!working.current) setReview(null);
  };
  const noticeStyle =
    notice &&
    [
      "changeFailed",
      "postRefused",
      "planUnavailable",
      "targetChanged",
      "currencyDisabled",
    ].includes(notice)
      ? s.error
      : s.text;

  function planCard(plan: RecurringPlan) {
    return (
      <PlanCard
        key={plan.id}
        plan={plan}
        rtl={rtl}
        busy={busy}
        onReview={() => {
          if (plan.dueDate && current() && !working.current) {
            setNotice(null);
            setReview({ id: plan.id, dueDate: plan.dueDate });
          }
        }}
        onToggle={() => void change(plan, plan.paused ? "resume" : "pause")}
      />
    );
  }

  return (
    <SafeAreaView style={s.page}>
      <Stack.Screen options={{ gestureEnabled: !busy }} />
      <ScreenHeader
        title={c.title}
        isRTL={rtl}
        backDisabled={busy}
        onBack={() => {
          if (working.current) return;
          if (router.canGoBack()) router.back();
          else router.replace("/");
        }}
      />
      {!locked && !available ? (
        <EmptyState title={c.unavailable} isRTL={rtl} />
      ) : (
        available && (
          <ScrollView
            contentContainerStyle={s.body}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => {
                  if (!working.current) void reload();
                }}
              />
            }
          >
            <Text style={[s.hint, dir]}>
              {c.onThisPhone} {c.reviewOnly}
            </Text>
            {notice && (
              <Text accessibilityLiveRegion="polite" style={[noticeStyle, dir]}>
                {c[notice]}
              </Text>
            )}
            {failed ? (
              <EmptyState
                title={c.loadFailed}
                isRTL={rtl}
                action={
                  <Button
                    label={t("common.retry")}
                    loading={refreshing}
                    onPress={() => void reload()}
                  />
                }
              />
            ) : !plans ? (
              <LoadingIndicator color={colors.textDefault} />
            ) : !plans.length ? (
              <EmptyState
                title={c.noPlans}
                subtitle={c.createHint}
                icon="repeat-outline"
                isRTL={rtl}
              />
            ) : (
              <>
                <Text accessibilityRole="header" style={[s.heading, dir]}>
                  {c.dueSection}
                </Text>
                {duePlans.length ? (
                  duePlans.map(planCard)
                ) : (
                  <Text style={[s.hint, dir]}>{c.noDue}</Text>
                )}
                {otherPlans.length > 0 && (
                  <>
                    <Text accessibilityRole="header" style={[s.heading, dir]}>
                      {c.plansSection}
                    </Text>
                    {otherPlans.map(planCard)}
                  </>
                )}
              </>
            )}
          </ScrollView>
        )
      )}
      {reviewed && review && (
        <ProtectedModal
          sheet={busy ? "locked" : "dismissible"}
          visible
          animationType={reduced ? "none" : "slide"}
          onRequestClose={closeReview}
        >
          <SheetSurface style={s.sheet} maxHeightRatio={0.85}>
            <ScreenHeader
              title={c.reviewTitle}
              isRTL={rtl}
              onBack={closeReview}
              backDisabled={busy}
            />
            <SheetScrollView contentContainerStyle={s.body}>
              <View style={s.card}>
                <Text style={[s.title, dir]}>
                  {bidiIsolate(reviewed.name || planDirection(reviewed))}
                </Text>
                <Text style={[s.amount, dir]}>
                  {amount(reviewed.schedule.amountMinor, reviewed.currency)}
                </Text>
                <Text style={[s.text, dir]}>{planDirection(reviewed)}</Text>
                <Text style={[s.hint, dir]}>
                  {c.scheduledFor} · {formatRecurringDate(review.dueDate)}
                </Text>
                {!!reviewed.template.note && (
                  <Text style={[s.text, dir]}>{bidiIsolate(reviewed.template.note)}</Text>
                )}
              </View>
              {notice && (
                <Text accessibilityLiveRegion="polite" style={[noticeStyle, dir]}>
                  {c[notice]}
                </Text>
              )}
              <Button
                label={reviewed.posting ? c.retryPost : c.post}
                onPress={() => void change(reviewed, "post")}
                disabled={busy}
                fullWidth
              />
              {reviewed.posting ? (
                <Text style={[s.hint, dir]}>{c.postingStarted}</Text>
              ) : (
                <>
                  <Button
                    label={c.skip}
                    variant="secondary"
                    onPress={() => void change(reviewed, "skip")}
                    disabled={busy}
                    fullWidth
                  />
                  <Text style={[s.hint, dir]}>{c.skipHint}</Text>
                </>
              )}
            </SheetScrollView>
          </SheetSurface>
        </ProtectedModal>
      )}
    </SafeAreaView>
  );
}

function PlanCard({
  plan,
  rtl,
  busy,
  onReview,
  onToggle,
}: {
  plan: RecurringPlan;
  rtl: boolean;
  busy: boolean;
  onReview: () => void;
  onToggle: () => void;
}) {
  const c = recurringCopy[getLocale()];
  const dir = textDir(rtl);
  const due = isDue(plan);
  const next = plan.dueDate;
  const accrual =
    !plan.paused && plan.schedule.mode === "daily-accrual" && next
      ? recurringAccrual(plan.schedule, due ? next : plan.today)
      : null;
  return (
    <View style={s.card}>
      <Text style={[s.title, dir]}>{bidiIsolate(plan.name || planDirection(plan))}</Text>
      <View style={[s.amountRow, rowDir(rtl)]}>
        <Text style={[s.amount, dir]}>{amount(plan.schedule.amountMinor, plan.currency)}</Text>
        <Text style={[s.hint, dir]}>{planFrequency(plan)}</Text>
      </View>
      {plan.paused ? (
        <Text style={[s.hint, dir]}>{c.paused}</Text>
      ) : next ? (
        <Text style={[s.hint, dir]}>
          {due ? c.scheduledFor : c.nextDue} · {formatRecurringDate(next)}
        </Text>
      ) : (
        <Text style={[s.hint, dir]}>{c.finished}</Text>
      )}
      {accrual && (
        <Text style={[s.hint, dir]}>
          {c.accrued} · {amount(accrual.accruedMinor, plan.currency)}
        </Text>
      )}
      {plan.posting && <Text style={[s.hint, dir]}>{c.postingStarted}</Text>}
      {(due || plan.paused || !!next) && (
        <View style={[s.actions, rowDir(rtl)]}>
          {due && <Button label={c.review} onPress={onReview} disabled={busy} />}
          <Button
            label={plan.paused ? c.resume : c.pause}
            variant="secondary"
            onPress={onToggle}
            disabled={busy}
          />
        </View>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  body: { padding: space.lg, gap: space.md },
  sheet: { backgroundColor: colors.bgDefault },
  card: {
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.md,
    backgroundColor: colors.bgDefault,
    padding: space.md,
    gap: space.xs,
  },
  text: { ...typography.body, color: colors.textDefault },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  error: { ...typography.bodySm, color: colors.danger },
  heading: { ...typography.title, color: colors.textEmphasis },
  title: { ...typography.label, color: colors.textEmphasis },
  amount: { ...typography.numRow, color: colors.textEmphasis },
  amountRow: { flexWrap: "wrap", alignItems: "baseline", gap: space.sm },
  actions: { flexWrap: "wrap", gap: space.sm, paddingTop: space.sm },
});
