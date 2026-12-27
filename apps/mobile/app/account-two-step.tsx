// Account settings → Security → Two-step verification (docs/kaata-accounts.md §6.16).
//
// Turning it on: a key for the authenticator app, the first code from that app,
// and then the recovery codes. With ?codes=new it only makes new recovery codes.
//
// The key and the codes live in this page alone, never in a route, app_meta, a
// toast or a log. Android may close Kaata while its owner is in the
// authenticator app. Once the key was taken there, app_meta remembers that much
// and the page opens again at the code: a new key would end the one they added.

import * as Clipboard from "expo-clipboard";
import { Stack, useFocusEffect, useLocalSearchParams, useNavigation, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  BackHandler,
  KeyboardAvoidingView,
  Linking,
  Platform,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { NotConfirmed, useAccountConfirmation } from "../components/AccountConfirm";
import {
  type AuthenticatorCode,
  AuthenticatorCodeField,
  authenticatorCodeProblem,
  NO_CODE,
} from "../components/AuthenticatorCodeField";
import { Button } from "../components/Button";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { ScreenHeader } from "../components/SettingsScreen";
import { useToast } from "../components/Toast";
import { accountFailureText, accountRefusal } from "../lib/account-rules";
import {
  type Authenticator,
  newRecoveryCodes,
  setUpTwoStep,
  takeNewCodes,
  turnOnTwoStep,
} from "../lib/account-security";
import {
  accountChangeMayHaveSucceeded,
  captureCurrentSession,
  EmailAuthError,
  SessionChangedError,
  type SessionSnapshot,
} from "../lib/auth";
import { colors } from "../lib/colors";
import { getAppMeta, setAppMeta } from "../lib/db";
import { rowDir, textDir, useIsRTL } from "../lib/direction";
import { fonts, monoLineHeight } from "../lib/fonts";
import { getLocale, t } from "../lib/i18n";
import { gutter, radius, space, typography } from "../lib/tokens";
import { useOnboardingKeyboardScroll } from "../lib/use-onboarding-keyboard-scroll";

type Task = "setUp" | "turnOn" | "makeCodes";
type NewKey = Authenticator & { at: number };
type Page =
  // Without a key, they can enter a code or start setup again.
  | { step: "app"; key: NewKey | null }
  | { step: "codes"; codes: string[] }
  | { step: "stopped"; text: string; retry: Task; label: Parameters<typeof t>[0] };

const PENDING_KEY = "two_step_pending";
// The server takes the first code of a key for an hour.
const PENDING_MS = 55 * 60_000;

async function keyIsInApp(accountId: string | null): Promise<boolean> {
  try {
    const { account_id, at } = JSON.parse((await getAppMeta(PENDING_KEY)) || "{}");
    // abs(): a clock set back must not keep it for ever.
    return account_id === accountId && Math.abs(Date.now() - at) < PENDING_MS;
  } catch {
    return false;
  }
}

// When this fails, only the way back after Android closed Kaata is lost.
const savePending = (value: string) => setAppMeta(PENDING_KEY, value).catch(() => {});

export default function AccountTwoStepScreen() {
  const router = useRouter();
  const navigation = useNavigation();
  const toast = useToast();
  const isRTL = useIsRTL();
  const { scrollProps, focusInput, blurInput } = useOnboardingKeyboardScroll();
  const { confirmed, question } = useAccountConfirmation();
  const onlyCodes = useLocalSearchParams<{ codes?: string }>().codes === "new";

  // null until the first answer.
  const [page, setPage] = useState<Page | null>(null);
  const [code, setCode] = useState<AuthenticatorCode>(NO_CODE);
  const [error, setError] = useState<{ text: string; field: boolean } | null>(null);
  const [noApp, setNoApp] = useState(false);
  const [busy, setBusy] = useState<Task | null>(null);
  const running = useRef(false);
  const session = useRef<SessionSnapshot | null>(null);
  // A request that was never answered may have turned it on, or replaced the codes.
  const unsure = useRef(false);
  const started = useRef(false);
  const left = useRef(false);
  const sharing = useRef(false);

  useEffect(() => {
    left.current = false;
    // Once per visit: every request makes the key or the codes before it
    // worthless. React runs this again in StrictMode, and when two screens were
    // opened on top of this one and closed.
    if (!started.current) {
      started.current = true;
      if (!onlyCodes) void run("setUp");
      else if (takeNewCodes()) void run("makeCodes");
      else router.replace("/account-security");
    }
    return () => {
      left.current = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const showsCodes = page?.step === "codes";
  // Leaving now would lose recovery codes that are on their way.
  const waitsForCodes = busy === "turnOn" || busy === "makeCodes";
  useFocusEffect(
    useCallback(() => {
      if (!showsCodes && !waitsForCodes) return;
      const back = BackHandler.addEventListener("hardwareBackPress", () => {
        if (showsCodes) toast.push(t("security.codesHeld"), "info");
        return true;
      });
      return () => back.remove();
    }, [showsCodes, waitsForCodes, toast]),
  );

  async function run(task: Task) {
    if (running.current) return;
    running.current = true;
    setBusy(task);
    setError(null);
    let codesLost = false;
    try {
      const mine = (session.current ??= await captureCurrentSession());
      if (task === "setUp") {
        // Only as the page opens: "Start again" wants a new key.
        if (!page && (await keyIsInApp(mine.accountId))) {
          setPage({ step: "app", key: null });
          return;
        }
        const key = await confirmed(async () => {
          const at = Date.now();
          return { ...(await setUpTwoStep(mine)), at };
        });
        setCode(NO_CODE);
        setPage({ step: "app", key });
      } else {
        const codes = await confirmed(() =>
          task === "turnOn" ? turnOnTwoStep(mine, code.value, getLocale()) : newRecoveryCodes(mine),
        );
        setPage({ step: "codes", codes });
      }
      void savePending("");
    } catch (err) {
      if (left.current) return;
      codesLost = refused(err, task);
    } finally {
      running.current = false;
      setBusy(null);
    }
    if (codesLost) await run("makeCodes");
  }

  /** Where a request that didn't work leaves the page. True when an earlier one had worked. */
  function refused(err: unknown, task: Task): boolean {
    // They closed the question. The page stays when it has something to show.
    if (err instanceof NotConfirmed && page) return false;
    if (err instanceof NotConfirmed || err instanceof SessionChangedError) {
      if (navigation.isFocused()) router.back();
      else {
        setPage({
          step: "stopped",
          text: err instanceof SessionChangedError ? t("security.outdated") : "",
          retry: task,
          label: "common.retry",
        });
      }
      return false;
    }
    const reason = err instanceof EmailAuthError ? err.reason : "";
    const unanswered = accountChangeMayHaveSucceeded(err);
    if (reason === "mfa_on" || reason === "mfa_off" || (unanswered && task === "setUp")) {
      void savePending("");
    }
    if (unanswered && task !== "setUp") unsure.current = true;

    if (reason === "mfa_on" && unsure.current) {
      // Only the answer was lost, and the recovery codes with it.
      setPage({
        step: "stopped",
        text: t("security.unsureCodes"),
        retry: "makeCodes",
        label: "security.makeCodes",
      });
      return true;
    }
    if (reason === "mfa_on" || (reason === "mfa_off" && task === "makeCodes")) {
      toast.push(t("security.outdated"), "info");
      if (navigation.isFocused()) router.back();
      else
        setPage({
          step: "stopped",
          text: t("security.outdated"),
          retry: task,
          label: "common.retry",
        });
      return false;
    }
    if (task !== "makeCodes" && page?.step === "app" && reason !== "mfa_off") {
      const field = accountRefusal(err)?.field === "code";
      if (field) setCode(NO_CODE);
      const text =
        unanswered && task === "turnOn" ? t("security.unsureEnable") : accountFailureText(err);
      setError({ text, field });
      return false;
    }
    const lost = task === "makeCodes" && unsure.current;
    setPage({
      step: "stopped",
      text: [lost && t("security.unsureCodes"), !(lost && unanswered) && accountFailureText(err)]
        .filter(Boolean)
        .join("\n\n"),
      retry: task === "makeCodes" ? "makeCodes" : "setUp",
      label:
        task === "makeCodes"
          ? "security.makeCodes"
          : reason === "mfa_off"
            ? "security.startSetupAgain"
            : "common.retry",
    });
    return false;
  }

  function turnOn() {
    const problem = authenticatorCodeProblem(code);
    if (problem) setError({ text: problem, field: true });
    else void run("turnOn");
  }

  const keyTaken = (key: NewKey) =>
    savePending(JSON.stringify({ account_id: session.current?.accountId, at: key.at }));

  async function openApp(key: NewKey) {
    try {
      await Linking.openURL(key.link);
      setNoApp(false);
      void keyTaken(key);
    } catch {
      // The error names the link, and the link holds the key: never log it.
      setNoApp(true);
    }
  }

  async function copy(text: string): Promise<boolean> {
    try {
      await Clipboard.setStringAsync(text, {
        android: { isSensitive: true },
        ios: { localOnly: true },
      });
      toast.push(t("security.copied"), "success");
      return true;
    } catch {
      toast.push(t("invite.copy.unavailable"), "error");
      return false;
    }
  }

  async function copyKey(key: NewKey) {
    if (await copy(key.secret)) void keyTaken(key);
  }

  async function share(codes: string[]) {
    if (sharing.current) return;
    sharing.current = true;
    try {
      await Share.share({
        message: [t("security.codesFile"), "", t("security.codesFileHelp"), "", ...codes].join(
          "\n",
        ),
      });
    } catch {
      // Not logged either. The codes are still there to copy.
    } finally {
      sharing.current = false;
    }
  }

  function done() {
    if (!onlyCodes) toast.push(t("security.turnedOn"), "success");
    router.back();
  }

  const step = (n: number, text: string) => (
    <Text style={[styles.step, textDir(isRTL)]}>{`${n}. ${text}`}</Text>
  );

  function content() {
    if (!page || (page.step === "stopped" && busy)) {
      return <LoadingIndicator color={colors.textSubtle} style={styles.loading} />;
    }
    if (page.step === "stopped") {
      const { retry } = page;
      return (
        <>
          <Text style={[styles.body, textDir(isRTL)]} accessibilityLiveRegion="polite">
            {page.text}
          </Text>
          <View style={styles.gap} />
          <Button label={t(page.label)} onPress={() => void run(retry)} variant="secondary" />
        </>
      );
    }
    if (page.step === "codes") {
      const { codes } = page;
      return (
        <>
          <Text style={[styles.body, textDir(isRTL)]}>{t("security.saveCodesBody")}</Text>
          <View style={[styles.box, styles.codes]}>
            {codes.map((recoveryCode) => (
              <Text key={recoveryCode} style={styles.code} selectable>
                {recoveryCode}
              </Text>
            ))}
          </View>
          <View style={styles.buttons}>
            <Button
              label={t("security.copy")}
              onPress={() => void copy(codes.join("\n"))}
              variant="secondary"
              fullWidth
            />
            <Button
              label={t("invite.share")}
              onPress={() => void share(codes)}
              variant="secondary"
              fullWidth
            />
            <Button label={t("security.done")} onPress={done} fullWidth />
          </View>
        </>
      );
    }
    const { key } = page;
    return (
      <>
        {key ? (
          <>
            {step(1, t("security.installApp"))}
            {step(2, t("security.openApp"))}
            <Button
              label={t("security.openAppLink")}
              onPress={() => void openApp(key)}
              variant="secondary"
              fullWidth
            />
            {noApp ? (
              <Text
                style={[styles.error, styles.noApp, textDir(isRTL)]}
                accessibilityLiveRegion="polite"
              >
                {t("security.noAuthenticatorApp")}
              </Text>
            ) : null}
            <Text style={[styles.typeKey, textDir(isRTL)]}>{t("security.typeKey")}</Text>
            <View style={[styles.box, styles.keyRow, rowDir(isRTL)]}>
              <Text style={styles.key} selectable>
                {key.secret.replace(/(.{4})(?=.)/g, "$1 ")}
              </Text>
              <Button
                label={t("security.copy")}
                onPress={() => void copyKey(key)}
                variant="secondary"
                size="pill"
              />
            </View>
            {step(3, t("security.firstCode"))}
          </>
        ) : (
          <>
            <Text style={[styles.body, textDir(isRTL)]}>{t("security.keyInApp")}</Text>
            <View style={styles.gap} />
          </>
        )}
        <AuthenticatorCodeField
          code={code}
          onChange={(next) => {
            setCode(next);
            setError(null);
          }}
          onSubmit={turnOn}
          disabled={busy !== null}
          error={error?.field ? error.text : null}
          appOnly
          focusInput={focusInput}
          blurInput={blurInput}
        />
        {error && !error.field ? (
          <Text style={[styles.error, textDir(isRTL)]} accessibilityLiveRegion="polite">
            {error.text}
          </Text>
        ) : null}
        <View style={styles.buttons}>
          <Button
            label={t("security.turnOn")}
            onPress={turnOn}
            loading={busy === "turnOn"}
            disabled={busy !== null}
            fullWidth
          />
          {key ? null : (
            <Button
              label={t("security.startSetupAgain")}
              onPress={() => void run("setUp")}
              loading={busy === "setUp"}
              disabled={busy !== null}
              variant="secondary"
              fullWidth
            />
          )}
        </View>
      </>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={["top", "bottom"]}>
      <Stack.Screen options={{ gestureEnabled: !showsCodes && !waitsForCodes }} />
      <ScreenHeader
        title={t(
          showsCodes ? "security.saveCodes" : onlyCodes ? "security.newCodes" : "security.twoStep",
        )}
        onBack={showsCodes ? null : () => router.back()}
        backDisabled={waitsForCodes}
        isRTL={isRTL}
        backLabel={t("common.back")}
      />
      <KeyboardAvoidingView
        style={styles.flex}
        // As on the password page: Android never shrinks the window for the
        // keyboard, and iOS insets the ScrollView by itself.
        behavior="height"
        enabled={Platform.OS === "android"}
      >
        <ScrollView
          // The recovery codes start at the top, however far down the code was.
          key={page?.step}
          {...scrollProps}
          style={styles.flex}
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
        >
          {content()}
        </ScrollView>
      </KeyboardAvoidingView>
      {question}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgDefault },
  flex: { flex: 1 },
  content: { flexGrow: 1, paddingHorizontal: gutter.settings, paddingTop: 20, paddingBottom: 48 },
  loading: { marginTop: 48 },
  body: { ...typography.body, color: colors.textDefault },
  gap: { height: space.lg },
  step: { ...typography.label, color: colors.textEmphasis, marginBottom: space.md },
  typeKey: { ...typography.bodySm, color: colors.textSubtle, marginTop: space.lg },
  box: {
    backgroundColor: colors.bgMuted,
    borderRadius: radius.md,
    padding: space.md,
    marginTop: space.sm,
    marginBottom: space.xl,
  },
  keyRow: { alignItems: "center", gap: space.md },
  // Latin letters and digits, left to right in every language.
  key: {
    flex: 1,
    fontFamily: fonts.monoMedium,
    fontSize: 15,
    lineHeight: monoLineHeight(15, 24),
    color: colors.textEmphasis,
    textAlign: "left",
    writingDirection: "ltr",
  },
  // Two beside each other. A larger font puts each on its own line.
  codes: { flexDirection: "row", flexWrap: "wrap", marginTop: space.lg },
  code: {
    flexGrow: 1,
    minWidth: "50%",
    paddingVertical: space.xs,
    fontFamily: fonts.monoMedium,
    fontSize: 16,
    lineHeight: monoLineHeight(16, 24),
    color: colors.textEmphasis,
    textAlign: "center",
    writingDirection: "ltr",
  },
  buttons: { gap: space.md },
  error: {
    ...typography.bodySm,
    fontFamily: fonts.sansMedium,
    color: colors.danger,
    marginBottom: 12,
  },
  noApp: { marginTop: space.md, marginBottom: 0 },
});
