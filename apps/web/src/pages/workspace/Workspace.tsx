import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useLocation, useNavigate, useNavigationType } from "react-router-dom";
import {
  BOOK_SETTINGS_PATHS,
  WEB_ROUTES,
  WORKSPACE_PATHS,
  personPath,
  workspacePath,
  workspaceSection,
  type BookSettingsSection,
  type PeopleRoute,
  type SettingsRoute,
  type WorkspaceProduct,
  type WorkspaceSection,
} from "../../lib/web-routes";
import { useToast } from "../../components/Toast";
import { AppOpening } from "../../components/AppOpening";
import { paintBrowserBar, useDark } from "../../lib/appearance";
import { useI18n } from "../../lib/i18n";
import { webCustomerNumbersAvailable } from "../../lib/web-customer-numbers";
import { createWebLive } from "../../lib/web-live";
import { createDownloadOrder, createWebRefresh } from "../../lib/web-refresh";
import { transactionAccess } from "../../lib/web-transactions";
import { inventorySeatAccess } from "../../lib/web-inventory-access";
import { canWebBalanceExchange, canWebTransfer, isTransferAccount } from "../../lib/web-transfer";
import { cashCopy, hawalaCopy, transferCopy } from "../../lib/mobile-domain";
import {
  canActInWebBook,
  canCreateInWebBook,
  hideWebTotals,
  limitedWebBook,
  webBookScope,
  type WebLedgerPermission,
} from "../../lib/web-visibility";
import {
  getWebSession,
  isSameWebSession,
  WebApiError,
  type WebSession,
} from "../../lib/web-auth";
import {
  getWebLedger,
  getWebWriteSupport,
  emptyWebPeople,
  hasPendingWebWrite,
  onlyUnusedInvitations,
  WebStockError,
  WebPendingUnitChange,
  retryPendingWebWrite,
  listWebVaults,
  saveLastWebVault,
  renameWebVault,
  deleteWebVault,
  restoreWebVault,
  setWebAutoCustomerNumbers,
  updateWebBillSettings,
  type WebEntry,
  type WebLedger,
  type WebPerson,
  type WebVaultList,
} from "../../lib/web-ledger";
import {
  forgetCopies,
  forgetLedgerCopy,
  keepBooksCopy,
  keepLedgerCopy,
  keepLimitsCopy,
  keepProfileCopy,
  readBooksCopy,
  readLedgerCopy,
  refreshTabCopies,
} from "../../lib/web-copies";
import {
  dropOutboxItems,
  enableOutbox,
  outboxItems,
  projectOutbox,
  sendOutbox,
  sentOutboxItems,
  startOutbox,
  unsentWork,
} from "../../lib/web-outbox";
import { refreshFeedCopy, type FeedName } from "../../lib/web-feeds";
import { leaveWeb, UnsentWorkError, WebStoreUpgradeBlocked } from "../../lib/web-store";
import { NewVersionNotice } from "./AppUpdate";
import { UnsentNotices, UnsentRows, UnsentWorkDialog, useOutbox } from "./UnsentWork";
import { unsentCopy } from "./unsent-copy";
import { PendingUnitNotice } from "./PendingUnitNotice";
import { LedgerRefresh } from "./ledger-refresh";
import { SignOutDialog } from "./SignOutDialog";
import { workspaceCopy } from "./copy";
import { CreditPanel } from "./CreditPanel";
import { RialSettings } from "./RialSettings";
import { CurrencySettings } from "./CurrencySettings";
import { useWorkspaceGold, WebProAccess } from "./WebPro";
import { AccountPages } from "./AccountPages";
import { useProfileFlow } from "./WebProfile";
import { webProAccountCode } from "../../lib/web-pro";
import { SharedInvitation } from "./SharedInvitation";
import { CustomerGroupsDialog } from "./CustomerGroups";
import { vaultSettingsSections, WebVaultSettings } from "./WebVaultSettings";
import { SettingsBookLogo, SettingsUnavailable, WorkspaceSettings } from "./WorkspaceSettings";
import { ConfirmKaataDelete, DeletedKaata, DeleteKaata, type NamedBook } from "./KaataDeletion";
import { deletionCopy } from "./deletion-copy";
import { HawalaSettingsCards } from "./HawalaNumberSettings";
import { HawalaSettingsDialog } from "./HawalaSettingsDialog";
import { useHawalaSettings } from "./useHawalaSettings";
import { BalanceOverview } from "./BalanceOverview";
import { Transactions } from "./Transactions";
import { HawalaJournal } from "./HawalaJournal";
import { HawalaHistoryAccess } from "./EntryNote";
import { HawalaNoteAccess, HawalaNoteDialog } from "./HawalaNotes";
import { TransferDialog } from "./TransferDialog";
import { Inventory } from "./Inventory";
import { newInventory } from "./stock-switch";
import { StockPage } from "./StockPage";
import {
  InventoryBookSeat,
  InventoryModuleVisible,
  InventoryTransactionAccess,
} from "./use-inventory";
import { Dashboard } from "./Dashboard";
import { Rates } from "./Rates";
import { RateSettings } from "./RateSettings";
import { ratesCopy } from "./rates-copy";
import { ExchangeRatesContext, useExchangeRates } from "./useExchangeRates";
import { backStack, openPage } from "./back-stack";
import { useDialogGestures } from "./dialog-gestures";
import { dashboardCopy } from "./dashboard-model";
import { inventoryCopy } from "./inventory-copy";
import { transactionsCopy } from "./transactions-copy";
import { PeoplePane } from "./PeoplePane";
import { PeopleDirectory } from "./PeopleDirectory";
import { PersonPane } from "./PersonPane";
import { SettledListChoice, settledListCopy, useHiddenSettledCustomers } from "./SettledListChoice";
import { PeopleDock } from "./SelectionDocks";
import { SelectButton } from "./SelectionPanel";
import { PHONE, SMALL_SCREEN, useMedia } from "./use-media";
import { isSharedCustomer } from "./customer-removal";
import { useCustomerRemoval } from "./use-customer-removal";
import { useHiddenCustomers, useKeptInList } from "./use-list-preferences";
import type { TransferStart } from "./use-private-tallies";
import { useSelection } from "./use-selection";
import { WorkspaceHeader, WorkspacePageContext } from "./WorkspaceHeader";
import { BookPicker, type BookPickerProps } from "./WorkspaceMenus";
import { WorkspaceSidebar } from "./WorkspaceSidebar";
import {
  detectedWorkspaceModule,
  readModulePreferences,
  visibleWorkspaceModules,
  writeModulePreferences,
  type WorkspaceModule,
} from "./workspace-modules";
import {
  inventoryPageName,
  availableSection,
  readBookChoice,
  readInventoryPage,
  readLedgerPlace,
  rememberBookChoice,
  rememberInventoryPage,
  sectionRedirect,
  type LedgerPlace,
  type SectionAccess,
} from "./workspace-navigation";
import { mutationError, WorkspaceModal, type Modal } from "./WorkspaceModal";
import { Empty, Icon, Notice } from "./WorkspaceUI";
import {
  canRenameWebVault,
  renameLegacyWebVault,
  setInventoryAccess,
  setLegacyWebVaultDeleted,
  setTransactionPermission,
  type WebVaultSettingsBook,
} from "../../lib/web-vault-settings";
import {
  clearSharedInvitation,
  pendingSharedInvitation,
  watchSharedInvitation,
} from "../../lib/web-shared-invite";
import { setKeepSettledCustomer } from "../../lib/web-keep-settled-customers";
import { rememberWorkspaceReturn } from "../../lib/web-workspace-return";
import {
  balanceMap,
  localDateValue,
  peopleInView,
  personBalances,
  statementCSV,
  totals,
  type BalanceFilter,
  type PeopleSort,
  type PersonBalanceMap,
} from "./model";
import "./workspace.css";
import "./WorkspaceShell.css";

const InventoryPages = newInventory ? StockPage : Inventory;

/** The server gave no answer. That says nothing about what a person may see. */
function noAnswer(cause: unknown): boolean {
  return !(cause instanceof WebApiError) || cause.status === 0 || cause.status >= 500;
}

function permissionForModal(modal: Exclude<Modal, { kind: "vault" }>): WebLedgerPermission {
  switch (modal.kind) {
    case "person":
      return "person.add";
    case "entry":
      return "entry.create";
  }
}

export default function LedgerWorkspace({
  session,
  section,
  product,
  settingsRoute: requestedSettings,
  peopleRoute,
  children,
}: {
  session: WebSession;
  section: WorkspaceSection;
  // The product that a page shared by all of them was opened from.
  product: WorkspaceProduct;
  settingsRoute?: SettingsRoute;
  peopleRoute?: PeopleRoute;
  children?: ReactNode;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const { profile } = useProfileFlow();
  const navigate = useNavigate();
  const location = useLocation();
  const { pathname } = location;
  const arrival = useNavigationType();
  const toast = useToast();
  const { push } = toast;
  const proAccess = useWorkspaceGold(session);
  const gold = proAccess === "active";
  const [vaults, setVaults] = useState<WebVaultSettingsBook[]>([]);
  const [grantsFresh, setGrantsFresh] = useState(false);
  /** The server just refused something that the saved grants allow. */
  const [grantsWrong, setGrantsWrong] = useState(false);
  /** The server was asked which kaatas and pages this person may open. */
  const [accessAsked, setAccessAsked] = useState(false);
  const [vaultID, setVaultID] = useState("");
  const [loadedLedger, setLedger] = useState<WebLedger | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<BalanceFilter>("all");
  const [sort, setSort] = useState<PeopleSort>("recent");
  const [groupFilter, setGroupFilter] = useState("");
  // Gold opens over the ledger, which keeps its customer underneath.
  const [ledgerPlace, setLedgerPlace] = useState(() => readLedgerPlace(location.state));
  const inLedger = workspaceSection(pathname) === "ledger";
  if (inLedger) {
    const next = readLedgerPlace(location.state);
    if (next.person !== ledgerPlace.person || next.archived !== ledgerPlace.archived)
      setLedgerPlace(next);
  }
  const personID = ledgerPlace.person ?? null;
  const archivedPeople = !!ledgerPlace.archived;
  const [settledListPrompt, setSettledListPrompt] = useState<{
    page: string;
    vault: string;
    person: string;
  } | null>(null);
  const { hiddenSettledIds, setHidden: setSettledListHidden } = useHiddenSettledCustomers(
    session.account_id, vaultID,
  );
  const here = useRef(location);
  here.current = location;
  useEffect(() => setSettledListPrompt(null), [location.key]);
  const [toolsDialog, setToolsDialog] = useState<
    "groups" | "assign-group" | "customer-transfer" | "balance-exchange" | null
  >(null);
  const [hawalaSource, setHawalaSource] = useState<{ scope: string; id: string } | null>(null);
  /** The bill that a tally came from, looked up in the Daybook. */
  const [billSource, setBillSource] = useState<{ scope: string; target: { id: string } | { bill: string } } | null>(null);
  /** An undone transfer that is recorded once more. */
  const [transferStart, setTransferStart] = useState<TransferStart>();
  /** The tally that was recorded a moment ago stands open. */
  const [recorded, setRecorded] = useState<{ person: string; entry: string }>();
  const hiddenIds = useHiddenCustomers(vaultID);
  const keepSettledIds = useKeptInList(vaultID);
  useDialogGestures((text = c.backAgain) => push(text));
  const [navigationOpen, setNavigationOpen] = useState(false);
  const main = useRef<HTMLElement>(null);
  const personTrigger = useRef<HTMLButtonElement | null>(null);
  const focusPerson = useRef(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState(false);
  const [errorCode, setErrorCode] = useState("");
  const [reachable, setReachable] = useState(true);
  const [checkedAt, setCheckedAt] = useState<number>();
  const outbox = useOutbox();
  // A renewed credential is still the same session.
  const signedIn = useRef(session).current;
  const [unsentOpen, setUnsentOpen] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const [modal, setModal] = useState<Modal | null>(null);
  const [signingOut, setSigningOut] = useState(false);
  const [pending, setPending] = useState(hasPendingWebWrite);
  const [unitChange, setUnitChange] = useState<WebPendingUnitChange>();
  const [retrying, setRetrying] = useState(false);
  /** How much unsent work the question before signing out has to name, at least. */
  const [confirmSignout, setConfirmSignout] = useState<number>();
  const [deleting, setDeleting] = useState<NamedBook | null>(null);
  const [sharedRefreshVersion, setSharedRefreshVersion] = useState(0);
  // A second invitation must start with a fresh preview and contact selection.
  const [invitationVersion, setInvitationVersion] = useState(() =>
    pendingSharedInvitation() ? 1 : 0,
  );
  const activeVault = useRef(vaultID);
  activeVault.current = vaultID;
  const [downloads] = useState(createDownloadOrder);
  const booksVersion = useRef(0);
  const supportsSyncedBook = useRef(false);
  const bookChoiceSave = useRef(Promise.resolve());
  const foregroundBookLoads = useRef(0);
  const automaticRefresh = useRef<ReturnType<typeof createWebRefresh> | null>(null);
  const retryAfterUntil = useRef(0);
  /** The kaata whose first read has not ended. */
  const firstRead = useRef("");
  const supported = getWebWriteSupport();
  const selectedVault = vaults.find((book) => book.vault_id === vaultID);
  const [entryProduct] = useState(() =>
    product !== "ledger" && !requestedSettings && pathname !== WEB_ROUTES.subscription
      ? product
      : undefined,
  );
  const [modulePreferences, setModulePreferences] = useState(() =>
    readModulePreferences(session.account_id),
  );
  const detectedModule = detectedWorkspaceModule(selectedVault, vaults);
  const modules = visibleWorkspaceModules(detectedModule, modulePreferences, entryProduct);
  const visibleProduct = product === "ledger" || modules[product] ? product : "ledger";

  useEffect(() => {
    if (!grantsFresh || modulePreferences) return;
    // A first visit from a product sign-in can establish a layout for an empty workspace.
    // Keep that layout (or the detected one) across books and later visits.
    const saved = readModulePreferences(session.account_id);
    const initialProduct = detectedModule ?? entryProduct;
    if (!saved && !initialProduct) return;
    const next = saved ?? { initialProduct };
    setModulePreferences(next);
    if (saved) return;
    try {
      writeModulePreferences(session.account_id, next);
    } catch {
      // Keep the initial layout available for this visit when storage is blocked.
    }
  }, [detectedModule, entryProduct, grantsFresh, modulePreferences, session.account_id]);

  function changeModule(module: WorkspaceModule, visible: boolean) {
    const saved = readModulePreferences(session.account_id) ?? modulePreferences;
    const next = {
      ...visibleWorkspaceModules(detectedModule, saved, entryProduct),
      [module]: visible,
    };
    writeModulePreferences(session.account_id, next);
    setModulePreferences(next);
  }

  const hiddenHawalaSettings = requestedSettings?.section === "hawala" && !modules.hawala;
  const settingsRoute = hiddenHawalaSettings ? undefined : requestedSettings;
  const selectedScope = webBookScope(selectedVault);
  const scopeChanged = !!loadedLedger && webBookScope(loadedLedger) !== selectedScope;
  const limited = limitedWebBook(selectedVault);
  useEffect(
    () =>
      watchSharedInvitation((valid) =>
        setInvitationVersion((version) => (valid && !limited ? version + 1 : 0)),
      ),
    [limited],
  );
  const hideTotals = hideWebTotals(selectedVault);
  // What is on its way counts already, as if the server had it.
  const { ledger: latestLedger, unsent } = useMemo(
    () =>
      loadedLedger
        ? projectOutbox(loadedLedger, outbox.items)
        : { ledger: null, unsent: new Set<string>() },
    [loadedLedger, outbox.items],
  );
  const downloaded = useRef(loadedLedger);
  downloaded.current = loadedLedger;
  const ledger = scopeChanged || (limited && !online) ? null : latestLedger;
  // Restricted seats need internet, as the owner was promised.
  const recordsOffline = outbox.enabled && !limited;
  // The selected book already has its own grants. Keep its navigation in
  // place while its ledger loads, but do not enable actions until it arrives.
  const navigationBook = ledger || (loading && !scopeChanged ? selectedVault : undefined);
  const fullBook =
    !!navigationBook &&
    !!selectedVault &&
    !limited &&
    navigationBook.archived_at_ms == null &&
    selectedVault.archived_at_ms == null;
  // Offline work goes on with the grants that were true before.
  const grantsKnown = outbox.enabled ? !grantsWrong : online && grantsFresh;
  const transactionAccessAllowed =
    fullBook &&
    (selectedVault.role === "owner" || grantsKnown) &&
    transactionAccess(selectedVault, []).visible;
  const inventorySeat =
    fullBook && (selectedVault.role === "owner" || grantsKnown)
      ? (selectedVault.inventory_access ?? "legacy")
      : "hidden";
  const inventoryAccess = inventorySeatAccess(inventorySeat, gold);
  const hawalaVisible = modules.hawala && transactionAccessAllowed;
  const bookSection = settingsRoute?.scope === "book" ? settingsRoute.section : null;
  const exchange = useExchangeRates(
    vaultID,
    fullBook ? ledger?.exchange_rates : undefined,
    bookSection === "currencies",
    online,
  );
  const access: SectionAccess = {
    dashboard: fullBook,
    transactions: transactionAccessAllowed,
    // Only the ledger tells whether they are on. A link to them waits for it.
    rates: fullBook && (ledger ? exchange.on : section === "rates"),
    hawala: modules.hawala,
    inventory:
      modules.inventory && inventoryAccess.read
        ? "read"
        : modules.inventory && inventorySeat === "legacy" && proAccess === "free"
          ? "upgrade"
          : "hidden",
  };
  const activeSection = availableSection(section, access);
  const showLedger = !settingsRoute && !peopleRoute && activeSection === "ledger";
  const canReadHawala = transactionAccessAllowed && (outbox.enabled || (online && !error));
  const openHawala =
    hawalaVisible && canReadHawala
      ? (id: string) => {
          setHawalaSource({ scope: selectedScope, id });
          openPage(navigate, WORKSPACE_PATHS.hawala);
        }
      : undefined;

  const openBill = transactionAccessAllowed
    ? (number: string) => {
        setBillSource({ scope: selectedScope, target: { bill: number } });
        openPage(navigate, WORKSPACE_PATHS.transactions);
      }
    : undefined;

  useEffect(() => {
    if (activeSection !== "hawala") setHawalaSource(null);
    if (activeSection !== "transactions") setBillSource(null);
  }, [activeSection]);

  // Inventory reopens on Products or Point of sale, whichever was last in use.
  const inventoryPage =
    activeSection === "inventory" || activeSection === "pos"
      ? activeSection
      : readInventoryPage(session.account_id, vaultID);
  useEffect(() => {
    if (vaultID && !settingsRoute && (activeSection === "inventory" || activeSection === "pos"))
      rememberInventoryPage(session.account_id, vaultID, activeSection);
  }, [session.account_id, vaultID, settingsRoute, activeSection]);

  // A page opens at its top, and Back returns to where it was left. The card
  // scrolls on wide screens and the document on phones. Gold opening over the
  // page changes nothing.
  const page = peopleRoute
    ? peopleRoute.accountId
      ? personPath(peopleRoute.accountId)
      : WEB_ROUTES.people
    : workspacePath(activeSection, visibleProduct);
  const view = settingsRoute
    ? settingsRoute.scope + settingsRoute.section
    : showLedger
      ? `${page} ${archivedPeople} ${personID}`
      : page;
  // Settings lead back to the page they were opened from.
  const lastPage = useRef<string>(WEB_ROUTES.workspace);
  if (!settingsRoute) lastPage.current = page;
  else if (settingsRoute.product) lastPage.current = pathname;
  const offsets = useRef(new Map<string, number>());
  const entry = useRef(location.key);
  useLayoutEffect(() => {
    entry.current = location.key;
    const top = arrival === "POP" ? (offsets.current.get(location.key) ?? 0) : 0;
    main.current?.scrollTo({ top, behavior: "instant" });
    window.scrollTo({ top, behavior: "instant" });
    setNavigationOpen(false);
  }, [view]);
  const rememberOffset = useCallback(() => {
    offsets.current.set(entry.current, Math.max(main.current?.scrollTop ?? 0, window.scrollY));
  }, []);
  useEffect(() => {
    window.addEventListener("scroll", rememberOffset, { passive: true });
    return () => window.removeEventListener("scroll", rememberOffset);
  }, [rememberOffset]);

  // A customer, and the list of removed people, each add a step to the history.
  // Menus and dialogs close first, so their own steps are gone by then.
  const ledgerPath = workspacePath("ledger", visibleProduct);
  function showInLedger(next: LedgerPlace, replace = false) {
    backStack().after(() => {
      const { pathname: path, state } = here.current;
      const inside = workspaceSection(path) === "ledger";
      const depth = inside ? readLedgerPlace(state).depth + (replace ? 0 : 1) : 0;
      navigate(inside ? path : ledgerPath, {
        replace: replace && inside,
        state: { ...next, depth },
      });
    });
  }
  function leaveLedgerPlace(all = false) {
    backStack().after(() => {
      const { depth } = readLedgerPlace(here.current.state);
      if (depth) navigate(all ? -depth : -1);
      else navigate(ledgerPath, { replace: true });
    });
  }
  const returnToList = useRef(() => {});
  returnToList.current = () => {
    if ((personID || archivedPeople) && inLedger) leaveLedgerPlace(true);
  };

  const selectVault = useCallback((id: string, background = false, leaving = false) => {
    if (id === activeVault.current) return;
    // The first kaata to open may already have a customer to return to. A page
    // that opens next covers the customer, who is gone by the time of Back.
    if (activeVault.current && !leaving) returnToList.current();
    // Invalidate old reads immediately, before React renders the new selection.
    activeVault.current = id;
    // The server's list can arrive before the read below has begun. Without this the page
    // would count as loaded with nothing in it, and send a tool's page to the ledger.
    firstRead.current = id;
    downloads.drop();
    setLedger(null);
    setRefreshing(false);
    setLoading(!!id);
    setModal((current) => (background && current?.kind === "vault" ? current : null));
    setToolsDialog(null);
    setGroupFilter("");
    setHawalaSource(null);
    setVaultID(id);
  }, []);

  useEffect(
    () => () => {
      downloads.drop();
      booksVersion.current++;
    },
    [],
  );

  const saveBookChoice = useCallback(
    (id: string, ifUnset = false) => {
      rememberBookChoice(session.account_id, id);
      if (!supportsSyncedBook.current) return;
      const expected = getWebSession();
      if (expected?.account_id !== session.account_id || expected.install_id !== session.install_id)
        return;

      // Finish an in-flight save before publishing the latest selection.
      const write: Promise<void> = bookChoiceSave.current
        .then(async () => {
          if (bookChoiceSave.current === write) await saveLastWebVault(expected, id, ifUnset);
        })
        .catch(() => {
          if (
            !ifUnset &&
            bookChoiceSave.current === write &&
            isSameWebSession(getWebSession(), expected)
          )
            push(c.bookChoiceSyncError, "error");
        });
      bookChoiceSave.current = write;
    },
    [c.bookChoiceSyncError, push, session.account_id, session.install_id],
  );

  const loadVaults = useCallback(
    async (preferred?: string, background = false) => {
      // A live hint must not replace an explicit new-book selection in flight.
      if (background && foregroundBookLoads.current) return;
      const version = ++booksVersion.current;
      const before = activeVault.current;
      if (!background) {
        foregroundBookLoads.current++;
        setLoading(true);
      }
      const show = (
        { vaults: listed, last_web_vault_id: saved }: WebVaultList,
        copy = false,
      ) => {
        // Only its owner can still open a deleted kaata, and restore it.
        const books = listed.filter((book) => !book.archived_at_ms || book.role === "owner");
        supportsSyncedBook.current = saved !== undefined;
        setVaults(books);
        setGrantsFresh(!copy && navigator.onLine);
        if (!copy) {
          setAccessAsked(true);
          setGrantsWrong(false);
        }
        const current = activeVault.current;
        const findBook = (id?: string | null) => books.find((book) => book.vault_id === id);
        const requested = current === before ? findBook(preferred) : undefined;
        const active = requested ?? findBook(current);
        // Never start in a deleted kaata while another one is open.
        const remembered = (id?: string | null) => {
          const book = findBook(id);
          return book?.archived_at_ms ? undefined : book;
        };
        // In a copy, this browser's own choice is the newer one.
        const chosen = () => remembered(readBookChoice(session.account_id, session.install_id));
        const synced =
          active ?? (copy ? chosen() : undefined) ? undefined : remembered(saved);
        const local = active || synced ? undefined : chosen();
        const next =
          active ??
          synced ??
          local ??
          remembered(session.default_vault_id) ??
          books.find((book) => !book.archived_at_ms) ??
          books[0];
        if (requested && requested.vault_id !== current) saveBookChoice(requested.vault_id);
        else if (!current && next && !copy) {
          // Seed from a known browser choice only when the account has no
          // accessible preference. Startup and live refreshes leave newer
          // choices made in another browser alone.
          if (local && saved !== undefined) saveBookChoice(local.vault_id, true);
          else if (synced || saved === undefined)
            rememberBookChoice(session.account_id, next.vault_id);
        }
        const changed = next?.vault_id !== current;
        selectVault(next?.vault_id ?? "", background);
        if (!next) {
          setLedger(null);
          setLoading(false);
          setError(false);
          setErrorCode("");
        } else if (!background && !changed && firstRead.current !== next.vault_id)
          setLoading(false);
      };
      try {
        if (!background && !before) {
          const copy = await readBooksCopy(signedIn);
          if (version !== booksVersion.current) return;
          if (copy) show(copy, true);
        }
        const list = await listWebVaults();
        if (version !== booksVersion.current) return;
        setReachable(true);
        show(list);
        void keepBooksCopy(signedIn, list).catch(() => {});
      } catch (cause) {
        if (version === booksVersion.current) {
          setGrantsFresh(false);
          setAccessAsked(true);
          if (noAnswer(cause)) setReachable(false);
        }
        if (!background && version === booksVersion.current) {
          setError(true);
          // Without a ledger, the read of the open kaata says when it ends.
          if (!activeVault.current || downloaded.current) setLoading(false);
        }
      } finally {
        if (!background) foregroundBookLoads.current--;
      }
    },
    [session.account_id, session.default_vault_id, session.install_id, selectVault, saveBookChoice],
  );

  const refresh = useCallback(async (id: string, initial = false) => {
    if (!id || id !== activeVault.current) return;
    if (Date.now() < retryAfterUntil.current) {
      firstRead.current = "";
      setLoading(false);
      return;
    }
    const version = downloads.start();
    if (initial) setLoading(true);
    setRefreshing(true);
    // The download that starts now has everything the server accepted before.
    const sent = sentOutboxItems(id);
    try {
      const next = await getWebLedger(id);
      if (id !== activeVault.current) return;
      if (downloads.accept(version)) {
        if (next.rial_version && downloaded.current?.rial_version !== next.rial_version) {
          await forgetLedgerCopy(signedIn, id);
          if (id !== activeVault.current || !downloads.isNewest(version)) return;
          setModal(null);
          setToolsDialog(null);
        }
        setLedger(next);
        setReachable(true);
        setCheckedAt(Date.now());
        // Only then the sent work may go: without internet the copy is all there is.
        void keepLedgerCopy(signedIn, next)
          .then(() => dropOutboxItems(signedIn, sent, next))
          .catch(() => {});
        void keepLimitsCopy(signedIn, next).catch(() => {});
        void refreshTabCopies(signedIn, next).catch(() => {});
        // This download may show it already. Asking again soon tells which.
        if (outboxItems().some((item) => item.state === "uncertain")) void sendOutbox();
        setSharedRefreshVersion((value) => value + 1);
        setError(false);
        setErrorCode("");
      }
      return next;
    } catch (cause) {
      if (!downloads.isNewest(version) || id !== activeVault.current) return;
      downloads.accept(version);
      setError(true);
      setReachable(!noAnswer(cause));
      setErrorCode(cause instanceof WebApiError ? cause.code : "");
      if (cause instanceof WebApiError && cause.status === 429) {
        const delay = Math.max(1, cause.retryAfterSeconds ?? 60) * 1_000;
        retryAfterUntil.current = Date.now() + delay;
        automaticRefresh.current?.deferFor(delay);
      }
      // Permission loss must also remove already-rendered customer information.
      if (cause instanceof WebApiError && [401, 403, 404, 410, 422].includes(cause.status)) {
        void forgetLedgerCopy(signedIn, id);
        setLedger(null);
        setModal(null);
        setToolsDialog(null);
      }
    } finally {
      if (downloads.isNewest(version) && id === activeVault.current) {
        firstRead.current = "";
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  // "/app?offline=on" starts the trial in this browser, and "off" ends it.
  useEffect(() => {
    const asked = new URLSearchParams(location.search);
    const choice = asked.get("offline");
    // stock-switch.ts has read it. In the address it would switch again with Back, or in
    // the browser of whoever gets the link.
    if (asked.has("inventory")) navigate(pathname, { replace: true, state: location.state });
    if (choice !== "on" && choice !== "off") return;
    enableOutbox(choice === "on");
    if (choice === "off") void forgetCopies(signedIn);
    // It was read before the trial began, and the page cannot open without it.
    else if (profile) void keepProfileCopy(signedIn, profile).catch(() => {});
    push(unsentCopy[lang][choice], "info");
    navigate(pathname, { replace: true, state: location.state });
  }, []);
  useEffect(() => startOutbox(signedIn), []);
  useEffect(() => {
    void loadVaults();
  }, [loadVaults]);
  // A server role update can arrive through either endpoint first. Hide the
  // previous projection immediately and replace it only after both agree.
  useEffect(() => {
    if (!scopeChanged) return;
    setLedger(null);
    setError(true);
    void loadVaults(undefined, true);
  }, [scopeChanged, loadVaults]);
  useEffect(() => {
    setLedger(null);
    setQuery("");
    setFilter("all");
    setToolsDialog(null);
    setGroupFilter("");
    setModal((current) => (current?.kind === "vault" ? current : null));
    setCheckedAt(undefined);
    if (limited) setInvitationVersion(0);
    let left = false;
    firstRead.current = vaultID;
    if (vaultID) {
      // Storage that hangs must not keep the page waiting for the server.
      const copy = Promise.race([
        selectedVault ? readLedgerCopy(signedIn, selectedVault) : undefined,
        new Promise<undefined>((resolve) => setTimeout(resolve, 1_000)),
      ]);
      void copy.then((saved) => {
        if (left) return;
        if (saved) {
          setLedger((current) => current ?? saved.ledger);
          setCheckedAt(saved.checkedAt);
          setLoading(false);
        }
        void refresh(vaultID, !saved);
      });
    }
    return () => {
      left = true;
      downloads.drop();
    };
  }, [vaultID, selectedScope, limited, refresh]);
  // The lists beside the ledger. This browser keeps those that somebody used,
  // and the journal, because the next hawala needs its number.
  const keepsLists = recordsOffline && online && !!vaultID;
  const isOwner = selectedVault?.role === "owner";
  useEffect(() => {
    if (!sharedRefreshVersion || !keepsLists) return;
    const keep = (feed: FeedName, evenNew = false) =>
      void refreshFeedCopy(signedIn, vaultID, feed, isOwner, { evenNew }).catch(() => {});
    if (transactionAccessAllowed) {
      keep("hawalas", hawalaVisible);
      keep("sales");
      keep("cash");
    }
    if (inventoryAccess.read) keep("stock");
  }, [
    sharedRefreshVersion,
    keepsLists,
    transactionAccessAllowed,
    hawalaVisible,
    inventoryAccess.read,
    isOwner,
    signedIn,
    vaultID,
  ]);
  // Work sent in the background leaves the outbox with the next download.
  const arrived = outbox.items.filter(
    (item) => item.vault === vaultID && item.state === "sent",
  ).length;
  useEffect(() => {
    if (!arrived || !online) return;
    const timer = setTimeout(() => automaticRefresh.current?.request(), 1_000);
    return () => clearTimeout(timer);
  }, [arrived, online]);
  useEffect(() => {
    if (!limited || online) return;
    downloads.drop();
    setLedger(null);
    setModal(null);
    setLoading(false);
    setRefreshing(false);
  }, [limited, online]);
  useEffect(() => {
    const connection = () => {
      if (!navigator.onLine) setGrantsFresh(false);
      setOnline(navigator.onLine);
    };
    window.addEventListener("online", connection);
    window.addEventListener("offline", connection);
    return () => {
      window.removeEventListener("online", connection);
      window.removeEventListener("offline", connection);
    };
  }, []);
  // The server's subscription set is captured at connection time. Reconnect
  // when membership changes so a newly created/joined kaata also sends pokes.
  const membershipKey = vaults
    .map((book) => book.vault_id)
    .sort()
    .join(",");
  useEffect(() => {
    if (!online) return;
    let stopped = false;
    const updates = createWebRefresh({
      refresh: async () => {
        if (stopped || document.hidden) return;
        const previous = activeVault.current;
        await loadVaults(undefined, true);
        if (!stopped && previous && previous === activeVault.current) await refresh(previous);
      },
    });
    const check = () => {
      if (!document.hidden) updates.request();
    };
    automaticRefresh.current = updates;
    updates.deferFor(Math.max(0, retryAfterUntil.current - Date.now()));
    const live = createWebLive({ session, onChange: check });
    const timer = window.setInterval(check, 30_000);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    check();
    return () => {
      stopped = true;
      if (automaticRefresh.current === updates) automaticRefresh.current = null;
      live.stop();
      updates.stop();
      clearInterval(timer);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [session, online, membershipKey, loadVaults, refresh]);

  const balances = useMemo<PersonBalanceMap>(
    () => (hideTotals ? new Map() : balanceMap(ledger?.entries ?? [], ledger?.people ?? [])),
    [ledger, hideTotals],
  );
  const defaultCurrency = ledger?.default_entry_currency || "AFN";
  const summary = useMemo(
    () => (hideTotals ? null : totals(ledger?.people ?? [], balances, defaultCurrency)),
    [ledger, balances, defaultCurrency, hideTotals],
  );
  const currentGroup = groupFilter.startsWith("group:")
    ? ledger?.customer_groups?.find((group) => group.id === groupFilter.slice(6))
    : undefined;
  const group =
    groupFilter === "ungrouped" && ledger?.customer_groups?.length ? null : currentGroup?.id;
  // A removed person comes back from Removed people with their history. Without
  // any there is nothing to come back to.
  const listedPeople = useMemo(() => {
    if (!ledger) return [];
    const empty = emptyWebPeople(ledger);
    return ledger.people.filter((row) => row.archived_at == null || !empty(row));
  }, [ledger]);
  // Hidden ones have their own place at the end, and a search still finds them.
  const searching = query.trim() !== "";
  const { shownPeople, hiddenPeople } = useMemo(() => {
    const hides = (row: WebPerson) =>
      row.archived_at == null &&
      isSharedCustomer(row) &&
      hiddenIds.has(row.relationship_id);
    const hiddenPeople = listedPeople.filter(hides);
    return {
      hiddenPeople,
      shownPeople:
        searching || !hiddenPeople.length
          ? listedPeople
          : listedPeople.filter((row) => !hides(row)),
    };
  }, [listedPeople, hiddenIds, searching]);
  const showNumbers = !!ledger && webCustomerNumbersAvailable(ledger);
  const people = useMemo(
    () =>
      peopleInView(
        shownPeople,
        balances,
        query,
        archivedPeople || hideTotals ? "all" : filter,
        lang,
        {
          archived: archivedPeople,
          showNumbers,
          group: archivedPeople ? undefined : group,
          sort,
          hiddenSettledIds: hideTotals ? undefined : hiddenSettledIds,
          keepSettledIds,
        },
      ),
    [
      shownPeople,
      balances,
      showNumbers,
      query,
      filter,
      lang,
      archivedPeople,
      group,
      sort,
      hideTotals,
      hiddenSettledIds,
      keepSettledIds,
    ],
  );
  const removedPeopleCount = listedPeople.filter((row) => row.archived_at != null).length;
  const hasPeople = listedPeople.length > removedPeopleCount;
  const person = ledger?.people.find((row) => row.relationship_id === personID) ?? null;
  // A customer can be gone, or belong to the kaata that was open before.
  const missingPerson = !!ledger && !!personID && !person && inLedger;
  useEffect(() => {
    if (missingPerson) returnToList.current();
  }, [missingPerson]);
  const customerRemoval = useCustomerRemoval(ledger, (saved) => {
    setPending(hasPendingWebWrite());
    if (saved) void refreshCurrentLedger();
  });
  // It stands open while one stays, and is closed on the next visit.
  useEffect(() => {
    if (recorded && personID !== recorded.person) setRecorded(undefined);
  }, [personID, recorded]);
  // Somebody who was brought back is not among the removed any more.
  const broughtBack = inLedger && archivedPeople && !!person && person.archived_at == null;
  useEffect(() => {
    if (broughtBack && person) showInLedger({ person: person.relationship_id }, true);
  }, [broughtBack]);
  const mayWrite =
    !!ledger &&
    ["owner", "manager", "editor", "clerk"].includes(ledger.role) &&
    !ledger.archived_at_ms &&
    supported;
  /** Saves that need the server now: settings, sharing and tallies of shared accounts. */
  const canWrite = mayWrite && online && !error && !pending;
  /**
   * Customers, tallies, hawalas, sales, stock and the cash book. They can wait
   * in the outbox, but not beside an unconfirmed save: it is on no list, so
   * people would record it again.
   */
  const canRecord = recordsOffline ? mayWrite && !pending : canWrite;
  // Settings and the people search always need the server.
  const keepsWork = recordsOffline && canRecord && !settingsRoute && !peopleRoute;
  const allowNewPerson = !!ledger && canCreateInWebBook(ledger, "person.add");
  const allowNewEntry = !!ledger && canCreateInWebBook(ledger, "entry.create");
  const allowTransfer = !!ledger && canWebTransfer(ledger);
  const onTransactionDenied = useCallback(() => {
    setGrantsFresh(false);
    setGrantsWrong(true);
    automaticRefresh.current?.request();
  }, []);
  const allowBalanceExchange = !!ledger && !!person && canWebBalanceExchange(ledger, person);
  const convertingBalance = toolsDialog === "balance-exchange";
  function openTransfer(customer: WebPerson, conversion = false) {
    if (!allowTransfer || !canRecord || !isTransferAccount(customer)) return;
    if (conversion && (!ledger || !canWebBalanceExchange(ledger, customer))) return;
    setTransferStart(undefined);
    setToolsDialog(conversion ? "balance-exchange" : "customer-transfer");
  }
  /** The same transfer with its values filled in. */
  function openTransferAgain(start: TransferStart) {
    if (!person) return;
    openTransfer(person, start.conversion);
    setTransferStart(start);
  }
  // Resolve access against the current seat before remembering the page.
  const awaitingInventory =
    modules.inventory &&
    product === "inventory" &&
    inventorySeat === "legacy" &&
    proAccess === "loading";
  const redirect = hiddenHawalaSettings
    ? BOOK_SETTINGS_PATHS.general
    : sectionRedirect({ section, product }, access, !!vaultID);
  useEffect(() => {
    if (pathname === WEB_ROUTES.subscription || loading || error || awaitingInventory) return;
    if (!settingsRoute && redirect) {
      // A saved list says nothing about the pages of a member.
      if (!accessAsked) return;
      navigate(redirect, {
        replace: true,
        state: redirect === WEB_ROUTES.subscription ? { inventoryUpgrade: true } : null,
      });
      return;
    }
    rememberWorkspaceReturn(session.account_id, pathname);
  }, [
    settingsRoute,
    pathname,
    redirect,
    accessAsked,
    loading,
    error,
    awaitingInventory,
    navigate,
    session.account_id,
  ]);
  const personWritable =
    canRecord &&
    !!person &&
    person.archived_at == null &&
    (!person.read_only || !!person.shared?.private_writable);
  const canWritePerson = personWritable && allowNewEntry;
  const canAmendPerson = personWritable && !!ledger && canActInWebBook(ledger, "entry.amend");
  const [noteEntry, setNoteEntry] = useState<WebEntry | null>(null);
  const canEditHawalaNotes =
    canAmendPerson && canReadHawala && online && !error && ledger?.hawala_notes === true;
  const canConfigure =
    !limited && canWrite && !!ledger && ["owner", "manager"].includes(ledger.role);
  const canChangeSettings = canConfigure && !!ledger && canActInWebBook(ledger, "vault.settings");
  const settingsBook = navigationBook && !limited ? selectedVault : undefined;
  const bookSettingsSections: BookSettingsSection[] =
    settingsBook && ledger
      ? [
          ...vaultSettingsSections(settingsBook, ledger),
          ...(hawalaVisible ? ["hawala" as const] : []),
          ...(fullBook && (ledger.role === "owner" || ledger.role === "manager")
            ? (["currencies", "credit"] as const)
            : fullBook && ledger.has_rial ? (["currencies"] as const) : []),
        ]
      : settingsBook
        ? ["general"]
        : [];
  const profileSection = settingsRoute?.scope === "account" ? settingsRoute.section : null;
  // Reading a slip logo is optional workspace chrome. A failed read should
  // not retrigger the workspace's permission refresh.
  const slipSettings = useHawalaSettings(transactionAccessAllowed ? vaultID : "", online);
  const [knownLogos, setKnownLogos] = useState<ReadonlyMap<string, string>>(() => new Map());
  const slipLogo =
    transactionAccessAllowed && slipSettings.ready && !slipSettings.error
      ? slipSettings.settings.logo
      : "";

  useEffect(() => {
    if (!vaultID || !transactionAccessAllowed || !slipSettings.ready) return;
    setKnownLogos((previous) => {
      if ((previous.get(selectedScope) ?? "") === slipLogo) return previous;
      const next = new Map(previous);
      if (slipLogo) next.set(selectedScope, slipLogo);
      else next.delete(selectedScope);
      return next;
    });
  }, [selectedScope, slipLogo, slipSettings.ready, transactionAccessAllowed, vaultID]);

  const bookLogos = useMemo(() => {
    const logos = new Map<string, string>();
    for (const book of vaults) {
      if (
        book.archived_at_ms != null ||
        limitedWebBook(book) ||
        !transactionAccess(book, []).visible
      )
        continue;
      if (book.role !== "owner" && !grantsKnown) continue;
      const logo = book.vault_id === vaultID ? slipLogo : knownLogos.get(webBookScope(book));
      if (logo) logos.set(book.vault_id, logo);
    }
    return logos;
  }, [vaults, vaultID, slipLogo, knownLogos, grantsKnown]);

  const bookSettingsAvailable = !!bookSection && bookSettingsSections.includes(bookSection);
  const canManageGroups = canRecord && !!ledger && canActInWebBook(ledger, "group.manage");
  const canEditPeople = canRecord && !!ledger && canActInWebBook(ledger, "person.edit");
  const canEditNote = canEditPeople && !!person && person.archived_at == null;
  const phone = useMedia(PHONE);
  const smallScreen = useMedia(SMALL_SCREEN);
  const dark = useDark();
  // The phone's own status bar takes the color of the bar below it.
  useEffect(() => {
    if (!smallScreen) return;
    paintBrowserBar(true);
    return () => paintBrowserBar();
  }, [smallScreen, dark]);
  const activePeople = useMemo(
    () =>
      (ledger?.people ?? [])
        .filter((row) => row.archived_at == null)
        .map((row) => row.relationship_id),
    [ledger],
  );
  const peopleInList = useMemo(() => people.map((row) => row.relationship_id), [people]);
  const canSelectPeople =
    showLedger &&
    hasPeople &&
    !person &&
    !archivedPeople &&
    canEditPeople &&
    ledger.observed_lifecycle === true;
  const peopleSelection = useSelection({
    enabled: canSelectPeople,
    rows: activePeople,
    inView: peopleInList,
  });
  const addPerson = showLedger && hasPeople && allowNewPerson && !archivedPeople && (
    <button
      type="button"
      className="workspace-button primary"
      disabled={!canRecord}
      onClick={() => setModal({ kind: "person" })}
    >
      <Icon name="plus" />
      {c.newPerson}
    </button>
  );
  const modalAllowed =
    modal?.kind === "vault" ||
    (!!ledger &&
      !!modal &&
      canActInWebBook(ledger, permissionForModal(modal)) &&
      (!limited ||
        modal.kind !== "entry" ||
        (person?.relationship_id === modal.person.relationship_id && !person.read_only)));

  useEffect(() => {
    if (modal && !modalAllowed) setModal(null);
  }, [modal, modalAllowed]);
  const visibleEntries = useMemo(
    () =>
      (
        (person && onlyUnusedInvitations(person)
          ? ledger?.shared_private_entries
          : ledger?.entries) ?? []
      )
        .filter((entry) => !entry.is_deleted && entry.relationship_id === personID)
        .sort((a, b) => b.created_at - a.created_at || b.id.localeCompare(a.id)),
    [ledger, personID, person],
  );
  const loadMessage = errorCode === "ledger_amount_unsupported" ? c.unsupportedAmount : c.loadError;

  const shownPerson = useRef(personID);
  useLayoutEffect(() => {
    const left = shownPerson.current;
    shownPerson.current = personID;
    if (personID) {
      if (focusPerson.current)
        document.querySelector<HTMLElement>("[data-workspace-person-heading]")?.focus();
    } else if (left && showLedger) {
      const trigger = personTrigger.current;
      if (trigger?.isConnected) trigger.focus({ preventScroll: true });
    }
    focusPerson.current = false;
  }, [personID]);

  function openPerson(id: string, trigger: HTMLButtonElement | null, replace = false) {
    personTrigger.current = trigger;
    focusPerson.current = true;
    showInLedger({ archived: archivedPeople, person: id }, replace);
  }

  function openBookTally({ id, relationship_id }: { id: string; relationship_id: string }) {
    if (!fullBook || !ledger || activeVault.current !== ledger.vault_id) return;
    setRecorded({ person: relationship_id, entry: id });
    openDirectoryContact(relationship_id);
  }

  function directoryHasContact(id: string) {
    return !!fullBook && !!ledger?.people.some((row) => row.relationship_id === id && row.archived_at == null);
  }

  function openDirectoryContact(id: string) {
    const contact = ledger?.people.find((row) => row.relationship_id === id);
    if (!fullBook || activeVault.current !== ledger?.vault_id || !contact) return;
    focusPerson.current = true;
    showInLedger({ archived: contact.archived_at != null, person: id });
  }

  async function refreshCurrentLedger() {
    if (!ledger || activeVault.current !== ledger.vault_id) return;
    const next = refresh(ledger.vault_id);
    // What was just saved is on the page already. A slow answer holds up nobody.
    if (!recordsOffline) await next;
  }

  async function refreshAfterSettlement() {
    if (!ledger || !personID || activeVault.current !== ledger.vault_id) return;
    const answer = refresh(ledger.vault_id);
    const next = recordsOffline
      ? downloaded.current && projectOutbox(downloaded.current, outboxItems()).ledger
      : await answer;
    if (here.current.key !== location.key || !isSameWebSession(getWebSession(), session) ||
      !next?.people.some((row) => row.relationship_id === personID &&
        row.archived_at == null && row.is_settled === true)) return;
    setSettledListPrompt({ page: location.key, vault: next.vault_id, person: personID });
  }

  function saveSettledListChoice(hidden: boolean) {
    if (!ledger || !person || person.archived_at != null || person.is_settled !== true ||
      ledger.vault_id !== activeVault.current || here.current.key !== location.key ||
      !isSameWebSession(getWebSession(), session)) return;
    try {
      setSettledListHidden(person.relationship_id, hidden);
      setSettledListPrompt(null);
    } catch {
      toast.push(settledListCopy[lang].failed, "error");
    }
  }

  async function loggedOut(agreed = 0) {
    setSigningOut(true);
    try {
      // The choice of a kaata can wait for a slow answer. Leaving cannot.
      await Promise.race([
        bookChoiceSave.current,
        new Promise((resolve) => setTimeout(resolve, 1_000)),
      ]);
      await leaveWeb(agreed);
    } catch (cause) {
      if (cause instanceof UnsentWorkError) setConfirmSignout(cause.count);
      else toast.push(cause instanceof WebStoreUpgradeBlocked ? c.closeOtherTab : c.unknown, "error");
    } finally {
      setSigningOut(false);
    }
  }

  async function removeOldSave(change: WebPendingUnitChange) {
    setRetrying(true);
    try {
      await change.remove();
    } catch (cause) {
      toast.push(mutationError(cause, c), "error");
    } finally {
      setUnitChange(undefined);
      setPending(hasPendingWebWrite());
      setRetrying(false);
    }
  }

  async function retrySave() {
    setRetrying(true);
    try {
      const savedVault = await retryPendingWebWrite();
      toast.push(c.saved, "success");
      await loadVaults(savedVault ?? undefined);
      if (vaultID && (!savedVault || savedVault === vaultID)) await refresh(vaultID);
    } catch (cause) {
      if (cause instanceof WebPendingUnitChange) return setUnitChange(cause);
      toast.push(
        cause instanceof WebStockError
          ? inventoryCopy[lang][cause.retryable ? "partial" : "failedLink"]
          : cause instanceof WebApiError && cause.code === "hawala_upgrade_required"
            ? hawalaCopy[lang].upgrade
            : mutationError(cause, c),
        "error",
      );
    } finally {
      setPending(hasPendingWebWrite());
      setRetrying(false);
    }
  }

  // Any kaata in the switcher, not only the open one.
  async function saveDeletion({ vault_id: id }: NamedBook, deleted: boolean) {
    // Phones learn of it from a signed setting, which a few old kaatas lack. A
    // phone can add the missing key at any time, so ask for the latest listing.
    const latest = (await listWebVaults()).vaults.find((row) => row.vault_id === id);
    if (!latest) throw new WebApiError("This kaata is unavailable.", 404, "vault_unavailable");
    if (!latest.vault_trust_anchor_pubkey) return setLegacyWebVaultDeleted(id, deleted);
    const book = ledger?.vault_id === id ? ledger : await getWebLedger(id);
    await (deleted ? deleteWebVault(book) : restoreWebVault(book));
  }
  function leaveDeletedBook({ vault_id: id, name }: NamedBook) {
    toast.push(
      deletionCopy[lang].deleted.replace("{name}", () => name),
      "success",
    );
    if (id === vaultID) {
      const next = vaults.find((book) => !book.archived_at_ms && book.vault_id !== id);
      if (next) {
        saveBookChoice(next.vault_id);
        selectVault(next.vault_id);
      } else void refresh(id);
      openPage(navigate, WEB_ROUTES.workspace);
    }
    void loadVaults(undefined, true);
  }
  async function restoreBook(book: NamedBook) {
    try {
      await saveDeletion(book, false);
      toast.push(
        deletionCopy[lang].restored.replace("{name}", () => book.name),
        "success",
      );
    } catch (cause) {
      // The page offers to check a save that was never confirmed.
      if (!hasPendingWebWrite()) toast.push(mutationError(cause, c), "error");
    } finally {
      setPending(hasPendingWebWrite());
      await loadVaults(undefined, true);
      await refresh(book.vault_id);
    }
  }

  function exportPerson() {
    if (!person || !ledger || limited) return;
    const url = URL.createObjectURL(
      new Blob([statementCSV(person, visibleEntries, lang, canReadHawala)], {
        type: "text/csv;charset=utf-8",
      }),
    );
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `kaata-${localDateValue()}.csv`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // A later book switch, retry or live catch-up must leave the shell in place.
  const opened = useRef(false);
  const opening = ((loading && !ledger) || awaitingInventory) && !error && online && !pending;
  useLayoutEffect(() => {
    if (!opening) opened.current = true;
  }, [opening]);

  const vaultSection =
    (bookSection === "general" ||
      bookSection === "members" ||
      bookSection === "bills" ||
      bookSection === "activity") &&
    bookSettingsAvailable
      ? bookSection
      : undefined;
  const bookSettingsContent =
    bookSection && ledger && settingsBook && selectedVault ? (
      <WebVaultSettings
        key={selectedVault.vault_id}
        section={vaultSection ?? "general"}
        vault={selectedVault}
        ledger={ledger}
        online={online && !error && !pending}
        onTransactionAccess={async (accountID, allowed) => {
          if (
            !canConfigure ||
            ledger.role !== "owner" ||
            activeVault.current !== ledger.vault_id ||
            !isSameWebSession(getWebSession(), session)
          )
            throw new Error("Permission unavailable");
          try {
            await setTransactionPermission(ledger.vault_id, accountID, allowed);
            setVaults((books) =>
              books.map((book) =>
                book.vault_id === ledger.vault_id && book.role === "owner" && book.members
                  ? {
                      ...book,
                      members: book.members.map((member) =>
                        member.account_id === accountID
                          ? { ...member, can_access_transactions: allowed }
                          : member,
                      ),
                    }
                  : book,
              ),
            );
          } finally {
            if (activeVault.current === ledger.vault_id) await loadVaults(undefined, true);
          }
        }}
        onInventoryAccess={
          selectedVault.inventory_access === undefined
            ? undefined
            : async (accountID, grant) => {
                if (
                  !canConfigure ||
                  ledger.role !== "owner" ||
                  activeVault.current !== ledger.vault_id ||
                  !isSameWebSession(getWebSession(), session)
                )
                  throw new Error("Permission unavailable");
                try {
                  await setInventoryAccess(ledger.vault_id, accountID, grant);
                  setVaults((books) =>
                    books.map((book) =>
                      book.vault_id === ledger.vault_id && book.role === "owner" && book.members
                        ? {
                            ...book,
                            members: book.members.map((member) =>
                              member.account_id === accountID
                                ? { ...member, inventory_access: grant }
                                : member,
                            ),
                          }
                        : book,
                    ),
                  );
                } finally {
                  if (activeVault.current === ledger.vault_id) await loadVaults(undefined, true);
                }
              }
        }
        onAutoNumbers={
          canRecord && showNumbers && canActInWebBook(ledger, "vault.settings")
            ? async (enabled) => {
                const current = () =>
                  activeVault.current === ledger.vault_id &&
                  isSameWebSession(getWebSession(), session);
                if (!current()) throw new Error("The selected kaata changed.");
                try {
                  await setWebAutoCustomerNumbers(ledger, enabled);
                } finally {
                  if (current()) {
                    setPending(hasPendingWebWrite());
                    await refreshCurrentLedger();
                  }
                }
              }
            : undefined
        }
        onSaveBills={
          canChangeSettings
            ? async (value) => {
                const current = () =>
                  activeVault.current === ledger.vault_id &&
                  isSameWebSession(getWebSession(), session);
                if (!current())
                  throw new WebApiError("The selected kaata changed.", 409, "stale_bills");
                try {
                  await updateWebBillSettings(ledger, value);
                } finally {
                  if (current()) {
                    setPending(hasPendingWebWrite());
                    await refresh(ledger.vault_id);
                  }
                }
              }
            : undefined
        }
        onRename={async (name, expectedName) => {
          const current = () =>
            activeVault.current === ledger.vault_id && isSameWebSession(getWebSession(), session);
          const refreshBook = async () => {
            if (!current()) return;
            await loadVaults();
            if (current()) await refresh(ledger.vault_id);
          };
          try {
            if (!current())
              throw new WebApiError("The selected kaata changed.", 409, "vault_name_changed");
            const latest = (await listWebVaults()).vaults.find(
              (book) => book.vault_id === ledger.vault_id,
            );
            if (!current() || !latest || !canRenameWebVault(latest))
              throw new WebApiError("This kaata cannot be renamed.", 403, "permission_denied");
            if (latest.name !== name) {
              if (latest.name !== expectedName)
                throw new WebApiError("The kaata name changed.", 409, "vault_name_changed");
              if (latest.vault_trust_anchor_pubkey)
                await renameWebVault(ledger, name, expectedName);
              else await renameLegacyWebVault(latest.vault_id, name);
            }
            await refreshBook();
          } catch (cause) {
            if (cause instanceof Error && "code" in cause && cause.code === "vault_name_changed")
              await refreshBook();
            throw cause;
          } finally {
            if (current()) setPending(hasPendingWebWrite());
          }
        }}
      />
    ) : null;

  const pageTitles: Record<WorkspaceSection, string> = {
    ledger: c.ledgerNav,
    transactions: transactionsCopy[lang].title,
    cashbook: cashCopy[lang].title,
    hawala: hawalaCopy[lang].journal,
    hawalacash: transactionsCopy[lang].hawalaCash,
    dashboard: dashboardCopy[lang].title,
    rates: ratesCopy[lang].title,
    inventory: inventoryCopy[lang].title,
    pos: inventoryPageName("pos", lang),
  };
  const notices = (
    <>
      <NewVersionNotice />
      <UnsentNotices
        online={online}
        reachable={online && reachable}
        keeps={keepsWork}
        checkedAt={ledger ? checkedAt : undefined}
        onOpen={() => setUnsentOpen(true)}
      />
      {!online && !keepsWork && <Notice>{c.offline}</Notice>}
      {/* Without a ledger the page itself says so, next to its retry button. */}
      {error &&
        !profileSection &&
        !peopleRoute &&
        (ledger || bookSection) &&
        (reachable || (online && !keepsWork)) && <Notice error>{loadMessage}</Notice>}
      {pending && (unitChange ? (
        <PendingUnitNotice
          change={unitChange}
          busy={retrying}
          onRemove={() => void removeOldSave(unitChange)}
        />
      ) : (
        <Notice>
          {c.pending}{" "}
          <button
            type="button"
            className="workspace-button"
            disabled={retrying || !online}
            onClick={() => void retrySave()}
          >
            {retrying ? c.saving : c.retry}
          </button>
        </Notice>
      ))}
      {!supported && !profileSection && !peopleRoute && <Notice>{c.crypto}</Notice>}
      {ledger?.incomplete_people && !limited && showLedger ? (
        <Notice>{c.sharedNotice}</Notice>
      ) : null}
      {ledger && limited && !profileSection && !peopleRoute && (
        <Notice>
          {ledger.visibility?.own_entries_only
            ? c.ownEntries
            : hideTotals
              ? c.hiddenBalances
              : c.privateEntries}
        </Notice>
      )}
      {profileSection || peopleRoute ? null : ledger?.archived_at_ms ? (
        <DeletedKaata
          deletedAt={ledger.archived_at_ms}
          disabled={!online || !supported || pending}
          onRestore={() => restoreBook(ledger)}
        />
      ) : ledger?.role === "viewer" ? (
        <Notice>{c.viewer}</Notice>
      ) : null}
    </>
  );

  const picker: BookPickerProps = {
    books: vaults,
    selected: vaultID,
    switchDisabled: signingOut || (!!modal && modal.kind !== "vault"),
    createDisabled: !online || !supported || loading || pending,
    deleteDisabled: !online || !supported || pending,
    onSelect: (id) => {
      saveBookChoice(id);
      selectVault(id);
    },
    onCreate: () => setModal({ kind: "vault" }),
    // Settings are always those of the open kaata, so it opens first.
    onEdit: (id) => {
      saveBookChoice(id);
      selectVault(id, false, true);
      openPage(navigate, BOOK_SETTINGS_PATHS.general);
    },
    onDelete: setDeleting,
    onRestore: (book) => void restoreBook(book),
  };
  const settingsPath = settingsBook ? BOOK_SETTINGS_PATHS.general : undefined;

  const workspace = (
    <div className="workspace" dir={lang === "en" ? "ltr" : "rtl"}>
      <WorkspaceSidebar
        active={activeSection}
        product={visibleProduct}
        access={access}
        open={navigationOpen}
        onOpenChange={setNavigationOpen}
        settings={settingsRoute}
        peopleRoute={peopleRoute}
        settingsSections={bookSettingsSections}
        settingsPath={settingsPath}
        backPath={lastPage.current}
        logos={bookLogos}
        inventoryPage={inventoryPage}
        onLedger={() => {
          if (showLedger) returnToList.current();
        }}
        picker={picker}
        account={{
          code: webProAccountCode(session),
          user: { ...session.user, name: profile?.name || session.user.name },
          plan: proAccess === "active" || proAccess === "free" ? proAccess : undefined,
          signOutDisabled: signingOut || retrying,
          onSignOut: () => {
            // An inline save may queue its event before pending state updates.
            const needsConfirmation = hasPendingWebWrite();
            setPending(needsConfirmation);
            const unsent = unsentWork();
            if (needsConfirmation || unsent) setConfirmSignout(unsent);
            else void loggedOut();
          },
        }}
      />

      <WorkspacePageContext.Provider
        value={{
          notices,
          navigationOpen,
          openNavigation: () => setNavigationOpen(true),
          // Wide screens keep it in the rail, which is always in view.
          switcher: smallScreen && vaults.length > 0 && (
            <BookPicker
              bar
              {...picker}
              logos={bookLogos}
              settingsPath={settingsPath}
              membersPath={
                bookSettingsSections.includes("members") ? BOOK_SETTINGS_PATHS.members : undefined
              }
            />
          ),
        }}
      >
        <main
          className={`workspace-main ${settingsRoute ? "workspace-settings-main" : person && showLedger ? "showing-person" : ""}`}
          id="workspace-main"
          ref={main}
          onScroll={rememberOffset}
          tabIndex={-1}
        >
          {!settingsRoute && !peopleRoute && (activeSection === "ledger" || !ledger) && (
            <WorkspaceHeader
              id="ledger-heading"
              title={pageTitles[activeSection]}
              action={phone ? undefined : addPerson}
            />
          )}
          {peopleRoute ? (
            <PeopleDirectory
              session={session}
              route={peopleRoute}
              vaultId={fullBook && ledger ? ledger.vault_id : undefined}
              online={online}
              canOpenContact={directoryHasContact}
              kaata={
                fullBook && ledger
                  ? {
                      ledger,
                      canWrite,
                      refresh: () => refresh(ledger.vault_id),
                      onPendingChange: setPending,
                      openCustomer: openDirectoryContact,
                    }
                  : undefined
              }
            />
          ) : settingsRoute ? (
            <WorkspaceSettings route={settingsRoute} bookSections={bookSettingsSections}>
              {bookSettingsContent && (
                <div className="settings-card-stack" hidden={!vaultSection}>
                  {bookSettingsContent}
                  {vaultSection === "general" && hawalaVisible && (
                    <SettingsBookLogo logo={slipLogo} />
                  )}
                  {vaultSection === "general" &&
                    ledger &&
                    canActInWebBook(ledger, "vault.delete") && (
                      <DeleteKaata disabled={!canWrite} onAsk={() => setDeleting(ledger)} />
                    )}
                </div>
              )}
              {profileSection ? (
                <AccountPages
                  section={profileSection}
                  online={online}
                  modules={modules}
                  onModuleChange={changeModule}
                />
              ) : loading && !ledger ? (
                <div className="workspace-loading" role="status">
                  <span className="workspace-spinner" />
                  {c.loading}
                </div>
              ) : !bookSettingsAvailable ? (
                <SettingsUnavailable />
              ) : bookSection === "currencies" && ledger ? (
                <div className="settings-card-stack" key={selectedScope}>
                  {ledger.has_rial && (
                    <RialSettings ledger={ledger} online={online} refresh={async () => {
                      if (activeVault.current !== ledger.vault_id) return;
                      await loadVaults(undefined, true);
                      await refreshCurrentLedger();
                    }} />
                  )}
                  <CurrencySettings
                    key={ledger.rial_version ?? 0}
                    inline
                    ledger={ledger}
                    disabled={!canChangeSettings}
                    onSettled={() => setPending(hasPendingWebWrite())}
                    onSaved={async () => {
                      if (activeVault.current === ledger.vault_id) {
                        await loadVaults(undefined, true);
                        await refreshCurrentLedger();
                        toast.push(c.saved, "success");
                      }
                    }}
                  />
                  {ledger.exchange_rates && (
                    <RateSettings key={"rates-" + (ledger.rial_version ?? 0)} ledger={ledger} disabled={!canChangeSettings} />
                  )}
                </div>
              ) : bookSection === "credit" && ledger ? (
                <CreditPanel
                  inline
                  key={selectedScope}
                  ledger={ledger}
                  canConfigure={canConfigure}
                />
              ) : bookSection === "hawala" && ledger ? (
                <HawalaSettingsCards
                  key={selectedScope}
                  ledger={ledger}
                  online={online}
                  refreshVersion={sharedRefreshVersion}
                  onDenied={onTransactionDenied}
                  ready={slipSettings.ready || !!slipSettings.error}
                >
                  {slipSettings.error ? (
                    <Notice error>
                      {hawalaCopy[lang][slipSettings.error]}{" "}
                      <button
                        className="workspace-inline-link"
                        type="button"
                        disabled={!online}
                        onClick={slipSettings.refresh}
                      >
                        {c.retry}
                      </button>
                    </Notice>
                  ) : slipSettings.ready ? (
                    <HawalaSettingsDialog
                      inline
                      vault={vaultID}
                      initial={slipSettings.settings}
                      online={online}
                      onDenied={onTransactionDenied}
                      onUpdate={(latest, saved) => {
                        slipSettings.accept(latest);
                        if (saved) toast.push(hawalaCopy[lang].settingsSaved, "success");
                      }}
                    />
                  ) : (
                    <SettingsUnavailable />
                  )}
                </HawalaSettingsCards>
              ) : null}
            </WorkspaceSettings>
          ) : limited && !online ? null : (loading && !ledger) || (redirect && !accessAsked) ? (
            <div className="workspace-loading" role="status">
              <span className="workspace-spinner" />
              {c.loading}
            </div>
          ) : !ledger ? (
            <Empty
              icon="book"
              title={error || vaultID ? loadMessage : c.noBooks}
              body={error || vaultID ? c.phoneHint : c.noBooksText}
            >
              {error || vaultID ? (
                <button
                  className="workspace-button primary"
                  onClick={() => (vaultID ? void refresh(vaultID) : void loadVaults())}
                >
                  {c.retry}
                </button>
              ) : (
                <button
                  className="workspace-button primary"
                  disabled={!online || !supported}
                  onClick={() => setModal({ kind: "vault" })}
                >
                  <Icon name="plus" />
                  {c.createKaata}
                </button>
              )}
            </Empty>
          ) : activeSection === "dashboard" ? (
            <Dashboard
              key={selectedScope}
              ledger={ledger}
              vaults={vaults}
              gold={gold}
              online={online}
            />
          ) : activeSection === "rates" ? (
            <Rates key={selectedScope} ledger={ledger} online={online} />
          ) : activeSection === "inventory" || activeSection === "pos" ? (
            <InventoryPages
              key={selectedScope + transactionAccessAllowed + inventorySeat}
              page={activeSection}
              ledger={ledger}
              members={selectedVault?.members}
              online={online}
              canWrite={canRecord}
              refreshVersion={sharedRefreshVersion}
              onCheckout={refreshCurrentLedger}
              onOpenTally={fullBook ? openBookTally : undefined}
              onOpenTransaction={transactionAccessAllowed ? (id) => {
                setBillSource({ scope: selectedScope, target: { id } });
                openPage(navigate, WORKSPACE_PATHS.transactions);
              } : undefined}
              onDenied={onTransactionDenied}
            />
          ) : activeSection === "hawala" ? (
            <HawalaJournal
              key={selectedScope}
              initialID={hawalaSource?.scope === selectedScope ? hawalaSource.id : undefined}
              preferences={slipSettings}
              ledger={ledger}
              canCreate={allowNewEntry}
              canWrite={canWrite}
              canRecord={canRecord}
              online={online}
              onDenied={onTransactionDenied}
              refreshVersion={sharedRefreshVersion}
              onSettled={async () => {
                const awaitingConfirmation = hasPendingWebWrite();
                setPending(awaitingConfirmation);
                if (!awaitingConfirmation) await refreshCurrentLedger();
              }}
            />
          ) : (activeSection === "transactions" ||
              activeSection === "cashbook" ||
              activeSection === "hawalacash") &&
            selectedVault ? (
            <Transactions
              key={selectedScope}
              page={activeSection}
              start={billSource?.scope === selectedScope ? billSource.target : undefined}
              onOpenTally={fullBook ? openBookTally : undefined}
              onBringBack={canEditPeople && !customerRemoval.busy ? customerRemoval.bringBack : undefined}
              product={visibleProduct}
              showHawala={hawalaVisible}
              showProducts={access.inventory !== "hidden"}
              onLedgerChanged={() => void refreshCurrentLedger()}
              onOpenHawala={openHawala}
              ledger={ledger}
              vault={selectedVault}
              onDenied={onTransactionDenied}
              session={session}
              online={online}
              canWrite={canRecord}
              refreshVersion={sharedRefreshVersion}
            />
          ) : (
            <>
              {summary && hasPeople && (
                <BalanceOverview
                  totals={summary}
                  copy={c}
                  canCombine={canChangeSettings && !!ledger.exchange_rates}
                />
              )}
              <div className={`workspace-ledger ${person ? "has-selection" : ""}`}>
                <PeoplePane
                  people={people}
                  showNumbers={showNumbers}
                  hidden={archivedPeople || searching || limited ? undefined : hiddenPeople}
                  showActivity={!limited}
                  hideTotals={hideTotals}
                  balances={balances}
                  defaultCurrency={defaultCurrency}
                  customerGroups={ledger.customer_groups}
                  groupFilter={currentGroup ? groupFilter : group === null ? "ungrouped" : ""}
                  query={query}
                  filter={filter}
                  sort={sort}
                  archived={archivedPeople}
                  archivedCount={removedPeopleCount}
                  hasPeople={archivedPeople ? removedPeopleCount > 0 : hasPeople}
                  onAdd={
                    canRecord && allowNewPerson ? () => setModal({ kind: "person" }) : undefined
                  }
                  selectedId={personID}
                  selection={canSelectPeople ? peopleSelection : undefined}
                  canManageGroups={canManageGroups}
                  onQueryChange={setQuery}
                  onFilterChange={setFilter}
                  onSortChange={setSort}
                  onGroupChange={setGroupFilter}
                  onManageGroups={() => setToolsDialog("groups")}
                  onToggleArchived={() => {
                    if (archivedPeople) leaveLedgerPlace(true);
                    else showInLedger({ archived: true }, !!personID);
                    setQuery("");
                  }}
                  onBringBack={
                    archivedPeople && !canEditPeople ? undefined : customerRemoval.bringBack
                  }
                  bringing={customerRemoval.busy}
                  // Beside the list, the next customer takes this one's place.
                  onSelect={(id, trigger) => openPerson(id, trigger, !!personID)}
                />
                {person && (
                  <HawalaHistoryAccess.Provider
                    value={canReadHawala ? { open: openHawala } : undefined}
                  >
                    <HawalaNoteAccess.Provider
                      value={
                        canEditHawalaNotes
                          ? { ledger, edit: setNoteEntry, refresh: refreshCurrentLedger }
                          : undefined
                      }
                    >
                      <PersonPane
                        key={`${session.install_id}:${ledger.vault_id}:${person.relationship_id}`}
                        ledger={ledger}
                        person={person}
                        balances={
                          hideTotals
                            ? []
                            : personBalances(balances, person.relationship_id, defaultCurrency)
                        }
                        entries={visibleEntries}
                        ready={online && !error && !pending}
                        canRecordShared={recordsOffline ? !pending : online && !error && !pending}
                        unsent={unsent.has(person.relationship_id)}
                        refreshing={loading || refreshing || retrying}
                        opened={
                          recorded?.person === person.relationship_id ? recorded.entry : undefined
                        }
                        canWrite={canWritePerson}
                        canAmend={canAmendPerson}
                        books={transactionAccessAllowed}
                        keepSettled={keepSettledIds.has(person.relationship_id)}
                        onKeepSettled={(keep) =>
                          setKeepSettledCustomer(
                            session,
                            ledger.vault_id,
                            person.relationship_id,
                            keep,
                          ).ok
                        }
                        canEditPerson={canEditPeople && personWritable}
                        canEditPeople={canEditPeople}
                        canManageGroups={canManageGroups}
                        canEditNote={canEditNote}
                        canConfigure={canConfigure}
                        canStartShared={canConfigure}
                        sharedRefreshVersion={sharedRefreshVersion}
                        onBack={() => leaveLedgerPlace()}
                        onNewEntry={(direction) => setModal({ kind: "entry", person, direction })}
                        onTransfer={
                          allowTransfer && isTransferAccount(person)
                            ? () => openTransfer(person)
                            : undefined
                        }
                        onConvertBalance={
                          allowBalanceExchange ? () => openTransfer(person, true) : undefined
                        }
                        onTransferAgain={allowTransfer ? openTransferAgain : undefined}
                        onOpenPeer={(id) => openPerson(id, null)}
                        onOpenBill={openBill}
                        onExport={exportPerson}
                        onAssignGroups={() => setToolsDialog("assign-group")}
                        onPendingChange={setPending}
                        onNoteSettled={() => setPending(hasPendingWebWrite())}
                        onChanged={refreshCurrentLedger}
                        onSettled={refreshAfterSettlement}
                        onShowInSettledList={person.is_settled === true && person.archived_at == null &&
                          hiddenSettledIds.has(person.relationship_id)
                            ? () => saveSettledListChoice(false) : undefined}
                        onRemoved={() => leaveLedgerPlace()}
                      />
                    </HawalaNoteAccess.Provider>
                  </HawalaHistoryAccess.Provider>
                )}
              </div>
              {!limited && !ledger.people.length && (
                <p className="workspace-phone-hint">{c.phoneHint}</p>
              )}
              {!person && (canSelectPeople || (phone && addPerson)) && (
                <PeopleDock
                  ledger={ledger}
                  selection={peopleSelection}
                  balances={hideTotals ? undefined : balances}
                  defaultCurrency={defaultCurrency}
                  ready={canRecord}
                  rest={
                    phone && (
                      <>
                        {addPerson}
                        {canSelectPeople && (
                          <SelectButton selection={peopleSelection} className="dock-select" />
                        )}
                      </>
                    )
                  }
                  onSettled={(saved) => {
                    setPending(hasPendingWebWrite());
                    if (saved) void refreshCurrentLedger();
                  }}
                />
              )}
            </>
          )}
        </main>
      </WorkspacePageContext.Provider>
      {inLedger && person?.is_settled === true && person.archived_at == null &&
        settledListPrompt?.page === location.key && settledListPrompt.vault === ledger?.vault_id &&
        settledListPrompt.person === person.relationship_id && (
          <SettledListChoice
            name={person.name}
            onChoose={saveSettledListChoice}
            onClose={() => setSettledListPrompt(null)}
          />
        )}
      {invitationVersion > 0 && ledger && !limited && (
        <SharedInvitation
          key={`${session.install_id}:${ledger.vault_id}:${invitationVersion}`}
          ledger={ledger}
          online={online && !pending && !error && !ledger.archived_at_ms}
          onClose={() => {
            clearSharedInvitation();
            setInvitationVersion(0);
          }}
          onJoined={async (relationshipID) => {
            if (activeVault.current === ledger.vault_id) {
              await refresh(ledger.vault_id);
              openPerson(relationshipID, null);
            }
          }}
        />
      )}
      {unsentOpen && (
        <UnsentWorkDialog
          session={session}
          ledger={ledger}
          canRecord={canRecord}
          onClose={() => setUnsentOpen(false)}
        />
      )}
      {deleting && (
        <ConfirmKaataDelete
          name={deleting.name}
          onDelete={() => saveDeletion(deleting, true)}
          onClose={(deleted) => {
            setDeleting(null);
            setPending(hasPendingWebWrite());
            if (deleted) leaveDeletedBook(deleting);
          }}
        />
      )}
      {confirmSignout !== undefined && (
        <SignOutDialog
          least={confirmSignout}
          busy={signingOut}
          onCancel={() => setConfirmSignout(undefined)}
          onConfirm={(agreed) => void loggedOut(agreed)}
        />
      )}
      {noteEntry && ledger && (
        <HawalaNoteDialog
          ledger={ledger}
          entry={noteEntry}
          onClose={() => setNoteEntry(null)}
          onRefresh={refreshCurrentLedger}
        />
      )}
      {ledger &&
        !limited &&
        (toolsDialog === "groups" || (toolsDialog === "assign-group" && person)) && (
          <CustomerGroupsDialog
            key={`${ledger.vault_id}:${toolsDialog === "groups" ? "manage" : person?.relationship_id}`}
            ledger={ledger}
            person={toolsDialog === "assign-group" ? (person ?? undefined) : undefined}
            canChange={canManageGroups && (toolsDialog === "groups" || person?.archived_at == null)}
            onClose={() => setToolsDialog(null)}
            onWriteSettled={() => setPending(hasPendingWebWrite())}
            onChanged={async () => {
              await refreshCurrentLedger();
              if (activeVault.current === ledger.vault_id) toast.push(c.saved, "success");
            }}
          />
        )}
      {ledger &&
        allowTransfer &&
        person &&
        isTransferAccount(person) &&
        (toolsDialog === "customer-transfer" || (convertingBalance && allowBalanceExchange)) && (
          <TransferDialog
            key={ledger.vault_id + ":" + person.relationship_id + ":" + toolsDialog}
            ledger={ledger}
            initialFrom={person}
            start={transferStart}
            conversion={convertingBalance}
            canWrite={canRecord}
            onRefresh={refreshCurrentLedger}
            onClose={(saved, waits) => {
              setPending(hasPendingWebWrite());
              if (activeVault.current !== ledger.vault_id) return;
              setToolsDialog(null);
              if (saved) {
                toast.push(
                  waits
                    ? unsentCopy[lang].limitWaits
                    : convertingBalance
                      ? transferCopy[lang].convertSaved
                      : transferCopy[lang].saved,
                  "success",
                );
                void refreshCurrentLedger();
              }
            }}
          />
        )}
      {modal && modalAllowed && (
        <WorkspaceModal
          key={modal.kind}
          modal={modal}
          ledger={ledger}
          c={c}
          onClose={() => {
            setModal(null);
            setPending(hasPendingWebWrite());
          }}
          onSaved={async (result) => {
            setModal(null);
            setPending(hasPendingWebWrite());
            toast.push(result.message, "success");
            if (result.vaultID) {
              await loadVaults(result.vaultID);
              if (result.vaultID === vaultID) await refresh(vaultID);
            } else {
              if (result.entryID && modal.kind === "entry")
                setRecorded({ person: modal.person.relationship_id, entry: result.entryID });
              await refreshCurrentLedger();
              if (result.personID && activeVault.current === vaultID)
                openPerson(result.personID, null, !!personID);
            }
          }}
        />
      )}
    </div>
  );
  return (
    <WebProAccess.Provider value={proAccess}>
      <InventoryTransactionAccess.Provider
        value={transactionAccessAllowed ? selectedVault.role : null}
      >
        <InventoryBookSeat.Provider value={inventorySeat}>
          <ExchangeRatesContext.Provider value={exchange}>
            <InventoryModuleVisible.Provider value={modules.inventory}>
              <UnsentRows.Provider value={unsent}>
                <LedgerRefresh.Provider value={sharedRefreshVersion}>
                  {opening && !opened.current ? <AppOpening /> : workspace}
                </LedgerRefresh.Provider>
              </UnsentRows.Provider>
              {children}
            </InventoryModuleVisible.Provider>
          </ExchangeRatesContext.Provider>
        </InventoryBookSeat.Provider>
      </InventoryTransactionAccess.Provider>
    </WebProAccess.Provider>
  );
}
