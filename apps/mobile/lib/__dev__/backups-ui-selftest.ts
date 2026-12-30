import assert from "node:assert/strict";
import { askBackups, takeBackupRequest } from "../backup-request";
import type { PersonalBackupCoverage } from "../personal-backup-db";
import type { PersonalCloudProviderId, PersonalCloudStatus } from "../personal-cloud-backup";
import { compileUI, deferred, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

const t = (key: string, values?: any) => key + (values ? JSON.stringify(values) : "");
const formatRelative = (value: number) => "ago:" + value;
// The page's own words and states, with the names of the texts instead of them.
const words = compileUI("../home-safety-words", {
  "./bidi": { ltrIsolate: (value: string) => value },
  "./format": { formatRelative },
  "./i18n": { t, getLocale: () => "en" },
});
const places = compileUI("../backup-places", {
  "./home-safety-words": words,
  "./i18n": { t },
  "./direction": { bidiIsolate: (value: string) => value },
});

class PersonalBackupError extends Error {
  constructor(public code: string) {
    super(code);
  }
}
class PersonalCloudProviderError extends PersonalBackupError {}

class BackupSyncError extends Error {
  constructor(public code: string) {
    super(code);
  }
}

type BackupChoice = { name: string; createdAt: number };
type SavedFile = { displayName: string; coverage: PersonalBackupCoverage };

function fixture({
  signedIn = true,
  platform = "android",
  directRestore = false,
  startOffline = false,
  connected = {} as Partial<Record<PersonalCloudProviderId, PersonalCloudStatus>>,
} = {}) {
  const hooks = uiHooks();
  const identityListeners = new Set<() => void>();
  const stateListeners = new Set<() => void>();
  const providerListeners = new Set<() => void>();
  const timers = new Map<number, () => void>();
  const backHandlers = new Set<() => boolean>();
  const routes: string[] = [];
  let nextTimer = 0;
  let focused = true;
  let account = signedIn ? "account-a" : "local:a";
  let session: string | null = signedIn ? "account-a" : null;
  let offline = startOffline;
  let reads = 0;
  let syncs = 0;
  let syncError: Error | null = null;
  let syncGate: Promise<void> | null = null;
  /** Up to when Home knows that everything of a kaata had arrived. */
  const safeAt = new Map<string, number>();
  let statusGate: Promise<any> | null = null;
  let providerGate: Promise<any> | null = null;
  let enableResult: boolean | Promise<boolean> = true;
  let findResult: BackupChoice | null | undefined | Promise<BackupChoice | null | undefined>;
  let findError: Error | null = null;
  let fileError: Error | null = null;
  let fileRestoreGate: Promise<boolean> | null = null;
  let fileSaveError: Error | null = null;
  let fileSaveResult: SavedFile | null | Promise<SavedFile | null> = null;
  let fileSaves = 0;
  const fileRestores: unknown[][] = [];
  const toasts: [string, string][] = [];
  const operations: [string, PersonalCloudProviderId][] = [];
  const cloudRestores: BackupChoice[] = [];
  const status = {
    signedIn,
    cloudUpToDate: false,
    vaults: (signedIn
      ? [{ id: "vault-a", name: "Shop", lastPushAt: 1000, pending: true }]
      : []) as {
      id: string;
      name: string;
      lastPushAt: number;
      pending: boolean;
      why?: string;
      notSentTo?: string;
      canSend?: boolean;
    }[],
    localBackupAt: 500,
  };
  const providers = { ...connected };
  /** Kaatas that took too long to send. */
  const stuck = new Set<string>();
  const asked: string[] = [];
  const supported = { googleDrive: true, icloudDrive: true };
  const notify = () => providerListeners.forEach((listener) => listener());
  const AppState = {
    currentState: "active",
    addEventListener: (_: string, callback: () => void) => {
      stateListeners.add(callback);
      return { remove: () => stateListeners.delete(callback) };
    },
  };
  const react = {
    ...hooks.react,
    useSyncExternalStore(subscribe: (notify: () => void) => () => void, read: () => string) {
      const [, update] = hooks.react.useState(0);
      hooks.react.useEffect(
        () => subscribe(() => update((value: number) => value + 1)),
        [subscribe],
      );
      return read();
    },
  };
  const Screen = compileUI(
    "../../app/backups",
    {
      react,
      "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
      "expo-router": {
        Stack: { Screen: "StackScreen" },
        useRouter: () => ({
          push: (route: string) => routes.push(route),
          replace: (route: string) => routes.push(route),
          canGoBack: () => true,
          back: () => routes.push("back"),
        }),
        useIsFocused: () => focused,
        useLocalSearchParams: () => (directRestore ? { restore: "1" } : {}),
      },
      "expo-network": {
        useNetworkState: () => ({ isConnected: !offline, isInternetReachable: !offline }),
      },
      "react-native": {
        ActivityIndicator: "Spinner",
        AppState,
        BackHandler: {
          addEventListener: (_: string, callback: () => boolean) => {
            backHandlers.add(callback);
            return { remove: () => backHandlers.delete(callback) };
          },
        },
        Platform: { OS: platform },
        ScrollView: "ScrollView",
        Text: "Text",
        View: "View",
        StyleSheet: { create: (value: any) => value, hairlineWidth: 0.5 },
      },
      "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
      "@expo/vector-icons": { Ionicons: "Ionicons" },
      "../components/BackupStatus": { BackupHeadline: "BackupHeadline", PlaceRow: "PlaceRow" },
      "../components/SafetyMark": { SafetyMark: "SafetyMark" },
      "../lib/backup-places": places,
      "../lib/home-safety": {
        refreshSafety: async (id: string) => void asked.push(id),
        nextChange: () => null,
        nextRead: () => null,
        recallSafety: (id: string) => {
          const vault = status.vaults.find((vault) => vault.id === id);
          const copies = Object.entries(providers).map(([drive, value]) => ({
            id: drive,
            at: value.savedAt,
            state: places.copyState(value, value.savedAt),
          }));
          if (!session) return { answer: { kind: "phone", copies } };
          return { vault, safeAt: safeAt.get(id) ?? null, answer: { kind: vault?.pending ? "waiting" : "cloud", copies } };
        },
        safetyView: ({ vault, answer }: any, gone: boolean) =>
          answer.kind === "phone"
            ? { kind: "phone" }
            : !vault.pending
              ? { kind: "cloud", phase: "safe", at: vault.lastPushAt }
              : {
                  kind: "cloud",
                  phase: gone ? "offline" : stuck.has(vault.id) ? "slow" : "saving",
                },
      },
      "../components/Button": { Button: "Button" },
      "../components/ConfirmDialog": { ConfirmDialog: "ConfirmDialog" },
      "../components/Toast": {
        useToast: () => ({ push: (message: string, kind: string) => toasts.push([message, kind]) }),
      },
      "../components/SettingsScreen": {
        NavRow: "NavRow",
        ScreenHeader: "ScreenHeader",
        SectionGap: "Gap",
        SectionHeader: "SectionHeader",
      },
      "../lib/backup-request": { takeBackupRequest },
      "../lib/backup-status": {
        BackupSyncError,
        readBackupStatus: async () => {
          reads++;
          return statusGate ?? { ...status, vaults: [...status.vaults] };
        },
        syncBackupNow: async () => {
          syncs++;
          await syncGate;
          if (syncError) throw syncError;
          status.cloudUpToDate = true;
          for (const vault of status.vaults) vault.pending = false;
        },
      },
      "../lib/colors": { colors: {} },
      "../lib/db-tx": {
        getAccountIdSync: () => account,
        getActiveVaultIdSyncMaybe: () => "vault-a",
        getSessionAccountIdSync: () => session,
        onAccountIdentityChanged: (callback: () => void) => {
          identityListeners.add(callback);
          return () => identityListeners.delete(callback);
        },
      },
      "../lib/direction": {
        useIsRTL: () => false,
        textDir: () => ({}),
        rowDir: () => ({}),
        ltrIsolate: (value: string) => value,
      },
      "../lib/format": { formatRelative, formatTimestamp: (value: number) => "date:" + value },
      "../lib/i18n": { t },
      "../lib/personal-backup": {
        PersonalBackupError,
        savePersonalBackupToPhone: async () => {
          fileSaves++;
          if (fileSaveError) throw fileSaveError;
          return fileSaveResult;
        },
        restorePersonalBackup: async (...args: unknown[]) => {
          fileRestores.push(args);
          if (fileError) throw fileError;
          return fileRestoreGate ?? false;
        },
      },
      "../lib/personal-cloud-backup": {
        PersonalCloudProviderError,
        isPersonalCloudBackupSupported: (id: PersonalCloudProviderId) => supported[id],
        readPersonalCloudBackupStatuses: async () => providerGate ?? { ...providers },
        subscribePersonalCloudBackup: (listener: () => void) => {
          providerListeners.add(listener);
          return () => providerListeners.delete(listener);
        },
        enablePersonalCloudBackup: async (id: PersonalCloudProviderId) => {
          operations.push(["connect", id]);
          const next = await enableResult;
          if (next) {
            providers[id] = { connection: { id: "cloud-account", label: "test@example.org" } };
            notify();
          }
          return next;
        },
        disablePersonalCloudBackup: async (id: PersonalCloudProviderId) => {
          operations.push(["disable", id]);
          delete providers[id];
          notify();
        },
        backUpToPersonalCloudNow: async (id: PersonalCloudProviderId) => {
          operations.push(["backup", id]);
          providers[id]!.savedAt = 2000;
          notify();
        },
        findLatestPersonalCloudBackup: async (id: PersonalCloudProviderId) => {
          operations.push(["find", id]);
          if (findError) throw findError;
          return findResult;
        },
        restoreLatestPersonalCloudBackup: async (choice: BackupChoice) => {
          cloudRestores.push(choice);
          return true;
        },
      },
      "../lib/tokens": { gutter: { settings: 20 }, icon: {}, space: {}, typography: {} },
    },
    {
      setInterval: (callback: () => void) => {
        timers.set(++nextTimer, callback);
        return nextTimer;
      },
      clearInterval: (id: number) => timers.delete(id),
    },
  ).default;
  const render = () => hooks.render(() => Screen());
  const flush = async () => {
    for (let i = 0; i < 5; i++) {
      await settleUI();
      render();
    }
  };
  const find = (label: string) =>
    nodes(hooks.tree).find((node) => node.props.label?.startsWith(label));
  const text = () =>
    nodes(hooks.tree)
      .filter((node) => node.type === "Text")
      .map((node) => node.props.children)
      .join(" ");
  const headline = () => nodes(hooks.tree).find((node) => node.type === "BackupHeadline")!;
  const row = (label: string) => {
    const { mark, state, when, note } = find(label)!.props;
    return [mark, state, when, note].filter(Boolean).join(" | ");
  };
  const dialog = () => nodes(hooks.tree).find((node) => node.type === "ConfirmDialog")!;
  const press = (label: string) => {
    find(label)!.props.onPress();
    render();
  };
  render();
  return {
    hooks,
    render,
    flush,
    find,
    text,
    dialog,
    headline,
    row,
    stuck,
    safeAt,
    asked,
    press,
    notify,
    operations,
    cloudRestores,
    fileRestores,
    toasts,
    routes,
    status,
    providers,
    supported,
    timers,
    backHandlers,
    get reads() {
      return reads;
    },
    get syncs() {
      return syncs;
    },
    get fileSaves() {
      return fileSaves;
    },
    statusGate: (gate: Promise<any> | null) => {
      statusGate = gate;
    },
    providerGate: (gate: Promise<any> | null) => {
      providerGate = gate;
    },
    enableValue: (value: typeof enableResult) => {
      enableResult = value;
    },
    findValue: (value: typeof findResult) => {
      findResult = value;
    },
    syncGate: (gate: Promise<void> | null) => {
      syncGate = gate;
    },
    syncError: (error: Error | null) => {
      syncError = error;
    },
    findError: (error: Error | null) => {
      findError = error;
    },
    fileError: (error: Error | null) => {
      fileError = error;
    },
    fileRestoreGate: (gate: Promise<boolean> | null) => {
      fileRestoreGate = gate;
    },
    fileSaveError: (error: Error | null) => {
      fileSaveError = error;
    },
    fileSaveValue: (value: typeof fileSaveResult) => {
      fileSaveResult = value;
    },
    setOffline: (value: boolean) => {
      offline = value;
      render();
    },
    focus: (value: boolean) => {
      focused = value;
      render();
    },
    identity: (value: string, signed: string | null = value) => {
      account = value;
      session = signed;
      identityListeners.forEach((callback) => callback());
    },
    appState: (value: string) => {
      AppState.currentState = value;
      stateListeners.forEach((callback) => callback());
      render();
    },
  };
}

async function main() {
  const old = { connection: { id: "c" }, savedAt: 2000 };
  assert.deepEqual(places.drivePlace(old, { read: true, signedOut: false }).mark, "tick");
  assert.deepEqual(
    places.drivePlace(old, { read: true, signedOut: true }),
    { mark: "ask", text: "home.safety.copyStopped", at: 2000 },
    "a signed-out phone copies nothing new",
  );
  assert.equal(places.drivePlace(old, { read: false, signedOut: false }).mark, "cloud");

  for (const platform of ["android", "ios"]) {
    const f = fixture({ platform });
    await f.flush();
    assert.equal(f.hooks.tree.type, "SafeAreaView");
    assert.deepEqual(f.hooks.tree.props.edges, ["top", "bottom"]);
    // The state is there without a tap, the explanations are behind one.
    assert.equal(f.headline().props.mark, "up");
    assert.equal(f.headline().props.answer, "home.safety.saving");
    assert.equal(f.headline().props.who, undefined, "one kaata needs no name");
    // Its last backup says nothing about the entry that is on its way.
    assert.equal(f.headline().props.places, "backups.why.sending");
    assert.equal(f.headline().props.when, undefined);
    assert.equal(f.row("backups.cloud"), "up | home.safety.saving");
    assert.equal(f.text(), "");
    f.press("backups.about");
    assert.ok(f.text().includes('backups.localSaved{"when":"date:500"}'));
    assert.ok(f.text().includes("backups.ownedScope"));
    assert.ok(f.text().includes("backups.restoreRestriction"));
    f.press("backups.about");
    f.press("backups.cloud");
    assert.ok(!f.text().includes("backups.lastUpload"));
    assert.ok(f.text().includes("backups.why.sending"));
    assert.equal(f.row("backups.googleDrive"), "off | backups.state.off");
    assert.equal(Boolean(f.find("backups.icloudDrive")), platform === "ios");
    assert.equal(f.find("backups.saveFile")!.props.disabled, false);
    f.press("backups.syncNow");
    await f.flush();
    assert.equal(f.find("backups.cloudUpToDate")!.props.variant, "success");
    assert.equal(f.headline().props.mark, "tick");
    assert.equal(f.headline().props.answer, "home.safety.safe");
    assert.equal(f.row("backups.cloud"), "tick | backups.state.saved | ago:1000");
    assert.ok(f.text().includes('backups.lastUpload{"when":"date:1000"}'));
    assert.ok(f.text().includes("backups.sync.sent"), "the answer stands beside the button");
    f.find("backups.restoreCloud")!.props.onPress();
    f.find("backups.restoreCloud")!.props.onPress();
    assert.deepEqual(f.routes, ["/restore"]);
    f.hooks.unmount();
  }

  const ninja = fixture({ signedIn: false, platform: "ios" });
  await ninja.flush();
  assert.equal(ninja.headline().props.mark, "ask");
  assert.equal(ninja.headline().props.answer, "home.safety.phone");
  assert.equal(ninja.headline().props.when, undefined);
  assert.equal(ninja.row("backups.cloud"), "off | backups.state.off");
  ninja.press("backups.cloud");
  assert.ok(ninja.text().includes("backups.cloudSignedOut"));
  assert.ok(ninja.find("menu.account.signIn.choose"));
  assert.equal(ninja.find("backups.syncNow"), undefined);
  ninja.press("backups.cloud");
  ninja.press("home.safety.backUp");
  assert.equal(ninja.find("home.safety.backUp"), undefined, "the open place has the button");
  assert.ok(ninja.text().includes("backups.readableBackup"));
  assert.deepEqual(ninja.operations, [], "opening a provider does not turn on backup");

  const connectionGate = deferred<boolean>();
  ninja.enableValue(connectionGate.promise);
  const connect = ninja.find("backups.connect")!.props.onPress;
  connect();
  connect();
  ninja.render();
  assert.deepEqual(ninja.operations, [["connect", "googleDrive"]]);
  assert.equal([...ninja.backHandlers][0](), true);
  connectionGate.resolve(false);
  await ninja.flush();
  assert.equal(ninja.row("backups.googleDrive"), "off | backups.state.off");
  ninja.enableValue(true);
  ninja.press("backups.connect");
  await ninja.flush();
  assert.equal(ninja.row("backups.googleDrive"), "up | backups.noBackupYet");
  assert.ok(ninja.text().includes("backups.automaticOn"));
  assert.ok(ninja.text().includes("test@example.org"));
  ninja.press("backups.backUpNow");
  await ninja.flush();
  assert.equal(ninja.row("backups.googleDrive"), "tick | backups.state.saved | ago:2000");
  assert.equal(ninja.headline().props.mark, "tick");
  assert.equal(ninja.headline().props.when, 'backups.lastBackup{"when":"ago:2000"}');
  assert.ok(ninja.text().includes("date:2000"), "the exact time is one tap away");
  assert.equal(ninja.find("backups.backupSaved")!.props.variant, "success");
  ninja.providers.googleDrive!.changed = true;
  ninja.notify();
  await ninja.flush();
  assert.equal(ninja.find("backups.backupSaved"), undefined);
  assert.equal(ninja.find("backups.backUpNow")!.props.disabled, false);
  assert.equal(
    ninja.row("backups.googleDrive"),
    'up | home.safety.copyLater | backups.lastBackup{"when":"ago:2000"}',
  );
  ninja.press("backups.icloudDrive");
  ninja.press("backups.connect");
  await ninja.flush();
  ninja.providers.icloudDrive!.savedAt = 3000;
  ninja.providers.icloudDrive!.pending = true;
  ninja.notify();
  await ninja.flush();
  assert.ok(ninja.text().includes('backups.backupQueued{"when":"date:3000"}'));
  assert.ok(!ninja.text().includes("backups.lastBackup"));
  assert.equal(
    ninja.row("backups.icloudDrive"),
    "up | backups.noBackupYet",
    "a copy that still waits to upload is not a backup",
  );
  assert.equal(ninja.find("backups.uploadQueued")!.props.disabled, true);
  ninja.press("backups.turnOff");
  await ninja.flush();
  assert.equal(ninja.row("backups.icloudDrive"), "off | backups.state.off");
  assert.ok(ninja.row("backups.googleDrive").includes("ago:2000"));
  ninja.hooks.unmount();

  const restore = fixture({ signedIn: false, directRestore: true, platform: "ios" });
  await restore.flush();
  assert.equal(restore.find("backups.syncNow"), undefined);
  assert.equal(restore.find("backups.connect"), undefined);
  assert.equal(restore.find("backups.saveFile"), undefined);
  const restoreActions = nodes(restore.hooks.tree);
  const restoreFromFile = restore.find("backups.restoreFile")!;
  assert.equal(restoreFromFile.type, "Button");
  assert.equal(restoreFromFile.props.variant, "primary");
  assert.equal(restoreFromFile.props.fullWidth, true);
  assert.equal(restoreFromFile.props.icon, "folder-open-outline");
  assert.ok(restoreActions.indexOf(restoreFromFile) < restoreActions.indexOf(restore.find("backups.googleDrive")!));
  assert.equal(restoreActions.filter((node) => node.props.label === "backups.restoreFile").length, 1);
  const remote = { name: "personal-copy.zip", createdAt: 1234 };
  restore.findValue(remote);
  restore.press("backups.googleDrive");
  await restore.flush();
  assert.equal(restore.dialog().props.visible, true);
  assert.ok(restore.dialog().props.description.includes("personal-copy.zip"));
  assert.ok(restore.dialog().props.description.includes("date:1234"));
  assert.deepEqual(restore.cloudRestores, []);
  const canceledConfirm = restore.dialog().props.onConfirm;
  restore.dialog().props.onCancel();
  canceledConfirm();
  assert.deepEqual(restore.cloudRestores, [], "cancel clears the pending restore immediately");
  restore.press("backups.googleDrive");
  await restore.flush();
  const confirm = restore.dialog().props.onConfirm;
  confirm();
  confirm();
  await restore.flush();
  assert.equal(restore.cloudRestores.length, 1);
  assert.equal(restore.cloudRestores[0], remote, "the opaque restore choice stays intact");
  assert.deepEqual(restore.operations, [
    ["find", "googleDrive"],
    ["find", "googleDrive"],
  ]);
  restore.findValue(null);
  restore.press("backups.icloudDrive");
  await restore.flush();
  assert.ok(restore.text().includes("backups.noRemoteBackup"));
  restore.findValue(undefined);
  restore.press("backups.googleDrive");
  await restore.flush();
  assert.equal(restore.dialog().props.visible, false);
  assert.ok(!restore.text().includes("backups.noRemoteBackup"));
  restore.findError(new PersonalCloudProviderError("reconnect"));
  restore.press("backups.icloudDrive");
  await restore.flush();
  assert.ok(restore.text().includes("backups.icloudUnavailable"));
  restore.setOffline(true);
  assert.equal(restore.find("backups.googleDrive")!.props.disabled, true);
  assert.equal(restore.find("backups.restoreFile")!.props.disabled, false);
  const restoreGate = deferred<boolean>();
  restore.fileRestoreGate(restoreGate.promise);
  restore.press("backups.restoreFile");
  assert.equal(restore.find("backups.restoreFile")!.props.loading, true);
  assert.equal(restore.find("backups.restoreFile")!.props.disabled, true);
  assert.ok(!nodes(restore.hooks.tree).some((node) => node.type === "Spinner"));
  restoreGate.resolve(false);
  await restore.flush();
  assert.deepEqual(restore.fileRestores, [[]]);
  restore.fileError(new PersonalBackupError("invalid"));
  restore.press("backups.restoreFile");
  await restore.flush();
  assert.equal(restore.fileRestores.length, 2);
  assert.ok(restore.text().includes("backups.error.invalid"));
  restore.hooks.unmount();

  const localSave = fixture();
  localSave.setOffline(true);
  await localSave.flush();
  assert.equal(localSave.find("backups.restoreFile")!.type, "NavRow");
  assert.equal(localSave.find("backups.saveFile")!.props.disabled, false);
  const saveGate = deferred<SavedFile>();
  localSave.fileSaveValue(saveGate.promise);
  const save = localSave.find("backups.saveFile")!.props.onPress;
  save();
  save();
  localSave.render();
  assert.equal(localSave.fileSaves, 1);
  assert.equal(localSave.find("backups.restoreFile")!.props.disabled, true);
  assert.equal([...localSave.backHandlers][0](), true);
  const saved = {
    displayName: "Kaata-backup.zip",
    coverage: { included: 1, skipped: 2, skippedPending: 1 },
  };
  saveGate.resolve(saved);
  await localSave.flush();
  assert.deepEqual(localSave.toasts, [["backups.backupSaved", "success"]]);
  assert.ok(
    nodes(localSave.hooks.tree).some(({ type, props }) => type === "SafetyMark" && props.mark === "tick"),
    "a green tick stands beside the name of the file",
  );
  assert.ok(localSave.text().includes('backups.savedFile{"name":"Kaata-backup.zip"}'));
  assert.ok(localSave.text().includes('backups.coverage{"included":1,"skipped":2}'));
  assert.ok(localSave.text().includes("backups.skippedPending"));
  assert.deepEqual(localSave.operations, [], "phone save works without a connected provider");
  localSave.fileSaveValue(null);
  localSave.press("backups.saveFile");
  await localSave.flush();
  assert.ok(!localSave.text().includes("backups.savedFile"), "cancelling does not claim success");
  localSave.fileSaveError(new PersonalBackupError("saveUnavailable"));
  localSave.press("backups.saveFile");
  await localSave.flush();
  assert.ok(localSave.text().includes("backups.error.saveUnavailable"));
  localSave.fileSaveError(null);
  const staleSave = deferred<SavedFile>();
  localSave.fileSaveValue(staleSave.promise);
  localSave.press("backups.saveFile");
  localSave.identity("account-b");
  localSave.render();
  staleSave.resolve(saved);
  await localSave.flush();
  assert.ok(!localSave.text().includes("Kaata-backup.zip"), "hide a prior account’s save result");
  assert.equal(localSave.toasts.length, 1, "cancelled, failed and stale saves never show success");
  localSave.hooks.unmount();

  for (const stale of ["account", "aba", "focus", "unmount"] as const) {
    const f = fixture();
    await f.flush();
    f.press("backups.googleDrive");
    const pending = deferred<BackupChoice>();
    f.findValue(pending.promise);
    f.press("backups.restoreLatest");
    if (stale === "account" || stale === "aba") {
      f.identity("account-b");
      if (stale === "aba") f.identity("account-a");
      f.render();
    } else if (stale === "focus") {
      f.focus(false);
      f.focus(true);
    } else f.hooks.unmount();
    pending.resolve(remote);
    if (stale === "unmount") await settleUI();
    else await f.flush();
    assert.equal(f.dialog().props.visible, false, stale + " cannot show an old restore");
    assert.deepEqual(f.cloudRestores, []);
    assert.equal(f.hooks.lateWrites, 0);
    if (stale !== "unmount") f.hooks.unmount();
  }

  const staleRead = fixture();
  await staleRead.flush();
  staleRead.press("backups.cloud");
  const retained = staleRead.find("backups.restoreCloud")!.props.onPress;
  const lateStatus = deferred<any>();
  const lateProviders = deferred<any>();
  staleRead.statusGate(lateStatus.promise);
  staleRead.providerGate(lateProviders.promise);
  staleRead.notify();
  staleRead.statusGate(null);
  staleRead.providerGate(null);
  staleRead.identity("account-b");
  retained();
  assert.deepEqual(staleRead.routes, [], "old account actions are blocked before rerender");
  staleRead.status.vaults[0].name = "New account Kaata";
  await staleRead.flush();
  lateStatus.resolve({
    signedIn: true,
    vaults: [{ id: "old", name: "Old private Kaata", lastPushAt: 9999, pending: false }],
    localBackupAt: 9999,
  });
  lateProviders.resolve({
    googleDrive: { connection: { id: "old", label: "old@example.org" }, savedAt: 9999 },
  });
  await staleRead.flush();
  staleRead.press("backups.cloud");
  assert.ok(staleRead.text().includes("New account Kaata"));
  assert.ok(!staleRead.text().includes("Old private Kaata"));
  assert.equal(staleRead.row("backups.googleDrive"), "off | backups.state.off");
  staleRead.hooks.unmount();

  const lifecycle = fixture();
  await lifecycle.flush();
  const reads = lifecycle.reads;
  assert.equal(lifecycle.timers.size, 1);
  lifecycle.appState("background");
  assert.equal(lifecycle.timers.size, 0);
  lifecycle.press("backups.googleDrive");
  assert.equal(lifecycle.find("backups.connect"), undefined);
  lifecycle.appState("active");
  await lifecycle.flush();
  assert.ok(lifecycle.reads > reads, "returning to Settings refreshes backup status");
  lifecycle.press("backups.cloud");
  lifecycle.setOffline(true);
  lifecycle.press("backups.syncNow");
  assert.equal(lifecycle.syncs, 0);
  lifecycle.setOffline(false);
  lifecycle.syncError(new BackupSyncError("incomplete"));
  lifecycle.press("backups.syncNow");
  await lifecycle.flush();
  assert.ok(lifecycle.text().includes("backups.syncFailed"));
  assert.ok(!lifecycle.text().includes("backups.lastUpload"));
  lifecycle.hooks.unmount();
  assert.equal(lifecycle.timers.size, 0);

  // Another kaata that is stuck speaks for all of them, and one tap sends it.
  const second = fixture();
  second.status.vaults[0].pending = false;
  second.status.cloudUpToDate = true;
  await second.flush();
  assert.equal(second.headline().props.mark, "tick");
  assert.deepEqual([...new Set(second.asked)], ["vault-a"]);
  second.status.vaults.push({ id: "vault-b", name: "Branch", lastPushAt: 700, pending: true });
  second.status.cloudUpToDate = false;
  second.stuck.add("vault-b");
  second.notify();
  await second.flush();
  assert.ok(second.asked.includes("vault-b"));
  assert.equal(second.headline().props.mark, "wait");
  const named = (...names: string[]) => names.map((name) => `backups.kaataName{"name":"${name}"}`);
  assert.equal(
    second.headline().props.who,
    "backups.unsent.onlyIn" + JSON.stringify({ names: named("Branch")[0] }),
    "Home speaks about the open kaata, so the other one is named",
  );
  assert.equal(second.headline().props.when, undefined, "no last backup beside unsent entries");
  assert.equal(second.row("backups.cloud"), "wait | home.safety.slow");
  second.setOffline(true);
  assert.equal(second.headline().props.mark, "offline");
  assert.equal(second.find("backups.syncNow"), undefined, "nothing to press without internet");
  second.setOffline(false);
  second.press("backups.syncNow");
  await second.flush();
  assert.equal(second.syncs, 1);
  assert.equal(second.headline().props.mark, "tick");
  assert.equal(second.headline().props.who, undefined);
  assert.equal(second.find("backups.restoreCloud"), undefined, "nothing unfolds on its own");
  const [shop, branch] = named("Shop", "Branch");
  for (const vault of second.status.vaults) vault.pending = true;
  second.stuck.add("vault-a");
  second.notify();
  await second.flush();
  assert.equal(
    second.headline().props.who,
    "backups.unsent.in" +
      JSON.stringify({ names: "home.safety.both" + JSON.stringify({ first: shop, second: branch }) }),
  );
  second.status.vaults.push({ id: "vault-c", name: "Store", lastPushAt: 700, pending: true });
  second.stuck.add("vault-c");
  second.notify();
  await second.flush();
  assert.equal(
    second.headline().props.who,
    "backups.unsent.in" +
      JSON.stringify({ names: "backups.unsent.more" + JSON.stringify({ name: shop, count: "2" }) }),
  );
  // One that is only on its way isn't named beside one that takes too long.
  second.stuck.delete("vault-a");
  second.stuck.delete("vault-c");
  second.notify();
  await second.flush();
  assert.equal(second.headline().props.who, "backups.unsent.in" + JSON.stringify({ names: branch }));
  second.hooks.unmount();

  // The box says what is safe, what isn't sent and why. Sending happens in it.
  const box = fixture();
  const shopVault = box.status.vaults[0];
  box.stuck.add("vault-a");
  box.safeAt.set("vault-a", 5000);
  shopVault.why = "unreachable";
  box.notify();
  await box.flush();
  assert.equal(box.headline().props.places, "backups.why.unreachable");
  assert.equal(box.headline().props.until, 'backups.until{"when":"ago:5000"}');
  assert.equal(box.headline().props.when, undefined);
  shopVault.why = "files";
  box.notify();
  await box.flush();
  assert.equal(box.headline().props.places, "backups.why.files");
  assert.equal(box.headline().props.until, undefined, "the amounts have arrived");
  shopVault.why = "unreachable";
  box.notify();
  await box.flush();
  const sending = deferred<void>();
  box.syncGate(sending.promise);
  box.syncError(new BackupSyncError("unreachable"));
  box.press("backups.syncNow");
  assert.deepEqual(
    [box.find("backups.syncNow")!.props.loading, box.find("backups.syncNow")!.props.disabled],
    [true, true],
    "the button stays while it sends",
  );
  sending.resolve();
  await box.flush();
  const inBox = (text: string) =>
    nodes(box.headline()).some((node) => node.type === "Text" && node.props.children === text);
  for (const [code, text] of [
    ["unreachable", "backups.sync.unreachable"],
    ["offline", "backups.sync.offline"],
    ["incomplete", "backups.syncFailed"],
  ]) {
    box.syncError(new BackupSyncError(code));
    box.press("backups.syncNow");
    await box.flush();
    assert.ok(inBox(text), code);
    assert.ok(box.find("backups.syncNow"), "it can be tried again");
  }
  // The queue emptied by itself in the meantime. "Not sent" would be wrong now.
  shopVault.pending = false;
  box.status.cloudUpToDate = true;
  box.notify();
  await box.flush();
  assert.ok(!inBox("backups.syncFailed"));
  assert.equal(box.headline().props.mark, "tick");
  shopVault.pending = true;
  box.status.cloudUpToDate = false;
  box.syncError(null);
  box.notify();
  await box.flush();
  box.press("backups.syncNow");
  await box.flush();
  assert.equal(box.headline().props.mark, "tick");
  assert.ok(inBox("backups.sync.sent"));
  assert.equal(box.find("backups.syncNow"), undefined);
  // The next entry isn't part of what was sent.
  shopVault.pending = true;
  box.status.cloudUpToDate = false;
  box.notify();
  await box.flush();
  assert.ok(!inBox("backups.sync.sent"));
  // Trying again can't help here, so there is no button that would only fail.
  Object.assign(shopVault, { why: "refused", canSend: false });
  box.notify();
  await box.flush();
  assert.equal(box.headline().props.places, "backups.why.refused");
  assert.equal(box.find("backups.syncNow"), undefined);
  box.setOffline(true);
  assert.equal(box.headline().props.places, "backups.why.refused", "internet won't help either");
  // A refused tally is only on the page of its customer, so the words name him.
  shopVault.notSentTo = "Ahmad";
  box.notify();
  await box.flush();
  assert.equal(box.headline().props.places, 'backups.why.refusedOf{"name":"Ahmad"}');
  delete shopVault.notSentTo;
  shopVault.canSend = true;
  box.notify();
  await box.flush();
  assert.equal(box.headline().props.places, "home.safety.whenOnline");
  box.setOffline(false);
  box.press("backups.cloud");
  assert.equal(
    nodes(box.hooks.tree).filter((node) => node.props.label === "backups.syncNow").length,
    1,
  );
  assert.ok(box.text().includes("backups.why.refused"));
  box.hooks.unmount();

  // What needs him is amber on its own row, and the headline leads to it.
  const lost = fixture({
    connected: {
      googleDrive: {
        connection: { id: "cloud-account" },
        savedAt: 2000,
        error: "reconnect",
        coverage: { included: 1, skipped: 1, skippedPending: 1 },
      },
    },
  });
  lost.status.vaults[0].pending = false;
  await lost.flush();
  assert.equal(lost.headline().props.mark, "tick", "Kaata Cloud still has everything");
  assert.equal(
    lost.row("backups.googleDrive"),
    'ask | backups.state.cut | backups.lastBackup{"when":"ago:2000"} | backups.coverage{"included":1,"skipped":1}',
  );
  lost.press("backups.reconnect");
  await lost.flush();
  assert.deepEqual(lost.operations, [["connect", "googleDrive"]]);
  assert.ok(lost.find("backups.restoreLatest"), "the drive is unfolded");
  lost.hooks.unmount();

  // The line on Home asks for one drive, once and never through the address.
  const cut: PersonalCloudStatus = { connection: { id: "cloud-account" }, error: "reconnect" };
  for (const [startOffline, status, connect, connects] of [
    [false, cut, true, true],
    [true, cut, true, false],
    [false, { ...cut, error: undefined }, true, false],
    [false, { ...cut, error: "tooLarge" }, false, false],
  ] as const) {
    askBackups({ drive: "googleDrive", connect });
    const f = fixture({ startOffline, connected: { googleDrive: status } });
    await f.flush();
    assert.ok(f.find("backups.restoreLatest"), "the drive is unfolded");
    assert.deepEqual(f.operations, connects ? [["connect", "googleDrive"]] : []);
    f.notify();
    await f.flush();
    assert.equal(f.operations.length, connects ? 1 : 0, "it starts once");
    f.hooks.unmount();
    const again = fixture({ connected: { googleDrive: cut } });
    await again.flush();
    assert.equal(again.find("backups.restoreLatest"), undefined);
    assert.deepEqual(again.operations, []);
    again.hooks.unmount();
  }
  askBackups({ drive: "googleDrive", connect: true });
  const switched = fixture({ connected: { googleDrive: cut } });
  switched.identity("account-b");
  await switched.flush();
  assert.deepEqual(switched.operations, [], "another account didn't ask for this");
  switched.hooks.unmount();

  console.log(
    "PASS Backups UI: opt-in destinations, provider status, read-only recovery, files and session isolation",
  );
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
