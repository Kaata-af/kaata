import * as Tooltip from "@radix-ui/react-tooltip";
import { ChevronsLeft, Gem, Menu, PanelLeft, X } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
  type ReactElement,
} from "react";
import { Link } from "react-router-dom";
import { BrandLogo } from "../../components/BrandLogo";
import { useI18n } from "../../lib/i18n";
import { WEB_ROUTES, type WorkspaceSection } from "../../lib/web-routes";
import { workspaceCopy } from "./copy";
import {
  AccountMenu,
  BookName,
  BookPicker,
  type AccountProps,
  type BookPickerProps,
} from "./WorkspaceMenus";
import {
  navigationCopy,
  navigationItems,
  type BookActions,
  type SectionAccess,
} from "./workspace-navigation";
import "./WorkspaceSidebar.css";

type SidebarProps = {
  active: WorkspaceSection;
  access: SectionAccess;
  actions: BookActions;
  picker: BookPickerProps;
  account: AccountProps;
  onLedger: () => void;
  settingsPath?: string;
  accountPath?: string;
  settingsActive?: boolean;
  accountActive?: boolean;
  settingsMode?: boolean;
  logos?: ReadonlyMap<string, string>;
};

const compactKey = "kaata_web_nav_compact";
const smallViewport = "(max-width: 1024px)";
function watchSize(update: () => void) {
  const media = window.matchMedia(smallViewport);
  media.addEventListener("change", update);
  return () => media.removeEventListener("change", update);
}
function readCompact() {
  try {
    return localStorage.getItem(compactKey) === "1";
  } catch {
    return false;
  }
}

function Hint({ children, label, show }: { children: ReactElement; label: string; show: boolean }) {
  const { isRTL } = useI18n();
  if (!show) return children;
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          className="nav-hint"
          side={isRTL ? "left" : "right"}
          sideOffset={12}
          collisionPadding={8}
        >
          {label}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

function Navigation({
  active,
  access,
  actions,
  account,
  onLedger,
  settingsPath,
  settingsActive,
  accountActive,
  compact,
  dismiss,
}: Omit<SidebarProps, "picker"> & {
  compact: boolean;
  dismiss?: () => void;
}) {
  const { lang, t } = useI18n();
  const c = workspaceCopy[lang];
  const copy = navigationCopy[lang];
  const navigation = navigationItems(lang, access, actions);
  const tools = settingsPath
    ? navigation.tools.filter((tool) => tool.id !== "settings")
    : navigation.tools;
  const showingSettings = settingsActive || accountActive;
  function follow(event: MouseEvent<HTMLAnchorElement>, id?: WorkspaceSection) {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)
      return;
    dismiss?.();
    if (!id) {
      if (!event.currentTarget.hasAttribute("aria-haspopup"))
        document.getElementById("workspace-main")?.focus({ preventScroll: true });
      return;
    }
    if (id === "ledger") onLedger();
    document.getElementById("workspace-main")?.focus({ preventScroll: true });
    if (id === active && !showingSettings) {
      event.preventDefault();
      window.scrollTo({ top: 0, behavior: "instant" });
    }
  }
  return (
    <>
      <div className="nav-body">
        <nav className="workspace-nav" aria-label={c.web}>
          {navigation.links.map(({ id, icon: Icon, label, upgrade, to }) => (
            <Hint
              key={id}
              label={upgrade ? label + " · " + t("pricing.pro.name") : label}
              show={compact}
            >
              <Link
                to={to}
                aria-current={active === id && !upgrade && !showingSettings ? "page" : undefined}
                aria-haspopup={upgrade ? "dialog" : undefined}
                className="nav-item"
                data-nav-id={id}
                onClick={(event) => follow(event, upgrade ? undefined : id)}
              >
                <Icon />
                <span className="nav-label">{label}</span>
                {upgrade && <span className="nav-plan">{t("pricing.pro.name")}</span>}
              </Link>
            </Hint>
          ))}
        </nav>
        {tools.length > 0 && (
          <section className="nav-tools" aria-label={copy.tools}>
            <h2>{copy.tools}</h2>
            {tools.map(({ id, icon: Icon, label, disabled, open }) => (
              <Hint key={id} label={label} show={compact}>
                <button
                  type="button"
                  className="nav-item"
                  data-book-tool={id}
                  aria-haspopup="dialog"
                  disabled={disabled}
                  onClick={() => {
                    dismiss?.();
                    open();
                  }}
                >
                  <Icon />
                  <span className="nav-label">{label}</span>
                </button>
              </Hint>
            ))}
          </section>
        )}
      </div>
      {account.plan === "free" && (
        <Hint label={copy.upgrade} show={compact}>
          <Link
            to={WEB_ROUTES.subscription}
            className="nav-item nav-upgrade"
            aria-haspopup="dialog"
            onClick={(event) => follow(event)}
          >
            <Gem />
            <span className="nav-label">{copy.upgrade}</span>
          </Link>
        </Hint>
      )}
    </>
  );
}

function Brand() {
  const { t } = useI18n();
  return (
    <div className="nav-brand">
      <BrandLogo className="h-6 w-6" />
      {t("brand.wordmark")}
    </div>
  );
}

function MobileSidebar({ picker, logos, ...navigation }: SidebarProps) {
  const { t, lang } = useI18n();
  const c = workspaceCopy[lang];
  const current = picker.books.find((book) => book.vault_id === picker.selected);
  const [open, setOpen] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  function dismiss() {
    // Close synchronously so a tool dialog takes focus outside the drawer.
    dialog.current?.close();
    setOpen(false);
  }
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!open || !element) return;
    element.showModal();
    return () => element.close();
  }, [open]);
  return (
    <aside className="workspace-mobile-bar" aria-label={c.web}>
      <button
        type="button"
        className="workspace-menu-toggle nav-icon"
        aria-label={t("nav.menu")}
        aria-expanded={open}
        aria-controls="workspace-drawer"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <Menu />
      </button>
      <div className="nav-mobile-book">
        <BookPicker {...picker} logos={logos} settingsPath={navigation.settingsPath} />
      </div>
      <AccountMenu
        {...navigation.account}
        accountPath={navigation.accountPath}
        accountActive={navigation.accountActive}
        workspace={
          current && navigation.settingsPath
            ? {
                book: current,
                logo: logos?.get(current.vault_id),
                path: navigation.settingsPath,
                active: navigation.settingsActive,
              }
            : undefined
        }
      />
      <dialog
        id="workspace-drawer"
        aria-label={c.web}
        className="nav-drawer"
        ref={dialog}
        onCancel={(event) => {
          event.preventDefault();
          dismiss();
        }}
        onClick={(event) => {
          if (event.target === event.currentTarget) dismiss();
        }}
      >
        <div className="nav-rail">
          <div className="nav-top">
            {current ? <BookName book={current} logo={logos?.get(current.vault_id)} /> : <Brand />}
            <button type="button" className="nav-icon" aria-label={c.close} onClick={dismiss}>
              <X />
            </button>
          </div>
          <Navigation {...navigation} compact={false} dismiss={dismiss} />
        </div>
      </dialog>
    </aside>
  );
}

export function WorkspaceSidebar(props: SidebarProps) {
  const mobile = useSyncExternalStore(
    watchSize,
    () => window.matchMedia(smallViewport).matches,
    () => false,
  );
  const [prefersCompact, setCompact] = useState(readCompact);
  const { lang } = useI18n();
  const text = navigationCopy[lang];
  const compact = props.settingsMode || prefersCompact;
  useEffect(() => {
    try {
      localStorage.setItem(compactKey, prefersCompact ? "1" : "0");
    } catch {
      /* Per-tab state still works. */
    }
  }, [prefersCompact]);
  if (mobile) return <MobileSidebar {...props} />;
  const label = compact ? text.expand : text.compact;
  const book = props.picker.books.find((candidate) => candidate.vault_id === props.picker.selected);
  return (
    <Tooltip.Provider delayDuration={250}>
      <aside
        className="workspace-sidebar nav-rail"
        aria-label={workspaceCopy[lang].web}
        data-compact={compact}
      >
        <div className="nav-dock">
          <Hint show={true} label="Kaata">
            <Link
              to={WEB_ROUTES.workspace}
              className="nav-icon nav-home"
              aria-label="Kaata"
              onClick={(event) => {
                if (
                  event.metaKey ||
                  event.ctrlKey ||
                  event.shiftKey ||
                  event.altKey ||
                  event.button !== 0
                )
                  return;
                props.onLedger();
                if (props.active === "ledger" && !props.settingsMode)
                  window.scrollTo({ top: 0, behavior: "instant" });
              }}
            >
              <BrandLogo />
            </Link>
          </Hint>
          <div className="nav-book-slot">
            <BookPicker
              {...props.picker}
              logos={props.logos}
              settingsPath={props.settingsPath}
              dock
            />
          </div>
          <div className="nav-footer">
            <AccountMenu
              {...props.account}
              accountPath={props.accountPath}
              accountActive={props.accountActive}
              workspace={
                book && props.settingsPath
                  ? {
                      book,
                      logo: props.logos?.get(book.vault_id),
                      path: props.settingsPath,
                      active: props.settingsActive,
                    }
                  : undefined
              }
              dock
            />
          </div>
        </div>
        <div className="nav-context">
          {!props.settingsMode && (
            <div className="nav-context-header">
              {!compact && (book ? <BookName book={book} showIcon={false} /> : <Brand />)}
              <Hint show={true} label={label}>
                <button
                  type="button"
                  aria-expanded={!compact}
                  className="nav-icon nav-collapse"
                  onClick={() => setCompact((value) => !value)}
                  aria-label={label}
                >
                  {compact ? <PanelLeft /> : <ChevronsLeft />}
                </button>
              </Hint>
            </div>
          )}
          <Navigation {...props} compact={compact} />
        </div>
      </aside>
    </Tooltip.Provider>
  );
}
