// What somebody sees after taking customers off the list: the reason when one could not
// go, the fold with hidden customers, and the page "Removed from the list". Drawn by
// React itself. lib/__dev__/customer-removal-selftest.ts has the same on a real database.
import assert from "node:assert/strict";
import * as React from "react";
import type { RemovedPerson } from "../removed-people";
import type { PersonWithBalance } from "../types";
import { editWords } from "./edit-words-fixture";
import { installTinyDom, part, tinyNative } from "./tiny-dom";
import { compileUI, deferred, flattenStyle } from "./ui-fixture";

const { root, box } = installTinyDom();
const h = React.createElement;
const real = {
  react: React,
  "react/jsx-runtime": require("react/jsx-runtime"),
  "react-native": tinyNative,
};
const act = (work: () => unknown) => React.act(async () => void (await work()));
const words = (key: string, values?: Record<string, unknown>) =>
  values ? `${key}(${Object.values(values).join(", ")})` : key;
const amountText = (minor: number, code: string) => `${minor / 100} ${code}`;
const colors = require("../colors");
const tokens = compileUI("../tokens", {
  "./fonts": { fonts: {}, monoLineHeight: (n: number) => n, sansLineHeight: (n: number) => n },
});
let rtl = false;
const direction = {
  bidiIsolate: (text: string) => text,
  useIsRTL: () => rtl,
  rowDir: (right: boolean) => ({ flexDirection: right ? "row-reverse" : "row" }),
  textDir: (right: boolean) => ({ textAlign: right ? "right" : "left" }),
};

const customer = (id: string, extra: object = {}) =>
  ({
    id,
    name: id,
    phone: null,
    balance: 0,
    currency: "AFN",
    last_entry_at: 1,
    entry_count: 1,
    currency_balances: [],
    ...extra,
  }) as unknown as PersonWithBalance;

const scope = {
  vaultId: "v",
  accountId: "me",
  installId: "phone",
  epoch: 1,
  revision: 1,
  membership: "owner",
  canEditPerson: true,
};

async function reasons() {
  let outcome = "unavailable";
  const said: string[] = [];
  let changed = 0;
  let undo!: { run: () => Promise<boolean>; refusal: () => string };
  const copy = { editText: words, amountText };
  const removal = compileUI("../quick-removal", {
    "./currency": { getCurrentCurrencyCode: () => "AFN" },
    "./home-scope": { belongsToOpenKaata: () => true, currentAmounts: () => true },
    "./customer-removal": {
      prepareRemoval: async (ids: string[]) => ({
        ok: true,
        review: {
          scope,
          missing: [],
          needsConfirmation: outcome === "ask",
          people: ids.map((id) => ({ id, name: id, hidden: id === "linked" ? ["r"] : [] })),
        },
      }),
      undoRemoval: async () => ({ status: outcome, names: ["Karim"] }),
      confirmRemoval: async (review: any) =>
        outcome === "ok"
          ? { ok: true, token: { changes: review.people } }
          : { ok: false, reason: outcome, review },
    },
    "./deletions": {
      sayDeleted: (message: { text: string; undo: typeof undo }) => {
        said.push(message.text);
        undo = message.undo;
      },
    },
    "./direction": direction,
    "./edit-text": copy,
    "./hidden-shared-customers": {},
    "./i18n": { t: words },
    "./list-choices": {
      relationshipsOf: async (_vault: string, all: string[]) =>
        new Map(all.map((id) => [id, [id]])),
    },
    "./money": require("../money"),
    "./multi-currency-view": require("../multi-currency-view"),
    "./settled-customers": require("../settled-customers"),
  }) as typeof import("../quick-removal");
  const take = async (people: PersonWithBalance[]) => {
    said.length = 0;
    changed = 0;
    return removal.removeReviewed(people, scope, {
      current: () => true,
      onChanged: () => changed++,
    });
  };
  const empty = customer("empty", { last_entry_at: null, entry_count: 0 });
  const linked = customer("linked", { tab_id: "tab" });

  assert.deepEqual(await take([customer("a"), customer("b")]), {
    gone: [],
    left: ["a", "b"],
    problem: "failed",
  });
  assert.deepEqual([said, changed], [[], 0]);
  for (const [reason, problem] of [
    ["hawala_pending", "person.hawalaUnsent"],
    ["not_allowed", "entry.roleDenied"],
  ]) {
    outcome = reason;
    assert.deepEqual(await take([empty]), { gone: [], left: ["empty"], problem });
  }
  outcome = "ask";
  assert.equal((await take([empty])).prompt?.changed, false);
  outcome = "changed";
  assert.equal((await take([linked])).prompt?.changed, true);
  outcome = "ok";
  await take([linked]);
  assert.deepEqual(said, ["hidden(linked)"]);
  outcome = "partly";
  assert.equal(await undo.run(), false);
  assert.equal(undo.refusal(), "undoPartial(Karim)");
  outcome = "ok";
  await take([linked]);
  outcome = "superseded";
  assert.equal(await undo.run(), false);
  assert.equal(undo.refusal(), "undoNewer");
  const crowd = Array.from({ length: 9 }, (_, i) => customer(`c${i}`, { balance: 10 }));
  const question = (people: PersonWithBalance[]) =>
    removal.reviewQuestion({
      changed: false,
      review: {
        missing: [],
        people: people.map((p) => ({
          name: p.name,
          relationships: [
            { open: [{ currency: "AFN", balance: Number.isFinite(p.balance) ? p.balance : null }] },
          ],
        })),
      } as unknown as import("../customer-removal").RemovalReview,
    });
  const lines = question(crowd).description.split("\n");
  assert.equal(lines.length, 19);
  crowd.forEach((row, i) => assert.equal(lines[i * 2], row.name));
  const partial = customer("late", { balance: Number.NaN });
  assert.equal(question([partial]).description, "reviewUnknown(AFN)\nremoveBody(late)");
  for (const locale of ["fa", "ps"] as const) {
    const language = editWords(locale);
    Object.assign(copy, language);
    const open = ["AFN", "USD", "AUM", "AGM"].map((currency, i) => ({
      currency, balance: i % 2 ? -12.5 : 1512.5,
    }));
    for (const names of [["Omar"], ["کریم"], ["Omar", "کریم"]]) {
      const q = removal.reviewQuestion({
        changed: false,
        review: {
          missing: [],
          people: names.map((name) => ({ name, relationships: [{ open }] })),
        } as unknown as import("../customer-removal").RemovalReview,
      });
      const rows = q.description.split("\n");
      for (const name of names) {
        if (names.length > 1) assert.equal(rows.shift(), name);
        else assert.ok(q.title.includes(name));
        for (const { currency, balance } of open) {
          const amount = language.amountText(Math.abs(balance) * 100, currency);
          assert.match(amount, /^\u2066[^\u2069]+\u2069$/);
          assert.equal(
            rows.shift(),
            language.editText(balance > 0 ? "removeOwed" : "removeYouOwe", { amount }),
          );
        }
      }
      assert.equal(rows.length, 1, "the explanation follows the amounts on a new line");
    }
  }
}

async function hiddenFold() {
  const { HiddenCustomersSection } = compileUI("../../components/HiddenCustomersSection", {
    ...real,
    "@expo/vector-icons": { Ionicons: part("i") },
    "../lib/home-scope": { belongsToOpenKaata: () => true },
    "../lib/colors": colors,
    "../lib/direction": direction,
    "../lib/edit-text": { editText: words },
    "../lib/i18n": { t: words },
    "../lib/tokens": tokens,
    "./LoadingIndicator": { LoadingIndicator: part("spinner") },
  }) as typeof import("../../components/HiddenCustomersSection");
  const calls: string[] = [];
  const people = [customer("Zahra"), customer("Karim")];
  const show = (props: object = {}) =>
    act(() =>
      root.render(
        h(HiddenCustomersSection, {
          people,
          isShared: (person) => person.id === "Zahra",
          expanded: false,
          onToggle: () => calls.push("toggle"),
          onOpen: (person) => calls.push(`open ${person.id}`),
          onShow: (person) => calls.push(`show ${person.id}`),
          ...props,
        }),
      ),
    );
  await show({ people: [] });
  assert.equal(box.textContent, "", "Nobody hidden: nothing there");
  await show();
  const toggle = () => box.one("hidden-customers-toggle").props;
  assert.equal(box.textContent, "hiddenList2");
  assert.deepEqual(toggle().accessibilityState, { expanded: false, disabled: false });
  assert.deepEqual(toggle().accessibilityValue, { text: "2" });
  toggle().onPress();
  await show({ expanded: true });
  assert.equal(toggle().accessibilityState.expanded, true);
  assert.match(box.one("hidden-customer-Zahra").textContent, /Zahratab\.join\.titleshowAgain/);
  assert.match(box.one("hidden-customer-Karim").textContent, /Karimentry\.left\.settledshowAgain/);
  const button = box.one("show-customer-Karim").props;
  assert.equal(button.accessibilityLabel, "showAgain, Karim");
  assert.ok(flattenStyle(button.style({ pressed: false })).minHeight >= 44);
  assert.equal(flattenStyle(box.one("hidden-customer-Karim").props.style).flexWrap, "wrap");
  button.onPress();
  box.one("hidden-customer-Zahra").childNodes[0].props.onPress();
  assert.deepEqual(calls, ["toggle", "show Karim", "open Zahra"]);
  // While one comes back, the others wait, and the button keeps its size.
  await show({ expanded: true, busyId: "Karim" });
  assert.equal(box.one("show-customer-Karim").props.accessibilityState.busy, true);
  assert.equal(box.one("show-customer-Zahra").props.disabled, true);
  assert.match(box.one("show-customer-Karim").textContent, /showAgain/);
  rtl = true;
  await show({ expanded: true });
  assert.equal(
    flattenStyle(box.one("hidden-customer-Karim").props.style).flexDirection,
    "row-reverse",
  );
  rtl = false;
  await act(() => root.render(null));
}

async function removedPage() {
  let known: RemovedPerson[] | null = null;
  let answer = deferred<RemovedPerson[]>();
  let bringBack = deferred<void>();
  const brought: string[] = [];
  const toasts: string[] = [];
  let canAmend = true;
  let active = scope;
  const wrap = (people: RemovedPerson[], owner = active) =>
    ({scope: owner, people, amounts: "current"});
  let back = 0;
  class Role extends Error {}
  class Signing extends Error {}
  const { default: Page } = compileUI("../../app/vault/removed-people", {
    ...real,
    "react-native": {
      ...tinyNative,
      FlatList: ({ data, renderItem, keyExtractor }: any) =>
        data.map((item: any, index: number) =>
          h(React.Fragment, { key: keyExtractor(item) }, renderItem({ item, index })),
        ),
    },
    "expo-router": { useRouter: () => ({ back: () => back++ }) },
    "react-native-safe-area-context": { SafeAreaView: part("main") },
    "../../components/Button": {
      Button: (props: any) =>
        h(
          part("button"),
          { ...props, testID: props.accessibilityLabel ?? props.label },
          props.label,
        ),
    },
    "../../components/EmptyState": {
      EmptyState: ({ title, action }: any) => h("section", null, title, action),
    },
    "../../components/SettingsScreen": {
      ScreenHeader: ({ title }: any) => h("header", null, title),
    },
    "../../components/Toast": { useToast: () => ({ push: (text: string) => toasts.push(text) }) },
    "../../lib/colors": colors,
    "../../lib/db": {
      unarchivePerson: async (id: string) => {
        brought.push(id);
        await bringBack.promise;
      },
    },
    "../../lib/db-tx": { getActiveVaultIdSyncMaybe: () => "v" },
    "../../lib/design-tokens": { SETTINGS_ROW_PADDING_X: 16 },
    "../../lib/direction": direction,
    "../../lib/edit-text": { editText: words, amountText },
    "../../lib/event-log": { EventSigningUnavailableError: Signing, RoleGateRejectionError: Role },
    "../../lib/i18n": { t: words },
    "../../lib/money": require("../money"),
    "../../lib/removed-people": {
      rememberedRemoved: () => known && active === scope ? wrap(known) : null,
      currentRemovedList: (list: any) => list.scope === active,
      readRemovedList: async (owner: typeof scope) => wrap(await answer.promise, owner),
      restoreRemovedPerson: async (list: any, id: string) => {
        brought.push(id);
        await bringBack.promise;
        known = list.people.filter((person: RemovedPerson) => person.id !== id);
        return { ok: true, phoneTaken: id === "ali", list: wrap(known!) };
      },
    },
    "../../lib/home-scope": {
      useCustomerScope: () => active,
      belongsToOpenKaata: (owner: typeof scope) => owner === active,
      canRestorePerson: (owner: typeof scope, caps: any) =>
        owner === active && caps.resolved && caps.canEditPerson,
    },
    "../../lib/tokens": tokens,
    "../../lib/use-vault-role": { useActiveVaultWriteCaps: () => ({ resolved: true, canAmend: !canAmend, canEditPerson: canAmend }) },
  });
  const people: RemovedPerson[] = [
    {
      id: "karim",
      name: "Karim",
      archivedAt: Date.now(),
      entries: 2,
      open: [
        { currency: "AFN", balance: 5000 },
        { currency: "USD", balance: -20.5 },
      ],
    },
    { id: "ali", name: "Ali", archivedAt: Date.now() - 3 * 86_400_000, entries: 1, open: [] },
  ];
  const open = () => act(() => root.render(h(Page)));
  const close = () => act(() => root.render(null));

  // Settings knew the list: complete on the first frame, and the same after the read.
  known = people;
  // Drawn, but no effect and no answer yet.
  await open();
  const first = box.textContent;
  assert.match(first, /^removedList/);
  assert.equal(
    box.one("removed-person-karim").textContent,
    "Karimhome.tab.collect 5000 AFNhome.tab.pay 20.5 USD" +
      "peopleRemoved.removedAt(peopleRemoved.relative.justNow) · peopleRemoved.entryCount(2)bringBack",
  );
  assert.match(box.one("removed-person-ali").textContent, /daysAgo\(3\)\) · .*entryCount\.one/);
  await act(() => answer.resolve(people));
  assert.equal(box.textContent, first, "Nothing moves");

  // One at a time, and it leaves only when it is really back.
  const button = (name: string) => box.one(`bringBack, ${name}`).props;
  await act(() => {
    button("Karim").onPress();
    button("Karim").onPress();
    button("Ali").onPress();
  });
  assert.deepEqual(brought, ["karim"], "A second touch does nothing");
  assert.deepEqual([button("Karim").loading, button("Ali").disabled], [true, true]);
  assert.equal(box.all("removed-person-karim").length, 1);
  await act(() => bringBack.resolve());
  assert.equal(box.all("removed-person-karim").length, 0);
  assert.deepEqual(toasts, ["peopleRemoved.restoredToast(Karim)"]);
  assert.deepEqual(
    known.map((one) => one.id),
    ["ali"],
    "The next visit knows it too",
  );

  // It failed: the customer stays, with a reason.
  for (const [error, text] of [
    [new Role(), "projectionConflicts.toast.roleGate"],
    [new Signing(), "entry.signingUnavailable"],
    [new Error(), "peopleRemoved.restoreFailed"],
  ] as const) {
    bringBack = deferred();
    await act(() => button("Ali").onPress());
    await act(() => bringBack.reject(error));
    assert.equal(toasts.at(-1), text);
    assert.equal(box.all("removed-person-ali").length, 1);
    assert.equal(button("Ali").loading, false);
  }
  bringBack = deferred();
  await act(() => button("Ali").onPress());
  await act(() => bringBack.resolve());
  assert.equal(toasts.at(-1), "restoredWithoutPhone(Ali)");
  assert.match(box.textContent, /peopleRemoved\.empty/, "The last one leaves a page with a way on");
  await act(() => box.one("peopleRemoved.emptyCta").props.onPress());
  assert.equal(back, 1);
  await close();

  // Somebody who may only read: the list without buttons.
  known = people;
  canAmend = false;
  await open();
  assert.equal(box.all("bringBack, Ali").length, 0);
  assert.equal(box.all("removed-person-ali").length, 1);
  await close();

  // A late read must never put a different account's people back on screen.
  answer = deferred();
  await open();
  assert.equal(box.all("removed-person-ali").length, 1);
  const previous = answer;
  answer = deferred();
  active = { ...scope, epoch: 2, accountId: "other" };
  await open();
  assert.equal(box.all("removed-person-ali").length, 0);
  await act(() => previous.resolve(people));
  assert.equal(box.all("removed-person-ali").length, 0);
  await close();
  active = scope;

  // Opened without settings: quiet for a moment, not "nobody" and not a spinner.
  known = null;
  answer = deferred();
  await open();
  assert.equal(box.textContent, "removedList");
  await act(() => answer.reject(new Error("disk")));
  assert.match(box.textContent, /home\.loadFailed/);
  await close();
}

async function main() {
  const warn = console.warn;
  console.warn = () => {};
  await reasons();
  await hiddenFold();
  await removedPage();
  console.warn = warn;
  await act(() => root.unmount());
  console.log(
    "PASS customers off the list on the screen: reasons, all-or-none refusal, the hidden fold and the removed page",
  );
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
