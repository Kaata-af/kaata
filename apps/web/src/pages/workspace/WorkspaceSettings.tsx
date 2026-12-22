import { useLayoutEffect, useRef, type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  ArrowLeft,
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
import { useI18n } from "../../lib/i18n";
import type { WebVault } from "../../lib/web-ledger";
import {
  ACCOUNT_SETTINGS_PATHS,
  BOOK_SETTINGS_PATHS,
  WEB_ROUTES,
  type AccountSettingsSection,
  type BookSettingsSection,
  type SettingsRoute,
} from "../../lib/web-routes";
import { BookName } from "./WorkspaceMenus";
import { navigationCopy } from "./workspace-navigation";
import "./WorkspaceSettings.css";

const copy = {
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

export function WorkspaceSettings({
  route,
  book,
  bookLogo,
  bookSections,
  children,
}: {
  route: SettingsRoute;
  book?: WebVault;
  bookLogo?: string;
  bookSections: readonly BookSettingsSection[];
  children: ReactNode;
}) {
  const { lang } = useI18n();
  const c = copy[lang];
  const currentBook = navigationCopy[lang].currentKaata;
  const heading = useRef<HTMLHeadingElement>(null);
  const active = route.section;
  const previous = useRef(active);
  useLayoutEffect(() => {
    if (previous.current !== active) heading.current?.focus({ preventScroll: true });
    previous.current = active;
  }, [active]);
  const account = route.scope === "account";
  const pages = account
    ? accountSections.map((id) => ({ id, to: ACCOUNT_SETTINGS_PATHS[id] }))
    : bookSections.map((id) => ({ id, to: BOOK_SETTINGS_PATHS[id] }));
  return (
    <div className="workspace-settings">
      <aside className="workspace-settings-rail">
        <Link to={WEB_ROUTES.workspace} className="settings-back">
          <ArrowLeft />
          {c.back}
        </Link>
        <div className="settings-context">
          <span>{c.settings}</span>
          {bookSections.length > 0 && (
            <div className="settings-scope">
              <Link to={BOOK_SETTINGS_PATHS.general} aria-current={!account ? "true" : undefined}>
                {c.book}
              </Link>
              <Link to={ACCOUNT_SETTINGS_PATHS.profile} aria-current={account ? "true" : undefined}>
                {c.account}
              </Link>
            </div>
          )}
          {!account && book && (
            <div className="settings-current-book" role="group" aria-label={currentBook}>
              <span className="settings-current-book-label" aria-hidden="true">
                {currentBook}
              </span>
              <div className="settings-current-book-identity" title={book.name}>
                <BookName book={book} logo={bookLogo} />
              </div>
            </div>
          )}
        </div>
        <nav className="settings-navigation" aria-label={account ? c.account : c.book}>
          {pages.map(({ id, to }) => {
            const Icon = icons[id];
            return (
              <Link key={id} to={to} aria-current={active === id ? "page" : undefined}>
                <Icon />
                {c[id]}
              </Link>
            );
          })}
        </nav>
      </aside>
      <section className="workspace-settings-content" aria-labelledby="workspace-settings-heading">
        <h1 id="workspace-settings-heading" ref={heading} tabIndex={-1}>
          {c[active]}
        </h1>
        {children}
      </section>
    </div>
  );
}

export function SettingsBookLogo({ logo }: { logo: string }) {
  const { lang } = useI18n();
  const c = copy[lang];
  return (
    <article className="settings-card">
      <div className="settings-card-body">
        <h2>{c.logo}</h2>
        <p>{c.slipDescription}</p>
        {logo && <img className="settings-slip-logo" src={logo} alt="" />}
      </div>
      <footer className="settings-card-footer">
        <Link className="workspace-button" to={BOOK_SETTINGS_PATHS.hawala}>
          {c.editLogo}
        </Link>
      </footer>
    </article>
  );
}

export function SettingsUnavailable() {
  const { lang } = useI18n();
  return (
    <p className="settings-unavailable" role="status">
      {copy[lang].unavailable}
    </p>
  );
}
