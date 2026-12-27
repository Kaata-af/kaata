// A signed-in fresh install cannot enter setup until its account has been
// checked. Recovery creates the self row before downloading the first kaata,
// so the account marker, not that row, owns a retry after interruption.
import { Ionicons } from "@expo/vector-icons";
import * as Network from "expo-network";
import { useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { AppState, BackHandler, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import {
  OnboardingAction,
  OnboardingHeader,
  OnboardingIntro,
  onboardingStyles,
} from "../../components/Onboarding";
import { RestoreProgress, restoreProgressLabel } from "../../components/RestoreProgress";
import { queuePendingToast } from "../../components/Toast";
import { requestImmediateCheckIn } from "../../lib/checkin-trigger";
import { colors } from "../../lib/colors";
import { getAppMeta, getLocalSelf, setAppMeta } from "../../lib/db";
import { rowDir, textDir, useIsRTL } from "../../lib/direction";
import { t } from "../../lib/i18n";
import {
  adoptAccountPhoneToSelf,
  applyForCurrentSession,
  applyForUnchangedLocalSession,
  captureCurrentSession,
  SessionChangedError,
  type SessionSnapshot,
} from "../../lib/auth";
import { recoverAllVaults, recoveryPendingKey, type RecoveryProgress } from "../../lib/recovery";
import { RestoreSessionExpiredError, RestoreTimeoutError } from "../../lib/restore";
import { readRestoreResumeState } from "../../lib/restore-resume";
import {
  parseProfileSignInAccountId,
  pendingSignInDestination,
  takeGoldSignInReturn,
} from "../../lib/sign-in-destination";
import { icon, typography } from "../../lib/tokens";
import { listVaults } from "../../lib/vault-api";

type Phase = (
  | { kind: "loading" }
  | { kind: "ready"; vaultIds: string[] }
  | { kind: "restoring" }
  | { kind: "error"; message: string; retryable: boolean; expired?: boolean }
) & {
  /** The kaata is known, and only its download waits for internet. */
  resumes?: boolean;
};

/** A restore that waits is tried again by itself, also when only the server was away. */
const RESUME_MS = 30_000;
/** Recovery reports each kaata by its message. In these the connection gave up. */
const CUT = /restore_timeout|vault_list_failed|network|timed out|abort/i;

export default function OnboardingRestoreScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ profileAccountId?: string }>();
  const profileTarget = parseProfileSignInAccountId(params.profileAccountId);
  const isFocused = useIsFocused();
  const focused = useRef(isFocused);
  focused.current = isFocused;
  const mounted = useRef(true);
  const probedSession = useRef<SessionSnapshot | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const isRTL = useIsRTL();
  const [phase, updatePhase] = useState<Phase>({ kind: "loading" });
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const setPhase = useCallback((next: Phase) => {
    phaseRef.current = next;
    updatePhase(next);
  }, []);
  // Bumped by the error screen's "Try again" — the probe effect keys on it.
  // Previously Try-again only set phase back to "loading" and NOTHING
  // re-ran the mount-only probe: an infinite spinner with force-quit as
  // the only way out.
  const [retryNonce, setRetryNonce] = useState(0);
  // Synchronous re-entry guard for the restore action — see entry/new.tsx.
  const restoringRef = useRef(false);
  // Route changes and recovery must not start together on a same-frame tap.
  const navigatingRef = useRef(false);
  const [navigating, setNavigating] = useState(false);
  // Live recovery progress for the determinate bar in the "restoring" phase.
  const [progress, setProgress] = useState<RecoveryProgress | null>(null);
  // Confirmation gate for "Start fresh" on the data-found screen — discarding
  // a found backup from this device shouldn't be a one-tap mistake.
  const [confirmFresh, setConfirmFresh] = useState(false);
  // A failed read must never enable the optional local-ledger actions.
  const [required, setRequired] = useState(true);
  const [cancelledDeletion, setCancelledDeletion] = useState(false);

  // A personal-file picker is a separate settings page. Returning from it
  // restores this choice without leaving a same-frame navigation lock behind.
  useEffect(() => {
    if (isFocused && !restoringRef.current) {
      navigatingRef.current = false;
      setNavigating(false);
    }
  }, [isFocused]);

  const retry = useCallback(() => {
    if (navigatingRef.current || restoringRef.current || phaseRef.current.kind !== "error") return;
    setPhase({ kind: "loading", resumes: phaseRef.current.resumes });
    // Re-run the probe; changing the phase alone cannot retry it.
    setRetryNonce((n) => n + 1);
  }, [setPhase]);

  // The account whose first restore found kaatas in the cloud.
  const found = useRef<string | null>(null);
  // A first restore that was interrupted goes on where it stopped, so it isn't
  // shown as an error. Only an expired sign-in needs the person first. While the
  // first piece is still downloading the phone has no trace of it, so there it
  // counts that a kaata was found and that the connection was cut.
  async function failed(failure: Phase, cut: boolean): Promise<Phase> {
    const accountId = probedSession.current?.accountId;
    if (!accountId || (failure.kind === "error" && failure.expired)) return failure;
    if (cut && found.current === accountId) return { ...failure, resumes: true };
    const state = await readRestoreResumeState(accountId).catch(() => null);
    return state ? { ...failure, resumes: true } : failure;
  }

  const network = Network.useNetworkState();
  const offline = network.isConnected === false || network.isInternetReachable === false;
  const offlineNow = useRef(offline);
  offlineNow.current = offline;
  const wasOffline = useRef(false);
  const waiting = isFocused && phase.kind === "error" && !!phase.resumes;
  useEffect(() => {
    if (offline) wasOffline.current = true;
    if (!waiting) return;
    const app = AppState.addEventListener("change", (state) => {
      if (state === "active") retry();
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (!offline) {
      timer = setTimeout(retry, wasOffline.current ? 0 : RESUME_MS);
      wasOffline.current = false;
    }
    return () => {
      app.remove();
      clearTimeout(timer);
    };
  }, [offline, waiting, retry]);

  // Invoked only inside the originating session's local-write guard. Clear
  // the marker last, so a killed process always resumes an unfinished restore.
  async function finish(accountId: string, restored: boolean, mandatory: boolean) {
    const pending = await pendingSignInDestination(getAppMeta, restored);
    if (!mounted.current || !focused.current) return;
    await setAppMeta("onboarding_step", restored ? "done" : "profile");
    if (mandatory) {
      await setAppMeta(recoveryPendingKey(accountId), "");
      await setAppMeta(`restore_skipped_for_account_${accountId}`, "");
      if ((await getAppMeta("account_deletion_cancelled")) === accountId)
        await setAppMeta("account_deletion_cancelled", "");
      if ((await getAppMeta("onboarding_restore_account")) === accountId)
        await setAppMeta("onboarding_restore_account", "");
    }
    if (!mounted.current || !focused.current) return;
    const goldTarget =
      restored || pending
        ? await takeGoldSignInReturn(getAppMeta, setAppMeta, accountId).catch(() => undefined)
        : undefined;
    if (!mounted.current || !focused.current) return;
    if (pending) {
      if (pending.consume) await setAppMeta(pending.consume, "");
      router.replace(pending.route);
    } else if (restored && profileTarget) {
      router.dismissTo({ pathname: "/people/[accountId]", params: { accountId: profileTarget } });
    } else if (goldTarget) {
      router.dismissTo(goldTarget);
    } else {
      router.replace(restored ? "/" : "/onboarding/profile");
    }
  }

  useEffect(() => {
    if (!isFocused || phaseRef.current.kind !== "loading") return;
    let cancelled = false;
    const active = () => !cancelled && mounted.current && focused.current;
    (async () => {
      try {
        const session = await captureCurrentSession();
        if (!active()) return;
        const accountId = session.accountId;
        probedSession.current = session;
        if (!session.jwt || !accountId) throw new RestoreSessionExpiredError();
        const { mandatory, deletion } = await applyForCurrentSession(session, async () => {
          const deletion = (await getAppMeta("account_deletion_cancelled")) === accountId;
          const pending = (await getAppMeta("onboarding_restore_account")) === accountId;
          const mandatory = deletion || pending || !(await getLocalSelf());
          // Also cover upgrades from an earlier build with unfinished onboarding.
          if (mandatory && !pending && !deletion)
            await setAppMeta("onboarding_restore_account", accountId);
          return { mandatory, deletion };
        });
        if (!active()) return;
        if (!mandatory) found.current = null;
        setRequired(mandatory);
        setCancelledDeletion(deletion);
        const vaults = await listVaults(session);
        if (!active()) return;
        const live = deletion ? vaults : vaults.filter((v) => v.archived_at_ms == null);
        await applyForCurrentSession(session, async () => {
          if (!active()) return;
          if (!live.length) {
            await finish(accountId, false, mandatory);
            return;
          }
          if (mandatory) found.current = accountId;
          setPhase({
            kind: "ready",
            vaultIds: live.map((v) => v.vault_id),
            resumes: mandatory && phaseRef.current.resumes,
          });
        });
      } catch (err) {
        // Once a kaata was found, a list that doesn't load is only the connection.
        const next = await failed(restoreError(err), !(err instanceof SessionChangedError));
        if (!active()) return;
        if (err instanceof SessionChangedError) setRequired(true);
        setPhase(next);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Retry rechecks the listing before a new recovery attempt.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [retryNonce, isFocused]);

  useEffect(() => {
    if (isFocused && required && phase.kind === "ready") void onRestore();
  }, [required, phase.kind, isFocused]);

  async function onRestore() {
    if (restoringRef.current || navigatingRef.current || phaseRef.current.kind !== "ready") return;
    const session = probedSession.current;
    if (!session?.accountId || !mounted.current || !focused.current) return;
    const expected = phaseRef.current.vaultIds;
    const accountId = session.accountId;
    restoringRef.current = true;
    setProgress(null);
    setPhase({ kind: "restoring" });
    try {
      await applyForCurrentSession(session, async () => {});
      const result = await recoverAllVaults({
        requireComplete: required,
        includeArchived: cancelledDeletion,
        onProgress: (next) => {
          if (mounted.current && focused.current) setProgress(next);
        },
      });
      await applyForCurrentSession(session, async () => {});
      if (!mounted.current || !focused.current) return;
      const restored = new Set(result.recovered);
      if (
        restored.size &&
        (!required || (result.failed.length === 0 && expected.every((id) => restored.has(id))))
      ) {
        await applyForCurrentSession(session, async () => {
          if (!mounted.current || !focused.current) return;
          await setAppMeta("onboarding_pending_name", "");
          await setAppMeta("onboarding_pending_email", "");
          // BUG-1: the restored self user comes back WITHOUT a phone (the self
          // phone is device-local + never event-sourced) AND this screen skips the
          // profile form that would prefill it. Adopt the account-level phone
          // (stashed at sign-in from /v1/auth/google) onto the restored self row so
          // it survives the reinstall. Best-effort; runs after recovery created the
          // self row (the sign-in-time reconcile ran before that row existed).
          const pendingPhone = (await getAppMeta("onboarding_pending_phone"))?.trim() || null;
          if (pendingPhone) await adoptAccountPhoneToSelf(pendingPhone);
          await setAppMeta("onboarding_pending_phone", "");
          // Push the restored identity + onboarded state to the backend now, so
          // this signed-in user doesn't read as "not onboarded" on the admin
          // dashboard until their next launch. (recovery only fired a minimal
          // witness-pin check-in with no identity fields.) Best-effort; offline
          // no-ops and self-heals on the next online check-in.
          await finish(accountId, true, required);
          requestImmediateCheckIn();
          if (mounted.current && focused.current) {
            queuePendingToast(
              result.failed.length
                ? t("restore.toast.partialVaults", { count: result.failed.length })
                : t("restore.toast.successVaults", { count: String(result.recovered.length) }),
              result.failed.length ? "error" : "success",
            );
          }
        });
        return;
      }
      const next = await failed(
        { kind: "error", message: t("auth.error.recoveryUnavailable"), retryable: true },
        offlineNow.current || result.failed.some(({ error }) => CUT.test(error)),
      );
      if (!mounted.current || !focused.current) return;
      setPhase(next);
    } catch (err) {
      const next = await failed(
        restoreError(err),
        !(err instanceof SessionChangedError) &&
          (offlineNow.current || (err instanceof Error && CUT.test(err.message))),
      );
      if (!mounted.current || !focused.current) return;
      if (err instanceof SessionChangedError) setRequired(true);
      setPhase(next);
    } finally {
      restoringRef.current = false;
      // A link or external screen can take focus during recovery. Recheck on
      // return without covering the other screen or leaving a stuck spinner.
      if (mounted.current && !focused.current) setPhase({ kind: "loading" });
    }
  }

  // Only established devices may keep their local ledger without restoring.
  async function onStartFresh(opts: { persistSkip: boolean }) {
    if (
      required ||
      (phaseRef.current.kind === "error" && phaseRef.current.expired) ||
      restoringRef.current ||
      navigatingRef.current ||
      (phaseRef.current.kind !== "ready" && phaseRef.current.kind !== "error")
    ) {
      return;
    }
    const session = probedSession.current;
    if (!session?.accountId || !mounted.current || !focused.current) return;
    navigatingRef.current = true;
    setNavigating(true);
    await applyForUnchangedLocalSession(session, async () => {
      if (!mounted.current || !focused.current) return;
      // An earlier interrupted restore may have queued failed books before
      // this choice. Starting fresh also cancels that local retry.
      await setAppMeta(recoveryPendingKey(session.accountId!), "");
      // Only persist the per-account skip flag for a DELIBERATE choice on the
      // "we found your data" screen. From the ERROR screen we must NOT persist
      // it: the restore failed (often transiently), and a permanent skip would
      // strand the account's server data — the next launch should re-probe and
      // offer restore again. (The cloud copy is never deleted here either way;
      // this flag only controls whether we re-prompt.) The flag is per-account
      // so signing into a different account still triggers the restore prompt.
      if (opts.persistSkip) {
        const accountId = await getAppMeta("account_id");
        if (accountId) {
          await setAppMeta(`restore_skipped_for_account_${accountId}`, "1");
        }
      }
      await setAppMeta("onboarding_step", "profile");
      router.replace("/onboarding/profile");
    }).catch((err) => {
      navigatingRef.current = false;
      if (!mounted.current || !focused.current) return;
      setNavigating(false);
      if (err instanceof SessionChangedError) return;
      setPhase({ kind: "error", message: classifyError(err), retryable: true });
    });
  }

  // Personal restore is an explicit alternative while recovery is idle.
  async function onPersonalRestore() {
    const session = probedSession.current;
    if (
      !session?.jwt ||
      !mounted.current ||
      !focused.current ||
      restoringRef.current ||
      navigatingRef.current ||
      required ||
      confirmFresh ||
      (phaseRef.current.kind === "error" && phaseRef.current.expired) ||
      (phaseRef.current.kind !== "ready" && phaseRef.current.kind !== "error")
    )
      return;
    navigatingRef.current = true;
    setNavigating(true);
    try {
      await applyForCurrentSession(session, async () => {
        if (!mounted.current || !focused.current) return;
        router.push({ pathname: "/backups", params: { restore: "1" } });
      });
    } catch (error) {
      navigatingRef.current = false;
      if (!mounted.current || !focused.current) return;
      setNavigating(false);
      if (!(error instanceof SessionChangedError))
        setPhase({ kind: "error", message: classifyError(error), retryable: true });
    }
  }

  // The expired-session error says "Sign in again"; this is that way out.
  const onSignInAgain = useCallback(async () => {
    if (
      restoringRef.current ||
      navigatingRef.current ||
      phaseRef.current.kind === "loading" ||
      (required && phaseRef.current.kind !== "error")
    ) {
      return;
    }
    const session = probedSession.current;
    if (!session || !mounted.current || !focused.current) return;
    navigatingRef.current = true;
    setNavigating(true);
    await applyForUnchangedLocalSession(session, async () => {
      if (!mounted.current || !focused.current) return;
      await setAppMeta("onboarding_step", "auth");
      router.replace("/onboarding/auth");
    }).catch((err) => {
      navigatingRef.current = false;
      if (!mounted.current || !focused.current) return;
      setNavigating(false);
      if (err instanceof SessionChangedError) return;
      setPhase({ kind: "error", message: classifyError(err), retryable: true });
    });
  }, [router, setPhase, required]);

  // Android Back follows the same explicit step as the visible return button.
  // During a restore, keep the screen mounted until recovery has finished.
  useEffect(() => {
    if (!isFocused) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      void onSignInAgain();
      return true;
    });
    return () => subscription.remove();
  }, [isFocused, onSignInAgain]);

  // ---------- render ----------

  // Stays as it is while it is tried again; the progress follows once it moves.
  if (phase.resumes && phase.kind !== "restoring") {
    const busy = phase.kind !== "error";
    return (
      <SafeAreaView style={onboardingStyles.screen}>
        <OnboardingHeader onBack={onSignInAgain} disabled={busy || navigating} />
        <ScrollView contentContainerStyle={onboardingStyles.content}>
          <OnboardingIntro
            title={t("onboardingRestore.resumeTitle")}
            description={t("onboardingRestore.resumeBody")}
          />
          <OnboardingAction
            label={t("onboardingRestore.tryAgain")}
            loading={busy}
            disabled={navigating}
            onPress={retry}
          />
        </ScrollView>
      </SafeAreaView>
    );
  }

  if (phase.kind === "loading" || (required && phase.kind === "ready")) {
    return (
      <SafeAreaView style={onboardingStyles.screen}>
        <OnboardingHeader onBack={onSignInAgain} disabled />
        <ScrollView contentContainerStyle={onboardingStyles.content}>
          <OnboardingIntro title={t("onboardingRestore.checking")} />
          <View style={styles.progressPanel}>
            <RestoreProgress
              label={t("onboardingRestore.checkingHint")}
              tone="dark"
              isRTL={isRTL}
            />
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  if (phase.kind === "restoring") {
    return (
      <SafeAreaView style={onboardingStyles.screen}>
        <OnboardingHeader onBack={onSignInAgain} disabled />
        <ScrollView contentContainerStyle={onboardingStyles.content}>
          <OnboardingIntro
            title={
              cancelledDeletion
                ? t("account.deleteAccount.restoring")
                : t("onboardingRestore.restoring")
            }
          />
          <View style={styles.progressPanel}>
            <RestoreProgress
              fraction={progress?.fraction ?? 0}
              label={progress ? restoreProgressLabel(progress) : t("restoreProgress.preparing")}
              tone="dark"
              isRTL={isRTL}
            />
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  const personalRestoreAction =
    !required && !(phase.kind === "error" && phase.expired) ? (
      <Button
        label={t("backups.restorePersonal")}
        icon="folder-open-outline"
        variant="secondary"
        size="hero"
        fullWidth
        wrapLabel
        disabled={navigating}
        onPress={() => void onPersonalRestore()}
      />
    ) : null;

  if (phase.kind === "error") {
    return (
      <SafeAreaView style={onboardingStyles.screen}>
        <OnboardingHeader onBack={onSignInAgain} disabled={navigating} />
        <ScrollView contentContainerStyle={onboardingStyles.content}>
          <OnboardingIntro title={t("onboardingRestore.errorTitle")} description={phase.message} />
          <View style={styles.actions}>
            {phase.expired ? (
              <OnboardingAction
                label={t("onboardingRestore.signInAgain")}
                onPress={onSignInAgain}
                disabled={navigating}
              />
            ) : null}
            {phase.retryable ? (
              <OnboardingAction
                label={t("onboardingRestore.tryAgain")}
                disabled={navigating}
                onPress={retry}
              />
            ) : null}
            {personalRestoreAction}
            {!required && !phase.expired && (
              <OnboardingAction
                variant="outline"
                label={t("onboardingRestore.startFresh")}
                disabled={navigating}
                // A failed restore must be offered again on the next launch.
                onPress={() => void onStartFresh({ persistSkip: false })}
              />
            )}
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  // phase.kind === "ready"
  return (
    <SafeAreaView style={onboardingStyles.screen}>
      <OnboardingHeader onBack={onSignInAgain} disabled={navigating} />
      <ScrollView contentContainerStyle={onboardingStyles.content}>
        <OnboardingIntro
          title={t("onboardingRestore.title")}
          description={t("onboardingRestore.subtitleVaults", {
            count: String(phase.vaultIds.length),
          })}
        />
        <View style={[styles.backupDetails, rowDir(isRTL)]}>
          <Ionicons name="cloud-download-outline" size={icon.row} color={colors.textSubtle} />
          <Text style={[styles.backupDescription, textDir(isRTL)]}>
            {t("onboardingRestore.restore.bodyVaults", { count: String(phase.vaultIds.length) })}
          </Text>
        </View>
        <View style={styles.actions}>
          <OnboardingAction
            label={t("onboardingRestore.restore.title")}
            onPress={onRestore}
            disabled={navigating}
          />
          {personalRestoreAction}
          <OnboardingAction
            variant="outline"
            label={t("onboardingRestore.fresh.title")}
            disabled={navigating}
            onPress={() => {
              if (!restoringRef.current && !navigatingRef.current) setConfirmFresh(true);
            }}
          />
        </View>
        <Text style={[styles.freshHint, textDir(isRTL)]}>{t("onboardingRestore.fresh.body")}</Text>
      </ScrollView>

      <ConfirmDialog
        visible={confirmFresh}
        title={t("onboardingRestore.fresh.confirmTitle")}
        description={t("onboardingRestore.fresh.confirmBody")}
        confirmLabel={t("onboardingRestore.startFresh")}
        cancelLabel={t("common.cancel")}
        onConfirm={() => {
          setConfirmFresh(false);
          void onStartFresh({ persistSkip: true });
        }}
        onCancel={() => setConfirmFresh(false)}
      />
    </SafeAreaView>
  );
}

// ---------- helpers ----------

function restoreError(err: unknown): Phase {
  const expired =
    err instanceof RestoreSessionExpiredError ||
    (typeof err === "object" && err !== null && "status" in err && err.status === 401);
  return {
    kind: "error",
    expired,
    retryable: !expired,
    message: expired ? t("onboardingRestore.errorSessionExpired") : classifyError(err),
  };
}

function classifyError(err: unknown): string {
  if (err instanceof RestoreSessionExpiredError) {
    return t("onboardingRestore.errorSessionExpired");
  }
  if (err instanceof RestoreTimeoutError) {
    return t("onboardingRestore.errorTimeout");
  }
  return t("onboardingRestore.errorGeneric");
}

const styles = StyleSheet.create({
  progressPanel: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    backgroundColor: colors.bgMuted,
    padding: 20,
  },
  backupDetails: {
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: 12,
    padding: 16,
    alignItems: "flex-start",
    gap: 12,
    marginBottom: 24,
  },
  backupDescription: { ...typography.bodySm, color: colors.textSubtle, flex: 1 },
  actions: { gap: 12 },
  freshHint: {
    ...typography.hint,
    color: colors.textSubtle,
    marginTop: 12,
  },
});
