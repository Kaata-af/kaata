// Current account profiles are mutable and authorized by the server listing.
// Keep them separate from signed membership admission names and role history.
import { applyForCurrentSession, captureCurrentSession } from "./auth";
import { getDb } from "./db-tx";
import { isPlaceholderSelfName, t } from "./i18n";
import { ApiError, listVaults, type InventoryAccess, type SentInvitation } from "./vault-api";
import type { VaultRole } from "./events";

const requests = new Map<string, number>();

/** Display-only evidence of accepted server memberships. Never an ACL or chain admission. */
export type MemberRosterSnapshot = {
  vaultId: string;
  viewerAccountId: string;
  members: {
    account_id: string;
    role: VaultRole;
    display_name: string | null;
    is_gold?: boolean;
    can_access_transactions?: boolean;
    inventory_access?: InventoryAccess;
    picture_url?: string;
    custom_role_name?: string;
  }[];
  /** What the server allows this account itself, for people who aren't told
   *  about anybody else. */
  viewerAccess?: { daybook: boolean; inventory?: InventoryAccess };
  /** Open invitations. Absent when the server doesn't tell. */
  sentInvitations?: SentInvitation[];
};

/** Refresh only cosmetic identity data. Never creates or changes membership. */
export async function refreshMemberProfiles(
  vaultId: string,
  onRoster?: (snapshot: MemberRosterSnapshot) => void,
): Promise<boolean> {
  const session = await captureCurrentSession();
  if (!vaultId || !session.accountId || !session.jwt) return false;
  const viewer = session.accountId;
  const key = `${viewer}\0${vaultId}`;
  const request = (requests.get(key) ?? 0) + 1;
  requests.set(key, request);
  const current = () => requests.get(key) === request;

  try {
    const listing = (await listVaults(session)).find((v) => v.vault_id === vaultId);
    return await applyForCurrentSession(session, async () => {
      if (!current()) return false;
      // Older backends omit members. Preserve usable offline data until a
      // supported server supplies an authoritative profile list.
      if (listing && !Array.isArray(listing.members)) return false;
      const db = await getDb();
      if (!current()) return false;
      let applied = false;
      // Every write on the shared connection takes the ledger write lock; an
      // unlocked transaction here could interleave with a sync's and leave
      // that sync half-saved.
      const { applyEventMutex } = await import("./projection");
      await applyEventMutex.runExclusive(() =>
        db.withTransactionAsync(async () => {
          if (!current()) return;
          await db.runAsync(
            `DELETE FROM vault_member_profiles WHERE viewer_account_id = ? AND vault_id = ?`,
            viewer,
            vaultId,
          );
          for (const member of listing?.members ?? []) {
            if (!member.account_id || typeof member.account_id !== "string") continue;
            await db.runAsync(
              `INSERT INTO vault_member_profiles
                 (viewer_account_id, vault_id, account_id, display_name, email, updated_at)
               VALUES (?, ?, ?, ?, ?, ?)`,
              viewer,
              vaultId,
              member.account_id,
              realName(member.name),
              typeof member.email === "string" ? member.email.trim() || null : null,
              Date.now(),
            );
          }
          // A kaata made before sign-in keys its owner by a local: id here,
          // which the server never lists, so that owner had no name or email
          // on members' phones (audit #19). With exactly one owner on each
          // side, the listed owner's profile is also stored under the local
          // id. Anything ambiguous (two owners mid-transfer) is left alone.
          const listedOwners = (listing?.members ?? []).filter(
            (member) => member.role === "owner" && typeof member.account_id === "string",
          );
          const localOwners = await db.getAllAsync<{ account_id: string }>(
            `SELECT account_id FROM vault_members_mirror
              WHERE vault_id = ? AND role = 'owner' AND revoked_at IS NULL
                AND account_id LIKE 'local:%'`,
            vaultId,
          );
          if (listedOwners.length === 1 && localOwners.length === 1) {
            const owner = listedOwners[0];
            await db.runAsync(
              `INSERT OR REPLACE INTO vault_member_profiles
                 (viewer_account_id, vault_id, account_id, display_name, email, updated_at)
               VALUES (?, ?, ?, ?, ?, ?)`,
              viewer,
              vaultId,
              localOwners[0].account_id,
              realName(owner.name),
              typeof owner.email === "string" ? owner.email.trim() || null : null,
              Date.now(),
            );
          }
          applied = true;
        }),
      );
      if (applied && current() && onRoster) {
        const seen = new Set<string>();
        onRoster({
          vaultId,
          viewerAccountId: viewer,
          members: (listing?.members ?? []).flatMap((member) => {
            if (
              !member ||
              typeof member.account_id !== "string" ||
              !member.account_id ||
              seen.has(member.account_id) ||
              !["owner", "manager", "editor", "clerk", "viewer"].includes(member.role)
            )
              return [];
            seen.add(member.account_id);
            return [
              {
                account_id: member.account_id,
                role: member.role as VaultRole,
                display_name: realName(member.name),
                ...(member.is_gold === true ? { is_gold: true } : {}),
                ...(typeof member.can_access_transactions === "boolean"
                  ? { can_access_transactions: member.can_access_transactions }
                  : {}),
                ...(member.inventory_access ? { inventory_access: member.inventory_access } : {}),
                ...(typeof member.picture_url === "string" && member.picture_url
                  ? { picture_url: member.picture_url }
                  : {}),
                ...(typeof member.custom_role_name === "string" && member.custom_role_name
                  ? { custom_role_name: member.custom_role_name }
                  : {}),
              },
            ];
          }),
          ...(typeof listing?.can_access_transactions === "boolean"
            ? {
                viewerAccess: {
                  daybook: listing.can_access_transactions,
                  ...(listing.inventory_access ? { inventory: listing.inventory_access } : {}),
                },
              }
            : {}),
          ...(listing?.sent_invitations !== undefined
            ? { sentInvitations: listing.sent_invitations }
            : {}),
        });
      }
      return applied;
    });
  } catch (err) {
    if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
      // A refused request is different from being offline. Stop showing emails
      // whose authorization was refused, without touching signed ledger data.
      await applyForCurrentSession(session, async () => {
        if (!current()) return;
        const db = await getDb();
        if (!current()) return;
        const { applyEventMutex } = await import("./projection");
        await applyEventMutex.runExclusive(() =>
          db.runAsync(
            `DELETE FROM vault_member_profiles WHERE viewer_account_id = ? AND vault_id = ?`,
            viewer,
            vaultId,
          ),
        );
        if (current()) onRoster?.({ vaultId, viewerAccountId: viewer, members: [] });
      });
    }
    throw err;
  }
}

function realName(value: unknown): string | null {
  const name = typeof value === "string" ? value.trim() : "";
  return name && !isPlaceholderSelfName(name) ? name : null;
}

/** Name and role occupy different places, even when no name is available. */
export function memberIdentityName(
  member: { has_profile?: number; profile_name?: string | null; display_name?: string | null },
  isSelf: boolean,
  selfName: string | null,
): string {
  // A current profile with no name is an explicit answer. Do not resurrect an
  // old admission name (or another phone's cached name) after a profile clears.
  const name = member.has_profile
    ? realName(member.profile_name)
    : ((isSelf ? realName(selfName) : null) ?? realName(member.display_name));
  if (isSelf) return name ? name + t("members.youSuffix") : t("recovery.selfPlaceholderName");
  return name ?? t("members.nameUnavailable");
}
