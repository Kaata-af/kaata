// The page of a saved tally: its first frame comes from the row that was tapped, what
// it reads itself is of the active book only, and late reads are thrown away.
import assert from "node:assert/strict";
import { billBookCopy } from "../bill-book-copy";
import { NO_FACTS } from "../record-view";
import * as tallyForm from "../tally-form";
import { transferCopy } from "../transfer-copy";
import type { Entry } from "../types";
import { link, meta, person, say, tally, words } from "./edit-form-fixture";
import { compileUI, deferred, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

const STAGES = ["entry", "database", "relationship", "person", "currencies"] as const;

function fixture(
  {
    stage,
    entry = tally() as Entry | null,
    shared = null as Entry | null,
    handed = null as Entry | null,
    archived = false,
    fails = false,
    mode = "edit" as string | undefined,
    kept = null as unknown,
    book = "book" as string | null,
  } = {} as {
    stage?: (typeof STAGES)[number];
    entry?: Entry | null;
    shared?: Entry | null;
    handed?: Entry | null;
    archived?: boolean;
    fails?: boolean;
    mode?: string;
    kept?: unknown;
    book?: string | null;
  },
) {
  const gate = deferred<void>();
  let vault = book,
    account: string | null = "account",
    install = "phone",
    id = "old";
  const reads: unknown[][] = [],
    routes: string[] = [];
  const timers = new Set<() => void>();
  // What the open form is: the page gives another one its own key.
  let open: { key: string; hooks: ReturnType<typeof uiHooks> } | null = null;
  let lateWrites = 0;
  const react = new Proxy({} as ReturnType<typeof uiHooks>["react"], {
    get: (_, name: "useState") => open!.hooks.react[name],
  });
  const pause = async (at: (typeof STAGES)[number]) => {
    if (stage === at) await gate.promise;
  };
  const db = {
    getEntry: async (entryId: string) => {
      reads.push(["entry", entryId]);
      await pause("entry");
      if (fails) throw new Error("disk");
      return entry && { ...entry, id: entryId };
    },
    getPerson: async (personId: string) => {
      await pause("person");
      return person(personId, "Karim Ahmadi", 7900);
    },
  };
  const dbTx = {
    getActiveVaultIdSyncMaybe: () => vault,
    getAccountIdSync: () => account,
    getInstallIdSync: () => install,
    getDb: async () => {
      await pause("database");
      return {
        getFirstAsync: async (sql: string, ...args: unknown[]) => {
          reads.push(["relationship", ...args]);
          await pause("relationship");
          if (sql.includes("tab_entries")) {
            assert.match(sql, /l\.vault_id=\? AND r\.archived_at IS NULL/);
            return shared ? { tab_id: "tab", person_id: "karim" } : null;
          }
          assert.match(sql, /vault_id=\? AND archived_at IS NULL/);
          return archived ? null : { person_id: "karim" };
        },
      };
    },
  };
  const accounts = compileUI("../tally-account", {
    "./db": db,
    "./db-tx": dbTx,
    "./entry-facts": { readEntryFacts: async () => new Map([["old", NO_FACTS]]) },
    "./money": require("../money"),
    "./multi-currency-view": require("../multi-currency-view"),
    "./new-tally-start": { newTallyStart: () => null },
    "./person-currency": {
      getPersonEnabledCurrencies: async (...args: unknown[]) => {
        reads.push(["currencies", ...args]);
        await pause("currencies");
        return ["AFN"];
      },
    },
    "./record-view": require("../record-view"),
    "./tabs/db": {
      getTabLink: async () => link(),
      listOpenTabLinksForPerson: async () => [],
      listTabEntriesAsEntries: async () => (shared ? [shared] : []),
    },
    "./tabs/recording-mode": require("../tabs/recording-mode"),
  }) as typeof import("../tally-account");
  const Screen = compileUI("../../app/entry/[id]/edit", {
    "react/jsx-runtime": {
      jsx: (type: any, props: object, key?: string) => ({ ...jsx(type, props), key }),
      jsxs: jsx,
    },
    react,
    "react-native": {
      StyleSheet: { create: (styles: object) => styles },
      Text: "Text",
      View: "View",
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "expo-router": {
      useLocalSearchParams: () => ({ id, mode }),
      useRouter: () => ({ back: () => routes.push("back") }),
    },
    "../../../components/TallyForm": { TallyForm: "TallyForm" },
    "../../../components/TallyFormParts": { FormHeader: "FormHeader" },
    "../../../lib/bill-book-copy": { billBookCopy },
    "../../../lib/colors": require("../colors"),
    "../../../lib/correction-draft": { readDraft: () => kept && { value: kept } },
    "../../../lib/db-tx": dbTx,
    "../../../lib/direction": { textDir: () => ({}), useIsRTL: () => true },
    "../../../lib/edit-text": words,
    "../../../lib/first-frame": {
      firstTally: (tallyId: string) =>
        handed?.id === tallyId
          ? { entry: handed, facts: NO_FACTS, person: person("karim", "Karim Ahmadi", 7900) }
          : null,
    },
    "../../../lib/i18n": { t: (key: string) => key, getLocale: () => "en" },
    "../../../lib/tally-account": accounts,
    "../../../lib/tally-form": tallyForm,
    "../../../lib/tokens": { space: {}, typography: {} },
    "../../../lib/transfer-copy": { transferCopy },
    "../../../lib/use-slow": compileUI(
      "../use-slow",
      { react },
      {
        setTimeout: (run: () => void) => (timers.add(run), run),
        clearTimeout: (run: () => void) => timers.delete(run),
      },
    ),
  }).default;
  // The page, with the parts of its own that have state.
  const inside = (node: any): any =>
    !node || typeof node !== "object"
      ? node
      : Array.isArray(node)
        ? node.map(inside)
        : typeof node.type === "function"
          ? inside(node.type(node.props))
          : { ...node, props: { ...node.props, children: inside(node.props?.children) } };
  function render() {
    const page = Screen();
    if (open?.key !== page.key) {
      open?.hooks.unmount();
      lateWrites += open?.hooks.lateWrites ?? 0;
      open = { key: page.key, hooks: uiHooks() };
    }
    open!.hooks.render(() => inside(page));
  }
  const find = (type: string) => nodes(open!.hooks.tree).find((node) => node.type === type);
  return {
    reads,
    routes,
    render,
    find,
    form: () => find("TallyForm")?.props,
    text: () => find("Text")?.props.children ?? null,
    waitLong: () => {
      timers.forEach((run) => run());
      open!.hooks.render();
    },
    ready: async () => {
      render();
      await settleUI();
      await settleUI();
      render();
    },
    release: () => gate.resolve(),
    lateWrites: () => lateWrites + open!.hooks.lateWrites,
    unmount: () => open!.hooks.unmount(),
    /** Only the state of the open form draws again, not the page around it. */
    redraw: () => open!.hooks.render(),
    change: (kind: string) => {
      if (kind === "vault") vault = "other-book";
      if (kind === "account") account = "other-account";
      if (kind === "install") install = "other-phone";
      if (kind === "route") id = "other";
      if (kind === "unmount") open!.hooks.unmount();
    },
  };
}

async function main() {
  let checks = 0;
  // Handed over: the form is there at once, and the page reads nothing before it.
  const tapped = fixture({ handed: tally() });
  tapped.render();
  assert.equal(tapped.form()!.first.entry.id, "old");
  assert.equal(tapped.form()!.first.person.name, "Karim Ahmadi");
  assert.equal(tapped.form()!.mode, "edit");
  assert.equal(tapped.form()!.vaultId, "book");
  assert.deepEqual(tapped.reads, []);
  tapped.form()!.onClose();
  assert.deepEqual(tapped.routes, ["back"]);
  tapped.unmount();
  checks++;

  // Opened without a row, from a notification for example: the header stands, a
  // placeholder only comes when it takes long, and the header is the one of the form.
  const good = fixture();
  good.render();
  assert.equal(good.form(), undefined);
  const header = good.find("FormHeader")!.props;
  assert.deepEqual([header.title, header.way], [say("editTitle"), "close"]);
  assert.equal(good.find("LoadingSkeleton"), undefined, "no flash of a placeholder");
  good.waitLong();
  assert.ok(good.find("LoadingSkeleton"));
  await good.ready();
  assert.equal(good.form()!.first.entry.id, "old");
  assert.equal(good.form()!.first.person.id, "karim");
  assert.equal(good.form()!.first.read, true);
  assert.deepEqual(
    good.reads.find((read) => read[0] === "relationship"),
    ["relationship", "r-karim", "book"],
    "a tally of another book is not opened",
  );
  assert.deepEqual(
    good.reads.find((read) => read[0] === "currencies"),
    ["currencies", "book", "karim"],
  );
  good.unmount();
  checks++;

  // A tally of a shared account opens in the same form.
  const shared = fixture({ entry: null, shared: tally({ tab: meta({ status: "pending" }) }) });
  await shared.ready();
  assert.equal(shared.form()!.first.link.tab_id, "tab");
  shared.unmount();
  checks++;

  // Every way in has its own title, also while it is read. An unknown one is an edit.
  for (const [mode, title] of [
    ["edit", "editTitle"],
    ["again", "recordAgain"],
    ["correction", "recordCorrection"],
    ["request", "askCorrect"],
    [undefined, "editTitle"],
    ["remove", "editTitle"],
  ] as const) {
    const f = fixture({ mode });
    f.render();
    assert.equal(f.find("FormHeader")!.props.title, say(title));
    await f.ready();
    assert.equal(f.form()!.mode, mode === undefined || mode === "remove" ? "edit" : mode);
    f.unmount();
    checks++;
  }

  // What can't be changed here says where, on the first frame when it was handed over.
  for (const [name, options, text] of [
    ["missing", { entry: null }, "entry.notFound"],
    ["customer removed", { archived: true }, "entry.notFound"],
    ["no book", { book: null }, "entry.notFound"],
    ["not readable", { fails: true }, say("failed")],
    ["transfer", { entry: tally({ transfer_id: "paired" }) }, transferCopy.en.reverseHint],
    ["bill", { entry: tally({ bill_balance: 1 }) }, billBookCopy.en.editBalance],
    ["hawala", { entry: tally({ hawala_id: "hawala" }) }, "entry.hawalaLocked"],
  ] as const) {
    const f = fixture(options);
    await f.ready();
    assert.equal(f.form(), undefined, name);
    assert.equal(f.text(), text, name);
    f.find("FormHeader")!.props.onPress();
    assert.deepEqual(f.routes, ["back"]);
    f.unmount();
    if ("entry" in options && options.entry) {
      const g = fixture({ ...options, handed: options.entry });
      g.render();
      assert.equal(g.text(), text, `${name}: no form flashes first`);
      g.unmount();
    }
    checks++;
  }
  // A transfer that was undone can be recorded again.
  const transfer = fixture({ entry: tally({ transfer_id: "paired" }), mode: "again" });
  await transfer.ready();
  assert.ok(transfer.form());
  transfer.unmount();

  // A form of Record again that was begun opens as it was left. A broken one doesn't.
  const now = tallyForm.fieldsOf(
    tally(),
    { id: "farid", name: "Farid" },
    { text: "tea", bill: "" },
  );
  for (const [mode, kept, draft] of [
    ["again", { now, stock: [] }, { now, stock: [] }],
    ["again", { now }, { now, stock: undefined }],
    ["again", { now: { ...now, side: "left" } }, null],
    ["again", null, null],
    ["edit", { now }, null],
  ] as const) {
    const f = fixture({ handed: tally(), mode, kept });
    f.render();
    assert.deepEqual(f.form()!.draft, draft);
    f.unmount();
    checks++;
  }

  // Late reads never open a form of another tally, book, account or phone.
  for (const stage of STAGES)
    for (const change of ["vault", "account", "install", "route", "unmount"]) {
      const f = fixture({ stage });
      f.render();
      await settleUI();
      f.change(change);
      if (change === "route") f.render();
      const { length } = f.reads;
      f.release();
      await settleUI();
      await settleUI();
      if (change === "route") {
        f.render();
        assert.equal(f.form()?.first.entry.id, "other", `${stage}: the new tally, not the old one`);
      } else if (change !== "unmount") {
        f.redraw();
        assert.equal(f.form(), undefined, `${stage}/${change}: no form of what was left`);
        assert.equal(f.text(), null, `${stage}/${change}: and nothing is said about it`);
      }
      assert.ok(f.reads.length >= length);
      assert.equal(f.lateWrites(), 0, `${stage}/${change}`);
      if (change !== "unmount") f.unmount();
      checks++;
    }
  console.log(`entry-edit-loader selftest: ${checks} cases passed`);
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
