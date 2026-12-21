import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { BrandLogo } from "../../components/BrandLogo";
import { SelectField } from "../../components/ui/select-field";
import { useI18n, type Lang } from "../../lib/i18n";
import { dashboardCopy } from "./dashboard-model";
import type { WebSession } from "../../lib/web-auth";
import type { WebVault } from "../../lib/web-ledger";
import { WEB_ROUTES } from "../../lib/web-routes";
import { workspaceCopy } from "./copy";
import { transactionsCopy } from "./transactions-copy";
import { inventoryCopy } from "./inventory-copy";
import { Icon } from "./WorkspaceUI";

const labels = {
  en: {
    tools: "Book tools",
    upgrade: "Upgrade to Kaata Gold",
    compact: "Get Gold",
    manage: "Manage subscription",
  },
  fa: {
    tools: "ابزارهای کاتا",
    upgrade: "ارتقا به کاتا گولد",
    compact: "کاتا گولد",
    manage: "مدیریت اشتراک",
  },
  ps: {
    tools: "د کاتا وسایل",
    upgrade: "کاټه ګولډ ته لوړول",
    compact: "کاټه ګولډ",
    manage: "د ګډون اداره",
  },
};

export function WorkspaceSidebar({
  user,
  vaults,
  vaultID,
  switchDisabled,
  createDisabled,
  signOutDisabled,
  onSelectVault,
  onNewVault,
  onSignOut,
  tools,
  accountTools,
  transactions,
  inventory,
  dashboard,
  onLedger,
  plan,
}: {
  user: WebSession["user"];
  vaults: readonly WebVault[];
  vaultID: string;
  switchDisabled: boolean;
  createDisabled: boolean;
  signOutDisabled: boolean;
  onSelectVault: (id: string) => void;
  onNewVault: () => void;
  onSignOut: () => void;
  tools?: ReactNode;
  accountTools: ReactNode;
  transactions?: { active: boolean; onOpen: () => void };
  inventory?: { active: boolean; read?: boolean; onOpen: () => void };
  dashboard?: { active: boolean; onOpen: () => void };
  onLedger: () => void;
  plan?: "free" | "active";
}) {
  const { lang, setLang, t } = useI18n();
  const c = workspaceCopy[lang];
  const label = labels[lang];
  const dir = lang === "en" ? "ltr" : "rtl";
  const ledgerActive = !transactions?.active && !inventory?.active && !dashboard?.active;
  const [menuOpen, setMenuOpen] = useState(false);
  const menu = useRef<HTMLButtonElement>(null);
  const sidebar = useRef<HTMLElement>(null);
  const account = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    function closeOutside(event: PointerEvent) {
      const target = event.target as Node;
      if (!sidebar.current?.contains(target)) setMenuOpen(false);
      if (
        account.current?.open &&
        !account.current.contains(target) &&
        !(target instanceof Element && target.closest('[role="listbox"]'))
      ) {
        account.current.open = false;
      }
    }
    function escape(event: KeyboardEvent) {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        document.querySelector("dialog[open], [role=listbox]")
      )
        return;
      if (account.current?.open) {
        account.current.open = false;
        account.current.querySelector("summary")?.focus();
      } else if (menuOpen) {
        setMenuOpen(false);
        menu.current?.focus();
      }
    }
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("keydown", escape);
    };
  }, [menuOpen]);

  return (
    <aside ref={sidebar} className="workspace-sidebar" aria-label={c.web}>
      <button
        type="button"
        className="workspace-menu-toggle"
        ref={menu}
        aria-expanded={menuOpen}
        aria-controls="workspace-nav"
        aria-label={t("nav.menu")}
        onClick={() => setMenuOpen(!menuOpen)}
      >
        <Icon name={menuOpen ? "close" : "menu"} />
      </button>
      <a href="#workspace-main" onClick={onLedger} className="workspace-brand" aria-label="Kaata">
        <BrandLogo className="h-8 w-8" />
        <span>{t("brand.wordmark")}</span>
      </a>
      <div className="workspace-book-switch">
        <label className="workspace-book-label" htmlFor="workspace-vault">
          {c.kaatas}
        </label>
        <SelectField
          id="workspace-vault"
          dir={dir}
          value={vaultID}
          onValueChange={onSelectVault}
          disabled={switchDisabled || !vaults.length}
          className="workspace-book-select"
          placeholder={c.kaatas}
          options={vaults.map((book) => ({
            value: book.vault_id,
            label: book.name + (book.archived_at_ms ? " · " + c.archived.split(".")[0] : ""),
          }))}
        />
        <button
          type="button"
          className="workspace-new-book"
          onClick={onNewVault}
          disabled={createDisabled}
          aria-label={c.newKaata}
          title={c.newKaata}
        >
          <Icon name="plus" />
          <span>{c.newKaata}</span>
        </button>
      </div>
      <nav
        className="workspace-nav"
        id="workspace-nav"
        data-open={menuOpen}
        aria-label={c.web}
        onClick={(event) => {
          if ((event.target as Element).closest("a")) setMenuOpen(false);
        }}
      >
        <a
          href="#workspace-main"
          className={ledgerActive ? "workspace-nav-current" : undefined}
          aria-current={ledgerActive ? "page" : undefined}
          onClick={onLedger}
        >
          <Icon name="book" />
          {c.ledgerNav}
        </a>
        {dashboard && (
          <a
            href="#workspace-main"
            className={dashboard.active ? "workspace-nav-current" : undefined}
            aria-current={dashboard.active ? "page" : undefined}
            onClick={dashboard.onOpen}
          >
            <Icon name="dashboard" />
            {dashboardCopy[lang].title}
          </a>
        )}
        {transactions && (
          <a
            href="#workspace-main"
            className={transactions.active ? "workspace-nav-current" : undefined}
            aria-current={transactions.active ? "page" : undefined}
            onClick={transactions.onOpen}
          >
            <Icon name="transactions" />
            {transactionsCopy[lang].title}
          </a>
        )}
        {inventory && (inventory.read ?? plan === "active") ? (
          <a
            href="#workspace-main"
            className={inventory.active ? "workspace-nav-current" : undefined}
            aria-current={inventory.active ? "page" : undefined}
            onClick={inventory.onOpen}
          >
            <Icon name="inventory" />
            {inventoryCopy[lang].title}
          </a>
        ) : inventory && plan === "free" ? (
          <Link to={WEB_ROUTES.subscription} aria-haspopup="dialog">
            <Icon name="inventory" />
            {inventoryCopy[lang].title}
            <small className="rounded border border-neutral-200 px-1 text-neutral-500">
              {t("pricing.pro.name")}
            </small>
          </Link>
        ) : null}
        {tools && (
          <details className="workspace-sidebar-disclosure">
            <summary>
              <Icon name="settings" />
              {label.tools}
              <Icon name="chevron" />
            </summary>
            <div className="workspace-sidebar-options">{tools}</div>
          </details>
        )}
      </nav>
      <div className="workspace-sidebar-footer">
        {plan === "free" && (
          <Link to={WEB_ROUTES.subscription} className="workspace-upgrade" aria-haspopup="dialog">
            <span>{label.upgrade}</span>
            <span>{label.compact}</span>
          </Link>
        )}
        <details
          ref={account}
          className="workspace-sidebar-disclosure workspace-sidebar-account"
          onToggle={(event) => {
            if (event.currentTarget.open) setMenuOpen(false);
          }}
        >
          <summary aria-label={c.account}>
            <span className="workspace-avatar" aria-hidden="true">
              {(user.name || user.email || "K").slice(0, 1).toLocaleUpperCase()}
            </span>
            <span className="workspace-account-name">
              <strong>{user.name || c.account}</strong>
              <small dir="auto">{user.email || user.username || ""}</small>
            </span>
            <Icon name="chevron" />
          </summary>
          <div className="workspace-sidebar-options">
            {accountTools}
            {plan !== "free" && (
              <Link
                to={WEB_ROUTES.subscription}
                aria-haspopup="dialog"
                onClick={(event) => {
                  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
                  // The account menu stays mounted behind billing. Return focus to
                  // its visible trigger when the dialog closes.
                  const menu = event.currentTarget.closest("details");
                  if (menu) {
                    menu.open = false;
                    menu.querySelector("summary")?.focus({ preventScroll: true });
                  }
                }}
              >
                <Icon name="subscription" />
                {label.manage}
              </Link>
            )}
            <SelectField
              aria-label={c.language}
              dir={dir}
              value={lang}
              onValueChange={(value) => setLang(value as Lang)}
              className="workspace-language"
              options={[
                { value: "en", label: "English" },
                { value: "fa", label: "دری" },
                { value: "ps", label: "پښتو" },
              ]}
            />
            <Link to="/download">
              <Icon name="download" />
              {c.getApp}
            </Link>
            <button type="button" onClick={onSignOut} disabled={signOutDisabled}>
              <Icon name="logout" />
              {c.signOut}
            </button>
          </div>
        </details>
      </div>
    </aside>
  );
}
