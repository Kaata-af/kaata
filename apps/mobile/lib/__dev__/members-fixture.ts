// The Members pages, run for real: their components, hooks, store and actions
// on a SQLite in memory. Only the phone (React Native, routes, keys), the
// session, the signer and the server are played here.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import ts from "typescript";
import { standardPrimary } from "../primary-theme";
import type { VaultRole } from "../events";
import type { InventoryAccess } from "../inventory-access";
import type { MemberCreditPermission } from "../member-credit-permissions";
import type { MemberReadmission } from "../member-readmission";
import type { CustomVaultRole } from "../vault-custom-role-policy";
import { withdrawalFailure } from "../vault-preferences-model";

const ROOT = path.resolve(__dirname, "../..");
export type Node = { type: any; props: Record<string, any>; key?: string };
type Instance = { type: unknown; slots: any[]; seen: number };

export const deferred = <T = void>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};
type Gate = ReturnType<typeof deferred<void>>;

/** One id per letter, in the shape of a real account. */
export const uuid = (letter: string) =>
  `${letter.repeat(8)}-${letter.repeat(4)}-4${letter.repeat(3)}-8${letter.repeat(3)}-${letter.repeat(12)}`;
export const ME = uuid("a");
export const OTHER_ACCOUNT = uuid("f");
export const PEER = uuid("b");

type ServerMember = {
  account_id: string;
  role: VaultRole;
  name?: string;
  email?: string;
  is_gold?: boolean;
  picture_url?: string;
  custom_role_name?: string;
  can_access_transactions?: boolean;
  inventory_access?: InventoryAccess;
};

export class SessionChangedError extends Error {
  name = "SessionChangedError";
}
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code = "",
  ) {
    super(code || String(status));
  }
}

const SCHEMA = `
  CREATE TABLE app_meta (key TEXT PRIMARY KEY, value TEXT);
  CREATE TABLE users (account_id TEXT PRIMARY KEY, display_name TEXT);
  CREATE TABLE vault_members_mirror (vault_id TEXT, account_id TEXT, role TEXT, display_name TEXT,
    accepted_at INTEGER, revoked_at INTEGER, PRIMARY KEY (vault_id, account_id));
  CREATE TABLE vault_member_profiles (viewer_account_id TEXT, vault_id TEXT, account_id TEXT,
    display_name TEXT, email TEXT, updated_at INTEGER,
    PRIMARY KEY (viewer_account_id, vault_id, account_id));
  CREATE TABLE vault_member_credit_permissions (vault_id TEXT, account_id TEXT,
    credit_limit_override TEXT, PRIMARY KEY (vault_id, account_id));
  CREATE TABLE event_log (event_id TEXT PRIMARY KEY, vault_id TEXT, event_type TEXT, target_id TEXT,
    appended_at INTEGER, server_acked_at INTEGER, rejected_at INTEGER, tombstone_reason TEXT);
  CREATE TABLE vault_device_registry (vault_id TEXT, account_id TEXT, device_id TEXT,
    removed_at_ms INTEGER);`;

const PAGES = {
  list: "app/vault/members",
  person: "app/vault/member/[accountId]",
  roles: "app/vault/custom-roles",
  leaveLimited: "components/members/LeaveLimited",
};

export function membersFixture(
  route: keyof typeof PAGES,
  options: {
    params?: Record<string, string>;
    props?: Record<string, unknown>;
    locale?: "en" | "fa" | "ps";
  } = {},
) {
  const sql = new DatabaseSync(":memory:");
  sql.exec(SCHEMA);
  const state = {
    vault: "v" as string | null,
    /** The account in app_meta: it stays after signing out. */
    stored: ME as string | null,
    session: ME as string | null,
    binding: 1,
    focused: true,
    epoch: 0,
    app: "active",
    online: true,
    /** What the server lists, per kaata. Null: everybody on this phone. */
    server: null as ServerMember[] | null,
    serverRole: null as VaultRole | null,
    sent: undefined as Record<string, unknown>[] | undefined,
    refuse: null as Error | null,
    returning: [] as MemberReadmission[],
    ownRoles: [] as CustomVaultRole[],
    assigned: {} as Record<string, string>,
    access: {} as Record<string, { daybook?: boolean; inventory?: InventoryAccess }>,
    credit: {} as Record<string, MemberCreditPermission>,
    /** Whether a sync takes the signed events away. */
    delivers: true,
    /** The server says no to every signed change. */
    rejects: false,
    fail: {} as Record<string, unknown>,
    gates: {} as Record<string, Gate | undefined>,
  };
  const calls: Record<string, any[][]> = {};
  const count = (name: string) => calls[name]?.length ?? 0;
  /** Every request goes through here: it can wait, and it can fail. */
  async function ask(name: string, ...args: any[]) {
    (calls[name] ??= []).push(args);
    const gate = state.gates[name];
    if (gate) {
      state.gates[name] = undefined;
      await gate.promise;
    }
    if (state.fail[name]) throw state.fail[name];
  }
  const toasts: { message: string; kind?: string; action?: { label: string; run: () => void } }[] =
    [];
  const queued: string[] = [];
  const routes: any[] = [];
  let backs = 0;

  // --- people -------------------------------------------------------------
  let clock = 1;
  const mirror = (id: string, role: VaultRole, extra: Record<string, unknown> = {}) =>
    sql
      .prepare("INSERT OR REPLACE INTO vault_members_mirror VALUES (?, ?, ?, ?, ?, ?)")
      .run(
        (extra.vault as string) ?? state.vault ?? "v",
        id,
        role,
        (extra.name as string) ?? null,
        extra.accepted === false ? null : ++clock,
        (extra.revoked as number) ?? null,
      );
  const removeFromMirror = (id: string) =>
    sql.prepare("DELETE FROM vault_members_mirror WHERE account_id = ?").run(id);
  const setSeat = (id: string, change: Record<string, any>) => {
    for (const [column, value] of Object.entries(change))
      sql
        .prepare(`UPDATE vault_members_mirror SET ${column} = ? WHERE account_id = ?`)
        .run(value, id);
  };
  const roleOf = (vault: string, id: string | null): VaultRole => {
    const row = sql
      .prepare(
        "SELECT role FROM vault_members_mirror WHERE vault_id=? AND account_id=? AND revoked_at IS NULL",
      )
      .get(vault, id ?? "") as { role: VaultRole } | undefined;
    return row?.role ?? "viewer";
  };
  const listed = (): ServerMember[] =>
    state.server ??
    (
      sql
        .prepare(
          "SELECT account_id, role, display_name AS name FROM vault_members_mirror WHERE vault_id=? AND revoked_at IS NULL AND accepted_at IS NOT NULL AND account_id NOT LIKE 'local:%'",
        )
        .all(state.vault) as unknown as ServerMember[]
    ).map((row) => ({ ...row, email: `${row.name}@example.test`.toLowerCase() }));
  const event = (type: string, target: string) => {
    const id = `event-${++clock}`;
    sql
      .prepare("INSERT INTO event_log VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL)")
      .run(id, state.vault, type, target, Date.now());
    return { event_id: id };
  };

  // --- React --------------------------------------------------------------
  const instances = new Map<string, Instance>();
  let current: Instance = { type: null, slots: [], seen: 0 };
  let cursor = 0;
  let dirty = true;
  let mounted = true;
  let lateWrites = 0;
  let frame = 0;
  let effects: (() => void)[] = [];
  let tree: any = null;
  const same = (a?: unknown[], b?: unknown[]) =>
    !!a && !!b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
  const react = {
    useState(initial: any) {
      const { slots } = current;
      const owner = current;
      const i = cursor++;
      if (!(i in slots)) slots[i] = typeof initial === "function" ? initial() : initial;
      return [
        slots[i],
        (value: any) => {
          if (!mounted) {
            lateWrites++;
            return;
          }
          const next = typeof value === "function" ? value(slots[i]) : value;
          if (Object.is(next, slots[i])) return;
          slots[i] = next;
          if (owner.seen === frame) dirty = true;
        },
      ];
    },
    useRef(value: any) {
      return (current.slots[cursor++] ??= { current: value });
    },
    useMemo(fn: () => any, deps: unknown[]) {
      const { slots } = current;
      const i = cursor++;
      if (!(i in slots) || !same(slots[i].deps, deps)) slots[i] = { deps, value: fn() };
      return slots[i].value;
    },
    useCallback(fn: any, deps: unknown[]) {
      return react.useMemo(() => fn, deps);
    },
    useEffect(fn: () => void | (() => void), deps?: unknown[]) {
      const { slots } = current;
      const i = cursor++;
      const before = slots[i];
      if (before && same(before.deps, deps)) return;
      const slot = (slots[i] = { deps, cleanup: undefined as void | (() => void) });
      effects.push(() => {
        before?.cleanup?.();
        slot.cleanup = fn();
      });
    },
    useSyncExternalStore(subscribe: (notify: () => void) => () => void, read: () => unknown) {
      react.useEffect(
        () =>
          subscribe(() => {
            dirty = true;
          }),
        [subscribe],
      );
      return read();
    },
  };
  const jsx = (type: any, props: any, key?: string): Node => ({ type, props: props ?? {}, key });
  function expand(node: any, at: string): any {
    if (Array.isArray(node)) return node.map((item, i) => expand(item, `${at}/${item?.key ?? i}`));
    if (!node || typeof node !== "object") return node;
    if (typeof node.type !== "function")
      return {
        ...node,
        props: { ...node.props, children: expand(node.props.children, `${at}/${node.type}`) },
      };
    const place = `${at}/${node.type.name}:${node.key ?? ""}`;
    let instance = instances.get(place);
    if (!instance || instance.type !== node.type)
      instances.set(place, (instance = { type: node.type, slots: [], seen: 0 }));
    instance.seen = frame;
    const [outer, outerCursor, outerEffects] = [current, cursor, effects];
    current = instance;
    cursor = 0;
    effects = [];
    const output = node.type(node.props);
    const own = effects;
    effects = outerEffects;
    [current, cursor] = [outer, outerCursor];
    const result = expand(output, place);
    effects.push(...own); // children first, as React does
    return result;
  }
  const leave = (instance: Instance) => instance.slots.forEach((slot) => slot?.cleanup?.());
  /** Draws once, and runs what the drawing asked for. */
  function draw() {
    dirty = false;
    frame++;
    effects = [];
    tree = expand(jsx(Screen, options.props), "");
    for (const [place, instance] of [...instances])
      if (instance.seen !== frame) {
        instances.delete(place);
        leave(instance);
      }
    effects.splice(0).forEach((run) => run());
  }

  // --- the phone ----------------------------------------------------------
  let timerId = 0;
  const timeouts = new Map<number, { fn: () => void; ms: number }>();
  const intervals = new Map<number, { fn: () => void; ms: number }>();
  const timers = {
    setTimeout: (fn: () => void, ms = 0) => (timeouts.set(++timerId, { fn, ms }), timerId),
    clearTimeout: (id: number) => void timeouts.delete(id),
    setInterval: (fn: () => void, ms: number) => (intervals.set(++timerId, { fn, ms }), timerId),
    clearInterval: (id: number) => void intervals.delete(id),
  };
  const appListeners = new Set<(next: string) => void>();
  const identityListeners = new Set<() => void>();
  const toast = {
    push: (message: string, kind?: string, action?: any) => toasts.push({ message, kind, action }),
  };
  const router = {
    push: (to: any) => routes.push(to),
    replace: (to: any) => routes.push(to),
    back: () => backs++,
    canGoBack: () => true,
  };
  const db = {
    getAllAsync: async (statement: string, ...args: any[]) => {
      const rows = sql.prepare(statement).all(...args);
      if (statement.startsWith("SELECT vmm.account_id")) await ask("readPeople");
      if (statement.includes("accepted_at, revoked_at FROM")) await ask("readAuthority");
      return rows;
    },
    getFirstAsync: async (statement: string, ...args: any[]) =>
      sql.prepare(statement).get(...args) ?? null,
    runAsync: async (statement: string, ...args: any[]) => sql.prepare(statement).run(...args),
    withTransactionAsync: (work: () => Promise<void>) => work(),
  };
  const meta = {
    get: async (key: string) =>
      key === "account_id"
        ? state.stored
        : (((sql.prepare("SELECT value FROM app_meta WHERE key=?").get(key) as any)?.value ??
            null) as string | null),
    set: async (key: string, value: string) =>
      void sql.prepare("INSERT OR REPLACE INTO app_meta VALUES (?, ?)").run(key, value),
  };
  const session = () => ({
    accountId: state.session,
    jwt: state.session ? `token-${state.binding}` : null,
    bindingVersion: state.binding,
  });
  // Sessions wait for each other, as in lib/auth.ts: one inside another hangs.
  let tail: Promise<unknown> = Promise.resolve();
  const guarded = (before: any, work: () => Promise<unknown>) => {
    const turn = tail.then(() => {
      if (before.accountId !== state.session || before.bindingVersion !== state.binding)
        throw new SessionChangedError();
      return work();
    });
    tail = turn.catch(() => undefined);
    return turn;
  };
  const named = (...names: string[]) => Object.fromEntries(names.map((name) => [name, name]));
  const saveAsked = (name: string, change: (...args: any[]) => void) => async (...args: any[]) => {
    await ask(name, ...args);
    change(...args);
  };

  const mocks: Record<string, any> = {
    react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "react-native": {
      ...named(
        "Pressable",
        "RefreshControl",
        "ScrollView",
        "Switch",
        "Text",
        "View",
        "ActivityIndicator",
        "KeyboardAvoidingView",
        "TextInput",
      ),
      Animated: { View: "Animated.View" },
      Platform: { OS: "android", select: (choices: any) => choices.android ?? choices.default },
      AccessibilityInfo: { announceForAccessibility() {}, sendAccessibilityEvent() {} },
      StyleSheet: { create: (styles: any) => styles, hairlineWidth: 1 },
      AppState: {
        get currentState() {
          return state.app;
        },
        addEventListener: (_: string, fn: (next: string) => void) => {
          appListeners.add(fn);
          return { remove: () => appListeners.delete(fn) };
        },
      },
    },
    "@expo/vector-icons": { Ionicons: "Ionicons" },
    "expo-localization": { getLocales: () => [{ languageCode: "en" }] },
    "expo-network": {
      useNetworkState: () => ({ isConnected: state.online, isInternetReachable: state.online }),
    },
    "expo-router": {
      useRouter: () => router,
      useLocalSearchParams: () => options.params ?? {},
      useFocusEffect: (fn: () => void | (() => void)) =>
        react.useEffect(() => (state.focused ? fn() : undefined), [fn, state.epoch]),
    },
    "react-native-safe-area-context": {
      SafeAreaView: "SafeAreaView",
      useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
    },
    "components/Button": named("Button"),
    "components/ConfirmDialog": named("ConfirmDialog"),
    "components/EmptyState": named("EmptyState"),
    "components/LoadingIndicator": named("LoadingIndicator"),
    "components/PublicPersonAvatar": named("PublicPersonAvatar"),
    "components/ScreenLoading": named("ScreenLoading"),
    "components/OptionSheet": named("OptionSheet"),
    "components/SettingsScreen": named("EmptyHint", "NavRow", "ScreenHeader", "SectionGap", "SectionHeader"),
    "components/members/Appear": named("Appear"),
    "components/Toast": {
      TOAST_LIFT: 48,
      useToast: () => toast,
      useToastOffset: () => 0,
      queuePendingToast: (message: string) => queued.push(message),
    },
    "lib/fonts": {
      fonts: new Proxy({}, { get: () => "font" }),
      monoLineHeight: (size: number) => size,
      sansLineHeight: (size: number) => size,
      trackingSafe: () => ({}),
    },
    "lib/primary-theme": { usePrimary: () => standardPrimary },
    "lib/format": { formatDate: () => "12 Jan" },
    "lib/auth": {
      SessionChangedError,
      captureCurrentSession: async () => {
        const now = session();
        await ask("captureSession");
        return now;
      },
      applyForCurrentSession: guarded,
      applyForUnchangedLocalSession: guarded,
    },
    "lib/db": {
      getAppMeta: meta.get,
      setAppMeta: meta.set,
      getLocalSelf: async () => ({ name: "Matin" }),
      listActiveVaults: async () => [{ id: "another" }, { id: "v" }],
      listRestorableVaults: async () => [],
    },
    "lib/db-tx": {
      getActiveVaultId: async () => state.vault,
      getActiveVaultIdSyncMaybe: () => state.vault,
      setActiveVaultId: async (id: string) => void (state.vault = id),
      clearActiveVaultId: async () => void (state.vault = null),
      getDb: async () => db,
      getSessionAccountIdSync: () => state.session,
      getAppMetaInTx: async (_: unknown, key: string) => meta.get(key),
      setAppMetaInTx: async (_: unknown, key: string, value: string) => meta.set(key, value),
      onAccountIdentityChanged: (listener: () => void) => {
        identityListeners.add(listener);
        return () => identityListeners.delete(listener);
      },
    },
    "lib/projection": { applyEventMutex: { runExclusive: (work: () => unknown) => work() } },
    "lib/effective-account": { resolveAccountIdCandidates: async (id: string) => [id] },
    "lib/event-log": {
      appendVaultMemberRemoved: async (input: any) => {
        await ask("signRemoved", input);
        setSeat(input.accountId, { revoked_at: 5 });
        return event("vault_member_removed", input.accountId);
      },
      appendVaultMemberRoleChanged: async (input: any) => {
        await ask("signRole", input);
        setSeat(input.accountId, { role: input.role });
        return event("vault_member_role_changed", input.accountId);
      },
    },
    "lib/sync/scheduler": {
      syncOnce: async (input: any) => {
        await ask("sync", input);
        if (state.rejects)
          sql.exec("UPDATE event_log SET rejected_at = 1 WHERE server_acked_at IS NULL");
        else if (state.delivers && state.online && state.session)
          sql.exec("UPDATE event_log SET server_acked_at = 1 WHERE rejected_at IS NULL");
      },
    },
    "lib/mesh/device-key": {
      ensureDeviceKey: async () => {},
      readOwnDevicePubkeys: async () => ({ current: "this-phone", retired: ["old-key"] }),
    },
    "lib/trust/account-id": { buildLocalAccountId: (key: string) => `local:${key}` },
    "lib/mesh/presence": { subscribePresence: () => () => {}, isPeerOnline: () => true },
    "lib/member-credit-permissions": {
      isMemberCreditPermission: (value: unknown) =>
        value === "inherit" || value === "enforce" || value === "bypass",
      readMemberCreditPermission: async (_: string, id: string) => state.credit[id] ?? "inherit",
      refreshMemberCreditPermissions: async (vault: string) => {
        await ask("readCredit", vault);
        for (const [id, value] of Object.entries(state.credit))
          sql
            .prepare("INSERT OR REPLACE INTO vault_member_credit_permissions VALUES (?, ?, ?)")
            .run(vault, id, value);
      },
      saveMemberCreditPermission: saveAsked("saveCredit", (_, id, value) => {
        state.credit[id] = value;
      }),
    },
    "lib/member-readmission": {
      listMemberReadmissions: async (vault: string) => {
        const rows = state.returning.map((row) => ({ ...row }));
        await ask("readReturning", vault);
        return rows;
      },
      completeMemberReadmission: async (
        vault: string,
        request: MemberReadmission,
        _: unknown,
        beforeDispatch: () => void,
      ) => {
        const gate = state.gates.beforeGiveBack;
        if (gate) await gate.promise;
        beforeDispatch();
        await ask("giveBack", vault, request);
        state.returning = state.returning.filter((row) => row.invite_id !== request.invite_id);
        mirror(request.account_id, request.role, { name: "Farid" });
      },
    },
    "lib/vault-api": {
      ApiError,
      fetchPendingInvitations: () => ask("readInvites"),
      listVaults: async () => {
        const role = state.serverRole ?? roleOf(state.vault ?? "", state.session);
        const members = listed().map((row) => ({
          ...row,
          ...(role === "owner" && row.role !== "owner"
            ? {
                can_access_transactions:
                  state.access[row.account_id]?.daybook ??
                  row.can_access_transactions ??
                  row.role === "manager",
                inventory_access:
                  state.access[row.account_id]?.inventory ?? row.inventory_access ?? "legacy",
              }
            : {}),
        }));
        const book = {
          vault_id: state.vault,
          role,
          members,
          can_access_transactions: role === "owner" || role === "manager",
          inventory_access: "view",
          ...(state.sent === undefined ? {} : { sent_invitations: state.sent }),
        };
        await ask("listVaults");
        if (state.refuse) throw state.refuse;
        return [book];
      },
      withdrawMemberInvitation: async (vault: string, invite: string) => {
        try {
          await ask("withdraw", vault, invite);
        } catch (error) {
          return error instanceof ApiError
            ? withdrawalFailure(error.status, error.code)
            : { ok: false, reason: "unavailable" };
        }
        if (state.sent) state.sent = [];
        return { ok: true };
      },
      leaveVault: saveAsked("leaveServer", () => {}),
      revokeMember: saveAsked("revoke", () => {}),
      setMemberRole: saveAsked("serverRole", () => {}),
      saveTransactionPermission: saveAsked("saveDaybook", (_, id, value) => {
        state.access[id] = { ...state.access[id], daybook: value };
      }),
      saveInventoryAccess: saveAsked("saveInventory", (_, id, value) => {
        state.access[id] = { ...state.access[id], inventory: value };
      }),
    },
    // What isn't sent yet when somebody leaves is in leave-kaata-selftest.ts.
    "lib/vault-leave-drain": { drainBeforeLeavingVault: async () => 0 },
    "lib/vault-custom-roles": {
      customRolePermissionsForPreset: (preset: string) =>
        load("lib/vault-custom-role-policy").customRolePermissionsForPreset(preset),
      readCustomRoles: async () => {
        await ask("readOwnRoles");
        return {
          roles: state.ownRoles.map((role) => ({ ...role })),
          assignments: Object.entries(state.assigned).map(([account_id, role_id]) => ({
            account_id,
            role_id,
          })),
          effective_role: null,
        };
      },
      saveCustomRole: saveAsked("saveOwnRole", (_, role, id) => {
        state.ownRoles = [...state.ownRoles, { ...role, id: id ?? `made-${state.ownRoles.length}` }];
      }),
      deleteCustomRole: saveAsked("deleteOwnRole", (_, id) => {
        state.ownRoles = state.ownRoles.filter((role) => role.id !== id);
      }),
      assignCustomRole: saveAsked("assign", (_, id, role) => {
        if (role) state.assigned[id] = role;
        else delete state.assigned[id];
      }),
    },
    "lib/vault-router": {
      transferVaultOwnership: async (
        vault: string,
        to: string,
        from: string | null,
        demote: string,
        guard: { expectedSession: any; shouldContinue: () => boolean },
      ) => {
        assert.equal(guard.expectedSession.accountId, state.session);
        assert.equal(guard.expectedSession.bindingVersion, state.binding);
        assert.equal(guard.shouldContinue(), true);
        await ask("transfer", { vault, to, from, demote });
        return transfer.result;
      },
      leaveVaultRouted: async (vault: string, id: string) => {
        await ask("leave", vault, id);
        return { ok: true };
      },
    },
    // The pure half of it is real; the reading half asks the phone above.
    "lib/use-vault-role": {
      readVaultRole: async (vault: string, id: string | null) => roleOf(vault, id),
      invalidateVaultRoleCache: () => {
        dirty = true;
      },
      useVaultRole: (vault: string, id: string | null) => roleOf(vault, id),
      useVaultPermission: (vault: string, id: string | null) => {
        const role = roleOf(vault, id);
        return role === "owner" || role === "manager";
      },
    },
  };
  const transfer = {
    result: { ok: true } as { ok: true } | { ok: false; error: { kind: string } },
  };

  const loaded = new Map<string, any>();
  function load(id: string): any {
    if (id in mocks) return mocks[id];
    if (loaded.has(id)) return loaded.get(id);
    const file = [".tsx", ".ts"].map((end) => path.join(ROOT, id + end)).find((candidate) => {
      try {
        readFileSync(candidate);
        return true;
      } catch {
        return false;
      }
    });
    assert.ok(file, `unexpected dependency ${id}`);
    const exports: any = {};
    loaded.set(id, exports);
    const code = compiled(file);
    new Function("require", "exports", ...Object.keys(timers), "__DEV__", "console", code)(
      (name: string) =>
        load(
          name.startsWith(".")
            ? path.relative(ROOT, path.resolve(path.dirname(file), name)).replaceAll("\\", "/")
            : name,
        ),
      exports,
      ...Object.values(timers),
      false,
      { ...console, warn() {} },
    );
    return exports;
  }
  load("lib/i18n").setLocale(options.locale ?? "en");
  const page = load(PAGES[route]);
  const Screen = page.default ?? page[route === "leaveLimited" ? "LeaveLimited" : route];

  // --- what a test does ----------------------------------------------------
  const settle = async () => {
    for (let tick = 0, draws = 0; tick < 250; tick++) {
      if (dirty && mounted) {
        assert.ok(draws++ < 60, "the page keeps drawing itself");
        draw();
      }
      await Promise.resolve();
    }
  };
  const inside = (node: any): Node[] =>
    Array.isArray(node)
      ? node.flatMap(inside)
      : !node || typeof node !== "object"
        ? []
        : [node, ...inside(node.props?.children)];
  const nodes = () => inside(tree);
  const words = (node: any): string =>
    Array.isArray(node)
      ? node.map(words).join("")
      : node && typeof node === "object"
        ? words(node.props?.children)
        : node == null || typeof node === "boolean"
          ? ""
          : String(node).replace(/[\u2066-\u2069]/g, "");
  /** Everything that can be read on the page, a line each. */
  const text = (node: any = tree): string[] => {
    if (Array.isArray(node)) return node.flatMap((item) => (item ? text(item) : []));
    if (!node || typeof node !== "object" || node.type === "ConfirmDialog") return [];
    if (node.type === "Text") return [words(node)];
    const { props } = node;
    return [
      ...["title", "label", "hint", "subtitle", "trailing"].flatMap((name) =>
        typeof props[name] === "string" ? [props[name].replace(/[\u2066-\u2069]/g, "")] : [],
      ),
      ...(props.children ? text(props.children) : []),
    ];
  };
  const labelOf = (node: Node) =>
    String(node.props.label ?? node.props.accessibilityLabel ?? "").replace(/[\u2066-\u2069]/g, "");
  /** What can be pressed, by the start of its name. */
  const find = (label: string) =>
    nodes().find((node) => !!node.props.onPress && labelOf(node).startsWith(label));
  const press = async (label: string) => {
    const node = find(label);
    assert.ok(node, `nothing to press called "${label}" in\n${text().join("\n")}`);
    assert.ok(!node.props.disabled, `"${label}" is off`);
    node.props.onPress();
    await settle();
  };
  const dialog = () => nodes().find((node) => node.type === "ConfirmDialog" && node.props.visible);
  const answer = async (yes: boolean) => {
    const open = dialog();
    assert.ok(open, "no question is open");
    open.props[yes ? "onConfirm" : "onCancel"]();
    await settle();
  };
  const run = async (ms: number, from = timeouts) => {
    for (const [id, timer] of [...from])
      if (timer.ms === ms) {
        if (from === timeouts) timeouts.delete(id);
        timer.fn();
      }
    await settle();
  };
  mirror(ME, "owner", { name: "Matin" });
  mirror(PEER, "clerk", { name: "Jamil" });

  return {
    state,
    sql,
    db,
    transfer,
    calls,
    count,
    toasts,
    queued,
    routes,
    get backs() {
      return backs;
    },
    get lateWrites() {
      return lateWrites;
    },
    get tree() {
      return tree;
    },
    timeouts,
    intervals,
    appListeners,
    store: load("lib/members-store") as typeof import("../members-store"),
    ledger: load("lib/ledger-events") as typeof import("../ledger-events"),
    load,
    mirror,
    removeFromMirror,
    setSeat,
    event,
    settle,
    draw,
    nodes,
    text,
    words,
    find,
    press,
    dialog,
    answer,
    /** Runs what waits for this long. */
    after: (ms: number) => run(ms),
    every: (ms: number) => run(ms, intervals),
    async pull() {
      const scroll = nodes().find((node) => node.props.refreshControl);
      assert.ok(scroll, "the page can be pulled");
      scroll.props.refreshControl.props.onRefresh();
      await settle();
    },
    async app(next: string) {
      state.app = next;
      for (const listener of [...appListeners]) listener(next);
      await settle();
    },
    async focus(on: boolean) {
      state.focused = on;
      state.epoch++;
      dirty = true;
      await settle();
    },
    async redraw() {
      dirty = true;
      await settle();
    },
    /** A sign-in, sign-out or another account. */
    async signIn(id: string | null, stored = id ?? state.stored) {
      state.session = id;
      state.stored = stored;
      state.binding++;
      for (const listener of [...identityListeners]) listener();
      dirty = true;
      await settle();
    },
    unmount() {
      for (const instance of instances.values()) leave(instance);
      instances.clear();
      mounted = false;
      dirty = false;
    },
  };
}
export type MembersFixture = ReturnType<typeof membersFixture>;

const sources = new Map<string, string>();
function compiled(file: string): string {
  let code = sources.get(file);
  if (!code) {
    code = ts.transpileModule(readFileSync(file, "utf8"), {
      fileName: file,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
        target: ts.ScriptTarget.ES2022,
      },
    }).outputText;
    sources.set(file, code);
  }
  return code;
}
