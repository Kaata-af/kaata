import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { test } from "node:test";
import { appearanceScript, isAppAddress } from "./appearance";

// Open /app with this choice saved, on a phone that is dark or not.
function open(saved: string | null, night: boolean) {
  const classes = new Set<string>();
  const metas: Record<string, { content: string }> = {
    "meta[name=color-scheme]": { content: "only light" },
    "meta[name=theme-color]": { content: "#ffffff" },
  };
  runInNewContext(appearanceScript, {
    localStorage: { getItem: () => saved },
    matchMedia: () => ({ matches: night }),
    document: {
      documentElement: { classList: { add: (name: string) => classes.add(name) } },
      querySelector: (query: string) => metas[query],
    },
  });
  return [
    classes.has("dark"),
    metas["meta[name=color-scheme]"].content,
    metas["meta[name=theme-color]"].content,
  ];
}

test("the first paint of the app is dark only for people who chose it", () => {
  const light = [false, "only light", "#ffffff"];
  const dark = [true, "dark", "#171717"];
  assert.deepEqual(open(null, false), light);
  assert.deepEqual(open(null, true), light, "a dark phone alone changes nothing");
  assert.deepEqual(open("dark", false), dark);
  assert.deepEqual(open("system", true), dark);
  assert.deepEqual(open("system", false), light);
  assert.deepEqual(open("something else", true), light);
});

test("a browser that blocks storage still opens the app", () => {
  assert.doesNotThrow(() =>
    runInNewContext(appearanceScript, {
      get localStorage(): never {
        throw new Error("blocked");
      },
    }),
  );
});

test("the server lets that script run, and no other", () => {
  const caddyfile = readFileSync(new URL("../../Caddyfile", import.meta.url), "utf8");
  const workspace = /handle @workspace \{[\s\S]*?Content-Security-Policy "([^"]*)"/.exec(
    caddyfile,
  )![1];
  const scripts = /script-src ([^;]*)/.exec(workspace)![1].split(" ");
  const fingerprint = createHash("sha256").update(appearanceScript).digest("base64");
  assert.deepEqual(scripts, [
    "'self'",
    `'sha256-${fingerprint}'`,
    "https://accounts.google.com/gsi/client",
  ]);
});

test("only the web app can be dark", () => {
  for (const path of ["/app", "/app/", "/app/hawala", "/app/sign-in"])
    assert.ok(isAppAddress(path));
  for (const path of ["/", "/application", "/en/hawala", "/v3/abc", "/privacy"])
    assert.ok(!isAppAddress(path));
});
