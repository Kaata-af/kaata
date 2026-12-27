import { Ionicons } from "@expo/vector-icons";
import { Stack, useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AppState,
  BackHandler,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type ScrollViewInstance,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "../components/Button";
import { EmptyState } from "../components/EmptyState";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { SheetScrollView } from "../components/PageSheet";
import { ProtectedModal } from "../components/ProtectedModal";
import { deletedWord, RecordActions, recordBarButton } from "../components/RecordActions";
import { RecordQuestion } from "../components/RecordQuestion";
import { formatRecurringDate } from "../components/RecurringEditor";
import {
  planAbout,
  planDirection,
  planQuestion,
  planRefusal,
  RecurringPlanForm,
} from "../components/RecurringPlanForm";
import { ScreenHeader } from "../components/SettingsScreen";
import { useSheetMotionPreference } from "../components/SheetBackdrop";
import { SheetSurface } from "../components/SheetSurface";
import { useToast } from "../components/Toast";
import { getAppLockPrivacy, useAppLockPrivacy } from "../lib/app-lock-privacy";
import { colors } from "../lib/colors";
import { getEnabledCurrencies } from "../lib/currency";
import {
  getAccountIdSync,
  getActiveVaultIdSyncMaybe,
  isLimitedVault,
  onAccountIdentityChanged,
  onLimitedAccessChanged,
} from "../lib/db-tx";
import { bidiIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { amountText, editText } from "../lib/edit-text";
import { getLocale, t } from "../lib/i18n";
import { faDigits } from "../lib/jalali";
import { useLedgerRefresh } from "../lib/ledger-events";
import type { RecordQuestion as Question } from "../lib/record-view";
import { recurringCopy } from "../lib/recurring-copy";
import { recurringAccrual } from "../lib/recurring-schedule";
import {
  deleteReviewedRecurringPlan,
  listRecurringPlans,
  onRecurringChanged,
  postRecurringOccurrence,
  setRecurringPaused,
  skipRecurringOccurrence,
  type EditableRecurringPlan,
  type RecurringPlan,
} from "../lib/recurring-store";
import { icon as iconSize, radius, space, typography } from "../lib/tokens";

const intervalKeys = {
  daily: "everyDaily",
  weekly: "everyWeekly",
  monthly: "everyMonthly",
  yearly: "everyYearly",
} as const;
const isDue = ({ paused, dueDate, today }: RecurringPlan) =>
  !paused && !!dueDate && dueDate <= today;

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

type Action = "post" | "skip" | "pause" | "resume" | "delete";
/** What was said after an action, and whether it was good news. */
type Said = { text: string; good: boolean };
const postingNotices = {
  posted: "posted",
  pending: "postPending",
  refused: "postRefused",
  already: "alreadyResolved",
} as const;

function errorText(error: unknown): string {
  const c = recurringCopy[getLocale()];
  switch (error instanceof Error ? error.message : "") {
    case "recurring_unavailable":
      return c.planUnavailable;
    case "recurring_target_changed":
      return editText("planTarget");
    case "recurring_currency_disabled":
      return c.currencyDisabled;
    default:
      return c.changeFailed;
  }
}

type Deleted = { plan: EditableRecurringPlan; index: number };

/** The list as it is drawn: a deleted one keeps its place until the next visit. */
function drawnPlans(plans: EditableRecurringPlan[], deleted: readonly Deleted[]) {
  const drawn = plans.filter((plan) => !deleted.some((gone) => gone.plan.id === plan.id));
  for (const { plan, index } of [...deleted].sort((a, b) => a.index - b.index))
    drawn.splice(index, 0, plan);
  return drawn;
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
  const toast = useToast();
  const locked = useAppLockPrivacy();
  const reduced = useSheetMotionPreference();
  const [scope] = useState(() => ({
    vault: getActiveVaultIdSyncMaybe(),
    account: getAccountIdSync(),
  }));
  const [plans, setPlans] = useState<EditableRecurringPlan[] | null>(null);
  const [currencies, setCurrencies] = useState<readonly string[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState<{ id: string; action: Action } | null>(null);
  const [opened, setOpened] = useState<readonly string[]>([]);
  const [deleted, setDeleted] = useState<readonly Deleted[]>([]);
  const [editing, setEditing] = useState<EditableRecurringPlan | null>(null);
  const [asked, setAsked] = useState<{ plan: EditableRecurringPlan; question: Question } | null>(
    null,
  );
  const [review, setReview] = useState<{ id: string; dueDate: string } | null>(null);
  const [said, setSaid] = useState<Said | null>(null);
  const focus = useRef(false);
  const reading = useRef(0);
  const working = useRef(false);
  const wasLocked = useRef(locked);
  const list = useRef<ScrollViewInstance | null>(null);
  const moving = useRef(false);
  const view = useRef({ top: 0, height: 0 });
  const revealing = useRef<string | null>(null);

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

  const reload = useCallback(
    async (pulled = false) => {
      const run = ++reading.current;
      if (!current() || !scope.vault) return null;
      // Only a pull shows the wheel. Everything else changes quietly in its place.
      setRefreshing(pulled);
      try {
        const [next, enabled] = await Promise.all([
          listRecurringPlans({ kind: filterKind, personId: filterPerson }),
          getEnabledCurrencies(scope.vault),
        ]);
        if (!current() || reading.current !== run) return null;
        // Every listed plan carries the ref that editing and deleting need.
        const rows = next as EditableRecurringPlan[];
        setPlans(rows);
        setCurrencies(enabled);
        setFailed(false);
        return rows;
      } catch {
        if (!current() || reading.current !== run) return null;
        setFailed(true);
        return undefined; // Not read, unlike one that a newer read has replaced.
      } finally {
        if (current() && reading.current === run) setRefreshing(false);
      }
    },
    [current, scope, filterKind, filterPerson],
  );

  useLedgerRefresh(
    scope.vault,
    () => {
      if (current() && !working.current) void reload();
    },
    !locked && !!scope.vault,
  );

  const closeReview = useCallback(() => {
    setReview(null);
    setSaid(null);
  }, []);

  useFocusEffect(
    useCallback(() => {
      focus.current = true;
      if (!working.current) setBusy(null);
      closeReview();
      // A new visit starts with closed cards, and what was deleted is gone.
      setOpened([]);
      setDeleted([]);
      void reload();
      const stopChanged = onRecurringChanged(() => {
        if (!working.current) void reload();
      });
      const validateScope = () => {
        if (!sameScope()) {
          reading.current++;
          setPlans(null);
          setDeleted([]);
          setEditing(null);
          setAsked(null);
          closeReview();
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
    }, [reload, sameScope, closeReview]),
  );

  useEffect(() => {
    if (wasLocked.current === locked) return;
    wasLocked.current = locked;
    // The form keeps what was typed: its sheet hides itself while the app is locked.
    if (locked) {
      reading.current++;
      closeReview();
      setAsked(null);
      setPlans(null);
      setRefreshing(false);
    } else if (focus.current) {
      if (!working.current) setBusy(null);
      void reload();
    }
  }, [locked, reload, closeReview]);

  const rows = plans && drawnPlans(plans, deleted);

  function markDeleted(plan: EditableRecurringPlan) {
    const index = rows?.findIndex((row) => row.id === plan.id) ?? -1;
    setDeleted((before) =>
      before.some((gone) => gone.plan.id === plan.id)
        ? before
        : [...before, { plan, index: Math.max(0, index) }],
    );
  }

  async function change(plan: EditableRecurringPlan, action: Action) {
    if (!current() || working.current) return;
    const dueDate = plan.dueDate;
    if ((action === "post" || action === "skip") && (!dueDate || !isDue(plan))) return;
    if (action === "skip" && plan.posting) return;
    working.current = true;
    setBusy({ id: plan.id, action });
    setSaid(null);
    let next: Said | null = null;
    try {
      if (action === "post" && dueDate) {
        const result = await postRecurringOccurrence(plan.id, dueDate);
        next = { text: c[postingNotices[result]], good: result !== "refused" };
      } else if (action === "skip" && dueDate) {
        await skipRecurringOccurrence(plan.id, dueDate);
        next = { text: c.skipped, good: true };
      } else if (action === "delete") {
        const result = await deleteReviewedRecurringPlan(plan);
        if (result.ok) {
          if (current()) markDeleted(plan);
        } else next = { text: planRefusal(result.reason), good: false };
      } else await setRecurringPaused(plan.id, action === "pause");
    } catch (error) {
      next = { text: errorText(error), good: false };
    }
    try {
      if (!current()) return;
      const latest = await reload();
      if (!next || !current()) return;
      // Said where the person is looking: in the sheet while there is still
      // something to decide, on the page as soon as it is done.
      const waits =
        (action === "post" || action === "skip") &&
        latest?.some((row) => row.id === plan.id && row.dueDate === dueDate && isDue(row));
      if (waits) setSaid(next);
      else {
        closeReview();
        toast.push(next.text, next.good ? "success" : "error");
      }
    } finally {
      working.current = false;
      if (focus.current) setBusy(null);
    }
  }

  function toggle(plan: EditableRecurringPlan) {
    const open = !opened.includes(plan.id);
    revealing.current = open ? plan.id : null;
    setOpened(open ? [...opened, plan.id] : opened.filter((id) => id !== plan.id));
  }

  /** Scroll just far enough that the bar of a card that was opened can be seen. */
  function reveal(id: string, { y, height }: LayoutChangeEvent["nativeEvent"]["layout"]) {
    if (revealing.current !== id) return;
    revealing.current = null;
    const bottom = y + height + space.lg;
    if (!view.current.height || bottom <= view.current.top + view.current.height) return;
    list.current?.scrollTo({
      y: Math.max(0, Math.min(bottom - view.current.height, y - space.sm)),
      animated: !reduced,
    });
  }

  const available = !locked && sameScope();
  const duePlans = rows?.filter(isDue) ?? [];
  const otherPlans = rows?.filter((plan) => !isDue(plan)) ?? [];
  const reviewed =
    available &&
    review &&
    duePlans.find((plan) => plan.id === review.id && plan.dueDate === review.dueDate);
  const dismissReview = () => {
    if (!working.current) closeReview();
  };

  function planCard(plan: EditableRecurringPlan) {
    return (
      <PlanCard
        key={plan.id}
        plan={plan}
        rtl={rtl}
        open={opened.includes(plan.id)}
        deleted={deleted.some((gone) => gone.plan.id === plan.id)}
        deleting={busy?.id === plan.id && busy.action === "delete"}
        onOpen={() => toggle(plan)}
        onReview={() => {
          if (plan.dueDate && current() && !working.current) {
            setSaid(null);
            setReview({ id: plan.id, dueDate: plan.dueDate });
          }
        }}
        onToggle={() => void change(plan, plan.paused ? "resume" : "pause")}
        onEdit={() => {
          if (current() && !working.current) setEditing(plan);
        }}
        onDelete={() => {
          if (current() && !working.current) setAsked({ plan, question: planQuestion() });
        }}
        isScrolling={() => moving.current}
        onLayout={(layout) => reveal(plan.id, layout)}
      />
    );
  }

  const heading = (text: string) => (
    <Text accessibilityRole="header" style={[s.heading, dir]}>
      {text}
    </Text>
  );
  const posting = busy?.action === "post";

  return (
    <SafeAreaView style={s.page}>
      <Stack.Screen options={{ gestureEnabled: !posting }} />
      <ScreenHeader
        title={c.title}
        isRTL={rtl}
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
            ref={list}
            contentContainerStyle={s.body}
            onLayout={(event) => {
              view.current.height = event.nativeEvent.layout.height;
            }}
            onScroll={(event) => {
              view.current.top = event.nativeEvent.contentOffset.y;
            }}
            scrollEventThrottle={32}
            onScrollBeginDrag={() => {
              moving.current = true;
            }}
            onScrollEndDrag={() => {
              moving.current = false;
            }}
            onMomentumScrollBegin={() => {
              moving.current = true;
            }}
            onMomentumScrollEnd={() => {
              moving.current = false;
            }}
            refreshControl={
              <RefreshControl
                refreshing={refreshing}
                onRefresh={() => {
                  if (working.current) return;
                  void reload(true).then((read) => {
                    if (read === undefined && current()) toast.push(c.loadFailed, "error");
                  });
                }}
              />
            }
          >
            <Text style={[s.hint, dir]}>
              {c.onThisPhone} {c.reviewOnly}
            </Text>
            {failed && !rows ? (
              <EmptyState
                title={c.loadFailed}
                isRTL={rtl}
                action={
                  <Button
                    label={t("common.retry")}
                    onPress={() => {
                      setFailed(false);
                      void reload();
                    }}
                  />
                }
              />
            ) : !rows ? (
              <LoadingIndicator color={colors.textDefault} />
            ) : !rows.length ? (
              <EmptyState
                title={c.noPlans}
                subtitle={c.createHint}
                icon="repeat-outline"
                isRTL={rtl}
              />
            ) : (
              <>
                {duePlans.length > 0 && heading(c.dueSection)}
                {duePlans.map(planCard)}
                {duePlans.length > 0 && otherPlans.length > 0 && heading(c.plansSection)}
                {otherPlans.map(planCard)}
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
          onRequestClose={dismissReview}
        >
          <SheetSurface style={s.sheet} maxHeightRatio={0.85}>
            <ScreenHeader
              title={c.reviewTitle}
              isRTL={rtl}
              onBack={dismissReview}
              backLabel={editText("close")}
              backDisabled={posting}
            />
            <SheetScrollView contentContainerStyle={s.body}>
              <View style={[s.card, s.reviewCard]}>
                <Text style={[s.title, dir]}>
                  {bidiIsolate(reviewed.name || planDirection(reviewed.template))}
                </Text>
                <Text style={[s.amount, dir]}>
                  {amountText(reviewed.schedule.amountMinor, reviewed.currency)}
                </Text>
                <Text style={[s.text, dir]}>{planDirection(reviewed.template)}</Text>
                <Text style={[s.hint, dir]}>
                  {c.scheduledFor} · {formatRecurringDate(review.dueDate)}
                </Text>
                {!!reviewed.template.note && (
                  <Text style={[s.text, dir]}>{bidiIsolate(reviewed.template.note)}</Text>
                )}
              </View>
              <Button
                label={reviewed.posting ? c.retryPost : c.post}
                onPress={() => void change(reviewed, "post")}
                loading={posting}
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
                    disabled={posting}
                    fullWidth
                  />
                  <Text style={[s.hint, dir]}>{c.skipHint}</Text>
                </>
              )}
              {/* Below the buttons, so that nothing moves under a finger. */}
              {said && (
                <Text accessibilityLiveRegion="polite" style={[said.good ? s.text : s.error, dir]}>
                  {said.text}
                </Text>
              )}
            </SheetScrollView>
          </SheetSurface>
        </ProtectedModal>
      )}
      {editing && sameScope() && (
        <RecurringPlanForm
          key={editing.id}
          plan={editing}
          currencies={currencies}
          onClose={() => setEditing(null)}
          onSaved={(plan) => {
            setPlans((before) => before?.map((row) => (row.id === plan.id ? plan : row)) ?? null);
            setEditing(null);
            toast.push(c.scheduleSaved, "success");
          }}
          onDeleted={(plan) => {
            markDeleted(plan);
            setEditing(null);
          }}
        />
      )}
      <RecordQuestion
        question={asked?.question ?? null}
        onKeep={() => setAsked(null)}
        onConfirm={() => {
          if (asked) void change(asked.plan, "delete");
          setAsked(null);
        }}
      />
    </SafeAreaView>
  );
}

/** One repeating tally. Closed it says what comes next, opened it can be changed.
 * Edit and Delete are always its last line. */
function PlanCard({
  plan,
  rtl,
  open,
  deleted,
  deleting,
  onOpen,
  onReview,
  onToggle,
  onEdit,
  onDelete,
  isScrolling,
  onLayout,
}: {
  plan: EditableRecurringPlan;
  rtl: boolean;
  open: boolean;
  deleted: boolean;
  deleting: boolean;
  onOpen: () => void;
  onReview: () => void;
  onToggle: () => void;
  onEdit: () => void;
  onDelete: () => void;
  isScrolling: () => boolean;
  onLayout: (layout: LayoutChangeEvent["nativeEvent"]["layout"]) => void;
}) {
  const c = recurringCopy[getLocale()];
  const dir = textDir(rtl);
  // A deleted card keeps the height it had, so that the list below stays put.
  const height = useRef(0);
  const due = isDue(plan);
  const next = plan.dueDate;
  const accrual =
    !plan.paused && plan.schedule.mode === "daily-accrual" && next
      ? recurringAccrual(plan.schedule, next, plan.today)
      : null;
  const struck = deleted && s.struck;
  const when = !next
    ? c.finished
    : `${plan.paused ? c.paused : due ? c.scheduledFor : c.nextDue} · ${formatRecurringDate(next)}`;
  // One of them waits for its answer: the plan itself can't be changed until then,
  // and nothing at all while it is being recorded.
  const reason = plan.posting ? editText("planPosting") : due ? editText("planDue") : null;
  const about = planAbout(plan);
  const edit = plan.posting || due ? null : recordBarButton({ action: "edit" }, onEdit, { about });
  const remove = plan.posting
    ? null
    : recordBarButton({ action: "delete" }, onDelete, { about, busy: deleting });
  const actions = [
    ...(edit ? [{ name: "edit", label: edit.label }] : []),
    ...(remove ? [{ name: "delete", label: remove.label }] : []),
  ];
  const pausable = open && (plan.paused || (!!next && !plan.posting));

  return (
    <View
      style={[s.card, deleted && { minHeight: height.current }]}
      onLayout={({ nativeEvent }) => {
        if (!deleted) height.current = nativeEvent.layout.height;
        onLayout(nativeEvent.layout);
      }}
    >
      <Pressable
        testID="plan-head"
        accessibilityRole="button"
        accessibilityState={{ expanded: open, disabled: deleted }}
        accessibilityHint={deleted || open ? undefined : editText("a11yOpen")}
        accessibilityActions={deleted ? [] : actions}
        onAccessibilityAction={({ nativeEvent }) => {
          if (nativeEvent.actionName === "edit") edit?.onPress();
          else if (nativeEvent.actionName === "delete") remove?.onPress();
        }}
        disabled={deleted}
        onPress={onOpen}
        style={({ pressed }) => [s.head, pressed && s.pressed]}
      >
        <View style={[s.titleRow, rowDir(rtl)]}>
          <Text style={[s.title, s.grow, dir, struck]}>
            {bidiIsolate(plan.name || planDirection(plan.template))}
          </Text>
          <Ionicons
            name={open ? "chevron-up" : "chevron-down"}
            size={iconSize.trailing}
            color={deleted ? "transparent" : colors.textSubtle}
          />
        </View>
        <View style={[s.amountRow, rowDir(rtl)]}>
          <Text style={[s.amount, dir, struck]}>
            {amountText(plan.schedule.amountMinor, plan.currency)}
          </Text>
          <Text style={[s.hint, dir]}>
            {[plan.name && planDirection(plan.template), planFrequency(plan)]
              .filter(Boolean)
              .join(" · ")}
          </Text>
        </View>
        {!deleted && <Text style={[s.hint, dir]}>{when}</Text>}
        {!deleted && accrual && (
          <Text style={[s.hint, dir]}>
            {c.accrued} · {amountText(accrual.accruedMinor, plan.currency)}
          </Text>
        )}
      </Pressable>
      {!deleted && (due || pausable) && (
        <View style={[s.actions, rowDir(rtl)]}>
          {due && <Button label={c.review} size="pill" hitSlop={PILL_SLOP} onPress={onReview} />}
          {pausable && (
            <Button
              label={plan.paused ? c.resume : c.pause}
              variant="secondary"
              size="pill"
              hitSlop={PILL_SLOP}
              onPress={onToggle}
            />
          )}
        </View>
      )}
      {open && !deleted && reason && (
        <View style={[s.reason, rowDir(rtl)]}>
          <Ionicons
            name="information-circle-outline"
            size={iconSize.trailing}
            color={colors.textSubtle}
          />
          <Text style={[s.hint, s.grow, dir]}>{reason}</Text>
        </View>
      )}
      {deleted && <View style={s.grow} />}
      {(open || deleted) && (
        <RecordActions
          key="bar"
          testID="plan-actions"
          start={deleted ? null : edit}
          end={deleted ? deletedWord() : remove}
          isScrolling={isScrolling}
        />
      )}
    </View>
  );
}

// Two pills side by side must not share the gap between them.
const PILL_SLOP = { top: 6, bottom: 6 };

const s = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  body: { padding: space.lg, gap: space.md },
  sheet: { backgroundColor: colors.bgDefault },
  card: {
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.md,
    backgroundColor: colors.bgDefault,
    overflow: "hidden",
  },
  reviewCard: { paddingHorizontal: 14, paddingVertical: space.md, gap: space.xs },
  head: { paddingHorizontal: 14, paddingVertical: space.md, gap: space.xs },
  pressed: { backgroundColor: colors.bgMuted },
  titleRow: { alignItems: "center", gap: space.sm },
  grow: { flex: 1, minWidth: 0 },
  text: { ...typography.body, color: colors.textDefault },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  error: { ...typography.bodySm, color: colors.danger },
  heading: { ...typography.title, color: colors.textEmphasis },
  title: { ...typography.labelBold, color: colors.textEmphasis },
  amount: { ...typography.numRow, color: colors.textEmphasis },
  struck: { color: colors.textMuted, textDecorationLine: "line-through" },
  amountRow: { flexWrap: "wrap", alignItems: "baseline", columnGap: space.sm },
  actions: { flexWrap: "wrap", gap: space.sm, paddingHorizontal: 14, paddingBottom: space.md },
  reason: {
    alignItems: "flex-start",
    gap: space.sm,
    paddingHorizontal: 14,
    paddingBottom: space.md,
  },
});
