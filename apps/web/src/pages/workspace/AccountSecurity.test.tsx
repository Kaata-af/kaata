import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ToastProvider } from "../../components/Toast";
import { I18nProvider } from "../../lib/i18n";
import { WebApiError, type WebSession } from "../../lib/web-auth";
import type { WebSecurity, WebSignInProvider } from "../../lib/web-security";
import { PasswordCard, SignInMethods, TwoStepCard } from "./AccountSecurity";
import { waitTime } from "./second-step-copy";
import { NotConfirmed, securityCopy, securityError } from "./security-copy";

const session: WebSession = {
  account_id: "aaaaaaaa-0000-4000-8000-000000000001",
  install_id: "browser",
  session_jwt: "",
  default_vault_id: null,
  user: { has_password: false },
};
const c = securityCopy.en;
const languages = ["en", "fa", "ps"] as const;

const account = (methods: WebSignInProvider[], rest: Partial<WebSecurity> = {}): WebSecurity => ({
  methods: methods.map((provider) => ({ provider, email: `${provider}@example.com` })),
  current: methods[0],
  twoStep: false,
  recoveryCodesLeft: 0,
  ...rest,
});
function card(
  Card: (props: Parameters<typeof SignInMethods>[0]) => ReactNode,
  security: WebSecurity,
  online = true,
) {
  const html = renderToStaticMarkup(
    <I18nProvider>
      <ToastProvider>
        <Card
          security={security}
          session={session}
          online={online}
          confirmed={(change) => change()}
          onChanged={() => {}}
          reload={() => {}}
        />
      </ToastProvider>
    </I18nProvider>,
  );
  const buttons = [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)];
  return {
    html,
    buttons: buttons.map(([, , label]) => label),
    disabled: buttons.filter(([, attributes]) => attributes.includes(' disabled=""')).length,
  };
}

test("only a way in that is not the last one and not in use here can be taken away", () => {
  const buttons = (security: WebSecurity) => card(SignInMethods, security).buttons;
  assert.deepEqual(buttons(account(["google"])), [c.connect]);
  assert.deepEqual(buttons(account(["google", "apple"])), [c.disconnect]);
  assert.deepEqual(buttons(account(["email"])), [c.connect, c.connect]);
  assert.deepEqual(buttons(account(["email", "google"])), [c.disconnect, c.connect]);
  // A session from before the server kept how it began.
  const unknown = account(["google", "apple"], { current: undefined });
  assert.deepEqual(buttons(unknown), [c.disconnect, c.disconnect]);

  const inUse = (security: WebSecurity) => card(SignInMethods, security).html.includes(c.inUseHere);
  assert.equal(inUse(account(["google", "apple"])), true);
  assert.equal(inUse(account(["google"])), false);
  assert.equal(inUse(unknown), false);
});

test("the password can be set, changed, and removed from a session that began another way", () => {
  const buttons = (security: WebSecurity) => card(PasswordCard, security).buttons;
  assert.deepEqual(buttons(account(["google"])), [c.setPassword]);
  assert.deepEqual(buttons(account(["email"])), [c.changePassword]);
  assert.deepEqual(buttons(account(["email", "google"])), [c.changePassword]);
  assert.deepEqual(buttons(account(["google", "email"])), [c.removePassword, c.changePassword]);

  const says = (security: WebSecurity) => card(PasswordCard, security).html;
  assert.ok(says(account(["email", "google"])).includes(c.removeHow));
  assert.ok(!says(account(["email"])).includes(c.removeHow));
  assert.match(says(account(["email"])), /<bdi[^>]*>email@example\.com<\/bdi> and your/);
  assert.match(says(account(["email"], { username: "omid" })), /<\/bdi> or your username/);
});

test("two-step verification says how many recovery codes are left", () => {
  const twoStep = (recoveryCodesLeft: number) =>
    card(TwoStepCard, account(["google"], { twoStep: true, recoveryCodesLeft }));
  assert.deepEqual(card(TwoStepCard, account(["google"])).buttons, [c.turnOn]);
  assert.deepEqual(twoStep(10).buttons, [c.newCodes, c.turnOff]);
  assert.ok(twoStep(10).html.includes("10 recovery codes left"));
  assert.ok(twoStep(1).html.includes(c.oneCodeLeft));
  assert.ok(twoStep(0).html.includes(c.noCodesLeft));
  // The phone app that people have can't ask for the code yet.
  assert.ok(twoStep(10).html.includes(c.twoStepOnPhone));
  assert.ok(!card(TwoStepCard, account(["google"])).html.includes(c.twoStepOnPhone));
});

test("without a connection nothing can be changed", () => {
  const security = account(["google", "apple", "email"], { twoStep: true, recoveryCodesLeft: 3 });
  for (const Card of [SignInMethods, PasswordCard, TwoStepCard]) {
    const { buttons, disabled } = card(Card, security, false);
    assert.ok(buttons.length > 0);
    assert.equal(disabled, buttons.length);
  }
});

test("every text fills the same places in all three languages", () => {
  const places = (text: string | string[]) =>
    [text].flat().map((each) => (each.match(/\{\w+\}/g) ?? []).sort());
  for (const lang of languages)
    for (const [key, english] of Object.entries(securityCopy.en)) {
      const text = securityCopy[lang][key as keyof typeof c];
      assert.ok([text].flat().every(Boolean), `${lang} ${key}`);
      assert.deepEqual(places(text), places(english), `${lang} ${key}`);
    }
});

test("a wait reads naturally", () => {
  const waits = [1, 45, 99, 100, 290, 5_399, 5_400, 86_400];
  assert.deepEqual(
    waits.map((seconds) => waitTime(seconds, "en")),
    [
      "1 second",
      "45 seconds",
      "99 seconds",
      "2 minutes",
      "5 minutes",
      "90 minutes",
      "2 hours",
      "24 hours",
    ],
  );
  assert.equal(waitTime(0, "en"), "1 second");
  assert.equal(waitTime(290, "fa"), "۵ دقیقه");
  assert.equal(waitTime(1, "ps"), "۱ ثانیې");
});

test("every refusal says what happened and what to do", () => {
  const refusal = (code: string, status = 400, reason?: string) =>
    new WebApiError("English words of the server", status, code, 290, reason);
  for (const lang of languages) {
    const texts = securityCopy[lang];
    const say = (cause: unknown) => securityError(cause, lang, "Google");
    const known = [
      refusal("identity_in_use", 409),
      refusal("provider_connected", 409),
      refusal("session_method", 409),
      refusal("email_in_use", 409),
      refusal("invalid_token"),
      refusal("provider_session_required", 403),
      refusal("wrong_password", 403),
      refusal("weak_password", 400, "common"),
      refusal("invalid_code"),
      refusal("invalid_code_format"),
      refusal("mfa_invalid_code", 403),
      refusal("invalid_email", 400, "format"),
      refusal("email_unavailable", 503),
      refusal("unavailable", 503),
      refusal("too_many_requests", 429),
      refusal("too_many_attempts", 429),
      refusal("rate_limited", 429),
    ];
    for (const cause of known) {
      const text = say(cause);
      assert.ok(text && text !== texts.didNotWork, `${lang} ${cause.code}`);
      assert.doesNotMatch(text, /[{}]|English words/, `${lang} ${cause.code}`);
    }
    // The page shows something that is no longer so.
    for (const code of ["password_exists", "mfa_on", "mfa_off"])
      assert.equal(say(refusal(code, 409)), texts.outdated);
    // It may have gone through.
    assert.equal(say(refusal("anything_new", 500)), texts.unsure);
    assert.equal(say(refusal("network", 0)), texts.unsure);
    assert.equal(say(refusal("anything_new", 400)), texts.didNotWork);
    assert.equal(say(new TypeError("Failed to fetch")), texts.didNotWork);
    // Its owner only closed the question.
    assert.equal(say(new NotConfirmed()), "");
  }
});
