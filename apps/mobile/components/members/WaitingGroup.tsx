import { membersText, memberRoleName } from "../../lib/members-copy";
import { t } from "../../lib/i18n";
import type { MemberReadmission } from "../../lib/member-readmission";
import type { MembersSnapshot } from "../../lib/members-store";
import type { SentInvitation } from "../../lib/sent-invitations";
import { Button } from "../Button";
import { SectionGap, SectionHeader } from "../SettingsScreen";
import { PersonRow } from "./PersonRow";

export type Waiting = Pick<MembersSnapshot, "returning" | "leaving" | "invited">;

/** What each row is called, to tell a new one from one that was there before. */
export function waitingKeys(waiting: Waiting): { key: string; name: string }[] {
  return [
    ...waiting.returning.map((row) => ({
      key: `returning-${row.invite_id}`,
      name: row.name || t("members.nameUnavailable"),
    })),
    ...waiting.leaving.map((row) => ({ key: `leaving-${row.id}`, name: row.name })),
    ...waiting.invited.map((row) => ({
      key: `invited-${row.inviteId}`,
      name: invitedName(row),
    })),
  ];
}

export function invitedName(row: SentInvitation): string {
  return row.kind === "link"
    ? membersText("linkName")
    : (row.name ?? t("members.nameUnavailable"));
}

/** People who are neither in nor out: they said yes again, they are losing
 *  access, or they haven't answered. Only there when somebody is. */
export function WaitingGroup(props: {
  waiting: Waiting;
  /** Whose access is being given back right now (invite_id). */
  busy: string | null;
  disabled: boolean;
  onGiveBack: (request: MemberReadmission) => void;
  signedIn: boolean;
  onOpen: (invitation: SentInvitation) => void;
  isRTL: boolean;
}) {
  const { waiting, isRTL, busy } = props;
  const { returning, leaving, invited } = waiting;
  const rows = returning.length + leaving.length + invited.length;
  if (!rows) return null;
  let left = rows;
  const isLast = () => --left === 0;
  return (
    <>
      <SectionHeader label={membersText("waiting")} isRTL={isRTL} />
      {returning.map((request) => (
        <PersonRow
          key={`returning-${request.invite_id}`}
          name={request.name || t("members.nameUnavailable")}
          line={membersText(busy === request.invite_id ? "givingBack" : "returning")}
          onPress={() => props.onGiveBack(request)}
          disabled={!!busy || props.disabled}
          trailing={
            <Button
              size="pill"
              label={membersText("giveBack")}
              onPress={() => props.onGiveBack(request)}
              disabled={!!busy || props.disabled}
              loading={busy === request.invite_id}
            />
          }
          isRTL={isRTL}
          isLast={isLast()}
        />
      ))}
      {leaving.map((person) => (
        <PersonRow
          key={`leaving-${person.id}`}
          icon="cloud-offline-outline"
          name={person.name}
          line={membersText(props.signedIn ? "leaving" : "leavingSignIn")}
          isRTL={isRTL}
          isLast={isLast()}
        />
      ))}
      {invited.map((row) => (
        <PersonRow
          key={`invited-${row.inviteId}`}
          icon={row.kind === "link" ? "link-outline" : undefined}
          name={invitedName(row)}
          picture={row.picture}
          line={membersText(row.kind === "link" ? "linkLine" : "invited", {
            role: row.roleName ?? memberRoleName(row.role),
          })}
          onPress={() => props.onOpen(row)}
          chevron
          isRTL={isRTL}
          isLast={isLast()}
        />
      ))}
      <SectionGap />
    </>
  );
}
