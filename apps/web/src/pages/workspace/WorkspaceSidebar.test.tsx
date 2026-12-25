import assert from "node:assert/strict";
import { test } from "node:test";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { I18nProvider } from "../../lib/i18n";
import {
  ACCOUNT_SETTINGS_PATHS,
  BOOK_SETTINGS_PATHS,
  WEB_ROUTES,
  WORKSPACE_PATHS,
  workspaceSection,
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
  workspaceProduct,
  workspaceProducts,
} from "./workspace-navigation";
import { WorkspaceHeader, WorkspacePageContext, type WorkspacePage } from "./WorkspaceHeader";
import { BookPicker } from "./WorkspaceMenus";
import { WorkspaceSidebar } from "./WorkspaceSidebar";

const full: SectionAccess = { dashboard: true, transactions: true, inventory: "read" };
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
          access={access}
          actions={{}}
          picker={{
            books: [],
            selected: "",
            switchDisabled: false,
            createDisabled: false,
            onSelect() {},
            onCreate() {},
          }}
          account={{
            user: { name: "Sample Operator", has_password: true },
            profileDisabled: false,
            signOutDisabled: false,
            onProfile() {},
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

test("settings open beside the selected Kaata with one current page and a current account menu", () => {
  const logo = "data:image/png;base64,abc";
  const html = render("ledger", full, undefined, {
    settingsPath: BOOK_SETTINGS_PATHS.general,
    settingsSections: ["general", "members"],
    settings: { scope: "account", section: "profile" },
    logos: new Map([["example", logo]]),
    picker: {
      books: [example],
      selected: "example",
      switchDisabled: false,
      createDisabled: false,
      onSelect() {},
      onCreate() {},
    },
  });
  assert.match(html, /data-compact="false"/);
  assert.match(html, /data-nav-books=""[^>]*>.*data:image\/png;base64,abc/);
  assert.doesNotMatch(html, /nav-collapse/);
  assert.match(html, /data-nav-account="" data-current="true"/);
  for (const path of [
    BOOK_SETTINGS_PATHS.general,
    BOOK_SETTINGS_PATHS.members,
    ACCOUNT_SETTINGS_PATHS.preferences,
  ])
    assert.ok(html.includes(`href="${path}"`));
  assert.ok(!html.includes(`href="${BOOK_SETTINGS_PATHS.credit}"`));
  const current = html.match(/<a [^>]*aria-current="page"[^>]*>/g);
  assert.equal(current?.length, 1);
  assert.ok(current[0].includes(`href="${ACCOUNT_SETTINGS_PATHS.profile}"`));
});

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
    switcher: (
      <BookPicker
        bar
        books={[example]}
        selected={example.vault_id}
        switchDisabled={false}
        createDisabled={false}
        onSelect={() => {}}
        onCreate={() => {}}
      />
    ),
  });
  const order = ["workspace-nav-toggle", "<h1", ">Add<", "nav-book-bar"];
  const found = order.map((part) => small.indexOf(part));
  assert.ok(!found.includes(-1), String(found));
  assert.deepEqual(
    found,
    [...found].sort((a, b) => a - b),
  );
  assert.match(small, /aria-label="[^"]+ · Example Kaata"/);
  // A wide screen shows both beside the page already.
  assert.doesNotMatch(bar({}), /workspace-nav-toggle|nav-book-bar/);
});

test("the rail holds the products and the second column keeps bookkeeping one tap away", () => {
  for (const section of Object.keys(WORKSPACE_PATHS) as WorkspaceSection[]) {
    const [rail, column] = render(section, full, "active").split('class="nav-panel"');
    const products = rail.match(/<a [^>]*data-nav-product="[^>]*>/g) ?? [];
    assert.equal(products.length, workspaceProducts.length);
    for (const [index, product] of workspaceProducts.entries()) {
      assert.ok(products[index].includes(`data-nav-product="${product}"`));
      assert.equal(
        products[index].includes("aria-current"),
        product === workspaceProduct(section),
        `${product} on ${section}`,
      );
    }
    for (const page of ["ledger", "transactions", "cashbook", "dashboard"] as const)
      assert.ok(column.includes(`href="${WORKSPACE_PATHS[page]}"`), `${page} on ${section}`);
    assert.equal(
      column.includes(`href="${WORKSPACE_PATHS.pos}"`),
      workspaceProduct(section) === "inventory",
    );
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

test("all sections have distinct, reloadable destinations and just one current link", () => {
  for (const [id, path] of Object.entries(WORKSPACE_PATHS)) {
    const section = workspaceSection(path);
    assert.ok(section);
    assert.equal(section, id);
    const html = render(section, full, "active");
    const current = html.match(/<a [^>]*aria-current="page"[^>]*>/g);
    assert.equal(current?.length, 1);
    assert.ok(current[0].includes('href="' + path + '"'));
    assert.equal(html.includes('href="#workspace-main"'), false);
  }
});

test("a limited book has just the ledger and no tool launchers", () => {
  const limited: SectionAccess = { dashboard: false, transactions: false, inventory: "hidden" };
  for (const id of Object.keys(WORKSPACE_PATHS) as WorkspaceSection[]) {
    assert.equal(availableSection(id, limited), "ledger");
    assert.equal(availableSection(id, full), id);
  }
  assert.equal(availableSection("inventory", { ...full, inventory: "upgrade" }), "ledger");
  const html = render(
    "ledger",
    { dashboard: false, transactions: false, inventory: "hidden" },
    "active",
  );
  assert.match(html, /Ledger/);
  assert.doesNotMatch(
    html,
    /Inventory|Point of sale|Dashboard|Daybook|Cash book|Hawala|Transfer|Book tools/,
  );
});

test("Daybook is the second section in all three languages and keeps the transactions URL", () => {
  const titles = { en: "Daybook", fa: "روزنامچه", ps: "ورځنی دفتر" };
  for (const lang of ["en", "fa", "ps"] as const) {
    const { links } = navigationItems(lang, full, {});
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
  assert.equal(sectionRedirect("hawala", unavailable, false), undefined);
  assert.equal(sectionRedirect("hawala", unavailable, true), WEB_ROUTES.workspace);
  assert.equal(sectionRedirect("hawala", full, true), undefined);
});

test("Inventory waits for a first book, then follows the sidebar's catalog or Gold access", () => {
  const hidden: SectionAccess = { ...full, inventory: "hidden" };
  const upgrade: SectionAccess = { ...full, inventory: "upgrade" };
  assert.equal(sectionRedirect("inventory", hidden, false), undefined);
  assert.equal(sectionRedirect("inventory", hidden, true), WEB_ROUTES.workspace);
  assert.equal(sectionRedirect("inventory", full, true), undefined);
  assert.equal(availableSection("inventory", upgrade), "ledger");
  assert.equal(sectionRedirect("inventory", upgrade, true), WEB_ROUTES.subscription);
  assert.equal(sectionRedirect("ledger", upgrade, true), undefined);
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
  const item = navigationItems("en", { ...full, inventory: "upgrade" }, {}).links.find(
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

test("the same navigation model retains tool order and disabled states across languages", () => {
  const action = { open() {}, disabled: false };
  for (const lang of ["en", "ps", "fa"] as const) {
    const { links, tools } = navigationItems(lang, full, {
      join: action,
      settings: action,
      credit: { ...action, disabled: true },
    });
    assert.deepEqual(
      links.map((link) => link.id),
      Object.keys(WORKSPACE_PATHS),
    );
    assert.deepEqual(
      tools.map((item) => item.id),
      ["settings", "credit", "join"],
    );
    assert.equal(tools[1].disabled, true);
    for (const item of [...links, ...tools]) assert.ok(item.label);
  }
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
