import { useIsFocused, useLocalSearchParams, useRouter } from "expo-router";
import * as Network from "expo-network";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { AppState, ScrollView, StyleSheet, Text, View } from "react-native";
import { LoadingIndicator } from "../../components/LoadingIndicator";
import { Button } from "../../components/Button";
import { ConfirmDialog } from "../../components/ConfirmDialog";
import { ProfileIdentity, profileStyles } from "../../components/ProfileIdentity";
import { MyProfileActivity, ProfileActivity } from "../../components/ProfileActivity";
import { PeopleProfileActions } from "../../components/PeopleProfileActions";
import { PeopleScreen } from "../../components/PeopleScreen";
import { NavRow, ScreenHeader, SectionHeader } from "../../components/SettingsScreen";
import {
  applyForCurrentSession,
  captureCurrentSession,
  getSessionUser,
  SessionChangedError,
  type SessionSnapshot,
} from "../../lib/auth";
import { colors } from "../../lib/colors";
import { getSessionAccountIdSync, onAccountIdentityChanged } from "../../lib/db-tx";
import { SETTINGS_ROW_PADDING_X } from "../../lib/design-tokens";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../../lib/direction";
import {
  acceptFriendRequest,
  dismissFriendRequest,
  getPersonProfile,
  removeFriend,
  sendFriendRequest,
  type PersonProfile,
} from "../../lib/friends-api";
import { t } from "../../lib/i18n";
import { savedGoldUntil } from "../../lib/pro";
import { radius, typography } from "../../lib/tokens";
import { TabApiError } from "../../lib/tabs/errors";

const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
type ProfileView = {
  scope: string;
  who: string;
  data?: PersonProfile;
  session?: SessionSnapshot;
  error?: "failed" | "unavailable";
};
type Action = "send" | "accept" | "dismiss" | "remove";

/** Public account identity, separate from the current book's financial person. */
export default function PeopleProfileScreen() {
  const router = useRouter();
  const { accountId: param } = useLocalSearchParams<{ accountId: string }>();
  const accountId = typeof param === "string" && UUID.test(param) ? param : null;
  const rtl = useIsRTL();
  const focused = useIsFocused();
  const focusedRef = useRef(focused);
  focusedRef.current = focused;
  const network = Network.useNetworkState();
  const offline = network.isConnected === false || network.isInternetReachable === false;
  const identityRevision = useRef(0);
  const subscribe = useCallback(
    (notify: () => void) =>
      onAccountIdentityChanged(() => {
        identityRevision.current++;
        notify();
      }),
    [],
  );
  const identitySnapshot = useCallback(
    () => `${identityRevision.current}:${getSessionAccountIdSync() ?? ""}`,
    [],
  );
  const identity = useSyncExternalStore(subscribe, identitySnapshot, identitySnapshot);
  const viewer = getSessionAccountIdSync();
  const [attempt, setAttempt] = useState(0);
  // The same person for the same viewer, read by the same request to refresh.
  const who = JSON.stringify([accountId, identity, attempt]);
  const scope = JSON.stringify([who, focused, offline]);
  const latestScope = useRef(scope);
  latestScope.current = scope;
  const mounted = useRef(true);
  const [stored, setStored] = useState<ProfileView | null>(null);
  const [busy, setBusy] = useState<Action | null>(null);
  const busyRef = useRef(false);
  const busyScope = useRef<string | null>(null);
  const profileRead = useRef(0);
  const [failureScope, setFailureScope] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<{
    scope: string;
    key: "peopleProfile.cooldown" | "peopleProfile.requestLimit";
  } | null>(null);
  const [removeScope, setRemoveScope] = useState<string | null>(null);
  const current = () =>
    mounted.current &&
    focusedRef.current &&
    latestScope.current === scope &&
    identitySnapshot() === identity;
  const assertCurrent = () => {
    if (!current()) throw new SessionChangedError();
  };
  const own = !!accountId && accountId === viewer;
  // Your own page keeps what it shows under the account settings and reads it
  // again in place on return. Somebody else's always starts over: what you may
  // see of them, or do together, can have changed.
  const keeps = (previous: ProfileView | null) =>
    own && previous?.who === who && !!previous.data;
  const view = stored?.scope === scope || keeps(stored) ? stored : null;
  const profile = view?.data;
  const actionFailed = failureScope === scope;
  const refresh = () => {
    if (current() && !busyRef.current) setAttempt((value) => value + 1);
  };

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // The sign-in profile is already stored on this phone. Only the owner
  // can use it, and it never replaces fresher details from a profile request.
  useEffect(() => {
    if (!own || !focused || !viewer || view?.data || view?.error) return;
    let alive = true;
    void (async () => {
      const session = await captureCurrentSession();
      if (!alive || !current() || session.accountId !== viewer || !session.jwt) return;
      // Gold is known here too, so its ring is there with the name.
      const [user, goldUntil] = await Promise.all([getSessionUser(viewer), savedGoldUntil(viewer)]);
      const name = user?.name || user?.username || user?.email;
      if (!name || !alive || !current()) return;
      await applyForCurrentSession(session, async () => {
        if (!alive || !current()) return;
        setStored(previous => previous?.who === who && (previous.data || previous.error) ? previous : {
          scope, who, session,
          data: {
            person: {
              account_id: viewer, name, username: user?.username, picture_url: user?.picture_url,
              ...((goldUntil ?? 0) > Date.now() ? { is_gold: true } : {}),
            },
            friendship: { state: "none" }, can_receive_requests: false,
          },
        });
      });
    })().catch(() => {});
    return () => { alive = false; };
  }, [scope, own, viewer]);

  useEffect(() => {
    let alive = true;
    let running = false;
    if (!focused || offline || !viewer || !accountId) return;
    setStored((previous) =>
      previous && keeps(previous) ? { ...previous, scope } : { scope, who },
    );
    const mutating = () => busyRef.current && busyScope.current === scope;
    const load = async () => {
      if (!alive || !current() || running || mutating() || AppState.currentState !== "active")
        return;
      running = true;
      const request = ++profileRead.current;
      const stillCurrent = () =>
        alive && current() && !mutating() && request === profileRead.current;
      try {
        const session = await captureCurrentSession();
        if (!stillCurrent()) return;
        const data = await getPersonProfile(accountId, session, undefined, () => {
          if (!stillCurrent()) throw new SessionChangedError();
        });
        await applyForCurrentSession(session, async () => {
          if (!stillCurrent()) return;
          setStored({ scope, who, data, session });
          if (data.friendship.state !== "friends") setRemoveScope(null);
        });
      } catch (error) {
        if (!stillCurrent()) return;
        const accessChanged =
          error instanceof SessionChangedError ||
          (error instanceof TabApiError && [401, 403, 404].includes(error.status));
        setStored((previous) => {
          // A transient poll failure must not replace a usable profile with a
          // spinner/error. A refused profile, however, is no longer ours to show.
          if (!accessChanged && previous?.scope === scope && previous.data) return previous;
          return {
            scope,
            who,
            error: error instanceof TabApiError && error.status === 404 ? "unavailable" : "failed",
          };
        });
      } finally {
        running = false;
      }
    };
    void load();
    const timer = setInterval(() => void load(), 15_000);
    const app = AppState.addEventListener("change", (state) => {
      if (state === "active") void load();
    });
    return () => {
      alive = false;
      clearInterval(timer);
      app.remove();
    };
  }, [scope]);

  async function act(action: Action) {
    const loaded = view;
    if (
      !loaded?.data ||
      !loaded.session ||
      !accountId ||
      own ||
      offline ||
      actionFailed ||
      busyRef.current ||
      !current()
    )
      return;
    const friendship = loaded.data.friendship;
    if (
      (action === "send" && friendship.state !== "none") ||
      (action === "accept" && friendship.state !== "incoming") ||
      (action === "dismiss" &&
        friendship.state !== "incoming" &&
        friendship.state !== "outgoing") ||
      (action === "remove" && friendship.state !== "friends") ||
      (action !== "send" && !friendship.id)
    )
      return;
    busyRef.current = true;
    busyScope.current = scope;
    ++profileRead.current;
    setBusy(action);
    setActionNotice(null);
    setRemoveScope(null);
    try {
      await applyForCurrentSession(loaded.session, async () => {});
      if (!current()) return;
      const next =
        action === "send"
          ? await sendFriendRequest(accountId, loaded.session, assertCurrent)
          : action === "accept"
            ? await acceptFriendRequest(friendship.id!, loaded.session, assertCurrent)
            : action === "dismiss"
              ? (await dismissFriendRequest(friendship.id!, loaded.session, assertCurrent),
                { state: "none" as const })
              : (await removeFriend(friendship.id!, loaded.session, assertCurrent),
                { state: "none" as const });
      await applyForCurrentSession(loaded.session, async () => {
        if (!current()) return;
        // Removing/dismissing the relationship can revoke profile visibility.
        // Fetch again before retaining or presenting those account details.
        if (action === "remove" || action === "dismiss") setAttempt((value) => value + 1);
        else setStored({ ...loaded, data: { ...loaded.data!, friendship: next } });
      });
    } catch (error) {
      if (!current()) return;
      if (error instanceof SessionChangedError) setStored({ scope, who, error: "failed" });
      else if (
        error instanceof TabApiError &&
        error.status === 429 &&
        (error.code === "friend_request_cooldown" || error.code === "friend_request_limit")
      )
        setActionNotice({
          scope,
          key:
            error.code === "friend_request_cooldown"
              ? "peopleProfile.cooldown"
              : "peopleProfile.requestLimit",
        });
      else setFailureScope(scope);
    } finally {
      busyRef.current = false;
      busyScope.current = null;
      if (mounted.current) setBusy(null);
    }
  }

  const disabled = !!busy || offline || actionFailed;
  return (
    <PeopleScreen>
      <ScreenHeader
        title={t("peopleProfile.title")}
        isRTL={rtl}
        onBack={() => (router.canGoBack() ? router.back() : router.replace("/"))}
      />
      <ScrollView style={profileStyles.scroll} contentContainerStyle={profileStyles.content}>
        {!viewer ? (
          <View style={[profileStyles.group, styles.message]}>
            <Text style={[styles.hint, textDir(rtl)]}>{t("peopleProfile.signIn")}</Text>
            <Button
              label={t("peopleProfile.signInAction")}
              onPress={() => {
                if (!current()) return;
                router.push(
                  accountId
                    ? { pathname: "/sign-in", params: { profileAccountId: accountId } }
                    : "/sign-in",
                );
              }}
            />
          </View>
        ) : !accountId || view?.error === "unavailable" ? (
          <Text style={[profileStyles.group, styles.message, styles.hint, textDir(rtl)]}>
            {t("peopleProfile.unavailable")}
          </Text>
        ) : offline && !(own && profile && view?.session) ? (
          <Text style={[profileStyles.group, styles.message, styles.hint, textDir(rtl)]}>
            {t("peopleProfile.offline")}
          </Text>
        ) : view?.error ? (
          <View style={[profileStyles.group, styles.message]}>
            <Text style={[styles.hint, textDir(rtl)]}>{t("peopleProfile.failed")}</Text>
            <Button label={t("peopleProfile.retry")} onPress={refresh} variant="secondary" />
          </View>
        ) : !profile || !view?.session ? (
          <View style={[profileStyles.group, styles.message]} accessibilityLiveRegion="polite">
            <LoadingIndicator color={colors.textSubtle} />
            <Text style={[styles.hint, textDir(rtl)]}>{t("peopleProfile.loading")}</Text>
          </View>
        ) : (
          <>
            <View style={[profileStyles.group, styles.profile]}>
              <ProfileIdentity
                name={profile.person.name}
                picture={profile.person.picture_url}
                subtitle={
                  profile.person.username ? ltrIsolate(`@${profile.person.username}`) : undefined
                }
                gold={profile.person.is_gold === true}
              />
              {profile.person.is_gold === true ? (
                <Text style={styles.goldLabel}>{t("peopleProfile.gold")}</Text>
              ) : null}
            </View>
            {own ? (
              <View style={profileStyles.group}>
                <NavRow
                  icon="person-circle-outline"
                  label={t("peopleProfile.ownAccount")}
                  hint={t("peopleProfile.own")}
                  onPress={() => {
                    if (current()) router.push("/account");
                  }}
                  isRTL={rtl}
                  isLast
                />
              </View>
            ) : (
              <>
                {/* The friendship, the calendar, then what you can do together. */}
                <View style={profileStyles.group}>
                  <SectionHeader label={t("peopleProfile.connection")} isRTL={rtl} />
                  <View style={styles.friendship}>
                    {profile.friendship.state === "none" ? (
                      <>
                        <Text style={[textDir(rtl), styles.friendHint]}>
                          {t("peopleProfile.friendHint")}
                        </Text>
                        <Button
                          label={t("peopleProfile.addFriend")}
                          icon="person-add-outline"
                          disabled={disabled}
                          loading={busy === "send"}
                          fullWidth
                          onPress={() => void act("send")}
                        />
                      </>
                    ) : null}
                    {profile.friendship.state === "incoming" ? (
                      <>
                        <Text style={[textDir(rtl), styles.status]}>
                          {t("peopleProfile.incoming", { name: profile.person.name })}
                        </Text>
                        <View style={[styles.choices, rowDir(rtl)]}>
                          <Button
                            label={t("peopleProfile.accept")}
                            icon="checkmark-outline"
                            disabled={disabled}
                            loading={busy === "accept"}
                            onPress={() => void act("accept")}
                          />
                          <Button
                            label={t("peopleProfile.decline")}
                            icon="close-outline"
                            variant="secondary"
                            disabled={disabled}
                            loading={busy === "dismiss"}
                            onPress={() => void act("dismiss")}
                          />
                        </View>
                      </>
                    ) : null}
                    {profile.friendship.state === "outgoing" ? (
                      <>
                        <Text
                          style={[textDir(rtl), styles.status]}
                          accessibilityLiveRegion="polite"
                        >
                          {t("peopleProfile.outgoing")}
                        </Text>
                        <Button
                          label={t("peopleProfile.cancel")}
                          icon="close-circle-outline"
                          variant="secondary"
                          disabled={disabled}
                          loading={busy === "dismiss"}
                          onPress={() => void act("dismiss")}
                          fullWidth
                        />
                      </>
                    ) : null}
                    {profile.friendship.state === "friends" ? (
                      <>
                        <Text
                          style={[textDir(rtl), styles.status]}
                          accessibilityLiveRegion="polite"
                        >
                          {t("peopleProfile.friends")}
                        </Text>
                        <Button
                          label={t("peopleProfile.remove")}
                          icon="person-remove-outline"
                          variant="muted"
                          disabled={disabled}
                          loading={busy === "remove"}
                          onPress={() => {
                            if (current() && !busyRef.current) setRemoveScope(scope);
                          }}
                        />
                      </>
                    ) : null}
                    {actionNotice?.scope === scope ? (
                      <Text style={[styles.error, textDir(rtl)]} accessibilityRole="alert">
                        {t(actionNotice.key)}
                      </Text>
                    ) : null}
                    {actionFailed ? (
                      <>
                        <Text style={[styles.error, textDir(rtl)]} accessibilityRole="alert">
                          {t("peopleProfile.actionFailed")}
                        </Text>
                        <Button
                          label={t("peopleProfile.refresh")}
                          variant="secondary"
                          onPress={refresh}
                        />
                      </>
                    ) : null}
                  </View>
                </View>
                {profile.activity_calendar ? (
                  <ProfileActivity key={accountId} calendar={profile.activity_calendar} />
                ) : null}
                <View style={profileStyles.group}>
                  <PeopleProfileActions
                    person={profile.person}
                    session={view.session}
                    isCurrent={current}
                    disabled={!!busy}
                    onChanged={refresh}
                    onOpenLedger={(personId) => {
                      if (current())
                        router.dismissTo({ pathname: "/person/[id]", params: { id: personId } });
                    }}
                  />
                </View>
              </>
            )}
            {own ? (
              <MyProfileActivity key={viewer} accountId={viewer} active={focused && !offline} />
            ) : null}
          </>
        )}
      </ScrollView>
      <ConfirmDialog
        visible={!!profile && removeScope === scope}
        title={t("peopleProfile.removeTitle")}
        description={t("peopleProfile.removeBody", { name: profile?.person.name ?? "" })}
        destructive
        confirmLabel={t("peopleProfile.remove")}
        onConfirm={() => void act("remove")}
        onCancel={() => setRemoveScope(null)}
      />
    </PeopleScreen>
  );
}

const styles = StyleSheet.create({
  message: { padding: SETTINGS_ROW_PADDING_X, gap: 16 },
  profile: { alignItems: "center", paddingHorizontal: 16, paddingTop: 20, paddingBottom: 24 },
  goldLabel: {
    ...typography.labelBold,
    marginTop: 8,
    borderRadius: radius.pill,
    overflow: "hidden",
    backgroundColor: colors.bgSubtle,
    paddingHorizontal: 10,
    paddingVertical: 3,
    color: colors.gold,
  },
  friendship: { alignItems: "stretch", paddingHorizontal: 20, paddingBottom: 16, gap: 12 },
  choices: { flexWrap: "wrap", gap: 8 },
  status: { ...typography.labelBold, color: colors.textEmphasis },
  friendHint: {
    ...typography.bodySm,
    color: colors.textSubtle,
  },
  hint: { ...typography.bodySm, color: colors.textSubtle },
  error: { ...typography.bodySm, color: colors.danger },
});
