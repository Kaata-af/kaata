import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// Matee's rule for the web and the phone: a number reads 123 and starts at the left,
// also in Dari and Pashto. The digits are up to number-fields.ts, the side is up to
// each field. The admin is English only.
test("every number field starts at the left", () => {
  const folder = fileURLToPath(new URL("../", import.meta.url));
  const wrong: string[] = [];
  let checked = 0;
  for (const file of readdirSync(folder, { recursive: true, encoding: "utf8" })) {
    if (!file.endsWith(".tsx") || /\.test\.|(^|[\\/])admin[\\/]/.test(file)) continue;
    for (const [tag] of readFileSync(folder + file, "utf8").matchAll(
      /<(?:input|Input)\b[^]*?\/>/g,
    )) {
      if (!/inputMode=.*"(decimal|numeric|tel)"|type="tel"|data-latin-digits$/m.test(tag)) continue;
      checked++;
      if (!tag.includes('dir="ltr"')) wrong.push(file + ": " + tag.slice(0, 80));
    }
  }
  assert.deepEqual(wrong, []);
  assert.ok(checked > 35, `found only ${checked} number fields`);
});
