// The Security page (app/account-security.tsx) against controlled replies: what
// may be connected, disconnected and removed, and what happens to a change
// while the page is read again, left, or another account's.
import assert from "node:assert/strict";
import type { AccountMe } from "../auth";
import * as jalali from "../jalali";
import {
  compileUI,
  deferred,
  nodes as withChildren,
  settleUI,
  type UINode,
  uiHooks,
} from "./ui-fixture";

const i18n: typeof import("../i18n") = compileUI("../i18n", {
  "expo-localization": { getLocales: () => [{ languageTag: "en" }] },
  "./db": { getAppMeta: async () => null },
});
const { t } = i18n;

class SignInFailedError extends Error {
  constructor(
    public stage: string,
    public detail = "",
  ) {
    super(stage);
  }
}
class EmailAuthError extends SignInFailedError {
  constructor(
    public reason: string,
    public status = 403,
  ) {
    super("server", String(status));
  }
}
class SessionChangedError extends Error {}
class NotConfirmed extends Error {}
class Cancelled extends Error {}

type Session = { accountId: string | null };
type Way = "google" | "apple" | "email";
const account = (ways: Way[], rest: Partial<AccountMe> = {}): AccountMe => ({
  accountNumber: "48219073",
  email: `${ways[0]}@example.com`,
  loginEmail: ways.includes("email") ? "email@example.com" : null,
  username: null,
  discoveryEnabled: true,
  hasPassword: ways.includes("email"),
  providers: ways,
  name: "Omid",
  nameExplicit: false,
  setupEmail: null,
  signInMethods: ways.map((provider) => ({ provider, email: `${provider}@example.com` })),
  sessionProvider: ways[0],
  twoStep: { enabled: false, recoveryCodesLeft: 0 },
  ...rest,
});
const twoStepOn = (recoveryCodesLeft: number) => ({
  twoStep: { enabled: true, recoveryCodesLeft },
});

function openPage(options: { google?: boolean; apple?: boolean } = {}) {
  let accountId: string | null = "first";
  let sessionAccount: string | null = "first";
  let live = true;
  const reads: ReturnType<typeof deferred<AccountMe>>[] = [];
  const changes: (ReturnType<typeof deferred<any>> & { name: string })[] = [];
  const choosers: ReturnType<typeof deferred<void>>[] = [];
  const questions: ReturnType<typeof deferred<void>>[] = [];
  const log = { toasts: [] as string[], routes: [] as string[], emails: [] as string[] };
  const resumes = new Set<(state: string) => void>();
  const send = (name: string) => (session: Session) => {
    if (session.accountId !== sessionAccount) return Promise.reject(new SessionChangedError());
    const request = { ...deferred<any>(), name };
    changes.push(request);
    return request.promise;
  };

  // React gives another key a component of its own, so each gets its own hooks.
  const screen = uiHooks();
  let page: ReturnType<typeof uiHooks> | null = null;
  let pageKey: string | undefined;
  let active = screen;
  const react = new Proxy({} as Record<string, unknown>, {
    get: (_, name: string) =>
      name === "useSyncExternalStore"
        ? (_subscribe: unknown, read: () => unknown) => read()
        : (...args: unknown[]) => (active.react as any)[name](...args),
  });
  const jsx = (type: unknown, props: Record<string, any>, key?: string) => ({ type, props, key });
  const auth = {
    EmailAuthError,
    SessionChangedError,
    SignInFailedError,
    accountChangeMayHaveSucceeded: (err: unknown) =>
      err instanceof SignInFailedError && !(err instanceof EmailAuthError) &&
      (err.stage === "timeout" || (err.stage === "server" && err.detail.startsWith("5"))),
    captureCurrentSession: async () => ({ accountId: sessionAccount, jwt: "fixture" }),
    applyForCurrentSession: async (session: Session, work: () => unknown) => {
      if (session.accountId !== sessionAccount) throw new SessionChangedError();
      return work();
    },
    cacheSessionEmail: async (_session: Session, email: string) => void log.emails.push(email),
    acquireProviderToken: async () => {
      const chooser = deferred<void>();
      choosers.push(chooser);
      await chooser.promise;
      return {
        token: "token",
        requireLive: () => {
          if (!live) throw new SignInFailedError("token_expired");
        },
      };
    },
    isCancellation: (err: unknown) => err instanceof Cancelled,
    isGoogleSignInAvailable: () => options.google ?? true,
    isAppleSignInAvailable: () => options.apple ?? true,
    refreshAppleSignInAvailability: async () => options.apple ?? true,
    removePassword: () => send("remove password")({ accountId: sessionAccount }),
  };
  const shared = {
    react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "expo-router": {
      useRouter: () => ({
        push: (path: string) => log.routes.push(path),
        navigate: (path: string) => log.routes.push(path),
        replace: (path: string) => log.routes.push("replace " + path),
      }),
      useFocusEffect: (effect: () => void) => active.react.useEffect(effect, [effect]),
    },
    "react-native": {
      AppState: {
        addEventListener: (_event: string, fn: (state: string) => void) => {
          resumes.add(fn);
          return { remove: () => resumes.delete(fn) };
        },
      },
      RefreshControl: "RefreshControl",
      ScrollView: "ScrollView",
      StyleSheet: { create: (obj: unknown) => obj },
      Text: "Text",
      View: "View",
    },
    "../lib/auth": auth,
    "../lib/colors": { colors: {} },
    "../lib/direction": { textDir: () => ({}), ltrIsolate: String, useIsRTL: () => false },
    "../lib/i18n": i18n,
    "../lib/jalali": jalali,
    "../lib/tokens": { typography: {}, gutter: {}, space: {} },
  };
  const { useAccountRead } = compileUI("../../components/AccountSessions", {
    ...shared,
    "expo-application": {},
    "expo-constants": {},
    "./Button": {},
    "./ConfirmDialog": {},
    "./SettingsScreen": {},
    "./Toast": {},
    "../lib/account-rules": {},
    "../lib/device-estimate": {},
    "../lib/device-names": {},
    "../lib/format": {},
  });
  const Screen = compileUI("../../app/account-security", {
    ...shared,
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "../components/AccountConfirm": {
      NotConfirmed,
      useAccountConfirmation: () => ({
        question: null,
        confirmed: async (change: () => Promise<unknown>) => {
          for (;;) {
            try {
              return await change();
            } catch (err) {
              if (!(err instanceof EmailAuthError) || err.reason !== "confirm_required") throw err;
              const question = deferred<void>();
              questions.push(question);
              await question.promise;
            }
          }
        },
      }),
    },
    "../components/AccountSessions": { AccountSessions: "AccountSessions", useAccountRead },
    "../components/Button": { Button: "Button" },
    "../components/ConfirmDialog": { ConfirmDialog: "ConfirmDialog" },
    "../components/GoogleGIcon": { GoogleGIcon: "GoogleGIcon" },
    "../components/SettingsScreen": {
      NavRow: "NavRow",
      ScreenHeader: "ScreenHeader",
      SectionGap: "SectionGap",
      SectionHeader: "SectionHeader",
      SettingRow: "SettingRow",
    },
    "../components/Toast": { useToast: () => ({ push: (text: string) => log.toasts.push(text) }) },
    "../lib/account-rules": {
      connectFailureText: (err: any, provider: string) =>
        [err.reason ?? err.stage, provider].filter(Boolean).join(" for "),
    },
    "../lib/account-security": {
      fetchAccountSecurity: (session: Session) => {
        assert.equal(session.accountId, sessionAccount);
        const read = deferred<AccountMe>();
        reads.push(read);
        return read.promise;
      },
      connectProvider: (session: Session, provider: string, token: string) =>
        send(`connect ${provider} ${token}`)(session),
      disconnectProvider: (session: Session, provider: string) =>
        send(`disconnect ${provider}`)(session),
      turnOffTwoStep: send("two-step off"),
      newCodesRoute: () => "/account-two-step?codes=new",
    },
    "../lib/db-tx": { getSessionAccountIdSync: () => accountId, onAccountIdentityChanged: null },
  }).default;

  function render() {
    active = screen;
    const security = withChildren(screen.render(() => Screen())).find(
      (node) => node.type.name === "Security",
    ) as (UINode & { key?: string }) | undefined;
    if (security?.key !== pageKey) {
      page?.unmount();
      page = security ? uiHooks() : null;
      pageKey = security?.key;
    }
    if (!security || !page) return;
    active = page;
    page.render(() => security.type(security.props));
  }
  // The rows that are components of the page itself, without hooks of their own.
  const nodes = (tree: unknown): UINode[] =>
    withChildren(tree).flatMap((node) =>
      typeof node.type !== "function"
        ? [node]
        : node.type.name === "Security"
          ? nodes(page?.tree)
          : nodes(node.type(node.props)),
    );
  const find = (type: string) => nodes(screen.tree).filter((node) => node.type === type);
  const settle = async () => {
    await settleUI();
    render();
  };
  render();
  return {
    reads,
    changes,
    choosers,
    questions,
    log,
    render,
    settle,
    find,
    texts: () => find("Text").map(({ props }) => props.children),
    buttons: () => find("Button").map(({ props }) => props.accessibilityLabel),
    button: (label: string) =>
      find("Button").find(({ props }) => props.accessibilityLabel === label)!.props,
    rows: () => find("NavRow").map(({ props }) => props.label),
    row: (label: string) => find("NavRow").find(({ props }) => props.label === label)!.props,
    setting: (label: string) =>
      find("SettingRow").find(({ props }) => props.label === label)!.props,
    dialog: () => find("ConfirmDialog")[0]?.props,
    sessions: () => find("AccountSessions")[0]?.props,
    sessionsHidden: () =>
      find("View").some(({ props }) => props.style && props.style.display === "none"),
    async show(me: AccountMe) {
      await settle();
      reads.at(-1)!.resolve(me);
      await settle();
    },
    resume() {
      resumes.forEach((fn) => fn("active"));
    },
    switchTo(next: string | null) {
      accountId = sessionAccount = next;
    },
    expireToken() {
      live = false;
    },
    leave() {
      page!.unmount();
      return page!;
    },
    get listeners() {
      return resumes.size;
    },
  };
}
type Page = ReturnType<typeof openPage>;
async function shown(me: AccountMe, options?: Parameters<typeof openPage>[0]): Promise<Page> {
  const page = openPage(options);
  await page.show(me);
  return page;
}

async function whoMayDoWhat() {
  const buttons = async (me: AccountMe, options?: Parameters<typeof openPage>[0]) =>
    (await shown(me, options)).buttons();
  assert.deepEqual(await buttons(account(["google"])), ["Connect Apple"]);
  assert.deepEqual(await buttons(account(["google", "apple"])), ["Disconnect Apple"]);
  assert.deepEqual(await buttons(account(["email"])), ["Connect Google", "Connect Apple"]);
  assert.deepEqual(await buttons(account(["email", "google"])), [
    "Disconnect Google",
    "Connect Apple",
  ]);
  // A session from before the server kept how it began.
  const unknown = { sessionProvider: null };
  assert.deepEqual(await buttons(account(["google"], unknown)), ["Connect Apple"]);
  assert.deepEqual(await buttons(account(["google", "apple"], unknown)), [
    "Disconnect Google",
    "Disconnect Apple",
  ]);
  // What this build can't open is only listed while it is connected.
  const none = { google: false, apple: false };
  assert.deepEqual(await buttons(account(["email"]), none), []);
  assert.deepEqual(await buttons(account(["email", "google"]), none), ["Disconnect Google"]);

  let page = await shown(account(["google", "apple"]));
  assert.equal(page.setting("Google").value, "Connected · google@example.com");
  assert.equal(page.setting("Google").hint, t("security.inUseHere"));
  assert.equal(page.setting("Apple").hint, undefined);
  assert.equal(page.setting("Email").value, "google@example.com");
  assert.ok(page.texts().includes(t("security.noPassword")));
  assert.ok(page.rows().includes("Set a password") && !page.rows().includes("Remove password"));
  page = await shown(account(["google"]));
  assert.equal(page.setting("Google").hint, undefined);
  assert.equal(page.setting("Apple").value, "Not connected");

  // The password, from a session that began with it and from another one.
  page = await shown(account(["email", "google"]));
  assert.ok(page.texts().includes(t("security.passwordHelp", { email: "email@example.com" })));
  assert.ok(page.texts().includes(t("security.removeHow")));
  assert.ok(page.rows().includes("Change password") && !page.rows().includes("Remove password"));
  page = await shown(account(["email"]));
  assert.ok(!page.texts().includes(t("security.removeHow")));
  page = await shown(account(["google", "email"], { username: "omid" }));
  assert.ok(
    page.texts().includes(t("security.passwordHelpUsername", { email: "email@example.com" })),
  );
  assert.ok(page.rows().includes("Remove password"));
  page.row("Change password").onPress();
  assert.deepEqual(page.log.routes, ["/account-password"]);
}

async function twoStep() {
  let page = await shown(account(["google"]));
  assert.ok(page.texts().includes(t("security.twoStepOff")));
  assert.ok(page.texts().includes(t("security.oldPhones")));
  assert.ok(!page.rows().includes("Turn off") && !page.rows().includes("New recovery codes"));
  page.row("Turn on").onPress();
  assert.deepEqual(page.log.routes, ["/account-two-step"]);

  for (const [left, text] of [
    [10, "10 recovery codes left"],
    [1, t("security.oneCodeLeft")],
    [0, t("security.noCodesLeft")],
  ] as const) {
    page = await shown(account(["google"], twoStepOn(left)));
    assert.ok(page.texts().includes(text));
  }
  assert.ok(page.texts().includes(t("security.newPhone")));
  assert.ok(page.texts().includes(t("security.oldPhones")));
  assert.equal(page.sessions().twoStep, true);

  // New codes end the old ones: asked first, and opened once.
  page.row("New recovery codes").onPress();
  page.render();
  assert.equal(page.dialog().description, t("security.askNewCodesBody"));
  assert.deepEqual(page.log.routes, []);
  page.dialog().onConfirm();
  page.render();
  page.dialog().onConfirm();
  assert.deepEqual(page.log.routes, ["/account-two-step?codes=new"]);

  page.row("Turn off").onPress();
  page.render();
  assert.equal(page.dialog().description, t("security.askTurnOffBody"));
  page.dialog().onConfirm();
  await page.settle();
  assert.ok(page.row("Turn off").trailing);
  page.changes[0].resolve(account(["google"]));
  await page.settle();
  assert.deepEqual(page.log.toasts, [t("security.turnedOff")]);
  assert.ok(page.rows().includes("Turn on"));
}

async function connecting() {
  const page = await shown(account(["google"]));
  page.button("Connect Apple").onPress();
  page.button("Connect Apple").onPress();
  await page.settle();
  assert.equal(page.choosers.length, 1, "two taps open one chooser");
  assert.equal(page.button("Connect Apple").loading, true);
  assert.equal(page.row("Set a password").disabled, true);
  assert.equal(page.row("Turn on").disabled, true);
  assert.equal(page.sessions().disabled, true);

  // The way back from the chooser reads the page again. That neither drops the
  // question that comes next nor what the change answers.
  page.resume();
  page.choosers[0].resolve();
  await page.settle();
  assert.equal(page.changes[0].name, "connect apple token");
  page.changes[0].reject(new EmailAuthError("confirm_required"));
  await page.settle();
  page.reads[1].resolve(account(["google"]));
  page.resume();
  await page.settle();
  assert.equal(page.button("Connect Apple").loading, true);
  page.questions[0].resolve();
  await page.settle();
  page.changes[1].resolve(account(["google", "apple"], { email: "new@example.com" }));
  await page.settle();
  page.reads[2].resolve(account(["google"]));
  await page.settle();
  assert.deepEqual(page.buttons(), ["Disconnect Apple"], "an older answer never wins");
  assert.deepEqual(page.log.toasts, ["Apple is connected"]);
  assert.deepEqual(page.log.emails, ["new@example.com"]);
  assert.equal(page.sessions().changes, 1);
  assert.equal(page.sessions().disabled, false);
}

async function notConnecting() {
  // Closing their sheet, or the question, is not a failure.
  for (const err of [new Cancelled(), new NotConfirmed(), new SessionChangedError()]) {
    const page = await shown(account(["google"]));
    const before = page.texts();
    page.button("Connect Apple").onPress();
    await page.settle();
    page.choosers[0].reject(err);
    await page.settle();
    assert.deepEqual(page.texts(), before);
    assert.deepEqual([page.reads.length, page.log.toasts.length], [1, 0]);
    assert.equal(page.button("Connect Apple").disabled, false);
  }

  // The question took longer than the token lives, so it isn't sent again.
  let page = await shown(account(["google"]));
  page.button("Connect Apple").onPress();
  await page.settle();
  page.choosers[0].resolve();
  await page.settle();
  page.changes[0].reject(new EmailAuthError("confirm_required"));
  await page.settle();
  page.expireToken();
  page.questions[0].resolve();
  await page.settle();
  assert.equal(page.changes.length, 1);
  assert.ok(page.texts().includes("token_expired for Apple"));

  // The page was out of date, or nobody can tell: it is read again, words stay.
  for (const [err, words] of [
    [new EmailAuthError("identity_in_use", 409), "identity_in_use for Apple"],
    [new SignInFailedError("timeout"), t("security.unsure")],
    [new SignInFailedError("server", "503"), t("security.unsure")],
    [new SignInFailedError("server", "apple_unavailable"), "server for Apple"],
    [new SignInFailedError("network"), "network for Apple"],
  ] as const) {
    page = await shown(account(["google"]));
    page.button("Connect Apple").onPress();
    await page.settle();
    page.choosers[0].resolve();
    await page.settle();
    page.changes[0].reject(err);
    await page.settle();
    assert.equal(page.reads.length, 2, words);
    assert.equal(page.sessions().changes, 1);
    page.reads[1].resolve(account(["google", "apple"]));
    await page.settle();
    assert.ok(page.texts().includes(words), words);
    assert.deepEqual(page.buttons(), ["Disconnect Apple"]);
    assert.deepEqual(page.log.toasts, []);
  }
}

async function disconnecting() {
  let page = await shown(account(["email", "google"]));
  page.button("Disconnect Google").onPress();
  page.render();
  assert.equal(page.dialog().title, "Disconnect Google?");
  assert.equal(page.dialog().description, t("security.askDisconnectBody", { provider: "Google" }));
  page.dialog().onCancel();
  await page.settle();
  assert.equal(page.dialog().visible, false);
  assert.equal(page.changes.length, 0);
  page.button("Disconnect Google").onPress();
  page.render();
  // The page may be read again while the question is open.
  page.resume();
  await page.settle();
  page.reads[1].reject(new Error("offline"));
  await page.settle();
  assert.equal(page.dialog().visible, true);
  page.dialog().onConfirm();
  await page.settle();
  assert.deepEqual(
    page.changes.map(({ name }) => name),
    ["disconnect google"],
  );
  page.changes[0].resolve(account(["email"]));
  await page.settle();
  assert.deepEqual(page.buttons(), ["Connect Google", "Connect Apple"]);
  assert.ok(!page.rows().includes("Retry"));
  assert.deepEqual(page.log.toasts, ["Google is disconnected"]);

  // Whoever has that Google account can still get in with the same address.
  const same = [
    { provider: "email", email: "Omid@example.com" },
    { provider: "google", email: "omid@example.com" },
  ];
  page = await shown(account(["email", "google"], { signInMethods: same, ...twoStepOn(3) }));
  page.button("Disconnect Google").onPress();
  page.render();
  assert.equal(
    page.dialog().description,
    t("security.askDisconnectSameEmail", { provider: "Google", email: "omid@example.com" }) +
      "\n\n" +
      t("security.oldPhones"),
  );
  // A relay account that never gave an address is not the same as another one.
  const hidden = [
    { provider: "google", email: null },
    { provider: "apple", email: null },
  ];
  page = await shown(account(["google", "apple"], { signInMethods: hidden }));
  assert.equal(page.setting("Apple").value, "Connected");
  page.button("Disconnect Apple").onPress();
  page.render();
  assert.equal(page.dialog().description, t("security.askDisconnectBody", { provider: "Apple" }));
}

async function removingThePassword() {
  for (const answer of ["read", "unread"] as const) {
    const page = await shown(account(["google", "email"]));
    page.row("Remove password").onPress();
    page.render();
    assert.equal(page.dialog().description, t("accountPassword.remove.body"));
    page.dialog().onConfirm();
    await page.settle();
    assert.equal(page.changes[0].name, "remove password");
    page.changes[0].resolve(undefined);
    await page.settle();
    assert.deepEqual(page.log.toasts, []);
    if (answer === "read")
      page.reads[1].resolve(account(["google"], { email: "left@example.com" }));
    else page.reads[1].reject(new Error("offline"));
    await page.settle();
    assert.deepEqual(page.log.toasts, ["Password removed"]);
    assert.ok(page.rows().includes("Set a password") && !page.rows().includes("Remove password"));
    assert.deepEqual(page.log.emails, [
      answer === "read" ? "left@example.com" : "google@example.com",
    ]);
    assert.equal(page.sessions().changes, 1);
  }

  // Its request names no session, so it must never go out for another account.
  const page = await shown(account(["google", "email"]));
  page.row("Remove password").onPress();
  page.render();
  page.dialog().onConfirm();
  await page.settle();
  page.changes[0].reject(new EmailAuthError("confirm_required"));
  await page.settle();
  page.switchTo("second");
  page.questions[0].resolve();
  await page.settle();
  assert.equal(page.changes.length, 1);
}

async function reading() {
  const page = openPage();
  assert.equal(page.find("LoadingIndicator").length, 1);
  assert.equal(page.sessionsHidden(), true, "they wait for what is above them");
  await page.settle();
  page.reads[0].reject(new Error("offline"));
  await page.settle();
  assert.deepEqual(page.rows(), ["Retry"]);
  assert.ok(page.sessions() && !page.sessionsHidden(), "one failure doesn't hide the other list");
  page.row("Retry").onPress();
  await page.show(account(["google"]));
  assert.ok(!page.rows().includes("Retry"));

  // What was read last stays when it can't be read again.
  const pull = () => page.find("ScrollView")[0].props.refreshControl.props;
  pull().onRefresh();
  await page.settle();
  assert.equal(pull().refreshing, true);
  assert.equal(page.sessions().changes, 1);
  page.reads[2].reject(new Error("offline"));
  await page.settle();
  assert.equal(pull().refreshing, false);
  assert.equal(page.rows()[0], "Retry");
  assert.deepEqual(page.buttons(), ["Connect Apple"]);

  // The newest answer wins, whatever order they come in.
  page.resume();
  await page.settle();
  page.resume();
  await page.settle();
  page.reads[4].resolve(account(["google", "apple"]));
  await page.settle();
  page.reads[3].resolve(account(["google"]));
  await page.settle();
  assert.deepEqual(page.buttons(), ["Disconnect Apple"]);

  // Signed out from elsewhere.
  page.resume();
  await page.settle();
  page.reads[5].reject(new EmailAuthError("session_expired", 401));
  await page.settle();
  assert.deepEqual(page.rows(), ["Sign in"]);
  assert.equal(page.row("Sign in").hint, t("auth.error.sessionExpired"));
  assert.ok(!page.sessions());
  page.row("Sign in").onPress();
  assert.deepEqual(page.log.routes, ["replace /sign-in"]);
}

async function anotherAccount() {
  const page = await shown(account(["email", "google"]));
  page.button("Disconnect Google").onPress();
  page.render();
  page.resume();
  await page.settle();
  page.switchTo("second");
  page.dialog().onConfirm();
  await settleUI();
  assert.equal(page.changes.length, 0, "it was asked about the first account");
  page.render();
  assert.deepEqual(
    [page.buttons(), page.dialog()],
    [[], undefined],
    "nothing of the first is left",
  );
  assert.equal(page.sessions().accountId, "second");
  await page.settle();
  page.reads[1].resolve(account(["email", "google"]));
  await page.settle();
  assert.deepEqual(page.buttons(), []);
  page.reads[2].resolve(account(["apple"]));
  await page.settle();
  assert.deepEqual(page.buttons(), ["Connect Google"]);

  // A change that waits for its answer when the account goes.
  page.button("Connect Google").onPress();
  await page.settle();
  page.switchTo(null);
  page.render();
  assert.deepEqual(page.rows(), ["Sign in"]);
  assert.equal(page.row("Sign in").hint, t("common.signInToContinue"));
  page.choosers[0].resolve();
  await page.settle();
  assert.deepEqual([page.changes.length, page.reads.length], [0, 3]);
  assert.deepEqual([page.log.toasts, page.log.emails], [[], []]);

  page.switchTo("third");
  page.render();
  await page.settle();
  const left = page.leave();
  assert.equal(page.listeners, 0);
  page.reads[3].resolve(account(["google"]));
  await settleUI();
  assert.equal(left.lateWrites, 0);
}

async function main() {
  await whoMayDoWhat();
  await twoStep();
  await connecting();
  await notConnecting();
  await disconnecting();
  await removingThePassword();
  await reading();
  await anotherAccount();
  console.log("Account security UI passed");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
