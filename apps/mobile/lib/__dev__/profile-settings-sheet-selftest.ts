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
  "../lib/tokens": { typography: { bodySm: {} } },
});

const goldRing = compileUI("../../components/ProfileGoldRing", {
  "react/jsx-runtime": { jsx, jsxs: jsx },
  "react-native": {
    View: "View",
    StyleSheet: { create: (styles: unknown) => styles, absoluteFill: { position: "absolute" } },
  },
  "react-native-svg": {
    __esModule: true,
    default: "Svg",
    Defs: "Defs",
    LinearGradient: "LinearGradient",
    Stop: "Stop",
    Circle: "Circle",
  },
  "../lib/colors": require("../colors"),
});
const identityHooks = uiHooks();
const profilePhoto = compileUI("../profile-photo", {
  react: identityHooks.react,
  "@noble/hashes/sha256": require("@noble/hashes/sha256"),
  "@noble/hashes/utils": require("@noble/hashes/utils"),
});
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
  "../lib/profile-photo": profilePhoto,
  "./InitialAvatar": { InitialAvatar: "Avatar" },
  "./ProfileGoldRing": goldRing,
});

function fixture({ rtl = false, signedIn = true, solo = false, manageable = true } = {}) {
  const hooks = uiHooks();
  let account: string | null = signedIn ? "account-a" : null;
  let vault: string | null = manageable ? "vault-a" : null;
  let keyboardDismissed = 0;
  let goldRefreshes = 0;
  const membership = { active: false };
  const actions: unknown[] = [];
  const props = {
    visible: true,
    focused: true,
    header: jsx("TabHeader", { title: "Profile" }),
    bottomClearance: 98,
    onNavigate: (path: unknown) => actions.push(path),
    localName: "Local shopkeeper",
    signedInUser: signedIn
      ? { id: "account-a", name: "Matee", email: "matee@example.invalid" }
      : null,
    gravatar: signedIn ? "https://gravatar.com/avatar/" + "b".repeat(64) : null,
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
    useCase: "personal",
    useCaseBusy: false,
    onChangeUseCase: (next: string) => actions.push(next),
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
        usePro: () => ({ account, active: membership.active }),
        refreshPro: async () => goldRefreshes++,
      },
      "../lib/pro-copy": {
        proCopy: () => ({ title: "Kaata Gold", hint: "Photos and voice", checked: "Gold active" }),
      },
      "../lib/gold-checkout-intent": {
        goldCheckoutRoute: () => ({ pathname: "/pro", params: { checkout: "profile-intent" } }),
      },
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
      "@expo/vector-icons": { Ionicons: "Icon" },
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
      "../lib/i18n": { t: (key: string) => key, getLocale: () => "en" },
      "../lib/kaata-use": require("../kaata-use"),
      "../lib/use-vault-summary": { useMembersCount: () => 2 },
      "./GoldIcon": { GoldIcon: "GoldIcon" },
      "./OptionSheet": { OptionSheet: "OptionSheet" },
      "./ProfileIdentity": identity,
      "./ProfileActivity": { MyProfileActivity: "MyProfileActivity" },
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
    membership,
    actions,
    shortcut,
    render,
    row,
    picker: () => nodes(hooks.tree).find((node) => node.type === "OptionSheet")!.props,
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
  assert.equal(tree.type, "View", "Profile shares the tab host's safe area");
  assert.equal(flattenStyle(tree.props.style).flex, 1);
  const header = nodes(tree).find((node) => node.type === "TabHeader")!;
  assert.equal(header, form.props.header);
  const scroll = nodes(tree).find((node) => node.type === "ScrollView")!;
  const activity = nodes(scroll).find((node) => node.type === "MyProfileActivity")!;
  assert.equal(activity.props.accountId, "account-a");
  assert.equal(activity.props.active, true);
  assert.equal(flattenStyle(scroll.props.style).flex, 1);
  assert.equal(flattenStyle(scroll.props.style).minHeight, 0);
  assert.equal(
    flattenStyle(scroll.props.contentContainerStyle).paddingBottom,
    24 + form.props.bottomClearance,
  );
  assert.equal(scroll.props.scrollIndicatorInsets.bottom, form.props.bottomClearance);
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
  assert.equal(scroll.props.children[0].type, identity.ProfileIdentity);
  assert.deepEqual(
    scroll.props.children.slice(1, 3),
    [shortcuts, activity],
    "the person first, then the daily shortcuts, then the calendar",
  );
  assert.equal(form.keyboardDismissed, 1);
  tree.props.onAccessibilityEscape();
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
        const usage = form.row("kaataUse.setting");
        const debts = form.row("Debts after me");
        assert.deepEqual(group.props.children, [usage, notification, backups, debts]);
        assert.equal(debts.props.hint, "Choose a person", "nobody is named yet");
        assert.equal(usage.props.trailing, "kaataUse.personal");
        assert.equal(usage.props.isRTL, rtl);
        assert.equal(usage.props.accessibilityLabel, "kaataUse.setting, kaataUse.personal");
        assert.equal(usage.props.accessibilityHint, "kaataUse.description");
        assert.equal(notification.props.isLast, undefined);
        assert.equal(debts.props.isLast, true);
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

for (const signedIn of [true, false]) {
  const form = fixture({ signedIn, rtl: !signedIn, manageable: signedIn });
  const open = () => {
    form.row("kaataUse.setting").props.onPress();
    form.render();
    const sheet = form.picker();
    assert.equal(sheet.visible, true);
    assert.equal(sheet.isRTL, !signedIn);
    assert.equal(sheet.selected, form.props.useCase);
    return sheet;
  };
  assert.equal(form.picker().visible, false);
  const first = open();
  assert.equal(first.title, "kaataUse.setting");
  assert.equal(first.description, "kaataUse.description");
  assert.deepEqual(
    first.options,
    ["personal", "hawala", "inventory"].map((key) => ({
      key,
      label: `kaataUse.${key}`,
      hint: `kaataUse.${key}.hint`,
    })),
  );
  first.onSelect("unknown");
  form.render();
  assert.equal(form.picker().visible, true);
  first.onDismiss();
  form.render();
  assert.equal(form.picker().visible, false);
  const second = open();
  first.onSelect("inventory");
  form.row("notificationSettings.title").props.onPress();
  assert.deepEqual(form.actions, [], "Dismissed options and covered rows stay inactive");
  second.onSelect("hawala");
  second.onSelect("inventory");
  form.render();
  assert.equal(form.picker().visible, false);
  assert.deepEqual(form.actions, ["hawala"], "One tap changes the layout once, even offline");
  assert.equal(form.picker().selected, "personal", "Home confirms the persisted choice");
  const staleOpen = form.row("kaataUse.setting").props.onPress;
  form.props.useCaseBusy = true;
  form.render();
  assert.equal(form.row("kaataUse.setting").props.disabled, true);
  staleOpen();
  form.row("kaataUse.setting").props.onPress();
  form.render();
  assert.equal(form.picker().visible, false, "The layout picker waits for persistence");
  form.props.useCaseBusy = false;
  form.props.useCase = "hawala";
  form.render();
  assert.equal(form.row("kaataUse.setting").props.trailing, "kaataUse.hawala");
  open().onSelect("hawala");
  form.render();
  assert.equal(form.picker().visible, false, "Reselecting closes the sheet without a write");
  open().onSelect("inventory");
  form.render();
  form.row("notificationSettings.title").props.onPress();
  assert.deepEqual(form.actions, ["hawala", "inventory", "/notification-settings"]);
  form.hooks.unmount();
}

for (const invalidation of ["account", "vault", "live", "blur", "unmount"] as const) {
  const form = fixture();
  form.row("kaataUse.setting").props.onPress();
  form.render();
  const picker = form.picker();
  if (invalidation === "account") form.setScope("account-b", "vault-a");
  if (invalidation === "vault") form.setScope("account-a", "vault-b");
  if (invalidation === "live") form.changeLiveScope();
  if (invalidation === "blur") form.props.focused = false;
  if (invalidation === "unmount") form.hooks.unmount();
  else {
    form.render();
    if (invalidation !== "live") assert.equal(form.picker().visible, false);
  }
  picker.onSelect("hawala");
  picker.onDismiss();
  assert.deepEqual(form.actions, [], "Stale layout choice after " + invalidation);
  assert.equal(form.hooks.lateWrites, 0);
  if (invalidation !== "unmount") form.hooks.unmount();
}

for (const [label, expected] of [
  ["menu.account.settings", "account"],
  ["menu.account.signOut", "sign-out"],
  ["Kaata Gold", { pathname: "/pro", params: { checkout: "profile-intent" } }],
  ["menu.thisKaata.settings", "manage"],
  ["menu.allKaatas.add", "add"],
  ["menu.allKaatas.archived.view", "archived"],
  ["Kaata 0", "close"],
  ["Kaata 1", "vault-1"],
  ["notificationSettings.title", "/notification-settings"],
  ["backups.title", "/backups"],
  ["Debts after me", "/debts-after-me"],
] as const) {
  const form = fixture();
  const action = form.row(label);
  assert.ok(action, label);
  action.props.onPress();
  action.props.onPress();
  form.shortcut("menu.help")!.props.onPress();
  nodes(form.hooks.tree)
    .find((node) => node.type === "Switch")!
    .props.onValueChange(true);
  assert.deepEqual(form.actions, [expected], "a profile action runs immediately and once");
  form.hooks.unmount();
}
{
  const form = fixture();
  form.shortcut("person.sheet.edit")!.props.onPress();
  form.row("menu.account.settings").props.onPress();
  assert.deepEqual(form.actions, ["/profile-edit"], "Edit opens the profile form");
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
  assert.deepEqual(form.actions, ["/sign-in"], "Sign in opens the provider page");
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
  const form = fixture({ rtl });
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
  ["person.sheet.edit", "/profile-edit"],
  ["peopleQr.myCode", "/people/qr"],
  ["menu.help", "/guide"],
] as const) {
  const form = fixture();
  const action = form.shortcut(label)!;
  assert.equal(action.props.accessibilityRole, "button");
  assert.ok(flattenStyle(action.props.style({ pressed: false })).minHeight >= 44);
  const retained = form.row("backups.title").props.onPress;
  action.props.onPress();
  action.props.onPress();
  assert.deepEqual(form.actions, [expected]);
  form.props.visible = false;
  assert.equal(form.render(), null);
  retained();
  assert.deepEqual(form.actions, [expected], "Hidden settings cannot launch another screen");
  form.props.visible = true;
  form.render();
  retained();
  assert.deepEqual(form.actions, [expected], "stale actions cannot navigate after refocus");
  form.row("backups.title").props.onPress();
  assert.deepEqual(form.actions, [expected, "/backups"], "new presentation accepts navigation");
  form.hooks.unmount();
}
for (const signedIn of [true, false]) {
  const form = fixture({ signedIn });
  const edit = form.shortcut("person.sheet.edit")!;
  assert.equal(edit.props.accessibilityHint, "account.profile.edit");
  assert.equal(form.row("menu.account.settings").props.hint, "menu.account.settings.hint");
  edit.props.onPress();
  assert.deepEqual(form.actions, ["/profile-edit"], "Both local and cloud profiles can edit");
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
  assert.equal(image.props.fadeDuration, 0, "a remembered picture does not fade in again");
  const letter = () => nodes(renderIdentity(photo)).find((node) => node.type === "Avatar");
  assert.equal(letter()?.props.label, signedIn ? "M" : "L", "the initial stands under it");
  image.props.onLoad();
  assert.equal(letter(), undefined, "until the picture is here");
  assert.equal(hero.props.gravatar, form.props.gravatar);
  assert.equal(image.props.source.uri, photo);
  assert.ok(flattenStyle(image.props.style).width >= 96);
  const title = nodes(rendered).find((node) => node.props.accessibilityRole === "header")!;
  assert.equal(flattenStyle(title.props.style).textAlign, "center");
  image.props.onError();
  if (signedIn) {
    const backup = nodes(renderIdentity(photo)).find((node) => node.type === "Image")!;
    assert.equal(backup.props.source.uri, form.props.gravatar, "Gravatar remains a fallback");
    backup.props.onError();
  }
  if (signedIn) {
    // The own picture is tried again while Gravatar stays: no letter between.
    const pictures = () =>
      nodes(renderIdentity(photo)).filter((node) => node.type === "Image");
    const shown = () => pictures().map((node) => node.props.source.uri);
    profilePhoto.retryFailedProfilePhotos();
    pictures().at(-1)!.props.onError();
    assert.deepEqual(shown(), [form.props.gravatar]);
    pictures()[0].props.onLoad();
    assert.equal(letter(), undefined);
    profilePhoto.retryFailedProfilePhotos();
    assert.deepEqual(shown(), [form.props.gravatar, photo]);
    assert.equal(letter(), undefined, "a retry never flashes the letter");
    pictures()[1].props.onLoad();
    assert.deepEqual(shown(), [photo]);
    pictures()[0].props.onError();
    assert.deepEqual(shown(), [form.props.gravatar]);
    pictures()[0].props.onError();
  }
  const fallback = nodes(renderIdentity(photo)).find((node) => node.type === "Avatar")!;
  assert.equal(fallback.props.label, signedIn ? "M" : "L");
  assert.ok(!nodes(renderIdentity("http://example.invalid")).some((node) => node.type === "Image"));
  form.hooks.unmount();
}
for (const rtl of [false, true]) {
  const form = fixture({ rtl });
  form.props.gravatar = "https://gravatar.com/avatar/" + (rtl ? "c" : "d").repeat(64);
  const ring = () => {
    const hero = nodes(form.render()).find((node) => node.type === identity.ProfileIdentity)!;
    const portrait = identityHooks.render(() =>
      identity.ProfileIdentity({ ...hero.props, picture: "https://example.invalid/gold-" + rtl }),
    );
    return nodes(portrait).find((node) => node.type === goldRing.ProfileGoldRing)!;
  };
  const rim = (node = ring()) =>
    nodes(node.type(node.props)).find((child) => child.type === "Svg");
  assert.equal(rim(), undefined);
  const plain = ring();
  const plainFrame = flattenStyle(plain.type(plain.props).props.style);
  const goldRow = () => nodes(settingsAtoms.NavRow(form.row("Kaata Gold").props));
  const bars = () => goldRow().find((node) => node.type === "GoldIcon")!.props;
  assert.equal(bars().filled, false);
  assert.equal(bars().size, settingsTokens.SETTINGS_ROW_ICON_SIZE);
  assert.ok(!goldRow().some((node) => node.type === "Icon" && /diamond/.test(node.props.name)));
  form.membership.active = true;
  const photo = ring();
  const frame = photo.type(photo.props);
  assert.deepEqual(flattenStyle(frame.props.style), plainFrame, "Gold never moves the picture");
  assert.equal(frame.props.pointerEvents, "none");
  assert.equal(flattenStyle(frame.props.style).width, 112);
  assert.equal(nodes(frame).find((node) => node.type === "Svg")!.props.width, 112);
  assert.equal(bars().filled, true);
  assert.equal(bars().color, require("../colors").colors.gold);
  assert.equal(form.row("Kaata Gold").props.hint, "Gold active");
  form.row("Kaata Gold").props.onPress();
  assert.deepEqual(form.actions, ["/pro"], "An active membership opens the management screen");
  const preferred = nodes(frame).find((node) => node.type === "Image")!;
  assert.equal(preferred.props.source.uri, "https://example.invalid/gold-" + rtl);
  preferred.props.onError();
  const backup = nodes(ring()).find((node) => node.type === "Image")!;
  assert.equal(backup.props.source.uri, form.props.gravatar);
  backup.props.onError();
  assert.ok(nodes(ring()).some((node) => node.type === "Avatar"));
  assert.ok(!nodes(ring()).some((node) => node.type === "Image"));
  form.changeLiveScope();
  assert.equal(rim(), undefined, "Gold belongs to the account shown");
  assert.equal(form.row("Kaata Gold").props.iconColor, undefined);
  assert.equal(form.row("Kaata Gold").props.hint, "Photos and voice");
  form.hooks.unmount();
}
identityHooks.unmount();

// Old bookmarks and notifications must reach the same Home-owned tab.
{
  const hooks = uiHooks();
  const routes: unknown[] = [];
  const { default: ProfileLink } = compileUI("../../app/profile", {
    react: hooks.react,
    "expo-router": { useRouter: () => ({ dismissTo: (href: unknown) => routes.push(href) }) },
  });
  hooks.render(() => ProfileLink());
  hooks.render();
  assert.deepEqual(routes, [{ pathname: "/", params: { menu: "profile" } }]);
  assert.equal(hooks.tree, null);
  hooks.unmount();
}

for (const rtl of [false, true]) {
  const form = fixture({ rtl });
  const help = form.shortcut("menu.help")!.props.onPress;
  const oldManage = form.row("menu.thisKaata.settings").props.onPress;
  help();
  help();
  assert.deepEqual(form.actions, ["/guide"]);
  form.props.focused = false;
  const covered = form.render();
  assert.ok(
    nodes(covered).some((node) => node.type === "ScrollView"),
    "A child keeps the scroll view mounted",
  );
  assert.equal(
    nodes(covered).find((node) => node.type === "MyProfileActivity")?.props.active,
    false,
    "and the calendar in its place",
  );
  assert.equal(covered.props.pointerEvents, "none");
  assert.equal(covered.props.importantForAccessibility, "no-hide-descendants");
  form.row("menu.thisKaata.settings").props.onPress();
  form.props.focused = true;
  form.render();
  oldManage();
  assert.deepEqual(form.actions, ["/guide"], "Blur invalidates previous taps");
  assert.equal(form.goldRefreshes, 2);
  form.row("menu.thisKaata.settings").props.onPress();
  assert.deepEqual(form.actions, ["/guide", "manage"], "Back re-enables Profile for another push");
  form.hooks.unmount();
}

{
  const form = fixture();
  const signOut = form.row("menu.account.signOut").props.onPress;
  form.setScope("account-b", "vault-b");
  form.render();
  form.setScope("account-a", "vault-a");
  form.render();
  signOut();
  assert.deepEqual(form.actions, [], "An old sign-out tap stays stale after returning to a Kaata");
  form.row("menu.account.signOut").props.onPress();
  assert.deepEqual(form.actions, ["sign-out"]);
  form.hooks.unmount();
}

console.log(
  "PASS profile: embedded dock clearance, grouped settings in LTR/RTL, bottom tab choices, child navigation and return, identity fallbacks, deep links and stale-action protection",
);
