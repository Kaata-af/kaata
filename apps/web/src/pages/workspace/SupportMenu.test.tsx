import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { ToastProvider } from "../../components/Toast";
import { I18nProvider } from "../../lib/i18n";
import { WEB_PRO_CONTACT, webProAccountCode } from "../../lib/web-pro";
import { contactHref } from "../../lib/whatsapp";
import { WorkspaceAuth } from "./Auth";
import { SUPPORT_TOPICS, supportText } from "./SupportMenu";

const account = "aaaaaaaa-0000-4000-8000-000000000001";

test("a message to us says what it is about and carries only what the answer needs", () => {
  const page = "kaata.af/app/hawala/cash";
  const code = webProAccountCode(account);
  for (const lang of ["en", "fa", "ps"] as const) {
    const openings = new Set<string>();
    for (const topic of SUPPORT_TOPICS) {
      const text = supportText(topic, lang, "/app/hawala/cash", account);
      const [opening, ...facts] = text.trimEnd().split("\n");
      openings.add(opening);
      const expected = { question: [], problem: [page, code], gold: [code], idea: [] }[topic];
      assert.equal(facts.length, expected.length, `${lang} ${topic}`);
      expected.forEach((fact, index) => assert.ok(facts[index].endsWith(fact), facts[index]));
      assert.ok(!text.includes(account));
      // They go on writing on a line of their own.
      assert.ok(text.endsWith("\n"));
    }
    assert.equal(openings.size, SUPPORT_TOPICS.length);
  }
});

test("the number people read is the one the links open", () => {
  assert.ok(contactHref("x").startsWith(`https://wa.me/${WEB_PRO_CONTACT.slice(1)}?`));
});

test("somebody who can’t sign in can still ask us", () => {
  for (const emailMode of [false, true]) {
    const html = renderToStaticMarkup(
      <I18nProvider>
        <MemoryRouter initialEntries={["/app/sign-in"]}>
          <ToastProvider>
            <WorkspaceAuth
              appleReturn={{ status: "none" }}
              onAppleReturnHandled={() => {}}
              onSignedIn={() => {}}
              emailMode={emailMode}
            />
          </ToastProvider>
        </MemoryRouter>
      </I18nProvider>,
    );
    assert.ok(html.includes(`href="${contactHref("Hello, I can’t sign in to Kaata web.")}"`));
  }
});
