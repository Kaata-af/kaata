// Signing in again without leaving what was being written. A phone can lose its
// sign-in while the kaata stays on it. The page underneath stays as it is, nothing
// is restored and nobody is sent anywhere: only the same account is let back in.
import { useEffect, useRef, useState } from "react";
import {
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { accountFailureText } from "../lib/account-rules";
import {
  InstallRetiredError,
  isAppleSignInAvailable,
  isCancellation,
  isGoogleSignInAvailable,
  sameAccountOnly,
  SecondStepError,
  signInWithApple,
  signInWithGoogle,
} from "../lib/auth";
import { colors } from "../lib/colors";
import { textDir, useIsRTL } from "../lib/direction";
import { editText } from "../lib/edit-text";
import { getLocale, t, type LocaleCode } from "../lib/i18n";
import { space, typography } from "../lib/tokens";
import { useOnboardingKeyboardScroll } from "../lib/use-onboarding-keyboard-scroll";
import { Button } from "./Button";
import { EmailAuthFlow } from "./EmailAuthFlow";
import { ProtectedModal } from "./ProtectedModal";
import { SecondStep } from "./SecondStep";
import { ScreenHeader } from "./SettingsScreen";
import { useSheetMotionPreference } from "./SheetBackdrop";
import { SheetSurface } from "./SheetSurface";

const otherAccount: Record<LocaleCode, string> = {
  en: "That is another account. Use the one this kaata was written with.",
  fa: "این حساب دیگری است. با همان حسابی وارد شوید که این کاتا با آن نوشته شده است.",
  ps: "دا بل حساب دی. په هماغه حساب ننوځئ چې دا کاټه پرې لیکل شوې ده.",
};

function failure(error: unknown): string {
  if ((error as { reason?: unknown } | null)?.reason === "different_account")
    return otherAccount[getLocale()];
  if (error instanceof InstallRetiredError) return t("account.retired.body");
  return accountFailureText(error);
}

type Way = "google" | "apple" | "email";

export function SignInHere({
  onClose,
  onSignedIn,
}: {
  onClose: () => void;
  /** The same account is signed in again. Close it, and save again if they press Save. */
  onSignedIn: () => void;
}) {
  const isRTL = useIsRTL();
  const reduced = useSheetMotionPreference();
  const { scrollProps, focusInput, blurInput } = useOnboardingKeyboardScroll();
  const [busy, setBusy] = useState<Way | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [email, setEmail] = useState(false);
  const [second, setSecond] = useState<SecondStepError | null>(null);
  const running = useRef(false);
  const alive = useRef(true);
  const emailBack = useRef<(() => boolean) | null>(null);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const failed = (problem: unknown) => {
    if (!alive.current || isCancellation(problem)) return;
    if (problem instanceof SecondStepError) {
      Keyboard.dismiss();
      setSecond(problem);
    } else setError(failure(problem));
  };
  // One request at a time, whichever way it was started.
  async function run(way: Way, work: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setError(null);
    setBusy(way);
    try {
      await work();
    } finally {
      running.current = false;
      if (alive.current) setBusy(null);
    }
  }
  const signedIn = async () => {
    if (alive.current) onSignedIn();
  };
  const press = (way: "google" | "apple") => {
    Keyboard.dismiss();
    void run(way, async () => {
      try {
        await (way === "google" ? signInWithGoogle : signInWithApple)(sameAccountOnly);
        await signedIn();
      } catch (problem) {
        failed(problem);
      }
    });
  };

  const back = () => {
    if (running.current) return;
    setError(null);
    if (second) return setSecond(null);
    if (email) {
      if (emailBack.current?.()) return;
      Keyboard.dismiss();
      return setEmail(false);
    }
    onClose();
  };

  const notice = error ? (
    <Text style={[styles.error, textDir(isRTL)]} accessibilityLiveRegion="polite">
      {error}
    </Text>
  ) : null;
  const ways = (
    Platform.OS === "ios" ? (["apple", "google"] as const) : (["google", "apple"] as const)
  )
    .filter((way) => (way === "google" ? isGoogleSignInAvailable() : isAppleSignInAvailable()))
    .map((way, index) => (
      <Button
        key={way}
        label={t(way === "google" ? "onboardingMode.google.title" : "onboardingMode.apple.title")}
        icon={way === "google" ? "logo-google" : "logo-apple"}
        variant={index === 0 ? "primary" : "secondary"}
        onPress={() => press(way)}
        loading={busy === way}
        disabled={busy !== null}
        fullWidth
      />
    ));

  return (
    <ProtectedModal
      sheet={busy ? "locked" : email || second ? "guarded" : "dismissible"}
      visible
      animationType={reduced ? "none" : "slide"}
      onRequestClose={back}
    >
      <SheetSurface fullScreen style={styles.page}>
        <ScreenHeader
          title={editText("signIn")}
          onBack={back}
          backDisabled={busy !== null}
          isRTL={isRTL}
        />
        <KeyboardAvoidingView
          style={styles.fill}
          behavior="height"
          enabled={Platform.OS === "android"}
        >
          <ScrollView
            {...scrollProps}
            style={styles.fill}
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
          >
            {second ? (
              <SecondStep
                step={second}
                busy={busy !== null}
                run={(task) => run("email", task)}
                onSignedIn={signedIn}
                onLeave={(reason) => {
                  setSecond(null);
                  setError(reason ?? null);
                }}
                onFailure={(problem) => {
                  setSecond(null);
                  failed(problem);
                }}
                focusInput={focusInput}
                blurInput={blurInput}
              />
            ) : email ? (
              <EmailAuthFlow
                entry="signin"
                signInOnly
                isRTL={isRTL}
                busy={busy !== null}
                googleAvailable={false}
                focusInput={focusInput}
                blurInput={blurInput}
                run={(task) => run("email", task)}
                onSignedIn={signedIn}
                onFailure={failed}
                onGoogle={() => press("google")}
                onExit={() => setEmail(false)}
                promptDifferentAccount={sameAccountOnly}
                notice={notice}
                backRef={emailBack}
              />
            ) : (
              <View style={styles.ways}>
                {ways}
                <Button
                  label={t("onboardingMode.email.title")}
                  icon="mail-outline"
                  variant="secondary"
                  onPress={() => {
                    setError(null);
                    setEmail(true);
                  }}
                  disabled={busy !== null}
                  fullWidth
                />
                {notice}
              </View>
            )}
          </ScrollView>
        </KeyboardAvoidingView>
      </SheetSurface>
    </ProtectedModal>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  fill: { flex: 1 },
  content: {
    flexGrow: 1,
    width: "100%",
    maxWidth: 480,
    alignSelf: "center",
    padding: space.xxl,
  },
  ways: { gap: 10 },
  error: { ...typography.bodySm, color: colors.danger, marginTop: space.sm },
});
