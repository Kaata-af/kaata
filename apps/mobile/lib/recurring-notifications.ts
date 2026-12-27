import { isRunningInExpoGo } from "expo";
import { router } from "expo-router";
import { Platform } from "react-native";
import { applyVaultCurrency } from "./currency";
import { getActiveVaultIdSyncMaybe, onAccountIdentityChanged, setActiveVaultId } from "./db-tx";
import { getLocale } from "./i18n";
import {
  notificationAllowed,
  notificationChannel,
  type NotificationPolicy,
} from "./notification-policy";
import {
  notificationOwnerScope,
  notificationPolicyForContact,
  notificationPreferencesRevision,
} from "./notification-preferences";
import { nextRecurringDate, isRecurringDate } from "./recurring-schedule";
import {
  listRecurringNotificationPlans,
  recurringDateInZone,
  type RecurringPlan,
} from "./recurring-store";
import { requestReminderNotifications } from "./reminder-notifications";
import { MAX_REMINDER_NOTIFICATION_REQUESTS } from "./reminder-schedule";

const PREFIX = "kaata-recurring:";
const CUSTOMER_PREFIX = "kaata-customer-reminder:";
const NATIVE_PENDING_LIMIT = 64;
const DAY_MS = 86_400_000;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const body = {
  en: "Check your recurring entries.",
  fa: "ثبت‌های تکراری خود را بررسی کنید.",
  ps: "خپل تکراري ثبتونه وګورئ.",
};

type Notice = {
  kind: "recurring_reminder";
  plan_id: string;
  due_date: string;
  notice_mode: "due" | "day-before";
  plan_revision?: number;
};

let generation = 0;
let tail: Promise<unknown> = Promise.resolve();
let latestTap = 0;

function native() {
  return !isRunningInExpoGo() && (Platform.OS === "android" || Platform.OS === "ios");
}

/** Call only after the user explicitly saves a plan with a reminder. */
export async function requestRecurringNotifications(): Promise<
  "granted" | "denied" | "unavailable"
> {
  if (!native()) return "unavailable";
  try {
    const result = await requestReminderNotifications();
    void reconcileRecurringNotifications().catch(() => undefined);
    return result;
  } catch {
    return "unavailable";
  }
}

function shiftedDay(day: string, offset: number): string {
  return new Date(Date.parse(day + "T00:00:00Z") + offset * DAY_MS).toISOString().slice(0, 10);
}

/** Interpret 9 a.m. in the plan's business timezone, including DST. Return
 * no trigger if that civil time does not exist in the chosen zone. */
export function recurringNotificationTime(date: string, timezone: string): number | null {
  if (!isRecurringDate(date)) return null;
  const wall = Date.parse(date + "T09:00:00Z");
  const formatter = new Intl.DateTimeFormat("en-GB", {
    calendar: "gregory",
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  let instant = wall;
  for (let attempt = 0; attempt < 3; attempt++) {
    const parts = Object.fromEntries(
      formatter.formatToParts(instant).map((p) => [p.type, p.value]),
    );
    const actual = Date.parse(
      `${parts.year.padStart(4, "0")}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`,
    );
    if (actual === wall) return instant;
    instant += wall - actual;
  }
  return null;
}

function noticeData(value: unknown): Notice | null {
  if (!value || typeof value !== "object") return null;
  const data = value as Partial<Notice>;
  return data.kind === "recurring_reminder" &&
    typeof data.plan_id === "string" &&
    UUID.test(data.plan_id) &&
    isRecurringDate(data.due_date) &&
    (data.plan_revision === undefined ||
      (Number.isSafeInteger(data.plan_revision) && data.plan_revision > 0)) &&
    (data.notice_mode === "due" || data.notice_mode === "day-before")
    ? (data as Notice)
    : null;
}

function relevant(plan: RecurringPlan | undefined, data: Notice): plan is RecurringPlan {
  return !!(
    plan?.dueDate &&
    !plan.paused &&
    plan.notification === data.notice_mode &&
    plan.notificationRevision === data.plan_revision &&
    data.due_date >= plan.dueDate &&
    !(plan.posting && data.due_date === plan.dueDate) &&
    nextRecurringDate(plan.schedule, data.due_date) === data.due_date
  );
}

function desiredNotices(
  plans: RecurringPlan[],
  policy: NotificationPolicy,
  slots: number,
  now: number,
) {
  if (slots < 1 || !policy.enabled || !policy.reminders) return [];
  return plans
    .flatMap((plan) => {
      if (!plan.dueDate || plan.notification === "off") return [];
      const mode = plan.notification;
      const first = recurringDateInZone(plan.timezone, new Date(now));
      // Look a bounded number of occurrences ahead. An annual reminder can
      // still be armed now even if the next occurrence is many months away.
      const results: { id: string; data: Notice; at: number }[] = [];
      let due = nextRecurringDate(plan.schedule, first > plan.dueDate ? first : plan.dueDate);
      for (let checked = 0; due && checked < slots + 2; checked++) {
        const at = recurringNotificationTime(
          shiftedDay(due, mode === "day-before" ? -1 : 0),
          plan.timezone,
        );
        const data: Notice = {
          kind: "recurring_reminder",
          plan_id: plan.id,
          due_date: due,
          notice_mode: mode,
          ...(plan.notificationRevision !== undefined && { plan_revision: plan.notificationRevision }),
        };
        if (
          at !== null &&
          at > now &&
          relevant(plan, data) &&
          notificationAllowed(policy, "customer_reminder", new Date(at))
        ) {
          results.push({ id: `${PREFIX}${plan.id}:${due}`, at, data });
        }
        due = nextRecurringDate(plan.schedule, shiftedDay(due, 1));
      }
      return results;
    })
    .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id))
    .slice(0, slots);
}

function planMap(plans: RecurringPlan[]) {
  return new Map(plans.map((plan) => [plan.id, plan]));
}

export function invalidateRecurringNotificationWork(): void {
  generation++;
}

export function reconcileRecurringNotifications(): Promise<void> {
  const request = ++generation;
  const owner = notificationOwnerScope();
  const current = () => request === generation && owner === notificationOwnerScope();
  const run = async () => {
    if (!native() || !current()) return;
    const n = await import("expo-notifications");
    const permission = await n.getPermissionsAsync();
    const permitted =
      permission.granted || permission.ios?.status === n.IosAuthorizationStatus.PROVISIONAL;
    const policy = await notificationPolicyForContact();
    const plans =
      permitted && policy.enabled && policy.reminders ? await listRecurringNotificationPlans() : [];
    const existing = await n.getAllScheduledNotificationsAsync();
    const presented = await n.getPresentedNotificationsAsync();
    if (!current()) return;

    // Personal customer reminders can occupy up to 56 slots even if they
    // haven't reconciled yet. Recurrence uses only the remaining capacity.
    const other = existing.filter(
      (item) => !item.identifier.startsWith(PREFIX) && !item.identifier.startsWith(CUSTOMER_PREFIX),
    ).length;
    const slots = Math.max(0, NATIVE_PENDING_LIMIT - MAX_REMINDER_NOTIFICATION_REQUESTS - other);
    const wanted = desiredNotices(plans, policy, slots, Date.now());
    const wantedIds = new Set(wanted.map((item) => item.id));
    const active = planMap(plans);
    const existingById = new Map(existing.map((item) => [item.identifier, item]));
    for (const notice of presented) {
      if (!current()) return;
      if (!notice.request.identifier.startsWith(PREFIX)) continue;
      const data = noticeData(notice.request.content.data);
      if (!data || !relevant(active.get(data.plan_id), data))
        await n.dismissNotificationAsync(notice.request.identifier);
    }
    for (const item of existing) {
      if (!current()) return;
      if (item.identifier.startsWith(PREFIX) && !wantedIds.has(item.identifier))
        await n.cancelScheduledNotificationAsync(item.identifier);
    }

    const locale = getLocale();
    const channelId = notificationChannel(policy, true);
    for (const { id, data, at } of wanted) {
      if (!current()) return;
      const fingerprint = `${at}:${locale}:${channelId}:${data.notice_mode}${
        data.plan_revision === undefined ? "" : `:${data.plan_revision}`
      }`;
      const old = existingById.get(id);
      if (old?.content.data?.fingerprint === fingerprint) continue;
      if (old) await n.cancelScheduledNotificationAsync(id);
      if (!current()) return;
      await n.scheduleNotificationAsync({
        identifier: id,
        content: {
          title: "Kaata",
          body: body[locale],
          data: { ...data, fingerprint },
          sound: policy.sound ? "default" : undefined,
          vibrate: policy.vibration ? [0, 250, 250, 250] : [],
        },
        trigger: { type: n.SchedulableTriggerInputTypes.DATE, date: at, channelId },
      });
      if (!current()) {
        await n.cancelScheduledNotificationAsync(id);
        return;
      }
    }
  };
  const work = tail.then(run, run);
  tail = work.catch(() => undefined);
  return work;
}

async function resolveNotice(data: unknown): Promise<RecurringPlan | null> {
  const notice = noticeData(data);
  if (!notice) return null;
  const plan = (await listRecurringNotificationPlans()).find((item) => item.id === notice.plan_id);
  return relevant(plan, notice) ? plan : null;
}

export async function recurringNotificationPresentation(data: unknown) {
  const owner = notificationOwnerScope();
  const revision = notificationPreferencesRevision();
  const [policy, plan] = await Promise.all([notificationPolicyForContact(), resolveNotice(data)]);
  const show =
    !!plan &&
    owner === notificationOwnerScope() &&
    revision === notificationPreferencesRevision() &&
    notificationAllowed(policy, "customer_reminder");
  return {
    shouldShowBanner: show,
    shouldShowList: show,
    shouldPlaySound: show && policy.sound,
    shouldSetBadge: false,
  };
}

/** Resolve the opaque local ID under current access before opening its Kaata. */
export async function openRecurringNotification(
  data: unknown,
  canOpen: () => boolean,
): Promise<void> {
  if (!canOpen()) return;
  const owner = notificationOwnerScope();
  const tap = ++latestTap;
  let switchedAccount = false;
  const stop = onAccountIdentityChanged(() => {
    switchedAccount = true;
  });
  const current = () =>
    canOpen() && !switchedAccount && owner === notificationOwnerScope() && tap === latestTap;
  try {
    const plan = await resolveNotice(data);
    if (!plan || !current()) return;
    if (plan.vaultId !== getActiveVaultIdSyncMaybe()) {
      await setActiveVaultId(plan.vaultId);
      if (!current()) return;
      await applyVaultCurrency(plan.vaultId);
    }
    const fresh = await resolveNotice(data);
    if (current() && fresh?.vaultId === getActiveVaultIdSyncMaybe()) router.push("/recurring");
  } finally {
    stop();
  }
}
