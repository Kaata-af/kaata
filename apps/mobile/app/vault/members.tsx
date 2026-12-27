// Vault members: who uses this kaata and what each of them may do. A tap on
// somebody opens /vault/member/[accountId], where everything is changed.
//
// The people come from lib/members-store.ts, which Kaata settings warms, so the
// list is there on the first frame. What arrives later never pushes it: order
// and groups stay as they were when the page got the focus.
//
// ?action=transfer asks "who gets this kaata?" with the same people.

import { Ionicons } from "@expo/vector-icons";
import { useFocusEffect, useLocalSearchParams, useRouter } from "expo-router";
import { useCallback, useRef, useState } from "react";
import {
  Animated,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewInstance,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { Button } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { EmptyState } from "../../components/EmptyState";
import { LoadingIndicator } from "../../components/LoadingIndicator";
import { LatePill } from "../../components/members/LatePill";
import { PersonRow } from "../../components/members/PersonRow";
import { WaitingGroup, waitingKeys, type Waiting } from "../../components/members/WaitingGroup";
import { ScreenLoading } from "../../components/ScreenLoading";
import { NavRow, ScreenHeader, SectionGap, SectionHeader } from "../../components/SettingsScreen";
import { TOAST_LIFT, useToastOffset } from "../../components/Toast";
import { colors } from "../../lib/colors";
import { bidiIsolate, textDir, useIsRTL } from "../../lib/direction";
import { getLocale, t } from "../../lib/i18n";
import { faDigits } from "../../lib/jalali";
import { callName, personLine, stillUnsent } from "../../lib/member-lines";
import { memberRoleName, membersText } from "../../lib/members-copy";
import type { Person } from "../../lib/members-store";
import { icon as iconSize, typography } from "../../lib/tokens";
import { useMembers } from "../../lib/use-members";
import { useOwnershipTransfer } from "../../lib/use-ownership-transfer";
import { useReturning } from "../../lib/use-returning";

/** White below the button, so that lifting it over a toast shows no gap. */
const DOCK_SKIRT = TOAST_LIFT + 12;

export default function VaultMembersScreen() {
  const router = useRouter();
  const isRTL = useIsRTL();
  const insets = useSafeAreaInsets();
  const toastOffset = useToastOffset();
  const params = useLocalSearchParams<{ action?: string }>();
  const members = useMembers();
  const { snapshot, may, online, signedIn } = members;
  const scroll = useRef<ScrollViewInstance>(null);
  const [dockHeight, setDockHeight] = useState(0);
  const transfer = useOwnershipTransfer({
    vaultId: snapshot?.vaultId ?? "",
    accountId: snapshot?.accountId ?? null,
    isOwner: may.own,
    reload: members.reload,
  });
  const returning = useReturning(members, transfer.busy);

  // What stood here when the page got the focus. Later rows wait behind the
  // pill, and somebody new goes to the end of the list.
  const [visit, setVisit] = useState(0);
  const painted = useRef<{ scope: string; order: string[]; waiting: Set<string> } | null>(null);
  useFocusEffect(
    useCallback(() => {
      painted.current = null;
      setVisit((now) => now + 1);
    }, []),
  );

  const back = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/");
  };

  const choosing = params.action === "transfer" && (!snapshot || may.own);
  const title = choosing ? membersText("chooseOwner") : t("members.title");
  if (!snapshot) {
    // The same title and edges as the list, so nothing shifts when it is read.
    if (!members.failed)
      return (
        <ScreenLoading title={title} onBack={back} isRTL={isRTL} edges={["top", "bottom"]} />
      );
    return (
      <SafeAreaView style={styles.page} edges={["top", "bottom"]}>
        <ScreenHeader title={title} onBack={back} isRTL={isRTL} backLabel={t("common.back")} />
        <View style={styles.failed}>
          <Text style={[styles.line, styles.centered, textDir(isRTL), styles.center]}>
            {membersText("loadFailed")}
          </Text>
          <Button variant="secondary" label={t("common.retry")} onPress={members.retry} />
        </View>
      </SafeAreaView>
    );
  }

  const waiting: Waiting = snapshot;
  const all = waitingKeys(waiting);
  const scope = `${snapshot.vaultId}\0${members.identity}\0${visit}`;
  if (painted.current?.scope !== scope)
    painted.current = { scope, order: [], waiting: new Set(all.map((row) => row.key)) };
  const seen = painted.current;
  for (const person of snapshot.people)
    if (!seen.order.includes(person.id)) seen.order.push(person.id);
  const people = seen.order.flatMap((id) => snapshot.people.find((row) => row.id === id) ?? []);
  const late = all.filter((row) => !seen.waiting.has(row.key));
  const shown = (key: string) => seen.waiting.has(key);
  const now: Waiting = {
    returning: waiting.returning.filter((row) => shown(`returning-${row.invite_id}`)),
    leaving: waiting.leaving.filter((row) => shown(`leaving-${row.id}`)),
    invited: waiting.invited.filter((row) => shown(`invited-${row.inviteId}`)),
  };
  // Late ones wait behind the pill, so the empty page doesn't turn into a list.
  const nobodyWaits = !waitingKeys(now).length;
  const alone = people.length <= 1;

  const openPerson = (id: string) =>
    members.open(() =>
      router.push({ pathname: "/vault/member/[accountId]", params: { accountId: id } }),
    );
  const row = (person: Person, index: number, list: Person[]) => {
    const { role, text } = personLine({
      role: person.role,
      state: person.state,
      ownRole: person.ownRole,
      waitingToSend: stillUnsent(person.unsentSince, signedIn && online),
      signedIn,
    });
    return (
      <PersonRow
        key={person.id}
        name={person.name}
        role={role}
        line={text}
        picture={person.picture}
        gold={person.gold}
        online={person.online}
        chevron={!choosing}
        disabled={transfer.busy}
        onPress={() => {
          if (choosing) {
            if (members.can("own")) transfer.ask({ id: person.id, name: callName(person) });
          } else openPerson(person.id);
        }}
        isRTL={isRTL}
        isLast={index === list.length - 1}
      />
    );
  };

  const transferDialog = (
    <ConfirmDialog
      visible={transfer.target !== null}
      title={t("members.confirm.transfer.title", {
        name: bidiIsolate(transfer.target?.name ?? t("members.confirm.transfer.fallback")),
      })}
      description={membersText("makeOwnerBody", {
        name: transfer.target?.name ?? t("members.confirm.transfer.fallback"),
      })}
      confirmLabel={
        transfer.target
          ? t("members.confirm.transfer.cta", { name: bidiIsolate(transfer.target.name) })
          : t("members.confirm.transfer.cta.fallback")
      }
      destructive
      onConfirm={transfer.confirm}
      onCancel={transfer.cancel}
    />
  );
  const refresh = (
    <RefreshControl refreshing={members.refreshing} onRefresh={() => void members.pull()} />
  );

  if (choosing) {
    const others = people.filter(
      (person) => !person.self && person.state === "member" && person.role !== "owner",
    );
    return (
      <SafeAreaView style={styles.page} edges={["top", "bottom"]}>
        <ScreenHeader title={title} onBack={back} isRTL={isRTL} backLabel={t("common.back")} />
        <ScrollView contentContainerStyle={styles.content} refreshControl={refresh}>
          <Text style={[styles.line, textDir(isRTL)]}>
            {membersText(
              transfer.busy ? "saving" : others.length ? "chooseOwnerLine" : "chooseOwnerNone",
            )}
          </Text>
          {others.map(row)}
        </ScrollView>
        {transferDialog}
      </SafeAreaView>
    );
  }

  const cantAdd = may.invites
    ? null
    : membersText(members.role === "manager" ? "adminOff" : "cantAdd");
  const count = String(people.length);
  return (
    <SafeAreaView style={styles.page} edges={["top"]}>
      <ScreenHeader title={title} onBack={back} isRTL={isRTL} backLabel={t("common.back")} />
      <View style={styles.body}>
        <ScrollView
          ref={scroll}
          contentContainerStyle={{
            paddingBottom: may.invites ? dockHeight : insets.bottom + 24,
          }}
          refreshControl={refresh}
        >
          {alone && nobodyWaits && may.invites ? (
            <EmptyState
              size="page"
              icon="people-outline"
              title={membersText("emptyTitle")}
              subtitle={membersText("emptyBody")}
              isRTL={isRTL}
            />
          ) : (
            <>
              <WaitingGroup
                waiting={now}
                busy={returning.busy}
                disabled={transfer.busy}
                onGiveBack={returning.ask}
                signedIn={signedIn}
                onOpen={(invitation) => openPerson(invitation.id)}
                isRTL={isRTL}
              />
              <SectionHeader
                label={membersText("people")}
                trailing={getLocale() === "en" ? count : faDigits(count)}
                isRTL={isRTL}
              />
              {people.map(row)}
              {may.custom && !alone ? (
                <>
                  <SectionGap />
                  <NavRow
                    icon="options-outline"
                    label={membersText("ownRoles")}
                    hint={membersText("ownRolesHint")}
                    hintLines={2}
                    onPress={() => {
                      if (members.can("custom"))
                        members.open(() =>
                          router.push({
                            pathname: "/vault/custom-roles",
                            params: { vaultId: snapshot.vaultId },
                          }),
                        );
                    }}
                    trailing={
                      <Ionicons
                        name={isRTL ? "chevron-back" : "chevron-forward"}
                        size={iconSize.trailing}
                        color={colors.textMuted}
                      />
                    }
                    isRTL={isRTL}
                    isLast
                  />
                </>
              ) : null}
              {cantAdd ? <Text style={[styles.line, textDir(isRTL)]}>{cantAdd}</Text> : null}
            </>
          )}
          {/* Last on the page: it comes late and must not push anybody. */}
          {snapshot.returningFailed && (online || returning.retrying) ? (
            <>
              <SectionGap />
              <NavRow
                icon="refresh-outline"
                label={membersText("returningFailed")}
                labelLines={2}
                hint={membersText("tapRetry")}
                onPress={returning.retry}
                disabled={returning.retrying}
                trailing={returning.retrying ? <LoadingIndicator size="small" /> : undefined}
                isRTL={isRTL}
                isLast
              />
            </>
          ) : null}
        </ScrollView>
        <LatePill
          names={late.map((item) => item.name)}
          onPress={() => {
            painted.current = null;
            setVisit((value) => value + 1);
            scroll.current?.scrollTo({ y: 0, animated: false });
          }}
          isRTL={isRTL}
        />
      </View>
      {may.invites ? (
        <Animated.View
          onLayout={(event) =>
            setDockHeight(Math.round(event.nativeEvent.layout.height) - DOCK_SKIRT + 12)
          }
          style={[
            styles.dock,
            {
              paddingBottom: 20 + insets.bottom + DOCK_SKIRT,
              transform: [{ translateY: toastOffset }],
            },
          ]}
        >
          {alone && nobodyWaits ? (
            <Text style={[styles.needs, textDir(isRTL), styles.center]}>
              {membersText("emptyNeeds")}
            </Text>
          ) : null}
          <Button
            size="hero"
            fullWidth
            icon="person-add-outline"
            label={membersText("add")}
            onPress={() => {
              if (members.can("invites")) members.open(() => router.push("/vault/invite"));
            }}
            disabled={transfer.busy}
          />
        </Animated.View>
      ) : null}
      <ConfirmDialog
        visible={returning.request !== null}
        title={membersText("giveBackTitle", {
          name: returning.request?.name || t("members.nameUnavailable"),
        })}
        description={
          returning.request
            ? membersText("giveBackBody", { role: memberRoleName(returning.request.role) })
            : ""
        }
        confirmLabel={membersText("giveBack")}
        onConfirm={returning.confirm}
        onCancel={returning.cancel}
      />
      {transferDialog}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: colors.bgDefault },
  body: { flex: 1 },
  content: { paddingBottom: 24 },
  line: {
    ...typography.bodySm,
    color: colors.textSubtle,
    paddingHorizontal: 20,
    paddingVertical: 14,
  },
  centered: { paddingVertical: 0 },
  center: { textAlign: "center" },
  failed: { alignItems: "center", gap: 16, paddingVertical: 56 },
  needs: { ...typography.bodySm, color: colors.textSubtle, marginBottom: 12 },
  dock: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: -DOCK_SKIRT,
    paddingTop: 12,
    paddingHorizontal: 20,
    backgroundColor: colors.bgDefault,
  },
});
