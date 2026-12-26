// "Confirm it's you" (components/AccountConfirm.tsx): the actual hook and its
// sheet, with a scripted server and a clock that is moved by hand.
import assert from "node:assert/strict";
import * as digits from "../digits";
import { compileUI, deferred, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

class EmailAuthError extends Error {
  name = "EmailAuthError";
  constructor(
    readonly reason: string,
    readonly status: number,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(reason);
  }
}
class SignInFailedError extends Error {
  constructor(
    readonly stage: string,
    readonly code = stage,
  ) {
    super(stage);
  }
}
class SessionChangedError extends Error {}

const EMAIL = "a•••@gmail.com";
const refused = (methods: string[]) =>
  new EmailAuthError("confirm_required", 403, { methods, email: EMAIL });
const t = (key: string, vars?: Record<string, unknown>) =>
  vars ? `${key} ${JSON.stringify(vars)}` : key;

// ---- the clock ----
let now = 1_800_000_000_000;
type Timer = { at: number; every?: number; fn: () => void };
let timers: Timer[] = [];
const later = (fn: () => void, ms: number, every?: number) => {
  const timer = { at: now + ms, every, fn };
  timers.push(timer);
  return timer;
};
const cancel = (timer?: Timer) => {
  timers = timers.filter((other) => other !== timer);
};
const globals = {
  Date: { now: () => now },
  setTimeout: later,
  setInterval: (fn: () => void, ms: number) => later(fn, ms, ms),
  clearTimeout: cancel,
  clearInterval: cancel,
};

// ---- the server and the phone ----
let requests: unknown[][] = [];
let answers: (() => unknown)[] = [];
const server =
  (name: string) =>
  async (_session: unknown, ...args: unknown[]) => {
    requests.push([name, ...args]);
    const answer = answers.shift();
    assert.ok(answer, `unscripted ${name}`);
    return answer();
  };
const no = (err: unknown) => () => {
  throw err;
};
let routes: string[] = [];
let signOuts = 0;
let bindingVersion = 1;
const appMeta = new Map<string, string>();

const auth = {
  EmailAuthError,
  SignInFailedError,
  SessionChangedError,
  accountChangeMayHaveSucceeded: (err: unknown) =>
    err instanceof SignInFailedError && (err.stage === "timeout" || err.stage === "network"),
  captureCurrentSession: async () => ({ jwt: "jwt.owner", accountId: "owner", bindingVersion }),
  signOut: async () => {
    signOuts++;
  },
};
const security = compileUI("../account-security", { "./auth": auth });
const rules = compileUI("../account-rules", { "./digits": digits, "./i18n": { t } });

// The hook lives on the page and the sheet beside it, each with its own state.
let host = uiHooks();
let sheet: ReturnType<typeof uiHooks> | null = null;
let active = host;
const react = Object.fromEntries(
  (["useState", "useRef", "useEffect"] as const).map((name) => [
    name,
    (...args: any[]) => (active.react[name] as any)(...args),
  ]),
);
const ui = {
  react,
  "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
  "react-native": {
    Platform: { OS: "android" },
    Pressable: "Pressable",
    Text: "Text",
    View: "View",
    StyleSheet: { create: (styles: unknown) => styles },
  },
  "../lib/account-rules": rules,
  "../lib/colors": { colors: {} },
  "../lib/direction": {
    ltrIsolate: (value: string) => `<${value}>`,
    textDir: () => ({}),
    useIsRTL: () => true,
  },
  "../lib/digits": digits,
  "../lib/fonts": { fonts: {} },
  "../lib/i18n": { t, getLocale: () => "fa" },
  "../lib/tokens": { gutter: {}, TOUCH_MIN: 44, typography: {} },
  "./FormField": { FormField: "FormField", LTR_INPUT: {} },
};
const codeField = compileUI("../../components/AuthenticatorCodeField", ui);
const { NotConfirmed, useAccountConfirmation } = compileUI(
  "../../components/AccountConfirm",
  {
    ...ui,
    "expo-router": {
      useRouter: () => ({ replace: (path: string) => routes.push(path) }),
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "../lib/account-security": {
      neededConfirmation: security.neededConfirmation,
      confirmAccount: server("confirm"),
      sendConfirmationCode: server("mail"),
    },
    "../lib/auth": auth,
    "../lib/db": {
      getAppMeta: async (key: string) => appMeta.get(key) ?? null,
      setAppMeta: async (key: string, value: string) => void appMeta.set(key, value),
    },
    "./AuthenticatorCodeField": { ...codeField, AuthenticatorCodeField: "AuthenticatorCodeField" },
    "./Button": { Button: "Button" },
    "./OptionSheet": { SHEET_EXIT_MS: 220 },
    "./PageSheet": { SheetKeyboardAvoidingView: "Avoid", SheetScrollView: "Scroll" },
    "./PasswordField": { PasswordField: "PasswordField" },
    "./ProtectedModal": { ProtectedModal: "ProtectedModal" },
    "./SettingsScreen": { ScreenHeader: "ScreenHeader" },
  },
  globals,
);

let page: { confirmed: <T>(change: () => Promise<T>) => Promise<T>; question: any };
function render() {
  active = host;
  host.render(() => {
    page = useAccountConfirmation();
    return jsx("Page", {});
  });
  if (!page.question) {
    sheet?.unmount();
    sheet = null;
    return;
  }
  active = sheet ??= uiHooks();
  const { type, props } = page.question;
  sheet.render(() => type(props));
}
async function settle() {
  await settleUI();
  render();
}
async function pass(ms: number) {
  await settle();
  const end = now + ms;
  for (;;) {
    const due = timers.filter((timer) => timer.at <= end).sort((a, b) => a.at - b.at)[0];
    if (!due) break;
    now = due.at;
    if (due.every) due.at += due.every;
    else cancel(due);
    due.fn();
    await settle();
  }
  now = end;
  await settle();
}

function open() {
  host = uiHooks();
  sheet = null;
  timers = [];
  requests = [];
  answers = [];
  routes = [];
  signOuts = 0;
  render();
}
/** A change that is refused so many times, and what became of it. */
function change(...refusals: unknown[]) {
  const outcome: { tries: number; value?: unknown; error?: unknown } = { tries: 0 };
  void page
    .confirmed(async () => {
      outcome.tries++;
      const refusal = refusals.shift();
      if (refusal) throw refusal;
      return "changed";
    })
    .then(
      (value) => (outcome.value = value),
      (error) => (outcome.error = error),
    );
  return outcome;
}
async function ask(...refusals: unknown[]) {
  const outcome = change(...refusals);
  await pass(220);
  assert.ok(sheet, "the question is open");
  return outcome;
}

const all = (type: string) => nodes(sheet?.tree).filter((node) => node.type === type);
const one = (type: string) => {
  const found = all(type);
  assert.equal(found.length, 1, `one ${type}`);
  return found[0].props;
};
const texts = () => all("Text").map((node) => node.props.children);
const links = () => all("Pressable").map((node) => node.props.accessibilityLabel);
async function press(label: string) {
  const found = nodes(sheet?.tree).find(
    ({ type, props }) =>
      (type === "Button" && props.label === label) ||
      (type === "Pressable" && props.accessibilityLabel === label),
  );
  assert.ok(found && !found.props.disabled, `${label} can be pressed`);
  found.props.onPress();
  await settle();
}
function type(field: string, value: string) {
  one(field).onChangeText(value);
  render();
}
const close = async () => {
  one("ProtectedModal").onRequestClose();
  await settle();
};

const cases: [string, () => Promise<void>][] = [
  [
    "only confirm_required asks",
    async () => {
      const done = change();
      const other = change(new EmailAuthError("identity_in_use", 409));
      await pass(1000);
      assert.equal(sheet, null);
      assert.equal(done.value, "changed");
      assert.equal((other.error as EmailAuthError).reason, "identity_in_use");
      assert.equal(other.tries, 1);
    },
  ],
  [
    "the password: a wrong one is cleared and asked again, then the change runs",
    async () => {
      const outcome = change(refused(["password", "email"]));
      await pass(219);
      assert.equal(sheet, null, "the dialog before it closes first");
      await pass(1);
      assert.equal(one("PasswordField").autoComplete, "current-password");
      assert.ok(texts().includes("security.confirmPassword"));
      await press("security.confirmNow");
      assert.equal(one("PasswordField").error, "auth.email.passwordRequired");
      assert.deepEqual(requests, [], "nothing empty goes out");

      type("PasswordField", "wrong");
      answers = [no(new EmailAuthError("wrong_password", 403))];
      await press("security.confirmNow");
      assert.equal(one("PasswordField").value, "");
      assert.equal(one("PasswordField").error, "auth.error.wrongPassword");
      type("PasswordField", " my tea 77");
      assert.equal(one("PasswordField").error, null);
      answers = [no(new SignInFailedError("network"))];
      await press("security.confirmNow");
      assert.equal(one("PasswordField").value, " my tea 77", "a lost connection keeps it");
      assert.ok(texts().includes("auth.error.networkConnection"));
      answers = [() => undefined];
      await press("security.confirmNow");
      assert.deepEqual(requests, [
        ["confirm", "password", "wrong"],
        ["confirm", "password", " my tea 77"],
        ["confirm", "password", " my tea 77"],
      ]);
      assert.equal(sheet, null);
      assert.equal(outcome.value, "changed");
      assert.equal(outcome.tries, 2);
    },
  ],
  [
    "a mailed code: the only way for a session that came in with the password",
    async () => {
      const outcome = await ask(refused(["email"]));
      assert.deepEqual(links(), [], "no password when the server names none");
      assert.ok(texts().includes(`security.confirmEmail {"email":"<${EMAIL}>"}`));
      assert.deepEqual(requests, [], "nothing is mailed before they say so");
      answers = [() => 60];
      await press("auth.email.sendCode");
      assert.ok(texts().includes(`security.codeSent {"email":"<${EMAIL}>"}`));
      assert.ok(texts().includes('auth.email.code.resendIn {"time":"<1:00>"}'));
      type("FormField", "۱۲۳");
      await press("security.confirmNow");
      assert.equal(one("FormField").error, "auth.email.codeRequired");
      type("FormField", "۱۲۳۴۵۶");
      assert.equal(one("FormField").value, "123456");
      answers = [no(new EmailAuthError("invalid_code", 400))];
      await press("security.confirmNow");
      assert.equal(one("FormField").value, "");
      assert.equal(one("FormField").error, "auth.error.code.invalid");

      await pass(60_000);
      assert.equal(timers.length, 0, "the countdown stops");
      answers = [() => 60];
      await press("auth.email.code.resend");
      assert.ok(texts().includes("auth.email.code.resent"));
      type("FormField", "654321");
      answers = [() => undefined];
      one("FormField").onSubmitEditing();
      await settle();
      assert.deepEqual(requests, [
        ["mail", "fa"],
        ["confirm", "email", "123456"],
        ["mail", "fa"],
        ["confirm", "email", "654321"],
      ]);
      assert.equal(outcome.value, "changed");
    },
  ],
  [
    "the other way: choosing the mail sends the code at once",
    async () => {
      await ask(refused(["password", "email"]));
      type("PasswordField", "half a pass");
      answers = [() => 60];
      await press("security.useEmail");
      assert.deepEqual(requests, [["mail", "fa"]]);
      assert.equal(one("FormField").value, "");
      await press("security.usePassword");
      assert.equal(one("PasswordField").value, "");
      await press("security.useEmail");
      assert.deepEqual(requests, [["mail", "fa"]], "one mail is enough");
    },
  ],
  [
    "closing it makes no change, and a code that was mailed still counts",
    async () => {
      const first = await ask(refused(["password", "email"]));
      answers = [() => 60];
      await press("security.useEmail");
      await close();
      assert.equal(sheet, null);
      assert.ok(first.error instanceof NotConfirmed);
      assert.equal(first.tries, 1);

      now += 14 * 60_000;
      const second = await ask(refused(["password", "email"]));
      type("FormField", "123456");
      answers = [() => undefined];
      await press("security.confirmNow");
      assert.equal(second.value, "changed");
      assert.deepEqual(requests, [
        ["mail", "fa"],
        ["confirm", "email", "123456"],
      ]);

      // It was used up. And one that is too old is no use either.
      await ask(refused(["password", "email"]));
      one("PasswordField");
      answers = [() => 60];
      await press("security.useEmail");
      await close();
      now += 15 * 60_000;
      await ask(refused(["password", "email"]));
      one("PasswordField");
      await close();
    },
  ],
  [
    "a mail whose answer was lost: the code may be there, and the next try says when",
    async () => {
      await ask(refused(["email"]));
      answers = [no(new SignInFailedError("timeout"))];
      await press("auth.email.sendCode");
      one("FormField");
      assert.ok(texts().includes("security.unsureMail"));
      answers = [
        no(new EmailAuthError("too_many_requests", 429, { limit: "minute", retryAfterS: 42 })),
      ];
      await press("auth.email.code.resend");
      one("FormField");
      assert.ok(texts().includes('auth.email.code.resendIn {"time":"<0:42>"}'));
      await close();

      // A newly opened page can use the mail already sent before it was opened.
      open();
      await ask(refused(["email"]));
      one("FormField");
      assert.ok(texts().includes('auth.email.code.resendIn {"time":"<0:42>"}'));
      assert.deepEqual(requests, []);
      await close();
    },
  ],
  [
    "the authenticator app: its code or a recovery code",
    async () => {
      const outcome = await ask(refused(["authenticator"]));
      assert.deepEqual(links(), []);
      const field = () => one("AuthenticatorCodeField");
      field().onSubmit();
      render();
      assert.equal(field().error, "security.firstCode");
      field().onChange({ value: "000000", recovery: false });
      render();
      answers = [no(new EmailAuthError("mfa_invalid_code", 403))];
      field().onSubmit();
      await settle();
      assert.deepEqual(field().code, { value: "", recovery: false });
      assert.equal(field().error, "security.wrongCode");
      field().onChange({ value: " A0X0-7M20", recovery: true });
      render();
      answers = [() => undefined];
      field().onSubmit();
      await settle();
      assert.deepEqual(requests, [
        ["confirm", "authenticator", "000000"],
        ["confirm", "authenticator", "A0X0-7M20"],
      ]);
      assert.equal(outcome.value, "changed");
    },
  ],
  [
    "a second refusal asks again, with what the server names then",
    async () => {
      const outcome = await ask(refused(["password"]), refused(["authenticator"]));
      type("PasswordField", "right");
      // Two-step verification was turned on from another device meanwhile.
      answers = [no(new EmailAuthError("mfa_required", 403))];
      await press("security.confirmNow");
      assert.equal(sheet, null);
      assert.equal(outcome.tries, 2);
      await pass(220);
      one("AuthenticatorCodeField").onChange({ value: "123456", recovery: false });
      render();
      answers = [() => undefined];
      await press("security.confirmNow");
      assert.equal(outcome.value, "changed");
      assert.equal(outcome.tries, 3);
    },
  ],
  [
    "another account signed in meanwhile: the original change is not retried",
    async () => {
      const outcome = await ask(refused(["password"]));
      type("PasswordField", "right");
      answers = [no(new SessionChangedError())];
      await press("security.confirmNow");
      assert.equal(sheet, null);
      assert.ok(outcome.error instanceof NotConfirmed);
      assert.equal(outcome.tries, 1);
    },
  ],
  [
    "a successful confirmation from an ended session cannot retry the change",
    async () => {
      const outcome = await ask(refused(["password"]));
      type("PasswordField", "right");
      answers = [() => { bindingVersion++; }];
      await press("security.confirmNow");
      assert.ok(outcome.error instanceof SessionChangedError);
      assert.equal(outcome.tries, 1);
    },
  ],
  [
    "without any way to confirm, signing out is offered, and the page isn't told",
    async () => {
      const outcome = await ask(refused([]));
      assert.ok(texts().includes("security.signInAgain"));
      assert.deepEqual(links(), []);
      await press("menu.account.signOut");
      assert.equal(signOuts, 1);
      assert.deepEqual(routes, ["/sign-in"]);
      assert.equal(sheet, null);
      assert.equal(outcome.error, undefined, "going back now would close /sign-in");
    },
  ],
  [
    "it can't be closed while a request runs",
    async () => {
      const outcome = await ask(refused(["password", "email"]));
      type("PasswordField", "right");
      const answer = deferred<void>();
      answers = [() => answer.promise];
      await press("security.confirmNow");
      assert.equal(one("ProtectedModal").sheet, "locked");
      assert.equal(one("ScreenHeader").backDisabled, true);
      await close();
      one("PasswordField").onSubmitEditing();
      assert.ok(all("Pressable").every((node) => node.props.disabled));
      assert.equal(requests.length, 1);
      assert.equal(outcome.error, undefined);
      answer.resolve();
      await settle();
      assert.equal(outcome.value, "changed");
    },
  ],
  [
    "two changes that wait together get one answer",
    async () => {
      const first = change(refused(["password"]));
      const second = change(refused(["password"]));
      await pass(220);
      type("PasswordField", "right");
      answers = [() => undefined];
      await press("security.confirmNow");
      await pass(220);
      assert.deepEqual([first.value, second.value], ["changed", "changed"]);
      assert.equal(requests.length, 1);
      assert.equal(sheet, null);
    },
  ],
  [
    "leaving the page answers for it, before and after the question opened",
    async () => {
      const early = change(refused(["password"]));
      await pass(100);
      host.unmount();
      now += 120;
      timers.forEach((timer) => timer.fn());
      await settleUI();
      assert.ok(early.error instanceof NotConfirmed);
      open();
      const late = await ask(refused(["password"]));
      host.unmount();
      await settleUI();
      assert.ok(late.error instanceof NotConfirmed);
      assert.equal(late.tries, 1);
    },
  ],
];

async function main() {
  for (const [name, run] of cases) {
    appMeta.clear();
    open();
    try {
      await run();
      assert.equal(answers.length, 0, "every answer was asked for");
    } catch (error) {
      console.error(`FAIL ${name}`);
      throw error;
    }
  }
  console.log(`Account confirmation: ${cases.length} cases passed`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
