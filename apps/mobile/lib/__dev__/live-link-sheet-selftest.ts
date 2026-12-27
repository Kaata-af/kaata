// The live link's sheet as Karim meets it: what it says in every state, what can
// be pressed, and that no address leaves it that isn't true any more.
import assert from "node:assert/strict";
import { liveLinkCopy, type LiveLinkKey } from "../live-link-copy";
import { linkAnswer, linkView, startLink } from "../live-link-view";
import { liveLinkSheet, off, on, URL, URL2 } from "./live-link-sheet-fixture";
import { flattenStyle, nodes, settleUI, type UINode } from "./ui-fixture";

const locales = ["en", "fa", "ps"] as const;
const cachedOn = { active: true, showNotes: false, generation: 1 };

async function words() {
  const values = (text: string) => [...new Set(text.match(/\{\w+\}/g) ?? [])].sort();
  const keys = Object.keys(liveLinkCopy.en) as LiveLinkKey[];
  for (const lang of locales) {
    assert.deepEqual(Object.keys(liveLinkCopy[lang]), keys);
    for (const key of keys) {
      const text = liveLinkCopy[lang][key];
      const where = `${lang}, ${key}: ${text}`;
      assert.deepEqual(values(text), values(liveLinkCopy.en[key]), where);
      assert.equal(text, text.trim(), where);
      assert.doesNotMatch(text, /[—–]| {2}|\.\.\./, where);
      if (lang === "en")
        assert.doesNotMatch(text, /\b(entr(y|ies)|archive|revoke|disable|generation|void)\b/i, where);
      else assert.doesNotMatch(text, /[,;?]/, where);
      if (lang === "fa")
        assert.doesNotMatch(text, /[يك]|پیشین|اینترنت|تیلفون|لیست|لایو|زنده|آرشیف/, where);
      if (lang === "ps") assert.doesNotMatch(text, /پېرېدونک|انټرنټ|لیست|خاوند|لایو|آرشیف/, where);
    }
  }
}

async function neverMade() {
  for (const locale of locales) {
    const ui = liveLinkSheet({ locale });
    ui.draw();
    // The first frame already is the right one, and the look behind it is quiet.
    for (const key of ["name", "factNew", "factWho", "factOff", "make"] as const)
      assert.ok(ui.text.includes(ui.say(key)), key);
    const first = ui.text;
    assert.equal(ui.call.what, "read");
    await ui.call.answer({ ok: true });
    assert.equal(ui.text, first, "nothing jumps");
  }
  // Make and send in one go, in the language of the customer's bills.
  const ui = liveLinkSheet({ billLanguage: "ps" });
  ui.draw();
  await ui.call.answer({ ok: true });
  await ui.press(ui.say("make"));
  assert.equal(ui.call.what, "create");
  assert.equal(ui.call.review, 0);
  assert.ok(ui.find(ui.say("make"))!.loading);
  await ui.press(ui.say("make"), 0);
  assert.equal(ui.world.calls.filter((one) => one.what === "create").length, 1, "one tap");
  await ui.call.answer(on());
  assert.equal(ui.world.opened.length, 1);
  const sent = decodeURIComponent(ui.world.opened[0]);
  assert.ok(sent.startsWith("whatsapp://send?phone=+93700123456&text=سلام احمد."));
  assert.ok(sent.endsWith(`\n${URL}`));
  assert.ok(ui.text.includes(ui.say("isOn")));
  assert.deepEqual(ui.world.copied, []);

  // Without a number WhatsApp asks for the chat, without WhatsApp any app will do.
  const noPhone = liveLinkSheet({ phone: null });
  noPhone.draw();
  await noPhone.press(noPhone.say("make"));
  await noPhone.call.answer(on());
  assert.ok(noPhone.world.opened[0].startsWith("whatsapp://send?text="));
  const noApp = liveLinkSheet({ whatsApp: false });
  noApp.draw();
  await noApp.press(noApp.say("make"));
  await noApp.call.answer(on());
  assert.ok(noApp.world.shared[0].endsWith(`\n${URL}`));
}

async function active() {
  const ui = liveLinkSheet({ cached: cachedOn });
  ui.draw();
  const first = ui.text;
  assert.ok(first.includes(ui.say("isOn")) && first.includes(ui.say("off")));
  // Pressed before the address is there: it waits for the answer, then goes.
  await ui.press(ui.say("sendWhatsApp"));
  assert.equal(ui.call.what, "read");
  assert.equal(ui.world.opened.length, 0);
  const early = ui.world.calls[0];
  await ui.call.answer(on());
  assert.equal(ui.world.opened.length, 1);
  await early.answer({ ok: false, reason: "unavailable" });
  assert.equal(ui.text, first, "an overtaken look changes nothing");

  await ui.press(ui.say("copy"));
  assert.deepEqual(ui.world.copied, [URL], "only the address, nothing around it");
  assert.ok(ui.find(ui.say("copied")));
  await ui.pass(3000);
  assert.ok(ui.find(ui.say("copy")));
  await ui.press(ui.say("others"));
  assert.equal(ui.world.shared.at(-1), `${ui.say("messageOthers")}\n${URL}`);
  assert.equal(ui.world.opened.length, 1, "the address never opens by itself");
}

async function notes() {
  const ui = liveLinkSheet({ cached: cachedOn });
  ui.draw();
  await ui.call.answer(on());
  const isOn = () => nodes(ui.tree).find((node) => node.type === "Switch")!.props.value;
  assert.equal(isOn(), false);
  await ui.press("live-link-notes");
  assert.ok(ui.text.includes(ui.say("askNotesSays")), "says who reads them, later ones too");
  assert.equal(ui.call.what, "read", "asking sends nothing");
  // The second tap of a double tap doesn't answer.
  await ui.press(ui.say("yesNotes"), 0);
  assert.equal(ui.call.what, "read");
  await ui.press(ui.say("noNotes"));
  assert.equal(isOn(), false);
  await ui.press("live-link-notes");
  await ui.press(ui.say("yesNotes"));
  assert.deepEqual([ui.call.what, ui.call.review], ["notes_on", 1]);
  await ui.call.answer(on(2, { showNotes: true }));
  assert.equal(isOn(), true);
  assert.ok(ui.text.includes(ui.say("notesOn")));
  // Hiding asks nothing, and the switch tells the truth until it is done.
  await ui.press("live-link-notes");
  assert.equal(ui.call.what, "notes_off");
  assert.equal(isOn(), true);
  await ui.call.answer(on(3));
  assert.equal(isOn(), false);
}

async function newAddress() {
  const ui = liveLinkSheet({ cached: cachedOn });
  ui.draw();
  await ui.call.answer(on());
  await ui.press(ui.say("renew"));
  assert.ok(ui.text.includes(ui.say("askRenewSays")));
  assert.equal(ui.props.back.current(), true, "back leads out of the question");
  ui.draw();
  await ui.press(ui.say("renew"));
  await ui.press(ui.say("yesRenew"));
  assert.deepEqual([ui.call.what, ui.call.review], ["renew", 1]);
  await ui.call.answer(on(2, { url: URL2 }));
  assert.ok(ui.text.includes(ui.say("renewed")));
  assert.equal(ui.world.opened.length + ui.world.shared.length, 0);
  await ui.press(ui.say("copy"));
  assert.deepEqual(ui.world.copied, [URL2]);
}

async function turnOff() {
  const ui = liveLinkSheet({ cached: cachedOn });
  ui.draw();
  await ui.call.answer(on());
  await ui.press(ui.say("off"));
  assert.ok(ui.text.includes(ui.say("askOffSays")));
  await ui.press(ui.say("yesOff"));
  assert.equal(ui.call.what, "off");
  // The answer is lost: the link may still be open, and the sheet says so.
  await ui.call.answer({ ok: false, reason: "needs_internet", requestId: "same", cached: cachedOn });
  assert.ok(ui.text.includes(ui.say("stillOn")) && ui.text.includes(ui.say("isOn")));
  await ui.press(ui.say("off"));
  await ui.press(ui.say("yesOff"));
  assert.equal(ui.call.review, "same", "the same wish, not a second one");
  await ui.call.answer(off());
  assert.ok(ui.text.includes(ui.say("isOff")) && !ui.text.includes(ui.say("elsewhere")));
  assert.equal(ui.find(ui.say("copy")), null);
  await ui.press(ui.say("makeNew"));
  assert.deepEqual([ui.call.what, ui.call.review], ["create", 2]);
  await ui.call.answer(on(3, { url: URL2 }));
  assert.ok(decodeURIComponent(ui.world.opened[0]).endsWith(URL2));
}

async function offElsewhere() {
  const ui = liveLinkSheet({ cached: cachedOn });
  ui.draw();
  await ui.call.answer(off());
  assert.ok(ui.text.includes(ui.say("isOff")) && ui.text.includes(ui.say("elsewhere")));
  await ui.pass(1);
  ui.world.active!("active");
  await settleUI();
  await ui.call.answer(off());
  assert.ok(ui.text.includes(ui.say("elsewhere")), "it stays until something is done");
}

async function waiting() {
  for (const cached of [null, cachedOn]) {
    const ui = liveLinkSheet({ cached, locale: "en" });
    ui.draw();
    const waits = { ok: false, reason: "not_synced" as const, waiting: 3, cached };
    await ui.call.answer(waits);
    assert.ok(ui.text.includes("3 tallies are not sent yet"));
    assert.ok(ui.text.includes(ui.say(cached ? "waitingSend" : "waitingMake")));
    assert.equal(ui.world.syncs, 1, "it sends them");
    const main = ui.say(cached ? "sendWhatsApp" : "make");
    assert.ok(ui.find(main)!.off);
    if (cached) {
      // Closing and hiding never wait for anything.
      assert.equal(ui.find(ui.say("off"))!.off, false);
      assert.ok(ui.find(ui.say("copy"))!.off && ui.find(ui.say("renew"))!.off);
      assert.ok(ui.find("live-link-notes")!.off);
    }
    const before = ui.world.calls.length;
    await ui.pass(5000);
    assert.equal(ui.world.calls.length, before + 1, "it looks again by itself");
    await ui.call.answer(cached ? on() : { ok: true });
    assert.equal(ui.find(main)!.off, false);
    assert.ok(!ui.text.includes("not sent yet"));
    assert.equal(ui.world.opened.length, 0, "and sends nothing by itself");
    await ui.pass(20000);
    assert.equal(ui.world.calls.length, before + 1, "then it is quiet");
  }
  const notesOn = { active: true, showNotes: true, generation: 4 };
  const ui = liveLinkSheet({ cached: notesOn });
  ui.draw();
  await ui.call.answer({ ok: false, reason: "not_synced", waiting: 1, cached: notesOn });
  assert.ok(ui.text.includes(ui.say("waitingOne")));
  assert.equal(ui.find("live-link-notes")!.off, false);
  await ui.press("live-link-notes");
  assert.equal(ui.call.what, "notes_off");
  await ui.call.answer(on(5, { url: null }));
  assert.equal(ui.call.what, "read", "zero waiting tallies can still mean a pending change");
  await ui.call.answer({ ok: false, reason: "not_synced", waiting: 0, cached: ui.world.cached });
  assert.ok(ui.text.includes(ui.say("waitingChange")));
  assert.equal(ui.find(ui.say("copy"))!.off, true);
  assert.equal(ui.find(ui.say("off"))!.off, false);
}

async function noInternet() {
  const fresh = liveLinkSheet();
  fresh.draw();
  await fresh.press(fresh.say("make"));
  await fresh.call.answer({ ok: false, reason: "needs_internet" });
  assert.ok(fresh.text.includes(fresh.say("offlineMake")));
  // The answer may have been lost on the way back: the same wish goes again.
  await fresh.press(fresh.say("make"));
  assert.deepEqual(fresh.call.review, { requestId: "r1", expectedGeneration: 0 });
  await fresh.call.answer(on());
  assert.equal(fresh.world.opened.length, 1);

  const ui = liveLinkSheet({ cached: cachedOn });
  ui.world.online = false;
  ui.draw();
  await ui.call.answer({ ok: false, reason: "needs_internet", cached: cachedOn });
  assert.ok(ui.text.includes(ui.say("offlineOn")) && ui.text.includes(ui.say("isOn")));
  const calls = ui.world.calls.length;
  ui.world.online = true;
  ui.draw();
  assert.equal(ui.world.calls.length, calls + 1, "back online, it looks by itself");
  await ui.call.answer(on());
  assert.ok(!ui.text.includes(ui.say("offline")));
  await ui.press(ui.say("copy"));
  assert.deepEqual(ui.world.copied, [URL]);
}

async function changedByOthers() {
  const ui = liveLinkSheet({ cached: cachedOn });
  ui.draw();
  await ui.call.answer(on());
  await ui.press("live-link-notes");
  await ui.press(ui.say("yesNotes"));
  await ui.call.answer({ ok: false, reason: "link_changed", cached: { ...cachedOn, generation: 5 } });
  assert.equal(ui.call.what, "read", "a fresh look, and the wish isn't sent again");
  await ui.call.answer(on(5, { url: URL2 }));
  assert.ok(ui.text.includes(ui.say("changedSays")));
  assert.equal(ui.world.calls.filter((one) => one.what === "notes_on").length, 1);
  await ui.press("live-link-notes");
  await ui.press(ui.say("yesNotes"));
  assert.equal(ui.call.review, 5, "asked again, with what is shown now");
  await ui.call.answer(on(6, { url: URL2, showNotes: true }));
  assert.ok(!ui.text.includes(ui.say("changedSays")));

  // Somebody made one a moment earlier. It is shown, not sent.
  const make = liveLinkSheet();
  make.draw();
  await make.press(make.say("make"));
  await make.call.answer({ ok: false, reason: "link_changed", cached: cachedOn });
  await make.call.answer(on());
  assert.equal(make.world.opened.length, 0);
  assert.ok(make.text.includes(make.say("isOn")) && make.text.includes(make.say("changedSays")));
  await make.press(make.say("copy"));
  assert.deepEqual(make.world.copied, [URL], "an explicit new choice works after the refresh");

  // Sharing before the server replies must not reveal an unseen change of notes.
  const early = liveLinkSheet({ cached: cachedOn });
  early.draw();
  await early.press(early.say("sendWhatsApp"));
  await early.call.answer(on(2, { showNotes: true }));
  assert.equal(early.world.opened.length, 0);
  assert.ok(early.text.includes(early.say("notesOn")));
  await early.press(early.say("sendWhatsApp"));
  assert.equal(early.world.opened.length, 1);
}

async function noRightAndClosed() {
  const signedOut = liveLinkSheet();
  signedOut.draw();
  await signedOut.call.answer({ ok: false, reason: "sign_in_needed" });
  await signedOut.press(signedOut.say("signInButton"));
  assert.deepEqual(signedOut.world.log, ["sign in"]);

  const barred = liveLinkSheet({ cached: cachedOn });
  barred.draw();
  await barred.call.answer({ ok: false, reason: "not_allowed" });
  assert.ok(barred.text.includes(barred.say("barred")));
  assert.equal(barred.find(barred.say("copy")), null);

  const linksOff = liveLinkSheet({ linksOn: false });
  linksOff.draw();
  await settleUI();
  linksOff.draw();
  assert.ok(linksOff.text.includes(linksOff.say("linksOffSays")));
  assert.equal(linksOff.find(linksOff.say("make")), null);

  for (const linksOn of [true, false]) {
    const closed = liveLinkSheet({ cached: cachedOn, linksOn });
    closed.draw();
    await closed.call.answer(on(1, { url: null }));
    assert.ok(closed.text.includes(closed.say(linksOn ? "closedSays" : "closedLinks")));
    assert.equal(closed.find(closed.say("sendWhatsApp")), null);
    await closed.press(closed.say("off"));
    await closed.press(closed.say("yesOff"));
    assert.equal(closed.call.what, "off");
  }
}

async function leaving() {
  // Closed while the link is being made: nothing pops up over the next screen.
  const ui = liveLinkSheet();
  ui.draw();
  await ui.press(ui.say("make"));
  ui.draw({ visible: false });
  await ui.call.answer(on());
  assert.equal(ui.world.opened.length + ui.world.shared.length, 0);
  const gone = liveLinkSheet();
  gone.draw();
  const pending = gone.call;
  gone.hooks.unmount();
  await pending.answer(on());
  assert.equal(gone.hooks.lateWrites, 0);
  assert.equal(gone.world.timers.size, 0);
}

async function choosing() {
  for (const locale of locales) {
    const ui = liveLinkSheet({ locale, cached: cachedOn });
    ui.props.session.start = "choose";
    ui.draw();
    assert.equal(ui.world.calls.length, 0, "sending a bill asks the server nothing");
    for (const key of ["send", "bill", "billSays", "linkSays", "on"] as const)
      assert.ok(ui.text.includes(ui.say(key)), key);
    // Two quick taps on the share button choose nothing.
    await ui.press("live-link-choose-bill", 100);
    assert.deepEqual(ui.world.log, []);
    await ui.press("live-link-choose-name");
    assert.equal(ui.call.what, "read");
    assert.equal(ui.props.back.current(), true);
    ui.draw();
    await ui.press("live-link-choose-bill");
    assert.deepEqual(ui.world.log, ["bill"]);
    assert.equal(ui.props.back.current(), false, "then back closes the sheet");
  }
}

async function theSheet() {
  const ui = liveLinkSheet();
  let open: "choose" | "link" | null = "link";
  let target = ui.target;
  const log = ui.world.log;
  const draw = () =>
    ui.hooks.render(
      () =>
        ui.module.LiveLinkSheet({
          open,
          target,
          onSendBill: () => log.push("bill"),
          onSignIn: () => log.push("sign in"),
          onDismiss: () => {
            log.push("closed");
            open = null;
          },
        }) as unknown as UINode,
    );
  const steps = () => nodes(draw()).find((node) => node.type === ui.module.LiveLinkSteps)!;
  const first = steps();
  open = null;
  assert.equal(steps().props.session, first.props.session, "the content stays while it leaves");
  open = "choose";
  const second = steps();
  assert.equal(second.props.session.start, "choose");
  assert.notEqual(second.props.session.turn, first.props.session.turn, "a new opening is new");
  target = { ...target, relationshipId: "another" };
  assert.notEqual(steps().props.session.turn, second.props.session.turn, "so is another person");
  steps().props.onSendBill();
  assert.deepEqual(log, ["closed"], "the sheet goes first, then the bill opens");
  await ui.world.timers.forEach((one) => one.run());
  assert.deepEqual(log, ["closed", "bill"]);
}

/** What only the pure part can show: answers in the wrong order. */
async function order() {
  const answer = { requestId: null, attempt: null, waiting: 0 };
  const newer = linkAnswer(startLink(null), {
    ...answer,
    ...on(7),
    ok: true,
    url: URL,
    active: true,
    showNotes: false,
    generation: 7,
  });
  const older = linkAnswer(newer, {
    ...answer,
    ok: true,
    url: null,
    active: false,
    showNotes: false,
    generation: 6,
  });
  assert.equal(older, newer, "the newest generation stays");
  assert.equal(linkView(startLink(null, false)).face, "loading");
  assert.equal(linkView(startLink(null)).face, "new");
}

/** Everything that can be touched is big enough, and nothing is cut off. */
async function sizes() {
  const ui = liveLinkSheet({ cached: cachedOn, fontScale: 2 });
  ui.draw();
  await ui.call.answer({ ok: false, reason: "unavailable", cached: cachedOn });
  for (const node of nodes(ui.tree)) {
    if (node.type === "Text") assert.equal(node.props.numberOfLines, undefined);
    if (node.type !== "Pressable") continue;
    const style = node.props.style;
    const flat = flattenStyle(typeof style === "function" ? style({ pressed: false }) : style);
    assert.ok(flat.minHeight >= 44, JSON.stringify(node.props.testID));
  }
  await ui.press(ui.say("off"));
  const pair = nodes(ui.tree).find(
    (node) => flattenStyle(node.props.style)?.flexDirection === "column-reverse",
  );
  assert.ok(pair, "with large text the two answers stand under each other");
}

void (async () => {
  for (const test of [words, neverMade, active, notes, newAddress, turnOff, offElsewhere, waiting,
    noInternet, changedByOthers, noRightAndClosed, leaving, choosing, theSheet, order, sizes])
    try {
      await test();
    } catch (error) {
      console.error(`live link sheet: ${test.name}`);
      throw error;
    }
  console.log("live-link-sheet-selftest: ok");
})();
