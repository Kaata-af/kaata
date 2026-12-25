import {
  Activity,
  Coins,
  FileText,
  Gauge,
  Languages,
  Route,
  Settings2,
  ShieldCheck,
  UserRound,
  Users,
  type LucideIcon,
} from "lucide-react";
import type { Lang } from "../../lib/i18n";
import {
  ACCOUNT_SETTINGS_PATHS,
  BOOK_SETTINGS_PATHS,
  type AccountSettingsSection,
  type BookSettingsSection,
} from "../../lib/web-routes";

export const settingsCopy = {
  en: {
    back: "Back to ledger",
    book: "Kaata",
    account: "Account",
    settings: "Settings",
    general: "General",
    members: "Members",
    bills: "Bills",
    hawala: "Hawala slips",
    currencies: "Currencies",
    credit: "Credit limits",
    activity: "Activity",
    profile: "Profile",
    preferences: "Preferences",
    privacy: "Privacy",
    logo: "Kaata icon",
    slipDescription:
      "Your Hawala slip logo also identifies this Kaata in the sidebar and book switcher.",
    editLogo: "Open slip settings",
    unavailable: "These settings are unavailable for this Kaata.",
  },
  fa: {
    back: "بازگشت به دفتر",
    book: "کاتا",
    account: "حساب",
    settings: "تنظیمات",
    general: "عمومی",
    members: "اعضا",
    bills: "بیل‌ها",
    hawala: "رسیدهای حواله",
    currencies: "واحدهای پول",
    credit: "حد اعتبار",
    activity: "فعالیت",
    profile: "پروفایل",
    preferences: "ترجیحات",
    privacy: "حریم خصوصی",
    logo: "نشان کاتا",
    slipDescription: "لوگوی رسید حواله در نوار کناری و فهرست کاتاها نیز نمایش داده می‌شود.",
    editLogo: "تنظیمات رسید حواله",
    unavailable: "این تنظیمات برای این کاتا در دسترس نیست.",
  },
  ps: {
    back: "بېرته کتاب ته",
    book: "کاټه",
    account: "حساب",
    settings: "امستنې",
    general: "عمومي",
    members: "غړي",
    bills: "بلونه",
    hawala: "د حوالې رسیدونه",
    currencies: "د پیسو واحدونه",
    credit: "د پور حدونه",
    activity: "فعالیت",
    profile: "پروفایل",
    preferences: "غوره توبونه",
    privacy: "محرمیت",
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
  profile: UserRound,
  preferences: Languages,
  privacy: ShieldCheck,
};
const accountSections = Object.keys(ACCOUNT_SETTINGS_PATHS) as AccountSettingsSection[];

// Desktop shows both groups in the sidebar. Phones repeat the open group
// above the page, so a section stays one tap away without the menu.
export function settingsGroups(lang: Lang, bookSections: readonly BookSettingsSection[]) {
  const c = settingsCopy[lang];
  const book = bookSections.map((id) => ({
    id,
    label: c[id],
    icon: icons[id],
    to: BOOK_SETTINGS_PATHS[id] as string,
  }));
  const account = accountSections.map((id) => ({
    id,
    label: c[id],
    icon: icons[id],
    to: ACCOUNT_SETTINGS_PATHS[id] as string,
  }));
  return [
    ...(book.length ? [{ scope: "book" as const, label: c.book, items: book }] : []),
    { scope: "account" as const, label: c.account, items: account },
  ];
}
