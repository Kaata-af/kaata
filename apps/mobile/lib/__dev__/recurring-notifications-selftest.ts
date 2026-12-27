import assert from "node:assert/strict";
import * as policyModule from "../notification-policy";
import * as scheduleModule from "../recurring-schedule";
import { MAX_REMINDER_NOTIFICATION_REQUESTS } from "../reminder-schedule";
import type { RecurringPlan } from "../recurring-store";
import { compileUI } from "./ui-fixture";

async function main() {
  const today = "2026-12-20";
  const now = Date.parse(today + "T02:00:00Z");
  class Clock extends Date {
    static now() {
      return now;
    }
  }
  const plan: RecurringPlan = {
    id: "11111111-1111-4111-8111-111111111111",
    vaultId: "private-kaata",
    timezone: "Asia/Kabul",
    template: {
      kind: "transaction",
      direction: "expense",
      category: "Private category",
      currency: "AFN",
      note: "Private note",
    },
    schedule: {
      mode: "repeat",
      amountMinor: 300_000,
      startDate: today,
      pattern: { frequency: "daily" },
    },
    notification: "due",
    paused: false,
    dueDate: today,
    kind: "transaction",
    currency: "AFN",
    name: "Private name",
    today,
    posting: false,
  };
  let policy = policyModule.defaultNotificationPolicy();
  let plans = [plan];
  let active = "current-kaata";
  let prompts = 0;
  let granted = false;
  const routes: string[] = [];
  const scheduled = new Map<string, import("expo-notifications").NotificationRequestInput>();
  for (let index = 0; index < 7; index++)
    scheduled.set(`other-${index}`, { content: {}, trigger: null });
  const service = compileUI(
    "../recurring-notifications",
    {
      expo: { isRunningInExpoGo: () => false },
      "expo-router": { router: { push: (route: string) => routes.push(route) } },
      "react-native": { Platform: { OS: "ios" } },
      "./currency": { applyVaultCurrency: async () => {} },
      "./db-tx": {
        getActiveVaultIdSyncMaybe: () => active,
        setActiveVaultId: async (id: string) => {
          active = id;
        },
        onAccountIdentityChanged: () => () => {},
      },
      "./i18n": { getLocale: () => "en" },
      "./notification-policy": policyModule,
      "./notification-preferences": {
        notificationOwnerScope: () => "private-owner",
        notificationPreferencesRevision: () => 0,
        notificationPolicyForContact: async () => policy,
      },
      "./recurring-schedule": scheduleModule,
      "./recurring-store": {
        listRecurringNotificationPlans: async () => plans,
        recurringDateInZone: () => today,
      },
      "./reminder-notifications": {
        requestReminderNotifications: async () => {
          prompts++;
          granted = true;
          return "granted";
        },
      },
      "./reminder-schedule": { MAX_REMINDER_NOTIFICATION_REQUESTS },
      "expo-notifications": {
        IosAuthorizationStatus: { PROVISIONAL: 3 },
        SchedulableTriggerInputTypes: { DATE: "date" },
        getPermissionsAsync: async () => ({ granted }),
        getAllScheduledNotificationsAsync: async () =>
          [...scheduled].map(([identifier, value]) => ({ ...value, identifier })),
        getPresentedNotificationsAsync: async () => [],
        cancelScheduledNotificationAsync: async (id: string) => {
          scheduled.delete(id);
        },
        scheduleNotificationAsync: async (
          input: import("expo-notifications").NotificationRequestInput,
        ) => {
          scheduled.set(input.identifier!, input);
        },
      },
    },
    { Date: Clock },
  );

  await service.reconcileRecurringNotifications();
  assert.equal(prompts, 0, "boot reconciliation is silent");
  assert.equal(scheduled.size, 7);
  assert.equal(await service.requestRecurringNotifications(), "granted");
  await service.reconcileRecurringNotifications();
  assert.equal(prompts, 1);
  const first = scheduled.get(`kaata-recurring:${plan.id}:${today}`)!;
  assert.ok(first);
  assert.equal(scheduled.size, 8, "other pending requests keep their reserved slots");
  assert.equal(first.content.body, "Check your recurring entries.");
  assert.deepEqual(Object.keys(first.content.data!).sort(), [
    "due_date",
    "fingerprint",
    "kind",
    "notice_mode",
    "plan_id",
  ]);
  assert.deepEqual(first.trigger, {
    type: "date",
    date: Date.parse(today + "T04:30:00Z"),
    channelId: "customer-reminders-s1-v1",
  });
  assert.equal(
    service.recurringNotificationTime("2026-03-07", "America/New_York"),
    Date.parse("2026-03-07T14:00:00Z"),
  );
  assert.equal(
    service.recurringNotificationTime("2026-03-08", "America/New_York"),
    Date.parse("2026-03-08T13:00:00Z"),
  );
  await service.openRecurringNotification(first.content.data, () => true);
  assert.deepEqual(routes, ["/recurring"]);
  assert.equal(active, plan.vaultId);

  plans = [{ ...plan, notificationRevision: 2 }];
  await service.reconcileRecurringNotifications();
  const renewed = scheduled.get(`kaata-recurring:${plan.id}:${today}`)!;
  assert.equal(renewed.content.data?.plan_revision, 2);
  assert.notEqual(renewed.content.data?.fingerprint, first.content.data?.fingerprint);
  await service.openRecurringNotification(first.content.data, () => true);
  assert.deepEqual(routes, ["/recurring"], "an edit invalidates its previous notification");

  plans = [{ ...plan, dueDate: "2026-12-21", notification: "day-before" }];
  await service.openRecurringNotification(first.content.data, () => true);
  assert.deepEqual(routes, ["/recurring"], "an old occurrence can't open another entry");
  await service.reconcileRecurringNotifications();
  assert.ok(!scheduled.has(`kaata-recurring:${plan.id}:${today}`));
  assert.deepEqual(scheduled.get(`kaata-recurring:${plan.id}:2026-12-21`)?.trigger, first.trigger);

  plans = [];
  await service.reconcileRecurringNotifications();
  assert.equal(scheduled.size, 7, "lost access cancels only recurrence notices");
  plans = [plan];
  policy = { ...policy, reminders: false };
  await service.reconcileRecurringNotifications();
  assert.equal(scheduled.size, 7);
  console.log(
    "PASS private recurring reminders, date rules, notification budget, and stale access",
  );
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
