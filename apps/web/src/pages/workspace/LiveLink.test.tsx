import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ToastProvider } from "../../components/Toast";
import { I18nProvider, type Lang } from "../../lib/i18n";
import type { LiveLinkResult } from "../../lib/live-link";
import { liveLinkText, type LiveLinkKey } from "../../../../mobile/lib/live-link-copy";
import {
  linkAnswer,
  linkDesk,
  startLink,
  type LinkBusy,
  type LinkClient,
  type LinkMemory,
} from "../../../../mobile/lib/live-link-view";
import { LiveLink, LiveLinkBody, liveLinkMessage } from "./LiveLink";
import { PersonPane } from "./PersonPane";
import { book, customer } from "./tally-fixture";

const langs: Lang[] = ["en", "fa", "ps"];
const URL = "https://kaata.af/v3/live/" + "a".repeat(32);
const sent = { requestId: "r", attempt: { requestId: "r", expectedGeneration: 1 } };
const good = (more: object = {}): LiveLinkResult => ({
  ...sent,
  ok: true,
  url: URL,
  waiting: 0,
  active: true,
  showNotes: false,
  generation: 1,
  ...more,
});
const bad = (
  reason: Extract<LiveLinkResult, { ok: false }>["reason"],
  more: object = {},
): LiveLinkResult => ({ ...sent, ok: false, reason, waiting: 0, cached: null, ...more });
const after = (...results: LiveLinkResult[]) =>
  results.reduce((memory, result) => linkAnswer(memory, result), startLink(null, false));

function draw(
  memory: LinkMemory,
  {
    lang = "en",
    busy = null,
    linksOn = true,
  }: { lang?: Lang; busy?: LinkBusy | null; linksOn?: boolean } = {},
) {
  const none = () => {};
  const html = renderToStaticMarkup(
    <I18nProvider initial={lang}>
      <LiveLinkBody
        memory={memory}
        busy={busy}
        linksOn={linksOn}
        name="Aziz"
        copied={false}
        manual=""
        canShare
        onSend={none}
        onAsk={none}
        onHideNotes={none}
        onAgain={none}
      />
    </I18nProvider>,
  );
  const says = (key: LiveLinkKey) =>
    html.includes(
      liveLinkText(lang, key, { name: "\u2068Aziz\u2069", count: String(memory.waiting) }),
    );
  /** Whether the button with this word can be pressed, or null without one. */
  const can = (key: LiveLinkKey) => {
    const word = liveLinkText(lang, key);
    const found = [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].find((match) =>
      match[2].endsWith(word),
    );
    return found ? !/\bdisabled\b/.test(found[1]) : null;
  };
  return { html, says, can };
}

test("the button stands on its own and asks nobody before it is pressed", () => {
  for (const lang of langs) {
    const html = renderToStaticMarkup(
      <I18nProvider initial={lang}>
        <LiveLink ledger={book()} person={customer()} />
      </I18nProvider>,
    );
    assert.ok(html.includes(liveLinkText(lang, "name")));
    assert.doesNotMatch(html, /<dialog/);
  }
});

test("the customer page allows stopping a link even with no tallies, phone or connection", () => {
  const noop = () => {};
  for (const shared of [false, true]) {
    const person = customer(shared ? { read_only: true, read_only_reason: "shared_tab" } : {});
    for (const limited of [false, true]) {
      const ledger = book({
        people: [person],
        visibility: { own_entries_only: limited, hide_totals: limited, hide_members: false },
      });
      const html = renderToStaticMarkup(
        <I18nProvider initial="en">
          <ToastProvider>
            <PersonPane
              ledger={ledger}
              person={person}
              balances={[]}
              entries={[]}
              ready={false}
              unsent
              canRecordShared={false}
              canWrite={false}
              canAmend={false}
              canEditPeople={false}
              canEditNote={false}
              canConfigure={false}
              canStartShared={false}
              sharedRefreshVersion={0}
              onBack={noop}
              onNewEntry={noop}
              onExport={noop}
              onAssignGroups={noop}
              onPendingChange={noop}
              onNoteSettled={noop}
              onChanged={async () => {}}
              onRemoved={noop}
            />
          </ToastProvider>
        </I18nProvider>,
      );
      assert.equal(html.split("Live link</button>").length - 1, limited ? 0 : 1);
    }
  }
});

test("every state says what is true and offers only what works", () => {
  for (const lang of langs) {
    const first = draw(startLink(null, false), { lang });
    assert.ok(first.says("loading") && !first.says("make"));

    const never = draw(after(good({ active: false, url: null, generation: 0 })), { lang });
    for (const key of ["factNew", "factWho", "factOff"] as const) assert.ok(never.says(key), key);
    assert.equal(never.can("make"), true);

    const on = draw(after(good()), { lang });
    assert.ok(on.says("isOn") && on.says("isOnSays") && on.says("notesOff"));
    for (const key of ["sendWhatsApp", "copy", "others", "renew", "off"] as const)
      assert.equal(on.can(key), true, key);
    assert.ok(!on.html.includes(URL), "the address itself isn't on the page");
    assert.doesNotMatch(on.html, /<a |checked=""/);
    const notes = draw(after(good({ showNotes: true })), { lang });
    assert.ok(notes.says("notesOn") && /checked=""/.test(notes.html));

    const elsewhere = draw(after(good(), good({ active: false, url: null, generation: 2 })), {
      lang,
    });
    assert.ok(elsewhere.says("isOff") && elsewhere.says("elsewhere"));
    assert.equal(elsewhere.can("makeNew"), true);

    const cached = { active: true, showNotes: true, generation: 1 };
    const waiting = draw(after(good(), bad("not_synced", { waiting: 3, cached })), { lang });
    assert.ok(waiting.says("waitingMany") && waiting.says("waitingSend"));
    assert.equal(waiting.can("copy"), false);
    assert.equal(waiting.can("off"), true, "switching off never waits");
    assert.match(waiting.html, /<input(?![^>]*disabled)[^>]*checked/, "nor does hiding the notes");

    const offline = draw(after(good(), bad("needs_internet")), { lang });
    assert.ok(offline.says("offlineOn") && offline.says("isOn") && offline.says("tryAgain"));
    assert.ok(draw(after(bad("sign_in_needed")), { lang }).says("signIn"));
    const barred = draw(after(bad("not_allowed")), { lang });
    assert.ok(barred.says("barred") && barred.can("make") === null);
    const linksOff = draw(after(good({ active: false, url: null, generation: 0 })), {
      lang,
      linksOn: false,
    });
    assert.ok(linksOff.says("linksOff") && linksOff.can("make") === null);
    const disabled = draw(after(good()), { lang, linksOn: false });
    assert.ok(disabled.says("closedLinks") && disabled.can("off") && disabled.can("copy") === null);
    const closed = draw(after(good({ url: null })), { lang });
    assert.ok(closed.says("closed") && closed.can("off") && closed.can("copy") === null);
  }
  assert.equal(draw(after(good()), { busy: "copy" }).can("off"), false, "one thing at a time");
});

test("the message is in the language of the bill, with the address on its own line", () => {
  assert.equal(
    liveLinkMessage("fa", "whatsapp", "احمد", URL),
    `سلام احمد.\nاین لینک همیشه آخرین حساب شما را نشان می‌دهد:\n${URL}`,
  );
  assert.match(liveLinkMessage("en", "others", "Aziz", URL), /account of Aziz:\nhttps/);
});

test("the address is handed over once, and never after the dialog has gone", async () => {
  const calls: string[] = [];
  const answers: LiveLinkResult[] = [];
  const answer = (name: string) => async () => {
    calls.push(name);
    return answers.shift()!;
  };
  const client: LinkClient = {
    read: answer("read"),
    create: answer("create"),
    renew: answer("renew"),
    off: answer("off"),
    showNotes: answer("show"),
    hideNotes: answer("hide"),
  };
  const handed: string[] = [];
  const hand = async (url: string) => void handed.push(url);
  const desk = linkDesk(client, startLink(null, false), () => {});
  await desk.send("whatsapp", hand, true);
  assert.deepEqual(calls, [], "the loading dialog offers no decision");
  const inactive = good({ active: false, url: null, generation: 0 });
  answers.push(inactive);
  await desk.look();
  answers.push(good());
  await Promise.all([desk.send("whatsapp", hand, true), desk.send("whatsapp", hand, true)]);
  assert.deepEqual([calls, handed], [["read", "create"], [URL]], "a double click makes one link");

  // Somebody else was quicker: a fresh look, and the wish is not repeated.
  answers.push(bad("link_changed"), good({ generation: 4 }));
  await desk.change("renew", 1);
  assert.deepEqual(calls, ["read", "create", "renew", "read"]);
  assert.ok(desk.memory.changed && !desk.memory.look);
  await desk.send("copy", hand, false, 1);
  assert.equal(handed.length, 1, "a retained click reviewed an older address");
  await desk.send("copy", hand);
  assert.deepEqual(handed, [URL, URL], "the next explicit choice can use the refreshed address");

  const late = linkDesk(client, after(inactive), () => {});
  answers.push(good());
  const making = late.send("whatsapp", hand, true);
  late.leave();
  await making;
  assert.equal(handed.length, 2);
  await late.change("off");
  assert.equal(calls.at(-1), "create", "an old handler cannot change another customer's link");
});
