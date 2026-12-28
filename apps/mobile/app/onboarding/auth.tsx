import { Ionicons } from "@expo/vector-icons";
import Constants from "expo-constants";
import { type Href, Stack, useFocusEffect, useIsFocused, useRouter } from "expo-router";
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
import { LoadingIndicator } from "../../components/LoadingIndicator";
import { GoogleGIcon } from "../../components/GoogleGIcon";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { EmailAuthFlow } from "../../components/EmailAuthFlow";
import { NinjaIcon } from "../../components/NinjaIcon";
import { OnboardingHeader, OnboardingIntro, onboardingStyles } from "../../components/Onboarding";
import { SecondStep } from "../../components/SecondStep";
import { recoverAllVaults, type RecoveryProgress } from "../../lib/recovery";
import { RestoreProgress, restoreProgressLabel } from "../../components/RestoreProgress";
import { useToast } from "../../components/Toast";
import { reconcileVaultRegistrations } from "../../lib/sync/reconcile";
import {
  applyForCurrentSession,
  captureCurrentSession,
  type DifferentAccountChoice,
  type DifferentAccountPromptArgs,
  type EmailFlowPending,
  InstallRetiredError,
  isAppleSignInAvailable,
  isCancellation,
  isGoogleSignInAvailable,
  readEmailFlowPending,
  refreshAppleSignInAvailability,
  resetRetiredInstall,
  SecondStepError,
  type SessionUser,
  signInWithApple,
  signInWithGoogle,
  SignInFailedError,
} from "../../lib/auth";
import {
  hasPendingRestore,
  parseProfileSignInAccountId,
  parseSignInReturnTarget,
  pendingSignInDestination,
  redirectedSignInRoute,
  rememberGoldSignInReturn,
  type SignInReturnTarget,
} from "../../lib/sign-in-destination";
import { queueCrashReport } from "../../lib/crash-report";
import { connectionFailureText } from "../../lib/account-rules";
import { colors } from "../../lib/colors";
import { usePrimary } from "../../lib/primary-theme";
import { getAppMeta, getLocalSelf, isUnregisteredSetupVaultEmpty, setAppMeta } from "../../lib/db";
import { getActiveVaultIdSyncMaybe, setActiveVaultId } from "../../lib/db-tx";
import { applyVaultCurrency } from "../../lib/currency";
import type { PhoneOnlyWork } from "../../lib/account-deletion-backup";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../../lib/direction";
import { fonts, sansLineHeight } from "../../lib/fonts";
import { t } from "../../lib/i18n";
import { radius, TOUCH_MIN } from "../../lib/tokens";
import { useOnboardingKeyboardScroll } from "../../lib/use-onboarding-keyboard-scroll";

// Onboarding step 2 — auth choice. Sits BEFORE the name/shop form so the
// Google handshake (and the email it returns) can inform the next screen's
// header ("Signed in as ahmad@gmail.com"). Both branches end at
// /onboarding/profile.
//
// Error UX:
//   - User-cancelled Google sheet → silent (stay on screen, no error)
//   - Expo Go (no native module) → inline hint under the Google card
//     telling them to continue in ninja mode for now
//   - Any other Google error or backend rejection → inline error under
//     the Google card. NEVER a toast — toasts are dismissable and easily
//     missed when the user is figuring out a new screen.
//
// Under the two provider cards, on both platforms, a quieter outlined option:
// "Continue with email", Kaata's own accounts (docs/kaata-accounts.md). It
// pushes a separate native email screen over the choices. Its first-step iOS
// swipe returns to these cards instead of popping sign-in all the way home.
// components/EmailAuthFlow stays inside the KeyboardAvoidingView + ScrollView;
// hardware/on-screen Back retraces its steps before leaving. /sign-in?mode=email
// retains the choices beneath it, as does a code step the app was killed on.
// The code is in the inbox; Android often kills the app while they read it.
// Play's review instructions name "Continue with email": keep it visible.
//
// An account with two-step verification wants a code after any of the three.
// components/SecondStep takes the place of the choices or the email form, which
// stay mounted but hidden, so Back finds what was typed.

const IS_EXPO_GO = Constants.executionEnvironment === "storeClient";

/**
 * Turn a sign-in failure into something the shopkeeper — and the person
 * standing next to them trying to help — can actually act on.
 *
 * Every failure used to render "Sign-in didn't work. Try again." with the
 * cause going only to a console.warn. A phone that failed in the field gave
 * the operator nothing: no stage, no status, nothing to read out. Now the
 * message names the leg that broke, and carries a short code in parentheses
 * (e.g. "server 503", "timeout") that can be relayed verbatim.
 *
 * A retired install (InstallRetiredError, HTTP 410) is the exception: it gets
 * its own explanation and no code, because nothing about it is transient and
 * "try again" would be a lie. `retired` tells the screen to offer the reset.
 */
function describeSignInFailure(err: unknown): {
  text: string;
  retired: boolean;
  /** A known state, not a fault: nothing to report. */
  known: boolean;
} {
  const reason = err instanceof Error && "reason" in err ? err.reason : null;
  if (reason === "account_deletion_expired") {
    return { text: t("auth.error.accountDeletionExpired"), retired: false, known: true };
  }
  if (reason === "account_disabled") {
    return { text: t("auth.error.accountDisabled"), retired: false, known: true };
  }
  if (err instanceof SignInFailedError) {
    // InstallRetiredError is a SignInFailedError ("server 410"), so it is told
    // apart inside this branch, before the generic server copy.
    if (err instanceof InstallRetiredError) {
      return { text: t("account.retired.body"), retired: true, known: true };
    }
    // The token or code went stale while the different-account question was
    // up; nothing was changed. Not a fault, and "try again" is the whole fix.
    if (err.stage === "token_expired") {
      return { text: t("auth.error.tokenExpired"), retired: false, known: true };
    }
    const connection = connectionFailureText(err);
    if (connection) return { text: connection, retired: false, known: false };
    if (err.stage === "server" && err.detail === "apple_unavailable") {
      return { text: t("auth.error.appleUnavailable"), retired: false, known: true };
    }
    const hint =
      err.stage === "play_services"
        ? t("onboardingMode.signInFailed.playServices")
        : err.stage === "timeout" || err.stage === "network"
          ? t("onboardingMode.signInFailed.network")
          : t("onboardingMode.signInFailed");
    return { text: `${hint} (${err.code})`, retired: false, known: false };
  }
  return { text: t("onboardingMode.signInFailed"), retired: false, known: false };
}

/**
 * Send the failure home. The crash-report pipeline already exists (queued
 * locally, flushed opportunistically) but auth never used it, so a sign-in
 * that failed on someone else's phone left ZERO remote evidence — the exact
 * situation that made this bug un-diagnosable. Best-effort and non-blocking.
 */
function reportSignInFailure(provider: "google" | "apple" | "email", err: unknown): void {
  const code = err instanceof SignInFailedError ? err.code : "unknown";
  const message = err instanceof Error ? err.message : String(err);
  console.warn(`[onboarding/auth] ${provider} sign-in failed [${code}]`, err);
  void queueCrashReport({
    kind: "js",
    stage: "signin",
    name: `${provider}:${code}`,
    message: message.slice(0, 500),
  }).catch(() => {});
}

type SwitchQuestion = DifferentAccountPromptArgs & {
  resolve: (choice: DifferentAccountChoice) => void;
  // Undefined is the first question. Null means we couldn't check the phone.
  warning?: PhoneOnlyWork | null;
};

function switchDescription(question: SwitchQuestion) {
  const { warning } = question;
  if (warning === undefined) {
    return t("account.differentAccount.body", {
      oldEmail: question.cachedEmail ? ltrIsolate(question.cachedEmail) : "—",
      newEmail: question.newEmail ? ltrIsolate(question.newEmail) : "—",
    });
  }
  let summary = t("account.differentAccount.unchecked");
  if (warning) {
    const { count, names } = warning;
    const name = (index: number) =>
      bidiIsolate(names[index] || t("account.differentAccount.unnamed"));
    const where =
      names.length > 2
        ? t("account.differentAccount.more", {
            first: name(0),
            more: ltrIsolate(String(names.length - 1)),
          })
        : names.length === 2
          ? t("account.differentAccount.two", { first: name(0), second: name(1) })
          : name(0);
    summary = t(count === 1 ? "account.differentAccount.one" : "account.differentAccount.many", {
      count: ltrIsolate(String(count)),
      where,
    });
  }
  return summary + "\n\n" + t("account.differentAccount.loss");
}

export default function OnboardingAuthScreen() {
  return <AuthScreen />;
}

export { parseProfileSignInAccountId };

export function AuthScreen({
  redirected = false,
  initialMode = "providers",
  emailRoute = false,
  providerReady = true,
  profileAccountId,
  returnTo,
}: {
  redirected?: boolean;
  /** "email": open straight on the email flow (/sign-in?mode=email). */
  initialMode?: "providers" | "email";
  /** A native screen pushed over the provider selector, preserving its context. */
  emailRoute?: boolean;
  /** Direct/cold entry rebuilds the selector beneath the email route first. */
  providerReady?: boolean;
  /** Profile selected before the signed-out viewer opened sign-in. */
  profileAccountId?: string;
  returnTo?: SignInReturnTarget;
}) {
  const primary = usePrimary();
  const router = useRouter();
  const isFocused = useIsFocused();
  const isRTL = useIsRTL();
  const toast = useToast();
  // A redirected sign-in restores the account's kaatas before it returns;
  // show that instead of a frozen card (audit #2).
  const [restoring, setRestoring] = useState<RecoveryProgress | "start" | null>(null);
  // A connection failure must not make a configured provider disappear.
  const [appleAvailable, setAppleAvailable] = useState(isAppleSignInAvailable);
  useEffect(() => {
    if (Platform.OS === "ios") return;
    let alive = true;
    refreshAppleSignInAvailability()
      .then((ok) => {
        if (alive) setAppleAvailable(ok);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  // WHICH sign-in is mid-handshake (null = idle). Every control disables
  // while one runs, but only the tapped one shows the spinner — a shared
  // boolean used to put a spinner on BOTH cards at once. "reset" = the
  // retired-install reset below is erasing; everything disables.
  const [busy, setBusy] = useState<
    null | "google" | "apple" | "email" | "reset" | "back" | "offline"
  >(null);
  const [error, setError] = useState<string | null>(null);
  // The last failure was a retired install: offer "Reset this phone".
  const [retired, setRetired] = useState(false);
  const [restoreRequired, setRestoreRequired] = useState(false);
  // The code after signing in. It holds the sign-in it belongs to, so it goes
  // as soon as the step is left.
  const [second, setSecond] = useState<{
    provider: "google" | "apple" | "email";
    step: SecondStepError;
  } | null>(null);
  useEffect(() => {
    if (!isFocused || redirected || emailRoute) return;
    let active = true;
    void getAppMeta("account_id")
      .then((id) => hasPendingRestore(getAppMeta, id))
      .then((pending) => {
        if (active) setRestoreRequired(pending);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [isFocused, redirected, emailRoute]);
  const profileTarget = redirected ? parseProfileSignInAccountId(profileAccountId) : undefined;
  const goldTarget = redirected && !profileTarget ? parseSignInReturnTarget(returnTo) : undefined;
  const providerRoute: Href = redirected
    ? redirectedSignInRoute(profileTarget, goldTarget)
    : "/onboarding/auth";
  const inEmailMode = emailRoute;
  // Native swipe is available at the first form. Deeper steps use the flow's
  // Back handler, which also cancels a pending code when leaving its step.
  const [emailCanGoBack, setEmailCanGoBack] = useState(false);
  const [resumeChecked, setResumeChecked] = useState(!emailRoute);
  // A code step to reopen (see the effect below), or null.
  const [resume, setResume] = useState<EmailFlowPending | null>(null);
  // The email flow's own one-step Back; false at its first step.
  const emailBackRef = useRef<(() => boolean) | null>(null);
  const { scrollProps, focusInput, blurInput } = useOnboardingKeyboardScroll();

  const busyRef = useRef(false);
  const blankSetupVault = useRef<string | null>(null);
  const emailOpenedRef = useRef(false);
  const focusedRef = useRef(isFocused);
  focusedRef.current = isFocused;
  const decisionRef = useRef<SwitchQuestion | null>(null);
  const [decision, setDecision] = useState<SwitchQuestion | null>(null);
  const showLossWarning = decision?.warning !== undefined;
  const checking = useRef(false);
  const [resetConfirm, setResetConfirm] = useState(false);
  useEffect(() => () => {
    decisionRef.current?.resolve("cancel");
    decisionRef.current = null;
  }, []);
  // Ignore a late database read or a tap belonging to the previous question.
  const showQuestion = (next: SwitchQuestion | null) => {
    checking.current = false;
    decisionRef.current = next;
    setDecision(next);
  };
  const decide = (choice: DifferentAccountChoice) => {
    if (!decision || decisionRef.current !== decision) return;
    showQuestion(null);
    decision.resolve(choice);
  };
  const promptDifferentAccount = (args: DifferentAccountPromptArgs) =>
    new Promise<DifferentAccountChoice>((resolve) => {
      decisionRef.current?.resolve("cancel");
      showQuestion({ ...args, resolve });
    });
  const startFresh = async () => {
    if (!decision || decisionRef.current !== decision || checking.current) return;
    if (decision.warning !== undefined) return decide("wipe");
    checking.current = true;
    let warning: PhoneOnlyWork | null;
    try {
      const { phoneOnlyWork } = await import("../../lib/account-deletion-backup");
      warning = await phoneOnlyWork();
    } catch {
      warning = null;
    }
    if (decisionRef.current !== decision) return;
    if (warning?.count === 0) return decide("wipe");
    showQuestion({ ...decision, warning });
  };

  // An emailed code the user went to fetch: Android often kills the app while
  // they read their mail, so for the code's 15 minutes the email flow reopens
  // on its code step. A setup code (a first password from Account settings)
  // belongs to that screen, not this one.
  useEffect(() => {
    let cancelled = false;
    if (!emailRoute && initialMode === "email") {
      openEmailMode();
      return;
    }
    void readEmailFlowPending()
      .then((pending) => {
        if (cancelled) return;
        const resumable = pending?.purpose === "setup" ? null : pending;
        if (emailRoute) {
          // The email route can mount before it receives focus. Its form still
          // needs the result of this one-time read when it becomes visible.
          if (resumable) {
            setEmailCanGoBack(true);
            setResume(resumable);
          }
          setResumeChecked(true);
        } else if (resumable && focusedRef.current) {
          openEmailMode();
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        console.warn("[auth] could not read the pending email step", err);
        if (emailRoute) setResumeChecked(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  function openEmailMode() {
    if (busyRef.current || emailOpenedRef.current) return;
    emailOpenedRef.current = true;
    setError(null);
    setRetired(false);
    router.push({
      pathname: "/auth/email",
      params: {
        redirected: redirected ? "1" : "0",
        ...(profileTarget ? { profileAccountId: profileTarget } : {}),
        ...(goldTarget ? { returnTo: goldTarget } : {}),
      },
    });
  }

  // Back to the provider choices. Only ever from a first step: Back leaves a
  // code step through the flow itself, which forgets it (a cancel), so this
  // never touches a pending code, not even Account settings' own.
  function leaveEmailMode() {
    Keyboard.dismiss();
    router.dismissTo(providerRoute);
  }

  // One step back through the email flow, then out of it.
  function emailBack() {
    if (emailBackRef.current?.()) return;
    leaveEmailMode();
  }

  async function backToCalendar() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy("back");
    try {
      await setAppMeta("onboarding_step", "calendar");
      if (focusedRef.current) router.replace("/onboarding/calendar");
    } catch {
      if (focusedRef.current) setError(t("entry.saveFailed"));
    } finally {
      busyRef.current = false;
      if (focusedRef.current) setBusy(null);
    }
  }

  // Android's back button walks the email flow instead of leaving the screen.
  useFocusEffect(
    useCallback(() => {
      focusedRef.current = true;
      if (!emailRoute) {
        emailOpenedRef.current = false;
        const sub = !redirected
          ? BackHandler.addEventListener("hardwareBackPress", () => {
              void backToCalendar();
              return true;
            })
          : null;
        return () => {
          focusedRef.current = false;
          sub?.remove();
        };
      }
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        if (!busyRef.current && resumeChecked) emailBack();
        return true;
      });
      return () => {
        focusedRef.current = false;
        sub.remove();
      };
      // emailBack reads a ref and the screen's stable context.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [emailRoute, redirected, resumeChecked]),
  );

  // Back to where this sign-in began, with the reason when it lapsed.
  function leaveSecondStep(reason: string | null = null) {
    Keyboard.dismiss();
    setSecond(null);
    setError(reason);
  }

  // The latest handler runs first, so this one goes before the one above.
  useFocusEffect(
    useCallback(() => {
      if (!second) return;
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        if (!busyRef.current) leaveSecondStep();
        return true;
      });
      return () => sub.remove();
      // leaveSecondStep only sets state.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [second]),
  );

  function replaceAuthRoute(destination: Href) {
    // Replace the selector too, as the original single auth route did. Leaving
    // it below a successful invite/restore would make Back reopen sign-in.
    if (emailRoute) router.dismissTo(providerRoute);
    router.replace(destination);
  }

  async function rememberBlankSetupVault() {
    const id = getActiveVaultIdSyncMaybe();
    // Signing in can register the setup book before cloud recovery starts.
    blankSetupVault.current = null;
    if (id && (await isUnregisteredSetupVaultEmpty(id).catch(() => false))) {
      blankSetupVault.current = id;
    }
  }

  // All providers, including a sign-in opened by an invitation, enter the
  // same recovery screen before setup can create a second, empty ledger.
  async function completeSignIn(user: SessionUser, method: "google" | "apple" | "email") {
    await setAppMeta("onboarding_auth_method", method);
    // Stash the provider-returned display name + email for the profile
    // screen's "Signed in as X" subtitle. The name is NOT prefilled into
    // the actual name input (per UX call: the formal/legal name isn't the
    // shop persona).
    if (user.name) await setAppMeta("onboarding_pending_name", user.name);
    if (user.email) await setAppMeta("onboarding_pending_email", user.email);
    // BUG-1: the account-level phone (saved on a prior device, returned by
    // /v1/auth/google) — stash it so the profile screen can prefill it like
    // the name. Google itself never provides a phone; this is the only source.
    if (user.phone) await setAppMeta("onboarding_pending_phone", user.phone);
    const accountId = await getAppMeta("account_id");
    const hadSelf = await getLocalSelf();
    if (!hadSelf || (await hasPendingRestore(getAppMeta, accountId))) {
      if (!focusedRef.current) return;
      if (goldTarget && accountId) {
        const session = await captureCurrentSession();
        if (session.accountId !== accountId || !focusedRef.current) return;
        await applyForCurrentSession(session, () =>
          rememberGoldSignInReturn(setAppMeta, accountId).catch(() => {}),
        );
      }
      if (!focusedRef.current) return;
      replaceAuthRoute(
        profileTarget
          ? { pathname: "/onboarding/restore", params: { profileAccountId: profileTarget } }
          : "/onboarding/restore",
      );
      return;
    }
    const session = redirected ? await captureCurrentSession() : undefined;
    if (session) {
      // A phone with its own ledger keeps working even during a sync outage.
      const previousVault = getActiveVaultIdSyncMaybe();
      const preferAnotherVault =
        previousVault &&
        previousVault === blankSetupVault.current &&
        !profileTarget &&
        !(await pendingSignInDestination(getAppMeta, true))
          ? previousVault
          : undefined;
      setRestoring("start");
      let result: Awaited<ReturnType<typeof recoverAllVaults>>;
      try {
        await reconcileVaultRegistrations().catch(() => undefined);
        result = await recoverAllVaults({
          preferAnotherVault,
          onProgress: (next) => {
            if (focusedRef.current) setRestoring(next);
          },
        });
      } finally {
        setRestoring(null);
      }
      await applyForCurrentSession(session, async () => {
        const openRestored =
          preferAnotherVault &&
          result.activeVaultId &&
          result.activeVaultId !== previousVault &&
          !(await pendingSignInDestination(getAppMeta, true));
        const nextVault = openRestored ? result.activeVaultId : previousVault;
        if (nextVault) {
          if (getActiveVaultIdSyncMaybe() !== nextVault) await setActiveVaultId(nextVault);
          await applyVaultCurrency(nextVault);
        }
        await setAppMeta("onboarding_step", "done");
      });
      toast.push(
        result.failed.length
          ? t(
              result.failed.some((failure) => failure.vaultId === "*")
                ? "menu.account.signIn.partialToast"
                : "restore.toast.partialVaults",
              { count: result.failed.length },
            )
          : t("menu.account.signIn.toast"),
        result.failed.length ? "error" : "success",
      );
    }
    if (!focusedRef.current) return;
    const pending = await pendingSignInDestination(getAppMeta, true);
    if (!focusedRef.current) return;
    if (pending) {
      if (pending.consume) await setAppMeta(pending.consume, "");
      replaceAuthRoute(pending.route);
    } else if (profileTarget) {
      if (emailRoute) router.dismissTo(providerRoute);
      router.dismissTo({
        pathname: "/people/[accountId]",
        params: { accountId: profileTarget },
      });
    } else if (goldTarget && session) {
      await applyForCurrentSession(session, async () => {
        if (!focusedRef.current) return;
        if (emailRoute) router.dismissTo(providerRoute);
        router.dismissTo(goldTarget);
      });
    } else if (redirected) {
      router.dismissTo("/");
    } else {
      replaceAuthRoute("/onboarding/restore");
    }
  }

  const googleAvailable = isGoogleSignInAvailable();

  function showSignInFailure(provider: "google" | "apple" | "email", err: unknown) {
    if (err instanceof SecondStepError) {
      // Not a failure: the account wants a code as well.
      Keyboard.dismiss();
      setSecond({ provider, step: err });
      return;
    }
    if (provider === "apple") setAppleAvailable(isAppleSignInAvailable());
    const failure = describeSignInFailure(err);
    setError(failure.text);
    setRetired(failure.retired);
    // A retired install is a known state with its own way out, not a failure
    // to diagnose — and the server discards a retired install's reports anyway.
    // A stale token is the user's pause, not a fault either.
    if (!failure.known) reportSignInFailure(provider, err);
  }

  async function onSignIn() {
    if (busyRef.current) return;
    busyRef.current = true;
    setError(null);
    setRetired(false);
    setBusy("google");
    try {
      if (redirected) await rememberBlankSetupVault();
      const user = await signInWithGoogle(promptDifferentAccount);
      await completeSignIn(user, "google");
    } catch (err) {
      if (isCancellation(err)) return; // user-cancelled → silent
      if (IS_EXPO_GO) {
        setError(t("onboardingMode.expoGoHint"));
      } else {
        showSignInFailure("google", err);
      }
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  async function onAppleSignIn() {
    if (busyRef.current) return;
    busyRef.current = true;
    setError(null);
    setRetired(false);
    setBusy("apple");
    try {
      if (redirected) await rememberBlankSetupVault();
      const user = await signInWithApple(promptDifferentAccount);
      await completeSignIn(user, "apple");
    } catch (err) {
      if (isCancellation(err)) return; // user-cancelled → silent
      showSignInFailure("apple", err);
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  // The email flow's requests run through the same gate as the two cards, so
  // only one sign-in is ever in flight. The flow handles its own outcome:
  // completeSignIn on success, its own words for the server's refusals, and
  // showSignInFailure("email", …) for everything else.
  async function runEmail(task: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setError(null);
    setRetired(false);
    setBusy("email");
    try {
      if (redirected) await rememberBlankSetupVault();
      await task();
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  // Retired install only: the erase runs from the destructive confirmation,
  // never from the error itself. Then land exactly where a completed account
  // deletion lands (app/account.tsx) — the wipe rebuilt an empty schema under
  // a fresh install id, so this phone is a new install now.
  async function onConfirmReset() {
    if (busyRef.current) return;
    busyRef.current = true;
    setResetConfirm(false);
    setBusy("reset");
    try {
      await resetRetiredInstall();
      replaceAuthRoute("/onboarding");
    } catch (err) {
      console.warn("[onboarding/auth] resetRetiredInstall failed", err);
      setError(t("account.retired.failed"));
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  async function onStayOffline() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy("offline");
    setError(null);
    try {
      // A stale tap or Back from reauthentication must not skip a pending restore.
      if (await hasPendingRestore(getAppMeta, await getAppMeta("account_id"))) {
        if (focusedRef.current) replaceAuthRoute("/onboarding/restore");
        return;
      }
      await setAppMeta("onboarding_auth_method", "offline");
      // Remove a previous provider identity before the offline profile opens.
      await setAppMeta("onboarding_pending_name", "");
      await setAppMeta("onboarding_pending_email", "");
      await setAppMeta("onboarding_pending_phone", "");
      await setAppMeta("onboarding_step", "profile");
      if (focusedRef.current) replaceAuthRoute("/onboarding/profile");
    } catch {
      if (focusedRef.current) setError(t("entry.saveFailed"));
    } finally {
      busyRef.current = false;
      if (focusedRef.current) setBusy(null);
    }
  }

  // The last failure, under whichever sign-in produced it, plus the retired
  // install's way out.
  const failureNotice = (
    <>
      {error ? (
        <Text style={[styles.errorText, textDir(isRTL)]} accessibilityLiveRegion="polite">
          {error}
        </Text>
      ) : null}
      {retired ? (
        <Pressable
          onPress={() => setResetConfirm(true)}
          disabled={busy !== null}
          accessibilityRole="button"
          accessibilityLabel={t("account.retired.reset")}
          accessibilityState={{ disabled: busy !== null, busy: busy === "reset" }}
          style={({ pressed }) => [
            styles.resetButton,
            pressed && { backgroundColor: colors.bgMuted },
            busy !== null && busy !== "reset" && { opacity: 0.5 },
          ]}
        >
          {busy === "reset" ? (
            <LoadingIndicator color={colors.danger} />
          ) : (
            <Text style={styles.resetButtonText}>{t("account.retired.reset")}</Text>
          )}
        </Pressable>
      ) : null}
    </>
  );

  // Keep platform order, branding and busy indicators identical on the
  // selector and when someone returns to their provider from password reset.
  const availableProviders = (
    Platform.OS === "ios" ? (["apple", "google"] as const) : (["google", "apple"] as const)
  ).filter((provider) => (provider === "google" ? googleAvailable : appleAvailable));
  const providerButtons = availableProviders.length
    ? availableProviders.map((provider, idx) => {
        const isGoogle = provider === "google";
        const signIn = isGoogle ? onSignIn : onAppleSignIn;
        const spinning = busy === provider;
        return (
          <View key={provider}>
            {idx > 0 ? <View style={styles.gap} /> : null}
            <Pressable
              onPress={
                inEmailMode
                  ? () => {
                      if (busyRef.current || !focusedRef.current) return;
                      Keyboard.dismiss();
                      return signIn();
                    }
                  : signIn
              }
              disabled={busy !== null}
              accessibilityRole="button"
              accessibilityState={{ disabled: busy !== null, busy: spinning }}
              accessibilityLabel={t(
                isGoogle ? "onboardingMode.google.title" : "onboardingMode.apple.title",
              )}
              style={({ pressed }) => [
                styles.card,
                rowDir(isRTL),
                isGoogle ? styles.cardGoogle : styles.cardPrimary,
                pressed && { opacity: 0.85 },
                busy !== null && !spinning && { opacity: 0.5 },
              ]}
            >
              <View style={styles.cardIcon}>
                {spinning ? (
                  <LoadingIndicator color={isGoogle ? colors.textEmphasis : colors.textInverted} />
                ) : isGoogle ? (
                  <GoogleGIcon size={20} />
                ) : (
                  <Ionicons name="logo-apple" size={22} color={colors.textInverted} />
                )}
              </View>
              <Text
                style={[styles.cardTitle, !isGoogle && styles.cardTitlePrimary, textDir(isRTL)]}
              >
                {t(isGoogle ? "onboardingMode.google.title" : "onboardingMode.apple.title")}
              </Text>
            </Pressable>
          </View>
        );
      })
    : null;

  const providerChoices = (
    <>
      <OnboardingIntro
        title={t(redirected ? "auth.redirect.title" : "onboardingMode.title")}
        description={t(redirected ? "auth.redirect.subtitle" : "onboardingMode.subtitle")}
      />

      {/* Two clearly separate offers, each explained ONCE. The backup
          sentence used to be repeated verbatim on the Google and Apple
          cards, which read as two different deals and buried the actual
          choice (account vs no account) under three look-alike blocks. */}
      <Text style={[styles.groupLabel, textDir(isRTL)]}>{t("onboardingMode.account.label")}</Text>
      <Text style={[styles.groupBody, textDir(isRTL)]}>{t("onboardingMode.account.body")}</Text>

      {providerButtons}

      {/* Kaata's own accounts, on both platforms: outlined and flat, so it
          reads as the quieter third way in under the two provider cards. */}
      <View style={styles.gap} />
      <Pressable
        onPress={openEmailMode}
        disabled={busy !== null}
        accessibilityRole="button"
        accessibilityLabel={t("onboardingMode.email.title")}
        accessibilityState={{ disabled: busy !== null }}
        style={({ pressed }) => [
          styles.card,
          rowDir(isRTL),
          styles.cardOutlined,
          pressed && { opacity: 0.85 },
          busy !== null && { opacity: 0.5 },
        ]}
      >
        <View style={styles.cardIcon}>
          <Ionicons name="mail-outline" size={20} color={colors.textEmphasis} />
        </View>
        <Text style={[styles.cardTitle, textDir(isRTL)]}>{t("onboardingMode.email.title")}</Text>
      </Pressable>

      {failureNotice}

      {/* Hard break between the two offers — ninja mode is not a
          third sign-in provider, and stacking it flush under the provider
          cards made it read like one. */}
      {!redirected && !restoreRequired ? (
        <>
          <View style={styles.divider} />

          <Text style={[styles.groupLabel, textDir(isRTL)]}>
            {t("onboardingMode.offline.label")}
          </Text>
          <Text style={[styles.groupBody, textDir(isRTL)]}>{t("onboardingMode.offline.body")}</Text>

          <Pressable
            onPress={onStayOffline}
            disabled={busy !== null}
            accessibilityRole="button"
            accessibilityLabel={t("onboardingMode.offline.title")}
            accessibilityState={{ disabled: busy !== null, busy: busy === "offline" }}
            style={({ pressed }) => [
              styles.card,
              rowDir(isRTL),
              styles.cardGhost,
              pressed && { opacity: 0.85 },
              busy !== null && { opacity: 0.5 },
            ]}
          >
            <View style={styles.cardIcon}>
              {busy === "offline" ? (
                <LoadingIndicator color={colors.textEmphasis} />
              ) : (
                <NinjaIcon size={30} />
              )}
            </View>
            <Text style={[styles.cardTitle, textDir(isRTL)]}>
              {t("onboardingMode.offline.title")}
            </Text>
          </Pressable>
          <View style={[styles.ninjaWarning, rowDir(isRTL)]}>
            <Ionicons name="warning-outline" size={18} color={colors.textDefault} />
            <Text style={[styles.ninjaWarningText, textDir(isRTL)]}>
              {t("onboardingMode.offline.warning")}
            </Text>
          </View>
        </>
      ) : null}
    </>
  );

  return (
    <SafeAreaView style={onboardingStyles.screen}>
      {emailRoute ? (
        <Stack.Screen
          options={{
            gestureEnabled:
              providerReady && resumeChecked && busy === null && !emailCanGoBack && !second,
          }}
        />
      ) : redirected ? (
        // Always there: options outlive the element that set them.
        <Stack.Screen options={{ gestureEnabled: !second }} />
      ) : null}
      <OnboardingHeader
        disabled={busy !== null || !resumeChecked}
        onBack={() => {
          if (busyRef.current || !resumeChecked) return;
          if (second) leaveSecondStep();
          else if (inEmailMode) emailBack();
          else if (!redirected) void backToCalendar();
          else if (router.canGoBack()) router.back();
          else router.replace("/");
        }}
      />
      <KeyboardAvoidingView
        style={styles.flex}
        // Android draws edge-to-edge, so the window never shrinks for the
        // keyboard: without this the email flow's fields and button sit under
        // it. Inert on iOS, whose ScrollView insets compensate (see the hook);
        // enabled there it would compensate twice.
        behavior="height"
        enabled={Platform.OS === "android"}
      >
        <ScrollView
          {...scrollProps}
          style={styles.flex}
          contentContainerStyle={onboardingStyles.content}
          showsVerticalScrollIndicator={false}
        >
          {restoring ? (
            <View style={styles.restoring}>
              <RestoreProgress
                fraction={restoring === "start" ? undefined : restoring.fraction}
                label={
                  restoring === "start"
                    ? t("restoreProgress.preparing")
                    : restoreProgressLabel(restoring)
                }
                isRTL={isRTL}
              />
            </View>
          ) : null}
          {second ? (
            <SecondStep
              step={second.step}
              busy={busy !== null}
              run={runEmail}
              onSignedIn={async (user) => {
                await completeSignIn(user, second.provider);
                // This page is closing, and the choices would flash up on the
                // way. Under another screen it stays, so there they come back.
                if (!focusedRef.current) setSecond(null);
              }}
              onLeave={leaveSecondStep}
              onFailure={(err) => {
                leaveSecondStep();
                showSignInFailure(second.provider, err);
              }}
              focusInput={focusInput}
              blurInput={blurInput}
            />
          ) : null}
          <View collapsable={false} style={second ? styles.hidden : null}>
            {inEmailMode ? (
              resumeChecked ? (
                <EmailAuthFlow
                  key={resume ? `resume-${resume.sentAt}` : "fresh"}
                  entry={redirected ? "signin" : "signup"}
                  resume={resume}
                  returnTo={goldTarget}
                  isRTL={isRTL}
                  busy={busy !== null}
                  googleAvailable={googleAvailable && !IS_EXPO_GO}
                  focusInput={focusInput}
                  blurInput={blurInput}
                  run={runEmail}
                  onSignedIn={(user) => completeSignIn(user, "email")}
                  onFailure={(err) => showSignInFailure("email", err)}
                  onGoogle={onSignIn}
                  recoveryProviders={providerButtons}
                  onExit={leaveEmailMode}
                  promptDifferentAccount={promptDifferentAccount}
                  notice={failureNotice}
                  backRef={emailBackRef}
                  onCanStepBackChange={setEmailCanGoBack}
                />
              ) : (
                <LoadingIndicator color={primary.color} />
              )
            ) : (
              providerChoices
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
      <ConfirmDialog
        visible={decision !== null}
        // Changing the scrollable description restarts the destructive press guard.
        scrollable
        title={t(showLossWarning ? "account.differentAccount.warning" : "account.differentAccount.title")}
        description={decision ? switchDescription(decision) : ""}
        confirmLabel={t(showLossWarning ? "account.differentAccount.back" : "account.differentAccount.keep")}
        tertiaryLabel={t(showLossWarning ? "account.differentAccount.delete" : "account.differentAccount.wipe")}
        tertiaryDestructive
        cancelLabel={t("account.differentAccount.cancel")}
        onConfirm={() => {
          if (!decision || decisionRef.current !== decision) return;
          if (decision.warning === undefined) decide("keep");
          else showQuestion({ ...decision, warning: undefined });
        }}
        onTertiary={startFresh}
        onCancel={() => decide("cancel")}
      />
      <ConfirmDialog
        visible={resetConfirm}
        title={t("account.retired.confirm.title")}
        description={t("account.retired.confirm.body")}
        confirmLabel={t("account.retired.confirm.cta")}
        cancelLabel={t("common.cancel")}
        destructive
        onConfirm={onConfirmReset}
        onCancel={() => setResetConfirm(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  restoring: { marginBottom: 24 },
  hidden: { display: "none" },
  flex: { flex: 1 },
  gap: { height: 10 },
  // Group heading + its one-time explanation. No uppercase/tracking: letter-
  // spacing severs Arabic-script joining in the Dari labels.
  groupLabel: {
    fontSize: 13,
    fontFamily: fonts.sansSemi,
    color: colors.textEmphasis,
  },
  groupBody: {
    fontSize: 13,
    fontFamily: fonts.sansRegular,
    color: colors.textSubtle,
    lineHeight: sansLineHeight(13, 19),
    marginTop: 4,
    marginBottom: 14,
  },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.borderDefault,
    marginVertical: 24,
  },
  card: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 12,
    borderRadius: 12,
    paddingVertical: 12,
    paddingHorizontal: 16,
    minHeight: 52,
    borderWidth: 1,
  },
  cardPrimary: {
    backgroundColor: colors.providerApple,
    borderColor: colors.providerApple,
  },
  cardGhost: {
    backgroundColor: colors.bgDefault,
    borderColor: colors.borderDefault,
  },
  cardOutlined: {
    backgroundColor: colors.bgDefault,
    borderColor: colors.borderDefault,
  },
  cardGoogle: {
    backgroundColor: colors.bgDefault,
    borderColor: colors.borderDefault,
  },
  cardIcon: {
    width: 24,
    height: 24,
    alignItems: "center",
    justifyContent: "center",
  },
  cardTitle: {
    flexShrink: 1,
    fontSize: 14,
    fontFamily: fonts.sansSemi,
    color: colors.textEmphasis,
    lineHeight: sansLineHeight(14, 20),
  },
  cardTitlePrimary: { color: colors.textInverted },
  ninjaWarning: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    marginTop: 12,
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    backgroundColor: colors.bgMuted,
  },
  ninjaWarningText: {
    flex: 1,
    fontSize: 13,
    fontFamily: fonts.sansRegular,
    color: colors.textDefault,
    lineHeight: sansLineHeight(13, 19),
  },
  errorText: {
    fontSize: 12,
    fontFamily: fonts.sansMedium,
    color: colors.danger,
    marginTop: 8,
    textAlign: "center",
  },
  // Retired-install way out under the explanation. Red label like Account's
  // "Delete account" row; it only opens the destructive confirmation.
  resetButton: {
    alignSelf: "center",
    alignItems: "center",
    justifyContent: "center",
    minHeight: TOUCH_MIN,
    marginTop: 12,
    paddingHorizontal: 18,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: colors.borderDefault,
  },
  resetButtonText: {
    fontSize: 14,
    fontFamily: fonts.sansSemi,
    color: colors.danger,
    lineHeight: sansLineHeight(14, 20),
  },
});
