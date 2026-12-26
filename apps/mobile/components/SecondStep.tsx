import type { TextInputInstance } from "react-native";
import { useState } from "react";
import { StyleSheet, Text } from "react-native";
import { accountFailureText } from "../lib/account-rules";
import {
  EmailAuthError,
  InstallRetiredError,
  isCancellation,
  type SecondStepError,
  type SessionUser,
  SignInFailedError,
} from "../lib/auth";
import { colors } from "../lib/colors";
import { textDir, useIsRTL } from "../lib/direction";
import { fonts } from "../lib/fonts";
import { t } from "../lib/i18n";
import { typography } from "../lib/tokens";
import {
  type AuthenticatorCode,
  AuthenticatorCodeField,
  authenticatorCodeProblem,
  NO_CODE,
} from "./AuthenticatorCodeField";
import { OnboardingAction, OnboardingIntro } from "./Onboarding";

// AuthScreen opens a new step for the first, and has its own words for the others.
const FOR_AUTH_SCREEN = new Set(["mfa_required", "account_disabled", "account_deletion_expired"]);

/**
 * The code that an account with two-step verification wants after a sign-in.
 * AuthScreen (app/onboarding/auth.tsx) shows it in place of its choices or its
 * email form, inside its own ScrollView, so there is none here.
 */
export function SecondStep(props: {
  step: SecondStepError;
  /** Any sign-in on the screen is running. */
  busy: boolean;
  /** AuthScreen's busy wrapper: one request at a time across the whole screen. */
  run: (task: () => Promise<void>) => Promise<void>;
  onSignedIn: (user: SessionUser) => Promise<void>;
  /** This sign-in is over: they took it back, or it lapsed and `reason` says so. */
  onLeave: (reason?: string) => void;
  /** A failure that ends the step and that AuthScreen words. */
  onFailure: (err: unknown) => void;
  focusInput: (input: TextInputInstance | null) => void;
  blurInput: (input: TextInputInstance | null) => void;
}) {
  const isRTL = useIsRTL();
  const [code, setCode] = useState<AuthenticatorCode>(NO_CODE);
  const [error, setError] = useState<{ text: string; field?: boolean } | null>(null);

  // The step stays open only while another try can still finish this sign-in.
  function show(err: unknown) {
    // "Cancel" on the different-account question is their answer, not a failure.
    if (isCancellation(err)) return props.onLeave();
    if (!(err instanceof SignInFailedError)) return props.onFailure(err);
    const reason = err instanceof EmailAuthError ? err.reason : "";
    const status = err.stage === "server" ? Number(err.detail) : 0;
    if (reason === "mfa_invalid_code") {
      setCode((current) => ({ ...current, value: "" }));
      setError({ text: accountFailureText(err), field: true });
    } else if (FOR_AUTH_SCREEN.has(reason) || err instanceof InstallRetiredError) {
      setCode(NO_CODE);
      props.onFailure(err);
    } else if (err.stage === "token_expired" || (status >= 400 && status < 500 && status !== 429)) {
      // Too much time has passed, or the password has changed.
      props.onLeave(t("security.startAgain"));
    } else {
      // Too many tries, no connection, a busy server.
      setError({ text: accountFailureText(err) });
    }
  }

  async function submit() {
    if (props.busy) return;
    const missing = authenticatorCodeProblem(code);
    if (missing) return setError({ text: missing, field: true });
    await props.run(async () => {
      setError(null);
      try {
        await props.onSignedIn(await props.step.finish(code.value.trim()));
      } catch (err) {
        show(err);
      }
    });
  }

  return (
    <>
      <OnboardingIntro
        title={t("security.secondStep")}
        description={t("security.secondStepBody")}
      />
      <AuthenticatorCodeField
        code={code}
        onChange={(next) => {
          setCode(next);
          setError(null);
        }}
        onSubmit={() => void submit()}
        disabled={props.busy}
        error={error?.field ? error.text : null}
        focus
        focusInput={props.focusInput}
        blurInput={props.blurInput}
      />
      {error && !error.field ? (
        <Text style={[styles.error, textDir(isRTL)]} accessibilityLiveRegion="polite">
          {error.text}
        </Text>
      ) : null}
      <OnboardingAction
        label={t("auth.email.signIn.submit")}
        onPress={() => void submit()}
        loading={props.busy}
        disabled={props.busy}
      />
    </>
  );
}

const styles = StyleSheet.create({
  error: {
    ...typography.bodySm,
    fontFamily: fonts.sansMedium,
    color: colors.danger,
    marginBottom: 12,
  },
});
