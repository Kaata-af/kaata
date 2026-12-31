import type { TextInputInstance } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  BackHandler,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { FormField } from "../../components/FormField";
import {
  OnboardingAction,
  OnboardingHeader,
  OnboardingIntro,
  onboardingStyles,
} from "../../components/Onboarding";
import { EnabledCurrenciesSheet } from "../../components/EnabledCurrenciesSheet";
import { getSessionJWT, updateAccountPhone } from "../../lib/auth";
import { colors } from "../../lib/colors";
import { usePrimary } from "../../lib/primary-theme";
import { currencyNeedsPrecisionHint, getCurrencyLabel } from "../../lib/currency";
import { useInitialCurrencies } from "../../lib/use-initial-currencies";
import { createSelfProfile, getAppMeta, setAppMeta } from "../../lib/db";
import { currentDebtsAfter, debtsAfterScope } from "../../lib/debts-after-store";
import { bidiIsolate, rowDir, textDir, useIsRTL } from "../../lib/direction";
import { EventSigningUnavailableError } from "../../lib/event-log";
import { t } from "../../lib/i18n";
import { KAATA_USES, type KaataUse } from "../../lib/kaata-use";
import { normalizeOnboardingPhone } from "../../lib/phone";
import { fetchSharedInvitation } from "../../lib/tabs/link";
import { icon, typography } from "../../lib/tokens";
import { useOnboardingKeyboardScroll } from "../../lib/use-onboarding-keyboard-scroll";

// The first kaata uses the saved full name for personal use or a business
// name supplied here. Both paths save the identity and first vault together.
//
// Why self-creation is DEFERRED to this screen (not done on the profile step):
// hasOnboarded is derived from "a local_self row exists" and short-circuits
// routing straight to home. If the profile step created the self, the user
// would already count as onboarded and routing would skip this step. By
// minting self + vault together HERE, the invariant
//   self exists  <=>  onboarded  <=>  has a kaata
// holds, so a fresh account ALWAYS lands on home with a kaata — no more
// confusing "create a kaata" empty state as the first thing a new user sees.
//
// Identity is read from app_meta (resume-safe across a force-quit) rather than
// route params (which are lost on relaunch). Recheck required identity fields
// before completing a draft, including drafts saved by older versions.

const NAME_MAX = 50;

export default function OnboardingKaataScreen() {
  const primary = usePrimary();
  const router = useRouter();
  const isRTL = useIsRTL();

  const [useCase, setUseCase] = useState<KaataUse | null>(null);
  // A Create tap can arrive before a change of answer renders.
  const latestChoice = useRef<KaataUse | null>(null);
  const [shopName, setShopName] = useState("");
  const mounted = useRef(true);
  const [busy, setBusy] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Identity collected on the previous step, hydrated from app_meta on mount.
  const [selfName, setSelfName] = useState<string | null>(null);
  const [selfPhone, setSelfPhone] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const kaataName = useCase === null ? null : useCase === "personal" ? selfName : shopName.trim();

  const shopRef = useRef<TextInputInstance>(null);
  const { scrollProps, focusInput, blurInput } = useOnboardingKeyboardScroll();
  // Synchronous re-entry guard — `busy` state can't stop a same-frame
  // double-tap (setState is async); see entry/new.tsx. Without it a
  // double-tap mints two selves/vaults.
  const savingRef = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const canEdit = useCallback(() => mounted.current && !savingRef.current, []);
  const {
    saved: { currency, enabledCurrencies },
    presetCurrency,
    canPreset,
    preset,
    open,
    dismissIfOpen,
    forCreation,
    sheet,
  } = useInitialCurrencies(canEdit);

  useEffect(() => {
    let alive = true;
    (async () => {
      const [name, phone] = await Promise.all([
        getAppMeta("onboarding_self_name"),
        getAppMeta("onboarding_self_phone"),
      ]);
      if (!alive) return;
      const savedPhone = phone?.trim();
      setSelfName((name ?? "").trim() || null);
      // The profile step saves a canonical number. An older draft without a
      // country code needs the user's country selection again.
      setSelfPhone(savedPhone?.startsWith("+") ? normalizeOnboardingPhone(savedPhone) : null);
      setLoaded(true);
    })();
    return () => {
      alive = false;
    };
  }, []);

  // The pending tab's currency, in the background: never blocks the form and
  // swallows every failure (no session yet, offline, a dead link) — the row
  // simply keeps its default. The preview needs the session JWT the auth step
  // just created. A currency already stashed by the join screen presets the
  // row at once; the fetched one is then stashed too, so vault/new can reuse
  // it without a second round trip.
  useEffect(() => {
    let cancelled = false;
    const current = () => !cancelled && canPreset();
    void (async () => {
      try {
        const token = await getAppMeta("pending_tab_token");
        if (!token || !current()) return;
        const stashed = await getAppMeta("pending_tab_currency");
        if (!current()) return;
        if (stashed) preset([stashed]);
        if (!(await getSessionJWT()) || !current()) return;
        const invitation = await fetchSharedInvitation(token);
        if (!current()) return;
        const codes =
          invitation.kind === "group" ? invitation.group.currencies : [invitation.tab.currency];
        // The single-code handoff remains compatible with older clients.
        const code = preset(codes);
        if (code) await setAppMeta("pending_tab_currency", code);
      } catch (err) {
        console.warn("[onboarding/kaata] pending tab preview failed", err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [canPreset, preset]);

  // A missing or invalid draft returns to the profile form for correction.
  useEffect(() => {
    if (loaded && (!selfName || !selfPhone)) {
      void setAppMeta("onboarding_step", "profile");
      router.replace("/onboarding/profile");
    }
  }, [loaded, selfName, selfPhone, router]);

  function chooseUseCase(value: KaataUse) {
    if (!canEdit() || latestChoice.current === value) return;
    latestChoice.current = value;
    if (value === "personal") Keyboard.dismiss();
    setUseCase(value);
    setNameError(null);
    setSubmitError(null);
  }

  async function onCreate() {
    if (!canEdit() || !selfName || !selfPhone || useCase === null) return;
    if (useCase !== latestChoice.current) return;
    if (!kaataName) {
      setNameError(t("onboardingKaata.name.required"));
      shopRef.current?.focus();
      return;
    }
    const selection = forCreation();
    if (!selection) return;
    setNameError(null);
    savingRef.current = true;
    setSubmitError(null);
    setBusy(true);
    try {
      // Atomic: writes the local-self user AND mints the default vault (trust
      // anchor, shop_profile, genesis vault_member_added event). This is what
      // flips hasOnboarded true, so it must succeed BEFORE we mark onboarding
      // done + navigate home.
      await createSelfProfile(
        selfName,
        kaataName,
        selfPhone,
        selection.currency,
        selection.enabledCurrencies,
        useCase,
      );
      if (!mounted.current) return;
      // Best-effort: back the phone up to the account so it survives a
      // reinstall (signed-in only; no-op offline). Lives here, not on the
      // profile step, because the self is created here.
      void updateAccountPhone(selfPhone);
      await setAppMeta("onboarding_step", "done");
      // Clear the onboarding scratch values now that they're persisted into
      // the self user + vault.
      await setAppMeta("onboarding_self_name", "");
      await setAppMeta("onboarding_self_phone", "");
      await setAppMeta("onboarding_pending_name", "");
      await setAppMeta("onboarding_pending_email", "");
      await setAppMeta("onboarding_pending_phone", "");
      if (!mounted.current) return;
      // One question, unless it is answered or it is not certain whose phone this is, then
      // the confirmation of the kaata that was created. onboarding_step is already 'done',
      // so a force-quit on either of them just lands home on relaunch.
      Keyboard.dismiss();
      router.replace({
        pathname:
          debtsAfterScope() === null || currentDebtsAfter().name
            ? "/onboarding/success"
            : "/onboarding/debts",
        params: { name: kaataName },
      });
    } catch (err) {
      if (!mounted.current) return;
      console.warn("[onboarding/kaata] createSelfProfile failed", err);
      // Mythos Fix Set C: signing-unavailable gets an actionable message.
      if (err instanceof EventSigningUnavailableError) {
        setSubmitError(t("entry.signingUnavailable"));
      } else {
        setSubmitError(t("entry.saveFailed"));
      }
      savingRef.current = false;
      setBusy(false);
    }
  }

  const onBack = useCallback(async () => {
    if (!mounted.current || savingRef.current) return;
    if (dismissIfOpen()) return;
    savingRef.current = true;
    setBusy(true);
    setSubmitError(null);
    Keyboard.dismiss();
    // Step back to the profile form. The stashed name/phone stay in app_meta
    // (harmless) and are overwritten when the user submits profile again.
    try {
      await setAppMeta("onboarding_step", "profile");
      if (!mounted.current) return;
      router.replace("/onboarding/profile");
    } catch (err) {
      if (!mounted.current) return;
      console.warn("[onboarding/kaata] returning to profile failed", err);
      savingRef.current = false;
      setBusy(false);
      setSubmitError(t("entry.saveFailed"));
    }
  }, [router, dismissIfOpen]);

  useFocusEffect(
    useCallback(() => {
      const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
        void onBack();
        return true;
      });
      return () => subscription.remove();
    }, [onBack]),
  );

  const currencyTitle = t("vaultSettings.currencies.label");
  const currencySummary = t("vaultSettings.currencies.defaultSummary", {
    currency: bidiIsolate(getCurrencyLabel(currency)),
  });
  const currencyCount = t("vaultSettings.currencies.selectedCount", {
    count: enabledCurrencies.length,
  });

  return (
    <SafeAreaView style={onboardingStyles.screen}>
      <OnboardingHeader onBack={onBack} disabled={busy} />

      <KeyboardAvoidingView
        style={styles.form}
        // Android draws edge-to-edge, so adjustResize no longer shrinks the
        // window: without this the currency row and Create sit under the
        // keyboard with nothing to scroll (2.0.0 had it). Inert on iOS, whose
        // ScrollView insets already compensate (see the hook); enabled there it
        // would also arm a stray LayoutAnimation on every keyboard show.
        behavior="height"
        enabled={Platform.OS === "android"}
      >
        <ScrollView
          {...scrollProps}
          style={styles.form}
          contentContainerStyle={onboardingStyles.content}
          showsVerticalScrollIndicator={false}
        >
          <OnboardingIntro
            title={t("onboardingKaata.title")}
            description={t("onboardingKaata.subtitle")}
          />

          <View
            accessibilityRole="radiogroup"
            accessibilityLabel={t("onboardingKaata.title")}
            style={styles.choices}
          >
            {KAATA_USES.map((value) => {
              const checked = useCase === value;
              const label = t(`kaataUse.${value}`);
              const hint = t(`kaataUse.${value}.hint`);
              return (
                <Pressable
                  key={value}
                  testID={`onboarding-use-${value}`}
                  accessibilityRole="radio"
                  accessibilityLabel={label}
                  accessibilityHint={hint}
                  accessibilityState={{ checked, disabled: busy }}
                  disabled={busy}
                  onPress={() => chooseUseCase(value)}
                  style={({ pressed }) => [
                    styles.choice,
                    rowDir(isRTL),
                    checked && styles.choiceChecked,
                    checked && primary.border,
                    pressed && styles.pressed,
                    busy && styles.disabled,
                  ]}
                >
                  <View style={styles.choiceText}>
                    <Text style={[styles.choiceLabel, textDir(isRTL)]}>{label}</Text>
                    <Text style={[styles.choiceHint, textDir(isRTL)]}>{hint}</Text>
                  </View>
                  <Ionicons
                    name={checked ? "radio-button-on" : "radio-button-off"}
                    size={22}
                    color={checked ? primary.color : colors.textSubtle}
                  />
                </Pressable>
              );
            })}
          </View>

          {useCase && useCase !== "personal" ? (
            <FormField
              ref={shopRef}
              onFocus={() => focusInput(shopRef.current)}
              onBlur={() => blurInput(shopRef.current)}
              label={t("onboardingKaata.name.label")}
              required
              value={shopName}
              editable={!busy}
              maxLength={NAME_MAX}
              autoCapitalize="words"
              placeholder={t(
                useCase === "hawala"
                  ? "onboardingKaata.name.exchange"
                  : "onboardingKaata.name.placeholder",
              )}
              style={styles.input}
              onChangeText={(s) => {
                if (!canEdit() || latestChoice.current !== useCase) return;
                setShopName(s);
                if (nameError) setNameError(null);
              }}
              error={nameError}
            />
          ) : useCase === "personal" && selfName ? (
            <View accessible accessibilityLiveRegion="polite" style={styles.personalPreview}>
              <Text style={[styles.fieldLabel, textDir(isRTL)]}>
                {t("onboardingSuccess.ledgerLabel")}
              </Text>
              <Text style={[styles.personalName, textDir(isRTL)]}>{bidiIsolate(selfName)}</Text>
            </View>
          ) : null}

          <View>
            <Text style={[styles.fieldLabel, textDir(isRTL)]}>{currencyTitle}</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={[
                currencyTitle,
                currencyCount,
                currencySummary,
                ...enabledCurrencies.map((code) => bidiIsolate(getCurrencyLabel(code))),
              ].join(", ")}
              accessibilityState={{ disabled: busy, expanded: sheet.visible }}
              onPress={() => {
                if (open()) Keyboard.dismiss();
              }}
              disabled={busy}
              style={({ pressed }) => [
                styles.currencyField,
                rowDir(isRTL),
                pressed && styles.pressed,
                busy && styles.disabled,
              ]}
            >
              <Text style={[styles.currencyValue, textDir(isRTL)]}>{currencySummary}</Text>
              <Text style={[styles.currencyCount, textDir(isRTL)]}>{currencyCount}</Text>
              <Ionicons name="chevron-down" size={icon.trailing} color={colors.textSubtle} />
            </Pressable>
            {/* ONE hint under the row: the shared-account line replaces the
              generic one while the row still shows the preset currency (the
              ISO code is a Latin token in Dari prose — isolate it). */}
            <Text style={[styles.fieldHint, textDir(isRTL)]}>
              {presetCurrency && currency === presetCurrency
                ? t("tab.join.currencyPreset", {
                    currency: bidiIsolate(getCurrencyLabel(presetCurrency)),
                  })
                : t("vaultNew.currency.hint")}
            </Text>
            {enabledCurrencies.some(currencyNeedsPrecisionHint) ? (
              <Text style={[styles.fieldHint, textDir(isRTL)]}>{t("currency.precisionHint")}</Text>
            ) : null}
          </View>

          {submitError ? (
            <Text style={[styles.submitError, textDir(isRTL)]} accessibilityLiveRegion="polite">
              {submitError}
            </Text>
          ) : null}

          <View style={styles.actionSpace} />
          <OnboardingAction
            label={t("onboardingKaata.submit")}
            onPress={onCreate}
            disabled={busy || !selfName || !selfPhone || !kaataName}
            loading={busy}
          />
        </ScrollView>
      </KeyboardAvoidingView>

      <EnabledCurrenciesSheet {...sheet} saving={busy} isRTL={isRTL} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  form: { flex: 1 },
  choices: { gap: 8, marginBottom: 20 },
  choice: {
    minHeight: 64,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: "center",
    gap: 10,
  },
  choiceChecked: { backgroundColor: colors.bgMuted },
  choiceText: { flex: 1, minWidth: 0, gap: 2 },
  choiceLabel: { ...typography.labelBold, color: colors.textEmphasis },
  choiceHint: { ...typography.bodySm, color: colors.textSubtle },
  personalPreview: { marginBottom: 20 },
  personalName: { ...typography.body, color: colors.textEmphasis },
  input: { minHeight: 52, borderRadius: 12 },
  fieldLabel: {
    ...typography.label,
    color: colors.textDefault,
    marginBottom: 8,
  },
  currencyField: {
    minHeight: 52,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: 12,
    backgroundColor: colors.bgDefault,
    paddingVertical: 12,
    paddingHorizontal: 14,
    alignItems: "center",
    gap: 12,
  },
  pressed: { backgroundColor: colors.bgMuted },
  currencyValue: {
    ...typography.body,
    color: colors.textEmphasis,
    flex: 1,
  },
  currencyCount: { ...typography.bodySm, color: colors.textSubtle, flexShrink: 1 },
  disabled: { opacity: 0.5 },
  fieldHint: { ...typography.hint, color: colors.textSubtle, marginTop: 8 },
  actionSpace: { height: 28 },
  submitError: {
    ...typography.bodySm,
    fontFamily: typography.label.fontFamily,
    color: colors.danger,
    marginTop: 16,
  },
});
