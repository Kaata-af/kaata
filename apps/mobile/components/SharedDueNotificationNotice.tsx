import { isRunningInExpoGo } from "expo";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useRef, useState } from "react";
import { AppState, Linking, StyleSheet, Text, View } from "react-native";
import { colors } from "../lib/colors";
import { textDir, useIsRTL } from "../lib/direction";
import { t } from "../lib/i18n";
import { useLastAnswer } from "../lib/last-answer";
import { notificationChannel } from "../lib/notification-policy";
import {
  notificationOwnerScope,
  onNotificationPreferencesChanged,
  readNotificationSettings,
} from "../lib/notification-preferences";
import {
  notificationPermissionDetails,
  requestReminderNotifications,
} from "../lib/reminder-notifications";
import type { SharedDueState } from "../lib/tabs/api";
import { sharedDueRequest } from "../lib/tabs/due-reminder";
import { ensureTabNotificationPermission } from "../lib/tabs/notify";
import type { TabLink } from "../lib/tabs/types";
import { radius, typography } from "../lib/tokens";
import { Button } from "./Button";

type Setup = "app" | "contact" | "allow" | "phone" | "unavailable" | "ready";

/** Either participant can set up phone alerts when they open the shared tally. */
export function SharedDueSetupNudge({ link, personId }: { link: TabLink; personId: string }) {
  // What the server said the last time stays until it says something else, so the
  // card doesn't leave and come back on every visit.
  const [due, setDue] = useLastAnswer<SharedDueState | null>("due", link.tab_id, null);
  const refresh = useRef<(() => void) | null>(null);
  const latestLink = useRef(link);
  latestLink.current = link;
  useFocusEffect(
    useCallback(() => {
      let active = true;
      let generation = 0;
      const load = () => {
        const request = ++generation;
        const current = () => active && request === generation;
        void sharedDueRequest(latestLink.current, current)
          .then((result) => {
            if (current()) setDue(result);
          })
          .catch(() => {});
      };
      refresh.current = load;
      load();
      return () => {
        active = false;
        refresh.current = null;
      };
    }, [setDue]),
  );
  if (!due?.reminder || due.reminder.due_at_ms <= Date.now()) return null;
  return (
    <SharedDueNotificationNotice
      inline
      vaultId={link.vault_id}
      personId={personId}
      yourPushReady={due.your_push_ready}
      onRefresh={() => refresh.current?.()}
    />
  );
}

export function SharedDueNotificationNotice({
  vaultId,
  personId,
  yourPushReady,
  otherPushReady,
  onRefresh,
  inline = false,
  busy = false,
}: {
  vaultId: string;
  personId: string;
  yourPushReady?: boolean;
  otherPushReady?: boolean;
  onRefresh: () => void;
  inline?: boolean;
  busy?: boolean;
}) {
  const rtl = useIsRTL();
  const router = useRouter();
  const [setup, setSetup] = useLastAnswer<Setup | null>("due-setup", `${vaultId}|${personId}`, null);
  const [starting, setStarting] = useState(false);
  const [failed, setFailed] = useState(false);
  const check = useRef<(() => Promise<Setup | null>) | null>(null);
  const enabling = useRef(false);
  const openingPhoneSettings = useRef(false);
  const refreshReadiness = useRef(onRefresh);
  refreshReadiness.current = onRefresh;
  useFocusEffect(
    useCallback(() => {
      const owner = notificationOwnerScope();
      let generation = 0;
      let active = true;
      const refresh = async (): Promise<Setup | null> => {
        const request = ++generation;
        const current = () =>
          active && request === generation && owner === notificationOwnerScope();
        try {
          const settings = await readNotificationSettings({ vaultId, personId });
          if (!current()) return null;
          let next: Setup;
          if (
            !settings.global.enabled ||
            (!settings.global.reminders && settings.overrides?.reminders == null)
          )
            next = "app";
          else if (!settings.effective.enabled || !settings.effective.reminders) next = "contact";
          else if (isRunningInExpoGo()) next = "unavailable";
          else {
            const permission = await notificationPermissionDetails(
              notificationChannel(settings.effective),
            );
            if (permission === "granted") next = "ready";
            else if (permission === "notAsked") next = "allow";
            else if (permission === "denied") next = "phone";
            else next = "unavailable";
          }
          if (!current()) return null;
          setSetup(next);
          return next;
        } catch {
          if (current()) setSetup(null);
          return null;
        }
      };
      check.current = refresh;
      setStarting(false);
      setFailed(false);
      void refresh();
      const app = AppState.addEventListener("change", (state) => {
        if (state !== "active") return;
        const returningFromSettings = openingPhoneSettings.current;
        openingPhoneSettings.current = false;
        void refresh()
          .then(async (status) => {
            if (!returningFromSettings || status !== "ready" || check.current !== refresh) return;
            await ensureTabNotificationPermission();
            if (check.current === refresh) refreshReadiness.current();
          })
          .catch(() => {});
      });
      const unsubscribe = onNotificationPreferencesChanged(() => void refresh());
      return () => {
        active = false;
        check.current = null;
        enabling.current = false;
        openingPhoneSettings.current = false;
        app.remove();
        unsubscribe();
      };
    }, [personId, vaultId, setSetup]),
  );

  async function enable() {
    const refresh = check.current;
    if (!refresh || enabling.current || busy) return;
    enabling.current = true;
    setStarting(true);
    setFailed(false);
    try {
      const granted = setup === "ready" || (await requestReminderNotifications()) === "granted";
      if (refresh !== check.current) return;
      if (granted) await ensureTabNotificationPermission();
      if (refresh === check.current) {
        void refresh();
        if (granted) onRefresh();
      }
    } catch {
      if (refresh === check.current) setFailed(true);
    } finally {
      if (refresh === check.current) {
        enabling.current = false;
        setStarting(false);
      }
    }
  }

  const needsRegistration = setup === "ready" && yourPushReady === false;
  const yourHint =
    failed || needsRegistration
      ? "sharedDue.notificationsPending"
      : setup === "unavailable"
        ? "notificationSettings.permission.unavailable"
        : setup && setup !== "ready"
          ? "sharedDue.notificationsOff"
          : null;
  if (!yourHint && otherPushReady !== false) return null;
  return (
    <View style={[styles.card, inline && styles.inline]}>
      {inline ? (
        <Text style={[styles.title, textDir(rtl)]}>{t("sharedDue.notificationsTitle")}</Text>
      ) : null}
      {yourHint ? <Text style={[styles.body, textDir(rtl)]}>{t(yourHint)}</Text> : null}
      {otherPushReady === false ? (
        <Text style={[styles.body, textDir(rtl)]}>{t("sharedDue.otherNotificationsOff")}</Text>
      ) : null}
      {setup === "app" || setup === "contact" ? (
        <Button
          variant="secondary"
          label={t("notificationSettings.title")}
          disabled={busy}
          onPress={() => {
            if (!check.current) return;
            if (setup === "contact")
              router.push({ pathname: "/notification-settings", params: { personId, vaultId } });
            else router.push("/notification-settings");
          }}
        />
      ) : setup === "phone" ? (
        <Button
          variant="secondary"
          label={t("notificationSettings.permission.settings")}
          disabled={busy}
          onPress={() => {
            if (!check.current) return;
            openingPhoneSettings.current = true;
            void Linking.openSettings().catch(() => {
              openingPhoneSettings.current = false;
            });
          }}
        />
      ) : setup === "allow" || needsRegistration ? (
        <Button
          variant="secondary"
          label={t(setup === "allow" ? "notificationSettings.permission.request" : "inbox.retry")}
          disabled={starting || busy}
          onPress={() => void enable()}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    gap: 8,
    padding: 14,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    backgroundColor: colors.bgMuted,
  },
  inline: { marginTop: 12 },
  title: { ...typography.labelBold, color: colors.textEmphasis },
  body: { ...typography.bodySm, color: colors.textDefault },
});
