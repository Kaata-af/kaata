import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider, TABLES } from "../lib/i18n";
import { WEB_ROUTES } from "../lib/web-routes";
import { Pricing } from "./Pricing";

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
