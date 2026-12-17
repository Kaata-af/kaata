import assert from "node:assert/strict";
import { pickInitialRoute, type InitialRoute } from "../onboarding-route";
import { compileUI, deferred, jsx, settleUI, uiHooks } from "./ui-fixture";

function fixture(initialPath = "/", initialReady = false, p?: string, delay?: Promise<void>) {
  const hooks = uiHooks();
  let pathname = initialPath;
  let ready = initialReady;
  let route: InitialRoute = "index";
  const replacements: string[] = [];
  const writes: [string, string][] = [];
  const router = { replace: (path: string) => replacements.push(path) };
  const { InitialRouteRedirect } = compileUI("../../components/InitialRouteRedirect", {
    react: hooks.react,
    "../lib/db": {
      setAppMeta: async (key: string, value: string) => {
        if (delay) await delay;
        writes.push([key, value]);
      },
    },
    "expo-router": {
      usePathname: () => pathname,
      useGlobalSearchParams: () => ({ p }),
      useRootNavigationState: () => (ready ? { key: "root" } : undefined),
      useRouter: () => router,
    },
  });
  const render = (nextRoute = route) => {
    route = nextRoute;
    return hooks.render(() => {
      InitialRouteRedirect({ route });
      return jsx("Root", {});
    });
  };
  return {
    render,
    replacements,
    writes,
    unmount: hooks.unmount,
    setReady: () => {
      ready = true;
    },
    setPath: (path: string) => {
      pathname = path;
    },
  };
}

for (const route of [
  "onboarding/language",
  "onboarding/calendar",
  "onboarding/auth",
  "onboarding/profile",
  "onboarding/kaata",
  "onboarding/restore",
] satisfies InitialRoute[]) {
  const launch = fixture();
  launch.render(route);
  assert.deepEqual(launch.replacements, [], "root navigator must be ready before replacement");
  launch.setReady();
  launch.render();
  assert.deepEqual(launch.replacements, [`/${route}`]);
  launch.setPath("/");
  launch.render("onboarding/language");
  assert.equal(launch.replacements.length, 1, "ordinary home navigation cannot restart setup");
}

const home = fixture("/", true);
home.render("index");
assert.deepEqual(home.replacements, []);

for (const route of ["index", "onboarding/language", "onboarding/kaata"] as const) {
  for (const path of [
    "/t/invitation",
    "/invite/member",
    "/pair/phone",
    "/person/customer",
    "/onboarding/auth",
  ]) {
    const link = fixture(path, true);
    link.render(route);
    assert.deepEqual(link.replacements, [], "normal launches preserve incoming destinations");
    assert.deepEqual(link.writes, [], "each linked screen owns its own handoff");
    link.setPath("/");
    link.render();
    assert.deepEqual(link.replacements, [], "later home navigation is not a launch redirect");
  }
}
const delayedLink = fixture();
delayedLink.render("onboarding/auth");
delayedLink.setPath("/t/invitation");
delayedLink.setReady();
delayedLink.render();
assert.deepEqual(delayedLink.replacements, [], "a link resolved during boot keeps its destination");

const cancelledDeletion = pickInitialRoute({
  hasOnboarded: true,
  onboardingStep: "done",
  deviceIsPersian: false,
  accountId: "account",
  cancelledDeletionAccountId: "account",
});
assert.equal(cancelledDeletion, "onboarding/restore");
const restored = fixture("/", true);
restored.render(cancelledDeletion);
assert.deepEqual(restored.replacements, ["/onboarding/restore"]);

const pending = pickInitialRoute({
  hasOnboarded: true,
  onboardingStep: "done",
  deviceIsPersian: true,
  accountId: "account",
  restoreAccountId: "account",
});
for (const path of [
  "/onboarding",
  "/onboarding/profile",
  "/onboarding/kaata",
  "/onboarding/success",
  "/person/customer",
  "/vault/new",
  "/invite/bad/path",
]) {
  const link = fixture(path, true);
  link.render(pending);
  assert.deepEqual(link.replacements, ["/onboarding/restore"], "no cold-link recovery bypass");
  assert.deepEqual(link.writes, [], "an unrelated destination cannot change a pending intent");
  link.setPath("/");
  link.render();
  assert.equal(link.replacements.length, 1, "Home after recovery is not intercepted");
}
const alreadyRestoring = fixture("/onboarding/restore", true);
alreadyRestoring.render(pending);
assert.deepEqual(alreadyRestoring.replacements, [], "do not restart an active restore");

async function checkLinkHandoffs() {
  for (const [path, expected] of [
    [
      "/t/g_tab-1",
      [
        ["pending_tab_currency", ""],
        ["pending_tab_token", "g_tab-1"],
      ],
    ],
    ["/invite/friend", [["pending_invite_token", "friend"]]],
    ["/pair/other", [["pending_pair_deeplink", "kaata://pair/other?p=ab%2B%2F%3D"]]],
  ] as const) {
    const save = deferred<void>();
    const link = fixture("/", false, "ab+/=", save.promise);
    link.render(pending);
    assert.deepEqual(link.writes, []);
    link.setPath(path);
    link.setReady();
    link.render();
    await settleUI();
    assert.deepEqual(link.replacements, [], "the recovery probe must wait for the saved intent");
    link.setPath("/onboarding/kaata");
    link.render();
    assert.deepEqual(link.replacements, [], "another path cannot outrun a pending link write");
    save.resolve();
    await settleUI();
    link.setPath("/onboarding/restore");
    link.render();
    assert.deepEqual(link.replacements, ["/onboarding/restore"]);
    assert.deepEqual(link.writes, expected, "only the recognized link is stashed, exactly once");
  }
  const save = deferred<void>();
  const link = fixture("/invite/friend", true, undefined, save.promise);
  link.render(pending);
  link.unmount();
  save.resolve();
  await settleUI();
  assert.deepEqual(link.replacements, [], "an unmounted root cannot redirect another launch");
}
checkLinkHandoffs()
  .then(() => console.log("PASS SDK 58 launch, mandatory recovery and pending link handoffs"))
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
