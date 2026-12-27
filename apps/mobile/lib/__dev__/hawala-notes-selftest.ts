// What a customer reads beside a hawala: written offline, sent as it was,
// reworded by somebody else, and never at the cost of an amount.
import assert from "node:assert/strict";
import { savedHawalaNote, typeHawalaNote, translateHawalaNote } from "../hawala-notes";
import { hawala, last, people, phone, server, toNadia, vault } from "./hawala-offline-fixture";

const [karim, nadia] = people.map((person) => person.relationshipId);
const source = (input: ReturnType<typeof hawala>) => ({
  number: input.number,
  about: {
    sender: input.sender.name,
    recipient: input.recipient.name,
    sender_account: !!input.sender.relationship_id,
    recipient_account: !!input.recipient.relationship_id,
    destination: input.destination,
    district: input.district,
  },
});
const shown = (p: ReturnType<typeof phone>, relationship: string) =>
  p.sql
    .prepare("SELECT note FROM entries WHERE relationship_id=? AND is_deleted=0 ORDER BY rowid")
    .all(relationship)
    .map((row) => row.note as string);
const setLanguage = (p: ReturnType<typeof phone>, key: string, value: string) =>
  p.sql.prepare("INSERT INTO vault_settings VALUES(?,?,?)").run(vault, key, value);
const sentNotes = (net: ReturnType<typeof server>) =>
  last(net.posts) && JSON.parse(last(net.posts).body).events.map((e: any) => e.payload.note);

async function writtenOffline() {
  const net = server(),
    p = phone(net);
  setLanguage(p, "bill_language", "ps");
  setLanguage(p, "bill_language:" + people[0].id, "en");
  setLanguage(p, "bill_language:" + people[1].id, "ask");
  net.line = "offline";
  const input = hawala({ recipient: toNadia, district: "Injil" });
  await p.record(input);
  const english = `Hawala #${input.number} · From Karim’s account to Nadia’s account · Herat, Injil`;
  const pashto = `حواله #${input.number} · د Karim له حسابه د Nadia حساب ته · Herat، Injil`;
  assert.deepEqual([shown(p, karim), shown(p, nadia)], [[english], [pashto]]);
  net.line = "ok";
  await p.run();
  assert.deepEqual(sentNotes(net), [english, pashto], "It is signed as it was shown");
  await p.pullLedger();
  assert.deepEqual([shown(p, karim), shown(p, nadia)], [[english], [pashto]]);
}

async function ownWords() {
  const net = server(),
    p = phone(net);
  net.line = "offline";
  const input = hawala();
  const review = await p.client.reviewHawala(p.session, vault, input);
  const [key] = Object.keys(review.drafts);
  const start = review.drafts[key];
  const usual = savedHawalaNote(start, source(input));
  assert.ok(usual.startsWith("حواله #") && usual.includes("از حساب Karim"), usual);
  const typed = typeHawalaNote(start, usual + " برای عروسی", source(input));
  const text = savedHawalaNote(typed, source(input));
  await p.sync.recordHawala(p.session, vault, { ...review, notes: { [key]: text } });
  assert.deepEqual(shown(p, karim), [text]);
  assert.ok(text.endsWith("برای عروسی"));

  // Changing the hawala before it is sent keeps the words, and only those.
  const changed = { ...hawala(), number: input.number, destination: "Mazar" };
  const again = await p.client.reviewHawala(
    p.session,
    vault,
    changed,
    undefined,
    await p.row(input.id),
  );
  const next = savedHawalaNote(again.drafts[key], source(changed));
  assert.ok(next.includes("Mazar") && !next.includes("Herat") && next.endsWith("برای عروسی"), next);
  await p.sync.recordHawala(p.session, vault, { ...again, notes: { [key]: next } });
  assert.deepEqual(shown(p, karim), [next]);
  assert.equal(
    p.sql.prepare("SELECT COUNT(*) AS n FROM hawala_notes").get()!.n,
    1,
    "The replaced hawala leaves nothing behind",
  );
  net.line = "ok";
  await p.run();
  assert.deepEqual(sentNotes(net), [next]);
}

async function rewordedElsewhere() {
  const net = server(),
    p = phone(net);
  await p.record(hawala());
  const [{ target_id: entry }] = [...net.saved.values()][0].events;
  net.notes[entry] = "For Ahmad";
  const ledger = p.state.ledger;
  await p.run();
  assert.deepEqual(shown(p, karim), ["For Ahmad"]);
  assert.ok(p.state.ledger > ledger, "The open page shows it");
  const quiet = p.state.ledger;
  await p.run();
  assert.equal(p.state.ledger, quiet, "The same notes are not downloaded again");
  // The ledger's own copy has the first words, and comes again.
  await p.pullLedger();
  assert.deepEqual(shown(p, karim), ["For Ahmad"]);
  assert.deepEqual(p.balances(), [100, 0]);

  // A second phone gets the notes before the entries.
  const other = phone(net);
  await other.run();
  assert.deepEqual(shown(other, karim), []);
  await other.pullLedger();
  assert.deepEqual(shown(other, karim), ["For Ahmad"]);
  assert.deepEqual(other.balances(), [100, 0]);
}

async function rewordedHere() {
  const net = server(),
    p = phone(net);
  net.line = "offline";
  const input = hawala();
  await p.record(input);
  const { id } = p.sql.prepare("SELECT id FROM entries").get() as { id: string };
  assert.equal(await p.sync.readNoteEntry(p.session, vault, id), null, "It is not saved yet");
  net.line = "ok";
  await p.run();
  await p.pullLedger();
  const note = (await p.sync.readNoteEntry(p.session, vault, id))!;
  assert.deepEqual([note.name, note.language], ["Karim", "fa"]);
  assert.equal(note.details?.number, input.number);
  const english = savedHawalaNote(
    translateHawalaNote({ language: "fa", follows: "all", words: "" }, "en", source(input)),
    source(input),
  );
  net.line = "offline";
  await assert.rejects(p.sync.saveHawalaNote(p.session, vault, note, english), {
    code: "needsInternet",
  });
  assert.deepEqual(shown(p, karim), [note.note], "Nothing changes until the server has it");
  net.line = "portal";
  await assert.rejects(p.sync.saveHawalaNote(p.session, vault, note, english), { code: "storage" });
  net.line = "ok";
  await p.sync.saveHawalaNote(p.session, vault, note, english);
  assert.deepEqual([shown(p, karim), net.notes[id]], [[english], english]);

  // Somebody else was faster. Their words appear, and nothing is written over.
  net.notes[id] = "Theirs";
  const mine = (await p.sync.readNoteEntry(p.session, vault, id))!;
  await assert.rejects(p.sync.saveHawalaNote(p.session, vault, mine, "Mine"), { code: "stale" });
  assert.deepEqual([shown(p, karim), net.notes[id]], [["Theirs"], "Theirs"]);
  const now = (await p.sync.readNoteEntry(p.session, vault, id))!;
  await p.sync.saveHawalaNote(p.session, vault, now, "Mine");
  assert.deepEqual([shown(p, karim), net.notes[id]], [["Mine"], "Mine"]);

  p.state.role = "viewer";
  assert.equal(await p.sync.readNoteEntry(p.session, vault, id), null);
}

async function corrected() {
  const net = server(),
    p = phone(net);
  const input = hawala();
  const saved = await p.record(input);
  const { id } = p.sql.prepare("SELECT id FROM entries").get() as { id: string };
  const change = (action: "edit" | "cancel") => ({
    previous: saved,
    change: { id: crypto.randomUUID(), expected_revision: saved.revision, action, reason: "x" },
  });
  const note = async (action: "edit" | "cancel", next = input) =>
    Object.values((await p.client.reviewHawala(p.session, vault, next, change(action))).notes);
  const [cancelled] = await note("cancel");
  assert.ok(cancelled.startsWith("لغو حواله #") && cancelled.includes("از حساب Karim"), cancelled);
  const [edited] = await note("edit", { ...input, amount_minor: 20000 });
  assert.ok(edited.startsWith("اصلاح حواله #") && edited.includes("Herat"), edited);
  // Names that somebody took out don't come back with a correction.
  const read = (await p.sync.readNoteEntry(p.session, vault, id))!;
  await p.sync.saveHawalaNote(p.session, vault, read, "For the shop");
  assert.deepEqual(await note("cancel"), [`لغو حواله #${input.number} For the shop`]);
}

async function onlyWords() {
  const net = server(),
    p = phone(net);
  await p.record(hawala());
  for (const change of ["amount_afn=1", "type='payment'", "is_deleted=1", "note='Another'"])
    assert.throws(() => p.sql.exec("UPDATE entries SET " + change), /read-only/, change);
  assert.deepEqual(p.balances(), [100, 0]);
}

async function main() {
  await writtenOffline();
  await ownWords();
  await rewordedElsewhere();
  await rewordedHere();
  await corrected();
  await onlyWords();
  console.log(
    "PASS hawala notes: language, own words, offline, other phones, clashes, corrections",
  );
}
void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
