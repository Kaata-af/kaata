import assert from "node:assert/strict";
import { test } from "node:test";
import { cameFromApp, readMobileGoldHandoff } from "./mobile-gold-handoff";

const route = "/app/checkout-from-app";
const code = "a4".repeat(32);

function open(pathname: string, hash: string, search = "") {
  const replaces: string[] = [];
  const kept = new Map<string, string>();
  const sessionStorage = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => void kept.set(key, value),
  } as Storage;
  const result = readMobileGoldHandoff({
    sessionStorage,
    location: { pathname, search, hash } as Location,
    history: {
      state: { idx: 1 },
      replaceState: (_state: unknown, _title: string, url?: string | URL | null) => {
        if (url) replaces.push(String(url));
      },
    } as History,
  });
  // Only a tab that the app opened offers the way back to it.
  assert.equal(cameFromApp({ sessionStorage }), pathname.startsWith(route));
  return { replaces, result };
}

test("the app checkout code disappears from the URL and a selected plan keeps its exact checkout", () => {
  assert.deepEqual(open(route, `#code=${code}&plan=year&lang=ps`), {
    replaces: [route],
    result: { code, checkout: "/app/subscription?plan=year", lang: "ps" },
  });
  assert.deepEqual(open(route + "/", `#code=${code}`), {
    replaces: [route],
    result: { code, checkout: "/app/subscription" },
  });
  assert.deepEqual(open("/app/subscription", "#receipt"), {
    replaces: [],
    result: null,
  });
});

test("only the expected fragment fields are accepted, and checkout stays on Kaata", () => {
  for (const { search, hash } of [
    { search: `?code=${code}`, hash: "" },
    { hash: `#code=${code}&code=${code}` },
    { hash: `#code=${code}&next=//other.example` },
    { hash: `#code=not-a-ticket&plan=//other.example` },
  ]) {
    const { result, replaces } = open(route, hash, search);
    assert.deepEqual(replaces, [route]);
    assert.deepEqual(result, { code: null, checkout: "/app/subscription" });
  }
});
