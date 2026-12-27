import { Ionicons } from "@expo/vector-icons";
import { setStringAsync } from "expo-clipboard";
import { useRouter } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  type TextInputInstance,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "../components/Button";
import { CountryPickerSheet } from "../components/CountryPickerSheet";
import { DiscoverySetting } from "../components/DiscoverySetting";
import { ScreenLoading } from "../components/ScreenLoading";
import { NavRow, ScreenHeader, SettingRow } from "../components/SettingsScreen";
import { useToast } from "../components/Toast";
import {
  accountFailureText,
  accountNameProblem,
  accountRefusal,
  normalizeAccountName,
} from "../lib/account-rules";
import {
  accountNameState,
  applyForCurrentSession,
  captureCurrentSession,
  getSessionJWT,
  saveAccountDisplayName,
  SessionChangedError,
  updateAccountPhone,
} from "../lib/auth";
import { colors } from "../lib/colors";
import { joinName, splitName } from "../lib/contacts-sync";
import { getLocalSelf, updateSelfProfile } from "../lib/db";
import { getAccountIdSync } from "../lib/db-tx";
import { toAsciiDigits } from "../lib/digits";
import { ltrIsolate, textDir, useIsRTL } from "../lib/direction";
import { EventSigningUnavailableError, RoleGateRejectionError } from "../lib/event-log";
import { fonts } from "../lib/fonts";
import { t } from "../lib/i18n";
import {
  getCountry,
  getCurrentDefaultCountryCode,
  inferCountryFromE164,
  normalizePhone,
} from "../lib/phone";
import { gutter, icon, radius, TOUCH_MIN } from "../lib/tokens";
import { useAccountMe } from "../lib/use-account-me";

/** Who you are in Kaata: name, phone, username and account ID, and whether people
 * can find you. Sign-in is at /account-security, preferences are at /account. */
export default function EditProfileScreen() {
  const router = useRouter();
  const toast = useToast();
  const isRTL = useIsRTL();
  const accountId = useRef(getAccountIdSync()).current;
  const [hasSession, setHasSession] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [phone, setPhone] = useState("");
  const [phoneCountry, setPhoneCountry] = useState(getCurrentDefaultCountryCode);
  const [phonePickerVisible, setPhonePickerVisible] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const lastNameRef = useRef<TextInputInstance>(null);
  const phoneRef = useRef<TextInputInstance>(null);

  // The name as it was when the screen opened (a save sends the account's name
  // only when it changed), and whether the account still owes one or holds an
  // invalid one (then it is sent even unchanged, to settle it).
  const initialNameRef = useRef("");
  const nameUnsettledRef = useRef(false);
  const nameEditedRef = useRef(false);

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/");
  };

  useEffect(() => {
    let active = true;
    void (async () => {
      const self = await getLocalSelf();
      const session = !!(await getSessionJWT());
      const nameState = session ? await accountNameState() : "settled";
      if (!active) return;
      if (self) {
        initialNameRef.current = self.name;
        const s = splitName(self.name);
        setFirstName(s.firstName);
        setLastName(s.lastName ?? "");
        if (self.phone) {
          const inferred = inferCountryFromE164(self.phone);
          const dial = getCountry(inferred).dialCode;
          setPhoneCountry(inferred);
          setPhone(self.phone.startsWith(dial) ? self.phone.slice(dial.length) : self.phone);
        }
      }
      nameUnsettledRef.current = nameState !== "settled";
      if (nameState === "invalid") setNameError(t("auth.error.name.invalid"));
      setHasSession(session);
      setLoaded(true);
    })();
    return () => {
      active = false;
    };
  }, []);

  // Read again after editing a username, without overwriting unsaved input, a
  // locally queued name or the name chosen in Kaata with a provider's name.
  // Offline, the local name and phone stay editable.
  const account = useAccountMe(hasSession, {
    blocked: savingRef,
    accountId,
    onRead: ({ name, nameExplicit }) => {
      if (!name || !nameExplicit || nameEditedRef.current || nameUnsettledRef.current) return;
      initialNameRef.current = name;
      const split = splitName(name);
      setFirstName(split.firstName);
      setLastName(split.lastName ?? "");
    },
  });
  const username = account.me?.username;
  const accountNumber = account.me?.accountNumber;

  async function copyAccountId(number: string) {
    const copied = await setStringAsync(number).catch(() => false);
    toast.push(
      t(copied ? "security.copied" : "account.signin.error"),
      copied ? "success" : "error",
    );
  }

  async function onSave() {
    if (savingRef.current) return;
    // Every signed-in account can choose its Kaata display name. The server
    // stores it separately from Google/Apple identity and applies the same
    // whitespace and 2–60 character rule for every sign-in provider.
    const ours = hasSession;
    const fn = ours ? normalizeAccountName(firstName) : firstName.trim();
    const ln = ours ? normalizeAccountName(lastName) : lastName.trim();
    if (!fn) {
      setNameError(t("onboarding.nameRequired"));
      return;
    }
    const fullName = joinName(fn, ln || null);
    const nameChanged =
      normalizeAccountName(fullName) !== normalizeAccountName(initialNameRef.current);
    // Imported provider names may predate this validation rule. A phone-only
    // save keeps one usable; an explicit rename follows the current rule.
    if (ours && (nameChanged || nameUnsettledRef.current) && accountNameProblem(fullName)) {
      setNameError(t("auth.error.name.invalid"));
      return;
    }
    setNameError(null);
    let normalizedPhone: string | null = null;
    const trimmedPhone = phone.trim();
    if (trimmedPhone) {
      normalizedPhone = normalizePhone(trimmedPhone, phoneCountry);
      if (!normalizedPhone) {
        setPhoneError(t("personAdd.phone.invalid"));
        return;
      }
    }
    setPhoneError(null);
    savingRef.current = true;
    setSaving(true);
    setSaveError(null);
    try {
      // Capture the intended account before any async local write. A switch
      // during the save cannot carry this name/phone into the next account.
      const session = hasSession ? await captureCurrentSession() : null;
      if (getAccountIdSync() !== accountId || (session && session.accountId !== accountId))
        throw new SessionChangedError();
      if (session) {
        await applyForCurrentSession(session, () =>
          updateSelfProfile(fullName, null, normalizedPhone),
        );
      } else {
        await updateSelfProfile(fullName, null, normalizedPhone);
      }
      // BUG-1: mirror the phone to the account server-side so it survives a
      // reinstall (the local users.phone_e164 is device-local). Best-effort.
      if (session) void updateAccountPhone(normalizedPhone, session);
      if (ours && (nameChanged || nameUnsettledRef.current)) {
        // Only a name that changed (or one the account still owes): sent now,
        // and a refusal shown instead of "Saved" (the phone keeps the name
        // either way). An unreachable server queues this exact name for the
        // same account's check-in; an unsupported endpoint remains an error.
        const refusal = await saveAccountDisplayName(fullName, session ?? undefined);
        if (refusal) {
          const shown = accountRefusal(refusal);
          if (shown?.field === "name") setNameError(shown.text);
          else setSaveError(shown?.text ?? accountFailureText(refusal));
          return;
        }
      }
      // Local saves and failed/offline network replies can also span a
      // sign-in switch. Check again before claiming success or navigating.
      const finishSave = async () => {
        nameUnsettledRef.current = false;
        initialNameRef.current = fullName;
        toast.push(t("settings.saved"), "success");
        goBack();
      };
      if (session) await applyForCurrentSession(session, finishSave);
      else await finishSave();
    } catch (err) {
      console.warn("[profile-edit] updateSelfProfile failed", err);
      if (err instanceof SessionChangedError) {
        setSaveError(t("auth.error.sessionExpired"));
      } else if (err instanceof EventSigningUnavailableError) {
        setSaveError(t("entry.signingUnavailable"));
      } else if (err instanceof RoleGateRejectionError) {
        setSaveError(t("entry.roleDenied"));
      } else {
        setSaveError(t("entry.saveFailed"));
      }
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  const title = t("account.profile.edit");
  if (!loaded) {
    return <ScreenLoading title={title} onBack={goBack} isRTL={isRTL} edges={["top", "bottom"]} />;
  }
  const phoneC = getCountry(phoneCountry);
  return (
    <SafeAreaView style={styles.container} edges={["top", "bottom"]}>
      <ScreenHeader title={title} onBack={goBack} isRTL={isRTL} backLabel={t("common.back")} />
      <KeyboardAvoidingView
        style={styles.body}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={styles.content}
        >
          <View style={styles.form}>
            <Text style={[styles.label, textDir(isRTL)]}>
              {t("personEdit.firstName.label")} <Text style={styles.required}>*</Text>
            </Text>
            <TextInput
              style={[styles.nameInput, textDir(isRTL), nameError ? styles.inputError : null]}
              editable={!saving}
              value={firstName}
              onChangeText={(v) => {
                nameEditedRef.current = true;
                setNameError(null);
                setSaveError(null);
                setFirstName(v);
              }}
              placeholder={t("personAdd.firstName.placeholder")}
              placeholderTextColor={colors.textMuted}
              accessibilityLabel={t("personEdit.firstName.label")}
              autoCapitalize="words"
              autoCorrect={false}
              maxLength={40}
              returnKeyType="next"
              onSubmitEditing={() => lastNameRef.current?.focus()}
              submitBehavior="submit"
            />
            <Text style={[styles.label, textDir(isRTL)]}>{t("personEdit.lastName.label")}</Text>
            <TextInput
              ref={lastNameRef}
              style={[styles.nameInput, textDir(isRTL)]}
              editable={!saving}
              value={lastName}
              onChangeText={(v) => {
                nameEditedRef.current = true;
                setNameError(null);
                setSaveError(null);
                setLastName(v);
              }}
              placeholder={t("personAdd.lastName.placeholder")}
              placeholderTextColor={colors.textMuted}
              accessibilityLabel={t("personEdit.lastName.label")}
              autoCapitalize="words"
              autoCorrect={false}
              maxLength={40}
              returnKeyType="next"
              onSubmitEditing={() => phoneRef.current?.focus()}
              submitBehavior="submit"
            />
            {nameError ? (
              <Text style={[styles.fieldError, textDir(isRTL)]} accessibilityLiveRegion="polite">
                {nameError}
              </Text>
            ) : null}

            <Text style={[styles.label, textDir(isRTL)]}>{t("personEdit.phone.label")}</Text>
            {/* Phone row stays physical-LTR (digits are LTR via Unicode bidi). */}
            <View style={styles.phoneRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t("country.title")}
                accessibilityValue={{ text: phoneC.dialCode }}
                disabled={saving}
                onPress={() => setPhonePickerVisible(true)}
                style={({ pressed }) => [
                  styles.countryBtn,
                  pressed && { backgroundColor: colors.bgMuted },
                ]}
              >
                <Text style={styles.countryFlag}>{phoneC.flag}</Text>
                <Text style={styles.countryDial}>{ltrIsolate(phoneC.dialCode)}</Text>
                <Ionicons name="chevron-down" size={icon.trailing} color={colors.textMuted} />
              </Pressable>
              <TextInput
                ref={phoneRef}
                style={[styles.phoneInput, phoneError ? styles.inputError : null]}
                editable={!saving}
                value={phone}
                onChangeText={(v) => {
                  setPhoneError(null);
                  setSaveError(null);
                  setPhone(toAsciiDigits(v));
                }}
                placeholder={
                  phoneC.code === "AF" ? "70 123 4567" : t("personAdd.phone.placeholderGeneric")
                }
                placeholderTextColor={colors.textMuted}
                accessibilityLabel={t("personEdit.phone.label")}
                keyboardType="phone-pad"
                returnKeyType="done"
                onSubmitEditing={onSave}
              />
            </View>
            {phoneError ? (
              <Text style={[styles.fieldError, textDir(isRTL)]} accessibilityLiveRegion="polite">
                {phoneError}
              </Text>
            ) : null}
            {saveError ? (
              <Text style={[styles.fieldError, textDir(isRTL)]} accessibilityLiveRegion="polite">
                {saveError}
              </Text>
            ) : null}
          </View>
          <Button label={t("account.save")} onPress={onSave} loading={saving} fullWidth />
          {hasSession ? (
            <View style={styles.group}>
              <NavRow
                icon="at-outline"
                label={t("account.signin.username")}
                hint={username ? ltrIsolate("@" + username) : t("account.signin.username.hint")}
                hintLines={0}
                disabled={saving}
                onPress={() => router.push("/account-username")}
                isRTL={isRTL}
                isLast={!account.me && !account.failure}
              />
              {accountNumber ? (
                <SettingRow
                  icon="id-card-outline"
                  label={t("accountId.label")}
                  value={ltrIsolate(`${accountNumber.slice(0, 4)} ${accountNumber.slice(4)}`)}
                  hint={t("accountId.help")}
                  isRTL={isRTL}
                >
                  <Button
                    label={t("security.copy")}
                    onPress={() => void copyAccountId(accountNumber)}
                    size="pill"
                    variant="muted"
                  />
                </SettingRow>
              ) : null}
              <DiscoverySetting account={account} disabled={saving} isRTL={isRTL} isLast />
            </View>
          ) : null}
        </ScrollView>
      </KeyboardAvoidingView>
      <CountryPickerSheet
        visible={phonePickerVisible}
        selectedCode={phoneCountry}
        onSelect={(country) => {
          setPhoneCountry(country);
          setPhoneError(null);
        }}
        onDismiss={() => setPhonePickerVisible(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgDefault },
  body: { flex: 1, backgroundColor: colors.bgMuted },
  content: { padding: 16, gap: 16 },
  group: { backgroundColor: colors.bgDefault, borderRadius: radius.lg, overflow: "hidden" },
  form: {
    backgroundColor: colors.bgDefault,
    borderRadius: radius.lg,
    paddingHorizontal: gutter.settings,
    paddingTop: 4,
    paddingBottom: 18,
  },
  label: {
    fontSize: 13,
    fontFamily: fonts.sansMedium,
    color: colors.textDefault,
    marginTop: 14,
    marginBottom: 8,
  },
  required: { color: colors.danger },
  nameInput: {
    minHeight: TOUCH_MIN,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.sm,
    paddingHorizontal: 14,
    fontSize: 15,
    fontFamily: fonts.sansRegular,
    color: colors.textEmphasis,
    backgroundColor: colors.bgDefault,
  },
  phoneRow: { flexDirection: "row", gap: 8 },
  countryBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    // Already at the HIG floor; named so it tracks TOUCH_MIN if that moves.
    minHeight: TOUCH_MIN,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.sm,
    backgroundColor: colors.bgDefault,
  },
  countryFlag: { fontSize: 18 },
  countryDial: { fontSize: 14, fontFamily: fonts.monoMedium, color: colors.textEmphasis },
  phoneInput: {
    flex: 1,
    textAlign: "left",
    writingDirection: "ltr",
    minHeight: TOUCH_MIN,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.sm,
    paddingHorizontal: 14,
    fontSize: 15,
    fontFamily: fonts.sansRegular,
    color: colors.textEmphasis,
    backgroundColor: colors.bgDefault,
  },
  inputError: { borderColor: colors.danger, backgroundColor: "rgba(220, 38, 38, 0.04)" },
  fieldError: {
    fontSize: 12,
    fontFamily: fonts.sansMedium,
    color: colors.danger,
    marginTop: 6,
  },
});
