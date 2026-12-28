import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../../lib/i18n";
import { clearWebEmailAuthPending, EmailAuth } from "./EmailAuth";
import { emailAuthCopy, passwordMessage } from "./email-auth-copy";

const pendingKey = "kaata_web_email_pending_v1";

function withPending(purpose: "signup" | "reset", check: (storage: Map<string, string>) => void) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const sentAt = Date.now() - 1_000;
  const storage = new Map([
    [
      pendingKey,
      JSON.stringify({ purpose, email: "person@example.com", sentAt, resendAt: sentAt }),
    ],
  ]);
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      removeItem: (key: string) => storage.delete(key),
    },
  });
  try {
    check(storage);
  } finally {
    if (previous) Object.defineProperty(globalThis, "sessionStorage", previous);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  }
}

function renderEmailAuth(providerPending = false, signup = false) {
  return renderToStaticMarkup(
    <MemoryRouter initialEntries={[{ pathname: "/app/sign-in/email", state: { signup } }]}>
      <I18nProvider>
        <EmailAuth
          onSignedIn={() => {}}
          onSecondStep={() => {}}
          onBusyChange={() => {}}
          isSignInBusy={() => providerPending}
          providerPending={providerPending}
          recoveryProviders={<div data-testid="provider-options">Provider options</div>}
        />
      </I18nProvider>
    </MemoryRouter>,
  );
}

test("the create account shortcut respects an email verification already in progress", () => {
  assert.match(renderEmailAuth(), /Sign in with email/);
  assert.match(renderEmailAuth(false, true), /Create a Kaata account/);
  withPending("signup", () => assert.match(renderEmailAuth(false, true), /Check your email/));
  withPending("reset", () => assert.match(renderEmailAuth(false, true), /Choose a new password/));
});

test("returning from mail restores the code step in the same tab until the code expires", () => {
  for (const purpose of ["signup", "reset"] as const) {
    withPending(purpose, (storage) => {
      for (let mount = 0; mount < 2; mount++) {
        const form = renderEmailAuth();
        assert.match(form, /person@example.com/);
        assert.match(form, /one-time-code/);
        assert.match(form, /new-password/);
      }
      const expired = JSON.parse(storage.get(pendingKey)!);
      expired.sentAt = Date.now() - 15 * 60_000;
      storage.set(pendingKey, JSON.stringify(expired));
      assert.match(renderEmailAuth(), /Sign in with email/);
      assert.equal(storage.has(pendingKey), false);
    });
  }
});

test("resumed password reset puts provider sign-in before the form and keeps its generic response", () => {
  withPending("reset", () => {
    const markup = renderEmailAuth(true);
    assert.match(markup, /If this address has a Kaata password/);
    assert.match(markup, /data-testid="provider-options".*<form.*<fieldset disabled/);
    assert.doesNotMatch(markup, /Back to Google and Apple/);
  });
  withPending("signup", () =>
    assert.doesNotMatch(renderEmailAuth(), /data-testid="provider-options"/),
  );
});

test("a completed provider sign-in can clear the saved email reset step", () => {
  withPending("reset", (storage) => {
    assert.ok(storage.has(pendingKey));
    clearWebEmailAuthPending();
    assert.equal(storage.has(pendingKey), false);
  });
});

test("only new passwords get a single short hint on reset and resumed signup", () => {
  assert.doesNotMatch(renderEmailAuth(), /web-email-password-hint/);
  for (const step of ["reset", "signup"] as const) {
    withPending(step, () => {
      const markup = renderEmailAuth();
      assert.match(markup, /aria-describedby="web-email-password-hint"/);
      assert.match(
        markup,
        /<small id="web-email-password-hint">Use at least 8 characters\.<\/small>/,
      );
      assert.doesNotMatch(markup, /12 digits|128 characters|sequential patterns/);
    });
  }
});

test("password errors give a specific, localized fix without echoing unknown reasons", () => {
  for (const copy of Object.values(emailAuthCopy)) {
    const reasons = [
      "too_short",
      "too_long",
      "digits",
      "whitespace",
      "pattern",
      "common",
      "personal",
    ];
    const messages = new Set(reasons.map((reason) => passwordMessage(copy, reason)));
    assert.equal(messages.size, reasons.length);
    assert.equal(messages.has(copy.weakPassword), false);
    assert.equal(passwordMessage(copy, "server detail"), copy.weakPassword);
  }
});
