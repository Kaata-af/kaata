import * as Popover from "@radix-ui/react-popover";
import {
  ArrowUpRight,
  Check,
  ChevronRight,
  ChevronsUpDown,
  CircleUserRound,
  CreditCard,
  Globe2,
  LogOut,
  Plus,
  Search,
  Settings2,
  Smartphone,
  Store,
} from "lucide-react";
import { useRef, useState, type KeyboardEvent } from "react";
import { Link } from "react-router-dom";
import { useI18n, type Lang } from "../../lib/i18n";
import type { WebSession } from "../../lib/web-auth";
import type { WebVault } from "../../lib/web-ledger";
import { WEB_ROUTES } from "../../lib/web-routes";
import { workspaceCopy } from "./copy";
import { webProfileCopy } from "./web-profile-copy";
import { initials, navigationCopy, roleLabel } from "./workspace-navigation";

export type BookPickerProps = {
  books: readonly WebVault[];
  selected: string;
  switchDisabled: boolean;
  createDisabled: boolean;
  onSelect: (id: string) => void;
  onCreate: () => void;
};
export type AccountProps = {
  user: WebSession["user"];
  plan?: "free" | "active";
  profileDisabled: boolean;
  signOutDisabled: boolean;
  onProfile: () => void;
  onSignOut: () => void;
};

type AttachedBookPickerProps = BookPickerProps & {
  logos?: ReadonlyMap<string, string>;
  settingsPath?: string;
  dock?: boolean;
};

// Native buttons retain their Tab order. Arrow keys also move through a long
// book list without changing the selected book until Enter or Space.
function stepThrough(event: KeyboardEvent<HTMLDivElement>) {
  if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
  const options = Array.from(
    event.currentTarget.querySelectorAll<HTMLElement>("button:enabled, a[href], input"),
  );
  if (!options.length) return;
  event.preventDefault();
  const offset = event.key === "ArrowDown" ? 1 : -1;
  const focused = options.indexOf(event.target as HTMLElement);
  const position = focused < 0 ? (offset === 1 ? -1 : 0) : focused;
  options[(position + offset + options.length) % options.length].focus();
}

function usePanel() {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  function dismiss() {
    // Give the next dialog a stable return target before this panel unmounts.
    button.current?.focus({ preventScroll: true });
    setOpen(false);
  }
  return { open, setOpen, button, dismiss };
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
        <small>
          {detail ??
            (book.archived_at_ms ? navigationCopy[lang].archived : roleLabel(lang, book.role))}
        </small>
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
  dock = false,
}: AttachedBookPickerProps) {
  const { lang, isRTL } = useI18n();
  const c = workspaceCopy[lang];
  const text = navigationCopy[lang];
  const panel = usePanel();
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
  return (
    <Popover.Root
      open={panel.open}
      onOpenChange={(open) => {
        if (open) setQuery("");
        panel.setOpen(open);
      }}
    >
      <Popover.Trigger
        ref={panel.button}
        className="nav-book"
        aria-label={label}
        title={label}
        disabled={switchDisabled || (!books.length && createDisabled)}
        data-nav-books=""
      >
        {current ? (
          <BookName book={current} logo={logos?.get(current.vault_id)} />
        ) : (
          <>
            <BookIcon />
            <span className="nav-identity">{c.kaatas}</span>
          </>
        )}
        <ChevronsUpDown className="nav-toggle-icon" aria-hidden="true" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="nav-popover nav-books"
          dir={isRTL ? "rtl" : "ltr"}
          aria-label={c.kaatas}
          align={isRTL ? "end" : "start"}
          side={dock ? (isRTL ? "left" : "right") : "bottom"}
          sideOffset={6}
          collisionPadding={10}
          onKeyDown={stepThrough}
          onCloseAutoFocus={(event) => event.preventDefault()}
          onEscapeKeyDown={panel.dismiss}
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
          {current && settingsPath && (
            <div className="nav-book-shortcuts">
              <Link className="nav-menu-row" to={settingsPath} onClick={panel.dismiss}>
                <Settings2 />
                {text.settings}
              </Link>
            </div>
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
              {matching.map((book) => (
                <button
                  key={book.vault_id}
                  type="button"
                  className="nav-menu-row"
                  aria-current={book.vault_id === selected || undefined}
                  onClick={() => select(book.vault_id)}
                >
                  <BookName book={book} logo={logos?.get(book.vault_id)} />
                  {book.vault_id === selected && <Check />}
                </button>
              ))}
              {!matching.length && <p role="status">{text.empty}</p>}
            </div>
          )}
          <div className="nav-menu-separator" />
          <button
            className="nav-menu-row"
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
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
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
  workspace,
  dock = false,
}: AccountProps & {
  accountPath?: string;
  accountActive?: boolean;
  workspace?: { book: WebVault; logo?: string; path: string; active?: boolean };
  dock?: boolean;
}) {
  const { lang, isRTL, setLang, t } = useI18n();
  const c = workspaceCopy[lang];
  const text = navigationCopy[lang];
  const panel = usePanel();
  const name = user.name?.trim() || user.username || c.account;
  const contact = user.email || user.username || user.phone;
  const avatar = (
    <span aria-hidden="true" className="nav-avatar">
      {initials(user.name || user.username || user.email || "K")}
    </span>
  );
  return (
    <Popover.Root open={panel.open} onOpenChange={panel.setOpen}>
      <Popover.Trigger
        ref={panel.button}
        className="nav-account"
        aria-label={name === c.account ? name : `${c.account} · ${name}`}
        title={c.account}
        data-nav-account=""
        data-current={accountActive || workspace?.active || undefined}
      >
        {avatar}
        <span className="nav-identity">
          <strong>
            <bdi>{name}</bdi>
          </strong>
          <small>{c.account}</small>
        </span>
        <ChevronsUpDown className="nav-toggle-icon" aria-hidden="true" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          className="nav-popover nav-account-panel"
          dir={isRTL ? "rtl" : "ltr"}
          aria-label={c.account}
          side={dock ? (isRTL ? "left" : "right") : "bottom"}
          align={isRTL ? "end" : "start"}
          sideOffset={7}
          collisionPadding={10}
          onKeyDown={stepThrough}
          onEscapeKeyDown={panel.dismiss}
          onCloseAutoFocus={(event) => event.preventDefault()}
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
          {workspace && (
            <>
              <h2>{text.currentKaata}</h2>
              <Link
                className="nav-menu-row nav-account-workspace"
                to={workspace.path}
                aria-label={`${text.settings} · ${workspace.book.name}`}
                aria-current={workspace.active ? "page" : undefined}
                data-nav-workspace-settings=""
                onClick={panel.dismiss}
              >
                <BookName book={workspace.book} logo={workspace.logo} detail={text.settings} />
                <ChevronRight className="nav-end" />
              </Link>
              <div className="nav-menu-separator" />
            </>
          )}
          <h2>{text.accountSettings}</h2>
          {accountPath && !profileDisabled ? (
            <Link
              className="nav-menu-row"
              to={accountPath}
              aria-current={accountActive ? "page" : undefined}
              data-nav-profile=""
              onClick={panel.dismiss}
            >
              <CircleUserRound />
              {webProfileCopy[lang].title}
            </Link>
          ) : (
            <button
              className="nav-menu-row"
              type="button"
              data-nav-profile=""
              disabled={profileDisabled}
              onClick={() => {
                panel.dismiss();
                onProfile();
              }}
            >
              <CircleUserRound />
              {webProfileCopy[lang].title}
            </button>
          )}
          <Link
            className="nav-menu-row"
            to={WEB_ROUTES.subscription}
            aria-haspopup="dialog"
            onClick={panel.dismiss}
          >
            <CreditCard />
            {plan === "free" ? text.upgrade : text.manage}
            {plan === "active" && <span className="nav-plan">{t("pricing.pro.name")}</span>}
          </Link>
          <div className="nav-languages" role="group" aria-label={c.language}>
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
          <div className="nav-menu-separator" />
          <Link className="nav-menu-row" to="/download" onClick={panel.dismiss}>
            <Smartphone />
            {c.getApp}
            <ArrowUpRight className="nav-end" />
          </Link>
          <button
            className="nav-menu-row"
            type="button"
            disabled={signOutDisabled}
            onClick={() => {
              panel.dismiss();
              onSignOut();
            }}
          >
            <LogOut />
            {c.signOut}
          </button>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
