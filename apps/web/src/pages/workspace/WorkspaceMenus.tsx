import * as Popover from "@radix-ui/react-popover";
import * as Tooltip from "@radix-ui/react-tooltip";
import {
  ArrowUpRight,
  Check,
  ChevronsUpDown,
  CircleUserRound,
  Globe2,
  LogOut,
  Plus,
  Search,
  Settings2,
  Smartphone,
  Store,
  Users,
} from "lucide-react";
import { useState, type ReactElement, type ReactNode } from "react";
import { GoldIcon } from "../../components/GoldIcon";
import { useI18n, type Lang } from "../../lib/i18n";
import type { WebSession } from "../../lib/web-auth";
import type { WebVault } from "../../lib/web-ledger";
import { WEB_ROUTES } from "../../lib/web-routes";
import { AppearanceRow } from "./AppearanceChoice";
import { workspaceCopy } from "./copy";
import { deletionCopy } from "./deletion-copy";
import { bookDetail } from "./KaataDeletion";
import { MenuSheet, usePanel, type Panel } from "./MenuSheet";
import { PageLink } from "./PageLink";
import { settingsCopy } from "./settings-navigation";
import { webProfileCopy } from "./web-profile-copy";
import { initials, navigationCopy } from "./workspace-navigation";

export type BookPickerProps = {
  books: readonly WebVault[];
  selected: string;
  switchDisabled: boolean;
  createDisabled: boolean;
  onSelect: (id: string) => void;
  onCreate: () => void;
};
export type AccountProps = {
  id: string;
  user: WebSession["user"];
  plan?: "free" | "active";
  profileDisabled: boolean;
  signOutDisabled: boolean;
  onProfile: () => void;
  onSignOut: () => void;
};

type RailMenuProps = {
  // Mouse users get the name on hover. Touch opens the menu, which has it.
  hint?: string;
  onNavigate?: () => void;
};
type AttachedBookPickerProps = BookPickerProps &
  RailMenuProps & {
    logos?: ReadonlyMap<string, string>;
    settingsPath?: string;
    membersPath?: string;
    // The page header on phones and tablets names the open Kaata.
    bar?: boolean;
  };

function RailMenu({
  label,
  hint,
  panel,
  trigger,
  className,
  side,
  align,
  onOpenAutoFocus,
  children,
}: {
  label: string;
  hint?: string;
  panel: Panel;
  trigger: ReactElement;
  className: string;
  side?: "bottom";
  align: "start" | "end";
  onOpenAutoFocus?: (event: Event) => void;
  children: ReactNode;
}) {
  const { isRTL } = useI18n();
  const beside = isRTL ? "left" : "right";
  const button = <Popover.Trigger asChild>{trigger}</Popover.Trigger>;
  return (
    <MenuSheet
      label={label}
      panel={panel}
      side={side ?? beside}
      align={align}
      className={className}
      onOpenAutoFocus={onOpenAutoFocus}
      trigger={
        hint ? (
          <Tooltip.Root>
            <Tooltip.Trigger asChild>{button}</Tooltip.Trigger>
            {!panel.open && (
              <Tooltip.Portal>
                <Tooltip.Content
                  className="nav-hint"
                  side={beside}
                  sideOffset={8}
                  collisionPadding={8}
                >
                  <bdi>{hint}</bdi>
                </Tooltip.Content>
              </Tooltip.Portal>
            )}
          </Tooltip.Root>
        ) : (
          button
        )
      }
    >
      {children}
    </MenuSheet>
  );
}

function BookIcon({ book, logo }: { book?: WebVault; logo?: string }) {
  const letters = book && initials(book.name);
  return (
    <span className="nav-shop" aria-hidden="true">
      {letters ? <bdi>{letters}</bdi> : <Store />}
      {logo && (
        <img
          key={logo}
          src={logo}
          alt=""
          onError={(event) => {
            event.currentTarget.hidden = true;
          }}
        />
      )}
    </span>
  );
}

export function BookName({
  book,
  logo,
  detail,
  showIcon = true,
}: {
  book: WebVault;
  logo?: string;
  detail?: string;
  showIcon?: boolean;
}) {
  const { lang } = useI18n();
  return (
    <>
      {showIcon && <BookIcon book={book} logo={logo} />}
      <span className="nav-identity">
        <strong>
          <bdi>{book.name}</bdi>
        </strong>
        <small>{detail ?? bookDetail(book, lang)}</small>
      </span>
    </>
  );
}

export function BookPicker({
  books,
  selected,
  switchDisabled,
  createDisabled,
  onSelect,
  onCreate,
  logos,
  settingsPath,
  membersPath,
  hint,
  onNavigate,
  bar,
}: AttachedBookPickerProps) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const text = navigationCopy[lang];
  const panel = usePanel(onNavigate);
  const [query, setQuery] = useState("");
  const current = books.find((book) => book.vault_id === selected);
  const matching = books.filter((book) =>
    book.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  const label = current ? c.kaatas + " · " + current.name : c.kaatas;
  function select(id: string) {
    panel.dismiss();
    onSelect(id);
  }
  const row = (book: WebVault) => (
    <button
      key={book.vault_id}
      type="button"
      className="nav-menu-row"
      data-deleted={book.archived_at_ms ? true : undefined}
      aria-current={book.vault_id === selected || undefined}
      onClick={() => select(book.vault_id)}
    >
      <BookName book={book} logo={logos?.get(book.vault_id)} />
      {book.vault_id === selected && <Check />}
    </button>
  );
  const deleted = matching.filter((book) => book.archived_at_ms);
  return (
    <RailMenu
      label={c.kaatas}
      hint={hint}
      className="nav-books"
      side={bar ? "bottom" : undefined}
      align={bar ? "end" : "start"}
      panel={{
        ...panel,
        change: (open) => {
          if (open) setQuery("");
          panel.change(open);
        },
      }}
      trigger={
        <button
          type="button"
          ref={panel.button}
          className={bar ? "nav-book-bar" : "nav-book"}
          aria-label={label}
          disabled={switchDisabled || (!books.length && createDisabled)}
          data-nav-books=""
        >
          <BookIcon book={current} logo={current && logos?.get(current.vault_id)} />
          {bar && (
            <>
              <span className="nav-book-name">
                <bdi>{current?.name ?? c.kaatas}</bdi>
              </span>
              <ChevronsUpDown />
            </>
          )}
        </button>
      }
      onOpenAutoFocus={(event) => {
        const target = (event.target as HTMLElement).querySelector<HTMLElement>(
          "input, [aria-current=true]",
        );
        if (target) {
          event.preventDefault();
          target.focus();
        }
      }}
    >
      {current && (
        <>
          <div className="nav-person">
            <BookName book={current} logo={logos?.get(current.vault_id)} />
          </div>
          {settingsPath && (
            <div className="nav-shortcuts">
              <PageLink className="nav-shortcut" to={settingsPath} onClick={panel.leave}>
                <Settings2 />
                {settingsCopy[lang].settings}
              </PageLink>
              {membersPath && (
                <PageLink className="nav-shortcut" to={membersPath} onClick={panel.leave}>
                  <Users />
                  {settingsCopy[lang].members}
                </PageLink>
              )}
            </div>
          )}
          <div className="nav-menu-separator" />
        </>
      )}
      <h2>{c.kaatas}</h2>
      {books.length > 5 && (
        <label className="nav-book-search">
          <Search />
          <input
            type="search"
            placeholder={text.search}
            aria-label={text.search}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                !event.nativeEvent.isComposing &&
                matching.length === 1
              ) {
                // Enter must not activate the trigger when focus returns to it.
                event.preventDefault();
                select(matching[0].vault_id);
              }
            }}
          />
        </label>
      )}
      {!!books.length && (
        <div className="nav-book-list">
          {matching.filter((book) => !book.archived_at_ms).map(row)}
          {!!deleted.length && <h3>{deletionCopy[lang].group}</h3>}
          {deleted.map(row)}
          {!matching.length && <p role="status">{text.empty}</p>}
        </div>
      )}
      <button
        className="nav-menu-row nav-create"
        type="button"
        disabled={createDisabled}
        onClick={() => {
          panel.dismiss();
          onCreate();
        }}
      >
        <Plus />
        {c.newKaata}
      </button>
    </RailMenu>
  );
}

const languages: Record<Lang, string> = { en: "English", fa: "دری", ps: "پښتو" };

export function AccountMenu({
  user,
  plan,
  profileDisabled,
  signOutDisabled,
  onProfile,
  onSignOut,
  accountPath,
  accountActive = false,
  hint,
  onNavigate,
}: Omit<AccountProps, "id"> &
  RailMenuProps & {
    accountPath?: string;
    accountActive?: boolean;
  }) {
  const { lang, setLang, t } = useI18n();
  const c = workspaceCopy[lang];
  const text = navigationCopy[lang];
  const panel = usePanel(onNavigate);
  const name = user.name?.trim() || user.username || c.account;
  const contact = user.email || user.username || user.phone;
  const avatar = (
    <span aria-hidden="true" className="nav-avatar">
      {initials(user.name || user.username || user.email || "K")}
    </span>
  );
  return (
    <RailMenu
      label={c.account}
      hint={hint}
      className="nav-account-panel"
      align="end"
      panel={panel}
      trigger={
        <button
          type="button"
          ref={panel.button}
          className="nav-account"
          aria-label={name === c.account ? name : `${c.account} · ${name}`}
          data-nav-account=""
          data-current={accountActive || undefined}
        >
          {avatar}
        </button>
      }
    >
      <div className="nav-person">
        {avatar}
        <div className="nav-identity">
          <strong>
            <bdi>{name}</bdi>
          </strong>
          {contact && (
            <small>
              <bdi>{contact}</bdi>
            </small>
          )}
        </div>
      </div>
      <div className="nav-menu-separator" />
      {accountPath && !profileDisabled ? (
        <PageLink
          className="nav-menu-row"
          to={accountPath}
          aria-current={accountActive ? "page" : undefined}
          data-nav-profile=""
          onClick={panel.leave}
        >
          <CircleUserRound />
          {webProfileCopy[lang].title}
        </PageLink>
      ) : (
        <button
          className="nav-menu-row"
          type="button"
          data-nav-profile=""
          disabled={profileDisabled}
          onClick={() => {
            panel.leave();
            onProfile();
          }}
        >
          <CircleUserRound />
          {webProfileCopy[lang].title}
        </button>
      )}
      <PageLink
        className="nav-menu-row"
        to={WEB_ROUTES.subscription}
        aria-haspopup="dialog"
        onClick={panel.leave}
      >
        <GoldIcon />
        {plan === "free" ? text.upgrade : text.manage}
        {plan === "active" && <span className="nav-plan">{t("pricing.pro.name")}</span>}
      </PageLink>
      <PageLink className="nav-menu-row" to="/download" onClick={panel.leave}>
        <Smartphone />
        {c.getApp}
        <ArrowUpRight className="nav-end" />
      </PageLink>
      <div className="nav-choice" role="group" aria-label={c.language}>
        <span>
          <Globe2 />
          {c.language}
        </span>
        <div>
          {(Object.keys(languages) as Lang[]).map((value) => (
            <button
              type="button"
              key={value}
              lang={value}
              aria-pressed={value === lang}
              onClick={() => setLang(value)}
            >
              {languages[value]}
            </button>
          ))}
        </div>
      </div>
      <AppearanceRow />
      <div className="nav-menu-separator" />
      <button
        className="nav-menu-row"
        type="button"
        disabled={signOutDisabled}
        onClick={() => {
          panel.leave();
          onSignOut();
        }}
      >
        <LogOut />
        {c.signOut}
      </button>
    </RailMenu>
  );
}
