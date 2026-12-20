import { useEffect } from "react";
import { AppState } from "react-native";
import { onAccountIdentityChanged, onLimitedAccessChanged } from "../lib/db-tx";
import { onLedgerApplied } from "../lib/ledger-events";
import { onCustomerRemindersChanged } from "../lib/customer-reminders";
import { subscribeLocale } from "../lib/i18n";
import { onNotificationPreferencesChanged } from "../lib/notification-preferences";
import {
  invalidateRecurringNotificationWork,
  reconcileRecurringNotifications,
} from "../lib/recurring-notifications";
import { onRecurringChanged } from "../lib/recurring-store";
import {
  reconcileReminderNotifications,
  invalidateReminderNotificationWork,
} from "../lib/reminder-notifications";

/** Mounted after database boot; no permission prompt during launch/resume. */
export function ReminderCoordinator() {
  useEffect(() => {
    let ledgerTimer: ReturnType<typeof setTimeout> | undefined;
    let mounted = true;
    const recurring = () => {
      if (mounted) void reconcileRecurringNotifications().catch(() => undefined);
    };
    const refresh = () => {
      void reconcileReminderNotifications()
        .catch(() => undefined)
        .then(recurring);
    };
    const account = () => {
      clearTimeout(ledgerTimer);
      invalidateReminderNotificationWork();
      invalidateRecurringNotificationWork();
      refresh();
    };
    refresh();
    const identity = onAccountIdentityChanged(account);
    const access = onLimitedAccessChanged(account);
    const reminders = onCustomerRemindersChanged(refresh);
    const plans = onRecurringChanged(recurring);
    const preferences = onNotificationPreferencesChanged(recurring);
    // Scheduled alerts carry their text; a language switch rewrites them.
    const locale = subscribeLocale(refresh);
    // A restore/sync sweep emits many ledger notifications. Reconcile once
    // after the burst instead of repeatedly cancelling work mid-schedule.
    const ledger = onLedgerApplied(() => {
      clearTimeout(ledgerTimer);
      ledgerTimer = setTimeout(refresh, 150);
    });
    const app = AppState.addEventListener("change", (state) => {
      if (state === "active") refresh();
    });
    return () => {
      mounted = false;
      clearTimeout(ledgerTimer);
      invalidateReminderNotificationWork();
      invalidateRecurringNotificationWork();
      identity();
      access();
      reminders();
      plans();
      preferences();
      locale();
      ledger();
      app.remove();
    };
  }, []);
  return null;
}
