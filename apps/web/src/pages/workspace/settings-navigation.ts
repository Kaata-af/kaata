import {
  Activity,
  Coins,
  FileText,
  Gauge,
  Languages,
  Route,
  Settings2,
  ShieldCheck,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { Lang } from "../../lib/i18n";
import {
  ACCOUNT_SETTINGS_PATHS,
  BOOK_SETTINGS_PATHS,
  type AccountSettingsSection,
  type BookSettingsSection,
  type SettingsRoute,
} from "../../lib/web-routes";

export const settingsCopy = {
  en: {
    back: "Back",
    book: "Kaata settings",
    account: "Account settings",
    settings: "Settings",
    general: "General",
    members: "Members",
    bills: "Bills",
    hawala: "Hawala",
    currencies: "Currencies",
    credit: "Credit limits",
    activity: "Activity",
    security: "Security",
    preferences: "Preferences",
    logo: "Kaata icon",
    slipDescription:
      "Your Hawala slip logo also identifies this Kaata in the sidebar and book switcher.",
    editLogo: "Open slip settings",
    unavailable: "These settings are unavailable for this Kaata.",
  },
  fa: {
    back: "بازگشت",
    book: "تنظیمات کاتا",
    account: "تنظیمات حساب",
    settings: "تنظیمات",
    general: "عمومی",
    members: "اعضا",
    bills: "بیل‌ها",
    hawala: "حواله",
    currencies: "واحدهای پول",
    credit: "حد اعتبار",
    activity: "فعالیت",
    security: "امنیت",
    preferences: "ترجیحات",
    logo: "نشان کاتا",
    slipDescription: "لوگوی رسید حواله در نوار کناری و فهرست کاتاها نیز نمایش داده می‌شود.",
    editLogo: "تنظیمات رسید حواله",
    unavailable: "این تنظیمات برای این کاتا در دسترس نیست.",
  },
  ps: {
    back: "بېرته",
    book: "د کاټې امستنې",
    account: "د حساب امستنې",
    settings: "امستنې",
    general: "عمومي",
    members: "غړي",
    bills: "بلونه",
    hawala: "حواله",
    currencies: "د پیسو واحدونه",
    credit: "د پور حدونه",
    activity: "فعالیت",
    security: "امنیت",
    preferences: "غوره توبونه",
    logo: "د کاټې نښه",
    slipDescription: "د حوالې د رسید نښه په اړخ پټه او د کاټو په لړ کې هم ښکاري.",
    editLogo: "د رسید امستنې",
    unavailable: "دا امستنې د دې کاټې لپاره نشته.",
  },
};

const icons: Record<BookSettingsSection | AccountSettingsSection, LucideIcon> = {
  general: Settings2,
  members: Users,
  bills: FileText,
  hawala: Route,
  currencies: Coins,
  credit: Gauge,
  activity: Activity,
  security: ShieldCheck,
  preferences: Languages,
};

// The settings of the open kaata and those of the account are two places. Each
// lists its own pages: beside the page, or above it on a small screen.
export function settingsArea(
  scope: SettingsRoute["scope"],
  lang: Lang,
  bookSections: readonly BookSettingsSection[],
) {
  const c = settingsCopy[lang];
  const paths: Partial<Record<keyof typeof icons, string>> =
    scope === "book" ? BOOK_SETTINGS_PATHS : ACCOUNT_SETTINGS_PATHS;
  const ids = scope === "book" ? bookSections : (Object.keys(paths) as AccountSettingsSection[]);
  return {
    title: c[scope],
    pages: ids.map((id) => ({ id, label: c[id], icon: icons[id], to: paths[id]! })),
  };
}
