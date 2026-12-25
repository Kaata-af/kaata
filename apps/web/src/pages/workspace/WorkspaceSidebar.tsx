import * as Tooltip from "@radix-ui/react-tooltip";
import {
  ChevronLeft,
  Gem,
  PanelLeftClose,
  PanelLeftOpen,
  Settings2,
  type LucideIcon,
} from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactElement,
  type ReactNode,
} from "react";
import { Link } from "react-router-dom";
import { BrandLogo } from "../../components/BrandLogo";
import { useI18n } from "../../lib/i18n";
import { hawalaCopy } from "../../lib/mobile-domain";
import {
  BOOK_SETTINGS_PATHS,
  WEB_ROUTES,
  WORKSPACE_PATHS,
  type BookSettingsSection,
  type SettingsRoute,
  type WorkspaceSection,
} from "../../lib/web-routes";
import { workspaceCopy } from "./copy";
import { posCopy } from "./inventory-pos-copy";
import { settingsCopy, settingsGroups } from "./settings-navigation";
import { SMALL_SCREEN, useMedia } from "./use-media";
import { AccountMenu, BookPicker, type AccountProps, type BookPickerProps } from "./WorkspaceMenus";
import {
  bookkeepingSections,
  inventorySections,
  navigationCopy,
  navigationItems,
  roleLabel,
  workspaceProduct,
  workspaceProducts,
  type BookActions,
  type InventorySection,
  type SectionAccess,
} from "./workspace-navigation";
import "./WorkspaceSidebar.css";

type SidebarProps = {
  active: WorkspaceSection;
  access: SectionAccess;
  actions: BookActions;
  picker: BookPickerProps;
  account: AccountProps;
  // Where the rail reopens Inventory: the products or the point of sale.
  inventoryPage?: InventorySection;
  onLedger: () => void;
  settings?: SettingsRoute;
  settingsSections?: readonly BookSettingsSection[];
  settingsPath?: string;
  accountPath?: string;
  logos?: ReadonlyMap<string, string>;
  // Phones and tablets open the same two columns over the page.
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
};

type ColumnProps = Omit<SidebarProps, "open" | "onOpenChange"> & {
  compact?: boolean;
  onCompact?: (compact: boolean) => void;
  dismiss?: () => void;
};

const compactKey = "kaata_web_nav_compact";
function readCompact() {
  try {
    return localStorage.getItem(compactKey) === "1";
  } catch {
    return false;
  }
}

// The page card scrolls on wide screens and the document scrolls on phones.
function scrollPageToTop() {
  document.getElementById("workspace-main")?.scrollTo({ top: 0, behavior: "instant" });
  window.scrollTo({ top: 0, behavior: "instant" });
}

function opensElsewhere(event: MouseEvent) {
  return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0;
}

// One rule for every section link in either column.
function useFollow({ active, settings, onLedger, dismiss }: ColumnProps) {
  return (event: MouseEvent<HTMLAnchorElement>, id?: WorkspaceSection) => {
    if (opensElsewhere(event)) return;
    dismiss?.();
    if (!id) {
      if (!event.currentTarget.hasAttribute("aria-haspopup"))
        document.getElementById("workspace-main")?.focus({ preventScroll: true });
      return;
    }
    if (id === "ledger") onLedger();
    document.getElementById("workspace-main")?.focus({ preventScroll: true });
    if (id === active && !settings) {
      event.preventDefault();
      scrollPageToTop();
    }
  };
}

function Hint({
  children,
  label,
  show = true,
}: {
  children: ReactElement;
  label: string;
  show?: boolean;
}) {
  const { isRTL } = useI18n();
  if (!show) return children;
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          className="nav-hint"
          side={isRTL ? "left" : "right"}
          sideOffset={8}
          collisionPadding={8}
        >
          {label}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}

function Rail(props: ColumnProps) {
  const { access, account, actions, active, compact, dismiss, onCompact, picker, settings } = props;
  const { inventoryPage = "inventory" } = props;
  const { lang, t } = useI18n();
  const text = navigationCopy[lang];
  const follow = useFollow(props);
  const { links } = navigationItems(lang, access, actions);
  // A collapsed sidebar has no second column, so its rail carries every page.
  const order: readonly WorkspaceSection[] = compact
    ? [...bookkeepingSections, ...inventorySections, "hawala"]
    : workspaceProducts;
  const current = compact ? active : workspaceProduct(active);
  const book = picker.books.find((candidate) => candidate.vault_id === picker.selected);
  const pointer = !dismiss;
  return (
    <div className="nav-rail">
      <Hint show={pointer} label="Kaata">
        <Link
          to={WEB_ROUTES.workspace}
          className="nav-home"
          aria-label="Kaata"
          onClick={(event) => {
            if (opensElsewhere(event)) return;
            dismiss?.();
            props.onLedger();
            if (active === "ledger" && !settings) scrollPageToTop();
          }}
        >
          <BrandLogo className="h-7 w-7" />
        </Link>
      </Hint>
      <BookPicker
        {...picker}
        logos={props.logos}
        settingsPath={props.settingsPath}
        membersPath={
          props.settingsSections?.includes("members") ? BOOK_SETTINGS_PATHS.members : undefined
        }
        hint={pointer ? (book?.name ?? workspaceCopy[lang].kaatas) : undefined}
        onNavigate={dismiss}
      />
      <div className="nav-products">
        {order
          .flatMap((id) => links.filter((link) => link.id === id))
          .map(({ id, icon: Icon, label, upgrade, to }) => {
            // The product opens where it was left. A page link opens itself.
            const page = id === "inventory" && !compact ? inventoryPage : id;
            return (
              <Link
                key={id}
                to={upgrade ? to : WORKSPACE_PATHS[page]}
                aria-current={
                  !settings && !upgrade && id === current ? (compact ? "page" : "true") : undefined
                }
                aria-haspopup={upgrade ? "dialog" : undefined}
                className="nav-product"
                data-nav-product={id}
                onClick={(event) => follow(event, upgrade ? undefined : page)}
              >
                <span className="nav-product-icon">
                  <Icon />
                  {upgrade && <Gem className="nav-product-plan" />}
                </span>
                <span className="nav-product-label">{label}</span>
                {upgrade && <span className="nav-sr"> · {t("pricing.pro.name")}</span>}
              </Link>
            );
          })}
      </div>
      <div className="nav-rail-end">
        {compact && onCompact && (
          <Hint label={text.expand}>
            <button
              type="button"
              className="nav-icon nav-collapse"
              aria-expanded={false}
              aria-label={text.expand}
              onClick={() => onCompact(false)}
            >
              <PanelLeftOpen />
            </button>
          </Hint>
        )}
        <AccountMenu
          {...account}
          accountPath={props.accountPath}
          accountActive={settings?.scope === "account"}
          hint={pointer ? workspaceCopy[lang].account : undefined}
          onNavigate={dismiss}
        />
      </div>
    </div>
  );
}

function PanelGroup({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <div className="nav-group" role="group" aria-label={label}>
      {label && <h2>{label}</h2>}
      {children}
    </div>
  );
}

function PanelLink({
  current,
  icon: Icon,
  id,
  label,
  to,
  onClick,
}: {
  current?: boolean;
  icon: LucideIcon;
  id: string;
  label: string;
  to: string;
  onClick: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  return (
    <Link
      to={to}
      aria-current={current ? "page" : undefined}
      className="nav-item"
      data-nav-id={id}
      onClick={onClick}
    >
      <Icon />
      <span className="nav-label">{label}</span>
    </Link>
  );
}

function Panel(props: ColumnProps) {
  const { access, account, actions, active, dismiss, onCompact, picker, settings } = props;
  const { lang } = useI18n();
  const text = navigationCopy[lang];
  const follow = useFollow(props);
  const { links, tools } = navigationItems(lang, access, actions);
  const book = picker.books.find((candidate) => candidate.vault_id === picker.selected);
  const product = workspaceProduct(active);
  const bookName = book ? <bdi>{book.name}</bdi> : null;

  function page(id: WorkspaceSection, label?: string) {
    const link = links.find((candidate) => candidate.id === id && !candidate.upgrade);
    if (!link) return null;
    return (
      <PanelLink
        key={id}
        id={id}
        icon={link.icon}
        label={label ?? link.label}
        to={link.to}
        current={id === active}
        onClick={(event) => follow(event, id)}
      />
    );
  }

  const bookkeeping = bookkeepingSections.map((id) => page(id));
  return (
    <div className="nav-panel">
      <div className="nav-panel-area" key={settings ? "settings" : product}>
        <div className="nav-panel-header">
          {settings && (
            <Link
              to={WEB_ROUTES.workspace}
              className="nav-back"
              aria-label={settingsCopy[lang].back}
              onClick={(event) => follow(event)}
            >
              <ChevronLeft />
            </Link>
          )}
          <div className="nav-title">
            <strong>
              {settings
                ? settingsCopy[lang].settings
                : product === "ledger"
                  ? (bookName ?? "Kaata")
                  : links.find((link) => link.id === product)?.label}
            </strong>
            {book && (
              <small>
                {settings || product !== "ledger"
                  ? bookName
                  : book.archived_at_ms
                    ? text.archived
                    : roleLabel(lang, book.role)}
              </small>
            )}
          </div>
          {onCompact && !settings && (
            <Hint label={text.compact}>
              <button
                type="button"
                className="nav-icon nav-collapse"
                aria-expanded={true}
                aria-label={text.compact}
                onClick={() => onCompact(true)}
              >
                <PanelLeftClose />
              </button>
            </Hint>
          )}
        </div>
        <div className="nav-panel-body">
          {settings ? (
            settingsGroups(lang, props.settingsSections ?? []).map((group) => (
              <PanelGroup key={group.scope} label={group.label}>
                {group.items.map((item) => (
                  <PanelLink
                    key={item.id}
                    {...item}
                    current={settings.scope === group.scope && settings.section === item.id}
                    onClick={(event) => follow(event)}
                  />
                ))}
              </PanelGroup>
            ))
          ) : (
            <>
              {product === "ledger" ? (
                <PanelGroup>{bookkeeping}</PanelGroup>
              ) : (
                <>
                  <PanelGroup>
                    {page(
                      product,
                      product === "hawala" ? hawalaCopy[lang].journal : posCopy[lang].products,
                    )}
                    {product === "inventory" && page("pos")}
                    {product === "hawala" && props.settingsSections?.includes("hawala") && (
                      <PanelLink
                        id="hawala-settings"
                        icon={Settings2}
                        label={hawalaCopy[lang].settings}
                        to={BOOK_SETTINGS_PATHS.hawala}
                        onClick={(event) => follow(event)}
                      />
                    )}
                  </PanelGroup>
                  <PanelGroup label={text.bookkeeping}>{bookkeeping}</PanelGroup>
                </>
              )}
              {(props.settingsPath || tools.length > 0) && (
                <PanelGroup label={text.tools}>
                  {tools
                    .filter((tool) => tool.id !== "settings" || !props.settingsPath)
                    .map(({ id, icon: Icon, label, disabled, open }) => (
                      <button
                        key={id}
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
                    ))}
                  {props.settingsPath && (
                    <PanelLink
                      id="settings"
                      icon={Settings2}
                      label={text.settings}
                      to={props.settingsPath}
                      onClick={(event) => follow(event)}
                    />
                  )}
                </PanelGroup>
              )}
            </>
          )}
        </div>
      </div>
      {account.plan === "free" && (
        <div className="nav-panel-footer">
          <Link
            to={WEB_ROUTES.subscription}
            className="nav-upgrade"
            aria-haspopup="dialog"
            onClick={(event) => follow(event)}
          >
            <Gem />
            {text.upgrade}
          </Link>
        </div>
      )}
    </div>
  );
}

function Columns(props: ColumnProps) {
  const { lang } = useI18n();
  return (
    <nav className="nav-columns" aria-label={workspaceCopy[lang].web}>
      <Rail {...props} />
      {!props.compact && <Panel {...props} />}
    </nav>
  );
}

// The page behind a modal dialog cannot be reached, so closing first hands
// focus back to the page before a link or another dialog takes over.
function Drawer({ open = false, onOpenChange, ...props }: SidebarProps) {
  const { lang } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  function dismiss() {
    dialog.current?.close();
    onOpenChange?.(false);
  }
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!open || !element) return;
    element.showModal();
    return () => element.close();
  }, [open]);
  return (
    <dialog
      id="workspace-drawer"
      aria-label={workspaceCopy[lang].web}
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
      {open && (
        <Columns
          {...props}
          dismiss={dismiss}
          picker={{
            ...props.picker,
            onSelect: (id) => {
              dismiss();
              props.picker.onSelect(id);
            },
            onCreate: () => {
              dismiss();
              props.picker.onCreate();
            },
          }}
        />
      )}
    </dialog>
  );
}

export function WorkspaceSidebar({ open, onOpenChange, ...props }: SidebarProps) {
  const small = useMedia(SMALL_SCREEN);
  const [prefersCompact, setCompact] = useState(readCompact);
  useEffect(() => {
    try {
      localStorage.setItem(compactKey, prefersCompact ? "1" : "0");
    } catch {
      /* Per-tab state still works. */
    }
  }, [prefersCompact]);
  // A phone turned sideways, or a window made wide, already has the columns.
  useEffect(() => {
    if (!small && open) onOpenChange?.(false);
  }, [small, open, onOpenChange]);
  if (small) return <Drawer {...props} open={open} onOpenChange={onOpenChange} />;
  // Settings keep their list of sections in the second column.
  const compact = prefersCompact && !props.settings;
  return (
    <Tooltip.Provider delayDuration={100}>
      <aside className="workspace-sidebar" data-compact={compact}>
        <Columns {...props} compact={compact} onCompact={setCompact} />
      </aside>
    </Tooltip.Provider>
  );
}
