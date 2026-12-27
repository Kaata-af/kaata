// Invitations this kaata has sent and nobody has answered yet. The list comes
// with GET /v1/vaults, for its owner and admins only. One the phone has just
// sent is remembered until the next listing names it.
import type { SessionSnapshot } from "./auth";
import { getActiveVaultIdSyncMaybe } from "./db-tx";
import { withdrawMemberInvitation, type SentInvitation as ListedInvitation } from "./vault-api";

export type SentInvitation = {
  /** The person's account, or the invitation itself when it is a link. */
  id: string;
  inviteId: string;
  kind: "account" | "link";
  name: string | null;
  picture: string | null;
  role: ListedInvitation["role"];
  roleName: string | null;
  endsAt: number;
  canTakeBack: boolean;
};

/** What the listing says, checked by lib/vault-api.ts. Null means that the
 *  server did not tell, which is never the same as "none". */
export function readSentInvitations(
  rows: readonly ListedInvitation[] | undefined,
): SentInvitation[] | null {
  if (!rows) return null;
  const seen = new Set<string>();
  return rows.flatMap((row): SentInvitation[] => {
    const account = row.kind === "account" ? row : null;
    const id = account?.account_id ?? row.invite_id;
    // Newest first, so a replaced invitation of the same person falls away.
    if (seen.has(id)) return [];
    seen.add(id);
    return [
      {
        id,
        inviteId: row.invite_id,
        kind: row.kind,
        name: account?.name?.trim() || null,
        picture: account?.picture_url || null,
        role: row.role,
        roleName: row.custom_role_name?.trim() || null,
        endsAt: Date.parse(row.expires_at),
        canTakeBack: row.can_withdraw,
      },
    ];
  });
}

/** Never somebody who is already in, and never one that has ended. */
export function openInvitations(
  rows: readonly SentInvitation[],
  members: ReadonlySet<string>,
  now: number,
): SentInvitation[] {
  return rows.filter((row) => row.endsAt > now && !members.has(row.id));
}

export type TakeBackResult =
  | "done"
  | "ended"
  | "accepted"
  | "owner_only"
  | "not_yet"
  | "failed";

/** Ends one open invitation. "not_yet": the server is from before 3.2.0. */
export async function endInvitation(
  vaultId: string,
  inviteId: string,
  session: SessionSnapshot,
  stillWanted: () => boolean = () => true,
): Promise<TakeBackResult> {
  if (getActiveVaultIdSyncMaybe() !== vaultId || !stillWanted()) return "failed";
  const answer = await withdrawMemberInvitation(vaultId, inviteId, session);
  if (answer.ok) return "done";
  switch (answer.reason) {
    case "already_ended":
      return "ended";
    case "already_accepted":
      return "accepted";
    case "not_allowed":
      return "owner_only";
    case "unsupported":
      return "not_yet";
    default:
      return "failed";
  }
}
