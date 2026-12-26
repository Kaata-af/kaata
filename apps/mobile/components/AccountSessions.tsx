import type { Ionicons } from "@expo/vector-icons";
import * as Application from "expo-application";
import Constants from "expo-constants";
import { useFocusEffect } from "expo-router";
import { type ComponentProps, useCallback, useEffect, useRef, useState } from "react";
import { AppState, Platform, StyleSheet, Text } from "react-native";
import { accountFailureText } from "../lib/account-rules";
import {
  type AccountDevice,
  captureCurrentSession,
  EmailAuthError,
  fetchAccountDevices,
  SessionChangedError,
  type SessionSnapshot,
  signOutAccountDevices,
} from "../lib/auth";
import { colors } from "../lib/colors";
import { deviceModel } from "../lib/device-estimate";
import { deviceName } from "../lib/device-names";
import { bidiIsolate, ltrIsolate, textDir } from "../lib/direction";
import { formatRelative } from "../lib/format";
import { getLocale, t } from "../lib/i18n";
import { faDigits } from "../lib/jalali";
import { gutter, space, typography } from "../lib/tokens";
import { Button } from "./Button";
import { ConfirmDialog } from "./ConfirmDialog";
import { LoadingIndicator } from "./LoadingIndicator";
import { NavRow, SectionHeader, SettingRow } from "./SettingsScreen";
import { useToast } from "./Toast";

/**
 * Something the Security page reads about the account, again whenever it comes
 * back to the front. What was read last stays while that happens, and when it
 * fails. One account only: the page gives another one a new key.
 */
export function useAccountRead<T>(
  accountId: string,
  read: (session: SessionSnapshot) => Promise<T>,
) {
  const [value, setValue] = useState<T | null>(null);
  const [error, setError] = useState<"expired" | "failed" | null>(null);
  const [loading, setLoading] = useState(false);
  const generation = useRef(0);

  const load = useCallback(async () => {
    const request = ++generation.current;
    const current = () => request === generation.current;
    setLoading(true);
    try {
      const session = await captureCurrentSession();
      if (!current()) return;
      if (!session.jwt || session.accountId !== accountId) {
        throw new EmailAuthError("session_expired", 401);
      }
      const next = await read(session);
      if (!current()) return;
      setValue(next);
      setError(null);
    } catch (err) {
      if (current()) {
        const expired = err instanceof EmailAuthError && err.reason === "session_expired";
        setError(expired ? "expired" : "failed");
      }
    } finally {
      if (current()) setLoading(false);
    }
  }, [accountId, read]);

  useFocusEffect(
    useCallback(() => {
      void load();
      const subscription = AppState.addEventListener("change", (state) => {
        if (state === "active") void load();
      });
      return () => {
        generation.current++;
        subscription.remove();
      };
    }, [load]),
  );

  /** What it is after a change. Anything still being read is older than that. */
  function replace(next: T) {
    generation.current++;
    setValue(next);
    setError(null);
    setLoading(false);
  }

  return { value, error, loading, load, replace };
}

// What the server says about this phone once it has checked in. Expo Go's
// native version belongs to the host app.
function localDevice(): Pick<AccountDevice, "platform" | "model" | "appVersion"> {
  const appVersion =
    Constants.executionEnvironment === "storeClient"
      ? Constants.expoConfig?.version
      : (Application.nativeApplicationVersion ?? Constants.expoConfig?.version);
  return {
    platform: Platform.OS === "ios" ? "ios" : "android",
    model: deviceModel() ?? null,
    appVersion: appVersion ?? null,
  };
}

function describe(row: AccountDevice, isRTL: boolean) {
  const device = row.current && !row.model ? { ...row, ...localDevice() } : row;
  // A clock that runs a little behind the server's would show a date.
  const seen = formatRelative(Math.min(device.lastSeenAtMs, Date.now()));
  const details = [
    device.appVersion && `${t("security.sessions.app")} ${ltrIsolate(device.appVersion)}`,
    device.provider !== "unknown" && t(`provider.${device.provider}`),
    device.current
      ? t("security.sessions.activeNow")
      : t("account.devices.seen", { time: isRTL ? faDigits(seen) : seen }),
  ];
  return {
    icon: deviceIcon(device),
    name: bidiIsolate(deviceName(device, getLocale())),
    details: details.filter(Boolean).join(" · "),
  };
}

function deviceIcon({
  platform,
  system,
  model,
}: AccountDevice): ComponentProps<typeof Ionicons>["name"] {
  if (platform === "unknown") return "help-outline";
  if (system === "ipad" || model === "iPad") return "tablet-portrait-outline";
  if (platform !== "web" || system === "iphone" || system === "android") {
    return "phone-portrait-outline";
  }
  return system ? "laptop-outline" : "globe-outline";
}

/** Asking for the second code when signing in came with 3.2. */
function asksNoCode({ current, platform, appVersion }: AccountDevice): boolean {
  if (current || (platform !== "android" && platform !== "ios")) return false;
  const [major, minor] = (appVersion ?? "").split(".").map(Number);
  return !(major > 3 || (major === 3 && minor >= 2));
}

type Target = AccountDevice | "others";

/** Where the account is signed in now, and signing it out there. */
export function AccountSessions({
  accountId,
  changes,
  twoStep,
  disabled,
  isRTL,
}: {
  accountId: string;
  /** Counts the changes on the same page that can sign a device out. */
  changes: number;
  /** Two-step verification is on, which an older phone app can't sign in with. */
  twoStep: boolean;
  /** Something else on the page is being changed. */
  disabled: boolean;
  isRTL: boolean;
}) {
  const toast = useToast();
  const {
    value: devices,
    error: readError,
    loading,
    load,
    replace,
  } = useAccountRead(accountId, fetchAccountDevices);
  useEffect(() => {
    if (changes) void load();
  }, [changes, load]);

  // The question keeps its words while its dialog fades out.
  const [target, setTarget] = useState<Target | null>(null);
  const [asking, setAsking] = useState(false);
  // The row that is being signed out: its id, or "others".
  const [busy, setBusy] = useState<string | null>(null);
  const running = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const blocked = disabled || busy !== null;

  function ask(next: Target) {
    setTarget(next);
    setAsking(true);
  }

  async function signOut(from: Target) {
    setAsking(false);
    if (running.current) return;
    running.current = true;
    setError(null);
    setBusy(from === "others" ? from : from.id);
    try {
      const session = await captureCurrentSession();
      if (session.accountId !== accountId) throw new SessionChangedError();
      replace(
        await signOutAccountDevices(
          session,
          from === "others" ? { others: true } : { id: from.id! },
        ),
      );
      toast.push(
        from === "others"
          ? t("security.sessions.othersSignedOut")
          : t("security.sessions.signedOut", { name: describe(from, isRTL).name }),
        "success",
      );
    } catch (err) {
      if (err instanceof SessionChangedError) return;
      // It may have gone through all the same.
      void load();
      // The row became this very session, for example after a renewal.
      if (err instanceof EmailAuthError && err.reason === "current_session") return;
      setError(accountFailureText(err));
    } finally {
      running.current = false;
      setBusy(null);
    }
  }

  function question() {
    if (!target) return null;
    const others = target === "others";
    const body = others
      ? t("security.sessions.askOthersBody")
      : t(
          target.platform === "web" ? "security.sessions.askBrowser" : "security.sessions.askPhone",
        );
    const oldPhone = twoStep && (others ? (devices ?? []) : [target]).some(asksNoCode);
    return (
      <ConfirmDialog
        visible={asking}
        title={
          others
            ? t("security.sessions.askOthers")
            : t("security.sessions.ask", { name: describe(target, isRTL).name })
        }
        description={oldPhone ? `${body}\n\n${t("security.oldPhones")}` : body}
        confirmLabel={t(others ? "security.sessions.others" : "security.sessions.signOut")}
        stacked={others}
        destructive
        onConfirm={() => void signOut(target)}
        onCancel={() => setAsking(false)}
      />
    );
  }

  return (
    <>
      <SectionHeader label={t("security.sessions.title")} isRTL={isRTL} />
      <Text style={[styles.note, textDir(isRTL)]}>{t("security.sessions.help")}</Text>
      {devices?.map((device, index) => {
        const { icon, name, details } = describe(device, isRTL);
        // Sign-ins from before browsers were told apart share one row.
        const unnamed =
          device.platform === "web" && device.sessions > 1 && !device.browser && !device.system;
        return (
          <SettingRow
            key={device.id ?? index}
            icon={icon}
            label={name}
            value={details}
            hint={unnamed ? t("security.sessions.browsersHelp") : undefined}
            isRTL={isRTL}
            isLast={devices.length === 1}
          >
            {device.current ? (
              <Text style={styles.current}>{t("account.devices.current")}</Text>
            ) : device.id ? (
              <Button
                size="pill"
                variant="muted"
                label={t("security.sessions.signOut")}
                accessibilityLabel={`${t("security.sessions.signOut")}, ${name}`}
                loading={busy === device.id}
                disabled={blocked}
                onPress={() => ask(device)}
              />
            ) : null}
          </SettingRow>
        );
      })}
      {devices && devices.length > 1 ? (
        <NavRow
          icon="log-out-outline"
          label={t("security.sessions.others")}
          labelLines={2}
          trailing={
            busy === "others" ? (
              <LoadingIndicator color={colors.textSubtle} decorative />
            ) : undefined
          }
          onPress={() => ask("others")}
          disabled={blocked}
          isRTL={isRTL}
          isLast
        />
      ) : null}
      {error ? (
        <Text style={[styles.error, textDir(isRTL)]} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
      {readError ? (
        <NavRow
          icon="refresh-outline"
          label={t("common.retry")}
          hint={t("account.devices.failed")}
          hintLines={2}
          accessibilityHint={t("account.devices.failed")}
          onPress={() => void load()}
          disabled={loading}
          isRTL={isRTL}
          isLast
        />
      ) : devices ? null : (
        <LoadingIndicator
          style={styles.loading}
          accessibilityLabel={t("common.loading")}
          color={colors.textDefault}
        />
      )}
      {question()}
    </>
  );
}

const styles = StyleSheet.create({
  note: {
    ...typography.bodySm,
    color: colors.textSubtle,
    paddingHorizontal: gutter.settings,
    paddingBottom: space.sm,
  },
  current: { ...typography.hint, color: colors.textSubtle },
  error: {
    ...typography.bodySm,
    color: colors.danger,
    paddingHorizontal: gutter.settings,
    paddingVertical: space.sm,
  },
  loading: { marginVertical: space.xl },
});
