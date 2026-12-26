import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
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
