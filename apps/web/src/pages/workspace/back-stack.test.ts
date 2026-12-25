import assert from "node:assert/strict";
import { test } from "node:test";
import { createBackStack, type BackLayer } from "./back-stack";

// A browser history with one entry before the page. Moves arrive later, as
// they do in a browser.
function browser() {
  const entries: { page: string; key: string; level?: number }[] = ["landing", "list"].map(
    (page) => ({ page, key: page }),
  );
  let at = 1;
  const timers: (() => void)[] = [];
  const moves: number[] = [];
  const history = {
    get state() {
      return entries[at];
    },
    pushState(state: (typeof entries)[number]) {
      entries.splice(++at, Infinity, state);
    },
    replaceState(state: (typeof entries)[number]) {
      entries[at] = state;
    },
    go: (by: number) => void moves.push(by),
  };
  const stack = createBackStack(history as unknown as History, (run) => void timers.push(run));
  async function rest() {
    for (let turn = 0; turn < 20; turn++) {
      for (const run of timers.splice(0)) run();
      await new Promise((done) => setImmediate(done));
      const by = moves.shift();
      if (by) {
        at += by;
        void stack.arrived();
      }
    }
  }
  return {
    stack,
    rest,
    open(page: string) {
      history.pushState({ page, key: page });
    },
    async back(times = 1) {
      moves.push(-times);
      await rest();
    },
    where: () => entries[at].page + (entries[at].level ? `+${entries[at].level}` : ""),
    entries,
  };
}

function layer(stack: ReturnType<typeof browser>["stack"], options: Partial<BackLayer> = {}) {
  const state = { open: true, close: () => {} };
  const remove = stack.add({
    levels: () => 1,
    back: () => state.close(),
    ...options,
  });
  state.close = () => {
    state.open = false;
    remove();
  };
  return state;
}

test("Back closes the open dialog and keeps the page", async () => {
  const b = browser();
  const dialog = layer(b.stack);
  await b.rest();
  assert.equal(b.where(), "list+1");
  await b.back();
  assert.equal(dialog.open, false);
  assert.equal(b.where(), "list");
  await b.back();
  assert.equal(b.where(), "landing", "with nothing open, Back leaves as usual");
});

test("a dialog closed by its own button gives its level back", async () => {
  const b = browser();
  const dialog = layer(b.stack);
  await b.rest();
  dialog.close();
  await b.rest();
  assert.equal(b.where(), "list");
  await b.back();
  assert.equal(b.where(), "landing");
});

test("a menu hands its level to the dialog it opens", async () => {
  const b = browser();
  const menu = layer(b.stack);
  await b.rest();
  menu.close();
  const dialog = layer(b.stack);
  await b.rest();
  assert.equal(b.where(), "list+1");
  assert.equal(b.entries.length, 3);
  await b.back();
  assert.equal(dialog.open, false);
  assert.equal(b.where(), "list");
});

test("layers close from the top, one press each, or all at once", async () => {
  const b = browser();
  const selection = layer(b.stack);
  const dialog = layer(b.stack);
  await b.rest();
  assert.equal(b.where(), "list+2");
  await b.back();
  assert.deepEqual([selection.open, dialog.open], [true, false]);
  const again = layer(b.stack);
  await b.rest();
  await b.back(2);
  assert.deepEqual([selection.open, again.open], [false, false]);
  assert.equal(b.where(), "list");
});

test("unsaved work takes a second press, even right after the first", async () => {
  const b = browser();
  let warned = false;
  const form = layer(b.stack, {
    levels: () => (warned ? 1 : 2),
    back: () => (warned ? form.close() : void (warned = true)),
  });
  await b.rest();
  assert.equal(b.where(), "list+2");
  await b.back();
  assert.deepEqual([form.open, warned, b.where()], [true, true, "list+1"]);
  await b.back();
  assert.deepEqual([form.open, b.where()], [false, "list"]);
});

test("a dialog that is saving stays, and so does its level", async () => {
  const b = browser();
  const saving = layer(b.stack, { back: () => {} });
  await b.rest();
  await b.back();
  assert.equal(saving.open, true);
  assert.equal(b.where(), "list+1");
});

test("a page opened from a menu takes its place", async () => {
  const b = browser();
  const menu = layer(b.stack);
  await b.rest();
  assert.equal(b.stack.replaceLayer(), true);
  b.entries[b.entries.length - 1] = { page: "cashbook", key: "cashbook" };
  menu.close();
  await b.rest();
  assert.equal(b.where(), "cashbook");
  await b.back();
  assert.equal(b.where(), "list");
  assert.equal(b.stack.replaceLayer(), false);
});

test("Back passes over a layer that was left open under a new page", async () => {
  const b = browser();
  const menu = layer(b.stack);
  await b.rest();
  b.open("cashbook");
  menu.close();
  await b.rest();
  await b.back();
  assert.equal(b.where(), "list");
});

test("a dialog under another page waits for Back to uncover it", async () => {
  const b = browser();
  const form = layer(b.stack);
  await b.rest();
  b.open("gold");
  await b.rest();
  assert.equal(b.where(), "gold");
  await b.back();
  assert.deepEqual([form.open, b.where()], [true, "list+1"]);
  await b.back();
  assert.deepEqual([form.open, b.where()], [false, "list"]);
});

test("a change of page waits until the dialog above has closed", async () => {
  const b = browser();
  const order: string[] = [];
  b.stack.after(() => order.push("now"));
  const dialog = layer(b.stack);
  await b.rest();
  b.stack.after(() => order.push(b.where()));
  await b.rest();
  assert.deepEqual(order, ["now"]);
  dialog.close();
  await b.rest();
  assert.deepEqual(order, ["now", "list"]);
});
