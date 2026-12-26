import assert from "node:assert/strict";
import { test } from "node:test";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../../lib/i18n";
import {
  ACCOUNT_SETTINGS_PATHS,
  BOOK_SETTINGS_PATHS,
  PRODUCT_SETTINGS_PATHS,
  WEB_ROUTES,
  WORKSPACE_PATHS,
  workspacePath,
  workspacePlace,
  workspaceProduct,
  workspaceProducts,
  workspaceSettings,
  type SettingsRoute,
  type WorkspaceProduct,
  type WorkspaceSection,
} from "../../lib/web-routes";
import {
  availableSection,
  initials,
  navigationItems,
  readBookChoice,
  readInventoryPage,
  rememberBookChoice,
  rememberInventoryPage,
  type SectionAccess,
  sectionRedirect,
} from "./workspace-navigation";
import { WorkspaceHeader, WorkspacePageContext, type WorkspacePage } from "./WorkspaceHeader";
import { BookPicker } from "./WorkspaceMenus";
import { SupportMenu } from "./SupportMenu";
import {
  detectedWorkspaceModule,
  readModulePreferences,
  visibleWorkspaceModules,
  writeModulePreferences,
} from "./workspace-modules";
import { WorkspaceSidebar } from "./WorkspaceSidebar";

const full: SectionAccess = {
  dashboard: true,
  transactions: true,
  rates: true,
  hawala: true,
  inventory: "read",
};
const redirect = (
  section: WorkspaceSection,
  access: SectionAccess,
  hasBook = true,
  product: WorkspaceProduct = workspaceProduct(section),
) => sectionRedirect({ section, product }, access, hasBook);
const picker = {
  books: [],
  selected: "",
  switchDisabled: false,
  createDisabled: false,
  deleteDisabled: false,
  onSelect() {},
  onCreate() {},
  onEdit() {},
  onDelete() {},
  onRestore() {},
};
const example = {
  vault_id: "example",
  name: "Example Kaata",
  role: "owner" as const,
  currency: "AFN",
  legacy_currency: "AFN",
  default_entry_currency: "AFN",
  members_count: 1,
};

function render(
  active: WorkspaceSection,
  access: SectionAccess,
  plan?: "free" | "active",
  options?: Partial<ComponentProps<typeof WorkspaceSidebar>>,
) {
  return renderToStaticMarkup(
    <I18nProvider>
      <MemoryRouter initialEntries={[WORKSPACE_PATHS[active]]}>
        <WorkspaceSidebar
          active={active}
          product={workspaceProduct(active)}
          access={access}
          picker={picker}
          account={{
            code: "48219073",
            user: { name: "Sample Operator", has_password: true },
            signOutDisabled: false,
            onSignOut() {},
            plan,
          }}
          onLedger={() => {}}
          {...options}
        />
      </MemoryRouter>
    </I18nProvider>,
  );
}

test("the settings of the kaata and of the account each list their own pages only", () => {
  const logo = "data:image/png;base64,abc";
  const open = (settings: SettingsRoute) =>
    render("ledger", full, undefined, {
      settingsPath: BOOK_SETTINGS_PATHS.general,
      settingsSections: ["general", "members"],
      settings,
      logos: new Map([["example", logo]]),
      picker: { ...picker, books: [example], selected: "example" },
    }).split('class="nav-panel"');
  for (const { settings, title, whose, pages } of [
    {
      settings: { scope: "account", section: "general" },
      title: "Account settings",
      whose: "Sample Operator",
      pages: Object.values(ACCOUNT_SETTINGS_PATHS),
    },
    {
      settings: { scope: "book", section: "general" },
      title: "Kaata settings",
      whose: "Example Kaata",
      pages: [BOOK_SETTINGS_PATHS.general, BOOK_SETTINGS_PATHS.members],
    },
  ] as const) {
    const [rail, column] = open(settings);
    assert.match(rail, /data-compact="false"/);
    assert.match(rail, /data-nav-books=""[^>]*>.*data:image\/png;base64,abc/);
    assert.equal(
      /data-nav-account="" data-current="true"/.test(rail),
      settings.scope === "account",
    );
    // They open from the two menus. The rail holds no tab for them.
    assert.ok(!targets(rail).some((path) => workspaceSettings(path)));
    assert.doesNotMatch(rail, /<a [^>]*aria-current/);
    assert.doesNotMatch(column, /nav-collapse/);
    inOrder(column, ["nav-back", title, whose]);
    assert.deepEqual(
      targets(column).filter((path) => workspaceSettings(path)),
      [...pages],
    );
    const current = column.match(/<a [^>]*aria-current="page"[^>]*>/g);
    assert.equal(current?.length, 1);
    assert.ok(current[0].includes(`href="${pages[0]}"`));
  }
});

const inOrder = (html: string, parts: string[]) => {
  const found = parts.map((part) => html.indexOf(part));
  assert.ok(!found.includes(-1), String(found));
  assert.deepEqual(
    found,
    [...found].sort((a, b) => a - b),
  );
};

test("a small screen has the menu button at one end of its bar and the Kaata switcher at the other", () => {
  const bar = (page: Partial<WorkspacePage>) =>
    renderToStaticMarkup(
      <I18nProvider>
        <MemoryRouter>
          <WorkspacePageContext.Provider value={{ book: example.name, ...page }}>
            <WorkspaceHeader id="page" title="Daybook" action={<button>Add</button>} />
          </WorkspacePageContext.Provider>
        </MemoryRouter>
      </I18nProvider>,
    );
  const small = bar({
    openNavigation() {},
    support: <SupportMenu bar code="48219073" />,
    switcher: <BookPicker {...picker} bar books={[example]} selected={example.vault_id} />,
  });
  inOrder(small, ["workspace-nav-toggle", "<h1", "data-support", ">Add<", "nav-book-bar"]);
  assert.match(small, /aria-label="Help"[^>]*data-support=""/);
  assert.match(small, /aria-label="[^"]+ · Example Kaata"/);
  // A wide screen shows them beside the page already.
  assert.doesNotMatch(bar({}), /workspace-nav-toggle|data-support|nav-book-bar/);
});

test("help from a person waits at the end of the rail, whatever is open", () => {
  for (const settings of [undefined, { scope: "book", section: "general" }] as const) {
    const [rail] = render("cashbook", full, "active", {
      settings,
      settingsPath: BOOK_SETTINGS_PATHS.general,
      settingsSections: ["general"],
    }).split('class="nav-panel"');
    inOrder(rail, ['data-nav-product="hawala"', "data-support", "data-nav-account"]);
  }
});

const places = (Object.keys(WORKSPACE_PATHS) as WorkspaceSection[]).flatMap((section) =>
  workspaceProducts
    .filter((product) => workspacePlace(workspacePath(section, product))?.product === product)
    .map((product) => ({ section, product })),
);
const targets = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]*)"/g)].map(([, to]) => to);

test("no page in the second column leaves the product it is listed under", () => {
  assert.deepEqual(new Set(places.map(({ product }) => product)), new Set(workspaceProducts));
  for (const { section, product } of places) {
    const where = `${section} in ${product}`;
    const [rail, column] = render(section, full, "active", {
      product,
      settingsSections: ["general", "hawala"],
    }).split('class="nav-panel"');
    const products = rail.match(/<a [^>]*data-nav-product="[^>]*>/g) ?? [];
    assert.deepEqual(
      products.map((link) => link.match(/data-nav-product="([^"]*)"/)?.[1]),
      [...workspaceProducts],
    );
    for (const [index, id] of workspaceProducts.entries())
      assert.equal(products[index].includes("aria-current"), id === product, `${id}: ${where}`);

    for (const path of targets(column))
      assert.equal(
        path === WEB_ROUTES.people
          ? "ledger"
          : (workspacePlace(path)?.product ?? workspaceSettings(path)?.product),
        product,
        `${path} from ${where}`,
      );
    for (const page of ["ledger", "transactions", "cashbook", "dashboard"] as const)
      assert.ok(targets(column).includes(workspacePath(page, product)), `${page} from ${where}`);
    assert.equal(targets(column).includes(WORKSPACE_PATHS.pos), product === "inventory");
    assert.equal(targets(column).includes(PRODUCT_SETTINGS_PATHS.hawala), product === "hawala");
  }
});

test("the rates have a page in every product, but only where somebody switched them on", () => {
  const off = { ...full, rates: false };
  for (const product of workspaceProducts) {
    const path = workspacePath("rates", product);
    const column = (access: SectionAccess) =>
      targets(render("ledger", access, "active", { product }));
    assert.equal(workspacePlace(path)?.product, product);
    assert.ok(column(full).includes(path), product);
    assert.ok(!column(off).some((to) => /rates/.test(to)), product);
    assert.equal(redirect("rates", full, true, product), undefined);
    // An old link still opens the kaata.
    assert.equal(redirect("rates", off, true, product), "/app");
  }
  assert.equal(availableSection("rates", off), "ledger");
  for (const lang of ["en", "fa", "ps"] as const)
    assert.ok(!navigationItems(lang, off).some(({ id }) => id === "rates"));
});

test("Hawala keeps its own settings beside its pages, and only seats that have them", () => {
  const settings = workspaceSettings(PRODUCT_SETTINGS_PATHS.hawala);
  const html = render("ledger", full, "active", {
    product: "hawala",
    settings,
    settingsPath: BOOK_SETTINGS_PATHS.general,
    settingsSections: ["general", "hawala"],
  });
  const current = html.match(/<a [^>]*aria-current="[^>]*>/g) ?? [];
  assert.equal(current.length, 2);
  assert.ok(current[0].includes('data-nav-product="hawala"'));
  assert.ok(current[1].includes(`href="${PRODUCT_SETTINGS_PATHS.hawala}"`));
  assert.ok(!html.includes(`href="${BOOK_SETTINGS_PATHS.hawala}"`));
  assert.ok(!render("hawala", full, "active").includes(PRODUCT_SETTINGS_PATHS.hawala));
});

test("a collapsed sidebar still reaches every page of the open product", () => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: { getItem: () => "1", setItem() {} },
  });
  try {
    for (const { section, product } of places) {
      const html = render(section, full, "active", {
        product,
        settingsSections: ["hawala"],
      });
      assert.match(html, /data-compact="true"/);
      assert.ok(!html.includes('class="nav-panel"'));
      const found = targets(html);
      for (const id of workspaceProducts) assert.ok(found.includes(WORKSPACE_PATHS[id]));
      for (const page of ["transactions", "cashbook", "dashboard"] as const)
        assert.ok(found.includes(workspacePath(page, product)), `${page} in ${product}`);
      assert.equal(found.includes(WORKSPACE_PATHS.pos), product === "inventory");
      assert.equal(html.match(/<a [^>]*aria-current="page"/g)?.length, 1, `${section} ${product}`);
    }
  } finally {
    if (prior) Object.defineProperty(globalThis, "localStorage", prior);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("Inventory reopens on the page last used, separately for each account and book", () => {
  const prior = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const saved = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
    },
  });
  try {
    assert.equal(readInventoryPage("user", "book"), "inventory");
    rememberInventoryPage("user", "book", "pos");
    assert.equal(readInventoryPage("user", "book"), "pos");
    assert.equal(readInventoryPage("user", "another-book"), "inventory");
    assert.equal(readInventoryPage("another-user", "book"), "inventory");
    rememberInventoryPage("user", "book", "inventory");
    assert.equal(readInventoryPage("user", "book"), "inventory");
  } finally {
    if (prior) Object.defineProperty(globalThis, "localStorage", prior);
    else Reflect.deleteProperty(globalThis, "localStorage");
  }
});

test("the workspace offers one module by default and remembers manual choices by account", () => {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "window");
  const saved = new Map<string, string>();
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: {
      localStorage: {
        getItem: (key: string) => saved.get(key) ?? null,
        setItem: (key: string, value: string) => saved.set(key, value),
        removeItem: (key: string) => saved.delete(key),
      },
    },
  });
  try {
    const hawala = { ...example, workspace_product: "hawala" as const };
    const inventory = { ...example, workspace_product: "inventory" as const };
    const books = [hawala, inventory];
    assert.equal(detectedWorkspaceModule(inventory, books), "inventory");
    assert.equal(detectedWorkspaceModule(example, books), "hawala");
    assert.deepEqual(visibleWorkspaceModules(undefined, null), { inventory: false, hawala: false });
    assert.deepEqual(visibleWorkspaceModules(undefined, null, "inventory"), {
      inventory: true,
      hawala: false,
    });
    assert.deepEqual(visibleWorkspaceModules("hawala", null, "inventory"), {
      inventory: false,
      hawala: true,
    });

    writeModulePreferences("account", { initialProduct: "hawala" });
    const initial = readModulePreferences("account");
    assert.deepEqual(visibleWorkspaceModules("inventory", initial), { inventory: false, hawala: true });
    writeModulePreferences("account", { ...visibleWorkspaceModules("hawala", initial), inventory: true });
    const choices = readModulePreferences("account");
    assert.deepEqual(visibleWorkspaceModules("hawala", choices), { inventory: true, hawala: true });
    assert.deepEqual(visibleWorkspaceModules("inventory", choices), { inventory: true, hawala: true });
    assert.deepEqual(visibleWorkspaceModules("hawala", readModulePreferences("other")), {
      inventory: false,
      hawala: true,
    });
    writeModulePreferences("account", { hawala: false, initialProduct: "hawala" });
    assert.deepEqual(visibleWorkspaceModules("hawala", readModulePreferences("account"), "inventory"), {
      inventory: false,
      hawala: false,
    });
  } finally {
    if (previous) Object.defineProperty(globalThis, "window", previous);
    else Reflect.deleteProperty(globalThis, "window");
  }
});

test("hidden modules disappear from the sidebar and their direct routes keep shared bookkeeping", () => {
  const hawala = { ...full, inventory: "hidden" as const };
  const inventory = { ...full, hawala: false };
  for (const [access, visible, hidden] of [
    [hawala, "hawala", "inventory"],
    [inventory, "inventory", "hawala"],
  ] as const) {
    const html = render("ledger", access, "active");
    assert.ok(html.includes(`data-nav-product="${visible}"`));
    assert.ok(!html.includes(`data-nav-product="${hidden}"`));
    assert.equal(redirect(hidden, access), WEB_ROUTES.workspace);
    assert.equal(redirect("transactions", access, true, hidden), WORKSPACE_PATHS.transactions);
  }
  assert.equal(redirect("pos", hawala), WEB_ROUTES.workspace);
  assert.equal(redirect("hawalacash", inventory), WEB_ROUTES.workspace);
});

test("all sections have distinct, reloadable destinations and just one current link", () => {
  const seen = new Set<string>();
  for (const { section, product } of places) {
    const path = workspacePath(section, product);
    assert.ok(!seen.has(path), path);
    seen.add(path);
    assert.deepEqual(workspacePlace(path), { section, product });
    const html = render(section, full, "active", { product });
    const current = html.match(/<a [^>]*aria-current="page"[^>]*>/g);
    assert.equal(current?.length, 1);
    // Outside Hawala, the hawala cash is a tab of the Daybook.
    const listed = section === "hawalacash" && product !== "hawala" ? "transactions" : section;
    assert.ok(current[0].includes('href="' + workspacePath(listed, product) + '"'));
    assert.equal(html.includes('href="#workspace-main"'), false);
  }
});

test("a limited book has just the ledger, wherever its address came from", () => {
  const limited: SectionAccess = {
    dashboard: false,
    transactions: false,
    rates: false,
    hawala: false,
    inventory: "hidden",
  };
  for (const id of Object.keys(WORKSPACE_PATHS) as WorkspaceSection[]) {
    assert.equal(availableSection(id, limited), "ledger");
    assert.equal(availableSection(id, full), id);
  }
  for (const { section, product } of places) {
    const own = section === "ledger" && product === "ledger";
    assert.equal(redirect(section, limited, true, product), own ? undefined : "/app");
    assert.equal(redirect(section, full, true, product), undefined);
  }
  assert.equal(availableSection("inventory", { ...full, inventory: "upgrade" }), "ledger");
  const html = render(
    "ledger",
    limited,
    "active",
  );
  assert.match(html, /Ledger/);
  assert.doesNotMatch(
    html,
    /Inventory|Point of sale|Dashboard|Daybook|Cash book|Hawala|Transfer|Join/,
  );
});

test("Daybook is the second section in all three languages and keeps the transactions URL", () => {
  const titles = { en: "Daybook", fa: "روزنامچه", ps: "ورځنی دفتر" };
  for (const lang of ["en", "fa", "ps"] as const) {
    const links = navigationItems(lang, full);
    assert.equal(links[1].label, titles[lang]);
    assert.equal(links[1].to, "/app/transactions");
    assert.ok(links.some((link) => link.id === "hawala"));
  }
});

test("free transaction readers can open the hawala journal without an upgrade", () => {
  const html = render("hawala", { ...full, inventory: "hidden" }, "free");
  assert.match(html, /<a [^>]*aria-current="page"[^>]*href="\/app\/hawala"/);
  assert.match(html, /Hawala/);
  assert.equal(availableSection("hawala", { ...full, transactions: false }), "ledger");
});

test("Hawala waits for a first book, then respects its transaction grant", () => {
  const unavailable = { ...full, transactions: false };
  assert.equal(availableSection("hawala", unavailable), "ledger");
  assert.equal(redirect("hawala", unavailable, false), undefined);
  assert.equal(redirect("hawala", unavailable), WEB_ROUTES.workspace);
  assert.equal(redirect("hawala", full), undefined);
  // The dashboard is still theirs, only not inside Hawala.
  assert.equal(redirect("dashboard", unavailable, true, "hawala"), WORKSPACE_PATHS.dashboard);
  assert.equal(redirect("cashbook", unavailable, true, "hawala"), WEB_ROUTES.workspace);
});

test("Inventory waits for a first book, then follows the sidebar's catalog or Gold access", () => {
  const hidden: SectionAccess = { ...full, inventory: "hidden" };
  const upgrade: SectionAccess = { ...full, inventory: "upgrade" };
  assert.equal(redirect("inventory", hidden, false), undefined);
  assert.equal(redirect("inventory", hidden), WEB_ROUTES.workspace);
  assert.equal(redirect("inventory", full), undefined);
  assert.equal(availableSection("inventory", upgrade), "ledger");
  assert.equal(redirect("inventory", upgrade), WEB_ROUTES.subscription);
  assert.equal(redirect("ledger", upgrade), undefined);
  for (const access of [hidden, upgrade])
    assert.equal(redirect("cashbook", access, true, "inventory"), WORKSPACE_PATHS.cashbook);
});

test("a free seat with inventory visibility opens the real section", () => {
  const html = render("inventory", full, "free");
  assert.match(html, /<a [^>]*aria-current="page"[^>]*href="\/app\/inventory"/);
  assert.equal(html.match(/href="\/app\/subscription"/g)?.length, 1);
  assert.match(html, /Upgrade to Kaata Gold/);
});

test("only an upgradeable inventory seat gets a labeled billing link", () => {
  const html = render("ledger", { ...full, inventory: "upgrade" }, "free");
  const nav = html.split("</nav>")[0];
  assert.match(nav, /Daybook/);
  assert.match(nav, /href="\/app\/subscription".*Inventory.*Kaata Gold/);
  assert.match(nav, /Dashboard/);
  assert.doesNotMatch(nav, /Transfer/);
  const item = navigationItems("en", { ...full, inventory: "upgrade" }).find(
    (link) => link.id === "inventory",
  );
  assert.equal(item?.to, WEB_ROUTES.subscription);
});

test("active or unknown membership has no upgrade prompt, menus stay closed initially", () => {
  for (const plan of [undefined, "active"] as const) {
    const html = render("ledger", { ...full, inventory: plan ? "read" : "hidden" }, plan);
    assert.doesNotMatch(html, /Upgrade to Kaata Gold|Sign out|Manage subscription|nav-upgrade/);
    assert.match(html, /data-nav-account/);
    assert.match(html, /data-nav-books/);
  }
});

test("every page has a name in each language and the ledger links to people search", () => {
  for (const lang of ["en", "ps", "fa"] as const) {
    const links = navigationItems(lang, full);
    assert.deepEqual(
      links.map((link) => link.id),
      Object.keys(WORKSPACE_PATHS),
    );
    for (const item of links) assert.ok(item.label);
  }
  for (const product of workspaceProducts) {
    const html = render("ledger", full, "active", { product });
    assert.equal(/<a [^>]*data-nav-id="people"[^>]*>/.test(html), product === "ledger");
  }
  const directory = render("ledger", full, "active", { peopleRoute: {} });
  assert.match(directory, /<a [^>]*aria-current="page"[^>]*data-nav-id="people"[^>]*>/);
  assert.doesNotMatch(directory, /<a [^>]*aria-current="page"[^>]*data-nav-id="ledger"[^>]*>/);
});

test("avatars use the first and last names in the user's own script", () => {
  assert.equal(initials("  nasir ali rahimi "), "NR");
  assert.equal(initials("نصیر رحیمی"), "نر");
  assert.equal(initials("سحر"), "س");
});

test("the last Kaata survives a new tab and sign-in and is scoped to the account", () => {
  function storage() {
    const values = new Map<string, string>();
    return {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => values.set(key, value),
      removeItem: (key: string) => values.delete(key),
    };
  }
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, "window");
  const localStorage = storage();
  function openTab() {
    const sessionStorage = storage();
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: { localStorage, sessionStorage },
    });
    return sessionStorage;
  }

  try {
    const oldTab = openTab();
    oldTab.setItem("kaata_web_book:account-one:old-install", "old-book");
    assert.equal(readBookChoice("account-one", "old-install"), "old-book");
    assert.equal(readBookChoice("account-one", "new-install"), null);
    rememberBookChoice("account-one", "last-book");
    assert.equal(readBookChoice("account-one", "old-install"), "last-book");

    openTab();
    assert.equal(readBookChoice("account-one", "new-install"), "last-book");
    assert.equal(readBookChoice("account-two", "new-install"), null);
  } finally {
    if (originalWindow) Object.defineProperty(globalThis, "window", originalWindow);
    else Reflect.deleteProperty(globalThis, "window");
  }
});
