import { Ionicons } from "@expo/vector-icons";
import { useRef, useState, useEffect } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { router, useIsFocused } from "expo-router";
import { colors } from "../lib/colors";
import { ltrIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { formatRelative } from "../lib/format";
import { t } from "../lib/i18n";
import { icon, TOUCH_MIN, typography } from "../lib/tokens";
import { useInbox } from "../lib/tabs/use-inbox";
import { openTabNotification } from "../lib/tabs/open-notification";
import type { InboxItem } from "../lib/tabs/api";
import { useToast } from "./Toast";
import { useCustomerReminders } from "../lib/use-customer-reminders";
import { usePeopleRequests } from "../lib/use-people-requests";
import type { PeopleRequest } from "../lib/people-connections";
import { useVaultMemberRequests } from "../lib/use-vault-member-requests";
import type { VaultMemberRequest } from "../lib/vault-member-requests";
import { prepareVaultMemberInviteAcceptance } from "../lib/vault-member-invite-intent";
import { useFriendRequests } from "../lib/use-friend-requests";
import type { DiscoveredPerson } from "../lib/people-search";
import { PublicPersonAvatar } from "./PublicPersonAvatar";
import { Button } from "./Button";
import {
  isConnectionNotice,
  noticeHasRequestCard,
  notificationBadgeCount,
} from "../lib/notification-events";
import { openConnectionNotification } from "../lib/open-connection-notification";
import { getSessionAccountIdSync } from "../lib/db-tx";
import { LoadingIndicator } from "./LoadingIndicator";

type Inbox = ReturnType<typeof useInbox>;

function openPeopleRequest(item: PeopleRequest, intent?: "accept") {
  router.push({
    pathname: "/t/[token]",
    params: { token: item.token, ...(intent ? { intent } : {}) },
  });
}

async function openVaultMemberRequest(
  item: VaultMemberRequest,
  isCurrent: () => boolean,
  intent?: "accept",
) {
  if (!isCurrent()) return;
  const acceptance =
    intent === "accept" ? await prepareVaultMemberInviteAcceptance(item.token, isCurrent) : null;
  if (!isCurrent()) return;
  router.push({
    pathname: "/invite/[token]",
    params: { token: item.token, ...(acceptance ? { acceptance } : {}) },
  });
}

function renderRequestCard({
  key,
  rtl,
  body,
  subtitle,
  person,
  hint,
  acceptLabel,
  rejectLabel,
  disabled,
  loading,
  onOpen,
  onAccept,
  onReject,
}: {
  key: string;
  rtl: boolean;
  body: string;
  subtitle?: string;
  person?: DiscoveredPerson;
  hint: string;
  acceptLabel: string;
  rejectLabel: string;
  disabled: boolean;
  loading?: "accept" | "decline";
  onOpen: () => void;
  onAccept: () => void;
  onReject: () => void;
}) {
  return (
    <View key={key} style={styles.notice}>
      {/* The card body and the two action buttons are separate tap targets. */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          person?.is_gold === true ? `${body} · ${t("peopleProfile.gold")}` : body
        }
        accessibilityHint={hint}
        disabled={disabled}
        style={({ pressed }) => [
          StyleSheet.absoluteFill,
          pressed && { backgroundColor: colors.bgSubtle },
        ]}
        onPress={onOpen}
      />
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.requestText, styles.requestHeader, rowDir(rtl)]}
      >
        {person ? <PublicPersonAvatar person={person} size={34} /> : null}
        <View style={styles.text}>
          <Text style={[styles.body, textDir(rtl)]}>{body}</Text>
          {subtitle ? <Text style={[styles.time, textDir(rtl)]}>{subtitle}</Text> : null}
        </View>
        <Ionicons
          name={rtl ? "chevron-back" : "chevron-forward"}
          size={icon.row}
          color={colors.textSubtle}
        />
      </View>
      <View pointerEvents="box-none" style={[styles.requestActions, rowDir(rtl)]}>
        <Button
          label={t("tab.accept")}
          accessibilityLabel={acceptLabel}
          wrapLabel
          disabled={disabled}
          loading={loading === "accept"}
          onPress={onAccept}
        />
        <Button
          label={t("tab.reject")}
          accessibilityLabel={rejectLabel}
          variant="secondary"
          wrapLabel
          disabled={disabled}
          loading={loading === "decline"}
          onPress={onReject}
        />
      </View>
    </View>
  );
}

async function openInboxNotice(inbox: Inbox, item: InboxItem, isCurrent: () => boolean) {
  if (!isCurrent()) return;
  if (isConnectionNotice(item)) {
    await openConnectionNotification(
      { ...item, recipient_account_id: item.recipient_account_id ?? getSessionAccountIdSync() },
      isCurrent,
    );
  } else {
    // The tally route also marks this id for the OS tray. The inbox read
    // below is idempotent and refreshes the page.
    await openTabNotification(
      item.tab_id,
      item.entry_id,
      { notificationId: item.id, rev: item.rev, ...(item.role ? { role: item.role } : {}) },
      isCurrent,
    );
  }
  if (isCurrent()) await inbox.read(item.id);
}

function NoticeRow({ item, onPress }: { item: InboxItem; onPress: () => void }) {
  const rtl = useIsRTL();
  const glyph =
    item.kind === "friend_accepted"
      ? "people-outline"
      : item.kind === "entry_accepted" ||
          item.kind === "entry_removal_approved" ||
          item.kind === "invitation_accepted" ||
          item.kind === "vault_invite_accepted"
        ? "checkmark-outline"
        : item.kind === "vault_invite_rejected" ||
            item.kind === "invitation_declined" ||
            item.kind === "entry_rejected" ||
            item.kind === "entry_voided" ||
            item.kind === "entry_removal_declined"
          ? "close-outline"
          : item.kind === "shared_due"
            ? "alarm-outline"
            : "receipt-outline";
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={(!item.read ? t("inbox.unread") + ". " : "") + item.body}
      onPress={onPress}
      style={({ pressed }) => [
        styles.notice,
        rowDir(rtl),
        !item.read && styles.unread,
        pressed && { opacity: 0.6 },
      ]}
    >
      <View style={styles.noticeIcon}>
        <Ionicons name={glyph} size={icon.row} color={colors.textSubtle} />
      </View>
      <View style={styles.text}>
        <Text style={[styles.body, textDir(rtl)]}>{item.body}</Text>
        <Text style={[styles.time, textDir(rtl)]}>{formatRelative(item.created_at_ms)}</Text>
      </View>
      {!item.read ? <View style={styles.dot} /> : null}
    </Pressable>
  );
}

// Home's dropdown, full inbox and badge share the same polling, read receipts and
// request subscriptions. The standalone route owns a source of its own.
export function useNotificationInbox() {
  const inbox = useInbox();
  const requests = usePeopleRequests();
  const memberRequests = useVaultMemberRequests();
  const friendRequests = useFriendRequests();
  const reminders = useCustomerReminders();
  const count =
    notificationBadgeCount(inbox.page, {
      friends: friendRequests.rows,
      members: memberRequests.rows,
      shared: requests.rows,
    }) + reminders.due.length;
  return { inbox, requests, memberRequests, friendRequests, reminders, count };
}

type Source = ReturnType<typeof useNotificationInbox>;
type DropdownNavigation = (after: (isCurrent: () => boolean) => void) => void;

export function NotificationPreview({
  source,
  navigate,
  getSource,
}: {
  source: Source;
  navigate: DropdownNavigation;
  getSource: () => Source;
}) {
  return (
    <InboxContent
      source={source}
      bottomClearance={0}
      embedded
      navigate={navigate}
      getSource={getSource}
    />
  );
}

export function FullNotificationInbox({
  source,
  bottomClearance = 0,
}: { source?: Source; bottomClearance?: number } = {}) {
  return source ? (
    <InboxContent source={source} bottomClearance={bottomClearance} embedded />
  ) : (
    <StandaloneInbox bottomClearance={bottomClearance} />
  );
}

function StandaloneInbox({ bottomClearance }: { bottomClearance: number }) {
  const source = useNotificationInbox();
  return <InboxContent source={source} bottomClearance={bottomClearance} />;
}

function InboxContent({
  source,
  bottomClearance,
  embedded = false,
  navigate,
  getSource,
}: {
  source: Source;
  bottomClearance: number;
  embedded?: boolean;
  navigate?: DropdownNavigation;
  getSource?: () => Source;
}) {
  const { inbox, requests, memberRequests, friendRequests, reminders } = source;
  const rtl = useIsRTL();
  const toast = useToast();
  const mounted = useRef(true);
  const focused = useIsFocused();
  const latest = useRef({ focused, source });
  latest.current = { focused, source };
  const account = getSessionAccountIdSync();
  const current = () =>
    mounted.current && latest.current.focused && account === getSessionAccountIdSync();
  const currentInbox = () => current() && inbox.isCurrent();
  const compact = navigate != null;
  const navigateFromInbox = (open: (canOpen: () => boolean) => void) => {
    if (!current()) return;
    if (navigate)
      navigate((canOpen) => open(() => canOpen() && account === getSessionAccountIdSync()));
    else open(current);
  };
  const opening = useRef(false);
  const markingRef = useRef(false);

  useEffect(() => {
    mounted.current = true;
    // Showing the inbox on Home doesn't change route focus. Refresh on entry, keeping
    // the badge's already-loaded data visible until the newer snapshot arrives.
    if (embedded && latest.current.focused) {
      const data = latest.current.source;
      void data.inbox.reload();
      void data.requests.reload();
      void data.friendRequests.reload();
      void data.memberRequests.reload();
      void data.reminders.refresh();
    }
    return () => {
      mounted.current = false;
    };
  }, [embedded]);
  const open = (item: InboxItem) => {
    if (opening.current || !currentInbox()) return;
    opening.current = true;
    navigateFromInbox((canOpen) => {
      const canOpenInbox = () => canOpen() && inbox.isCurrent();
      void openInboxNotice(inbox, item, canOpenInbox)
        .catch(() => {
          if (canOpenInbox()) toast.push(t("inbox.openFailed"), "error");
        })
        .finally(() => {
          opening.current = false;
        });
    });
  };
  const [marking, setMarking] = useState(false);
  const [declining, setDeclining] = useState<string | null>(null);
  const decliningRef = useRef(false);
  const [acceptingMember, setAcceptingMember] = useState<string | null>(null);
  const openingMemberRef = useRef(false);
  const { page, loading, failed, signedIn } = inbox;
  const history = page.items.filter(
    (item) =>
      !noticeHasRequestCard(item, {
        friends: friendRequests.rows,
        members: memberRequests.rows,
        shared: requests.rows,
      }),
  );
  const heading =
    compact || page.unread > 0 ? (
      <View style={[styles.heading, rowDir(rtl), compact && styles.previewHeading]}>
        {compact ? (
          <Text accessibilityRole="header" style={[styles.title, textDir(rtl)]}>
            {t("inbox.title")}
          </Text>
        ) : null}
        {page.unread > 0 ? (
          <Pressable
            accessibilityRole="button"
            disabled={marking}
            style={styles.control}
            onPress={() => {
              if (markingRef.current || !currentInbox()) return;
              markingRef.current = true;
              setMarking(true);
              void inbox
                .read()
                .catch(() => {
                  if (currentInbox()) toast.push(t("inbox.failed"), "error");
                })
                .finally(() => {
                  markingRef.current = false;
                  if (mounted.current) setMarking(false);
                });
            }}
          >
            <Text style={styles.controlText}>{t("inbox.markAll")}</Text>
          </Pressable>
        ) : null}
      </View>
    ) : null;
  return (
    <ScrollView
      style={compact ? styles.previewScroll : styles.scroll}
      contentContainerStyle={{ paddingBottom: bottomClearance + 8 }}
      scrollIndicatorInsets={{ bottom: bottomClearance }}
      showsVerticalScrollIndicator={!compact}
    >
      {compact ? heading : null}
      <DueRemindersRow
        count={reminders.due.length}
        any={reminders.rows.length > 0}
        onPress={() => {
          navigateFromInbox((canOpen) => {
            if (canOpen())
              router.push(
                compact && reminders.due.length === 0
                  ? { pathname: "/reminders", params: { view: "all" } }
                  : "/reminders",
              );
          });
        }}
      />
      {compact ? null : heading}
      {failed ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            if (currentInbox()) void inbox.reload();
          }}
          style={styles.message}
        >
          <Text style={[styles.time, textDir(rtl)]}>
            {t("inbox.failed")} {t("inbox.retry")}
          </Text>
        </Pressable>
      ) : null}
      {friendRequests.failed ? (
        <Pressable
          accessibilityRole="button"
          style={styles.message}
          onPress={() => {
            if (current() && friendRequests.isCurrent()) void friendRequests.reload();
          }}
        >
          <Text style={[styles.time, textDir(rtl)]}>{t("friends.requestsFailed")}</Text>
        </Pressable>
      ) : null}
      {friendRequests.rows.length > 0 ? (
        <Text style={[styles.title, textDir(rtl), { padding: 16 }]}>
          {t("friends.requestsTitle")}
        </Text>
      ) : null}
      {(compact ? friendRequests.rows.slice(0, 3) : friendRequests.rows).map((item) => {
        const name = item.from.name || item.from.username || t("inviteAccept.confirm.someone");
        const body = t("friends.requestBody", { name });
        const responding = friendRequests.responding;
        const respond = (action: "accept" | "decline") => {
          if (!current() || !friendRequests.isRequestCurrent(item.id)) return;
          void friendRequests[action](item.id).catch(() => {
            if (current() && friendRequests.isCurrent()) toast.push(t("inbox.failed"), "error");
          });
        };
        return renderRequestCard({
          key: `friend-${item.id}`,
          rtl,
          body,
          person: item.from,
          subtitle: item.from.username ? ltrIsolate(`@${item.from.username}`) : undefined,
          hint: t("peopleProfile.view"),
          acceptLabel: `${t("peopleProfile.accept")} · ${name}`,
          rejectLabel: `${t("tab.reject")} · ${name}`,
          disabled: responding != null,
          loading: responding?.id === item.id ? responding.action : undefined,
          onOpen: () => {
            if (!friendRequests.isRequestCurrent(item.id)) return;
            navigateFromInbox((canOpen) => {
              if (canOpen() && friendRequests.isRequestCurrent(item.id))
                router.push({
                  pathname: "/people/[accountId]",
                  params: { accountId: item.from.account_id },
                });
            });
          },
          onAccept: () => respond("accept"),
          onReject: () => respond("decline"),
        });
      })}
      {memberRequests.failed ? (
        <Pressable
          accessibilityRole="button"
          style={styles.message}
          onPress={() => {
            if (current() && memberRequests.isCurrent()) void memberRequests.reload();
          }}
        >
          <Text style={[styles.time, textDir(rtl)]}>{t("invite.people.requestsFailed")}</Text>
        </Pressable>
      ) : null}
      {memberRequests.rows.length > 0 ? (
        <Text style={[styles.title, textDir(rtl), { padding: 16 }]}>
          {t("invite.people.requestsTitle")}
        </Text>
      ) : null}
      {(compact ? memberRequests.rows.slice(0, 3) : memberRequests.rows).map((item) => {
        const key = `member-${item.id}`;
        const canAct = () =>
          !decliningRef.current &&
          !openingMemberRef.current &&
          current() &&
          memberRequests.isRequestCurrent(item.id);
        const open = (intent?: "accept") => {
          if (!canAct()) return;
          openingMemberRef.current = true;
          if (intent) setAcceptingMember(key);
          navigateFromInbox((canOpen) => {
            void openVaultMemberRequest(
              item,
              () => canOpen() && memberRequests.isRequestCurrent(item.id),
              intent,
            )
              .catch(() => {
                if (canOpen() && memberRequests.isCurrent()) toast.push(t("inbox.failed"), "error");
              })
              .finally(() => {
                openingMemberRef.current = false;
                if (intent && mounted.current) setAcceptingMember(null);
              });
          });
        };
        return renderRequestCard({
          key,
          rtl,
          body: t("invite.people.requestBody", {
            name: item.inviter_name || t("inviteAccept.confirm.someone"),
            kaata: item.vault_name,
            role: t(`invite.role.${item.role}`),
          }),
          hint: t("peopleSearch.review"),
          acceptLabel: `${t("inviteAccept.confirm.accept")} · ${item.vault_name}`,
          rejectLabel: `${t("tab.reject")} · ${item.vault_name}`,
          disabled: declining !== null || acceptingMember !== null,
          loading: declining === key ? "decline" : acceptingMember === key ? "accept" : undefined,
          onOpen: () => open(),
          onAccept: () => open("accept"),
          onReject: () => {
            if (!canAct()) return;
            decliningRef.current = true;
            setDeclining(key);
            void memberRequests
              .decline(item.id)
              .catch(() => {
                if (current() && memberRequests.isCurrent()) toast.push(t("inbox.failed"), "error");
              })
              .finally(() => {
                decliningRef.current = false;
                if (mounted.current) setDeclining(null);
              });
          },
        });
      })}
      {requests.failed ? (
        <Pressable
          accessibilityRole="button"
          style={styles.message}
          onPress={() => {
            if (current() && requests.isCurrent()) void requests.reload();
          }}
        >
          <Text style={[styles.time, textDir(rtl)]}>{t("peopleSearch.requestsFailed")}</Text>
        </Pressable>
      ) : null}
      {requests.rows.length > 0 ? (
        <Text style={[styles.title, textDir(rtl), { padding: 16 }]}>
          {t("peopleSearch.requestsTitle")}
        </Text>
      ) : null}
      {(compact ? requests.rows.slice(0, 3) : requests.rows).map((item) => {
        const key = `shared-${item.id}`;
        const isRequestCurrent = () => {
          const liveRequests = (getSource?.() ?? latest.current.source).requests;
          return (
            liveRequests.isCurrent() &&
            liveRequests.rows.some((row) => row.id === item.id && row.token === item.token)
          );
        };
        const available = () => current() && isRequestCurrent();
        const body = t("peopleSearch.requestBody", {
          name: item.from.name || item.from.username || "Kaata",
        });
        const open = (intent?: "accept") => {
          if (decliningRef.current || !available()) return;
          navigateFromInbox((canOpen) => {
            if (canOpen() && isRequestCurrent()) openPeopleRequest(item, intent);
          });
        };
        return (
          <View key={key} style={styles.notice}>
            {/* The card's tap target sits behind the separate action buttons. */}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={
                item.from.is_gold === true ? `${body} · ${t("peopleProfile.gold")}` : body
              }
              accessibilityHint={t("peopleSearch.review")}
              disabled={declining !== null}
              style={({ pressed }) => [
                StyleSheet.absoluteFill,
                pressed && { backgroundColor: colors.bgSubtle },
              ]}
              onPress={() => open()}
            />
            <View
              pointerEvents="none"
              accessibilityElementsHidden
              importantForAccessibility="no-hide-descendants"
              style={[styles.requestText, styles.requestHeader, rowDir(rtl)]}
            >
              <PublicPersonAvatar person={item.from} size={34} />
              <View style={styles.text}>
                <Text style={[styles.body, textDir(rtl)]}>{body}</Text>
                {item.from.username ? (
                  <Text style={[styles.time, textDir(rtl)]}>
                    {ltrIsolate(`@${item.from.username}`)}
                  </Text>
                ) : null}
              </View>
            </View>
            <View pointerEvents="box-none" style={[styles.requestActions, rowDir(rtl)]}>
              <Button
                label={t("tab.accept")}
                wrapLabel
                disabled={declining !== null}
                onPress={() => open("accept")}
              />
              <Button
                label={t("tab.reject")}
                variant="secondary"
                wrapLabel
                disabled={declining !== null}
                loading={declining === key}
                onPress={() => {
                  if (decliningRef.current || !available()) return;
                  decliningRef.current = true;
                  setDeclining(key);
                  void requests
                    .decline(item.id)
                    .catch(() => {
                      if (current() && requests.isCurrent()) toast.push(t("inbox.failed"), "error");
                    })
                    .finally(() => {
                      decliningRef.current = false;
                      if (mounted.current) setDeclining(null);
                    });
                }}
              />
            </View>
          </View>
        );
      })}
      {history.length === 0 &&
      requests.rows.length === 0 &&
      memberRequests.rows.length === 0 &&
      friendRequests.rows.length === 0 ? (
        <View style={styles.empty}>
          {loading ? (
            <LoadingIndicator color={colors.textSubtle} />
          ) : (
            <>
              <Ionicons name="notifications-outline" size={32} color={colors.textMuted} />
              <Text style={[styles.body, styles.emptyText]}>
                {t(!signedIn ? "inbox.signIn" : failed ? "inbox.unavailable" : "inbox.empty")}
              </Text>
              {!signedIn && (
                <Button
                  label={t("menu.account.signIn.choose")}
                  onPress={() => {
                    if (account) return;
                    navigateFromInbox((canOpen) => {
                      if (canOpen()) router.push("/sign-in");
                    });
                  }}
                />
              )}
            </>
          )}
        </View>
      ) : (
        (compact ? history.slice(0, 5) : history).map((item) => (
          <NoticeRow key={item.id} item={item} onPress={() => open(item)} />
        ))
      )}
      {!compact && page.next_before ? (
        <Pressable
          accessibilityRole="button"
          style={styles.more}
          disabled={loading}
          onPress={() => {
            if (currentInbox()) void inbox.reload(page.next_before);
          }}
        >
          {loading ? (
            <LoadingIndicator color={colors.textSubtle} />
          ) : (
            <Text style={styles.controlText}>{t("common.more")}</Text>
          )}
        </Pressable>
      ) : null}
    </ScrollView>
  );
}

export function DueRemindersShortcut({
  active,
  onPress,
}: {
  active: boolean;
  onPress: () => void;
}) {
  const { due } = useCustomerReminders(undefined, undefined, active);
  // Called, not mounted: always called, so its hook order never changes.
  return DueRemindersRow({ count: due.length, onPress });
}

// With reminders but none due it reads "Reminders": the list of every
// reminder had no way in except a due one or a customer's page (audit #25).
function DueRemindersRow({
  count,
  any = false,
  onPress,
}: {
  count: number;
  any?: boolean;
  onPress: () => void;
}) {
  const rtl = useIsRTL();
  if (!count && !any) return null;
  const label = count ? t("reminders.dueShortcut", { count }) : t("reminders.title");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={[styles.reminders, rowDir(rtl)]}
    >
      <Ionicons name="alarm-outline" size={icon.row} color={colors.textSubtle} />
      <Text style={[styles.body, textDir(rtl), { flex: 1 }]}>{label}</Text>
      <Ionicons
        name={rtl ? "chevron-back" : "chevron-forward"}
        size={16}
        color={colors.textMuted}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  reminders: {
    minHeight: TOUCH_MIN,
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 10,
    alignItems: "center",
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.borderSubtle,
  },
  scroll: { flex: 1 },
  previewScroll: { flexGrow: 0, flexShrink: 1 },
  heading: {
    alignItems: "center",
    justifyContent: "flex-end",
    paddingHorizontal: 16,
    minHeight: 56,
    gap: 8,
  },
  previewHeading: { justifyContent: "space-between", flexWrap: "wrap" },
  title: { ...typography.title, color: colors.textEmphasis, flexShrink: 1 },
  control: { minHeight: TOUCH_MIN, justifyContent: "center" },
  controlText: { ...typography.hint, color: colors.textEmphasis },
  notice: {
    paddingHorizontal: 16,
    paddingVertical: 14,
    gap: 10,
    alignItems: "flex-start",
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
  },
  noticeIcon: { paddingTop: 2 },
  requestText: { alignSelf: "stretch" },
  requestHeader: { alignItems: "center", gap: 8 },
  requestActions: { alignSelf: "stretch", flexWrap: "wrap", gap: 8 },
  text: { flex: 1, minWidth: 0 },
  body: { ...typography.bodySm, color: colors.textDefault },
  time: { ...typography.caption, color: colors.textSubtle, marginTop: 5 },
  unread: { backgroundColor: colors.bgMuted },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: colors.sharedAccount,
    marginTop: 7,
  },
  message: { paddingHorizontal: 16, paddingBottom: 12 },
  empty: { alignItems: "center", padding: 24, gap: 12 },
  emptyText: { textAlign: "center" },
  more: {
    minHeight: 48,
    padding: 12,
    alignItems: "center",
    justifyContent: "center",
    borderTopWidth: 1,
    borderTopColor: colors.borderSubtle,
  },
});
