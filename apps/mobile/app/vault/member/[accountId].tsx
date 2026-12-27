// One person of a kaata: a member, somebody who is invited or still arriving,
// or myself. What can be done about them lives in components/members.
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Button } from "../../../components/Button";
import { InvitedPerson } from "../../../components/members/InvitedPerson";
import { MemberHeader } from "../../../components/members/MemberHeader";
import { MemberPerson } from "../../../components/members/MemberPerson";
import { RoleBlock } from "../../../components/members/RoleBlock";
import { ownRoleLine } from "../../../components/members/RoleChoices";
import { SelfAccess } from "../../../components/members/SelfAccess";
import { invitedName } from "../../../components/members/WaitingGroup";
import { ScreenLoading } from "../../../components/ScreenLoading";
import { ScreenHeader } from "../../../components/SettingsScreen";
import { queuePendingToast } from "../../../components/Toast";
import { colors } from "../../../lib/colors";
import { textDir, useIsRTL } from "../../../lib/direction";
import { t } from "../../../lib/i18n";
import type { ActionScope } from "../../../lib/member-actions";
import { callName, stillUnsent } from "../../../lib/member-lines";
import { memberRoleName, membersText } from "../../../lib/members-copy";
import type { Person } from "../../../lib/members-store";
import type { SentInvitation } from "../../../lib/sent-invitations";
import { typography } from "../../../lib/tokens";
import { useMembers, type MemberAction } from "../../../lib/use-members";

export default function MemberScreen() {
  const router = useRouter();
  const isRTL = useIsRTL();
  const params = useLocalSearchParams<{ accountId: string }>();
  // A UUID, local:… or an invitation. Only ever looked up in the loaded people.
  const id = typeof params.accountId === "string" ? params.accountId : "";
  const members = useMembers();
  const { snapshot } = members;

  const back = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/vault/members");
  };

  // Another kaata or account: this page was about somebody else's people.
  const opened = useRef<string | null>(null);
  const scopeNow = snapshot ? `${snapshot.vaultId}\0${members.identity}` : null;
  const moved =
    opened.current !== null &&
    (scopeNow ? scopeNow !== opened.current : !opened.current.endsWith(`\0${members.identity}`));
  useEffect(() => {
    if (scopeNow && !opened.current) opened.current = scopeNow;
  }, [scopeNow]);
  // Only with the focus: a sign-in page may lie on top of this one.
  useFocusEffect(
    useCallback(() => {
      if (moved) back();
      // `back` only reads the router.
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [moved]),
  );

  const found = snapshot?.people.find((row) => row.id === id) ?? null;
  const last = useRef<Person | null>(null);
  const hadEmail = useRef(false);
  const lastName = useRef<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const person = found ?? (leaving && !moved ? last.current : null);
  const lastInvitation = useRef<SentInvitation | null>(null);
  const openInvitation = snapshot?.invited.find((row) => row.id === id) ?? null;
  const invitation = person
    ? null
    : (openInvitation ?? (leaving && !moved ? lastInvitation.current : null));
  useEffect(() => {
    if (!found) return;
    last.current = found;
    lastName.current = found.self ? null : callName(found);
    if (found.email) hadEmail.current = true;
  }, [found]);
  useEffect(() => {
    if (!openInvitation) return;
    lastInvitation.current = openInvitation;
    if (openInvitation.kind === "account") lastName.current = invitedName(openInvitation);
  }, [openInvitation]);

  const title = membersText(person?.self ? "titleSelf" : "title");
  if (!snapshot || moved) {
    if (!members.failed || moved)
      return (
        <ScreenLoading title={title} onBack={back} isRTL={isRTL} edges={["top", "bottom"]} />
      );
    return (
      <Shell title={title} onBack={back} isRTL={isRTL}>
        <Notice
          text={membersText("loadFailed")}
          button={t("common.retry")}
          onPress={members.retry}
          isRTL={isRTL}
        />
      </Shell>
    );
  }

  const scope = (action: MemberAction): ActionScope => ({
    vaultId: snapshot.vaultId,
    accountId: snapshot.accountId,
    manager: members.role !== "owner",
    owners: snapshot.people.filter((row) => row.role === "owner" && row.state === "member").length,
    current: () => members.current(action),
  });
  const done = (message: string) => {
    queuePendingToast(message, "success");
    back();
  };
  const refresh = (
    <RefreshControl refreshing={members.refreshing} onRefresh={() => void members.pull()} />
  );

  if (invitation)
    return (
      <Shell title={title} onBack={back} isRTL={isRTL} refresh={refresh}>
        <InvitedPerson
          key={invitation.inviteId}
          members={members}
          invitation={invitation}
          scope={scope("invites")}
          onLeaving={setLeaving}
          onDone={done}
          isRTL={isRTL}
        />
      </Shell>
    );
  if (!person)
    return (
      <Shell title={title} onBack={back} isRTL={isRTL}>
        <Notice
          text={
            lastName.current
              ? membersText("gone", { name: lastName.current })
              : membersText("goneUnknown")
          }
          button={membersText("back")}
          onPress={back}
          isRTL={isRTL}
        />
      </Shell>
    );

  const name = callName(person);
  const roleTitle = person.ownRole?.name ?? memberRoleName(person.role);
  const roleLine =
    person.state === "arriving"
      ? membersText("arriving")
      : stillUnsent(person.unsentSince, members.signedIn && members.online)
        ? membersText(members.signedIn ? "roleNotSent" : "roleNotSentSignIn", { name })
        : person.ownRole
          ? ownRoleLine({ base_role: person.role, visibility: person.ownRole.visibility })
          : membersText(person.role);
  const { profileId } = person;
  const openProfile =
    profileId && (!person.self || members.signedIn)
      ? () =>
          members.open(() =>
            router.push({ pathname: "/people/[accountId]", params: { accountId: profileId } }),
          )
      : undefined;

  return (
    <Shell title={title} onBack={back} isRTL={isRTL} refresh={refresh}>
      <MemberHeader
        name={person.name}
        email={person.email}
        keepEmailLine={hadEmail.current}
        picture={person.picture}
        gold={person.gold}
        onProfile={openProfile}
        note={person.noAccount ? membersText("noAccount", { name }) : null}
        isRTL={isRTL}
      />
      {person.self ? (
        <SelfAccess
          snapshot={snapshot}
          person={person}
          roleTitle={roleTitle}
          roleLine={roleLine}
          open={members.open}
          isRTL={isRTL}
        />
      ) : person.state === "arriving" ? (
        <RoleBlock title={roleTitle} line={roleLine} isRTL={isRTL} />
      ) : (
        <MemberPerson
          key={person.id}
          members={members}
          snapshot={snapshot}
          person={person}
          roleTitle={roleTitle}
          roleLine={roleLine}
          scope={scope}
          onLeaving={setLeaving}
          onDone={done}
          isRTL={isRTL}
        />
      )}
    </Shell>
  );
}

function Shell(props: {
  title: string;
  onBack: () => void;
  isRTL: boolean;
  refresh?: ComponentProps<typeof ScrollView>["refreshControl"];
  children: ReactNode;
}) {
  return (
    <SafeAreaView style={styles.page} edges={["top", "bottom"]}>
      <ScreenHeader
        title={props.title}
        onBack={props.onBack}
        isRTL={props.isRTL}
        backLabel={t("common.back")}
      />
      <ScrollView contentContainerStyle={styles.content} refreshControl={props.refresh}>
        {props.children}
      </ScrollView>
    </SafeAreaView>
  );
}

function Notice(props: { text: string; button: string; onPress: () => void; isRTL: boolean }) {
  return (
    <View style={styles.notice}>
      <Text style={[styles.noticeText, textDir(props.isRTL), { textAlign: "center" }]}>
        {props.text}
      </Text>
      <Button variant="secondary" label={props.button} onPress={props.onPress} />
    </View>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  content: { paddingBottom: 24 },
  notice: { alignItems: "center", gap: 16, paddingHorizontal: 24, paddingVertical: 56 },
  noticeText: { ...typography.body, color: colors.textSubtle },
});
