import {
  ArrowLeftRight,
  BookOpen,
  Boxes,
  ChartColumn,
  Coins,
  Gauge,
  Link2,
  Route,
  Settings2,
  ShoppingCart,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { Lang } from "../../lib/i18n";
import { cashCopy, hawalaCopy } from "../../lib/mobile-domain";
import { readWebBrowserValue, writeWebBrowserValue } from "../../lib/web-browser-storage";
import type { WebRole } from "../../lib/web-ledger";
import { WORKSPACE_PATHS, WEB_ROUTES, type WorkspaceSection } from "../../lib/web-routes";
import { workspaceCopy } from "./copy";
import { dashboardCopy } from "./dashboard-model";
import { inventoryCopy } from "./inventory-copy";
import { posCopy } from "./inventory-pos-copy";
import { transactionsCopy } from "./transactions-copy";

export const navigationCopy = {
  en: {
    bookkeeping: "Bookkeeping",
    tools: "Book tools",
    settings: "Kaata settings",
    currentKaata: "Current Kaata",
    accountSettings: "Account settings",
    currencies: "Currencies",
    credit: "Credit limits",
    join: "Join shared account",
    upgrade: "Upgrade to Kaata Gold",
    manage: "Manage subscription",
    compact: "Collapse sidebar",
    expand: "Expand sidebar",
    search: "Find a kaata",
    empty: "No matching kaatas",
    archived: "Archived",
    manager: "Manager",
    clerk: "Clerk",
  },
  fa: {
    bookkeeping: "حسابداری",
    tools: "ابزارهای کاتا",
    settings: "تنظیمات کاتا",
    currentKaata: "کاتای فعلی",
    accountSettings: "تنظیمات حساب",
    currencies: "واحدهای پول",
    credit: "حد اعتبار",
    join: "پیوستن به حساب مشترک",
    upgrade: "ارتقا به کاتا گولد",
    manage: "مدیریت اشتراک",
    compact: "کوچک کردن نوار کناری",
    expand: "باز کردن نوار کناری",
    search: "جستجوی کاتا",
    empty: "کاتایی پیدا نشد",
    archived: "بایگانی‌شده",
    manager: "مدیر",
    clerk: "ثبت‌کننده",
  },
  ps: {
    bookkeeping: "حسابداري",
    tools: "د کاتا وسایل",
    settings: "د کاتا امستنې",
    currentKaata: "اوسنۍ کاټه",
    accountSettings: "د حساب امستنې",
    currencies: "د پیسو واحدونه",
    credit: "د پور حدونه",
    join: "له ګډ حساب سره یوځای شئ",
    upgrade: "کاټه ګولډ ته لوړول",
    manage: "د ګډون اداره",
    compact: "اړخ پټه کوچنۍ کړئ",
    expand: "اړخ پټه پراخه کړئ",
    search: "کاتا ولټوئ",
    empty: "کومه کاتا ونه موندل شوه",
    archived: "ارشیف شوې",
    manager: "مدیر",
    clerk: "ثبتوونکی",
  },
};

export type BookTool = "settings" | "currencies" | "credit" | "join";
export type BookActions = Partial<Record<BookTool, { disabled: boolean; open: () => void }>>;
export type SectionAccess = {
  dashboard: boolean;
  transactions: boolean;
  inventory: "hidden" | "read" | "upgrade";
};

// The narrow rail switches between products. The wider column beside it lists
// the pages of the open product, with bookkeeping always one tap away.
export type WorkspaceProduct = Extract<WorkspaceSection, "ledger" | "inventory" | "hawala">;
export const workspaceProducts: readonly WorkspaceProduct[] = ["ledger", "inventory", "hawala"];
export const bookkeepingSections: readonly WorkspaceSection[] = [
  "ledger",
  "transactions",
  "cashbook",
  "dashboard",
];
export const inventorySections = ["inventory", "pos"] as const satisfies WorkspaceSection[];
export type InventorySection = (typeof inventorySections)[number];

export function workspaceProduct(section: WorkspaceSection): WorkspaceProduct {
  if (section === "pos") return "inventory";
  return section === "inventory" || section === "hawala" ? section : "ledger";
}

// Deep links and rendered links use the same grants. A Gold upsell is
// visible in the sidebar but never grants access to the inventory itself.
export function availableSection(
  request: WorkspaceSection,
  access: SectionAccess,
): WorkspaceSection {
  if (request === "ledger") return request;
  const allowed =
    workspaceProduct(request) === "inventory"
      ? access.inventory === "read"
      : request === "dashboard"
        ? access.dashboard
        : access.transactions;
  return allowed ? request : "ledger";
}

export function sectionRedirect(
  requested: WorkspaceSection,
  access: SectionAccess,
  hasBook: boolean,
) {
  const product = workspaceProduct(requested);
  // Keep the requested tool while a new account creates its first Kaata.
  if (!hasBook && product !== "ledger") return;
  if (requested === availableSection(requested, access)) return;
  if (product === "inventory" && access.inventory === "upgrade") return WEB_ROUTES.subscription;
  return WEB_ROUTES.workspace;
}

const icons: Record<WorkspaceSection | BookTool, LucideIcon> = {
  ledger: BookOpen,
  dashboard: ChartColumn,
  transactions: ArrowLeftRight,
  cashbook: Wallet,
  hawala: Route,
  inventory: Boxes,
  pos: ShoppingCart,
  settings: Settings2,
  currencies: Coins,
  credit: Gauge,
  join: Link2,
};

export const bookTools: readonly BookTool[] = ["settings", "currencies", "credit", "join"];

export function navigationItems(lang: Lang, access: SectionAccess, actions: BookActions) {
  const labels: Record<WorkspaceSection, string> = {
    ledger: workspaceCopy[lang].ledgerNav,
    dashboard: dashboardCopy[lang].title,
    transactions: transactionsCopy[lang].title,
    cashbook: cashCopy[lang].title,
    hawala: hawalaCopy[lang].title,
    inventory: inventoryCopy[lang].title,
    pos: posCopy[lang].pos,
  };
  const links = (Object.keys(WORKSPACE_PATHS) as WorkspaceSection[])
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
        to: upgrade ? WEB_ROUTES.subscription : WORKSPACE_PATHS[id],
      };
    });
  const tools = bookTools.flatMap((id) => {
    const action = actions[id];
    return action ? [{ id, label: navigationCopy[lang][id], icon: icons[id], ...action }] : [];
  });
  return { links, tools };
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
