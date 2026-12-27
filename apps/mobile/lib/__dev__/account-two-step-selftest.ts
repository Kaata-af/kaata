// Turning on two-step verification, and the recovery codes: the actual page
// (app/account-two-step.tsx) with a scripted server.
import assert from "node:assert/strict";
import * as digits from "../digits";
import { compileUI, deferred, flattenStyle, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

class SignInFailedError extends Error {
  constructor(
    readonly stage: string,
    readonly detail = "",
  ) {
    super(stage);
  }
  get code() {
    return `${this.stage} ${this.detail}`.trim();
  }
}
class EmailAuthError extends SignInFailedError {
  name = "EmailAuthError";
  constructor(
    readonly reason: string,
    readonly extra: Record<string, unknown> = {},
    status = 403,
  ) {
    super("server", String(status));
  }
}
class SessionChangedError extends Error {}
class NotConfirmed extends Error {}

const SECRET = "ABCDEFGHIJKLMNOP234567ABCDEFGHIJ";
const LINK = `otpauth://totp/Kaata:a%40gmail.com?issuer=Kaata&secret=${SECRET}`;
const CODES = ["A0X0-7M20", "B1Y1-8N31"];
const NEW_CODES = ["C2Z2-9P42", "D3W3-0Q53"];
const PENDING = "two_step_pending";
const MINUTE = 60_000;
const t = (key: string) => key;

const network = new SignInFailedError("network");

// ---- the phone and the server ----
let now = 1_800_000_000_000;
let sessions: object[] = [];
let requests: unknown[][] = [];
let answers: (() => unknown)[] = [];
let meta = new Map<string, string>();
let toasts: unknown[][] = [];
let backs = 0;
let opened: string[] = [];
let copied: unknown[][] = [];
let shared: string[] = [];
let logged: unknown[][] = [];
let backHandlers: (() => boolean)[] = [];
let params: { codes?: string } = {};
const { newCodesRoute, takeNewCodes } = compileUI(
  "../account-security",
  { "./auth": {} },
  { Date: { now: () => now } },
) as typeof import("../account-security");
// The route that Security opens after its question.
const askNewCodes = () => {
  params = { codes: new URLSearchParams(newCodesRoute().split("?")[1]).get("codes")! };
};
let replaced: string[] = [];
let noApp = false;
let focused = true;
// They close "Confirm it's you" before the change is made.
let closesQuestion = false;
let asking = false;

const server =
  (name: string) =>
  async (from: unknown, ...args: unknown[]) => {
    assert.equal(from, sessions[0], "the session the page was opened with");
    assert.ok(asking, `${name} can be asked to confirm`);
    requests.push([name, ...args]);
    const answer = answers.shift();
    assert.ok(answer, `unscripted ${name}`);
    return answer();
  };
const no = (err: unknown) => () => {
  throw err;
};

let hooks = uiHooks();
let effects: (() => void)[] = [];
const react = Object.fromEntries(
  (["useState", "useRef", "useCallback"] as const).map((name) => [
    name,
    (...args: any[]) => (hooks.react[name] as any)(...args),
  ]),
);
const mocks = {
  react: {
    ...react,
    // As StrictMode does it: every effect runs, is cleaned up, and runs again.
    // That also happens when a covered screen comes back (`effects`).
    useEffect: (effect: () => void | (() => void), deps?: unknown[]) =>
      hooks.react.useEffect(() => {
        const twice = () => {
          const cleanup = effect();
          if (cleanup) cleanup();
          return effect();
        };
        effects.push(twice);
        return twice();
      }, deps),
  },
  "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
  "expo-clipboard": {
    setStringAsync: async (...args: unknown[]) => {
      copied.push(args);
    },
  },
  "expo-router": {
    Stack: { Screen: "StackScreen" },
    useFocusEffect: (effect: () => void) => hooks.react.useEffect(effect, [effect]),
    useLocalSearchParams: () => params,
    useNavigation: () => ({ isFocused: () => focused }),
    useRouter: () => router,
  },
  "react-native": {
    BackHandler: {
      addEventListener: (_event: string, handler: () => boolean) => {
        backHandlers.push(handler);
        return {
          remove: () => {
            backHandlers = backHandlers.filter((other) => other !== handler);
          },
        };
      },
    },
    KeyboardAvoidingView: "KeyboardAvoidingView",
    Linking: {
      openURL: async (url: string) => {
        if (noApp) throw new Error(`Could not open URL '${url}': No Activity found`);
        opened.push(url);
      },
    },
    Platform: { OS: "android" },
    Pressable: "Pressable",
    ScrollView: "ScrollView",
    Share: {
      share: async ({ message }: { message: string }) => {
        shared.push(message);
      },
    },
    StyleSheet: { create: (styles: unknown) => styles },
    Text: "Text",
    View: "View",
  },
  "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
  "../components/AccountConfirm": {
    NotConfirmed,
    useAccountConfirmation: () => ({
      confirmed: async (change: () => Promise<unknown>) => {
        if (closesQuestion) throw new NotConfirmed();
        asking = true;
        try {
          return await change();
        } finally {
          asking = false;
        }
      },
      question: jsx("Question", {}),
    }),
  },
  "../components/Button": { Button: "Button" },
  "../components/LoadingIndicator": { LoadingIndicator: "LoadingIndicator" },
  "../components/SettingsScreen": { ScreenHeader: "ScreenHeader" },
  "../components/Toast": { useToast: () => toast },
  "../lib/account-rules": compileUI("../account-rules", {
    "./digits": digits,
    "./i18n": {
      t: (key: string, vars?: { time: string }) => (vars ? `${key} ${vars.time}` : key),
    },
  }),
  "../lib/account-security": {
    setUpTwoStep: server("setup"),
    turnOnTwoStep: server("enable"),
    newRecoveryCodes: server("codes"),
    takeNewCodes,
  },
  "../lib/auth": {
    EmailAuthError,
    SessionChangedError,
    SignInFailedError,
    accountChangeMayHaveSucceeded: (err: unknown) =>
      err instanceof SignInFailedError && !(err instanceof EmailAuthError) &&
      (err.stage === "timeout" || err.stage === "network" || err.detail.startsWith("5")),
    captureCurrentSession: async () => {
      sessions.push({ jwt: "jwt.owner", accountId: "owner", bindingVersion: 1 });
      return sessions.at(-1);
    },
  },
  "../lib/colors": { colors: {} },
  "../lib/db": {
    getAppMeta: async (key: string) => meta.get(key) ?? null,
    setAppMeta: async (key: string, value: string) => {
      meta.set(key, value);
    },
  },
  "../lib/direction": { rowDir: () => ({}), textDir: () => ({}), useIsRTL: () => true },
  "../lib/fonts": { fonts: {}, monoLineHeight: (_size: number, tight: number) => tight },
  "../lib/i18n": { t, getLocale: () => "ps" },
  "../lib/tokens": { gutter: {}, radius: {}, space: {}, typography: {}, TOUCH_MIN: 44 },
  "../lib/use-onboarding-keyboard-scroll": {
    useOnboardingKeyboardScroll: () => ({ scrollProps: {}, focusInput() {}, blurInput() {} }),
  },
};
const router = {
  back: () => {
    backs++;
  },
  replace: (route: string) => replaced.push(route),
};
const toast = { push: (...args: unknown[]) => toasts.push(args) };
const codeField = compileUI("../../components/AuthenticatorCodeField", {
  ...mocks,
  "../lib/digits": digits,
  "./FormField": { FormField: "FormField", LTR_INPUT: {} },
});
const Page = compileUI(
  "../../app/account-two-step",
  {
    ...mocks,
    "../components/AuthenticatorCodeField": {
      ...codeField,
      AuthenticatorCodeField: "AuthenticatorCodeField",
    },
  },
  { Date: { now: () => now } },
).default;

async function settle() {
  await settleUI();
  hooks.render();
}
/** Opens the page, with whatever app_meta has kept. */
async function open(...script: (() => unknown)[]) {
  hooks = uiHooks();
  sessions = [];
  effects = [];
  answers = script;
  backHandlers = [];
  hooks.render(Page);
  await settle();
}
const all = (type: string) => nodes(hooks.tree).filter((node) => node.type === type);
const texts = () => all("Text").map((node) => node.props.children);
const labels = () => all("Button").map((node) => node.props.label);
const field = () => {
  assert.equal(all("AuthenticatorCodeField").length, 1, "the code is asked for");
  return all("AuthenticatorCodeField")[0].props;
};
const header = () => all("ScreenHeader")[0].props;
const swipeBack = () => all("StackScreen")[0].props.options.gestureEnabled;
/** Android's Back button. True when the page kept it. */
const pressBack = () => backHandlers.at(-1)?.() ?? false;
async function press(label: string, nth = 0) {
  const button = all("Button").filter((node) => node.props.label === label)[nth]?.props;
  assert.ok(button && !button.disabled, `${label} can be pressed`);
  button.onPress();
  await settle();
}
async function turnOn(...script: (() => unknown)[]) {
  answers = script;
  if (field().code.value.length !== 6) {
    field().onChange({ value: "123456", recovery: false });
    hooks.render();
  }
  await press("security.turnOn");
}
const setUp = () => ({ secret: SECRET, link: LINK });
const count = (name: string) => requests.filter((request) => request[0] === name).length;

const cases: [string, () => Promise<void>][] = [
  [
    "opening makes one key, also when React runs every effect twice",
    async () => {
      const answer = deferred<unknown>();
      await open(() => answer.promise);
      assert.equal(all("LoadingIndicator").length, 1);
      assert.equal(header().backDisabled, false);
      assert.equal(pressBack(), false, "nothing is lost by leaving now");
      answer.resolve(setUp());
      await settle();
      assert.deepEqual(requests, [["setup"]]);
      assert.deepEqual(
        texts().filter((text) => /^\d\. /.test(text)),
        ["1. security.installApp", "2. security.openApp", "3. security.firstCode"],
      );
      const key = all("Text").find((node) => node.props.selectable)!.props;
      assert.equal(key.children, "ABCD EFGH IJKL MNOP 2345 67AB CDEF GHIJ");
      assert.equal(flattenStyle(key.style).writingDirection, "ltr");
      assert.equal(field().appOnly, true);
      assert.ok(!field().focus, "they go to the other app first");
      assert.equal(all("Question").length, 1);
      assert.ok(!meta.get(PENDING), "nobody took the key yet");
    },
  ],
  [
    "the key goes to the authenticator app, and only that is remembered",
    async () => {
      await open(setUp);
      const at = now;
      now += MINUTE;
      await press("security.openAppLink");
      assert.deepEqual(opened, [LINK]);
      assert.deepEqual(JSON.parse(meta.get(PENDING)!), { account_id: "owner", at });

      meta.clear();
      noApp = true;
      await press("security.openAppLink");
      assert.ok(texts().includes("security.noAuthenticatorApp"));
      assert.equal(meta.size, 0);
      await press("security.copy");
      assert.deepEqual(copied, [
        [SECRET, { android: { isSensitive: true }, ios: { localOnly: true } }],
      ]);
      assert.deepEqual(toasts, [["security.copied", "success"]]);
      assert.deepEqual(JSON.parse(meta.get(PENDING)!), { account_id: "owner", at });
    },
  ],
  [
    "after Android closed Kaata it opens at the code, and can start again",
    async () => {
      const pending = JSON.stringify({ account_id: "owner", at: now - 54 * MINUTE });
      meta.set(PENDING, pending);
      await open();
      assert.deepEqual(requests, []);
      assert.ok(texts().includes("security.keyInApp"));
      assert.deepEqual(labels(), ["security.turnOn", "security.startSetupAgain"]);

      // What is in their app still counts until there is a new key.
      closesQuestion = true;
      await press("security.startSetupAgain");
      closesQuestion = false;
      answers = [no(new EmailAuthError("rate_limited"))];
      await press("security.startSetupAgain");
      assert.ok(texts().includes("auth.error.rateLimited"));
      assert.equal(meta.get(PENDING), pending);
      assert.equal(backs, 0);

      answers = [setUp];
      await press("security.startSetupAgain");
      assert.ok(texts().includes("1. security.installApp"));
      assert.equal(meta.get(PENDING), "");

      meta.set(PENDING, pending);
      await open();
      await turnOn(() => CODES);
      assert.deepEqual(requests.at(-1), ["enable", "123456", "ps"]);
      assert.ok(texts().includes(CODES[0]));
      assert.equal(meta.get(PENDING), "");

      // The server may have made a new key without this phone hearing of it.
      meta.set(PENDING, pending);
      await open();
      answers = [no(network)];
      await press("security.startSetupAgain");
      assert.ok(texts().includes("auth.error.networkConnection"));
      assert.equal(meta.get(PENDING), "");
    },
  ],
  [
    "an old key, another account's, or something unreadable is no key",
    async () => {
      for (const pending of [
        JSON.stringify({ account_id: "owner", at: now - 55 * MINUTE }),
        JSON.stringify({ account_id: "owner", at: now + 55 * MINUTE }),
        JSON.stringify({ account_id: "owner" }),
        JSON.stringify({ account_id: "other", at: now }),
        "null",
        "{",
      ]) {
        requests = [];
        meta.set(PENDING, pending);
        await open(setUp);
        assert.deepEqual(requests, [["setup"]], pending);
      }
    },
  ],
  [
    "the first code: a wrong one is cleared, a right one shows the recovery codes",
    async () => {
      await open(setUp);
      await press("security.turnOn");
      assert.equal(field().error, "security.firstCode");
      await turnOn(no(new EmailAuthError("mfa_invalid_code")));
      assert.equal(field().error, "security.wrongCode");
      assert.equal(field().code.value, "");
      await turnOn(no(new SignInFailedError("server", "404")));
      assert.ok(texts().includes("account.signin.error (server 404)"), "an answer, not a loss");
      const answer = deferred<unknown>();
      await turnOn(() => answer.promise);
      assert.equal(header().backDisabled, true);
      assert.equal(swipeBack(), false);
      assert.equal(pressBack(), true, "the recovery codes are on their way");
      assert.deepEqual(toasts, []);
      field().onSubmit();
      answer.resolve(CODES);
      await settle();
      assert.equal(count("enable"), 3, "one at a time");

      assert.equal(header().title, "security.saveCodes");
      assert.equal(header().onBack, null);
      assert.equal(swipeBack(), false);
      assert.equal(pressBack(), true);
      assert.deepEqual(toasts, [["security.codesHeld", "info"]]);
      assert.equal(backs, 0);
      await press("security.copy");
      assert.deepEqual(copied, [
        [CODES.join("\n"), { android: { isSensitive: true }, ios: { localOnly: true } }],
      ]);
      await press("invite.share");
      assert.deepEqual(shared, [
        "security.codesFile\n\nsecurity.codesFileHelp\n\nA0X0-7M20\nB1Y1-8N31",
      ]);
      toasts = [];
      await press("security.done");
      assert.deepEqual(toasts, [["security.turnedOn", "success"]]);
      assert.equal(backs, 1);
    },
  ],
  [
    "turned on, but the answer was lost: the next try makes new recovery codes",
    async () => {
      for (const lost of [
        network,
        new SignInFailedError("timeout"),
        new SignInFailedError("server", "502"),
      ]) {
        await open(setUp);
        requests = [];
        await turnOn(no(lost));
        assert.ok(texts().includes("security.unsureEnable"));
        assert.equal(field().code.value, "123456");
        await turnOn(no(new EmailAuthError("mfa_on")), () => NEW_CODES);
        assert.deepEqual(
          requests.map(([name]) => name),
          ["enable", "enable", "codes"],
        );
        assert.ok(texts().includes(NEW_CODES[0]));
        assert.equal(meta.get(PENDING), "");
      }
      assert.equal(backs, 0);
      await press("security.done");
      assert.deepEqual(toasts, [["security.turnedOn", "success"]]);
    },
  ],
  [
    "those new codes can fail too, and the page keeps saying that they are missing",
    async () => {
      await open(setUp);
      await turnOn(no(network));
      await turnOn(
        no(new EmailAuthError("mfa_on")),
        no(new EmailAuthError("rate_limited", { retryAfterS: 30 })),
      );
      const [text] = texts();
      assert.match(text, /^security\.unsureCodes\n\nauth\.error\.rateLimited\.wait/);
      assert.deepEqual(labels(), ["security.makeCodes"]);
      closesQuestion = true;
      await press("security.makeCodes");
      closesQuestion = false;
      assert.deepEqual(texts(), [text]);
      assert.equal(backs, 0);
      answers = [() => NEW_CODES];
      await press("security.makeCodes");
      assert.ok(texts().includes(NEW_CODES[0]));
    },
  ],
  [
    "already on from somewhere else: nothing to do here",
    async () => {
      await open(no(new EmailAuthError("mfa_on")));
      assert.equal(backs, 1);
      await open(setUp);
      await turnOn(no(new EmailAuthError("mfa_on")));
      assert.equal(backs, 2);
      assert.deepEqual(toasts, [
        ["security.outdated", "info"],
        ["security.outdated", "info"],
      ]);
      assert.equal(count("codes"), 0, "codes somebody saved elsewhere stay good");
    },
  ],
  [
    "a setup that ran out starts again",
    async () => {
      meta.set(PENDING, JSON.stringify({ account_id: "owner", at: now }));
      await open();
      await turnOn(no(new EmailAuthError("mfa_off")));
      assert.deepEqual(texts(), ["security.setupOver"]);
      assert.equal(meta.get(PENDING), "");
      assert.equal(pressBack(), false);
      answers = [setUp];
      await press("security.startSetupAgain");
      assert.equal(field().code.value, "");
    },
  ],
  [
    "a setup that doesn't work says why, and can be tried again",
    async () => {
      await open(no(network));
      assert.deepEqual(texts(), ["auth.error.networkConnection"]);
      assert.equal(header().backDisabled, false);
      answers = [no(new EmailAuthError("confirm_unavailable"))];
      await press("common.retry");
      assert.deepEqual(texts(), ["security.signInAgain"]);
      answers = [setUp];
      await press("common.retry");
      field();
      assert.equal(count("setup"), 3);
    },
  ],
  [
    "new recovery codes: one request, and a lost answer is not left unsaid",
    async () => {
      askNewCodes();
      // A key that waits for its code has nothing to do with it.
      meta.set(PENDING, JSON.stringify({ account_id: "owner", at: now }));
      const answer = deferred<unknown>();
      await open(() => answer.promise);
      assert.equal(header().title, "security.newCodes");
      assert.equal(pressBack(), true);
      answer.reject(network);
      await settle();
      assert.deepEqual(texts(), ["security.unsureCodes"]);
      assert.deepEqual(labels(), ["security.makeCodes"]);
      assert.equal(pressBack(), false, "they may leave it at that");
      assert.equal(header().backDisabled, false);
      assert.equal(swipeBack(), true);
      answers = [() => NEW_CODES];
      await press("security.makeCodes");
      assert.deepEqual(requests, [["codes"], ["codes"]]);
      effects.forEach((effect) => effect());
      await settle();
      assert.equal(requests.length, 2, "the codes on the screen stay the right ones");
      assert.ok(texts().includes(NEW_CODES[1]));
      assert.equal(pressBack(), true);
      toasts = [];
      await press("security.done");
      assert.deepEqual(toasts, [], "it was on already");
      assert.equal(backs, 1);

      askNewCodes();
      await open(no(new EmailAuthError("mfa_off")));
      assert.deepEqual(toasts, [["security.outdated", "info"]]);
      assert.equal(backs, 2);
    },
  ],
  [
    "a link can't replace the recovery codes",
    async () => {
      askNewCodes();
      assert.ok(takeNewCodes());
      await open();
      askNewCodes();
      now += 60_001;
      await open();
      assert.deepEqual(requests, []);
      assert.deepEqual(replaced, ["/account-security", "/account-security"]);
    },
  ],
  [
    "closing the question or losing the session goes back without a word",
    async () => {
      closesQuestion = true;
      await open();
      assert.equal(backs, 1);
      closesQuestion = false;
      await open(no(new SessionChangedError()));
      assert.equal(backs, 2);
      await open(setUp);
      await turnOn(no(new SessionChangedError()));
      assert.equal(backs, 3);
      assert.deepEqual(toasts, []);
    },
  ],
  [
    "an explicit refusal does not imply that recovery codes changed",
    async () => {
      askNewCodes();
      await open(no(new EmailAuthError("unavailable", {}, 503)));
      assert.deepEqual(texts(), ["security.unavailable"]);
    },
  ],
  [
    "cancelling the question from under another route leaves the other route open",
    async () => {
      focused = false;
      closesQuestion = true;
      await open();
      assert.equal(backs, 0);
      focused = true;
      closesQuestion = false;
      answers = [setUp];
      await press("common.retry");
      assert.deepEqual(requests, [["setup"]]);
      assert.equal(field().code.value, "");
    },
  ],
  [
    "an answer that comes after they left moves nothing",
    async () => {
      for (const late of [
        new SessionChangedError(),
        new NotConfirmed(),
        new EmailAuthError("mfa_on"),
      ]) {
        const answer = deferred<unknown>();
        await open(() => answer.promise);
        hooks.unmount();
        answer.reject(late);
        await settleUI();
      }
      assert.equal(backs, 0);
      assert.deepEqual(toasts, []);
    },
  ],
];

async function main() {
  for (const name of ["log", "info", "warn", "error"] as const) {
    const real = console[name];
    console[name] = (...args: unknown[]) => {
      logged.push(args);
      real(...args);
    };
  }
  for (const [name, run] of cases) {
    requests = [];
    meta = new Map();
    toasts = [];
    opened = [];
    copied = [];
    shared = [];
    logged = [];
    params = {};
    replaced = [];
    backs = 0;
    noApp = closesQuestion = false;
    try {
      await run();
      assert.equal(answers.length, 0, "every answer was asked for");
      assert.deepEqual(logged, []);
      const kept = JSON.stringify([...meta, ...toasts]);
      for (const secret of [SECRET, ...CODES, ...NEW_CODES, "123456"]) {
        assert.ok(!kept.includes(secret), "no secret in app_meta or a toast");
      }
    } catch (error) {
      console.error(`FAIL ${name}`);
      throw error;
    }
  }
  console.log(`Two-step verification: ${cases.length} cases passed`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
