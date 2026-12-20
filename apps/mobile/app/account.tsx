// Account settings manages sign-in, personal preferences, privacy and account
// recovery. Name, phone and username editing live on /profile-edit.

import { Ionicons } from "@expo/vector-icons";
import { Stack, useFocusEffect, usePreventRemove, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  BackHandler,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { accountFailureText } from "../lib/account-rules";
import {
  type AccountMe,
  applyForCurrentSession,
  captureCurrentSession,
  currentSessionKind,
  deleteAccount,
  fetchAccountMe,
  getSessionJWT,
  hasPendingAccountDeletion,
  removePassword,
  resetRetiredInstall,
  setAccountDiscovery,
  SessionChangedError,
} from "../lib/auth";
import { Button } from "../components/Button";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { CountryPickerSheet } from "../components/CountryPickerSheet";
import { EntryActionLabelSetting } from "../components/EntryActionLabelSetting";
import { OptionSheet } from "../components/OptionSheet";
import { AppLockSetting } from "../components/AppLockSetting";
import { ScreenLoading } from "../components/ScreenLoading";
import { NavRow, ScreenHeader, SectionGap, SectionHeader } from "../components/SettingsScreen";
import { useToast } from "../components/Toast";
import { colors } from "../lib/colors";
import { usePrimary } from "../lib/primary-theme";
import { getAppMeta, setAppMeta } from "../lib/db";
import { getAccountIdSync } from "../lib/db-tx";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { fonts } from "../lib/fonts";
import { getLocale, setLocale, t, type LocalePref } from "../lib/i18n";
import {
  CALENDAR_PREF_KEY,
  getQamariOffset,
  parseCalendarPref,
  QAMARI_OFFSET_KEY,
  setCalendarPref,
  setQamariOffset,
  type Calendar,
  type CalendarPref,
} from "../lib/calendar";
import { getInstallRetiredRecoverableUntil, isInstallRetired } from "../lib/install-id";
import { formatDate } from "../lib/format";
import { formatCalendarDate } from "../lib/jalali";
import {
  getCountry,
  getCountryName,
  getCurrentDefaultCountryCode,
  setCurrentDefaultCountryCode,
} from "../lib/phone";
import { gutter, icon, radius, ROW_MIN, TOUCH_MIN, typography } from "../lib/tokens";

const LANGUAGE_OPTIONS: ReadonlyArray<{ value: LocalePref; labelKey: string }> = [
  { value: "system", labelKey: "settings.language.option.system" },
  { value: "en", labelKey: "settings.language.option.en" },
  { value: "fa", labelKey: "settings.language.option.fa" },
  { value: "ps", labelKey: "settings.language.option.ps" },
];

// Calendar system. 'auto' first because it is the default and reproduces the
// pre-setting behaviour (Solar Hijri when the app language is Dari); the three
// explicit picks follow in the order a shopkeeper is likeliest to want them.
// Independent of language on purpose — Dari + Gregorian is a real combination
// that could not be expressed before. See lib/calendar.ts.
// The Qamari adjustment, in words: "+1"/"−1" beside Persian digits reorders
// under the bidi algorithm, and "later/earlier" says which way the date moves.
const QAMARI_OFFSET_OPTIONS: ReadonlyArray<{ value: number; labelKey: string }> = [
  { value: -2, labelKey: "settings.qamariOffset.earlier2" },
  { value: -1, labelKey: "settings.qamariOffset.earlier1" },
  { value: 0, labelKey: "settings.qamariOffset.none" },
  { value: 1, labelKey: "settings.qamariOffset.later1" },
  { value: 2, labelKey: "settings.qamariOffset.later2" },
];

const CALENDAR_OPTIONS: ReadonlyArray<{ value: CalendarPref; labelKey: string }> = [
  { value: "auto", labelKey: "settings.calendar.option.auto" },
  { value: "gregorian", labelKey: "settings.calendar.option.gregorian" },
  { value: "jalali", labelKey: "settings.calendar.option.jalali" },
  { value: "qamari", labelKey: "settings.calendar.option.qamari" },
];

// Public privacy policy — the same page linked from the web footer. Both stores
// require it to be reachable from inside the app.
const PRIVACY_URL = "https://kaata.af/privacy";

export default function AccountScreen() {
  const primary = usePrimary();
  const router = useRouter();
  const toast = useToast();
  const isRTL = useIsRTL();
  const insets = useSafeAreaInsets();

  const [loaded, setLoaded] = useState(false);

  // Preferences (auto-commit).
  const [localePref, setLocalePref] = useState<LocalePref>("system");
  const [langSheetVisible, setLangSheetVisible] = useState(false);
  const [calendarPref, setCalendarPrefState] = useState<CalendarPref>("auto");
  const [calSheetVisible, setCalSheetVisible] = useState(false);
  const [qamariOffset, setQamariOffsetState] = useState(getQamariOffset);
  const [qamariSheetVisible, setQamariSheetVisible] = useState(false);
  const [prefCountry, setPrefCountry] = useState(getCurrentDefaultCountryCode);
  const [prefCountryVisible, setPrefCountryVisible] = useState(false);

  // Account deletion (only offered when signed in — a local-only user has no
  // server account to delete; they reset via the app uninstall).
  const [signedIn, setSignedIn] = useState(false);
  const [deleteConfirmVisible, setDeleteConfirmVisible] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deletionRecoveryNeeded, setDeletionRecoveryNeeded] = useState(false);
  // Guards BOTH erasing flows (deletion and the retired-install reset), so one
  // can never start while the other is still running.
  const deletingRef = useRef(false);
  const disableDeletionPrevention = usePreventRemove(deleting);
  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener(
        "hardwareBackPress",
        () => deletingRef.current,
      );
      return () => subscription.remove();
    }, []),
  );
  // Retired installation (InstallRetiredError in lib/auth.ts): an account this
  // phone was signed in to was deleted, so the server refuses it. Shown signed
  // in or not, from the flag check-in and sign-in set on a 410 (and clear
  // again on a later success for the same install id).
  const [retired, setRetired] = useState(false);
  // While the deleted account is inside its 30-day grace window, signing in
  // with it cancels the deletion: offer that first, the erasing reset second.
  const [retiredUntil, setRetiredUntil] = useState<number | null>(null);
  const [resetConfirmVisible, setResetConfirmVisible] = useState(false);
  // Sign-in section (docs/kaata-accounts.md §7): how this account signs in, read
  // from the server on every visit after a password change.
  const [hasSession, setHasSession] = useState(false);
  // How this session signed in: Google/Apple ("provider") or a Kaata password
  // ("email"). Only "provider" may remove the password.
  const [sessionKind, setSessionKind] = useState<"provider" | "email" | null>(null);
  const [me, setMe] = useState<AccountMe | null>(null);
  const meAccountRef = useRef<string | null>(null);
  const [meFailed, setMeFailed] = useState(false);
  const [discoverySaving, setDiscoverySaving] = useState(false);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const discoverySavingRef = useRef(false);
  const discoveryRevision = useRef(0);
  const discoveryActiveRef = useRef(false);
  useFocusEffect(
    useCallback(() => {
      discoveryActiveRef.current = true;
      return () => {
        discoveryActiveRef.current = false;
      };
    }, []),
  );
  const [removeConfirmVisible, setRemoveConfirmVisible] = useState(false);
  const removingRef = useRef(false);
  const loadMe = useCallback(async () => {
    setMeFailed(false);
    const visibilityRevision = discoveryRevision.current;
    try {
      const session = await captureCurrentSession();
      if (!session.jwt || !session.accountId) return;
      const account = await fetchAccountMe(session);
      await applyForCurrentSession(session, async () => {
        meAccountRef.current = session.accountId;
        setMe((current) =>
          current &&
          (discoverySavingRef.current || visibilityRevision !== discoveryRevision.current)
            ? { ...account, discoveryEnabled: current.discoveryEnabled }
            : account,
        );
      });
    } catch (err) {
      if (err instanceof SessionChangedError) return;
      console.warn("[account] fetchAccountMe failed", err);
      setMeFailed(true);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      if (hasSession) void loadMe();
    }, [hasSession, loadMe]),
  );

  useEffect(() => {
    void (async () => {
      const storedPref = await getAppMeta("locale_pref");
      setLocalePref(
        storedPref === "en" || storedPref === "fa" || storedPref === "ps" ? storedPref : "system",
      );
      // parseCalendarPref, not a raw cast — the row is untrusted (an older
      // build, a restore, a manual edit) and an unknown value must land on
      // 'auto' rather than poisoning every date on the screen.
      setCalendarPrefState(parseCalendarPref(await getAppMeta(CALENDAR_PREF_KEY)));
      setPrefCountry(getCurrentDefaultCountryCode());
      const session = !!(await getSessionJWT());
      setSessionKind(await currentSessionKind().catch(() => null));
      setHasSession(session);
      setSignedIn(session || (await hasPendingAccountDeletion()));
      setDeletionRecoveryNeeded((await getAppMeta("account_deletion_cleanup_blocked")) === "1");
      setRetired(await isInstallRetired().catch(() => false));
      setRetiredUntil(await getInstallRetiredRecoverableUntil().catch(() => null));
      setLoaded(true);
    })();
  }, []);

  // Delete the server account + wipe all local data, then rebuild a clean
  // schema and drop the user back into onboarding (mirrors a fresh install).
  // The server delete must succeed first; on failure we keep everything and
  // toast so the user can retry, rather than wiping their only ledger copy.
  async function onConfirmDelete() {
    if (deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    setDeleteConfirmVisible(false);
    try {
      await deleteAccount();
      // The confirmed cleanup also rebuilt a fresh local schema.
      deletingRef.current = false;
      setDeleting(false);
      disableDeletionPrevention();
      router.replace("/onboarding");
    } catch (err) {
      console.warn("[account] deleteAccount failed", err);
      if (err instanceof Error && err.message === "account_delete_late_edits") {
        setDeletionRecoveryNeeded(true);
      }
      toast.push(
        t(
          err instanceof Error && err.message === "account_delete_auth_required"
            ? "account.deleteAccount.authRequired"
            : err instanceof Error && err.message === "account_delete_grace_unavailable"
              ? "account.deleteAccount.graceUnavailable"
              : err instanceof Error && err.message === "account_delete_late_edits"
                ? "account.deleteAccount.lateEdits"
                : "account.deleteAccount.backupFailed",
        ),
        "error",
      );
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  }

  // Retired installation: erase this phone and start over under a fresh
  // install id. Local only (the server already refuses this install), reached
  // only through the destructive confirmation, and landing exactly where a
  // completed deletion lands.
  async function onConfirmReset() {
    if (deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    setResetConfirmVisible(false);
    try {
      await resetRetiredInstall();
      setDeleting(false);
      disableDeletionPrevention();
      router.replace("/onboarding");
    } catch (err) {
      console.warn("[account] resetRetiredInstall failed", err);
      toast.push(t("account.retired.failed"), "error");
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  }

  // Remove password: only a Google or Apple session may (§6.12), and the row
  // only shows for one. A password someone else added is removed this way.
  async function onConfirmRemovePassword() {
    if (removingRef.current) return;
    removingRef.current = true;
    setRemoveConfirmVisible(false);
    try {
      await removePassword(getLocale());
      toast.push(t("accountPassword.remove.done"), "success");
    } catch (err) {
      console.warn("[account] removePassword failed", err);
      toast.push(accountFailureText(err), "error");
    } finally {
      removingRef.current = false;
      void loadMe();
    }
  }

  async function changeDiscovery(enabled: boolean) {
    const intendedAccount = meAccountRef.current;
    if (
      !me ||
      !intendedAccount ||
      intendedAccount !== getAccountIdSync() ||
      discoverySavingRef.current ||
      deletingRef.current ||
      !discoveryActiveRef.current
    )
      return;
    discoverySavingRef.current = true;
    discoveryRevision.current++;
    setDiscoverySaving(true);
    setDiscoveryError(null);
    try {
      const session = await captureCurrentSession();
      if (
        !discoveryActiveRef.current ||
        session.accountId !== intendedAccount ||
        getAccountIdSync() !== intendedAccount
      )
        return;
      const saved = await setAccountDiscovery(enabled, session);
      await applyForCurrentSession(session, async () => {
        discoveryRevision.current++;
        if (!discoveryActiveRef.current) return;
        setMe((current) => (current ? { ...current, discoveryEnabled: saved } : current));
      });
    } catch (err) {
      if (!(err instanceof SessionChangedError) && discoveryActiveRef.current)
        setDiscoveryError(t("account.discovery.failed"));
    } finally {
      discoverySavingRef.current = false;
      setDiscoverySaving(false);
    }
  }

  async function pickLanguage(value: LocalePref) {
    setLangSheetVisible(false);
    if (value === localePref) return;
    setLocalePref(value);
    setLocale(value);
    await setAppMeta("locale_pref", value);
    toast.push(t("settings.language.changed"), "success");
  }

  // Same commit order as pickLanguage, and the order matters: close the sheet,
  // dedupe, local state, THEN the module global (which notifies subscribers and
  // repaints every mounted date), then persist, and toast last so the
  // confirmation itself is already rendered in the new calendar.
  async function pickCalendar(value: CalendarPref) {
    setCalSheetVisible(false);
    if (value === calendarPref) return;
    setCalendarPrefState(value);
    setCalendarPref(value);
    await setAppMeta(CALENDAR_PREF_KEY, value);
    toast.push(t("settings.calendar.changed"), "success");
  }

  // The tabular Qamari date can sit a day or two off the local moon sighting
  // (audit #15); this moves every Qamari date in the app, and new bills freeze
  // it. Same commit order as pickCalendar.
  async function pickQamariOffset(value: number) {
    setQamariSheetVisible(false);
    if (value === qamariOffset) return;
    setQamariOffsetState(value);
    setQamariOffset(value);
    await setAppMeta(QAMARI_OFFSET_KEY, String(value));
    toast.push(t("settings.qamariOffset.changed"), "success");
  }

  async function pickPrefCountry(code: string) {
    setPrefCountryVisible(false);
    if (code === prefCountry) return;
    setPrefCountry(code);
    setCurrentDefaultCountryCode(code);
    await setAppMeta("default_country_code", code);
    toast.push(t("preferences.country.changed"), "success");
  }

  if (!loaded) {
    return (
      <ScreenLoading
        title={t("menu.account.settings")}
        onBack={() => {
          if (!deletingRef.current) router.back();
        }}
        isRTL={isRTL}
        edges={["top"]}
      />
    );
  }

  const selectedLangLabelKey =
    LANGUAGE_OPTIONS.find((o) => o.value === localePref)?.labelKey ??
    "settings.language.option.system";
  const languageValue = t(selectedLangLabelKey as Parameters<typeof t>[0]);
  const prefC = getCountry(prefCountry);

  // Calendar row + sheet. Every option carries a live example of TODAY in that
  // calendar, because "Solar Hijri" names a system a shopkeeper may not map to
  // a shape on sight — "۵ اسد ۱۴۰۵" does. One `now` for the whole render so the
  // sheet can't show two different days across its rows.
  const nowMs = Date.now();
  const resolveCalendar = (p: CalendarPref): Calendar =>
    p === "auto" ? (getLocale() !== "en" ? "jalali" : "gregorian") : p;
  const calendarExample = (p: CalendarPref): string =>
    formatCalendarDate(nowMs, getLocale(), resolveCalendar(p));
  const calendarValue = t(
    (CALENDAR_OPTIONS.find((o) => o.value === calendarPref)?.labelKey ??
      "settings.calendar.option.auto") as Parameters<typeof t>[0],
  );
  const qamariOffsetValue = t(
    (QAMARI_OFFSET_OPTIONS.find((o) => o.value === qamariOffset)?.labelKey ??
      "settings.qamariOffset.none") as Parameters<typeof t>[0],
  );
  // A digit follows, so Dari takes the comma: a middle dot there reads as a zero.
  const exampleSeparator = getLocale() !== "en" ? "، " : " · ";

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <ScreenHeader
        title={t("menu.account.settings")}
        onBack={() => {
          if (!deletingRef.current) router.back();
        }}
        isRTL={isRTL}
        backLabel={t("common.back")}
      />
      <KeyboardAvoidingView
        pointerEvents={deleting ? "none" : "auto"}
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{ flexGrow: 1, paddingBottom: 24 + insets.bottom * 0.25 }}
        >
          {/* ============ RETIRED INSTALL NOTICE ============
              First on the page. Signing in with the deleted account cancels
              the deletion within its 30-day window, so that comes first; the
              reset only opens the destructive confirmation. */}
          {retired ? (
            <View style={styles.retiredCard}>
              <Text style={[styles.retiredTitle, textDir(isRTL)]}>
                {t(retiredUntil ? "account.retired.pendingTitle" : "account.retired.title")}
              </Text>
              <Text style={[styles.retiredBody, textDir(isRTL)]}>
                {retiredUntil
                  ? t("account.retired.pendingBody", { date: formatDate(retiredUntil) })
                  : t("account.retired.body")}
              </Text>
              <View style={styles.retiredSignIn}>
                <Button
                  label={t(
                    retiredUntil ? "account.retired.signInCancel" : "menu.account.signIn.choose",
                  )}
                  onPress={() => router.push("/sign-in")}
                />
              </View>
              <Pressable
                onPress={() => setResetConfirmVisible(true)}
                accessibilityRole="button"
                accessibilityLabel={t("account.retired.reset")}
                style={({ pressed }) => [
                  styles.retiredAction,
                  pressed && { backgroundColor: colors.bgMuted },
                ]}
              >
                <Text style={styles.retiredActionText}>{t("account.retired.reset")}</Text>
              </Pressable>
            </View>
          ) : null}

          {/* ============ SIGN-IN (signed in only) ============
              How this account signs in: its email (read-only), a Kaata
              password to set or change. */}
          {hasSession ? (
            <>
              <SectionHeader label={t("account.signin.section")} isRTL={isRTL} />
              {me ? (
                <>
                  <View
                    style={[styles.infoRow, rowDir(isRTL)]}
                    accessible
                    accessibilityLabel={`${t("account.signin.email")}: ${me.email}`}
                  >
                    <Ionicons
                      name="mail-outline"
                      size={icon.row}
                      color={colors.textDefault}
                      style={isRTL ? { marginLeft: 14 } : { marginRight: 14 }}
                    />
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.infoLabel, textDir(isRTL)]}>
                        {t("account.signin.email")}
                      </Text>
                      <Text style={[styles.infoValue, textDir(isRTL)]} numberOfLines={1}>
                        {me.email ? ltrIsolate(me.email) : "—"}
                      </Text>
                      {me.loginEmail && me.loginEmail.toLowerCase() !== me.email.toLowerCase() ? (
                        <Text style={[styles.infoHint, textDir(isRTL)]} numberOfLines={1}>
                          {t("account.signin.loginEmail", { email: ltrIsolate(me.loginEmail) })}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                  <NavRow
                    icon="key-outline"
                    label={t(
                      me.hasPassword
                        ? "account.signin.password.change"
                        : "account.signin.password.set",
                    )}
                    hint={me.hasPassword ? undefined : t("account.signin.password.setHint")}
                    onPress={() => router.push("/account-password")}
                    isRTL={isRTL}
                  />
                  {/* Only from a Google or Apple session (the server refuses an
                      email session): the way out when someone else added a
                      password to this account. */}
                  {me.hasPassword && sessionKind === "provider" ? (
                    <NavRow
                      icon="close-circle-outline"
                      label={t("account.signin.password.remove")}
                      hint={t("account.signin.password.removeHint")}
                      onPress={() => setRemoveConfirmVisible(true)}
                      isRTL={isRTL}
                      danger
                    />
                  ) : null}
                </>
              ) : meFailed ? (
                <NavRow
                  icon="refresh-outline"
                  label={t("account.signin.failed")}
                  onPress={() => void loadMe()}
                  isRTL={isRTL}
                />
              ) : (
                <Text style={[styles.infoLoading, textDir(isRTL)]}>
                  {t("account.signin.loading")}
                </Text>
              )}
              <NavRow
                icon="phone-portrait-outline"
                label={t("account.devices.title")}
                hint={t("account.devices.hint")}
                hintLines={2}
                accessibilityHint={t("account.devices.hint")}
                onPress={() => router.push("/account-devices")}
                isRTL={isRTL}
                isLast
              />
              <SectionGap />
            </>
          ) : null}

          {/* ============ PREFERENCES (personal) ============ */}
          <SectionHeader label={t("account.preferences.section")} isRTL={isRTL} />
          <NavRow
            icon="language-outline"
            label={t("settings.language.label")}
            trailing={languageValue}
            onPress={() => setLangSheetVisible(true)}
            isRTL={isRTL}
          />
          {/* Directly under Language, because the two are read together and
              'auto' ties them: the hint shows TODAY in the active calendar, so
              the effect of either row is visible without opening a sheet. */}
          <NavRow
            icon="calendar-outline"
            label={t("settings.calendar.label")}
            hint={calendarExample(calendarPref)}
            trailing={calendarValue}
            onPress={() => setCalSheetVisible(true)}
            isRTL={isRTL}
          />
          {resolveCalendar(calendarPref) === "qamari" ? (
            <NavRow
              icon="moon-outline"
              label={t("settings.qamariOffset.label")}
              hint={t("settings.qamariOffset.hint")}
              trailing={qamariOffsetValue}
              onPress={() => setQamariSheetVisible(true)}
              isRTL={isRTL}
            />
          ) : null}
          <EntryActionLabelSetting isRTL={isRTL} />
          <NavRow
            icon="flag-outline"
            label={t("preferences.country.label")}
            hint={t("preferences.country.hint")}
            trailing={`${prefC.flag}  ${getCountryName(prefC.code, getLocale())}`}
            onPress={() => setPrefCountryVisible(true)}
            isRTL={isRTL}
            isLast
          />

          <SectionGap />

          {/* ============ PRIVACY & DATA ============ */}
          <Stack.Screen options={{ gestureEnabled: !deleting }} />
          {deletionRecoveryNeeded ? (
            <View style={styles.retiredCard}>
              <Text style={[styles.retiredBody, textDir(isRTL)]}>
                {t("account.deleteAccount.lateEdits")}
              </Text>
              <Button
                label={t("menu.account.signIn.choose")}
                onPress={() => router.push("/sign-in")}
              />
            </View>
          ) : null}
          <SectionHeader label={t("account.privacy.section")} isRTL={isRTL} />
          {hasSession && me ? (
            <View style={styles.discoverySetting}>
              <View style={[styles.discoveryRow, rowDir(isRTL)]}>
                <Ionicons
                  name="search-outline"
                  size={icon.row}
                  color={colors.textDefault}
                  style={isRTL ? { marginLeft: 14 } : { marginRight: 14 }}
                  accessible={false}
                />
                <View style={{ flex: 1, paddingHorizontal: 2 }}>
                  <Text style={[styles.infoValue, textDir(isRTL)]}>
                    {t("account.discovery.label")}
                  </Text>
                </View>
                <Switch
                  value={me.discoveryEnabled}
                  onValueChange={(enabled) => void changeDiscovery(enabled)}
                  disabled={discoverySaving || deleting}
                  accessibilityLabel={t("account.discovery.label")}
                  accessibilityHint={t("account.discovery.hint")}
                  accessibilityState={{
                    checked: me.discoveryEnabled,
                    disabled: discoverySaving || deleting,
                    busy: discoverySaving,
                  }}
                  trackColor={{ false: colors.borderDefault, true: primary.color }}
                  thumbColor={colors.bgDefault}
                />
              </View>
              <Text style={[styles.infoHint, styles.discoveryHint, textDir(isRTL)]}>
                {t("account.discovery.hint")}
              </Text>
              {discoveryError ? (
                <Text
                  style={[styles.fieldError, styles.discoveryHint, textDir(isRTL)]}
                  accessibilityLiveRegion="polite"
                >
                  {discoveryError}
                </Text>
              ) : null}
            </View>
          ) : null}
          <AppLockSetting />
          <NavRow
            icon="shield-checkmark-outline"
            label={t("account.privacy.label")}
            onPress={() => {
              void Linking.openURL(PRIVACY_URL);
            }}
            isRTL={isRTL}
            isLast={!signedIn}
          />
          {signedIn ? (
            <NavRow
              icon="trash-outline"
              label={t(
                deleting ? "account.deleteAccount.preparing" : "account.deleteAccount.label",
              )}
              hint={t("account.deleteAccount.hint")}
              onPress={() => {
                if (!deletingRef.current) setDeleteConfirmVisible(true);
              }}
              isRTL={isRTL}
              danger
              isLast
            />
          ) : null}

          {/* Flex spacer: pushes App health to the BOTTOM of the page on tall
              screens (space-between feel), and collapses to a small gap when the
              content above overflows and the page has to scroll. */}
          <View style={styles.healthSpacer} />

          {/* ============ APP HEALTH (bottom-pinned) ============
              Just an entry point into /diagnostics, which now owns the version +
              build details and the copy-report flow. */}
          <SectionHeader label={t("account.appHealth.section")} isRTL={isRTL} />
          <NavRow
            icon="pulse-outline"
            label={t("account.appHealth.details")}
            hint={t("account.appHealth.detailsHint")}
            onPress={() => router.push("/diagnostics")}
            isRTL={isRTL}
            isLast
          />
        </ScrollView>
      </KeyboardAvoidingView>

      <OptionSheet
        visible={langSheetVisible}
        title={t("settings.language.label")}
        options={LANGUAGE_OPTIONS.map((o) => ({
          key: o.value,
          label: t(o.labelKey as Parameters<typeof t>[0]),
        }))}
        selected={localePref}
        onSelect={(k) => pickLanguage(k as LocalePref)}
        onDismiss={() => setLangSheetVisible(false)}
        isRTL={isRTL}
      />
      <OptionSheet
        visible={calSheetVisible}
        title={t("settings.calendar.label")}
        options={CALENDAR_OPTIONS.map((o) => ({
          key: o.value,
          // "Solar Hijri · ۵ اسد ۱۴۰۵" — the name alone doesn't tell a
          // shopkeeper what they're choosing; the worked example does.
          label: `${t(o.labelKey as Parameters<typeof t>[0])} · ${calendarExample(o.value)}`,
          hint: o.value === "qamari" ? t("settings.calendar.hint.qamari") : undefined,
        }))}
        selected={calendarPref}
        onSelect={(k) => pickCalendar(k as CalendarPref)}
        onDismiss={() => setCalSheetVisible(false)}
        isRTL={isRTL}
      />
      <OptionSheet
        visible={qamariSheetVisible}
        title={t("settings.qamariOffset.label")}
        options={QAMARI_OFFSET_OPTIONS.map((o) => ({
          key: String(o.value),
          // Each choice shows today as it would read, like the calendar sheet.
          label: `${t(o.labelKey as Parameters<typeof t>[0])}${exampleSeparator}${formatCalendarDate(nowMs, getLocale(), "qamari", o.value)}`,
        }))}
        selected={String(qamariOffset)}
        onSelect={(k) => pickQamariOffset(Number(k))}
        onDismiss={() => setQamariSheetVisible(false)}
        isRTL={isRTL}
      />
      <CountryPickerSheet
        visible={prefCountryVisible}
        selectedCode={prefCountry}
        onSelect={pickPrefCountry}
        onDismiss={() => setPrefCountryVisible(false)}
      />
      <ConfirmDialog
        visible={deleteConfirmVisible}
        title={t("account.deleteAccount.confirm.title")}
        description={t("account.deleteAccount.confirm.body")}
        confirmLabel={t("account.deleteAccount.confirm.cta")}
        cancelLabel={t("common.cancel")}
        destructive
        onConfirm={onConfirmDelete}
        onCancel={() => setDeleteConfirmVisible(false)}
      />
      <ConfirmDialog
        visible={removeConfirmVisible}
        title={t("accountPassword.remove.title")}
        description={t("accountPassword.remove.body")}
        confirmLabel={t("accountPassword.remove.cta")}
        cancelLabel={t("common.cancel")}
        destructive
        onConfirm={onConfirmRemovePassword}
        onCancel={() => setRemoveConfirmVisible(false)}
      />
      <ConfirmDialog
        visible={resetConfirmVisible}
        title={t("account.retired.confirm.title")}
        description={t("account.retired.confirm.body")}
        confirmLabel={t("account.retired.confirm.cta")}
        cancelLabel={t("common.cancel")}
        destructive
        onConfirm={onConfirmReset}
        onCancel={() => setResetConfirmVisible(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgDefault },
  fieldError: {
    fontSize: 12,
    fontFamily: fonts.sansMedium,
    color: colors.danger,
    marginTop: 6,
  },
  // Pushes the App-health section to the bottom; minHeight keeps a little air
  // between it and Preferences when the page is short enough not to scroll.
  healthSpacer: { flex: 1, minHeight: 24 },
  // Retired-install notice. A calm card on the settings gutter; the red label
  // marks its one action the way "Delete account" is marked.
  retiredCard: {
    marginHorizontal: 20,
    marginTop: 12,
    padding: 16,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    backgroundColor: colors.bgMuted,
  },
  retiredTitle: { ...typography.labelBold, color: colors.textEmphasis },
  retiredBody: { ...typography.bodySm, color: colors.textDefault, marginTop: 6 },
  retiredSignIn: { marginTop: 12 },
  retiredAction: {
    alignItems: "center",
    justifyContent: "center",
    minHeight: TOUCH_MIN,
    marginTop: 12,
    paddingHorizontal: 16,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    backgroundColor: colors.bgDefault,
  },
  retiredActionText: { ...typography.labelBold, color: colors.danger },
  // A read-only row in the settings rhythm (NavRow's gutter and height).
  infoRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: ROW_MIN,
    paddingHorizontal: gutter.settings,
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  infoLabel: { ...typography.hint, color: colors.textSubtle },
  infoValue: { ...typography.label, color: colors.textEmphasis },
  infoHint: { ...typography.hint, color: colors.textSubtle },
  discoverySetting: {
    paddingVertical: 10,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  discoveryRow: {
    alignItems: "center",
    minHeight: ROW_MIN,
    paddingHorizontal: gutter.settings,
  },
  discoveryHint: { paddingHorizontal: gutter.settings, paddingBottom: 4 },
  infoLoading: {
    ...typography.bodySm,
    color: colors.textMuted,
    paddingHorizontal: gutter.settings,
    paddingVertical: 14,
  },
});
