import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../../lib/i18n";
import { clearWebEmailAuthPending, EmailAuth } from "./EmailAuth";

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

function renderEmailAuth(providerPending = false) {
  return renderToStaticMarkup(
    <MemoryRouter>
      <I18nProvider>
        <EmailAuth
          onSignedIn={() => {}}
          onBusyChange={() => {}}
          isSignInBusy={() => providerPending}
          providerPending={providerPending}
          recoveryProviders={<div data-testid="provider-options">Provider options</div>}
        />
      </I18nProvider>
    </MemoryRouter>,
  );
}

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
