import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider, TABLES } from "../lib/i18n";
import { WEB_ROUTES } from "../lib/web-routes";
import { Privacy } from "../pages/Privacy";
import { Terms } from "../pages/Terms";
import { Pricing } from "./Pricing";

test("Gold banner visitors see the Gold price and benefits before the long Free list", () => {
  const html = renderToStaticMarkup(
    <I18nProvider>
      <MemoryRouter>
        <Pricing fromGoldBanner />
      </MemoryRouter>
    </I18nProvider>,
  );
  assert.match(html, /What does Kaata Gold add\?/);
  const gold = html.split(/<h3[^>]*>Kaata Free<\/h3>/)[0];
  assert.match(
    gold,
    /Kaata Gold<\/h3>.*200 AFN.*Stock that counts itself.*1 month.*200 AFN.*1 year.*2,000 AFN/,
  );
  for (const term of ["month", "year"])
    assert.ok(gold.includes(`href="${WEB_ROUTES.subscription}?plan=${term}"`));
  assert.doesNotMatch(html, /whatsapp:|wa\.me|whatsapp\.com/);
});

test("terms describe prepaid Gold at the advertised prices and both ways to pay", () => {
  const html = renderToStaticMarkup(
    <I18nProvider>
      <MemoryRouter>
        <Terms />
      </MemoryRouter>
    </I18nProvider>,
  );
  assert.match(html, /Pay on HesabPay’s page, or write to us on WhatsApp and pay with Atoma Pay/);
  assert.match(html, /200 AFN for one month or 2,000 AFN for one year/);
  assert.match(html, /Gold does not renew automatically/);
  assert.match(html, /adding photos, voice notes or PDFs to tallies and sales bills/);
  assert.doesNotMatch(html, /version 3/);
});

test("privacy says what HesabPay and WhatsApp receive", () => {
  const html = renderToStaticMarkup(
    <I18nProvider>
      <MemoryRouter>
        <Privacy />
      </MemoryRouter>
    </I18nProvider>,
  );
  assert.match(html, /sends HesabPay the order reference, the plan, the price in Afghanis/);
  assert.match(html, /does not send your name, email address or anything from your ledger/);
  assert.match(html, /your selected period, the price and your account ID/);
  assert.match(html, /You can edit the message and choose whether to send it/);
  assert.match(html, /has the address of the page you are on and your account ID/);
  assert.match(html, /retain payment confirmations and transaction references/);
  assert.match(html, /for up to 20 minutes to show you a link back to the app/);
});

test("the public plans distinguish individual dashboards and income from Gold features", () => {
  const html = renderToStaticMarkup(
    <I18nProvider>
      <MemoryRouter>
        <Pricing />
      </MemoryRouter>
    </I18nProvider>,
  );
  const [free, pro] = html.split(/<h3[^>]*>Kaata Gold<\/h3>/);
  assert.match(free, /Income and expenses, plus a dashboard for each Kaata/);
  assert.match(free, /Team access and permissions/);
  assert.match(free, /Move a balance to another customer/);
  assert.match(free, /Hawala journal.*WhatsApp.*Telegram/);
  assert.doesNotMatch(pro, /Hawala journal/);
  assert.match(pro, /4 photos/);
  assert.match(free, /gold and silver by weight/);
  assert.doesNotMatch(pro, /gold and silver/i);
  assert.match(pro, /Stock that counts itself/);
  assert.match(pro, /Pay with HesabPay, Atoma Pay, a hawala to Sarai Shahzada or another way/);
  assert.match(pro, /You pay once\. It never renews or takes money by itself/);
  assert.match(pro, /12 months for the price of 10/);
  assert.match(pro, /No HesabPay\? Write to us on WhatsApp/);
  assert.doesNotMatch(pro, /Move a balance to another customer/);
  assert.match(pro, /Charts of all your kaatas/);
  assert.match(pro, /voice note of up to 2 minutes/);
  assert.match(pro, /A PDF with every entry/);
  assert.match(pro, /No ad on the first page of the phone app/);
  assert.match(html, /<a[^>]*href="\/pricing"[^>]*>Everything in Free and Gold<\/a>/);
  assert.ok(pro.includes(WEB_ROUTES.subscription));
  assert.doesNotMatch(html, /trial|ad-free|search priority|gold badge/i);
  assert.equal(TABLES.fa["pricing.pro.name"], "کاتا گولد");
  assert.equal(TABLES.ps["pricing.pro.name"], "کاټه ګولډ");
  for (const table of Object.values(TABLES))
    assert.deepEqual(
      Object.keys(table).filter((key) => key.startsWith("pricing.pro.item")),
      Array.from({ length: 6 }, (_, i) => "pricing.pro.item" + (i + 1)),
    );
});

test("the questions say who needs Gold and that nothing is lost when it ends", () => {
  const html = renderToStaticMarkup(
    <I18nProvider>
      <MemoryRouter>
        <Pricing />
      </MemoryRouter>
    </I18nProvider>,
  );
  for (const [question, answer] of [
    [/Do my helpers need Gold too\?/, /needs their own Gold/],
    [/Can I buy Gold with an iPhone\?/, /Yes, here on the website/],
    [/What happens when Gold ends\?/, /Nothing is deleted.*you can open it, but not delete it/],
  ])
    assert.match(html, new RegExp(question.source + ".*" + answer.source));
  // The note about an old version is gone.
  assert.doesNotMatch(html, /version 3/);
});
