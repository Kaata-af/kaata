import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import postcss from "postcss";

// The bill a customer opens is drawn in two places. The Go backend answers the
// link on kaata.af. This website shows the bill before it is sent, and opens
// the link when that server can't be reached. Both use one stylesheet, kept as
// two files with the same text. A change to only one makes two different bills.
const read = (name) => readFileSync(new URL(name, import.meta.url), "utf8");
const web = read("../src/pages/CustomerView.css");
const css = postcss.parse(web);

test("the website and the backend hold the same bill stylesheet", () => {
  assert.equal(
    web,
    read("../../backend/internal/shared/bill.css"),
    "Copy the changed file over the other one: " +
      "apps/web/src/pages/CustomerView.css and apps/backend/internal/shared/bill.css",
  );
});

test("the website and the backend hold the same bill scripts", () => {
  for (const [ours, theirs] of [
    ["bill-motion.js", "bill.js"],
    ["bill-all.js", "bill_all.js"],
  ])
    assert.equal(
      read("../src/pages/" + ours),
      read("../../backend/internal/shared/" + theirs),
      "Copy the changed file over the other one: " +
        `apps/web/src/pages/${ours} and apps/backend/internal/shared/${theirs}`,
    );
});

test("a bill keeps the colors of the light look", () => {
  // The backend's page has no globals.css, and the web app can be dark around
  // the bill. So the bill carries the light values itself.
  const light = new Map();
  postcss.parse(read("../src/globals.css")).walkRules((rule) => {
    if (!rule.selectors.includes(":root")) return;
    rule.walkDecls(/^--/, ({ prop, value }) => light.set(prop, value));
  });
  const own = new Map();
  css.walkRules(".bill", (rule) =>
    rule.walkDecls(/^--/, ({ prop, value }) => own.set(prop, value)),
  );
  assert.ok(own.size >= 20, "The bill declares its own tokens");
  for (const [token, value] of own) assert.equal(value, light.get(token), token);

  // Nothing in the bill asks for a token that the bill doesn't carry. A value
  // that the page writes on an element, such as --wide, names what to use
  // without it.
  const local = new Set(own.keys());
  css.walkDecls(/^--/, ({ prop }) => local.add(prop));
  css.walkDecls(({ value }) => {
    for (const [, token, next] of value.matchAll(/var\(\s*(--[\w-]+)\s*([,)])/g))
      assert.ok(next === "," || local.has(token), token);
  });
});

test("the bill's styles reach nothing outside a bill", () => {
  css.walkRules((rule) => {
    if (rule.parent.type === "atrule" && rule.parent.name.endsWith("keyframes")) return;
    for (const selector of rule.selectors) assert.match(selector, /^\.bill(?![\w-])/, selector);
  });
});

test("a list of one side has no words to choose a side", () => {
  // Both rules weigh the same as the one that hides everything with [hidden],
  // so the last of them wins.
  const rules = [];
  css.walkDecls("display", ({ parent, value }) => {
    if (parent.parent.type === "root")
      for (const selector of parent.selectors) rules.push([selector, value]);
  });
  const last = (name) => rules.findLastIndex(([selector]) => selector === name);
  assert.ok(last(".bill .sides[hidden]") > last(".bill .sides"));
  assert.equal(rules[last(".bill .sides[hidden]")][1], "none");
});

test("the web app's preview of a bill shows no link", () => {
  // The bill names its links with two classes, so a plain rule on the preview
  // box loses to them and "Download Kaata" would lead out of the web app.
  let hidden = false;
  postcss.parse(read("../src/pages/workspace/WebBillShare.css")).walkRules((rule) => {
    if (rule.selector !== ".workspace-bill-paper a") return;
    rule.walkDecls("display", (decl) => {
      hidden = decl.value === "none" && decl.important;
    });
  });
  assert.ok(hidden, ".workspace-bill-paper a { display: none !important }");
});

test("the bill's styles work on phones as old as an iPhone 6s", () => {
  const written = web.replace(/\/\*[\s\S]*?\*\//g, "");
  assert.doesNotMatch(written, /:has\(|:dir\(|color-mix\(|@container/);
  css.walkRules((rule) =>
    assert.notEqual(rule.parent.type, "rule", "No nesting: " + rule.selector),
  );
});

test("an amount on a bill keeps its size on phones that can't measure its tile", () => {
  // A browser keeps a line with var() even when it doesn't know another word in it, and then
  // the amount is as small as the text around it. So @supports has to ask for that word.
  const live = postcss.parse(read("../../backend/internal/livelink/page.css"));
  let measured = 0;
  for (const sheet of [css, live]) {
    const sized = new Set();
    sheet.walkDecls(({ prop, value, parent }) => {
      if (/\dcq[a-z]+\b/.test(value)) {
        measured++;
        const { name, params } = parent.parent;
        assert.equal(`${name} ${params}`, "supports (width: 1cqi)", parent.selector);
        for (const one of parent.selectors)
          assert.ok(sized.has(one), `${one} needs a width without container units`);
      } else if (prop === "--room") for (const one of parent.selectors) sized.add(one);
    });
  }
  assert.ok(measured >= 4, "Amounts are sized by the tile they stand in");
});
