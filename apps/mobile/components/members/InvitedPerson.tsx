import { useRouter } from "expo-router";
import { useRef, useState } from "react";
import { StyleSheet, Text } from "react-native";
import { colors } from "../../lib/colors";
import { textDir } from "../../lib/direction";
import { formatDate } from "../../lib/format";
import { takeBackInvitation, type ActionScope } from "../../lib/member-actions";
import { memberRoleName, membersText } from "../../lib/members-copy";
import type { SentInvitation } from "../../lib/sent-invitations";
import { typography } from "../../lib/tokens";
import type { MembersView } from "../../lib/use-members";
import { ConfirmDialog } from "../ConfirmDialog";
import { NavRow, SectionGap } from "../SettingsScreen";
import { useToast } from "../Toast";
import { MemberHeader } from "./MemberHeader";
import { RoleBlock } from "./RoleBlock";
import { invitedName } from "./WaitingGroup";

/** Somebody who hasn't answered yet, or a link nobody has used. */
export function InvitedPerson(props: {
  members: MembersView;
  invitation: SentInvitation;
  scope: ActionScope;
  /** Keeps the invitation on the page while it is being taken back. */
  onLeaving: (leaving: boolean) => void;
  onDone: (message: string) => void;
  isRTL: boolean;
}) {
  const { members, invitation, isRTL } = props;
  const router = useRouter();
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const taking = useRef(false);
  const [problem, setProblem] = useState<string | null>(null);
  const link = invitation.kind === "link";
  const name = invitedName(invitation);
  const date = formatDate(invitation.endsAt);
  const maySend = members.may.invites;

  async function takeBack() {
    setAsking(false);
    if (taking.current || !members.can("invites")) return;
    taking.current = true;
    setBusy(true);
    setProblem(null);
    props.onLeaving(true);
    const result = await takeBackInvitation(props.scope, invitation);
    taking.current = false;
    setBusy(false);
    const finished = result === "done" || result === "ended";
    if (!finished || !members.focused.current) props.onLeaving(false);
    if (result === "changed" || !members.current("invites")) return;
    if (finished) {
      const done =
        result === "ended"
          ? membersText("inviteEnded")
          : membersText(link ? "linkTookBack" : "tookBack");
      if (members.focused.current) props.onDone(done);
      else toast.push(done, "success");
      return;
    }
    const words =
      result === "accepted"
        ? membersText("takeBackAccepted", { name })
        : result === "owner_only"
          ? membersText("ownerTakesBack")
          : result === "not_yet"
            ? membersText("takeBackNotYet", { date })
            : result === "signed_out"
              ? membersText("signInToChange")
              : membersText("takeBackFailed");
    if (result === "accepted") members.retry();
    if (members.focused.current) setProblem(words);
    else toast.push(words, "error");
  }

  const role = invitation.roleName ?? memberRoleName(invitation.role);
  return (
    <>
      <MemberHeader
        name={name}
        picture={invitation.picture}
        onProfile={
          link
            ? undefined
            : () =>
                members.open(() =>
                  router.push({
                    pathname: "/people/[accountId]",
                    params: { accountId: invitation.id },
                  }),
                )
        }
        isRTL={isRTL}
      />
      <RoleBlock
        title={membersText("invitedAs", { role })}
        line={membersText(link ? "linkUntil" : "invitedUntil", { date })}
        reason={maySend ? null : membersText(members.role === "manager" ? "adminOff" : "staffOnly")}
        onChange={
          maySend && !link && invitation.canTakeBack && !busy
            ? () => {
                if (members.can("invites"))
                  members.open(() =>
                    router.push({
                      pathname: "/vault/invite",
                      params: { profileAccountId: invitation.id, from: "member" },
                    }),
                  );
              }
            : undefined
        }
        isRTL={isRTL}
      />
      <SectionGap />
      {maySend && invitation.canTakeBack ? (
        <NavRow
          icon="close-circle-outline"
          label={membersText(link ? "linkTakeBack" : "takeBack")}
          hint={
            busy
              ? membersText("saving")
              : (problem ?? membersText(link ? "linkTakeBackHint" : "takeBackHint"))
          }
          hintLines={0}
          onPress={() => setAsking(true)}
          disabled={busy}
          danger
          isRTL={isRTL}
          isLast
        />
      ) : maySend ? (
        <Text style={[styles.note, textDir(isRTL)]}>{membersText("ownerTakesBack")}</Text>
      ) : null}
      <ConfirmDialog
        visible={asking}
        title={
          link ? membersText("linkTakeBackTitle") : membersText("takeBackTitle", { name })
        }
        description={membersText(link ? "linkTakeBackBody" : "takeBackBody")}
        confirmLabel={membersText(link ? "linkTakeBack" : "takeBack")}
        destructive
        onConfirm={() => void takeBack()}
        onCancel={() => setAsking(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  note: {
    ...typography.bodySm,
    color: colors.textSubtle,
    paddingHorizontal: 20,
    paddingVertical: 14,
  },
});
