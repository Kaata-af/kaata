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
  type LucideIcon,
} from "lucide-react";
import type { Lang } from "../../lib/i18n";
import { hawalaCopy } from "../../lib/mobile-domain";
import { readWebBrowserValue, writeWebBrowserValue } from "../../lib/web-browser-storage";
import type { WebRole } from "../../lib/web-ledger";
import { WORKSPACE_PATHS, WEB_ROUTES, type WorkspaceSection } from "../../lib/web-routes";
import { workspaceCopy } from "./copy";
import { dashboardCopy } from "./dashboard-model";
import { inventoryCopy } from "./inventory-copy";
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
  "dashboard",
];

export function workspaceProduct(section: WorkspaceSection): WorkspaceProduct {
  return section === "inventory" || section === "hawala" ? section : "ledger";
}

// Deep links and rendered links use the same grants. A Gold upsell is
// visible in the sidebar but never grants access to the inventory itself.
export function availableSection(
  request: WorkspaceSection,
  access: SectionAccess,
): WorkspaceSection {
  if (request === "ledger") return request;
  if (request === "hawala") return access.transactions ? request : "ledger";
  const allowed = request === "inventory" ? access.inventory === "read" : access[request];
  return allowed ? request : "ledger";
}

export function sectionRedirect(
  requested: WorkspaceSection,
  access: SectionAccess,
  hasBook: boolean,
) {
  // Keep the requested tool while a new account creates its first Kaata.
  if (!hasBook && (requested === "hawala" || requested === "inventory")) return;
  if (requested === availableSection(requested, access)) return;
  if (requested === "inventory" && access.inventory === "upgrade") return WEB_ROUTES.subscription;
  return WEB_ROUTES.workspace;
}

const icons: Record<WorkspaceSection | BookTool, LucideIcon> = {
  ledger: BookOpen,
  dashboard: ChartColumn,
  transactions: ArrowLeftRight,
  hawala: Route,
  inventory: Boxes,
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
    hawala: hawalaCopy[lang].title,
    inventory: inventoryCopy[lang].title,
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
