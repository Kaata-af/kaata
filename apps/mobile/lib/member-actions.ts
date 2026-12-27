// What can be done to one person of a kaata. No screen and no words here: every
// function answers what happened and the page picks the sentence. Permissions
// are checked again on the server and in the ledger (projection/role-gate).
import {
  applyForCurrentSession,
  captureCurrentSession,
  type SessionSnapshot,
} from "./auth";
import { getDb } from "./db-tx";
import { appendVaultMemberRemoved, appendVaultMemberRoleChanged } from "./event-log";
import { inventoryAccessChoices, parseInventoryAccess, type InventoryAccess } from "./inventory-access";
import {
  readMemberCreditPermission,
  refreshMemberCreditPermissions,
  saveMemberCreditPermission,
  type MemberCreditPermission,
} from "./member-credit-permissions";
import {
  findLimitedRole,
  isLimitedVisibility,
  limitedPermissions,
  limitedRoleName,
  normalVisibility,
  switchesFit,
} from "./member-lines";
import {
  membersChanged,
  noteAccess,
  noteCredit,
  noteInvitations,
  noteOwnRole,
  refreshMembers,
  refreshOwnRoles,
} from "./members-store";
import { endInvitation, type SentInvitation, type TakeBackResult } from "./sent-invitations";
import { invalidateVaultRoleCache } from "./use-vault-role";
import {
  listVaults,
  revokeMember,
  saveInventoryAccess,
  saveTransactionPermission,
  setMemberRole,
  type VaultListingMember,
  type VaultVisibility,
} from "./vault-api";
import {
  assignCustomRole,
  readCustomRoles,
  saveCustomRole,
  type CustomVaultRole,
} from "./vault-custom-roles";
import { parseVaultRole, VAULT_ROLE_RANK } from "./vault-roles";
import type { VaultRole } from "./events";

export type ActionFailure =
  | "offline"
  | "signed_out"
  | "owner_only"
  | "needs_sign_in"
  | "changed"
  | "not_member"
  | "failed";
type Delivery = "yes" | "later" | "refused";
export type ActionResult =
  | {
      ok: true;
      delivered: boolean;
      /** A signed change is saved at once; this says later how it went. */
      sent?: Promise<Delivery>;
    }
  | { ok: false; reason: ActionFailure };

export type ActionScope = {
  vaultId: string;
  accountId: string | null;
  /** An admin asks the server first; an owner signs an event, also offline. */
  manager: boolean;
  owners: number;
  /** Same kaata, same account, still allowed. Checked before every write. */
  current: () => boolean;
};
type Target = { id: string; role: VaultRole };

const no = (reason: ActionFailure): ActionResult => ({ ok: false, reason });

export function actionFailure(error: unknown): ActionFailure {
  const {
    name,
    status,
    code,
    reason,
    kind,
  } = (error ?? {}) as Partial<Record<"name" | "status" | "code" | "reason" | "kind", unknown>>;
  if (name === "SessionChangedError") return "changed";
  if (reason === "member_cloud_enrollment_required") return "needs_sign_in";
  if (kind === "role_gate" || status === 403 || code === "owner_only" || reason === "owner_only")
    return "owner_only";
  if (status === 401 || reason === "sign_in_required") return "signed_out";
  if (code === "target_not_member" || reason === "target_not_member") return "not_member";
  if (status === 0 || name === "TypeError" || name === "AbortError") return "offline";
  return "failed";
}

// Writes about one person wait for each other. Another person's do not.
const queues = new Map<string, Promise<unknown>>();
function inTurn<T>(scope: ActionScope, id: string, work: () => Promise<T>): Promise<T> {
  const key = `${scope.vaultId}\0${id}`;
  const turn = (queues.get(key) ?? Promise.resolve()).then(work, work);
  const rest = turn.catch(() => undefined);
  queues.set(key, rest);
  void rest.then(() => {
    if (queues.get(key) === rest) queues.delete(key);
  });
  return turn;
}

/** Runs one online write with the session it started with. */
function online(
  scope: ActionScope,
  id: string,
  work: (session: SessionSnapshot) => Promise<ActionFailure | void>,
): Promise<ActionResult> {
  return inTurn(scope, id, async () => {
    try {
      if (!scope.current()) return no("changed");
      const session = await captureCurrentSession();
      if (!session.jwt) return no("signed_out");
      if (!scope.current() || session.accountId !== scope.accountId) return no("changed");
      const refused = await work(session);
      return refused ? no(refused) : { ok: true, delivered: true };
    } catch (error) {
      return no(scope.current() ? actionFailure(error) : "changed");
    }
  });
}

const DELIVERY_WAIT_MS = 2_500;

/** Gives the change a moment to leave this phone. The change itself is saved. */
async function delivery(vaultId: string, eventId: string): Promise<Delivery> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const session = await captureCurrentSession();
    if (!session.jwt) return "later";
    const { syncOnce } = await import("./sync/scheduler");
    await Promise.race([
      syncOnce({ vaultId }).catch(() => undefined),
      new Promise((done) => {
        timer = setTimeout(done, DELIVERY_WAIT_MS);
      }),
    ]);
    const row = await (await getDb()).getFirstAsync<{
      server_acked_at: number | null;
      rejected_at: number | null;
    }>("SELECT server_acked_at, rejected_at FROM event_log WHERE event_id = ?", eventId);
    return row?.rejected_at != null ? "refused" : row?.server_acked_at != null ? "yes" : "later";
  } catch {
    return "later";
  } finally {
    clearTimeout(timer);
  }
}

// An admin's change is the server's first. The mirror is then stamped so this
// phone shows it at once; the person's own phone heals from the listing.
async function stampMirror(
  scope: ActionScope,
  id: string,
  column: "role" | "revoked_at",
  value: string | number,
): Promise<void> {
  const db = await getDb();
  await db.runAsync(
    `UPDATE vault_members_mirror SET ${column} = ? WHERE vault_id = ? AND account_id = ?`,
    value,
    scope.vaultId,
    id,
  );
  invalidateVaultRoleCache(scope.vaultId);
}

/** The server refused a signed change: this phone must not show it as done. */
async function putBack(
  scope: ActionScope,
  id: string,
  column: "role" | "revoked_at",
  before: string | null,
  now?: string,
): Promise<void> {
  const db = await getDb();
  // Another change may have followed; that one stays.
  await db.runAsync(
    `UPDATE vault_members_mirror SET ${column} = ?
      WHERE vault_id = ? AND account_id = ? AND ${now === undefined ? `${column} IS NOT NULL` : `${column} = ?`}`,
    ...[before, scope.vaultId, id, ...(now === undefined ? [] : [now])],
  );
  invalidateVaultRoleCache(scope.vaultId);
}

function outOfReach(scope: ActionScope, person: Target, role?: VaultRole): boolean {
  if (person.role === "owner" && scope.owners <= 1) return true;
  return (
    scope.manager &&
    (VAULT_ROLE_RANK[person.role] >= VAULT_ROLE_RANK.manager ||
      (!!role && VAULT_ROLE_RANK[role] >= VAULT_ROLE_RANK.manager))
  );
}

export function changeRole(
  scope: ActionScope,
  person: Target,
  role: Exclude<VaultRole, "owner">,
): Promise<ActionResult> {
  return inTurn(scope, person.id, async () => {
    if (!scope.current()) return no("changed");
    if (outOfReach(scope, person, role)) return no("owner_only");
    try {
      if (scope.manager) {
        if (!(await captureCurrentSession()).jwt) return no("signed_out");
        await setMemberRole(scope.vaultId, person.id, role);
        await stampMirror(scope, person.id, "role", role);
        return { ok: true, delivered: true };
      }
      const { event_id } = await appendVaultMemberRoleChanged({
        targetVaultId: scope.vaultId,
        accountId: person.id,
        role,
      });
      membersChanged();
      // The page doesn't wait for this. Own roles can be given again as soon as
      // the server lists the new role.
      const sent = delivery(scope.vaultId, event_id).then(async (answer) => {
        try {
          if (answer === "refused") await putBack(scope, person.id, "role", person.role, role);
          if (!scope.current()) return answer;
          // The new role ends their own role on the server, whenever it arrives.
          if (answer === "later")
            await noteOwnRole(scope.vaultId, person.id, null, await captureCurrentSession());
          else {
            const read = refreshMembers(scope.vaultId, true);
            if (answer === "refused") await read;
            else void read.catch(() => undefined);
          }
        } catch (error) {
          if (__DEV__) console.warn("[members] after a role change", error);
        }
        return answer;
      });
      return { ok: true, delivered: false, sent };
    } catch (error) {
      if (__DEV__) console.warn("[members] change role failed", error);
      return no(actionFailure(error));
    }
  });
}

export function takeAwayAccess(scope: ActionScope, person: Target): Promise<ActionResult> {
  return inTurn(scope, person.id, async () => {
    if (!scope.current()) return no("changed");
    if (outOfReach(scope, person)) return no("owner_only");
    try {
      if (scope.manager) {
        if (!(await captureCurrentSession()).jwt) return no("signed_out");
        await revokeMember(scope.vaultId, person.id);
        await stampMirror(scope, person.id, "revoked_at", Date.now());
        return { ok: true, delivered: true };
      }
      const { event_id } = await appendVaultMemberRemoved({
        targetVaultId: scope.vaultId,
        accountId: person.id,
      });
      membersChanged();
      const sent = await delivery(scope.vaultId, event_id);
      if (sent !== "refused") return { ok: true, delivered: sent === "yes" };
      await putBack(scope, person.id, "revoked_at", null);
      return no("failed");
    } catch (error) {
      if (__DEV__) console.warn("[members] take away failed", error);
      return no(actionFailure(error));
    }
  });
}

// The value on the phone may be another admin's old one: read the listing again
// before the write, and write with that same session.
async function freshSeat(
  scope: ActionScope,
  id: string,
  session: SessionSnapshot,
): Promise<VaultListingMember | ActionFailure> {
  const book = (await listVaults(session)).find((row) => row.vault_id === scope.vaultId);
  if (book?.role !== "owner") return "owner_only";
  const seat = book.members?.find((row) => row.account_id === id);
  if (!seat) return "not_member";
  if (seat.role === "owner") return "owner_only";
  return scope.current() ? seat : "changed";
}

export function saveDaybook(scope: ActionScope, id: string, allowed: boolean) {
  return online(scope, id, async (session) => {
    const seat = await freshSeat(scope, id, session);
    if (typeof seat === "string") return seat;
    if (typeof seat.can_access_transactions !== "boolean") return "failed";
    if (seat.can_access_transactions !== allowed)
      await saveTransactionPermission(scope.vaultId, id, allowed, session);
    await noteAccess(scope.vaultId, id, { daybook: allowed }, session);
  });
}

export function saveInventory(
  scope: ActionScope,
  id: string,
  mode: Exclude<InventoryAccess, "legacy">,
) {
  return online(scope, id, async (session) => {
    const seat = await freshSeat(scope, id, session);
    if (typeof seat === "string") return seat;
    const role = parseVaultRole(seat.role);
    const saved = parseInventoryAccess(seat.inventory_access);
    if (!role || saved === undefined || !inventoryAccessChoices(role).includes(mode))
      return "failed";
    if (saved !== mode) await saveInventoryAccess(scope.vaultId, id, mode, session);
    await noteAccess(scope.vaultId, id, { inventory: mode }, session);
  });
}

export function saveCredit(scope: ActionScope, person: Target, value: MemberCreditPermission) {
  return online(scope, person.id, async (session) => {
    if (VAULT_ROLE_RANK[person.role] >= VAULT_ROLE_RANK.manager) return "owner_only";
    await refreshMemberCreditPermissions(scope.vaultId, session);
    const saved = await readMemberCreditPermission(scope.vaultId, person.id);
    if (!scope.current()) return "changed";
    if (saved !== value)
      await saveMemberCreditPermission(scope.vaultId, person.id, value, session);
    await applyForCurrentSession(session, async () => noteCredit(scope.vaultId, person.id, value));
  });
}

/** Null gives the ordinary role back. The role must start from the person's own. */
export function giveOwnRole(scope: ActionScope, id: string, role: CustomVaultRole | null) {
  return online(scope, id, (session) => assign(scope, id, role, session));
}

async function assign(
  scope: ActionScope,
  id: string,
  role: CustomVaultRole | null,
  session: SessionSnapshot,
): Promise<void> {
  await assignCustomRole(scope.vaultId, id, role?.id ?? null, session);
  // Shown from here on, also when the roles can't be read again right now.
  await noteOwnRole(scope.vaultId, id, role, session);
  await refreshOwnRoles(scope.vaultId, session);
}

/** Undo of a role change. The own role the person had can only be given back
 *  when the server knows the old role again. */
export async function undoRole(
  scope: ActionScope,
  person: Target,
  before: { role: Exclude<VaultRole, "owner">; ownRole: CustomVaultRole | null },
): Promise<ActionResult & { ownRoleLost?: boolean }> {
  const changed = await changeRole(scope, person, before.role);
  if (!changed.ok || !before.ownRole || scope.manager) return changed;
  const { syncOnce } = await import("./sync/scheduler");
  await syncOnce({ vaultId: scope.vaultId }).catch(() => undefined);
  const given = await giveOwnRole(scope, person.id, before.ownRole);
  return given.ok ? given : { ...changed, ownRoleLost: true };
}

/** The three "what they see" switches. They are own roles underneath: one that
 *  hides exactly this is used again, else it is made. None is ever edited here,
 *  because somebody else may have it. If the last step fails, nothing changed. */
export function saveVisibility(scope: ActionScope, person: Target, wanted: VaultVisibility) {
  return online(scope, person.id, async (session) => {
    const base = person.role;
    if (base !== "clerk" && base !== "viewer") return "failed";
    if (!isLimitedVisibility(wanted)) {
      return assign(scope, person.id, null, session);
    }
    const { roles, assignments } = await readCustomRoles(scope.vaultId, session);
    const present = assignments.find((row) => row.account_id === person.id)?.role_id;
    // Somebody gave them a role made by hand meanwhile: show that one instead.
    if (!switchesFit(roles.find((role) => role.id === present) ?? null)) {
      await refreshOwnRoles(scope.vaultId, session);
      return "failed";
    }
    let role = findLimitedRole(roles, base, wanted);
    if (!role) {
      if (!scope.current()) return "changed";
      await saveCustomRole(
        scope.vaultId,
        {
          name: limitedRoleName(
            base,
            wanted,
            roles.map((row) => row.name),
          ),
          base_role: base,
          permissions: limitedPermissions(base),
          visibility: normalVisibility(wanted),
        },
        undefined,
        session,
      );
      role = findLimitedRole((await readCustomRoles(scope.vaultId, session)).roles, base, wanted);
    }
    if (!role) return "failed";
    if (!scope.current()) return "changed";
    await assign(scope, person.id, role, session);
  });
}

export async function takeBackInvitation(
  scope: ActionScope,
  invitation: SentInvitation,
): Promise<TakeBackResult | "signed_out" | "changed"> {
  const answer: { result: TakeBackResult } = { result: "failed" };
  const run = await online(scope, invitation.id, async (session) => {
    answer.result = await endInvitation(
      scope.vaultId,
      invitation.inviteId,
      session,
      scope.current,
    );
    if (answer.result === "done" || answer.result === "ended")
      await noteInvitations(scope.vaultId, session, (rows) =>
        rows.filter((row) => row.inviteId !== invitation.inviteId),
      );
  });
  membersChanged();
  if (run.ok) return answer.result;
  return run.reason === "signed_out" || run.reason === "changed" ? run.reason : "failed";
}
