import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { DeviceContact } from "../contacts-sync";
import { compileUI, flattenStyle, jsx, nodes, settleUI, uiHooks } from "./ui-fixture";

const alias: DeviceContact = {
  id: "alias",
  name: "Uncle Omar",
  firstName: "Uncle",
  lastName: "Omar",
  phone: "۰۷۱۲۳۴۵۶۷۸",
};
const other = { ...alias, id: "australia", name: "Omar Abroad", phone: "+61412345678" };
const phoneMatch = require("../phone-match");
const merge = require("../contacts-merge");
const i18n = compileUI("../i18n", {
  "expo-localization": { getLocales: () => [] },
  "./db": {},
});

function testDrafts() {
  let vault: string | null = "kaata-a";
  let account: string | null = null;
  let session: string | null = null;
  let expire = () => {};
  const listeners = new Set<() => void>();
  const drafts = compileUI(
    "../person-draft",
    {
      "expo-crypto": { randomUUID },
      "./contacts-merge": merge,
      "./contacts-sync": compileUI("../contacts-sync", {
        "expo-contacts/legacy": {},
        "./phone-match": phoneMatch,
      }),
      "./customer-reference": compileUI("../customer-reference", {
        "./direction": { ltrIsolate: (value: string) => value },
      }),
      "./db-tx": {
        getActiveVaultIdSyncMaybe: () => vault,
        getAccountIdSync: () => account,
        getSessionAccountIdSync: () => session,
        onAccountIdentityChanged: (notify: () => void) => {
          listeners.add(notify);
          return () => listeners.delete(notify);
        },
      },
      "./digits": require("../digits"),
    },
    {
      setTimeout: (fn: () => void) => {
        expire = fn;
      },
      clearTimeout: () => {},
    },
  ) as typeof import("../person-draft");
  const blank = drafts.preparePersonDraft("  ")!;
  assert.equal(drafts.getPersonDraft(blank)?.firstName, "");
  const first = drafts.preparePersonDraft("  احمد خان  ")!;
  assert.equal(drafts.getPersonDraft(first)?.firstName, "احمد");
  assert.equal(drafts.getPersonDraft(first)?.lastName, "خان");
  const second = drafts.preparePersonDraft(alias)!;
  assert.match(second, /^[a-f0-9-]{36}$/i);
  assert.equal(drafts.getPersonDraft(first), null);
  drafts.clearPersonDraft(first);
  assert.equal(drafts.getPersonDraft(second)?.phone, alias.phone);
  vault = "different";
  assert.equal(drafts.getPersonDraft(second), null);
  vault = "kaata-a";
  account = "account";
  assert.equal(drafts.getPersonDraft(second), null);
  const third = drafts.preparePersonDraft("۰۷")!;
  assert.equal(drafts.getPersonDraft(third)?.phone, "۰۷");
  session = account;
  assert.equal(drafts.getPersonDraft(third), null);
  for (const notify of listeners) notify();
  assert.equal(listeners.size, 0);
  const last = drafts.preparePersonDraft("Phone contact")!;
  expire();
  assert.equal(drafts.getPersonDraft(last), null);
  assert.equal(listeners.size, 0);
  vault = null;
  assert.equal(drafts.preparePersonDraft(alias), undefined);
}

async function results(locale: "en" | "fa" | "ps") {
  i18n.setLocale(locale);
  const hooks = uiHooks();
  const react = { ...hooks.react, useDeferredValue: (q: string) => q };
  const native = {
    AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
    Text: "Text",
    Pressable: "Pressable",
    View: "View",
    StyleSheet: { create: (value: unknown) => value, hairlineWidth: 1 },
  };
  const requests: boolean[] = [];
  const contacts = compileUI("../use-device-contacts", {
    react,
    "react-native": native,
    "./contacts-sync": {
      readDeviceContacts: async ({ requestPermission }: { requestPermission: boolean }) => {
        requests.push(requestPermission);
        return {
          granted: requestPermission,
          canAskAgain: true,
          limited: requestPermission,
          contacts: requestPermission
            ? [
                alias,
                other,
                ...Array.from({ length: 12 }, (_, i) => ({
                  ...alias,
                  id: String(i),
                  name: "Contact " + i,
                  phone: null,
                })),
              ]
            : [],
        };
      },
    },
  });
  const { DeviceContactResults } = compileUI("../../components/DeviceContactResults", {
    react,
    "react-native": native,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "@expo/vector-icons": { Ionicons: "Icon" },
    "./InitialAvatar": { InitialAvatar: "Avatar" },
    "../lib/direction": compileUI("../direction", {
      react,
      "./i18n": i18n,
      "./bidi": require("../bidi"),
    }),
    "../lib/i18n": i18n,
    "../lib/colors": require("../colors"),
    "../lib/tokens": { radius: {}, space: {}, typography: {}, TOUCH_MIN: 44 },
    "../lib/search": require("../search"),
    "../lib/phone-match": phoneMatch,
    "../lib/contacts-merge": merge,
    "../lib/use-device-contacts": contacts,
  });
  const picks: (DeviceContact | string)[] = [];
  let enabled = false;
  const shownPersonIds = new Set<string>();
  const render = (query = "", directoryPhone?: string) =>
    hooks.render(() =>
      DeviceContactResults({
        enabled,
        query,
        directoryPhone,
        shownPersonIds,
        people: [{ id: "existing", name: "Mohammad", phone: "+93712345678" }],
        onPick: (contact: DeviceContact) => picks.push(contact),
        onExisting: (id: string) => picks.push(id),
      }),
    );
  const row = (label: string) =>
    nodes(hooks.tree).find((n) => n.props.accessibilityLabel?.includes(label));
  assert.equal(render(), null);
  assert.deepEqual(requests, []);
  enabled = true;
  render();
  await settleUI();
  render();
  assert.deepEqual(requests, [false], "Permission prompt requires a tap");
  const ask = row(i18n.t("personAdd.contacts.allow"))!;
  ask.props.onPress();
  ask.props.onPress();
  await settleUI();
  render();
  assert.deepEqual(requests, [false, true]);
  assert.ok(row(i18n.t("personAdd.contacts.manage")), "Limited access stays manageable");
  assert.ok(!row(alias.name), "Do not re-list existing customers at rest");
  assert.ok(!row("Contact 11"));
  nodes(hooks.tree)
    .find(
      (n) => n.type === "Pressable" && n.props.children.props?.children === i18n.t("common.more"),
    )!
    .props.onPress();
  hooks.render();
  assert.ok(row("Contact 11"));
  render("Uncle");
  const existing = row(alias.name)!;
  assert.ok(existing.props.accessibilityLabel.includes("Mohammad"));
  assert.equal(
    flattenStyle(existing.props.style({ pressed: false })).flexDirection,
    locale === "en" ? "row" : "row-reverse",
  );
  existing.props.onPress();
  assert.deepEqual(picks, ["existing"], "An alias opens the ledger instead of adding it again");
  render("۰۷۱۲۳۴۵۶۷۸", "+93712345678");
  assert.ok(row(alias.name), "A directory number cannot displace an existing ledger");
  render("+61412345678", "+61412345678");
  assert.ok(!row(other.name), "Hide a duplicate of an exact directory result");
  render("۱۲۳۴۵۶۷۸", "+93712345678");
  assert.ok(row(other.name), "A shared suffix with a directory result is not a match");
  shownPersonIds.add("existing");
  render("Omar");
  assert.ok(!row(alias.name), "An already visible customer is never duplicated");
  row(other.name)!.props.onPress();
  assert.deepEqual(picks, ["existing", other], "A shared suffix alone is not a match");
  render("۱۲۳۴۵۶۷۸");
  const retained = row(other.name)!.props.onPress;
  render("۱۲");
  assert.ok(!row(other.name), "Short number fragments must not match the whole phone book");
  enabled = false;
  assert.equal(render(), null);
  retained();
  ask.props.onPress();
  assert.equal(picks.length, 2);
  assert.equal(requests.length, 2);
  hooks.unmount();
}

async function run() {
  testDrafts();
  for (const locale of ["en", "fa", "ps"] as const) await results(locale);
  console.log(
    "PASS device contacts: private scoped handoff, permissions, aliases, phone identity, RTL",
  );
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
