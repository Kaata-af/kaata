import { Ionicons } from "@expo/vector-icons";
import { Stack, useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import * as Network from "expo-network";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppState, BackHandler, Platform, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { BackupHeadline, PlaceRow } from "../components/BackupStatus";
import { Button } from "../components/Button";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { SafetyMark } from "../components/SafetyMark";
import { NavRow, ScreenHeader, SectionGap, SectionHeader } from "../components/SettingsScreen";
import { useToast } from "../components/Toast";
import {
  backupHeadline,
  cloudPlace,
  drivePlace,
  kaataMark,
  safeUntil,
  sendable,
  unsentText,
  type PlaceState,
} from "../lib/backup-places";
import { takeBackupRequest, type BackupRequest } from "../lib/backup-request";
import { BackupSyncError, readBackupStatus, syncBackupNow } from "../lib/backup-status";
import { colors } from "../lib/colors";
import {
  getAccountIdSync,
  getActiveVaultIdSyncMaybe,
  getSessionAccountIdSync,
  onAccountIdentityChanged,
} from "../lib/db-tx";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { formatRelative, formatTimestamp } from "../lib/format";
import { nextChange, nextRead, recallSafety, refreshSafety, safetyView } from "../lib/home-safety";
import { t } from "../lib/i18n";
import {
  PersonalBackupError,
  restorePersonalBackup,
  savePersonalBackupToPhone,
} from "../lib/personal-backup";
import {
  backUpToPersonalCloudNow,
  disablePersonalCloudBackup,
  enablePersonalCloudBackup,
  findLatestPersonalCloudBackup,
  isPersonalCloudBackupSupported,
  PersonalCloudProviderError,
  readPersonalCloudBackupStatuses,
  restoreLatestPersonalCloudBackup,
  subscribePersonalCloudBackup,
  type PersonalCloudProviderId,
  type PersonalCloudStatus,
} from "../lib/personal-cloud-backup";
import { gutter, icon, space, typography } from "../lib/tokens";

type Place = PersonalCloudProviderId | "kaata";
type BackupView = {
  scope: string;
  /** The open kaata first, then every other one with something still to send. */
  asked: string[];
  kaata: Awaited<ReturnType<typeof readBackupStatus>> | null;
  personal: Awaited<ReturnType<typeof readPersonalCloudBackupStatuses>> | null;
};
type Busy =
  | "sync"
  | "connect"
  | "disable"
  | "backup"
  | "find"
  | "restoreCloud"
  | "restoreFile"
  | "saveFile";
type Notice = {
  scope: string;
  message: string;
  error: boolean;
  destination?: Place | "phone";
  /** It is about unsent entries: true while some are left, false once none are. A
   *  later read of the queue can end that, and the words go with it. */
  unsent?: boolean;
};
type RestoreCandidate = {
  scope: string;
  destination: PersonalCloudProviderId;
  backup: NonNullable<Awaited<ReturnType<typeof findLatestPersonalCloudBackup>>>;
};

const LOGOS = { googleDrive: "logo-google", icloudDrive: "logo-apple" } as const;

function destinationLabel(destination: PersonalCloudProviderId) {
  return t(destination === "googleDrive" ? "backups.googleDrive" : "backups.icloudDrive");
}

function backupError(code: string | undefined, destination?: PersonalCloudProviderId): string {
  switch (code) {
    case "ownership":
    case "foreignVault":
      return t("backups.error.ownership");
    case "ownershipUnavailable":
      return t("backups.error.ownershipUnavailable");
    case "differentAccount":
      return t("backups.error.differentAccount");
    case "notEmpty":
      return t("backups.error.notEmpty");
    case "invalid":
      return t("backups.error.invalid");
    case "empty":
      return t(destination ? "backups.autoBackupEmpty" : "backups.error.empty");
    case "noOwnedVaults":
      return t("backups.noOwnedVaults");
    case "unsupported":
      return t("backups.error.unsupported");
    case "saveUnavailable":
      return t("backups.error.saveUnavailable");
    case "tooLarge":
      return t("backups.error.tooLarge");
    case "sessionChanged":
      return t("backups.error.sessionChanged");
    case "busy":
      return t("backups.error.busy");
    case "offline":
      return t("backups.providerOffline");
    case "reconnect":
      return t(
        destination === "icloudDrive" ? "backups.icloudUnavailable" : "backups.reconnectHint",
      );
    default:
      return t(destination ? "backups.providerError" : "backups.error.generic");
  }
}

/** What became of the try to send. The box above it says why something is left. */
function sendError(code: BackupSyncError["code"]): string {
  switch (code) {
    case "offline":
      return t("backups.sync.offline");
    case "unreachable":
      return t("backups.sync.unreachable");
    case "unchecked":
      return t("backups.sync.unchecked");
    case "incomplete":
      return t("backups.syncFailed");
  }
}

/** A kaata that is left out is always said, also while the drive is folded. */
function skippedHint(coverage: PersonalCloudStatus["coverage"]) {
  return coverage?.skipped
    ? t("backups.coverage", { included: coverage.included, skipped: coverage.skipped })
    : undefined;
}

/** Said once a drive is unfolded. Its row has the state and the time. */
function driveDetails(destination: PersonalCloudProviderId, status?: PersonalCloudStatus) {
  if (!status) return t("backups.readableBackup");
  return [
    t(status.error === "reconnect" ? "backups.automaticPaused" : "backups.automaticOn"),
    status.connection.label ? ltrIsolate(status.connection.label) : null,
    status.savedAt
      ? t(status.pending ? "backups.backupQueued" : "backups.lastBackup", {
          when: formatTimestamp(status.savedAt),
        })
      : null,
    status.error ? backupError(status.error, destination) : null,
    status.coverage?.skippedPending ? t("backups.skippedPending") : null,
  ]
    .filter(Boolean)
    .join("\n");
}

/** Backup destinations live together inside Settings, including for Ninja users. */
export default function BackupsScreen() {
  const router = useRouter();
  const { push: pushToast } = useToast();
  const rtl = useIsRTL();
  const { restore } = useLocalSearchParams<{ restore?: string }>();
  const restoreOnly = restore === "1";
  const focused = useIsFocused();
  const focusedRef = useRef(focused);
  const focusEpoch = useRef(0);
  if (focusedRef.current !== focused) focusEpoch.current++;
  focusedRef.current = focused;
  const network = Network.useNetworkState();
  const offline = network.isConnected === false || network.isInternetReachable === false;
  const latestOffline = useRef(offline);
  latestOffline.current = offline;
  const revision = useRef(0);
  const subscribe = useCallback(
    (notify: () => void) =>
      onAccountIdentityChanged(() => {
        revision.current++;
        notify();
      }),
    [],
  );
  const snapshot = useCallback(
    () => `${revision.current}:${getAccountIdSync() ?? ""}:${getSessionAccountIdSync() ?? ""}`,
    [],
  );
  const identity = useSyncExternalStore(subscribe, snapshot, snapshot);
  const scope = `${identity}:${focusEpoch.current}`;
  const latestScope = useRef(scope);
  latestScope.current = scope;
  const mounted = useRef(true);
  const readVersion = useRef(0);
  const opening = useRef(false);
  const operation = useRef(false);
  const [busy, setBusy] = useState<Busy | null>(null);
  const [stored, setStored] = useState<BackupView | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [form, setForm] = useState<{ scope: string; mode: Place } | null>(null);
  const [explained, setExplained] = useState(false);
  const [candidate, setCandidate] = useState<RestoreCandidate | null>(null);
  const pendingRestore = useRef<RestoreCandidate | null>(null);
  const request = useRef<(BackupRequest & { scope: string }) | null>(null);
  const view = stored?.scope === scope ? stored : null;
  const mode = form?.scope === scope ? form.mode : null;
  const currentCandidate = candidate?.scope === scope ? candidate : null;
  const vaults = view?.kaata?.vaults ?? [];
  const unsent = vaults.some(({ pending }) => pending);
  const currentNotice =
    notice?.scope === scope && (notice.unsent === undefined || notice.unsent === unsent)
      ? notice
      : null;
  const cloudUpToDate =
    view?.kaata?.cloudUpToDate === true &&
    !(currentNotice?.destination === "kaata" && currentNotice.error);
  const readFailed = view !== null && (!view.personal || !view.kaata);
  const signedIn = Boolean(getSessionAccountIdSync());
  const current = useCallback(
    () =>
      mounted.current &&
      focusedRef.current &&
      latestScope.current === scope &&
      snapshot() === identity,
    [scope, identity, snapshot],
  );
  const canAct = () => current() && AppState.currentState === "active" && !operation.current;

  const refresh = useCallback(async () => {
    if (restoreOnly || !current()) return;
    const version = ++readVersion.current;
    const [kaata, personal] = await Promise.allSettled([
      readBackupStatus(),
      readPersonalCloudBackupStatuses(),
    ]);
    const waiting = kaata.status === "fulfilled" ? kaata.value.vaults.filter((v) => v.pending) : [];
    const asked = [
      ...new Set([getActiveVaultIdSyncMaybe(), ...waiting.map(({ id }) => id)]),
    ].filter((id): id is string => !!id);
    if (!current() || readVersion.current !== version) return;
    await Promise.all(asked.map((id) => refreshSafety(id, latestOffline.current).catch(() => {})));
    if (!current() || readVersion.current !== version) return;
    setStored({
      scope,
      asked,
      kaata: kaata.status === "fulfilled" ? kaata.value : null,
      personal: personal.status === "fulfilled" ? personal.value : null,
    });
  }, [scope, current, restoreOnly]);

  useEffect(() => {
    mounted.current = true;
    const asked = takeBackupRequest();
    if (asked) request.current = { ...asked, scope };
    return () => {
      mounted.current = false;
      readVersion.current++;
    };
  }, []);
  useEffect(() => {
    opening.current = false;
    pendingRestore.current = null;
    setCandidate(null);
    if (!focused || restoreOnly) return;
    let timer: ReturnType<typeof setInterval> | null = null;
    const refreshIfActive = () => {
      if (AppState.currentState === "active" && !operation.current) void refresh();
    };
    const resume = () => {
      if (timer !== null) clearInterval(timer);
      timer = null;
      if (AppState.currentState !== "active") return;
      refreshIfActive();
      timer = setInterval(refreshIfActive, 30_000);
    };
    resume();
    const subscription = AppState.addEventListener("change", resume);
    const unsubscribe = subscribePersonalCloudBackup(refreshIfActive);
    return () => {
      readVersion.current++;
      if (timer !== null) clearInterval(timer);
      subscription.remove();
      unsubscribe();
    };
  }, [focused, refresh, restoreOnly]);
  // What is on its way is followed as closely as on Home.
  useEffect(() => {
    if (!view || !focused) return;
    const now = Date.now();
    const waits = view.asked.flatMap((id) => {
      const note = recallSafety(id);
      return [nextChange(note, offline, now), nextRead(note, offline, now)].filter(
        (ms) => ms !== null,
      );
    });
    if (!waits.length) return;
    const timer = setTimeout(
      () => {
        if (AppState.currentState === "active" && !operation.current) void refresh();
      },
      Math.max(500, Math.min(...waits)),
    );
    return () => clearTimeout(timer);
  }, [view, focused, offline, refresh]);
  useEffect(() => {
    if (!focused) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      if (operation.current) return true;
      if (currentCandidate) {
        cancelCandidate();
        return true;
      }
      if (mode) {
        choose(null);
        return true;
      }
      return false;
    });
    return () => subscription.remove();
  }, [focused, scope, mode, currentCandidate]);

  function choose(next: Place | null) {
    if (!canAct() || opening.current || pendingRestore.current) return;
    setNotice(null);
    setForm(next && next !== mode ? { scope, mode: next } : null);
  }
  function cancelCandidate() {
    if (!canAct()) return;
    pendingRestore.current = null;
    setCandidate(null);
  }
  function navigate(path: "/restore" | "/sign-in") {
    if (!canAct() || opening.current || pendingRestore.current) return;
    if (path === "/restore" && (!signedIn || offline)) return;
    opening.current = true;
    router.push(path);
  }
  function showNotice(
    message: string,
    error = false,
    destination?: Notice["destination"],
    unsent?: boolean,
  ) {
    if (current()) setNotice({ scope, message, error, destination, unsent });
  }
  async function run(kind: Busy, work: () => Promise<void>, destination?: PersonalCloudProviderId) {
    if (!canAct() || opening.current) return;
    operation.current = true;
    setBusy(kind);
    setNotice(null);
    try {
      await work();
    } catch (failure) {
      const code =
        failure instanceof PersonalBackupError || failure instanceof PersonalCloudProviderError
          ? failure.code
          : undefined;
      showNotice(
        backupError(code, destination),
        true,
        kind === "saveFile" ? "phone" : destination,
      );
    } finally {
      operation.current = false;
      if (mounted.current) {
        setBusy(null);
        if (current()) void refresh();
      }
    }
  }
  function connect(destination: PersonalCloudProviderId) {
    if (offline || !view?.personal) return;
    return run(
      "connect",
      async () => {
        await enablePersonalCloudBackup(destination);
      },
      destination,
    );
  }
  // Home asked for one drive: unfold it, and connect it as its button would.
  // Once, and only when the page knows that this is still needed.
  useEffect(() => {
    if (!view || !request.current || !canAct()) return;
    const { drive, connect: start, scope: from } = request.current;
    request.current = null;
    if (from !== scope || !isPersonalCloudBackupSupported(drive)) return;
    setForm({ scope, mode: drive });
    if (start && view.personal?.[drive]?.error === "reconnect") void connect(drive);
  }, [view]);
  function find(destination: PersonalCloudProviderId) {
    if (offline || pendingRestore.current || !isPersonalCloudBackupSupported(destination)) return;
    return run(
      "find",
      async () => {
        const backup = await findLatestPersonalCloudBackup(destination);
        if (!current() || backup === undefined) return;
        if (backup === null) {
          showNotice(
            t("backups.noRemoteBackup", { destination: destinationLabel(destination) }),
            false,
            destination,
          );
          return;
        }
        const next = { scope, destination, backup };
        pendingRestore.current = next;
        setCandidate(next);
      },
      destination,
    );
  }
  function confirmRestore() {
    if (!currentCandidate || pendingRestore.current !== currentCandidate) return;
    const { backup, destination } = currentCandidate;
    return run(
      "restoreCloud",
      async () => {
        pendingRestore.current = null;
        setCandidate(null);
        if (await restoreLatestPersonalCloudBackup(backup)) {
          showNotice(t("backups.restoring"), false, destination);
        }
      },
      destination,
    );
  }
  function restoreFile() {
    if (!canAct() || pendingRestore.current) return;
    return run("restoreFile", async () => {
      setForm(null);
      if (await restorePersonalBackup()) {
        if (current()) setForm(null);
        showNotice(t("backups.restoring"));
      }
    });
  }
  function saveFile() {
    if (restoreOnly || !canAct() || pendingRestore.current) return;
    return run("saveFile", async () => {
      setForm(null);
      const saved = await savePersonalBackupToPhone();
      if (!saved || !current()) return;
      pushToast(t("backups.backupSaved"), "success");
      showNotice(
        [
          t("backups.savedFile", { name: ltrIsolate(saved.displayName) }),
          skippedHint(saved.coverage),
          saved.coverage.skippedPending ? t("backups.skippedPending") : null,
        ]
          .filter(Boolean)
          .join("\n"),
        false,
        "phone",
      );
    });
  }

  /** Its answer stands beside the button. The button waits for the new state of the
   *  page, so neither of them is there without the other. */
  function syncNow() {
    if (!signedIn || offline) return;
    void run("sync", async () => {
      try {
        await syncBackupNow();
        if (unsent) showNotice(t("backups.sync.sent"), false, "kaata", false);
      } catch (failure) {
        const code =
          failure instanceof BackupSyncError ? failure.code : unsent ? "incomplete" : "unchecked";
        // What had nothing to send before was only checked.
        const left = code === "unchecked" ? false : unsent || code === "incomplete";
        showNotice(sendError(code), true, "kaata", left);
      }
      await refresh();
    });
  }

  const locked = Boolean(busy || currentCandidate);
  const destinations: PersonalCloudProviderId[] =
    Platform.OS === "ios" ? ["googleDrive", "icloudDrive"] : ["googleDrive"];
  const now = Date.now();
  const ago = (at: number) =>
    formatRelative(Math.min(at, now), now, { alwaysRelative: true }).replace(/ /g, "\u00a0");
  /** Beside "Saved" the time speaks for itself. */
  const whenOf = ({ mark, at }: PlaceState) =>
    at ? (mark === "tick" ? ago(at) : t("backups.lastBackup", { when: ago(at) })) : undefined;
  const asked = view?.asked ?? [];
  const seen = asked.map((id) => {
    const note = recallSafety(id);
    return { id, note, view: view?.kaata ? safetyView(note, offline, now) : null };
  });
  const cloud = cloudPlace(seen, view?.kaata?.vaults ?? null, signedIn);
  const signedOut = seen.some(({ view }) => view?.kind === "signedOut");
  const drives = destinations.map((destination) => ({
    destination,
    status: view?.personal?.[destination],
    place: drivePlace(view?.personal?.[destination], {
      read: !!view?.personal,
      signedOut,
    }),
  }));
  /** Nothing to press for what this phone can't send again. */
  const canSync = vaults.length > 0 && sendable(vaults.filter(({ pending }) => pending));
  const headline = view
    ? backupHeadline(
        seen,
        [cloud, ...drives.map(({ place }) => place)],
        view.kaata?.vaults ?? null,
        offline,
        now,
      )
    : null;

  // For a drive its button unfolds the drive and starts there what its own button
  // would. Kaata Cloud sends from here, and the answer stays in the box. While
  // a place is open it has the button itself.
  function headlineAction() {
    if (!headline?.words.button) return null;
    const { tap, button } = headline.words;
    if (tap.to === "signIn")
      return { label: button.text, onPress: () => navigate("/sign-in"), needsInternet: false };
    if (tap.to === "drive") {
      const { drive, connect: reconnect } = tap;
      if (mode === drive) return null;
      return {
        label: reconnect
          ? t("backups.reconnect", { destination: destinationLabel(drive) })
          : button.text,
        onPress: () => {
          choose(drive);
          if (reconnect) void connect(drive);
        },
        needsInternet: reconnect,
      };
    }
    if (headline.words.mark === "wait")
      return mode === "kaata" || !headline.canSend
        ? null
        : {
            label: t("backups.syncNow"),
            onPress: syncNow,
            needsInternet: true,
            loading: busy === "sync",
          };
    const first = destinations.find(isPersonalCloudBackupSupported);
    if (!first || mode) return null;
    return { label: button.text, onPress: () => choose(first), needsInternet: false };
  }
  const action = headlineAction();

  const statusMessage = currentNotice ? (
    <View
      style={[
        styles.notice,
        currentNotice.destination !== "kaata" && styles.noticeOutside,
        rowDir(rtl),
      ]}
    >
      {currentNotice.error ||
      currentNotice.destination === "phone" ||
      currentNotice.destination === "kaata" ? (
        <SafetyMark mark={currentNotice.error ? "ask" : "tick"} size={18} />
      ) : null}
      <Text style={[styles.noticeText, textDir(rtl)]} accessibilityLiveRegion="polite">
        {currentNotice.message}
      </Text>
    </View>
  ) : null;
  return (
    <SafeAreaView style={styles.screen} edges={["top", "bottom"]}>
      <Stack.Screen options={{ gestureEnabled: !locked && !mode }} />
      <ScreenHeader
        title={t(restoreOnly ? "backups.restorePersonal" : "backups.title")}
        isRTL={rtl}
        backDisabled={Boolean(busy)}
        onBack={() => {
          if (!canAct()) return;
          if (currentCandidate) cancelCandidate();
          else if (mode) choose(null);
          else if (router.canGoBack()) router.back();
          else router.replace("/");
        }}
      />
      <View style={styles.flex}>
        <ScrollView contentContainerStyle={styles.content}>
          {restoreOnly ? (
            <>
              <SectionHeader label={t("backups.personal")} isRTL={rtl} />
              <Text style={[styles.hint, styles.inset, textDir(rtl)]}>
                {t("backups.personalRestoreHint")}
              </Text>
              <View style={styles.block}>
                <Button
                  label={t("backups.restoreFile")}
                  icon="folder-open-outline"
                  variant="primary"
                  size="hero"
                  fullWidth
                  loading={busy === "restoreFile"}
                  showLabelWhileLoading
                  wrapLabel
                  onPress={() => void restoreFile()}
                  disabled={locked}
                />
                <Text style={[styles.hint, textDir(rtl)]}>{t("backups.restoreFileHint")}</Text>
              </View>
              {currentNotice?.destination === undefined ? statusMessage : null}
              {offline ? (
                <Text style={[styles.hint, styles.inset, textDir(rtl)]}>
                  {t("backups.providerOffline")}
                </Text>
              ) : null}
              {destinations.map((destination) => {
                const available = isPersonalCloudBackupSupported(destination);
                const hint = available ? undefined : t("backups.providerUnavailable");
                return (
                  <View key={destination}>
                    <NavRow
                      icon={LOGOS[destination]}
                      label={destinationLabel(destination)}
                      hint={hint}
                      hintLines={0}
                      accessibilityHint={hint}
                      onPress={() => void find(destination)}
                      disabled={locked || !available || offline}
                      isRTL={rtl}
                    />
                    {currentNotice?.destination === destination ? statusMessage : null}
                  </View>
                );
              })}
              <Text style={[styles.hint, styles.after, textDir(rtl)]}>
                {t("backups.restoreRestriction")}
              </Text>
              {busy === "find" || busy === "restoreCloud" ? (
                <LoadingIndicator color={colors.textSubtle} style={styles.inset} />
              ) : null}
            </>
          ) : !view ? (
            <LoadingIndicator color={colors.textSubtle} style={styles.loading} />
          ) : (
            <>
              {headline ? (
                <BackupHeadline
                  mark={headline.words.mark}
                  answer={headline.words.answer.text}
                  who={headline.who}
                  places={headline.why ?? headline.words.places.text}
                  until={
                    headline.until ? t("backups.until", { when: ago(headline.until) }) : undefined
                  }
                  when={
                    headline.at ? t("backups.lastBackup", { when: ago(headline.at) }) : undefined
                  }
                  isRTL={rtl}
                >
                  {action ? (
                    <Button
                      label={action.label}
                      fullWidth
                      wrapLabel
                      loading={action.loading}
                      showLabelWhileLoading
                      disabled={locked || (action.needsInternet && offline)}
                      onPress={action.onPress}
                    />
                  ) : null}
                  {currentNotice?.destination === "kaata" && mode !== "kaata"
                    ? statusMessage
                    : null}
                </BackupHeadline>
              ) : null}
              {readFailed ? (
                <View style={styles.block}>
                  <Text style={[styles.noticeText, textDir(rtl)]}>{t("backups.readFailed")}</Text>
                  <Button
                    label={t("common.retry")}
                    variant="muted"
                    disabled={locked}
                    onPress={() => {
                      if (canAct()) void refresh();
                    }}
                  />
                </View>
              ) : null}
              <SectionHeader label={t("backups.places")} isRTL={rtl} />
              <PlaceRow
                icon="cloud-outline"
                label={t("backups.cloud")}
                mark={cloud.mark}
                state={cloud.text}
                when={whenOf(cloud)}
                open={mode === "kaata"}
                onPress={() => choose("kaata")}
                disabled={locked}
                isRTL={rtl}
              />
              {mode === "kaata" ? (
                <View style={styles.details}>
                  <Text style={[styles.hint, textDir(rtl)]}>
                    {t(signedIn ? "backups.cloudHint" : "backups.cloudSignedOut")}
                  </Text>
                  {signedIn && view.kaata?.signedIn ? (
                    <>
                      {vaults.map((vault) => {
                        const own = seen[asked.indexOf(vault.id)];
                        const until =
                          vault.pending && vault.why !== "files" ? safeUntil(own, now) : undefined;
                        return (
                          <View key={vault.id} style={[styles.kaata, rowDir(rtl)]}>
                            <SafetyMark mark={kaataMark(vault, own)} size={18} />
                            <View style={styles.flex}>
                              <Text style={[styles.label, textDir(rtl)]}>{vault.name}</Text>
                              <Text style={[styles.hint, textDir(rtl)]}>
                                {vault.pending
                                  ? kaataMark(vault, own) === "up"
                                    ? t("backups.why.sending")
                                    : unsentText([vault], offline)
                                  : vault.lastPushAt
                                    ? t("backups.lastUpload", {
                                        when: formatTimestamp(vault.lastPushAt),
                                      })
                                    : t("backups.neverUploaded")}
                              </Text>
                              {until ? (
                                <Text style={[styles.hint, textDir(rtl)]}>
                                  {t("backups.until", { when: formatTimestamp(until) })}
                                </Text>
                              ) : null}
                            </View>
                          </View>
                        );
                      })}
                      {!vaults.length ? (
                        <Text style={[styles.hint, textDir(rtl)]}>{t("backups.noKaatas")}</Text>
                      ) : null}
                    </>
                  ) : null}
                  {signedIn ? (
                    <>
                      {offline ? (
                        <Text style={[styles.hint, textDir(rtl)]}>{t("backups.offline")}</Text>
                      ) : null}
                      {canSync ? (
                        <Button
                          label={t(cloudUpToDate ? "backups.cloudUpToDate" : "backups.syncNow")}
                          variant={cloudUpToDate ? "success" : "primary"}
                          icon={cloudUpToDate ? "checkmark-circle-outline" : undefined}
                          accessibilityLabel={
                            cloudUpToDate
                              ? `${t("backups.cloudUpToDate")}. ${t("backups.syncNow")}`
                              : undefined
                          }
                          loading={busy === "sync"}
                          showLabelWhileLoading
                          disabled={locked || offline}
                          onPress={syncNow}
                          wrapLabel
                        />
                      ) : null}
                      {currentNotice?.destination === "kaata" ? statusMessage : null}
                      <Button
                        label={t("backups.restoreCloud")}
                        variant="secondary"
                        disabled={locked || offline}
                        onPress={() => navigate("/restore")}
                        wrapLabel
                      />
                    </>
                  ) : (
                    <Button
                      label={t("menu.account.signIn.choose")}
                      variant="secondary"
                      disabled={locked}
                      onPress={() => navigate("/sign-in")}
                      wrapLabel
                    />
                  )}
                </View>
              ) : null}
              {drives.map(({ destination, status, place }) => {
                const available = isPersonalCloudBackupSupported(destination);
                const selected = mode === destination;
                const label = destinationLabel(destination);
                const reconnect = status?.error === "reconnect";
                const queued = Boolean(status?.pending && !status.error);
                const saved = Boolean(place.mark === "tick" && !status?.changed && !status?.error);
                return (
                  <View key={destination}>
                    <PlaceRow
                      icon={LOGOS[destination]}
                      label={label}
                      mark={available ? place.mark : "off"}
                      state={available ? place.text : t("backups.providerUnavailable")}
                      when={available ? whenOf(place) : undefined}
                      note={skippedHint(status?.coverage)}
                      open={selected}
                      onPress={() => choose(destination)}
                      disabled={locked || !available}
                      isRTL={rtl}
                    />
                    {currentNotice?.destination === destination ? statusMessage : null}
                    {selected ? (
                      <View style={styles.details}>
                        {view.personal ? (
                          <Text style={[styles.hint, textDir(rtl)]}>
                            {driveDetails(destination, status)}
                          </Text>
                        ) : null}
                        {offline && status?.error !== "offline" ? (
                          <Text style={[styles.hint, textDir(rtl)]}>
                            {t("backups.providerOffline")}
                          </Text>
                        ) : null}
                        {!status || reconnect ? (
                          <Button
                            label={t(reconnect ? "backups.reconnect" : "backups.connect", {
                              destination: label,
                            })}
                            disabled={locked || offline || !view.personal}
                            loading={busy === "connect"}
                            onPress={() => void connect(destination)}
                            wrapLabel
                          />
                        ) : (
                          <Button
                            label={t(
                              queued
                                ? "backups.uploadQueued"
                                : saved
                                  ? "backups.backupSaved"
                                  : "backups.backUpNow",
                            )}
                            accessibilityLabel={
                              saved
                                ? `${t("backups.backupSaved")}. ${t("backups.backUpNow")}`
                                : undefined
                            }
                            variant={saved ? "success" : queued ? "muted" : "primary"}
                            icon={
                              saved
                                ? "checkmark-circle-outline"
                                : queued
                                  ? "time-outline"
                                  : undefined
                            }
                            disabled={locked || offline || status.running || queued}
                            loading={busy === "backup" || status.running}
                            onPress={() => {
                              if (offline || status.running || queued) return;
                              void run(
                                "backup",
                                () => backUpToPersonalCloudNow(destination),
                                destination,
                              );
                            }}
                            wrapLabel
                          />
                        )}
                        <Button
                          label={t("backups.restoreLatest")}
                          variant="secondary"
                          disabled={locked || offline}
                          loading={busy === "find" || busy === "restoreCloud"}
                          onPress={() => void find(destination)}
                          wrapLabel
                        />
                        {status ? (
                          <Button
                            label={t("backups.turnOff")}
                            variant="muted"
                            disabled={locked}
                            loading={busy === "disable"}
                            onPress={() =>
                              void run(
                                "disable",
                                () => disablePersonalCloudBackup(destination),
                                destination,
                              )
                            }
                            wrapLabel
                          />
                        ) : null}
                      </View>
                    ) : null}
                  </View>
                );
              })}
              <SectionGap />
              <SectionHeader label={t("backups.onDevice")} isRTL={rtl} />
              <NavRow
                icon="download-outline"
                label={t("backups.saveFile")}
                labelLines={2}
                hint={t("backups.saveFileHint")}
                hintLines={0}
                accessibilityHint={t("backups.saveFileHint")}
                trailing={
                  busy === "saveFile" ? <LoadingIndicator color={colors.textSubtle} /> : undefined
                }
                onPress={() => void saveFile()}
                disabled={locked}
                isRTL={rtl}
              />
              {currentNotice?.destination === "phone" ? statusMessage : null}
              <NavRow
                icon="folder-open-outline"
                label={t("backups.restoreFile")}
                labelLines={2}
                hint={t("backups.restoreFileHint")}
                hintLines={0}
                trailing={
                  busy === "restoreFile" ? (
                    <LoadingIndicator color={colors.textSubtle} />
                  ) : undefined
                }
                onPress={() => void restoreFile()}
                disabled={locked}
                isRTL={rtl}
                isLast
              />
              {currentNotice && currentNotice.destination === undefined ? statusMessage : null}
              <SectionGap />
              <NavRow
                icon="information-circle-outline"
                label={t("backups.about")}
                trailing={
                  <Ionicons
                    name={explained ? "chevron-up" : "chevron-down"}
                    size={icon.trailing}
                    color={colors.textMuted}
                  />
                }
                onPress={() => setExplained((shown) => !shown)}
                isRTL={rtl}
                isLast
              />
              {explained ? (
                <View style={styles.details}>
                  {[
                    t("backups.ownedScope"),
                    t("backups.restoreRestriction"),
                    [
                      t("backups.localHint"),
                      view.kaata?.localBackupAt
                        ? t("backups.localSaved", {
                            when: formatTimestamp(view.kaata.localBackupAt),
                          })
                        : t(view.kaata ? "backups.localNone" : "backups.statusUnknown"),
                    ].join("\n"),
                  ].map((text) => (
                    <Text key={text} style={[styles.hint, textDir(rtl)]}>
                      {text}
                    </Text>
                  ))}
                </View>
              ) : null}
            </>
          )}
        </ScrollView>
      </View>
      <ConfirmDialog
        visible={Boolean(currentCandidate) && !busy}
        title={
          currentCandidate
            ? t("backups.restoreLatestTitle", {
                destination: destinationLabel(currentCandidate.destination),
              })
            : ""
        }
        description={
          currentCandidate
            ? [
                t("backups.restoreLatestBody", {
                  destination: destinationLabel(currentCandidate.destination),
                }),
                t("backups.lastBackup", {
                  when: formatTimestamp(currentCandidate.backup.createdAt),
                }),
                ltrIsolate(currentCandidate.backup.name),
              ].join("\n\n")
            : ""
        }
        confirmLabel={t("backups.restoreLatest")}
        onConfirm={() => void confirmRestore()}
        onCancel={cancelCandidate}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bgDefault },
  flex: { flex: 1 },
  content: { paddingBottom: 24 },
  inset: { marginHorizontal: gutter.settings, marginBottom: 12 },
  after: { marginHorizontal: gutter.settings, marginVertical: 12 },
  loading: { marginTop: 48 },
  block: { paddingHorizontal: gutter.settings, paddingVertical: 12, gap: 12 },
  details: {
    paddingHorizontal: gutter.settings,
    paddingBottom: space.lg,
    gap: space.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  kaata: { alignItems: "flex-start", gap: 10 },
  label: { ...typography.label, color: colors.textEmphasis },
  hint: { ...typography.body, color: colors.textSubtle },
  notice: { alignItems: "flex-start", gap: space.sm },
  noticeOutside: { marginHorizontal: gutter.settings, marginVertical: space.md },
  noticeText: { ...typography.body, flexShrink: 1, color: colors.textEmphasis },
});
