import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ToastProvider } from "../../components/Toast";
import { I18nProvider } from "../../lib/i18n";
import type { WebSession } from "../../lib/web-auth";
import { accountCopy } from "./account-copy";
import { AccountNumberCard, DeleteAccountCard, UsernameCard } from "./AccountGeneral";
import { webProfileCopy } from "./web-profile-copy";

const session: WebSession = {
  account_id: "aaaaaaaa-0000-4000-8000-000000000001",
  install_id: "browser",
  session_jwt: "",
  default_vault_id: null,
  user: { has_password: false },
};
const render = (node: ReactNode) =>
  renderToStaticMarkup(
    <I18nProvider>
      <ToastProvider>{node}</ToastProvider>
    </I18nProvider>,
  );

test("an account without a username is offered one, and only a saved one can be removed", () => {
  const card = (username: string, online = true) =>
    render(
      <UsernameCard session={session} online={online} username={username} onSaved={() => {}} />,
    );
  const c = accountCopy.en;
  assert.ok(!card("").includes(c.removeUsername));
  assert.match(card(""), /type="submit"[^>]* disabled=""/);
  assert.match(card("ali_shop"), /value="ali_shop"/);
  assert.ok(card("ali_shop").includes(c.removeUsername));
  assert.equal(card("ali_shop", false).match(/<button[^>]* disabled=""/g)?.length, 2);
});

test("the account ID can be read out and copied", () => {
  const html = render(<AccountNumberCard number="48219073" />);
  assert.match(html, /<bdi dir="ltr">4821 9073<\/bdi>/);
  assert.ok(html.includes(accountCopy.en.copy));
});

test("an account can only be deleted with a connection", () => {
  assert.doesNotMatch(render(<DeleteAccountCard session={session} online />), /disabled/);
  assert.match(render(<DeleteAccountCard session={session} online={false} />), /disabled=""/);
});

test("the texts name the switch by the words on it, and every date is filled in", () => {
  for (const lang of ["en", "fa", "ps"] as const) {
    const c = accountCopy[lang];
    for (const text of [c.usernameHelp, c.idHelp])
      assert.ok(text.includes(webProfileCopy[lang].discoveryLabel), text);
    for (const text of [c.deleteBody, c.deleted]) assert.equal(text.split("{date}").length, 2);
  }
});
