import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";

// The web app turns dark because its tokens in src/globals.css change. A color
// written out in a style or a class stays as it is: a white box on a dark page,
// or text that nobody can read.
const src = new URL("../src/", import.meta.url);
const read = (name) => readFileSync(new URL(name, src), "utf8");
const inApp = (ending) =>
  readdirSync(new URL("pages/workspace/", src))
    .filter((name) => name.endsWith(ending) && !name.includes(".test."))
    .map((name) => "pages/workspace/" + name);
const styles = [...inApp(".css"), "components/WhatsApp.css"];
const noComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");

// Paper is always printed in the light look.
function withoutPrint(css) {
  let kept = "";
  for (let from = 0; ; ) {
    const start = css.indexOf("@media print", from);
    if (start < 0) return kept + css.slice(from);
    kept += css.slice(from, start);
    let open = 0;
    from = css.indexOf("{", start);
    do {
      if (css[from] === "{") open++;
      else if (css[from] === "}") open--;
      from++;
    } while (open);
  }
}

test("the app's styles take every color from a token", () => {
  const written =
    /#[\da-f]{3,8}\b|\b(?:rgb|hsl)a?\((?!\s*var\()|(?:^|[\s,(])(?:white|black)(?=$|[\s,)])/i;
  for (const name of styles)
    for (const [, selector, body] of withoutPrint(noComments(read(name))).matchAll(
      /([^{}]+)\{([^{}]*)\}/g,
    )) {
      // Older browsers give a backdrop no tokens, so it has a rule for each look.
      if (/::backdrop|^\s*\.dark\b/.test(selector)) continue;
      for (const declaration of body.split(";")) {
        const [property, value = ""] = declaration.split(/:(.*)/s);
        if (/mask/.test(property)) continue;
        assert.doesNotMatch(
          property.includes("shadow") ? value.replace(/rgb\(0 0 0 \/ \d+%\)/g, "") : value,
          written,
          `${name}: ${selector.trim()} {${declaration}}`,
        );
      }
    }
});

test("the app's components use no fixed Tailwind color", () => {
  const fixed =
    /\b(?:bg|text|border|ring|outline|divide|fill|stroke|from|via|to|shadow|decoration|caret|accent)-(?:\[(?:color:)?#|(?:white|black|neutral|gray|zinc|slate|stone|red|rose|green|emerald|amber|yellow|orange|blue)(?:-\d+)?\b)/;
  for (const name of [
    ...inApp(".tsx"),
    "components/Toast.tsx",
    "components/ui/input.tsx",
    "components/ui/select.tsx",
    "components/ui/select-field.tsx",
  ])
    for (const line of read(name).split("\n")) assert.doesNotMatch(line, fixed, name);
});

test("every token has a light and a dark value, and no style asks for another one", () => {
  const css = noComments(read("globals.css"));
  const names = (rule) => {
    const start = css.indexOf(rule);
    assert.ok(start >= 0, rule);
    return new Set(css.slice(start, css.indexOf("}", start)).match(/--[\w-]+(?=:)/g));
  };
  const light = names(":root,\n  .light {");
  const dark = names("  .dark {");
  // White and black stay themselves, on photos and strong colors.
  for (const same of ["--radius", "--white", "--black"]) assert.ok(light.delete(same));
  assert.deepEqual([...dark].sort(), [...light].sort());

  const known = new Set([...light, "--white", "--black"]);
  for (const name of styles) {
    const css = read(name);
    for (const [, token] of css.matchAll(
      /var\((--(?:neutral|collect|pay|gold|danger|desk|tile|white|black|overlay|glass|scrim|sheen|nav-current)\b[\w-]*)/g,
    ))
      assert.ok(known.has(token) || css.includes(token + ":"), `${name}: ${token}`);
  }
});
