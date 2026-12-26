import * as Tooltip from "@radix-ui/react-tooltip";
import {
  ChevronLeft,
  PanelLeftClose,
  PanelLeftOpen,
  Settings2,
  UserRoundSearch,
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
import { BrandLogo } from "../../components/BrandLogo";
import { GoldIcon } from "../../components/GoldIcon";
import { useI18n } from "../../lib/i18n";
import { hawalaCopy } from "../../lib/mobile-domain";
import {
  BOOK_SETTINGS_PATHS,
  PRODUCT_SETTINGS_PATHS,
  WEB_ROUTES,
  WORKSPACE_PATHS,
  personPath,
  workspacePath,
  workspaceProducts,
  type BookSettingsSection,
  type PeopleRoute,
  type SettingsRoute,
  type WorkspaceProduct,
  type WorkspaceSection,
} from "../../lib/web-routes";
import { workspaceCopy } from "./copy";
import { posCopy } from "./inventory-pos-copy";
import { bookDetail } from "./KaataDeletion";
import { opensElsewhere, PageLink } from "./PageLink";
import { settingsArea, settingsCopy } from "./settings-navigation";
import { SupportMenu } from "./SupportMenu";
import { SMALL_SCREEN, useMedia } from "./use-media";
import {
  AccountMenu,
  accountName,
  BookPicker,
  type AccountProps,
  type BookPickerProps,
} from "./WorkspaceMenus";
import {
  bookkeepingSections,
  navigationCopy,
  navigationItems,
  productSections,
  type InventorySection,
  type SectionAccess,
} from "./workspace-navigation";
import "./WorkspaceSidebar.css";

type SidebarProps = {
  active: WorkspaceSection;
  // The product around that page. The second column lists its pages.
  product: WorkspaceProduct;
  access: SectionAccess;
  peopleRoute?: PeopleRoute;
  picker: BookPickerProps;
  account: AccountProps;
  // Where the rail reopens Inventory: the products or the point of sale.
  inventoryPage?: InventorySection;
  onLedger: () => void;
  settings?: SettingsRoute;
  settingsSections?: readonly BookSettingsSection[];
  settingsPath?: string;
  // The page that the settings were opened from.
  backPath?: string;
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

// One rule for every link in either column. The page that is already open
// scrolls back to its top, and the ledger also closes its customer.
function useFollow({ active, product, peopleRoute, settings, onLedger, dismiss }: ColumnProps) {
  const here = settings
    ? undefined
    : peopleRoute
      ? peopleRoute.accountId
        ? personPath(peopleRoute.accountId)
        : WEB_ROUTES.people
      : workspacePath(active, product);
  return (event: MouseEvent<HTMLAnchorElement>) => {
    if (opensElsewhere(event)) return;
    dismiss?.();
    if (event.currentTarget.hasAttribute("aria-haspopup")) return;
    document.getElementById("workspace-main")?.focus({ preventScroll: true });
    if (event.currentTarget.pathname !== here) return;
    event.preventDefault();
    if (active === "ledger" && !peopleRoute) onLedger();
    scrollPageToTop();
  };
}

// The pages of the open product, then the bookkeeping that every product has.
function usePages({
  access,
  active,
  product,
  peopleRoute,
  settings,
  settingsSections,
}: ColumnProps) {
  const { lang } = useI18n();
  const links = navigationItems(lang, access, product);
  const names: Partial<Record<WorkspaceSection, string>> = {
    hawala: hawalaCopy[lang].journal,
    inventory: posCopy[lang].products,
  };
  // Elsewhere the hawala cash is a tab of the Daybook.
  const open = active === "hawalacash" && product !== "hawala" ? "transactions" : active;
  const page = (id: WorkspaceSection) =>
    links
      .filter((link) => link.id === id && !link.upgrade)
      .map(({ icon, label, to }) => ({
        id: id as string,
        icon,
        label: names[id] ?? label,
        to,
        current: !settings && !peopleRoute && id === open,
      }));
  const own = productSections[product].flatMap(page);
  if (product === "hawala" && settingsSections?.includes("hawala"))
    own.push({
      id: "hawala-settings",
      icon: Settings2,
      label: hawalaCopy[lang].settings,
      to: PRODUCT_SETTINGS_PATHS.hawala,
      current: settings?.product === "hawala",
    });
  return { own, shared: bookkeepingSections.flatMap(page) };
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
  const { access, account, compact, dismiss, onCompact, picker, product, settings } = props;
  const { inventoryPage = "inventory" } = props;
  const { lang, t } = useI18n();
  const text = navigationCopy[lang];
  const follow = useFollow(props);
  const links = navigationItems(lang, access);
  const { own, shared } = usePages(props);
  const book = picker.books.find((candidate) => candidate.vault_id === picker.selected);
  const pointer = !dismiss;
  const inSettings = !!settings && !settings.product;
  // A collapsed sidebar has no second column, so the rail lists the product's
  // other pages. The ledger and the product's first page are above them already,
  // and the journal's menu has the slip settings.
  const above = ["ledger", product, "hawala-settings"];
  const pages = compact ? [...own, ...shared].filter(({ id }) => !above.includes(id)) : [];
  if (compact && !inSettings && product === "ledger")
    pages.push({
      id: "people",
      icon: UserRoundSearch,
      label: text.people,
      to: WEB_ROUTES.people,
      current: !!props.peopleRoute,
    });
  const onPage = pages.some(({ current }) => current);
  return (
    <div className="nav-rail">
      <Hint show={pointer} label="Kaata">
        <PageLink
          to={WEB_ROUTES.workspace}
          className="nav-home"
          aria-label="Kaata"
          onClick={follow}
        >
          <BrandLogo className="h-7 w-7" />
        </PageLink>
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
        {workspaceProducts
          .flatMap((id) => links.filter((link) => link.id === id))
          .map(({ id, icon, label, upgrade, to }) => {
            // The product opens where it was left. A page link opens itself.
            const page = id === "inventory" && !compact ? inventoryPage : id;
            const open = !inSettings && !upgrade && id === product;
            return (
              <RailLink
                key={id}
                id={id}
                icon={icon}
                label={label}
                to={upgrade ? to : WORKSPACE_PATHS[page]}
                current={open && (compact && !onPage ? "page" : "true")}
                upgrade={upgrade ? t("pricing.pro.name") : undefined}
                onClick={follow}
              />
            );
          })}
      </div>
      {pages.length > 0 && (
        <div className="nav-products nav-pages">
          {pages.map(({ current, ...page }) => (
            <RailLink key={page.id} {...page} current={current && "page"} onClick={follow} />
          ))}
        </div>
      )}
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
        <SupportMenu code={account.code} onNavigate={dismiss} />
        <AccountMenu
          {...account}
          settingsPath={props.settingsPath}
          settings={inSettings ? settings.scope : undefined}
          hint={pointer ? workspaceCopy[lang].account : undefined}
          onNavigate={dismiss}
        />
      </div>
    </div>
  );
}

function RailLink({
  current,
  icon: Icon,
  id,
  label,
  to,
  upgrade,
  onClick,
}: {
  current: "page" | "true" | false;
  icon: LucideIcon;
  id: string;
  label: string;
  to: string;
  // The plan that opens this product, when the seat does not have it yet.
  upgrade?: string;
  onClick: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  return (
    <PageLink
      to={to}
      aria-current={current || undefined}
      aria-haspopup={upgrade ? "dialog" : undefined}
      className="nav-product"
      data-nav-product={id}
      onClick={onClick}
    >
      <span className="nav-product-icon">
        <Icon />
        {upgrade && <GoldIcon className="nav-product-plan" />}
      </span>
      <span className="nav-product-label">{label}</span>
      {upgrade && <span className="nav-sr"> · {upgrade}</span>}
    </PageLink>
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
    <PageLink
      to={to}
      aria-current={current ? "page" : undefined}
      className="nav-item"
      data-nav-id={id}
      onClick={onClick}
    >
      <Icon />
      <span className="nav-label">{label}</span>
    </PageLink>
  );
}

function Panel(props: ColumnProps) {
  const { access, account, onCompact, picker, product } = props;
  const { lang } = useI18n();
  const text = navigationCopy[lang];
  const follow = useFollow(props);
  const { own, shared } = usePages(props);
  const book = picker.books.find((candidate) => candidate.vault_id === picker.selected);
  const bookName = book ? <bdi>{book.name}</bdi> : null;
  // A product's own settings open beside its pages instead.
  const settings = props.settings?.product ? undefined : props.settings;
  const area = settings && settingsArea(settings.scope, lang, props.settingsSections ?? []);
  const title = area
    ? area.title
    : product === "ledger"
      ? (bookName ?? "Kaata")
      : navigationItems(lang, access).find((link) => link.id === product)?.label;
  // Whose settings they are, or which kaata the pages belong to.
  const owner = settings?.scope === "account" ? accountName(account.user) : undefined;
  const detail =
    settings?.scope === "account"
      ? owner && <bdi>{owner}</bdi>
      : book && (settings || product !== "ledger" ? bookName : bookDetail(book, lang));

  return (
    <div className="nav-panel">
      <div className="nav-panel-area" key={settings?.scope ?? product}>
        <div className="nav-panel-header">
          {settings && (
            <PageLink
              to={props.backPath ?? WEB_ROUTES.workspace}
              className="nav-back"
              aria-label={settingsCopy[lang].back}
              onClick={follow}
            >
              <ChevronLeft />
            </PageLink>
          )}
          <div className="nav-title">
            <strong>{title}</strong>
            {detail && <small>{detail}</small>}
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
          {area ? (
            <PanelGroup>
              {area.pages.map((page) => (
                <PanelLink
                  key={page.id}
                  {...page}
                  current={settings?.section === page.id}
                  onClick={follow}
                />
              ))}
            </PanelGroup>
          ) : (
            <>
              {own.length > 0 && (
                <PanelGroup>
                  {own.map((page) => (
                    <PanelLink key={page.id} {...page} onClick={follow} />
                  ))}
                </PanelGroup>
              )}
              <PanelGroup label={own.length ? text.bookkeeping : undefined}>
                {shared.map((page) => (
                  <PanelLink key={page.id} {...page} onClick={follow} />
                ))}
              </PanelGroup>
              {product === "ledger" && (
                <PanelGroup>
                  <PanelLink
                    current={!!props.peopleRoute}
                    id="people"
                    icon={UserRoundSearch}
                    label={text.people}
                    to={WEB_ROUTES.people}
                    onClick={follow}
                  />
                </PanelGroup>
              )}
            </>
          )}
        </div>
      </div>
      {account.plan === "free" && (
        <div className="nav-panel-footer">
          <PageLink
            to={WEB_ROUTES.subscription}
            className="nav-upgrade"
            aria-haspopup="dialog"
            onClick={follow}
          >
            <GoldIcon />
            {text.upgrade}
          </PageLink>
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
            onEdit: (id) => {
              dismiss();
              props.picker.onEdit(id);
            },
            onDelete: (book) => {
              dismiss();
              props.picker.onDelete(book);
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
  const compact = prefersCompact && (!props.settings || !!props.settings.product);
  return (
    <Tooltip.Provider delayDuration={100}>
      <aside className="workspace-sidebar" data-compact={compact}>
        <Columns {...props} compact={compact} onCompact={setCompact} />
      </aside>
    </Tooltip.Provider>
  );
}
