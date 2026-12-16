import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { BrandLogo } from "../../components/BrandLogo";
import { SelectField } from "../../components/ui/select-field";
import { useI18n, type Lang } from "../../lib/i18n";
import { transferCopy } from "../../lib/mobile-domain";
import type { WebSession } from "../../lib/web-auth";
import type { WebVault } from "../../lib/web-ledger";
import { WEB_ROUTES } from "../../lib/web-routes";
import { workspaceCopy } from "./copy";
import { transactionsCopy } from "./transactions-copy";
import { inventoryCopy } from "./inventory-copy";
import { Icon } from "./WorkspaceUI";

const labels = {
  en: { tools: "Book tools", subscription: "Kaata Pro", trial: "Free trial", active: "Active" },
  fa: { tools: "ابزارهای کاتا", subscription: "کاتا پرو", trial: "دورۀ آزمایشی", active: "فعال" },
  ps: { tools: "د کاتا وسایل", subscription: "کاتا پرو", trial: "ازمایښتي دوره", active: "فعال" },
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
  transfer,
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
  transactions?: { active: boolean; onChange: (active: boolean) => void };
  inventory?: { active: boolean; onOpen: () => void };
  transfer?: { disabled: boolean; onOpen: () => void };
  plan?: "trial" | "active";
}) {
  const { lang, setLang, t } = useI18n();
  const c = workspaceCopy[lang];
  const label = labels[lang];
  const dir = lang === "en" ? "ltr" : "rtl";

  return (
    <aside className="workspace-sidebar" aria-label={c.web}>
      <Link reloadDocument to="/" className="workspace-brand" aria-label="Kaata">
        <BrandLogo className="h-8 w-8" />
        <span>{t("brand.wordmark")}</span>
      </Link>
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
      <nav className="workspace-nav" aria-label={c.web}>
        <a
          href="#workspace-main"
          className={
            transactions?.active || inventory?.active ? undefined : "workspace-nav-current"
          }
          aria-current={transactions?.active || inventory?.active ? undefined : "page"}
          onClick={() => transactions?.onChange(false)}
        >
          <Icon name="book" />
          {c.ledgerNav}
        </a>
        {transactions && (
          <a
            href="#workspace-main"
            className={transactions.active ? "workspace-nav-current" : undefined}
            aria-current={transactions.active ? "page" : undefined}
            onClick={() => transactions.onChange(true)}
          >
            <Icon name="transactions" />
            {transactionsCopy[lang].title}
          </a>
        )}
        {inventory && (
          <a
            href="#workspace-main"
            className={inventory.active ? "workspace-nav-current" : undefined}
            aria-current={inventory.active ? "page" : undefined}
            onClick={inventory.onOpen}
          >
            <Icon name="inventory" />
            {inventoryCopy[lang].title}
          </a>
        )}
        {transfer && (
          <button
            type="button"
            disabled={transfer.disabled}
            onClick={transfer.onOpen}
            aria-haspopup="dialog"
            title={transferCopy[lang].hint}
          >
            <Icon name="transfer" />
            {transferCopy[lang].title}
          </button>
        )}
        <Link className="workspace-nav-plan" to={WEB_ROUTES.subscription}>
          <Icon name="subscription" />
          {label.subscription}
          {plan && <small>{label[plan]}</small>}
        </Link>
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
      <details className="workspace-sidebar-disclosure workspace-sidebar-account">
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
          <Link to="/download">{c.getApp}</Link>
          <button type="button" onClick={onSignOut} disabled={signOutDisabled}>
            <Icon name="logout" />
            {c.signOut}
          </button>
        </div>
      </details>
    </aside>
  );
}
