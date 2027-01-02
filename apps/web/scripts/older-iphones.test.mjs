import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

// iPhone 6s, 7 and SE stop at iOS 15. Safari there can't read a regular
// expression that looks backwards, and one of them anywhere in a file stops the
// whole file. In the workspace that means Kaata doesn't open.
test("no page uses an expression that older iPhones can't read", { timeout: 30_000 }, () => {
  const web = new URL("../src/", import.meta.url);
  const files = readdirSync(web, { recursive: true })
    .map((name) => String(name).replaceAll("\\", "/"))
    .filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name))
    .map((name) => new URL(name, web));
  // The phone app's modules that the web uses are the ones its Dockerfile copies.
  const dockerfile = readFileSync(new URL("../Dockerfile", import.meta.url), "utf8");
  const shared = dockerfile.match(/(?<=\s)apps\/mobile\/lib\/[\w/-]+\.ts\b/g);
  assert.ok(files.length > 100 && shared.length > 20);
  files.push(...shared.map((name) => new URL("../../../" + name, import.meta.url)));
  for (const file of files)
    assert.doesNotMatch(readFileSync(file, "utf8"), /\(\?<[=!]/, file.pathname);
});

// Phones that no longer get updates keep Chrome 80 or iOS 13. A function they
// don't have stops the whole page, right after its finished HTML was shown.
test("the public pages use no function that older phones lack", { timeout: 30_000 }, () => {
  const src = new URL("../src/", import.meta.url);
  const pages = ["Home", "Personal", "Inventory", "Hawala", "PricingPage", "Links", "Download"];
  const open = [...pages, "Privacy", "Terms"].map((name) => new URL(`pages/${name}.tsx`, src));
  const seen = new Set();
  while (open.length) {
    const file = open.pop();
    if (seen.has(file.href)) continue;
    seen.add(file.href);
    const code = readFileSync(file, "utf8");
    assert.doesNotMatch(
      code,
      /\.(?:replaceAll|at|findLast|findLastIndex|toSorted|toReversed)\(|\b(?:Object\.hasOwn|structuredClone)\(/,
      file.pathname,
    );
    // The phone app's modules are left out. What the examples run of them is old enough.
    for (const [, path] of code.matchAll(
      /^(?:import|export)\s(?!type\b)[^"]*?"((?:\.|@\/)[^"]*)"/gm,
    )) {
      const base = path.startsWith("@/") ? new URL(path.slice(2), src) : new URL(path, file);
      const found = ["", ".ts", ".tsx", "/index.ts"]
        .map((end) => new URL(base.href + end))
        .find((url) => /\.tsx?$/.test(url.pathname) && existsSync(url));
      if (found?.href.startsWith(src.href)) open.push(found);
    }
  }
  assert.ok([...seen].some((href) => href.endsWith("/lib/i18n.tsx")));
  assert.ok(seen.size > 40);
});

// Each digit of a total is a column of ten, moved to its place. Chrome before 104 doesn't know
// `translate`, and before 87 not `inset-block-start`: every total read 00,000.
test("a total shows its digits on older phones", () => {
  const css = readFileSync(
    new URL("../src/pages/workspace/RollingNumber.css", import.meta.url),
    "utf8",
  ).replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(css, /\n {2}transform: translateY\(calc\(var\(--digit\) \* -10%\)\);/);
  assert.doesNotMatch(css, /[\s;{](?:translate|inset[\w-]*):/);
});
