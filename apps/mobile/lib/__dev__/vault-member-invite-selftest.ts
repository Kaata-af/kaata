// Execute the member-invite screen against synthetic sessions and requests.
import assert from "node:assert/strict";
import type { VaultRole } from "../events";
import { compileUI, deferred, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

const john = { account_id: "account-john", name: "John Smith", username: "john", is_gold: true };
class SessionChangedError extends Error {}
class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}

function fixture(
  options: {
    profileAccountId?: string;
    from?: string;
    limited?: boolean;
    /** What Members knows already. */
    known?: { ownRoles: any[] | null; invited: any[] };
    roles?: Promise<unknown>;
  } = {},
) {
  const hooks = uiHooks();
  let account = "account-owner",
    vault = "vault-a",
    binding = 1;
  let permitted = true,
    online = true,
    focused = true,
    registered = true;
  let actorRole: VaultRole = "owner";
  let guardWait: Promise<unknown> | null = null;
  let sharePreference: Promise<string> | null = null;
  let identityListener: () => void = () => {};
  let refresh: () => void = () => {};
  const writes: Array<{
    vault: string;
    input: any;
    session: any;
    reply: ReturnType<typeof deferred<any>>;
  }> = [];
  const links: Array<{ vault: string; input: any; session: any }> = [];
  const rosterReads: string[] = [];
  let delayLink: Promise<void> | undefined;
  const copies: string[] = [];
  const shares: unknown[] = [];
  const remembered: Array<{ vault: string; rows: any[] }> = [];
  const pushed: unknown[] = [];
  const messages: unknown[] = [];
  const profileReads: Array<{
    id: string;
    session: any;
    vault: string;
    reply: ReturnType<typeof deferred<any>>;
  }> = [];
  const toast = { push: (...args: unknown[]) => messages.push(args) };
  const destinations: unknown[] = [];
  const backs: string[] = [];
  const router = {
    back: () => backs.push("back"),
    push: (route: unknown) => pushed.push(route),
    dismissTo: (route: unknown) => destinations.push(route),
  };
  const translate = (key: string, params?: any) =>
    params ? `${key}:${JSON.stringify(params)}` : key;
  const Screen = compileUI(
    "../../app/vault/invite",
    {
      react: {
        ...hooks.react,
        useSyncExternalStore: (
          subscribe: (notify: () => void) => () => void,
          snapshot: () => any,
        ) => {
          hooks.react.useEffect(() => subscribe(() => {}), [subscribe]);
          return snapshot();
        },
      },
      "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
      "@expo/vector-icons": { Ionicons: "Ionicons" },
      "expo-clipboard": {
        setStringAsync: async (text: string) => {
          copies.push(text);
        },
      },
      "expo-network": {
        useNetworkState: () => ({ isConnected: online, isInternetReachable: online }),
      },
      "expo-router": {
        useRouter: () => router,
        useLocalSearchParams: () => ({
          profileAccountId: options.profileAccountId,
          from: options.from,
        }),
        useIsFocused: () => focused,
        useFocusEffect: (fn: () => void) =>
          hooks.react.useEffect(() => {
            if (focused) fn();
          }, [fn, focused]),
      },
      "react-native": {
        KeyboardAvoidingView: "KeyboardAvoidingView",
        Keyboard: { dismiss: () => {} },
        Platform: { OS: "android" },
        Pressable: "Pressable",
        ScrollView: "ScrollView",
        Share: {
          share: async (value: unknown) => {
            shares.push(value);
          },
        },
        StyleSheet: { create: (value: any) => value, hairlineWidth: 1 },
        Text: "Text",
        TextInput: "TextInput",
        View: "View",
      },
      "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
      "../../components/Button": { Button: "Button" },
      "../../components/ConfirmDialog": { ConfirmDialog: "ConfirmDialog" },
      "../../components/PeopleSearchSection": { PeopleSearchSection: "PeopleSearchSection" },
      "../../components/PublicPersonAvatar": { PublicPersonAvatar: "PublicPersonAvatar" },
      "../../components/members/RoleChoices": { RoleChoices: "RoleChoices" },
      "../../lib/members-copy": {
        membersText: translate,
        memberRoleName: (role: string) => `invite.role.${role}`,
      },
      "../../lib/members-store": {
        membersChanged: () => {},
        refreshMembers: async (id: string) => { rosterReads.push(id); },
        peekMembers: () => options.known ?? null,
        noteInvitations: async (vault: string, _: unknown, change: (rows: any[]) => any[]) => {
          remembered.push({ vault, rows: change([]) });
        },
      },
      "../../components/OptionSheet": { OptionSheet: "OptionSheet", SHEET_EXIT_MS: 220 },
      "../../components/SettingsScreen": Object.fromEntries(
        ["EmptyHint", "NavRow", "ScreenHeader", "SectionGap", "SectionHeader"].map((name) => [
          name,
          name,
        ]),
      ),
      "../../components/Toast": { useToast: () => toast },
      "../../lib/colors": { colors: {} },
      "../../lib/auth": {
        SessionChangedError,
        captureCurrentSession: async () => ({
          accountId: account,
          jwt: "session",
          bindingVersion: binding,
        }),
        applyForCurrentSession: async (session: any, work: () => Promise<any>) => {
          if (guardWait) await guardWait;
          if (session.accountId !== account || session.bindingVersion !== binding)
            throw new SessionChangedError();
          return work();
        },
      },
      "../../lib/db-tx": {
        getSessionAccountIdSync: () => account,
        getActiveVaultId: async () => vault,
        getActiveVaultIdSyncMaybe: () => vault,
        onAccountIdentityChanged: (listener: () => void) => {
          identityListener = listener;
          return () => {
            identityListener = () => {};
          };
        },
      },
      "../../lib/direction": {
        ltrIsolate: (v: string) => v,
        rowDir: () => ({}),
        textDir: () => ({}),
        useIsRTL: () => false,
      },
      "../../lib/fonts": { fonts: {}, sansLineHeight: (_size: number, height: number) => height },
      "../../lib/bill-link-settings": { getBillLanguage: async () => sharePreference ?? "en" },
      "../../lib/i18n": {
        t: translate,
        tIn: (_lang: string, key: string) => key,
        resolveShareLang: (v: string) => v,
      },
      "../../lib/tokens": { icon: {}, radius: {} },
      "../../lib/use-vault-role": {
        useVaultPermission: () => permitted,
        useVaultRole: () => actorRole,
      },
      "../../lib/ledger-events": {
        useLedgerRefresh: (_vault: unknown, fn: () => void) => {
          refresh = fn;
        },
      },
      "../../lib/people-search": {
        usePeopleSearch: (query: string, enabled: boolean) => ({
          visible: enabled && query.length >= 2,
          people: [john],
          existingPersonIds: { "account-john": "existing-customer" },
          vaultId: vault,
          loading: false,
          error: null,
          hasMore: false,
          retry: () => {},
        }),
      },
      "../../lib/custom-role-copy": {
        customRoleText: translate,
        visibilitySummary: (v?: unknown) => (v ? "Only their own tallies" : ""),
      },
      "../../lib/vault-custom-roles": {
        readCustomRoles: async () => (await options.roles, {
          roles: options.limited
            ? [
                {
                  id: "limited-seat",
                  name: "Private cashier",
                  base_role: "clerk",
                  visibility: { own_entries_only: true, hide_totals: true, hide_members: true },
                },
                { id: "night", name: "Night shift", base_role: "editor" },
              ]
            : [],
        }),
      },
      "../../lib/vault-member-requests": {
        createVaultMemberRequest: (id: string, input: any, session: any) => {
          const reply = deferred<any>();
          writes.push({ vault: id, input, session, reply });
          return reply.promise;
        },
      },
      "../../lib/friends-api": {
        getPersonProfile: (id: string, session: any, vault: string, beforeDispatch: () => void) => {
          beforeDispatch();
          const reply = deferred<any>();
          profileReads.push({ id, session, vault, reply });
          return reply.promise;
        },
      },
      "../../lib/vault-api": {
        ApiError,
        listVaults: async () =>
          registered ? [{ vault_id: vault, name: `Shop ${vault}`, role: actorRole }] : [],
        createVaultInvite: async (id: string, input: any, session: any) => {
          links.push({ vault: id, input, session });
          await delayLink;
          return {
            invite_url: "https://kaata.af/invite/secret",
            invite_email: "",
            expires_at: Date.now() + 86400_000,
          };
        },
      },
    },
    { __DEV__: false },
  ).default;
  const render = () => hooks.render(Screen);
  const all = () => nodes(hooks.tree);
  const one = (type: string) => {
    const node = all().find((n) => n.type === type);
    assert.ok(node, type);
    return node;
  };
  const button = (label: string) => {
    const node = all().find((n) => n.type === "Button" && n.props.label === label);
    assert.ok(node, label);
    return node;
  };
  const settle = async () => {
    await settleUI();
    render();
    await settleUI();
    render();
  };
  const select = async () => {
    one("TextInput").props.onChangeText("john");
    render();
    const section = one("PeopleSearchSection");
    assert.deepEqual(section.props.localPeople, []);
    assert.deepEqual(section.props.visiblePeople, []);
    assert.equal(section.props.actionLabel, "invite.people.action");
    section.props.onSelect(john);
    render();
  };
  const confirm = () => {
    button("invite.people.send").props.onPress();
    render();
    return one("ConfirmDialog");
  };
  const nav = (label: string) => {
    const node = all().find((item) => item.type === "NavRow" && item.props.label === label);
    assert.ok(node, label);
    return node;
  };
  const openLink = () => {
    nav("invite.link.title").props.onPress();
    render();
  };
  const chooseRole = () => one("RoleChoices");
  const pick = (key: string) => {
    const { props } = chooseRole();
    const own = props.ownRoles.find((role: any) => role.id === key);
    if (own) props.onOwnRole(own);
    else props.onRole(key);
    render();
  };
  render();
  return {
    hooks,
    render,
    all,
    one,
    button,
    settle,
    select,
    confirm,
    nav,
    openLink,
    chooseRole,
    pick,
    writes,
    links,
    rosterReads,
    delayLink: (wait: Promise<void>) => { delayLink = wait; },
    copies,
    shares,
    remembered,
    pushed,
    messages,
    profileReads,
    destinations,
    backs,
    setOnline: (value: boolean) => {
      online = value;
      render();
    },
    setRegistered: (value: boolean) => {
      registered = value;
    },
    setPermission: (value: boolean) => {
      permitted = value;
      render();
    },
    setActorRole: (value: VaultRole) => {
      actorRole = value;
      render();
    },
    setAccount: (value: string) => {
      account = value;
      binding++;
      identityListener();
      render();
    },
    rebind: () => {
      binding++;
    },
    batchedRebind: () => {
      binding++;
      identityListener();
      identityListener();
      render();
    },
    pauseSharePreference: (wait: Promise<string>) => {
      sharePreference = wait;
    },
    setVault: (value: string) => {
      vault = value;
      refresh();
      render();
    },
    setFocus: (value: boolean) => {
      focused = value;
      render();
    },
    pauseGuard: (wait: Promise<unknown>) => {
      guardWait = wait;
    },
  };
}

async function main() {
  {
    // An open invitation with an own role, changed from its page in Members.
    const limitedSeat = {
      id: "limited-seat",
      name: "Private cashier",
      base_role: "clerk",
      visibility: { own_entries_only: true, hide_totals: true, hide_members: true },
    };
    for (const cached of [true, false]) {
      const roles = deferred<void>();
      const f = fixture({
        profileAccountId: john.account_id,
        from: "member",
        limited: true,
        roles: roles.promise,
        known: {
          ownRoles: cached ? [limitedSeat] : null,
          invited: [{ id: john.account_id, roleName: "Private cashier" }],
        },
      });
      await f.settle();
      f.profileReads[0].reply.resolve({
        person: john,
        can_receive_requests: true,
        activity: { kaata_invitation_role: "clerk" },
      });
      await f.settle();
      assert.equal(f.chooseRole().props.ownRoleId, cached ? "limited-seat" : null);
      assert.equal(f.chooseRole().props.makeOwnRoleUnder, "clerk");
      assert.equal(
        f.button("invite.people.send").props.disabled,
        true,
        "never the plain role, which allows more, and never an unconfirmed one",
      );
      roles.resolve();
      await f.settle();
      assert.equal(f.chooseRole().props.ownRoleId, "limited-seat");
      const sending = f.confirm().props.onConfirm();
      await f.settle();
      assert.equal(f.writes[0].input.customRoleId, "limited-seat");
      f.writes[0].reply.resolve({ invite_id: "sent-2", expires_at: Date.now() + 86400_000 });
      await sending;
      await f.settle();
      f.button("common.done").props.onPress();
      assert.deepEqual([f.backs, f.destinations], [["back"], []], "back to the page it was opened from");
    }
  }
  {
    const f = fixture({ limited: true });
    await f.settle();
    f.openLink();
    f.pick("limited-seat");
    await f.button("invite.link.create").props.onPress();
    await f.settle();
    assert.deepEqual(f.links[0].input, { email: "", role: "clerk", customRoleId: "limited-seat" });
  }
  {
    // An own role that hides nothing can only be given to somebody who is in.
    const f = fixture({ limited: true });
    await f.settle();
    await f.select();
    const { props } = f.chooseRole();
    const [limited, night] = props.ownRoles;
    assert.equal(props.ownRolesReason(limited), null);
    assert.equal(props.ownRolesReason(night), "ownRoleLater");
    f.pick("night");
    assert.equal(f.chooseRole().props.ownRoleId, null);
    // Making one leaves the page. The chosen person is still there on return.
    f.chooseRole().props.onMakeOwnRole();
    assert.deepEqual(f.pushed, [
      { pathname: "/vault/custom-roles", params: { vaultId: "vault-a", baseRole: "clerk" } },
    ]);
    f.setFocus(false);
    f.setFocus(true);
    await f.settle();
    assert.ok(f.all().some((node) => node.props.testID === "member-invite-recipient"));
    f.setFocus(false);
    f.setFocus(true);
    await f.settle();
    assert.equal(
      f.all().some((node) => node.props.testID === "member-invite-recipient"),
      false,
      "only that one time",
    );
  }
  {
    const f = fixture();
    await f.settle();
    assert.equal(
      f.all().some((node) => node.type === "RoleChoices"),
      false,
    );
    f.openLink();
    const says = (words: string) =>
      f.all().some((node) => node.type === "Text" && node.props.children === words);
    assert.equal(f.chooseRole().props.value, "clerk", "the first choice gives away little");
    assert.equal(f.chooseRole().props.reasons.manager, "linkNoAdmin");
    assert.ok(says("invite.link.clerkDisclosure"));
    f.pick("manager");
    assert.equal(f.chooseRole().props.value, "clerk", "a link never makes an admin");
    f.pick("editor");
    assert.ok(says("invite.link.editorDisclosure"));
    await f.settle();
    assert.equal(f.links.length, 0, "Opening the link form never creates a link");
  }
  {
    const f = fixture();
    await f.settle();
    await f.select();
    assert.equal(f.chooseRole().props.reasons, undefined, "an owner may choose every role");
    f.pick("manager");
    const dialog = f.confirm();
    assert.match(dialog.props.description, /invite.role.manager/);
    const sending = dialog.props.onConfirm();
    await f.settle();
    assert.equal(f.writes[0].input.role, "manager");
    const ends = Date.now() + 86400_000;
    f.writes[0].reply.resolve({ invite_id: "sent-1", expires_at: ends });
    await sending;
    await f.settle();
    assert.ok(
      f.all().some((node) => node.props.children === 'sentHint:{"name":"John Smith"}'),
      "it says who finds it, and when they are in",
    );
    assert.deepEqual(f.remembered, [
      {
        vault: "vault-a",
        rows: [
          {
            id: john.account_id,
            inviteId: "sent-1",
            kind: "account",
            name: "John Smith",
            picture: null,
            role: "manager",
            roleName: null,
            endsAt: ends,
            canTakeBack: true,
          },
        ],
      },
    ]);
  }
  {
    const f = fixture();
    await f.settle();
    await f.select();
    const admin = f.chooseRole();
    f.pick("manager");
    const gate = deferred<void>();
    f.pauseGuard(gate.promise);
    const sending = f.confirm().props.onConfirm();
    f.setActorRole("manager");
    gate.resolve();
    await sending;
    await f.settle();
    assert.equal(
      f.writes.length + f.links.length,
      0,
      "losing ownership stops an unsent Admin invitation",
    );
    assert.equal(f.chooseRole().props.reasons.manager, "ownerPicksAdmin");
    assert.equal(f.chooseRole().props.value, "clerk");
    admin.props.onRole("manager");
    f.render();
    assert.equal(
      f.chooseRole().props.value,
      "clerk",
      "a retained Admin choice cannot grant Admin after ownership changes",
    );
  }
  {
    const f = fixture({ profileAccountId: john.account_id });
    await f.settle();
    f.profileReads[0].reply.resolve({ person: john, can_receive_requests: false });
    await f.settle();
    assert.equal(
      f.all().some((node) => node.props.testID === "member-invite-recipient"),
      false,
    );
    assert.ok(
      !f
        .all()
        .some(
          (node) =>
            node.props.label === "invite.link.title" || node.props.label === "invite.link.create",
        ),
    );
    assert.equal(
      f.writes.length + f.links.length,
      0,
      "An ineligible profile never becomes a member or wildcard invitation",
    );
  }
  {
    const f = fixture({ profileAccountId: john.account_id });
    await f.settle();
    assert.equal(f.profileReads.length, 1);
    assert.equal(f.profileReads[0].id, john.account_id);
    assert.equal(f.profileReads[0].session.accountId, "account-owner");
    assert.equal(f.profileReads[0].vault, "vault-a");
    assert.equal(
      f
        .all()
        .some(
          (node) =>
            node.props.label === "invite.link.title" || node.props.label === "invite.link.create",
        ),
      false,
      "Profile lookup cannot fall back to a wildcard invite",
    );
    f.profileReads[0].reply.resolve({
      person: { ...john, name: "Authoritative John" },
      can_receive_requests: true,
      activity: { kaata_invitation_role: "clerk" },
    });
    await f.settle();
    assert.equal(f.writes.length, 0, "Profile lookup only stages the person");
    const confirmation = f.confirm();
    assert.match(confirmation.props.description, /Authoritative John/);
    assert.match(confirmation.props.description, /Shop vault-a/);
    const sending = confirmation.props.onConfirm();
    await f.settle();
    assert.equal(f.writes.length, 1);
    assert.equal(f.writes[0].input.role, "clerk", "an existing invite keeps its role by default");
    assert.equal(f.links.length, 0);
    f.writes[0].reply.resolve({ expires_at: Date.now() + 86400_000 });
    await sending;
    await f.settle();
    f.button("peopleProfile.backToProfile").props.onPress();
    await f.settle();
    assert.deepEqual(f.destinations, [
      { pathname: "/people/[accountId]", params: { accountId: john.account_id } },
    ]);
  }
  {
    const f = fixture({ profileAccountId: john.account_id });
    await f.settle();
    f.profileReads[0].reply.reject(new ApiError(404, "person_not_found"));
    await f.settle();
    assert.ok(
      !f
        .all()
        .some(
          (node) =>
            node.props.label === "invite.link.title" || node.props.label === "invite.link.create",
        ),
    );
    assert.equal(f.links.length + f.writes.length, 0);
    const retry = f
      .all()
      .find((node) => node.type === "NavRow" && node.props.label === "invite.people.unavailable");
    assert.ok(retry);
    retry.props.onPress();
    await f.settle();
    assert.equal(f.profileReads.length, 2);
    f.setAccount("account-b");
    await f.settle();
    f.profileReads[1].reply.resolve({ person: john, can_receive_requests: true });
    await f.settle();
    assert.equal(
      f.all().some((node) => node.props.testID === "member-invite-recipient"),
      false,
      "Late profile from A cannot stage a person under B",
    );
    assert.equal(f.writes.length, 0);
  }
  {
    const f = fixture({ profileAccountId: john.account_id });
    await f.settle();
    f.profileReads[0].reply.resolve({ person: john, can_receive_requests: true });
    await f.settle();
    const wait = deferred<void>();
    f.pauseGuard(wait.promise);
    f.one("ScreenHeader").props.onBack();
    f.rebind();
    wait.resolve();
    await f.settle();
    assert.deepEqual(
      f.destinations,
      [],
      "A late profile return never navigates under a replacement session",
    );
  }
  {
    const f = fixture();
    await f.settle();
    await f.select();
    assert.equal(f.writes.length, 0, "Selection must only stage the recipient");
    assert.equal(f.one("PublicPersonAvatar").props.person.is_gold, true);
    f.pick("viewer");
    const dialog = f.confirm();
    assert.equal(dialog.props.visible, true);
    assert.match(dialog.props.description, /John Smith/);
    assert.match(dialog.props.description, /invite.role.viewer/);
    dialog.props.onCancel();
    f.render();
    assert.equal(f.writes.length, 0);
    const confirm = f.confirm().props.onConfirm;
    const first = confirm();
    const second = confirm();
    await f.settle();
    assert.equal(f.writes.length, 1, "Same-frame double press sends once");
    assert.deepEqual(f.writes[0].input, { recipientAccountId: john.account_id, role: "viewer" });
    assert.equal(f.writes[0].session.accountId, "account-owner");
    f.writes[0].reply.resolve({ expires_at: Date.now() + 86400_000, delivery: "in_app" });
    await Promise.all([first, second]);
    await f.settle();
    assert.ok(f.button("addAnother"));
    assert.equal(
      f.all().some((node) => node.props.children === "invite.people.readmissionSent"),
      false,
      "ordinary invitations do not show a restore-access instruction",
    );
    assert.equal(f.links.length, 0);
    assert.equal(
      f.all().some((n) => n.props.label === "invite.copy"),
      false,
      "Targeted invitations never expose a secret share link",
    );
  }
  {
    const f = fixture();
    await f.settle();
    await f.select();
    const sending = f.confirm().props.onConfirm();
    await f.settle();
    f.writes[0].reply.resolve({
      expires_at: Date.now() + 86400_000,
      delivery: "in_app",
      member_readmission: true,
    });
    await sending;
    await f.settle();
    assert.ok(f.button("addAnother"));
    assert.ok(
      f
        .all()
        .some(
          (node) => node.type === "Text" && node.props.children === "invite.people.readmissionSent",
        ),
      "a returning-member invitation explains the owner's Members > Restore access step",
    );
    assert.equal(f.links.length, 0);
    f.setAccount("other-account");
    assert.equal(
      f.all().some((node) => node.props.children === "invite.people.readmissionSent"),
      false,
      "the return instruction is scoped to the successful sender's view",
    );
  }
  {
    const f = fixture();
    await f.settle();
    await f.select();
    const sending = f.confirm().props.onConfirm();
    await f.settle();
    f.writes[0].reply.reject(new ApiError(403, "owner_only"));
    await sending;
    await f.settle();
    assert.ok(
      f
        .all()
        .some(
          (node) => node.type === "Text" && node.props.children === "invite.people.readmission",
        ),
      "a manager's returning-member refusal points to the owner",
    );
    assert.ok(f.button("invite.people.send"), "the selected recipient remains available");
    assert.equal(f.links.length, 0, "owner-only refusal never falls back to a share link");
  }
  {
    const f = fixture();
    await f.settle();
    await f.select();
    f.all()
      .find((node) => node.props.accessibilityLabel === "invite.people.change")!
      .props.onPress();
    f.render();
    assert.equal(
      f.all().some((n) => n.props.testID === "member-invite-recipient"),
      false,
    );
    assert.equal(f.writes.length, 0);
    await f.select();
    const pending = f.confirm().props.onConfirm();
    await f.settle();
    f.writes[0].reply.reject(new ApiError(409, "invite_role_conflict"));
    await pending;
    await f.settle();
    assert.ok(f.all().some((n) => n.props.children === "invite.people.roleConflict"));
    assert.ok(f.button("invite.people.send"));
    assert.equal(f.links.length, 0);
  }
  {
    const f = fixture();
    await f.settle();
    await f.select();
    const barrier = deferred<void>();
    f.pauseGuard(barrier.promise);
    const pending = f.confirm().props.onConfirm();
    f.setVault("vault-b");
    barrier.resolve();
    await pending;
    await f.settle();
    assert.equal(f.writes.length, 0, "Switching vault before transport must prevent the request");
    assert.equal(f.one("TextInput").props.value, "");
  }
  for (const change of ["vault", "account", "session", "focus", "unmount"]) {
    const f = fixture();
    await f.settle();
    await f.select();
    const pending = f.confirm().props.onConfirm();
    await f.settle();
    assert.equal(f.writes.length, 1);
    if (change === "vault") f.setVault("vault-b");
    if (change === "account") f.setAccount("account-b");
    if (change === "session") f.rebind();
    if (change === "focus") f.setFocus(false);
    if (change === "unmount") f.hooks.unmount();
    f.writes[0].reply.resolve({ expires_at: Date.now() + 86400_000 });
    await pending;
    if (change !== "unmount") {
      await f.settle();
      assert.equal(
        f.all().some((n) => n.props.label === "addAnother"),
        false,
        `Old ${change} response must not show success`,
      );
    }
    assert.equal(f.hooks.lateWrites, 0);
  }
  {
    const f = fixture();
    await f.settle();
    await f.select();
    const confirm = f.confirm().props.onConfirm;
    f.setPermission(false);
    await confirm();
    await f.settle();
    assert.equal(f.writes.length, 0, "A permission downgrade invalidates the choice");
  }
  {
    const f = fixture();
    await f.settle();
    f.setOnline(false);
    assert.equal(f.one("TextInput").props.editable, false);
    assert.equal(f.nav("invite.link.title").props.disabled, true);
    assert.equal(f.one("PeopleSearchSection").props.search.visible, false);
    f.openLink();
    assert.equal(f.links.length, 0);
  }
  {
    const f = fixture();
    await f.settle();
    await f.select();
    f.batchedRebind();
    await f.settle();
    assert.equal(
      f.all().some((n) => n.props.testID === "member-invite-recipient"),
      false,
      "Same-account sign-out/sign-in clears selection",
    );
    await f.select();
    f.rebind();
    await f.confirm().props.onConfirm();
    await f.settle();
    assert.equal(f.writes.length, 0);
    await f.select();
    const pending = f.confirm().props.onConfirm();
    await f.settle();
    assert.equal(
      f.writes.length,
      1,
      "A rejected old session reloads so the next explicit invitation can proceed",
    );
    f.writes[0].reply.resolve({ expires_at: Date.now() + 86400_000 });
    await pending;
  }
  {
    const f = fixture();
    await f.settle();
    f.openLink();
    await f.button("invite.link.create").props.onPress();
    await f.settle();
    const copy = f.all().find((n) => n.props.label === "invite.copy");
    assert.ok(copy);
    const share = f.all().find((n) => n.props.label === "invite.shareWhatsapp");
    assert.ok(share);
    const preference = deferred<string>();
    f.pauseSharePreference(preference.promise);
    const pending = share.props.onPress();
    f.setVault("vault-b");
    await f.settle();
    await copy.props.onPress();
    preference.resolve("en");
    await pending;
    assert.deepEqual(f.copies, []);
    assert.deepEqual(f.shares, []);
    assert.equal(
      f.all().some((n) => n.props.label === "invite.copy"),
      false,
    );
  }
  {
    const f = fixture();
    await f.settle();
    f.openLink();
    await f.button("invite.link.create").props.onPress();
    await f.settle();
    assert.equal(f.links.length, 1);
    assert.deepEqual(f.links[0].input, { email: "", role: "clerk" });
    assert.equal(f.links[0].session.accountId, "account-owner");
    const copy = f.all().find((n) => n.props.label === "invite.copy");
    assert.ok(copy);
    await copy.props.onPress();
    assert.deepEqual(f.copies, ["https://kaata.af/invite/secret"]);
    const late = fixture();
    await late.settle();
    late.openLink();
    const gate = deferred<void>();
    late.delayLink(gate.promise);
    const request = late.button("invite.link.create").props.onPress();
    await late.settle();
    assert.equal(late.links.length, 1);
    late.hooks.unmount();
    gate.resolve();
    await request;
    assert.deepEqual(late.rosterReads, [late.links[0].vault], "Members sees the new link after Back");
    assert.deepEqual(late.messages, []);
    assert.equal(f.writes.length, 0);
  }
  console.log(
    "vault-member-invite selftest: passed (recipient confirmation, role, retry, scope, permissions, offline, and link flow)",
  );
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
