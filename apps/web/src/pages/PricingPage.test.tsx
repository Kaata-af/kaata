import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider, TABLES, type Lang } from "../lib/i18n";
import { WEB_PRO_OFFERS, webProYearOffer } from "../lib/web-pro";
import { WEB_ROUTES } from "../lib/web-routes";
import { pricingCopy } from "./pricing-copy";
import { PricingPage } from "./PricingPage";

const languages: Lang[] = ["en", "fa", "ps"];
const [month, year] = WEB_PRO_OFFERS.map(({ amount_minor }) =>
  (amount_minor / 100).toLocaleString("en-US"),
);
const saved = String(webProYearOffer(WEB_PRO_OFFERS)!.saved / 100);
const amounts = (text: string) => text.match(/\d[\d,]*/g);

const render = () =>
  renderToStaticMarkup(
    <I18nProvider>
      <MemoryRouter>
        <PricingPage />
      </MemoryRouter>
    </I18nProvider>,
  );

test("every sentence with an amount says what Gold costs today, in every language", () => {
  for (const lang of languages) {
    const { title, trial } = pricingCopy[lang];
    assert.deepEqual(amounts(title), [month], lang);
    assert.deepEqual(amounts(TABLES[lang]["pricing.title"]), [month], lang);
    assert.deepEqual(amounts(TABLES[lang]["pricing.sub"]), [year, saved], lang);
    assert.deepEqual(amounts(TABLES[lang]["pricing.search"]), [year, saved], lang);
    assert.deepEqual(amounts(trial[1]), [month], lang);
    // Numbers have English digits, also in Dari and Pashto.
    const texts = Object.entries(TABLES[lang]).filter(([key]) => key.startsWith("pricing."));
    assert.doesNotMatch(JSON.stringify([pricingCopy[lang], texts]), /[۰-۹٠-٩]/, lang);
  }
});

test("both prices stand before everything else and lead to exactly that payment", () => {
  const html = render();
  const top = html.slice(0, html.indexOf('id="both"'));
  assert.match(top, /Kaata Free<\/h2>.*0 AFN.*Kaata Gold<\/h2>.*200 AFN/s);
  assert.match(top, /1 month.*200 AFN.*1 year.*You save 400 AFN.*2,000 AFN/s);
  for (const plan of ["month", "year"])
    assert.ok(top.includes(`href="${WEB_ROUTES.subscription}?plan=${plan}"`), plan);
});

test("the comparison has a word for every mark", () => {
  const { table } = pricingCopy.en;
  const html = render().match(/<table[\s\S]*<\/table>/)![0];
  const rows = table.groups.flatMap(({ rows }) => rows);
  const gold = rows.filter((row) => row.gold);
  const counted = rows.filter((row) => typeof row.gold === "number");
  assert.equal(html.split(`>${table.no}<`).length - 1, gold.length);
  assert.equal(
    html.split(`>${table.yes}<`).length - 1,
    2 * rows.length - gold.length - counted.length,
  );
  assert.ok(html.includes("Up to 4"));
});

test("what Gold adds comes before everything that is in both", () => {
  for (const lang of languages) {
    const inGold = pricingCopy[lang].table.groups.map(({ rows }) => rows.map((row) => !!row.gold));
    const first = inGold.findIndex((rows) => rows.includes(false));
    assert.ok(first > 0, lang);
    assert.ok(inGold.slice(0, first).flat().every(Boolean), lang);
    assert.ok(!inGold.slice(first).flat().includes(true), lang);
  }
});

test("bills are free in the phone app, and hawala needs an account", () => {
  // Until the web can write a bill without stock, no sentence promises it there.
  const { free, freeNote, table, end } = pricingCopy.en;
  assert.match(freeNote, /Hawala needs a free one/);
  assert.match(table.note, /^Hawala, backup, sharing and helpers need an account/);
  for (const text of [
    free,
    end.stays.points[0],
    TABLES.en["pricing.body"],
    TABLES.en["pricing.faq.a5"],
  ])
    assert.match(text, /[Bb]ills in the phone app/);
  assert.ok(end.waits.points.includes("New bills on the web"));
});

test("a question is answered once, and none promises a trial or a store purchase", () => {
  const html = render();
  for (const question of ["pricing.faq.q5", "pricing.faq.q6"] as const)
    assert.equal(html.split(TABLES.en[question]).length - 1, 1, question);
  // Paying and the end of Gold are parts of the page.
  assert.ok(!html.includes(TABLES.en["pricing.faq.q4"]));
  assert.ok(!html.includes(TABLES.en["pricing.reassurance.title"]));
  assert.doesNotMatch(html, /free trial|refund|unlimited|Me2U/i);
});
