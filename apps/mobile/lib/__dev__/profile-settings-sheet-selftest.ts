import assert from "node:assert/strict";
import { compileUI, flattenStyle, jsx, nodes, uiHooks } from "./ui-fixture";

// Keep the actual row geometry and identity styles in the fixture.
const settingsTokens = require("../design-tokens");
const settingsFonts = {
  sansMedium: "Vazirmatn_500Medium",
  sansSemi: "Vazirmatn_600SemiBold",
  sansRegular: "Vazirmatn_400Regular",
};
const settingsAtoms = compileUI("../../components/SettingsScreen", {
  "react/jsx-runtime": { jsx, jsxs: jsx },
  "react-native": {
    Pressable: "Pressable",
    Text: "Text",
    View: "View",
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 0.5 },
  },
  "@expo/vector-icons": { Ionicons: "Icon" },
  "../lib/colors": require("../colors"),
  "../lib/design-tokens": settingsTokens,
  "../lib/direction": {
    rowDir: (rtl: boolean) => ({ flexDirection: rtl ? "row-reverse" : "row" }),
    textDir: (rtl: boolean) => ({ textAlign: rtl ? "right" : "left" }),
    trackingSafe: () => ({}),
  },
  "../lib/fonts": { fonts: settingsFonts },
  "../lib/i18n": { t: (key: string) => key },
});

const identityHooks = uiHooks();
const identity = compileUI("../../components/ProfileIdentity", {
  react: identityHooks.react,
  "react/jsx-runtime": { jsx, jsxs: jsx },
  "react-native": {
    View: "View",
    Text: "Text",
    Image: "Image",
    StyleSheet: { create: (styles: unknown) => styles, hairlineWidth: 0.5 },
  },
  "../lib/colors": require("../colors"),
  "../lib/fonts": { fonts: settingsFonts },
  "./InitialAvatar": { InitialAvatar: "Avatar" },
});

function fixture({
  rtl = false,
  signedIn = true,
  solo = false,
  manageable = true,
  embedded = false,
} = {}) {
  const hooks = uiHooks();
  let account: string | null = signedIn ? "account-a" : null;
  let vault: string | null = manageable ? "vault-a" : null;
  let keyboardDismissed = 0;
  let goldRefreshes = 0;
  const actions: string[] = [];
  const props = {
    visible: true,
    embedded,
    bottomClearance: 92,
    localName: "Local shopkeeper",
    signedInUser: signedIn
      ? { id: "account-a", name: "Matee", email: "matee@example.invalid" }
      : null,
    activeAccountId: account,
    activeVaultId: vault as string | null,
    vaults: Array.from({ length: manageable ? 20 : 0 }, (_, i) => ({
      id: i === 0 ? "vault-a" : "vault-" + i,
      name: "Kaata " + i,
      archived: false,
      currency: "AFN",
    })),
    archivedCount: 2,
    shopModeEnabled: false,
    onDismiss: () => actions.push("close"),
    onOpenAccount: () => actions.push("account"),
    onSignOut: () => actions.push("sign-out"),
    onSelectVault: (id: string) => actions.push(id),
    onAddVault: () => actions.push("add"),
    onOpenArchived: () => actions.push("archived"),
    onManageCurrentKaata: () => actions.push("manage"),
    onToggleShopMode: () => actions.push("sync"),
  };
  const { ProfileSettingsSheet } = compileUI(
    "../../components/ProfileSettingsSheet",
    {
      "../lib/pro": {
        usePro: () => ({ account, active: false }),
        refreshPro: async () => goldRefreshes++,
      },
      "../lib/pro-copy": { proCopy: () => ({ title: "Kaata Gold", hint: "Photos and voice" }) },
      react: hooks.react,
      "react/jsx-runtime": { jsx, jsxs: jsx },
      "react-native": {
        Keyboard: { dismiss: () => keyboardDismissed++ },
        Image: "Image",
        Pressable: "Pressable",
        ScrollView: "ScrollView",
        Text: "Text",
        View: "View",
        Switch: "Switch",
        StyleSheet: { create: (styles: unknown) => styles },
      },
      "react-native-safe-area-context": { SafeAreaView: "SafeAreaView" },
      "@expo/vector-icons": { Ionicons: "Icon" },
      "expo-router": {
        useRouter: () => ({
          replace: (path: string) => actions.push(path),
          push: (path: string) => actions.push("push " + path),
        }),
      },
      "../lib/db-tx": { getAccountIdSync: () => account, getActiveVaultIdSyncMaybe: () => vault },
      "../lib/colors": require("../colors"),
      "../lib/design-tokens": require("../design-tokens"),
      "../lib/currency": { getCurrencySymbol: (code: string) => code },
      "../lib/direction": {
        useIsRTL: () => rtl,
        rowDir: () => ({ flexDirection: rtl ? "row-reverse" : "row" }),
        textDir: () => ({ textAlign: rtl ? "right" : "left" }),
      },
      "../lib/fonts": { fonts: {} },
      "../constants/env": { SOLO_STORE_MODE: solo },
      "../lib/i18n": { t: (key: string) => key },
      "../lib/use-vault-summary": { useMembersCount: () => 2 },
      "./ProfileIdentity": identity,
      "./SettingsScreen": {
        ScreenHeader: "ScreenHeader",
        NavRow: "NavRow",
        SectionGap: "Gap",
        SectionHeader: "SectionHeader",
      },
    },
    { __DEV__: false },
  );
  const render = () => hooks.render(() => ProfileSettingsSheet({ ...props }));
  const row = (label: string) =>
    nodes(hooks.tree).find((node) => node.type === "NavRow" && node.props.label === label)!;
  const shortcut = (label: string) =>
    nodes(hooks.tree).find(
      (node) => node.type === "Pressable" && node.props.accessibilityLabel === label,
    );
  render();
  return {
    hooks,
    props,
    actions,
    shortcut,
    render,
    row,
    get goldRefreshes() {
      return goldRefreshes;
    },
    get keyboardDismissed() {
      return keyboardDismissed;
    },
    setScope(nextAccount: string | null, nextVault: string | null) {
      account = props.activeAccountId = nextAccount;
      vault = props.activeVaultId = nextVault;
    },
    changeLiveScope() {
      account = "other-account";
      vault = "other-vault";
    },
  };
}

for (const rtl of [false, true]) {
  const form = fixture({ rtl });
  assert.equal(form.goldRefreshes, 1);
  form.render();
  assert.equal(form.goldRefreshes, 1, "an unchanged profile does not keep polling on render");
  const tree = form.hooks.tree;
  assert.equal(tree.type, "SafeAreaView", "profile is native-route content, with no custom Modal");
  assert.equal(flattenStyle(tree.props.style).flex, 1);
  const header = nodes(tree).find((node) => node.type === "ScreenHeader")!;
  assert.equal(header.props.title, "menu.title.profile");
  assert.equal(header.props.backLabel, "common.close");
  assert.equal(header.props.isRTL, rtl);
  const scroll = nodes(tree).find((node) => node.type === "ScrollView")!;
  assert.equal(flattenStyle(scroll.props.style).flex, 1);
  assert.equal(flattenStyle(scroll.props.style).minHeight, 0);
  assert.equal(flattenStyle(scroll.props.contentContainerStyle).paddingBottom, 24);
  assert.equal(scroll.props.scrollIndicatorInsets, undefined, "Modal has no tab bar");
  assert.equal(scroll.props.keyboardShouldPersistTaps, "handled");
  assert.ok(
    !nodes(scroll).includes(header),
    "the standard header stays above long scrolling content",
  );
  assert.ok(nodes(scroll).filter((node) => node.type === "NavRow").length >= 20);
  const shortcuts = nodes(scroll).find(
    (node) =>
      Array.isArray(node.props.children) &&
      node.props.children.includes(form.shortcut("peopleQr.myCode")),
  )!;
  assert.equal(flattenStyle(shortcuts.props.style).flexDirection, rtl ? "row-reverse" : "row");
  assert.equal(form.keyboardDismissed, 1);
  header.props.onBack();
  header.props.onBack();
  tree.props.onAccessibilityEscape();
  assert.deepEqual(form.actions, ["close"], "native close actions coalesce without a timer");
  form.hooks.unmount();
}

for (const rtl of [false, true])
  for (const signedIn of [false, true])
    for (const solo of [false, true])
      for (const manageable of [false, true]) {
        const form = fixture({ rtl, signedIn, solo, manageable });
        const scroll = nodes(form.hooks.tree).find((node) => node.type === "ScrollView")!;
        const sections = nodes(scroll).filter((node) =>
          ["NavRow", "Gap", "SectionHeader"].includes(node.type),
        );
        const notification = form.row("notificationSettings.title");
        assert.equal(
          form.row("friends.title"),
          undefined,
          "Friends is reached from Home navigation",
        );
        assert.equal(
          sections.filter(
            (node) => node.type === "NavRow" && node.props.label === "notificationSettings.title",
          ).length,
          1,
          "Profile settings provides exactly one global notification entry",
        );
        assert.equal(notification.props.hint, undefined, "Notifications remains a single-line row");
        const group = nodes(scroll).find(
          (node) =>
            node.type === "View" &&
            Array.isArray(node.props.children) &&
            node.props.children.includes(notification),
        )!;
        const backups = form.row("backups.title");
        assert.deepEqual(group.props.children, [notification, backups]);
        assert.equal(notification.props.isLast, undefined);
        assert.equal(backups.props.isLast, true);
        assert.ok(flattenStyle(group.props.style).borderRadius >= 12);
        assert.ok(flattenStyle(scroll.props.contentContainerStyle).gap >= 12);
        assert.equal(!!form.shortcut("peopleQr.myCode"), signedIn, "QR access requires sign-in");
        assert.equal(!!form.row("menu.thisKaata.settings"), manageable);
        assert.equal(!!form.row("menu.allKaatas.add"), !solo);
        assert.equal(!!form.row("menu.allKaatas.archived.view"), !solo);
        const row = settingsAtoms.NavRow(notification.props);
        const rowStyle = flattenStyle(row.props.style({ pressed: false }));
        assert.equal(rowStyle.alignItems, "center");
        assert.equal(rowStyle.flexDirection, rtl ? "row-reverse" : "row");
        assert.ok(rowStyle.minHeight >= 44, "Centering keeps the full native touch target");
        assert.equal(rowStyle.paddingVertical, settingsTokens.SETTINGS_ROW_PADDING_Y);
        assert.equal(
          rowStyle.transform,
          undefined,
          "The row is not visually nudged off its hit area",
        );
        const label = nodes(row).find((node) => node.type === "Text")!;
        const labelStyle = flattenStyle(label.props.style);
        assert.equal(label.props.numberOfLines, 1);
        assert.equal(labelStyle.fontSize, settingsTokens.SETTINGS_ROW_LABEL_FONT_SIZE);
        assert.equal(labelStyle.fontFamily, settingsFonts.sansMedium);
        assert.equal(labelStyle.transform, undefined, "Font glyphs need no centering offset");
        assert.equal(labelStyle.lineHeight, undefined, "Natural font metrics remain unclipped");
        assert.equal(rowStyle.height, undefined, "Rows can grow with accessibility text size");
        assert.equal(rowStyle.marginTop, undefined, "Equal spacing is supplied by the card group");
        form.hooks.unmount();
      }

for (const [label, expected] of [
  ["menu.account.settings", "account"],
  ["menu.account.signOut", "sign-out"],
  ["Kaata Gold", "/pro"],
  ["menu.thisKaata.settings", "manage"],
  ["menu.allKaatas.add", "add"],
  ["notificationSettings.title", "/notification-settings"],
  ["backups.title", "/backups"],
] as const) {
  const form = fixture();
  const action = form.row(label);
  assert.ok(action, label);
  action.props.onPress();
  action.props.onPress();
  assert.deepEqual(form.actions, [expected], "a profile action runs immediately and once");
  form.hooks.unmount();
}
{
  const form = fixture();
  form.shortcut("person.sheet.edit")!.props.onPress();
  form.row("menu.account.settings").props.onPress();
  assert.deepEqual(
    form.actions,
    ["/profile-edit"],
    "Edit replaces the modal with the profile form",
  );
  form.hooks.unmount();
}
{
  const form = fixture({ signedIn: false, manageable: false });
  const action = form.row("backups.title");
  action.props.onPress();
  action.props.onPress();
  assert.deepEqual(
    form.actions,
    ["/backups"],
    "Ninja users can reach personal backups without an active Kaata",
  );
  form.hooks.unmount();
}
{
  const form = fixture({ signedIn: false });
  form.row("menu.account.signIn.choose").props.onPress();
  assert.deepEqual(form.actions, ["/sign-in"], "sign-in uses native replacement navigation");
  form.hooks.unmount();
}
for (const invalidation of ["account", "vault", "live", "unmount"] as const) {
  const form = fixture();
  const retained = form.row("menu.account.settings").props.onPress;
  const retainedBackup = form.row("backups.title").props.onPress;
  if (invalidation === "account") form.setScope("account-b", "vault-a");
  if (invalidation === "vault") form.setScope("account-a", "vault-b");
  if (invalidation === "live") form.changeLiveScope();
  if (invalidation === "unmount") form.hooks.unmount();
  else form.render();
  retained();
  retainedBackup();
  assert.deepEqual(form.actions, [], "retained callbacks cannot act after " + invalidation);
  if (invalidation !== "unmount") form.hooks.unmount();
  assert.equal(form.hooks.lateWrites, 0);
}

for (const rtl of [false, true]) {
  const form = fixture({ rtl, embedded: true });
  const name = rtl
    ? "فروشگاه مواد غذایی و لوازم خانگی بهار"
    : "Bahar Market and Household Supplies";
  form.props.vaults[0].name = name;
  form.render();
  const manage = form.row("menu.thisKaata.settings");
  assert.equal(manage.props.trailing, undefined, "Long book names cannot crowd the action title");
  assert.equal(manage.props.hint, name + " · members.plural");
  assert.equal(manage.props.hintLines, 0, "Full book names can wrap below the action");
  const book = settingsAtoms.NavRow(form.row(name).props);
  const title = nodes(book).find((node) => node.props?.children === name)!;
  assert.equal(title.props.numberOfLines, 0, "Book switcher labels can wrap too");
  assert.equal(form.row(name).props.trailing, "AFN", "Currency remains visible");
  form.hooks.unmount();
}

for (const [label, expected] of [
  ["person.sheet.edit", "push /profile-edit"],
  ["peopleQr.myCode", "push /people/qr"],
  ["menu.help", "push /guide"],
  ["menu.account.signIn.choose", "push /sign-in"],
] as const) {
  const signIn = label === "menu.account.signIn.choose";
  const form = fixture({ embedded: true, signedIn: !signIn });
  assert.equal(form.hooks.tree.type, "ScrollView", "embedded mode leaves the safe areas to Home");
  assert.equal(flattenStyle(form.hooks.tree.props.contentContainerStyle).paddingBottom, 116);
  assert.equal(form.hooks.tree.props.scrollIndicatorInsets.bottom, 92);
  assert.ok(!nodes(form.hooks.tree).some((node) => node.type === "ScreenHeader"));
  const action = signIn ? form.row(label) : form.shortcut(label)!;
  if (!signIn) {
    assert.equal(action.props.accessibilityRole, "button");
    assert.ok(flattenStyle(action.props.style({ pressed: false })).minHeight >= 44);
  }
  action.props.onPress();
  action.props.onPress();
  assert.deepEqual(form.actions, [expected]);
  form.props.visible = false;
  const covered = form.render();
  assert.equal(covered.type, "ScrollView", "The outgoing Profile keeps its layout during the push");
  assert.equal(flattenStyle(covered.props.style).flex, 1);
  assert.equal(covered.props.pointerEvents, "none");
  assert.equal(covered.props.accessibilityElementsHidden, true);
  assert.equal(covered.props.importantForAccessibility, "no-hide-descendants");
  form.row("backups.title").props.onPress();
  assert.deepEqual(form.actions, [expected], "Covered settings cannot launch another screen");
  form.props.visible = true;
  const returned = form.render();
  assert.equal(returned.type, covered.type);
  assert.equal(returned.props.pointerEvents, "auto");
  assert.equal(returned.props.accessibilityElementsHidden, false);
  assert.equal(returned.props.importantForAccessibility, "auto");
  action.props.onPress();
  assert.deepEqual(form.actions, [expected], "stale actions cannot navigate after refocus");
  form.row("backups.title").props.onPress();
  assert.deepEqual(
    form.actions,
    [expected, "push /backups"],
    "new presentation accepts navigation",
  );
  form.hooks.unmount();
}
for (const signedIn of [true, false]) {
  const form = fixture({ signedIn, embedded: true });
  const edit = form.shortcut("person.sheet.edit")!;
  assert.equal(edit.props.accessibilityHint, "account.profile.edit");
  assert.equal(form.row("menu.account.settings").props.hint, "menu.account.settings.hint");
  edit.props.onPress();
  assert.deepEqual(form.actions, ["push /profile-edit"], "Both local and cloud profiles can edit");
  const hero = nodes(form.hooks.tree).find((node) => node.type === identity.ProfileIdentity)!;
  assert.equal(hero.props.name, signedIn ? "Matee" : "Local shopkeeper");
  assert.equal(
    hero.props.subtitle,
    signedIn ? "matee@example.invalid" : "menu.account.localOnlyHint",
  );
  const renderIdentity = (picture: string) =>
    identityHooks.render(() => identity.ProfileIdentity({ ...hero.props, picture }));
  const photo = "https://example.invalid/" + signedIn;
  const rendered = renderIdentity(photo);
  const image = nodes(rendered).find((node) => node.type === "Image")!;
  assert.equal(image.props.source.uri, photo);
  assert.ok(flattenStyle(image.props.style).width >= 96);
  const title = nodes(rendered).find((node) => node.props.accessibilityRole === "header")!;
  assert.equal(flattenStyle(title.props.style).textAlign, "center");
  image.props.onError();
  const fallback = nodes(renderIdentity(photo)).find((node) => node.type === "Avatar")!;
  assert.equal(fallback.props.label, signedIn ? "M" : "L");
  assert.ok(!nodes(renderIdentity("http://example.invalid")).some((node) => node.type === "Image"));
  form.hooks.unmount();
}
identityHooks.unmount();

const contextModule = compileUI("../profile-settings-context", {
  react: { createContext: () => ({}) },
  "react/jsx-runtime": { jsx, jsxs: jsx },
});
const createStore = contextModule.createProfileSettingsStore;
{
  const store = createStore();
  const first = {},
    second = {};
  let updates = 0;
  const unsubscribe = store.subscribe(() => updates++);
  const form = fixture();
  store.publish(first, true, form.props);
  const snapshot = store.getSnapshot();
  assert.equal(store.getSnapshot(), snapshot, "snapshot identity stays stable between publishes");
  store.publish(second, true, { ...form.props, activePeers: 3 });
  store.clear(first);
  assert.equal(store.getSnapshot().owner, second, "departed Home cannot clear a newer source");
  assert.equal(store.getSnapshot().props.activePeers, 3, "route receives live data and callbacks");
  store.clear(second);
  assert.equal(store.getSnapshot(), null);
  assert.equal(updates, 3);
  unsubscribe();
  store.publish(first, true, form.props);
  assert.equal(updates, 3);
  form.hooks.unmount();
}
{
  const store = createStore();
  const hooks = uiHooks();
  const form = fixture();
  const publisher = compileUI("../profile-settings-context", {
    react: {
      ...hooks.react,
      createContext: () => ({}),
      useContext: () => store,
      useLayoutEffect: hooks.react.useEffect,
    },
    "react/jsx-runtime": { jsx, jsxs: jsx },
  });
  hooks.render(() => publisher.ProfileSettingsSource({ ...form.props, ready: true }));
  const owner = store.getSnapshot().owner;
  assert.equal(store.getSnapshot().props.activeAccountId, "account-a");
  hooks.render(() =>
    publisher.ProfileSettingsSource({ ...form.props, activePeers: 4, ready: true }),
  );
  assert.equal(store.getSnapshot().owner, owner);
  assert.equal(store.getSnapshot().props.activePeers, 4);
  hooks.unmount();
  assert.equal(
    store.getSnapshot(),
    null,
    "unmount clears the bridge instead of retaining stale actions",
  );
  form.hooks.unmount();
}

function routeFixture(cold = false) {
  const hooks = uiHooks();
  const store = createStore();
  const owner = {};
  const actions: string[] = [];
  const routes: any[] = [];
  let account = "account-a",
    vault = "vault-a";
  const props = {
    activeAccountId: account,
    activeVaultId: vault,
    visible: true,
    onDismiss: () => actions.push("close"),
    onSignOut: () => actions.push("sign-out"),
    onSelectVault: (id: string) => actions.push(id),
    onToggleShopMode: () => actions.push("sync"),
  };
  if (!cold) store.publish(owner, true, props);
  const router = {
    canGoBack: () => true,
    back: () => routes.push("back"),
    replace: (path: any) => routes.push(path),
  };
  const { default: ProfileScreen } = compileUI("../../app/profile", {
    react: hooks.react,
    "react/jsx-runtime": { jsx, jsxs: jsx },
    "expo-router": {
      useRouter: () => router,
      useFocusEffect: (run: () => void) => hooks.react.useEffect(run, [run]),
    },
    "../components/ProfileSettingsSheet": { ProfileSettingsSheet: "ProfileSettingsSheet" },
    "../lib/db-tx": { getAccountIdSync: () => account, getActiveVaultIdSyncMaybe: () => vault },
    "../lib/profile-settings-context": {
      useProfileSettingsStore: () => store,
      useProfileSettingsSource: () => store.getSnapshot(),
    },
  });
  const render = () => hooks.render(() => ProfileScreen());
  render();
  return {
    hooks,
    store,
    owner,
    props,
    actions,
    routes,
    render,
    changeScope() {
      account = "account-b";
      vault = "vault-b";
      store.publish(owner, true, { ...props, activeAccountId: account, activeVaultId: vault });
    },
  };
}
for (const [handler, destination] of [
  ["onOpenAccount", "/account"],
  ["onManageCurrentKaata", "/vault/settings"],
  ["onOpenArchived", "/vault/archived"],
  ["onAddVault", "/vault/new"],
] as const) {
  const form = routeFixture();
  form.hooks.tree.props[handler]();
  form.hooks.tree.props[handler]();
  assert.deepEqual(form.routes, [destination], "native route replaces itself exactly once");
  assert.deepEqual(form.actions, ["close"]);
  form.hooks.unmount();
  assert.deepEqual(form.actions, ["close"], "focus cleanup does not dismiss twice");
}
for (const kind of ["sign-out", "vault"] as const) {
  const form = routeFixture();
  if (kind === "sign-out") form.hooks.tree.props.onSignOut();
  else form.hooks.tree.props.onSelectVault("vault-2");
  assert.deepEqual(form.routes, ["back"]);
  assert.deepEqual(form.actions, ["close", kind === "sign-out" ? kind : "vault-2"]);
  form.hooks.unmount();
}
for (const invalidation of ["scope", "source", "unmount"] as const) {
  const form = routeFixture();
  const retained = form.hooks.tree.props.onSignOut;
  if (invalidation === "scope") form.changeScope();
  if (invalidation === "source") form.store.clear(form.owner);
  if (invalidation === "unmount") form.hooks.unmount();
  else form.render();
  retained();
  assert.ok(!form.actions.includes("sign-out"), "departed native profile cannot run old actions");
  if (invalidation !== "unmount") {
    assert.deepEqual(form.routes, ["back"]);
    form.hooks.unmount();
  }
  assert.equal(form.hooks.lateWrites, 0);
}
{
  const form = routeFixture(true);
  form.render();
  assert.deepEqual(
    form.routes,
    [{ pathname: "/", params: { menu: "profile" } }],
    "cold route bootstraps once through Home's real data",
  );
  assert.equal(form.hooks.tree, null);
  form.hooks.unmount();
}

async function embeddedConfirmation() {
  const form = fixture({ embedded: true });
  const signOut = form.row("menu.account.signOut").props.onPress;
  signOut();
  signOut();
  assert.deepEqual(form.actions, ["sign-out"], "Confirmation cannot open twice in one frame");
  await Promise.resolve();
  form.row("menu.account.settings").props.onPress();
  assert.deepEqual(form.actions, ["sign-out", "account"], "Cancelling leaves the tab usable");
  form.hooks.unmount();
}

embeddedConfirmation()
  .then(() => {
    console.log(
      "PASS profile: grouped settings across auth/RTL/conditional sections, modal and embedded navigation, identity fallbacks, live scoped bridge, bounded bootstrap and stale-action protection",
    );
  })
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
