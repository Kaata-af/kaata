import { Ionicons } from "@expo/vector-icons";
import * as Application from "expo-application";
import Constants from "expo-constants";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import {
  AppState,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { NavRow, ScreenHeader, SectionGap, SectionHeader } from "../components/SettingsScreen";
import {
  type AccountDevice,
  captureCurrentSession,
  EmailAuthError,
  fetchAccountDevices,
} from "../lib/auth";
import { colors } from "../lib/colors";
import { usePrimary } from "../lib/primary-theme";
import { getSessionAccountIdSync, onAccountIdentityChanged } from "../lib/db-tx";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { formatRelative, formatTimestamp } from "../lib/format";
import { t } from "../lib/i18n";
import { faDigits } from "../lib/jalali";
import { gutter, icon, space, TOUCH_MIN, typography } from "../lib/tokens";

type DeviceList = {
  accountId: string;
  devices: AccountDevice[];
  error?: "expired" | "failed";
};

// Read the model locally only. The server may not have seen a check-in yet,
// and Expo Go's native version belongs to the host app.
function localDevice() {
  const appVersion =
    Constants.executionEnvironment === "storeClient"
      ? Constants.expoConfig?.version
      : (Application.nativeApplicationVersion ?? Constants.expoConfig?.version);
  const app = appVersion ? "Kaata " + appVersion : "Kaata";
  if (Platform.OS === "ios") {
    const os = Platform.isPad ? "iPadOS" : "iOS";
    return {
      name: Platform.isPad ? "iPad" : "iPhone",
      info: [os, Platform.Version].filter(Boolean).join(" ") + " · " + app,
    };
  }
  if (Platform.OS === "android") {
    return {
      name: Platform.constants.Model || "Android",
      info: ["Android", Platform.constants.Release].filter(Boolean).join(" ") + " · " + app,
    };
  }
  return { name: t("account.devices.web"), info: app };
}

function otherDevice(device: AccountDevice, rtl: boolean) {
  const name = {
    android: "Android",
    ios: "iOS",
    web: t("account.devices.web"),
    unknown: t("account.devices.unknown"),
  }[device.platform];
  const time = formatRelative(device.lastSeenAtMs);
  return {
    name,
    info: t("account.devices.seen", { time: rtl ? faDigits(time) : time }),
  };
}

function DeviceRow({
  device,
  rtl,
  expanded,
  onPress,
}: {
  device?: AccountDevice;
  rtl: boolean;
  expanded: boolean;
  onPress: () => void;
}) {
  const primary = usePrimary();
  const current = !device || device.current;
  const { name, info } = current ? localDevice() : otherDevice(device, rtl);
  const glyph =
    current && Platform.OS === "ios" && Platform.isPad
      ? "tablet-portrait-outline"
      : device?.platform === "web"
        ? "laptop-outline"
        : !current && device.platform === "unknown"
          ? "help-outline"
          : "phone-portrait-outline";
  const details = [];
  if (device && expanded) {
    const method = {
      google: "Google",
      apple: "Apple",
      email: t("account.signin.email"),
      unknown: null,
    }[device.provider];
    if (method) details.push([t("account.devices.method"), method]);
    if (!current && device.appVersion)
      details.push([t("account.devices.version"), ltrIsolate(device.appVersion)]);
    details.push([t("account.devices.signedIn"), formatTimestamp(device.lastSignInAtMs)]);
    if (!current)
      details.push([t("account.devices.lastSeen"), formatTimestamp(device.lastSeenAtMs)]);
  }

  return (
    <View>
      <Pressable
        disabled={!device}
        accessibilityRole={device ? "button" : "text"}
        accessibilityLabel={[name, info].join(", ")}
        accessibilityState={device ? { expanded } : undefined}
        onPress={onPress}
        style={({ pressed }) => [styles.row, rowDir(rtl), pressed && styles.pressed]}
      >
        <View style={[styles.badge, current && primary.fill]}>
          <Ionicons
            name={glyph}
            size={icon.row}
            color={current ? colors.textInverted : colors.textDefault}
            accessible={false}
          />
        </View>
        <View style={styles.copy}>
          <Text style={[styles.name, textDir(rtl)]}>{name}</Text>
          <Text style={[styles.secondary, textDir(rtl)]}>{current ? ltrIsolate(info) : info}</Text>
        </View>
        {device ? (
          <Ionicons
            name={expanded ? "chevron-up" : "chevron-down"}
            size={icon.trailing}
            color={colors.textSubtle}
            accessible={false}
          />
        ) : null}
      </Pressable>
      {details.length ? (
        <View style={styles.details}>
          {details.map(([label, value]) => (
            <View key={label} style={[styles.detail, rowDir(rtl)]}>
              <Text style={[styles.secondary, textDir(rtl)]}>{label}</Text>
              <Text style={[styles.value, textDir(rtl)]}>{value}</Text>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}

export default function AccountDevicesScreen() {
  const router = useRouter();
  const rtl = useIsRTL();
  const accountId = useSyncExternalStore(
    onAccountIdentityChanged,
    getSessionAccountIdSync,
    getSessionAccountIdSync,
  );
  const [result, setResult] = useState<DeviceList | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [expanded, setExpanded] = useState<AccountDevice | null>(null);
  const generation = useRef(0);

  const load = useCallback(async () => {
    const request = ++generation.current;
    if (!accountId) {
      setResult(null);
      setExpanded(null);
      setRefreshing(false);
      return;
    }
    const current = () => request === generation.current && getSessionAccountIdSync() === accountId;
    setRefreshing(true);
    try {
      const session = await captureCurrentSession();
      if (!current()) return;
      if (!session.jwt || session.accountId !== accountId) {
        throw new EmailAuthError("session_expired", 401);
      }
      const devices = await fetchAccountDevices(session);
      if (current()) setResult({ accountId, devices });
    } catch (error) {
      if (current()) {
        const expired = error instanceof EmailAuthError && error.reason === "session_expired";
        setResult({ accountId, devices: [], error: expired ? "expired" : "failed" });
      }
    } finally {
      if (current()) {
        setExpanded(null);
        setRefreshing(false);
      }
    }
  }, [accountId]);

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

  // Never render the previous account while its replacement is loading.
  const list = result?.accountId === accountId ? result : null;
  const needsSignIn = !accountId || list?.error === "expired";
  const [thisDevice, ...others] = list?.devices ?? [];
  function row(device?: AccountDevice) {
    return (
      <DeviceRow
        device={device}
        rtl={rtl}
        expanded={expanded === device}
        onPress={() => setExpanded(expanded === device ? null : (device ?? null))}
      />
    );
  }
  return (
    <SafeAreaView style={styles.screen}>
      <ScreenHeader
        title={t("account.devices.title")}
        onBack={() => router.back()}
        isRTL={rtl}
        trailing={
          list && !list.error ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t("diagnostics.refresh")}
              accessibilityState={{ disabled: refreshing, busy: refreshing }}
              disabled={refreshing}
              onPress={load}
              style={({ pressed }) => [styles.refresh, pressed && styles.pressed]}
            >
              <Ionicons name="refresh-outline" size={icon.row} color={colors.textDefault} />
            </Pressable>
          ) : null
        }
      />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          !needsSignIn ? (
            <RefreshControl refreshing={refreshing && !!list} onRefresh={load} />
          ) : undefined
        }
      >
        <SectionHeader label={t("account.devices.current")} isRTL={rtl} />
        {row(thisDevice)}
        <SectionGap />
        <SectionHeader
          label={t("account.devices.others")}
          isRTL={rtl}
          trailing={
            others.length ? (rtl ? faDigits(others.length) : String(others.length)) : undefined
          }
        />
        {needsSignIn ? (
          <NavRow
            icon="log-in-outline"
            label={t("menu.account.signIn.choose")}
            hint={t(accountId ? "auth.error.sessionExpired" : "common.signInToContinue")}
            hintLines={3}
            onPress={() => router.replace("/sign-in")}
            isRTL={rtl}
            isLast
          />
        ) : !list ? (
          <LoadingIndicator
            style={styles.loading}
            accessibilityLabel={t("common.loading")}
            color={colors.textDefault}
          />
        ) : list.error ? (
          <NavRow
            icon="refresh-outline"
            label={t("common.retry")}
            hint={t("account.devices.failed")}
            hintLines={2}
            accessibilityHint={t("account.devices.failed")}
            onPress={load}
            disabled={refreshing}
            isRTL={rtl}
            isLast
          />
        ) : others.length ? (
          <>
            {others.map((device, index) => (
              <View key={index} style={styles.divider}>
                {row(device)}
              </View>
            ))}
            <Text style={[styles.note, textDir(rtl)]}>{t("account.devices.note")}</Text>
          </>
        ) : (
          <Text style={[styles.note, textDir(rtl)]}>{t("account.devices.empty")}</Text>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bgDefault },
  content: { paddingBottom: space.xxl },
  refresh: { width: TOUCH_MIN, height: TOUCH_MIN, alignItems: "center", justifyContent: "center" },
  pressed: { backgroundColor: colors.bgMuted },
  loading: { marginVertical: space.xl },
  row: {
    alignItems: "center",
    gap: space.md,
    paddingVertical: space.md,
    paddingHorizontal: gutter.settings,
  },
  badge: {
    width: TOUCH_MIN,
    height: TOUCH_MIN,
    borderRadius: TOUCH_MIN / 2,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.bgSubtle,
  },
  copy: { flex: 1, gap: 2 },
  name: { ...typography.labelBold, color: colors.textEmphasis },
  secondary: { ...typography.bodySm, color: colors.textSubtle },
  divider: { borderBottomColor: colors.borderSubtle, borderBottomWidth: StyleSheet.hairlineWidth },
  details: {
    marginHorizontal: gutter.settings,
    paddingBottom: space.lg,
    paddingTop: space.xs,
    gap: space.sm,
  },
  detail: { justifyContent: "space-between", gap: space.sm, flexWrap: "wrap" },
  value: { ...typography.bodySm, color: colors.textDefault },
  note: {
    ...typography.bodySm,
    color: colors.textSubtle,
    paddingHorizontal: gutter.settings,
    paddingVertical: space.md,
  },
});
