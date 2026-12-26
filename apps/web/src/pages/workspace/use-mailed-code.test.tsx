import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { WebApiError } from "../../lib/web-auth";
import { useMailedCode } from "./use-mailed-code";

const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
const storage = new Map<string, string>();
Object.defineProperty(globalThis, "window", {
  configurable: true,
  value: {
    sessionStorage: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  },
});
beforeEach(() => storage.clear());
after(() => {
  if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
  else Reflect.deleteProperty(globalThis, "window");
});

/** What someone sees who opens the page now. */
function open(account = "account-a") {
  let mailed!: ReturnType<typeof useMailedCode>;
  function Page() {
    mailed = useMailedCode(account, "confirm-code");
    return null;
  }
  renderToStaticMarkup(<Page />);
  return mailed;
}
const omid = "omid@example.test";
const refused = (status: number, code: string, details?: Record<string, unknown>) =>
  new WebApiError("", status, code, 40, undefined, details);
const fails = (cause: unknown) => () => Promise.reject(cause);

test("a code that was mailed is still known after the page was left to read it", async () => {
  assert.equal(open().next, 0);
  const next = Date.now() + 60_000;
  await open().send(omid, async () => next);
  assert.equal(open().next, next);
  assert.equal(open().email, omid);
  assert.equal(open("account-b").next, 0);
  open().forget();
  assert.equal(open().next, 0);
});

test("a refusal leaves the earlier code as it was", async () => {
  const cause = refused(429, "too_many_requests", { limit: "hour" });
  await assert.rejects(open().send(omid, fails(cause)), cause);
  assert.equal(open().next, 0);
  assert.equal(storage.size, 0);

  const next = Date.now() + 60_000;
  await open().send(omid, async () => next);
  await assert.rejects(open().send(omid, fails(cause)), cause);
  assert.equal(open().next, next);
});

test("a code whose answer was lost is asked for, instead of another one", async () => {
  const lost = refused(0, "network");
  await assert.rejects(open().send(omid, fails(lost)), lost);
  // Nobody knows yet, so the page still offers to send it.
  assert.equal(open().next, 0);
  const tooSoon = refused(429, "too_many_requests", { limit: "minute" });
  await open().send(omid, fails(tooSoon));
  const wait = open().next - Date.now();
  assert.ok(wait > 39_000 && wait <= 40_000, String(wait));
  // To another address nothing was sent.
  await assert.rejects(open().send("new@example.test", fails(tooSoon)), tooSoon);
  assert.equal(open().email, omid);
});
