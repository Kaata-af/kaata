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
  assert.match(gold, /Kaata Gold<\/h3>.*200.*2,000.*Manage inventory.*Choose a Gold plan/);
  assert.ok(gold.includes(WEB_ROUTES.subscription));
  assert.doesNotMatch(html, /whatsapp:|wa\.me|whatsapp\.com/);
});

test("terms describe prepaid Gold by WhatsApp invoice at the advertised prices", () => {
  const html = renderToStaticMarkup(
    <I18nProvider>
      <MemoryRouter>
        <Terms />
      </MemoryRouter>
    </I18nProvider>,
  );
  assert.match(
    html,
    /Choose a Gold plan in your signed-in account and request an invoice on WhatsApp/,
  );
  assert.match(html, /200 AFN for one month or 2,000 AFN for one year/);
  assert.match(html, /Gold does not renew automatically/);
  assert.doesNotMatch(html, /hesabpay|developers\.hesab/i);
});

test("privacy describes the WhatsApp draft and separate prior payment records", () => {
  const html = renderToStaticMarkup(
    <I18nProvider>
      <MemoryRouter>
        <Privacy />
      </MemoryRouter>
    </I18nProvider>,
  );
  assert.match(html, /choose a plan and open WhatsApp to request an invoice/);
  assert.match(html, /You can edit the message and choose whether to send it/);
  assert.match(html, /earlier online checkout, Kaata shared the order reference, plan and price/);
  assert.match(
    html,
    /retain payment confirmations and transaction references to reconcile those payments/,
  );
  assert.match(html, /for up to 20 minutes to show you a link back to the app/);
  assert.doesNotMatch(html, /hesabpay|developers\.hesab/i);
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
  assert.match(free, /Transfer between customer accounts/);
  assert.match(free, /Hawala journal.*WhatsApp.*Telegram/);
  assert.doesNotMatch(pro, /Hawala journal/);
  assert.match(pro, /4 photos/);
  assert.match(pro, /gold and silver/);
  assert.match(pro, /Manage inventory/);
  assert.match(pro, /Choose a plan, then request an invoice on WhatsApp/);
  assert.match(pro, /Request a renewal invoice on WhatsApp/);
  assert.doesNotMatch(html, /hesabpay|developers\.hesab/i);
  assert.doesNotMatch(pro, /Transfer between customer accounts/);
  assert.match(pro, /charts across all your Kaatas/);
  assert.match(pro, /voice note of up to 2 minutes/);
  assert.match(pro, /open its attachments for free/);
  assert.ok(pro.includes(WEB_ROUTES.subscription));
  assert.doesNotMatch(html, /trial|ad-free|search priority|gold badge/i);
  assert.equal(TABLES.fa["pricing.pro.name"], "کاتا گولد");
  assert.equal(TABLES.ps["pricing.pro.name"], "کاټه ګولډ");
  for (const table of Object.values(TABLES))
    assert.deepEqual(
      Object.keys(table).filter((key) => key.startsWith("pricing.pro.item")),
      Array.from({ length: 5 }, (_, i) => "pricing.pro.item" + (i + 1)),
    );
});
