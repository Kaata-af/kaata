import assert from "node:assert/strict";
import {
  normalizeTallyNote,
  normalizeTallyNoteNumber,
  TALLY_NOTE_MAX_LENGTH,
} from "../tally-note-policy";
import type { TallyNote } from "../tally-notes";
import { editWords } from "./edit-words-fixture";
import {
  compileUI,
  deferred,
  flattenStyle,
  jsx,
  nodes,
  settleUI,
  uiHooks,
  type UINode,
} from "./ui-fixture";

async function main() {
  const hooks = uiHooks();
  const writes: unknown[][] = [];
  const notices: string[] = [];
  let notes: TallyNote[] = [
    {
      id: "note-1",
      note: "I took two bags",
      number: null,
      authorAccountId: "viewer",
      authorName: "Amina",
      createdAt: 123,
    },
  ];
  let current = true;
  let canAdd = true;
  let canRemove = false;
  let selecting = false;
  let isRTL = false;
  let scopeKey = "account";
  let refresh = () => {};
  let editRefusal: string | null = null;
  let writeGate: ReturnType<typeof deferred<void>> | null = null;
  let readGate: ReturnType<typeof deferred<typeof notes>> | null = null;
  const inLanguage = (name: "editText" | "actionLabel" | "actionAbout") =>
    (...args: unknown[]) =>
      (editWords(isRTL ? "fa" : "en") as any)[name](...args);
  const words = {
    editText: inLanguage("editText"),
    actionLabel: inLanguage("actionLabel"),
    actionAbout: inLanguage("actionAbout"),
  };
  const tokens = { radius: {}, icon: {}, space: {}, typography: {}, TOUCH_MIN: 44 };
  const bar = compileUI("../../components/RecordActions", {
    "@expo/vector-icons": { Ionicons: "Icon" },
    react: {},
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "react-native": { StyleSheet: { create: (styles: unknown) => styles } },
    "../lib/colors": { colors: {} },
    "../lib/direction": {},
    "../lib/edit-text": words,
    "../lib/record-view": require("../record-view"),
    "../lib/tokens": tokens,
  });
  const mocks: Record<string, unknown> = {
    "@expo/vector-icons": { Ionicons: "Icon" },
    "expo-router": {
      useIsFocused: () => current,
      useFocusEffect: (effect: () => () => void) => hooks.react.useEffect(effect, [effect]),
    },
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
    "react-native": {
      Keyboard: { dismiss: () => {} },
      KeyboardAvoidingView: "KeyboardAvoidingView",
      Platform: { OS: "ios" },
      Pressable: "Pressable",
      ScrollView: "ScrollView",
      StyleSheet: { create: (styles: unknown) => styles },
      Text: "Text",
      View: "View",
    },
    "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
    "../lib/colors": { colors: {} },
    "../lib/direction": {
      bidiIsolate: (value: string) => value,
      ltrIsolate: (value: string) => value,
      rowDir: (rtl: boolean) => ({ flexDirection: rtl ? "row-reverse" : "row" }),
      textDir: (rtl: boolean) => ({ writingDirection: rtl ? "rtl" : "ltr" }),
      useIsRTL: () => isRTL,
    },
    "../lib/fonts": { fonts: {}, sansLineHeight: () => 20 },
    "../lib/format": { formatTimestamp: (value: number) => `date:${value}` },
    "../lib/i18n": { t: (key: string, vars?: { name?: string }) => vars?.name ?? key },
    "../lib/ledger-events": {
      useLedgerRefresh: (_vault: string, reload: () => void) => (refresh = reload),
    },
    "../lib/tally-notes": {
      TALLY_NOTE_MAX_LENGTH,
      normalizeTallyNote,
      normalizeTallyNoteNumber,
      listTallyNotes: async (...scope: unknown[]) => {
        assert.deepEqual(scope, ["kaata", "customer"]);
        return readGate ? readGate.promise : notes;
      },
      addTallyNote: async (...args: [string, string, string, string?]) => {
        writes.push(args);
        const id = `new-${writes.length}`;
        if (writeGate) await writeGate.promise;
        notes = [
          {
            id,
            note: args[2],
            number: args[3] ?? null,
            authorAccountId: "viewer",
            authorName: "Viewer",
            createdAt: 456,
          },
          ...notes,
        ];
      },
      editTallyNote: async (...args: [string, string, string, string, string?]) => {
        writes.push(args);
        if (editRefusal) return { ok: false, reason: editRefusal };
        const id = `changed-${writes.length}`;
        notes = notes.map((note) =>
          note.id === args[2] ? { ...note, id, note: args[3], number: args[4] || null } : note,
        );
        return { ok: true, id };
      },
      removeTallyNote: async (...args: [string, string, string]) => {
        writes.push(args);
        if (writeGate) await writeGate.promise;
        notes = notes.filter(({ id }) => id !== args[2]);
      },
    },
    "../lib/edit-text": words,
    "../lib/tokens": tokens,
    "./EntrySaveBar": { EntrySaveBar: "EntrySaveBar" },
    "./RecordActions": { ...bar, RecordActions: "RecordActions" },
    "./Button": { Button: "Button" },
    "./ConfirmDialog": { ConfirmDialog: "ConfirmDialog" },
    "./FormField": { FormField: "FormField" },
    "./ProtectedModal": { ProtectedModal: "ProtectedModal" },
    "./SheetBackdrop": { SheetBackdrop: "SheetBackdrop" },
    "./Toast": { useToast: () => ({ push: (notice: string) => notices.push(notice) }) },
  };
  const { useTallyNotes } = compileUI("../../components/TallyNotes", mocks);
  // Every row keeps its own state for as long as its key stays, as on the page.
  const mounted = new Map<string, { Row: any; hooks: ReturnType<typeof uiHooks> }>();
  const drawRow = (key: string, props: Record<string, unknown>): UINode => {
    let row = mounted.get(key);
    if (!row) {
      const own = uiHooks();
      const { TallyNoteRow } = compileUI("../../components/TallyNotes", {
        ...mocks,
        react: own.react,
      });
      mounted.set(key, (row = { Row: TallyNoteRow, hooks: own }));
    }
    const { Row, hooks: own } = row;
    return own.render(() => Row(props));
  };
  let controller: any;
  const render = () =>
    hooks.render(() => {
      controller = useTallyNotes({
        vaultId: "kaata",
        personId: "customer",
        scopeKey,
        canAdd,
        canRemove,
        isCurrent: () => current,
      });
      return jsx("View", {
        children: [
          canAdd && jsx("Button", { label: "tallyNotes.add", onPress: controller.openComposer }),
          controller.failed && jsx("Button", { label: "common.retry", onPress: controller.reload }),
          ...controller.notes.map((note: TallyNote) =>
            drawRow(controller.rowKey(note.id), {
              note,
              canEdit: canAdd && canRemove,
              canRemove,
              busy: controller.busy,
              working: controller.working === note.id,
              deleted: controller.deleted.has(note.id),
              selecting,
              onAction: (row: TallyNote, action: string) =>
                action === "edit" ? controller.openEditor(row.id) : controller.openDelete(row.id),
              isScrolling: () => false,
            }),
          ),
          controller.dialogs,
        ],
      });
    });
  const find = (type: string) => nodes(hooks.tree).find((node) => node.type === type)!.props;
  const button = (label: string) =>
    nodes(hooks.tree).find((node) => node.type === "Button" && node.props.label === label)!.props;
  const byId = (id: string) => nodes(hooks.tree).find((node) => node.props.testID === id);
  const numberInput = () =>
    nodes(hooks.tree).find(
      (node) => node.type === "FormField" && node.props.label === "tallyNotes.numberLabel",
    )!.props;

  /** The bar of an opened note, or undefined. */
  const barOf = (id: string) => byId(`tally-note-bar-${id}`)?.props;
  const tap = (id: string) => {
    byId(`tally-note-open-${id}`)!.props.onPress();
    render();
  };
  const textOf = (id: string, text: string) =>
    nodes(byId(`tally-note-${id}`)).find((node) => node.props.children === text)!.props;

  render();
  await settleUI();
  render();
  assert.ok(byId("tally-note-note-1"));
  assert.match(JSON.stringify(hooks.tree), /Amina.*date:123/);
  // Somebody who may only look reads the whole note in the row, and can copy it.
  isRTL = true;
  render();
  assert.equal(byId("tally-note-open-note-1"), undefined, "nothing to open for a viewer");
  assert.equal(barOf("note-1"), undefined);
  const shownNote = textOf("note-1", "I took two bags");
  assert.equal(shownNote.selectable, true);
  assert.deepEqual(shownNote.style.at(-1), { writingDirection: "rtl" });
  assert.equal(shownNote.numberOfLines, undefined, "the whole note is always there");
  assert.notEqual(shownNote.allowFontScaling, false);
  assert.ok(!shownNote.maxFontSizeMultiplier);
  assert.ok(flattenStyle(shownNote.style).fontSize >= 16);

  // Whoever may change it opens it in its place: Edit at the start, Delete at the end.
  canRemove = true;
  for (const [rtl, edit, remove] of [
    [false, "Edit", "Delete"],
    [true, "ویرایش", "حذف"],
  ] as const) {
    isRTL = rtl;
    render();
    const closed = byId("tally-note-open-note-1")!.props;
    assert.deepEqual(closed.accessibilityState, { expanded: false });
    assert.equal(barOf("note-1"), undefined, "a closed note shows no buttons");
    tap("note-1");
    const open = byId("tally-note-open-note-1")!.props;
    assert.deepEqual(open.accessibilityState, { expanded: true });
    assert.equal(open.onLongPress, undefined, "a hold selects the text of an opened note");
    assert.equal(textOf("note-1", "I took two bags").selectable, true);
    const { start, end } = barOf("note-1")!;
    assert.deepEqual([start.label, end.label], [edit, remove]);
    assert.deepEqual([!!start.red, end.red], [false, true]);
    assert.ok(start.accessibilityLabel.includes("I took two bags"), "read out with its note");
    selecting = true;
    render();
    assert.equal(barOf("note-1"), undefined, "Selection mode has no open action");
    assert.equal(byId("tally-note-open-note-1"), undefined);
    selecting = false;
    render();
    tap("note-1");
    assert.equal(barOf("note-1"), undefined);
  }
  // Holding a closed note opens it too, as before.
  isRTL = false;
  render();
  byId("tally-note-open-note-1")!.props.onLongPress();
  render();
  assert.ok(barOf("note-1"));
  tap("note-1");
  canRemove = false;
  render();

  const openComposer = button("tallyNotes.add").onPress;
  openComposer();
  render();
  assert.equal(find("ProtectedModal").visible, true);
  assert.equal(button("tallyNotes.save").disabled, true);
  find("FormField").onChangeText("😀".repeat(501));
  render();
  assert.equal(button("tallyNotes.save").disabled, true);
  assert.equal(find("FormField").error, "tallyNotes.invalidText");
  find("FormField").onChangeText("😀".repeat(500));
  render();
  assert.equal(button("tallyNotes.save").disabled, false);
  find("FormField").onChangeText("  Record a bag for me  ");
  assert.equal(numberInput().calculatorPrecision, 6);
  numberInput().onChangeText("3.1234567");
  render();
  assert.equal(numberInput().error, "tallyNotes.invalidNumber");
  assert.equal(button("tallyNotes.save").disabled, true);
  numberInput().onChangeText("۱۲۳۴۵۶۷۸۹۰۱۲۳۴۵۶۷۸٫۰۰۰۰۰۱");
  render();
  writeGate = deferred<void>();
  button("tallyNotes.save").onPress();
  button("tallyNotes.save").onPress();
  assert.deepEqual(writes, [
    ["kaata", "customer", "Record a bag for me", "123456789012345678.000001"],
  ]);
  writeGate.resolve();
  await settleUI();
  render();
  assert.equal(find("ProtectedModal").visible, false);
  assert.match(JSON.stringify(byId("tally-note-new-1")), /123456789012345678\.000001/);

  openComposer();
  render();
  assert.equal(numberInput().value, "");
  find("FormField").onChangeText("Record a crate");
  render();
  const staleSave = button("tallyNotes.save").onPress;
  canAdd = false;
  canRemove = true;
  render();
  assert.equal(find("ProtectedModal").visible, false);
  staleSave();
  openComposer();
  render();
  assert.equal(find("ProtectedModal").visible, false);
  assert.equal(writes.length, 1, "A retired composer cannot write after a role change");
  tap("note-1");
  assert.equal(barOf("note-1")!.start, null, "without the right to write there is only Delete");
  barOf("note-1")!.end.onPress();
  render();
  assert.equal(find("ConfirmDialog").visible, true);
  assert.equal(find("ConfirmDialog").title, "Delete this note?");
  const staleConfirm = find("ConfirmDialog").onConfirm;
  canRemove = false;
  render();
  assert.equal(find("ConfirmDialog").visible, false);
  staleConfirm();
  assert.equal(writes.length, 1, "Role downgrade closes and guards a retained delete confirmation");
  canRemove = true;
  render();

  // Keep changes nothing. Then it is deleted and stays in its place until the next visit.
  tap("new-1");
  barOf("new-1")!.end.onPress();
  render();
  const kept = find("ConfirmDialog");
  kept.onCancel();
  render();
  assert.equal(find("ConfirmDialog").visible, false);
  kept.onConfirm();
  await settleUI();
  assert.equal(writes.length, 1, "Keep is an answer: the dialog can't delete any more");
  barOf("new-1")!.end.onPress();
  render();
  writeGate = deferred<void>();
  const confirm = find("ConfirmDialog").onConfirm;
  confirm();
  confirm();
  render();
  assert.equal(barOf("new-1")!.end.busy, true, "the button itself shows the work");
  assert.equal(barOf("note-1")!.end.busy, false);
  assert.equal(barOf("note-1")!.end.disabled, true, "one write at a time");
  assert.equal(barOf("new-1")!.end.word, undefined, "nothing says deleted before it is");
  writeGate.resolve();
  await settleUI();
  render();
  assert.deepEqual(writes.slice(1), [["kaata", "customer", "new-1"]]);
  const order = nodes(hooks.tree)
    .map((node) => node.props.testID)
    .filter((id) => /^tally-note-(new|note)-\d$/.test(id ?? ""));
  assert.deepEqual([...order].sort(), ["tally-note-new-1", "tally-note-note-1"], "it stays there");
  assert.deepEqual(barOf("new-1"), { ...barOf("new-1"), start: null, end: { word: "Deleted" } });
  assert.equal(
    byId("tally-note-open-new-1")!.props.accessibilityValue.text,
    "Deleted",
    "a screen reader hears it on the closed row too",
  );
  assert.equal(textOf("new-1", "Record a bag for me").style[1].textDecorationLine, "line-through");
  assert.deepEqual(notices, ["customerNote.saved"], "the row says it, no message on top");

  // Changing a note: the same form with what was written, and the row stays open.
  canAdd = true;
  render();
  barOf("note-1")!.start.onPress();
  render();
  assert.equal(find("ProtectedModal").visible, true);
  assert.match(JSON.stringify(find("ProtectedModal").children), /Edit note/);
  assert.equal(find("FormField").value, "I took two bags");
  assert.equal(numberInput().value, "");
  find("FormField").onChangeText("I took three bags");
  numberInput().onChangeText("3");
  render();
  editRefusal = "unavailable";
  button("tallyNotes.save").onPress();
  await settleUI();
  render();
  assert.equal(find("ProtectedModal").visible, true, "what was typed is not lost");
  assert.equal(find("FormField").value, "I took three bags");
  assert.equal(find("FormField").error, "entry.saveFailed");
  assert.ok(byId("tally-note-note-1"));
  editRefusal = null;
  button("tallyNotes.save").onPress();
  button("tallyNotes.save").onPress();
  await settleUI();
  render();
  assert.deepEqual(writes.slice(2), [
    ["kaata", "customer", "note-1", "I took three bags", "3"],
    ["kaata", "customer", "note-1", "I took three bags", "3"],
  ]);
  assert.equal(find("ProtectedModal").visible, false);
  assert.equal(byId("tally-note-note-1"), undefined);
  assert.ok(barOf("changed-4"), "the changed note is still open, with its buttons");
  assert.equal(controller.rowKey("changed-4"), "note-1", "it is the same row");
  barOf("changed-4")!.start.onPress();
  render();
  assert.equal(numberInput().value, "3");
  numberInput().onChangeText("");
  render();
  button("tallyNotes.save").onPress();
  await settleUI();
  render();
  assert.deepEqual(writes[4], ["kaata", "customer", "changed-4", "I took three bags", ""]);
  assert.equal(controller.rowKey("changed-5"), "note-1");

  canRemove = false;
  render();
  assert.equal(barOf("changed-5"), undefined, "without the right to remove it can't be changed");
  button("tallyNotes.add").onPress();
  render();
  staleSave();
  assert.equal(writes.length, 5, "A reopened composer rejects the previous draft's save action");
  assert.equal(find("FormField").value, "", "a new note starts empty");
  find("FormField").onChangeText("Record a crate");
  render();
  button("tallyNotes.save").onPress();
  await settleUI();
  render();
  assert.deepEqual(writes[5], ["kaata", "customer", "Record a crate", undefined]);

  const previousNotes = notes;
  readGate = deferred<typeof notes>();
  refresh();
  readGate.reject(new Error("could not read"));
  await settleUI();
  render();
  assert.ok(byId("tally-note-new-6"), "A failed refresh retains previously visible notes");
  readGate = null;
  await button("common.retry").onPress();
  render();

  // Another phone deletes the note while the question about it is open.
  canRemove = true;
  render();
  barOf("changed-5")!.end.onPress();
  render();
  assert.equal(find("ConfirmDialog").visible, true);
  const lateConfirm = find("ConfirmDialog").onConfirm;
  notes = notes.filter(({ id }) => id !== "changed-5");
  refresh();
  await settleUI();
  render();
  assert.equal(find("ConfirmDialog").visible, false);
  lateConfirm();
  await settleUI();
  assert.equal(writes.length, 6, "nothing is written about a note that is gone");
  button("tallyNotes.add").onPress();
  render();
  assert.equal(find("ProtectedModal").visible, true, "Remote deletion releases the question");

  const staleRead = deferred<typeof notes>();
  readGate = staleRead;
  refresh();
  notes = [];
  readGate = null;
  scopeKey = "another-account";
  render();
  staleRead.resolve(previousNotes);
  await settleUI();
  render();
  assert.equal(byId("tally-note-changed-5"), undefined, "An account switch discards old note reads");
  assert.equal(byId("tally-note-new-1"), undefined, "a deleted note leaves with the next visit");

  readGate = deferred<typeof notes>();
  refresh();
  current = false;
  hooks.unmount();
  readGate.resolve(notes);
  await settleUI();
  assert.equal(hooks.lateWrites, 0, "A departed person's late note read cannot repaint");
  console.log(
    "PASS tally notes UI: optional decimal, Unicode, edit and delete in the row, a deleted note keeps its place, retry and stale scope/role guards",
  );
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
