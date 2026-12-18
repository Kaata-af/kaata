// Run the dropdown, embedded notification tab and standalone route against
// the same controlled hooks. No real invites, notifications or requests.
import assert from "node:assert/strict";
import { compileUI, flattenStyle, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

function fixture(embedded = true, compact = false) {
  const hooks = uiHooks();
  let account: string | null = "test-account";
  let focused = true;
  let sources = 0;
  const refreshes: string[] = [];
  const routes: any[] = [],
    opens: any[] = [],
    reads: any[] = [];
  let inboxCurrent = true;
  let deferredNavigation: ((current: () => boolean) => void) | null = null;
  const inbox = {
    page: { unread: 1, items: [] as import("../tabs/api").InboxItem[], next_before: "" },
    loading: false,
    failed: false,
    signedIn: true,
    isCurrent: () => inboxCurrent,
    reload: async (before?: string) => {
      refreshes.push(before || "inbox");
    },
    read: async (id: any) => {
      reads.push(id);
    },
  };
  let dueCount = 0;
  let future = false;
  let requestScope = true;
  const declined: string[] = [];
  const requests = {
    rows: [] as any[],
    failed: false,
    reload: async () => {
      refreshes.push("shared");
    },
    decline: async (id: string) => {
      declined.push(id);
      requests.rows = requests.rows.filter((row) => row.id !== id);
    },
    isCurrent: () => requestScope,
  };
  let memberScope = true;
  const memberAccepts: string[] = [];
  const memberRejects: string[] = [];
  const memberRequests = {
    rows: [] as any[],
    failed: false,
    reload: async () => {
      refreshes.push("members");
    },
    decline: async (id: string) => {
      memberRejects.push(id);
      memberRequests.rows = memberRequests.rows.filter((row) => row.id !== id);
    },
    isCurrent: () => memberScope,
    isRequestCurrent: (id: string): boolean =>
      memberScope && memberRequests.rows.some((row) => row.id === id),
  };
  let friendScope = true;
  const friendActions: [string, string][] = [];
  const respondToFriend = async (action: string, id: string) => {
    friendActions.push([action, id]);
    friendRequests.rows = friendRequests.rows.filter((row) => row.id !== id);
  };
  const friendRequests = {
    rows: [] as any[],
    failed: false,
    responding: null,
    reload: async () => {
      refreshes.push("friends");
    },
    accept: (id: string) => respondToFriend("accept", id),
    decline: (id: string) => respondToFriend("decline", id),
    isCurrent: () => friendScope,
    isRequestCurrent: (id: string): boolean =>
      friendScope && friendRequests.rows.some((row) => row.id === id),
  };
  const component = compileUI("../../components/NotificationInbox", {
    "../lib/use-people-requests": { usePeopleRequests: () => requests },
    "../lib/use-vault-member-requests": { useVaultMemberRequests: () => memberRequests },
    "../lib/vault-member-invite-intent": {
      prepareVaultMemberInviteAcceptance: async (token: string, current: () => boolean) => {
        if (!current()) return null;
        memberAccepts.push(token);
        return "in-app-consent";
      },
    },
    "../lib/use-friend-requests": { useFriendRequests: () => friendRequests },
    "./Button": { Button: "Button" },
    "./PublicPersonAvatar": { PublicPersonAvatar: "PublicPersonAvatar" },
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    react: hooks.react,
    "react-native": {
      ActivityIndicator: "Spinner",
      Modal: "Modal",
      Pressable: "Pressable",
      ScrollView: "ScrollView",
      Text: "Text",
      View: "View",
      StyleSheet: { create: (style: any) => style, absoluteFill: {} },
    },
    "expo-router": {
      router: { push: (route: any) => routes.push(route) },
      useIsFocused: () => focused,
    },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "../lib/colors": { colors: require("../colors").colors },
    "../lib/direction": {
      ltrIsolate: (text: string) => text,
      useIsRTL: () => false,
      rowDir: () => ({}),
      textDir: () => ({}),
    },
    "../lib/format": { formatRelative: () => "now" },
    "../lib/i18n": { t: (key: string) => key },
    "../lib/tokens": { TOUCH_MIN: 44, typography: {}, icon: { row: 22 }, radius: { lg: 16 } },
    "../lib/tabs/use-inbox": {
      useInbox: () => {
        sources++;
        return inbox;
      },
    },
    "../lib/notification-events": require("../notification-events"),
    "../lib/db-tx": { getSessionAccountIdSync: () => account },
    "../lib/open-connection-notification": {
      openConnectionNotification: async (item: any, current: () => boolean) => {
        if (current())
          routes.push({
            pathname: "/people/[accountId]",
            params: { accountId: item.actor_account_id },
          });
      },
    },
    "../lib/tabs/open-notification": {
      openTabNotification: async (...args: any[]) => {
        opens.push(args);
      },
    },
    "../lib/use-customer-reminders": {
      useCustomerReminders: (_vault: any, _person: any, active = true) => {
        const due = active ? Array.from({ length: dueCount }, (_, id) => ({ id })) : [];
        return {
          due,
          rows: future ? [...due, { id: 100 }] : due,
          refresh: async () => {
            refreshes.push("reminders");
          },
        };
      },
    },
    "./Toast": { useToast: () => ({ push() {} }) },
  });
  const expand = (node: any): any => {
    if (Array.isArray(node)) return node.map(expand);
    if (!node?.props) return node;
    if (typeof node.type === "function") return expand(node.type(node.props));
    return jsx(node.type, { ...node.props, children: expand(node.props.children) });
  };
  const render = () =>
    hooks.render(() => {
      sources = 0;
      const source = embedded ? component.useNotificationInbox() : undefined;
      return expand(
        compact
          ? component.NotificationPreview({
              source,
              getSource: () => source,
              navigate: (after: (current: () => boolean) => void) => {
                deferredNavigation ??= after;
              },
            })
          : component.FullNotificationInbox({ source, bottomClearance: embedded ? 108 : 0 }),
      );
    });
  render();
  const find = (type: string) => nodes(hooks.tree).find((n) => n.type === type)!;
  const label = (key: string) => nodes(hooks.tree).find((n) => n.props.accessibilityLabel === key);
  const text = (key: string) =>
    nodes(hooks.tree).find((n) => n.type === "Text" && n.props.children === key);
  const press = (key: string) =>
    nodes(hooks.tree).find(
      (n) =>
        n.type === "Pressable" &&
        nodes(n).some((c) => c.type === "Text" && c.props.children === key),
    )!.props.onPress;
  const action = (key: string) =>
    nodes(hooks.tree).find((n) => n.type === "Button" && n.props.label === key);
  return {
    hooks,
    render,
    find,
    label,
    text,
    press,
    action,
    refreshes,
    routes,
    opens,
    reads,
    inbox,
    requests,
    declined,
    memberRequests,
    memberAccepts,
    memberRejects,
    friendRequests,
    friendActions,
    finishClosing: (current = true) => {
      const after = deferredNavigation;
      deferredNavigation = null;
      after?.(() => current && focused);
    },
    get sources() {
      return sources;
    },
    invalidateInbox: () => {
      inboxCurrent = false;
    },
    invalidateRequests: () => {
      requestScope = false;
    },
    invalidateMembers: () => {
      memberScope = false;
    },
    invalidateFriends: () => {
      friendScope = false;
    },
    switchAccount: () => {
      account = "other";
    },
    signOut: () => {
      account = null;
      inbox.signedIn = false;
    },
    blur: () => {
      focused = false;
      render();
    },
    due: (count: number, upcoming = false) => {
      dueCount = count;
      future = upcoming;
      render();
    },
    shortcut: (count: number, active = true) => {
      dueCount = count;
      return component.DueRemindersShortcut({ active, onPress: () => routes.push("/reminders") });
    },
  };
}

const sharedRequest = {
  id: "request",
  token: "r_recipient-bound",
  from: { account_id: "sender", name: "Sender", username: "sender" },
};
const friend = { id: "friend-request", from: { account_id: "peer-account", name: "Peer" } };
const member = { id: "member-invite", token: "v_account-bound", vault_name: "Demo Kaata" };
const notice = {
  id: "42",
  tab_id: "",
  role: "" as const,
  rev: 0,
  kind: "friend_accepted",
  entry_id: "",
  actor_account_id: "peer-account",
  body: "Peer accepted your friend request.",
  created_at_ms: 1,
  read: false,
};
const profile = { pathname: "/people/[accountId]", params: { accountId: "peer-account" } };

async function checkPage(embedded: boolean) {
  const page = fixture(embedded);
  assert.equal(page.sources, 1, "The page uses one inbox subscription");
  assert.deepEqual(
    page.refreshes,
    embedded ? ["inbox", "shared", "friends", "members", "reminders"] : [],
  );
  page.render();
  assert.equal(page.refreshes.length, embedded ? 5 : 0, "Repainting never creates a reload loop");
  const scroll = page.find("ScrollView");
  assert.equal(flattenStyle(scroll.props.style).flex, 1);
  assert.equal(flattenStyle(scroll.props.contentContainerStyle).paddingBottom, embedded ? 116 : 8);
  assert.equal(scroll.props.scrollIndicatorInsets.bottom, embedded ? 108 : 0);
  assert.ok(!page.find("Modal") && !page.text("inbox.title") && !page.text("inbox.seeAll"));
  assert.ok(page.text("inbox.empty"));
  assert.ok(!page.action("menu.account.signIn.choose"));
  const signedOut = fixture(embedded);
  signedOut.signOut();
  signedOut.due(1);
  assert.ok(signedOut.label("reminders.dueShortcut"), "Local reminders stay accessible");
  assert.ok(signedOut.text("inbox.signIn"));
  const signIn = signedOut.action("menu.account.signIn.choose")!.props.onPress;
  signIn();
  assert.deepEqual(signedOut.routes, ["/sign-in"]);
  signedOut.switchAccount();
  signIn();
  assert.equal(signedOut.routes.length, 1, "A stale signed-out screen cannot reopen sign-in");
  signedOut.hooks.unmount();
  page.inbox.loading = true;
  page.render();
  assert.ok(page.find("Spinner"));
  page.inbox.loading = false;
  page.inbox.failed = true;
  page.render();
  assert.ok(page.text("inbox.unavailable"));
  page.inbox.failed = false;
  page.due(0, true);
  page.label("reminders.title")!.props.onPress();
  page.due(2);
  page.label("reminders.dueShortcut")!.props.onPress();
  assert.deepEqual(page.routes, ["/reminders", "/reminders"]);
  page.due(0);
  assert.ok(!page.label("reminders.dueShortcut") && !page.label("reminders.title"));
  assert.equal(page.shortcut(0), null);
  assert.ok(page.shortcut(2));
  assert.equal(page.shortcut(2, false), null);
  const mark = page.press("inbox.markAll");
  mark();
  mark();
  await settleUI();
  assert.deepEqual(page.reads, [undefined], "Only one mark-all operation can be pending");
  page.inbox.page.next_before = "older";
  page.inbox.page.items = Array.from({ length: 8 }, (_, i) => ({
    ...notice,
    id: String(i + 1),
    body: "Notice " + i,
  }));
  page.friendRequests.rows = Array.from({ length: 6 }, (_, i) => ({
    ...friend,
    id: String(i + 1),
  }));
  page.inbox.page.items.push({
    ...notice,
    id: "request",
    kind: "friend_requested",
    source_id: "1",
    body: "Duplicate invitation",
  });
  page.render();
  assert.equal(
    nodes(page.hooks.tree).filter((n) => n.props.accessibilityLabel === "friends.requestBody")
      .length,
    6,
  );
  assert.ok(
    !page.text("Duplicate invitation"),
    "A live request card suppresses its history duplicate",
  );
  assert.ok(page.text("Notice 7"), "The notification tab has no compact history cap");
  page.press("common.more")();
  assert.equal(page.refreshes.at(-1), "older");
  page.hooks.unmount();
}

async function checkRequests(embedded: boolean) {
  const shared = fixture(embedded);
  shared.requests.rows = [sharedRequest];
  shared.render();
  const review = shared.label("peopleSearch.requestBody")!;
  assert.equal(review.props.accessibilityHint, "peopleSearch.review");
  review.props.onPress();
  assert.deepEqual(shared.routes, [
    { pathname: "/t/[token]", params: { token: sharedRequest.token } },
  ]);
  assert.deepEqual(shared.opens, []);
  const reject = shared.action("tab.reject")!.props.onPress;
  reject();
  reject();
  await settleUI();
  shared.render();
  assert.deepEqual(shared.declined, [sharedRequest.id]);
  assert.ok(!shared.action("tab.reject"));
  shared.requests.rows = [sharedRequest];
  shared.render();
  const accept = shared.action("tab.accept")!.props.onPress;
  accept();
  assert.deepEqual(shared.routes.at(-1), {
    pathname: "/t/[token]",
    params: { token: sharedRequest.token, intent: "accept" },
  });
  shared.requests.rows = [];
  shared.render();
  accept();
  shared.requests.rows = [sharedRequest];
  shared.invalidateRequests();
  accept();
  assert.equal(shared.routes.length, 2, "Expired and stale invitations cannot navigate");
  shared.hooks.unmount();

  for (const event of ["review", "accept", "reject", "stale", "blur", "unmount"]) {
    const test = fixture(embedded);
    test.memberRequests.rows = [member];
    test.render();
    const card = test.label("invite.people.requestBody")!;
    assert.ok(!nodes(card).some((n) => n.type === "Button"));
    if (event === "review") {
      card.props.onPress();
      assert.deepEqual(test.routes, [
        { pathname: "/invite/[token]", params: { token: member.token } },
      ]);
      assert.deepEqual(test.memberAccepts, [], "Opening membership details does not grant consent");
      assert.deepEqual(test.opens, []);
    } else {
      const action = test.action(event === "reject" ? "tab.reject" : "tab.accept")!.props.onPress;
      action();
      action();
      assert.deepEqual(test.routes, [], "Accept waits for the scoped handoff");
      if (event === "stale") test.invalidateMembers();
      if (event === "blur") test.blur();
      if (event === "unmount") test.hooks.unmount();
      await settleUI();
      assert.deepEqual(test.memberAccepts, event === "reject" ? [] : [member.token]);
      assert.deepEqual(test.memberRejects, event === "reject" ? [member.id] : []);
      assert.deepEqual(
        test.routes,
        event === "accept"
          ? [
              {
                pathname: "/invite/[token]",
                params: { token: member.token, acceptance: "in-app-consent" },
              },
            ]
          : [],
      );
      if (event === "reject") assert.deepEqual(test.memberRequests.rows, []);
    }
    if (event !== "unmount") test.hooks.unmount();
    assert.equal(test.hooks.lateWrites, 0);
  }

  const friends = fixture(embedded);
  for (const [label, response] of [
    ["tab.accept", "accept"],
    ["tab.reject", "decline"],
  ]) {
    friends.friendRequests.rows = [friend];
    friends.render();
    const respond = friends.action(label)!.props.onPress;
    respond();
    respond();
    await settleUI();
    friends.render();
    assert.ok(!friends.action(label));
    assert.deepEqual(friends.friendActions.at(-1), [response, friend.id]);
    assert.deepEqual(friends.routes, []);
  }
  assert.equal(friends.friendActions.length, 2);
  friends.friendRequests.rows = [friend];
  friends.render();
  const body = friends.label("friends.requestBody")!;
  assert.equal(body.props.accessibilityHint, "peopleProfile.view");
  assert.ok(!nodes(body).some((n) => n.type === "Button"));
  body.props.onPress();
  friends.invalidateFriends();
  body.props.onPress();
  friends.action("tab.reject")!.props.onPress();
  assert.deepEqual(friends.routes, [profile]);
  assert.equal(friends.friendActions.length, 2);
  assert.deepEqual(friends.opens, []);
  friends.hooks.unmount();
}

async function checkHistory(embedded: boolean) {
  for (const kind of ["friend_accepted", "vault_invite_accepted", "vault_invite_rejected"]) {
    for (const state of ["current", "invalid", "switch", "unmount"]) {
      const page = fixture(embedded);
      page.inbox.page.items = [{ ...notice, kind }];
      page.render();
      const press = page.press(notice.body);
      if (state === "invalid") page.invalidateInbox();
      if (state === "switch") page.switchAccount();
      if (state === "unmount") page.hooks.unmount();
      press();
      press();
      await settleUI();
      assert.deepEqual(page.opens, [], "A connection notification never opens a tally");
      assert.deepEqual(page.routes, state === "current" ? [profile] : []);
      assert.deepEqual(page.reads, state === "current" ? ["42"] : []);
      if (state !== "unmount") page.hooks.unmount();
    }
  }
  const page = fixture(embedded);
  page.inbox.page.items = [
    { ...notice, kind: "entry_accepted", tab_id: "tab", entry_id: "entry", rev: 12 },
  ];
  page.render();
  page.press(notice.body)();
  await settleUI();
  assert.equal(page.opens.length, 1);
  assert.deepEqual(page.opens[0].slice(0, 3), ["tab", "entry", { notificationId: "42", rev: 12 }]);
  assert.deepEqual(page.reads, ["42"]);
  page.hooks.unmount();
  assert.equal(page.opens[0][3](), false, "Switching tabs invalidates delayed tally navigation");
}

async function main() {
  for (const embedded of [true, false]) {
    await checkPage(embedded);
    await checkRequests(embedded);
    await checkHistory(embedded);
  }
  const preview = fixture(true, true);
  preview.inbox.page.next_before = "older";
  preview.inbox.page.items = Array.from({ length: 8 }, (_, i) => ({
    ...notice,
    id: String(i + 1),
    body: "Notice " + i,
  }));
  preview.friendRequests.rows = Array.from({ length: 6 }, (_, i) => ({
    ...friend,
    id: String(i + 1),
  }));
  preview.render();
  assert.equal(preview.sources, 1, "The bell and dropdown share one inbox subscription");
  assert.ok(preview.text("inbox.title"));
  assert.ok(preview.text("Notice 4"));
  assert.equal(preview.text("Notice 5"), undefined);
  assert.equal(preview.text("common.more"), undefined, "Pagination belongs to the full inbox");
  assert.equal(
    nodes(preview.hooks.tree).filter(
      (node) => node.props.accessibilityLabel === "friends.requestBody",
    ).length,
    3,
    "The dropdown limits each request section",
  );
  preview.due(0, true);
  preview.label("reminders.title")!.props.onPress();
  assert.deepEqual(preview.routes, [], "A destination waits for the dropdown to dismiss");
  preview.hooks.unmount();
  preview.finishClosing();
  assert.deepEqual(preview.routes, [{ pathname: "/reminders", params: { view: "all" } }]);

  const stale = fixture(true, true);
  stale.requests.rows = [sharedRequest];
  stale.render();
  stale.action("tab.accept")!.props.onPress();
  stale.hooks.unmount();
  stale.requests.rows = [];
  stale.finishClosing();
  assert.deepEqual(stale.routes, [], "Withdrawing an invitation during dismissal cancels the tap");

  const fromNotice = fixture(true, true);
  fromNotice.inbox.page.items = [
    { ...notice, kind: "shared_due", tab_id: "tab", entry_id: "entry" },
  ];
  fromNotice.render();
  fromNotice.press(notice.body)();
  assert.deepEqual(fromNotice.opens, []);
  fromNotice.hooks.unmount();
  fromNotice.finishClosing();
  await settleUI();
  assert.equal(
    fromNotice.opens.length,
    1,
    "Shared reminders still open their tally after dismissal",
  );
  assert.deepEqual(fromNotice.reads, ["42"]);
  console.log(
    "PASS notification dropdown, full tab and standalone inbox: shared source, reminders, requests, history, dismissal and stale navigation guards",
  );
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
