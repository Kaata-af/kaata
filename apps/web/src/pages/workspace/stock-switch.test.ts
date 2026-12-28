import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

/** Opens Kaata signed out at `search`, moves on to the sign-in page, which has none of
 *  it, and only then loads the workspace. In a process of its own, as the choice is made
 *  once per page. */
function throughSignIn(search: string, saved?: string) {
  const script = `
    const values = new Map(${JSON.stringify(saved ? [["kaata_new_inventory", saved]] : [])});
    const storage = {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => void values.set(key, value),
      removeItem: (key) => void values.delete(key),
    };
    globalThis.window = Object.assign(new EventTarget(), {
      localStorage: storage,
      sessionStorage: storage,
      location: { pathname: "/app", search: ${JSON.stringify(search)}, hash: "" },
    });
    await import("./WorkspaceRoutes.tsx");
    window.location.pathname = "/app/sign-in";
    window.location.search = "";
    const remembered = values.get("kaata_new_inventory") ?? null;
    const { newInventory } = await import("./stock-switch.ts");
    console.log(JSON.stringify({ remembered, newInventory }));
  `;
  const run = spawnSync(process.execPath, ["--eval", script], {
    cwd: fileURLToPath(new URL(".", import.meta.url)),
    encoding: "utf8",
  });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout.trim().split("\n").at(-1)!);
}

test("someone who opens the link signed out still gets the new Inventory", () => {
  assert.deepEqual(throughSignIn("?inventory=new"), { remembered: "new", newInventory: true });
});

test("the way back to today's pages survives the sign-in too", () => {
  assert.deepEqual(throughSignIn("?inventory=old", "new"), {
    remembered: "old",
    newInventory: false,
  });
});

test("nobody gets the new Inventory without asking for it", () => {
  assert.deepEqual(throughSignIn(""), { remembered: null, newInventory: false });
});
