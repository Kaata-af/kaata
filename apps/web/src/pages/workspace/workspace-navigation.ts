import {
  ArrowLeftRight,
  Banknote,
  BookOpen,
  Boxes,
  ChartColumn,
  Coins,
  Route,
  ShoppingCart,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { Lang } from "../../lib/i18n";
import { cashCopy, hawalaCopy } from "../../lib/mobile-domain";
import { readWebBrowserValue, writeWebBrowserValue } from "../../lib/web-browser-storage";
import type { WebRole } from "../../lib/web-ledger";
import {
  WEB_ROUTES,
  WORKSPACE_PATHS,
  workspacePath,
  workspaceProduct,
  type WorkspacePlace,
  type WorkspaceProduct,
  type WorkspaceSection,
} from "../../lib/web-routes";
import { workspaceCopy } from "./copy";
import { dashboardCopy } from "./dashboard-model";
import { inventoryCopy } from "./inventory-copy";
import { posCopy } from "./inventory-pos-copy";
import { stockCopy } from "../../lib/mobile-stock";
import { newInventory } from "./stock-switch";
import { ratesCopy } from "./rates-copy";
import { transactionsCopy } from "./transactions-copy";

export const navigationCopy = {
  en: {
    bookkeeping: "Bookkeeping",
    people: "Find people",
    upgrade: "Upgrade to Kaata Gold",
    manage: "Manage subscription",
    search: "Find a kaata",
    empty: "No matching kaatas",
    actions: "Options for {name}",
    manager: "Manager",
    clerk: "Clerk",
  },
  fa: {
    bookkeeping: "حسابداری",
    people: "جستجوی افراد",
    upgrade: "ارتقا به کاتا گولد",
    manage: "مدیریت اشتراک",
    search: "جستجوی کاتا",
    empty: "کاتایی پیدا نشد",
    actions: "گزینه‌های {name}",
    manager: "مدیر",
    clerk: "ثبت‌کننده",
  },
  ps: {
    bookkeeping: "حسابداري",
    people: "خلک ولټوئ",
    upgrade: "کاټه ګولډ ته لوړول",
    manage: "د ګډون اداره",
    search: "کاټه ولټوئ",
    empty: "کومه کاټه ونه موندل شوه",
    actions: "د {name} انتخابونه",
    manager: "مدیر",
    clerk: "ثبتوونکی",
  },
};

export type SectionAccess = {
  dashboard: boolean;
  transactions: boolean;
  // Only where somebody has switched the exchange rates on.
  rates: boolean;
  hawala: boolean;
  inventory: "hidden" | "read" | "upgrade";
};

// The narrow rail switches between products. The wider column beside it lists
// the pages of the open product, then the bookkeeping that they all share. No
// link in that column leaves the product.
export type InventorySection = "inventory" | "pos";
// The new one has the order of the phone: selling first.
export const inventorySections: readonly InventorySection[] = newInventory
  ? ["pos", "inventory"]
  : ["inventory", "pos"];
/** What the two pages of Inventory are called. */
export const inventoryPageName = (section: InventorySection, lang: Lang) =>
  newInventory
    ? stockCopy[lang][section === "pos" ? "sell" : "goods"]
    : posCopy[lang][section === "pos" ? "pos" : "products"];
export const productSections: Record<WorkspaceProduct, readonly WorkspaceSection[]> = {
  ledger: [],
  inventory: inventorySections,
  hawala: ["hawala", "hawalacash"],
};
export const bookkeepingSections: readonly WorkspaceSection[] = [
  "ledger",
  "transactions",
  "cashbook",
  "dashboard",
  "rates",
];

// Deep links and rendered links use the same grants. A Gold upsell is
// visible in the sidebar but never grants access to the inventory itself.
export function availableSection(
  request: WorkspaceSection,
  access: SectionAccess,
): WorkspaceSection {
  if (request === "ledger") return request;
  const product = workspaceProduct(request);
  if (product === "inventory") return access.inventory === "read" ? request : "ledger";
  if (product === "hawala") return access.hawala && access.transactions ? request : "ledger";
  const allowed =
    request === "dashboard" || request === "rates" ? access[request] : access.transactions;
  return allowed ? request : "ledger";
}

export function sectionRedirect(
  { section, product }: WorkspacePlace,
  access: SectionAccess,
  hasBook: boolean,
) {
  // Keep the requested tool while a new account creates its first Kaata.
  if (!hasBook && product !== "ledger") return;
  if (section !== availableSection(section, access))
    return workspaceProduct(section) === "inventory" && access.inventory === "upgrade"
      ? WEB_ROUTES.subscription
      : WEB_ROUTES.workspace;
  // A shared page is still theirs when the product around it is not.
  if (product !== availableSection(product, access)) return workspacePath(section, "ledger");
}

const icons: Record<WorkspaceSection, LucideIcon> = {
  ledger: BookOpen,
  dashboard: ChartColumn,
  transactions: ArrowLeftRight,
  cashbook: Wallet,
  hawala: Route,
  hawalacash: Banknote,
  rates: Coins,
  inventory: Boxes,
  pos: ShoppingCart,
};

export function navigationItems(
  lang: Lang,
  access: SectionAccess,
  product: WorkspaceProduct = "ledger",
) {
  const labels: Record<WorkspaceSection, string> = {
    ledger: workspaceCopy[lang].ledgerNav,
    dashboard: dashboardCopy[lang].title,
    transactions: transactionsCopy[lang].title,
    cashbook: cashCopy[lang].title,
    hawala: hawalaCopy[lang].title,
    hawalacash: transactionsCopy[lang].hawalaCash,
    rates: ratesCopy[lang].title,
    inventory: inventoryCopy[lang].title,
    pos: inventoryPageName("pos", lang),
  };
  return (Object.keys(WORKSPACE_PATHS) as WorkspaceSection[])
    .filter(
      (id) =>
        id === availableSection(id, access) ||
        (id === "inventory" && access.inventory === "upgrade"),
    )
    .map((id) => {
      const upgrade = id === "inventory" && access.inventory === "upgrade";
      return {
        id,
        label: labels[id],
        icon: icons[id],
        upgrade,
        to: upgrade ? WEB_ROUTES.subscription : workspacePath(id, product),
      };
    });
}

export function roleLabel(lang: Lang, role: WebRole) {
  const copy = workspaceCopy[lang];
  if (role === "manager" || role === "clerk") return navigationCopy[lang][role];
  return role === "viewer" ? copy.readOnly : copy[role];
}

export function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  const first = Array.from(parts[0])[0] ?? "";
  const last = parts.length > 1 ? Array.from(parts[parts.length - 1])[0] : "";
  return (first + last).toLocaleUpperCase();
}

// Which part of the ledger is open. It lives in the browser's history, so Back,
// Forward and a reload find the same customer. The address never names one.
export type LedgerPlace = { person?: string; archived?: boolean };
export function readLedgerPlace(state: unknown): LedgerPlace & { depth: number } {
  const { person, archived, depth } = (state ?? {}) as Record<string, unknown>;
  return {
    person: typeof person === "string" ? person : undefined,
    archived: archived === true,
    // How many steps of the ledger lie underneath, down to the plain list.
    depth: typeof depth === "number" && depth > 0 ? depth : 0,
  };
}

// Inventory reopens on the page this person last used in the same book.
function inventoryPageKey(accountID: string, vaultID: string) {
  return `kaata_inventory_tab:${accountID}:${vaultID}`;
}

export function readInventoryPage(accountID: string, vaultID: string): InventorySection {
  try {
    const saved = localStorage.getItem(inventoryPageKey(accountID, vaultID));
    return saved === "pos" ? "pos" : "inventory";
  } catch {
    return "inventory";
  }
}

export function rememberInventoryPage(accountID: string, vaultID: string, page: InventorySection) {
  try {
    localStorage.setItem(inventoryPageKey(accountID, vaultID), page);
  } catch {
    /* Inventory also works with browser storage disabled. */
  }
}

function bookChoiceKey(accountID: string) {
  return `kaata_web_book:${accountID}`;
}

// The workspace checks membership before opening or saving a choice.
// An existing tab can still restore the choice saved by the previous version.
export function readBookChoice(accountID: string, installID: string) {
  try {
    const key = bookChoiceKey(accountID);
    return readWebBrowserValue(key) ?? window.sessionStorage.getItem(`${key}:${installID}`);
  } catch {
    return null;
  }
}

export function rememberBookChoice(accountID: string, id: string) {
  try {
    writeWebBrowserValue(bookChoiceKey(accountID), id);
  } catch {
    /* Book selection also works with browser storage disabled. */
  }
}
