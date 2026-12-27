import { getWebSession, webSessionRequest, WebApiError, type WebSession } from "./web-auth";
import {
  validInviteId,
  withdrawalFailure,
  type WithdrawMemberInvitationResult,
} from "../../../mobile/lib/vault-preferences-model";
export type {
  SentInvitation,
  WithdrawMemberInvitationResult,
} from "../../../mobile/lib/vault-preferences-model";

export async function withdrawMemberInvitation(
  vaultId: string,
  inviteId: string,
  expectedSession?: WebSession,
): Promise<WithdrawMemberInvitationResult> {
  const session = expectedSession ?? getWebSession();
  if (!session) return { ok: false, reason: "session_changed" };
  if (!validInviteId(inviteId)) return { ok: false, reason: "already_ended" };
  try {
    await webSessionRequest(
      session,
      `/v1/vaults/${encodeURIComponent(vaultId)}/invites/${inviteId}`,
      { method: "DELETE" },
    );
    return { ok: true };
  } catch (error) {
    if (error instanceof WebApiError) return withdrawalFailure(error.status, error.code);
    return { ok: false, reason: "unavailable" };
  }
}
